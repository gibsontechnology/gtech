import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { TextDecoder } from 'node:util';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { extractAssignmentText } from './assignment-text.js';

export const maxAttachmentBytes = 3 * 1024 * 1024;
export const maxAttachments = 3;

export function validateAssignmentFile(file) {
  const filename = file.originalname.replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(-180);
  const { buffer } = file;
  const extension = extname(filename).toLowerCase();
  let valid = false;
  if (extension === '.pdf') valid = buffer.subarray(0, 5).equals(Buffer.from('%PDF-'));
  if (extension === '.png') valid = buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (extension === '.jpg' || extension === '.jpeg') {
    valid = buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  }
  if ((extension === '.txt' || extension === '.md') && buffer.length) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      valid = !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text);
    } catch {
      valid = false;
    }
  }
  if (!valid) throw new HttpError(415, 'Use a PDF, PNG, JPEG, TXT or Markdown file with matching contents.');
  return { filename, size_bytes: buffer.length, buffer };
}

const submissionColumns = `
  sub.*, rev.rubric, rev.criterion_scores, rev.passing_score,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id',f.id,'filename',f.filename,'size_bytes',f.size_bytes) ORDER BY f.filename,f.id)
    FROM assignment_attachments f WHERE f.submission_id=sub.id AND f.revision=sub.revision
  ), '[]'::jsonb) attachments`;
const currentRevisionJoin = 'LEFT JOIN assignment_revisions rev ON rev.submission_id=sub.id AND rev.revision=sub.revision';

export async function getMyAssignment(assessmentId, userId) {
  const [row] = await prisma.$queryRawUnsafe(
    `SELECT ${submissionColumns} FROM assignment_submissions sub ${currentRevisionJoin}
     WHERE sub.assessment_id=$1::uuid AND sub.user_id=$2::uuid`,
    assessmentId, userId,
  );
  return row ?? null;
}

export function listAssignmentSubmissions(assessmentId) {
  return prisma.$queryRawUnsafe(
    `SELECT ${submissionColumns},COALESCE(u.full_name,u.email) learner_name
     FROM assignment_submissions sub ${currentRevisionJoin} JOIN users u ON u.id=sub.user_id
     WHERE sub.assessment_id=$1::uuid ORDER BY sub.submitted_at DESC`, assessmentId,
  );
}

export function listAssignmentRevisions(submissionId) {
  return prisma.$queryRawUnsafe(
    `SELECT rev.*,COALESCE((
       SELECT jsonb_agg(jsonb_build_object('id',f.id,'filename',f.filename,'size_bytes',f.size_bytes) ORDER BY f.filename,f.id)
       FROM assignment_attachments f WHERE f.submission_id=rev.submission_id AND f.revision=rev.revision
     ),'[]'::jsonb) attachments
     FROM assignment_revisions rev WHERE rev.submission_id=$1::uuid ORDER BY rev.revision DESC`, submissionId,
  );
}

