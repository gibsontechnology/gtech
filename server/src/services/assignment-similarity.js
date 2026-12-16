import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const minimumWords = 25;
const windowSize = 5;
const candidateLimit = 200;
const flagThreshold = 30;

export function textShingles(text) {
  const words = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const shingles = new Set();
  if (words.length < minimumWords) return shingles;
  for (let index = 0; index <= words.length - windowSize; index++) {
    shingles.add(words.slice(index, index + windowSize).join(' '));
  }
  return shingles;
}

export function shingleSimilarity(left, right) {
  if (!left.size || !right.size) return 0;
  const smaller = left.size <= right.size ? left : right;
  const larger = smaller === left ? right : left;
  let shared = 0;
  for (const shingle of smaller) if (larger.has(shingle)) shared++;
  return Math.round(100 * shared / smaller.size);
}

export async function assignmentSimilarity(submissionId, revision) {
  const [source] = await prisma.$queryRawUnsafe(
    `SELECT s.assessment_id,s.user_id,r.submission_text FROM assignment_revisions r
     JOIN assignment_submissions s ON s.id=r.submission_id
     WHERE s.id=$1::uuid AND r.revision=$2`, submissionId, revision,
  );
  if (!source) throw new HttpError(404, 'Assignment revision not found.');
  const shingles = textShingles(source.submission_text);
  if (!shingles.size) return { comparable: false, compared: 0, truncated: false, matches: [] };
  const rows = await prisma.$queryRawUnsafe(
    `SELECT s.id,s.revision,COALESCE(u.full_name,u.email) learner_name,s.submission_text
     FROM assignment_submissions s JOIN users u ON u.id=s.user_id
     WHERE s.assessment_id=$1::uuid AND s.user_id<>$2::uuid AND length(s.submission_text)>0
     ORDER BY s.submitted_at DESC,s.id LIMIT $3`, String(source.assessment_id), String(source.user_id), candidateLimit + 1,
  );
  let compared = 0;
  const matches = [];
  for (const { submission_text, ...candidate } of rows.slice(0, candidateLimit)) {
    const other = textShingles(submission_text);
    if (!other.size) continue;
    compared++;
    const percent = shingleSimilarity(shingles, other);
    if (percent >= flagThreshold) matches.push({ ...candidate, percent });
  }
  matches.sort((left, right) => right.percent - left.percent);
  return { comparable: true, compared, truncated: rows.length > candidateLimit, matches: matches.slice(0, 10) };
}
