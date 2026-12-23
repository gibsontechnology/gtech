import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { extractAssignmentText } from './assignment-text.js';

const minimumWords = 25;
const windowSize = 5;
const candidateLimit = 200;
const flagThreshold = 30;
const sourceLimit = 30;

export function listSimilaritySources(assessmentId) {
  return prisma.$queryRawUnsafe(
    `SELECT id,title,source_url,created_at FROM assignment_similarity_sources
     WHERE assessment_id=$1::uuid ORDER BY created_at,id`, assessmentId,
  );
}

export function addSimilaritySource(assessmentId, { title, source_url, body }) {
  return prisma.$transaction(async tx => {
    const [assessment] = await tx.$queryRawUnsafe(
      "SELECT id FROM assessments WHERE id=$1::uuid AND assessment_type IN ('assignment','project') FOR UPDATE", assessmentId,
    );
    if (!assessment) throw new HttpError(404, 'Assignment not found.');
    const [source] = await tx.$queryRawUnsafe(
      `INSERT INTO assignment_similarity_sources(id,assessment_id,title,source_url,body)
       SELECT $1::uuid,$2::uuid,$3,$4,$5 WHERE
         (SELECT count(*) FROM assignment_similarity_sources WHERE assessment_id=$2::uuid)<$6
       RETURNING id,title,source_url,created_at`, randomUUID(), assessmentId, title, source_url ?? null, body, sourceLimit,
    );
    if (!source) throw new HttpError(409, 'This assessment already has 30 comparison sources.');
    return source;
  });
}

export function removeSimilaritySource(assessmentId, sourceId) {
  return prisma.$executeRawUnsafe(
    'DELETE FROM assignment_similarity_sources WHERE assessment_id=$1::uuid AND id=$2::uuid', assessmentId, sourceId,
  );
}

async function readRevisionText(submissionId, revision, submissionText) {
  const files = await prisma.$queryRawUnsafe(
    `SELECT id,filename,similarity_text,CASE WHEN similarity_text IS NULL AND
      filename~*'\\.(pdf|txt|md)$' THEN content END bytes
     FROM assignment_attachments WHERE submission_id=$1::uuid AND revision=$2 ORDER BY id LIMIT 3`, submissionId, revision,
  );
  const parts = [submissionText];
  for (const file of files) {
    if (file.similarity_text !== null || !file.bytes) {
      parts.push(file.similarity_text ?? '');
      continue;
    }
    const text = await extractAssignmentText(file.filename,file.bytes);
    parts.push(text);
    await prisma.$executeRawUnsafe(
      'UPDATE assignment_attachments SET similarity_text=$2 WHERE id=$1::uuid AND similarity_text IS NULL', file.id, text,
    );
  }
  return parts.join('\n').slice(0,250000);
}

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
  const shingles = textShingles(await readRevisionText(submissionId, revision, source.submission_text));
  if (!shingles.size) return { comparable: false, compared: 0, truncated: false, matches: [], sources_compared: 0, source_matches: [] };
  const rows = await prisma.$queryRawUnsafe(
    `SELECT s.id,s.revision,COALESCE(u.full_name,u.email) learner_name,
       LEFT(COALESCE(s.submission_text,'') || E'\\n' || COALESCE((SELECT string_agg(f.similarity_text,E'\\n' ORDER BY f.id)
         FROM assignment_attachments f WHERE f.submission_id=s.id AND f.revision=s.revision),''),100000) submission_text
     FROM assignment_submissions s JOIN users u ON u.id=s.user_id
     WHERE s.assessment_id=$1::uuid AND s.user_id<>$2::uuid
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
  const sources = await prisma.$queryRawUnsafe(
    'SELECT id,title,source_url,body FROM assignment_similarity_sources WHERE assessment_id=$1::uuid', String(source.assessment_id),
  );
  const sourceMatches = sources.map(({body,...source}) => ({...source,percent:shingleSimilarity(shingles,textShingles(body))}))
    .filter(source => source.percent >= flagThreshold).sort((left,right) => right.percent-left.percent);
  return { comparable: true, compared, truncated: rows.length > candidateLimit, matches: matches.slice(0,10),
    sources_compared: sources.length, source_matches: sourceMatches.slice(0,10) };
}