export async function submitAssignment(assessmentId, userId, { submission, expectedRevision, files }) {
  if (!submission && !files.length) throw new HttpError(422, 'Add a written response or at least one attachment.');
  const attachments = await Promise.all(files.map(validateAssignmentFile).map(async file => ({
    ...file, similarity_text: await extractAssignmentText(file.filename,file.buffer),
  })));
  return prisma.$transaction(async (tx) => {
    const [assessment] = await tx.$queryRawUnsafe(
      `SELECT e.id enrollment_id,a.rubric,COALESCE(a.passing_score,70) passing_score
       FROM assessments a JOIN lessons l ON l.id=a.lesson_id
       JOIN course_sections cs ON cs.id=l.section_id JOIN courses c ON c.id=cs.course_id
       JOIN enrollments e ON e.course_id=c.id
       WHERE a.id=$1::uuid AND e.user_id=$2::uuid AND e.status='active' AND c.is_published
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       AND a.assessment_type IN ('assignment','project')
       AND NOW() >= e.enrolled_at + COALESCE(l.available_after_days,0) * INTERVAL '1 day'
       FOR UPDATE OF e`, assessmentId, userId,
    );
    if (!assessment) throw new HttpError(404, 'Assignment not available.');
    const enrollmentId = String(assessment.enrollment_id);
    const [current] = await tx.$queryRawUnsafe(
      `SELECT id,status,revision FROM assignment_submissions
       WHERE enrollment_id=$1::uuid AND assessment_id=$2::uuid FOR UPDATE`, enrollmentId, assessmentId,
    );
    if (current?.status === 'passed') throw new HttpError(409, 'A passed assignment cannot be resubmitted.');
    if (current && expectedRevision !== current.revision) {
      throw new HttpError(409, 'This submission changed. Reload it before resubmitting.');
    }
    if (!current && expectedRevision !== undefined) throw new HttpError(409, 'This submission no longer exists.');

    const [saved] = await tx.$queryRawUnsafe(
      `INSERT INTO assignment_submissions(id,assessment_id,enrollment_id,user_id,submission_text)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)
       ON CONFLICT(enrollment_id,assessment_id) DO UPDATE
       SET submission_text=EXCLUDED.submission_text,status='submitted',score_percent=NULL,feedback=NULL,
           submitted_at=NOW(),graded_at=NULL,graded_by_id=NULL,revision=assignment_submissions.revision+1
       RETURNING *`, randomUUID(), assessmentId, enrollmentId, userId, submission,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO assignment_revisions
       (submission_id,revision,submission_text,submitted_at,passing_score,rubric)
       VALUES($1::uuid,$2,$3,$4::timestamptz,$5,$6::jsonb)`,
      saved.id, saved.revision, submission, saved.submitted_at, assessment.passing_score, JSON.stringify(assessment.rubric),
    );
    const savedFiles = [];
    for (const { filename, size_bytes, buffer, similarity_text } of attachments) {
      const id = randomUUID();
      await tx.$executeRawUnsafe(
        `INSERT INTO assignment_attachments(id,submission_id,revision,filename,size_bytes,content,similarity_text)
         VALUES($1::uuid,$2::uuid,$3,$4,$5,decode($6,'base64'),$7)`,
        id, saved.id, saved.revision, filename, size_bytes, buffer.toString('base64'), similarity_text,
      );
      savedFiles.push({ id, filename, size_bytes });
    }
    return { ...saved, attachments: savedFiles, rubric: assessment.rubric, passing_score: assessment.passing_score };
  });
}

export async function setAssignmentRubric(assessmentId, rubric) {
  const [row] = await prisma.$queryRawUnsafe(
    `UPDATE assessments SET rubric=$2::jsonb,updated_at=NOW()
     WHERE id=$1::uuid AND assessment_type IN ('assignment','project') RETURNING rubric`,
    assessmentId, JSON.stringify(rubric),
  );
  if (!row) throw new HttpError(404, 'Assignment not found.');
  return row;
}

export function assignmentGrade(rubric, criterionScores, manualScore) {
  if (!rubric.length) {
    if (manualScore === undefined || criterionScores !== undefined) {
      throw new HttpError(422, 'Provide a percentage grade for a submission without a rubric.');
    }
    return manualScore;
  }
  if (manualScore !== undefined || criterionScores?.length !== rubric.length ||
      criterionScores.some((score, index) => score > rubric[index].max_points)) {
    throw new HttpError(422, 'Provide points for every rubric criterion, within its maximum.');
  }
  const total = rubric.reduce((sum, criterion) => sum + criterion.max_points, 0);
  return criterionScores.reduce((sum, score) => sum + score, 0) * 100 / total;
}

export async function gradeAssignment(submissionId, graderId, grade) {
  return prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRawUnsafe(
      `SELECT sub.*,rev.rubric,rev.passing_score
       FROM assignment_submissions sub JOIN assignment_revisions rev
       ON rev.submission_id=sub.id AND rev.revision=sub.revision
       WHERE sub.id=$1::uuid FOR UPDATE OF sub`, submissionId,
    );
    if (!current) throw new HttpError(404, 'Assignment submission not found.');
    if (current.revision !== grade.revision) throw new HttpError(409, 'The learner resubmitted. Review the latest version.');
    if (current.status === 'passed') throw new HttpError(409, 'This assignment already passed.');
    const score = assignmentGrade(current.rubric, grade.criterion_scores, grade.score_percent);
    const [saved] = await tx.$queryRawUnsafe(
      `UPDATE assignment_submissions SET score_percent=$2,feedback=$3,status=$4,graded_at=NOW(),graded_by_id=$5::uuid
       WHERE id=$1::uuid RETURNING *`,
      submissionId, score, grade.feedback ?? null, score >= current.passing_score ? 'passed' : 'failed', graderId,
    );
    await tx.$executeRawUnsafe(
      `UPDATE assignment_revisions SET criterion_scores=$3::jsonb,score_percent=$4,feedback=$5,
       graded_at=$6::timestamptz,graded_by_id=$7::uuid WHERE submission_id=$1::uuid AND revision=$2`,
      submissionId, current.revision, JSON.stringify(grade.criterion_scores ?? null), score,
      saved.feedback, saved.graded_at, graderId,
    );
    return saved;
  });
}

export async function getAssignmentFile(submissionId, fileId, ownerId = null) {
  const [file] = await prisma.$queryRawUnsafe(
    `SELECT f.filename,f.content FROM assignment_attachments f
     JOIN assignment_submissions sub ON sub.id=f.submission_id
     WHERE f.submission_id=$1::uuid AND f.id=$2::uuid
     AND ($3::uuid IS NULL OR sub.user_id=$3::uuid)`, submissionId, fileId, ownerId,
  );
  if (!file) throw new HttpError(404, 'Attachment not found.');
  return file;
}
