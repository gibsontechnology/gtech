import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const historyColumns = 'id,status,author_id,reviewer_id,review_note,created_at,reviewed_at';

export function listLessonVersions(id) {
  return prisma.$queryRawUnsafe(
    `SELECT ${historyColumns} FROM lesson_content_versions WHERE lesson_id=$1::uuid ORDER BY created_at DESC,id LIMIT 40`, id,
  );
}

export function submitLessonVersion(lessonId, actorId) {
  return prisma.$transaction(async (tx) => {
    const [lesson] = await tx.$queryRawUnsafe(
      'SELECT title,lesson_type,duration_seconds,video_url,content FROM lessons WHERE id=$1::uuid FOR UPDATE', lessonId,
    );
    if (!lesson) throw new HttpError(404, 'Lesson not found.');
    const blocks = await tx.$queryRawUnsafe(
      'SELECT * FROM content_blocks WHERE lesson_id=$1::uuid ORDER BY order_index,id', lessonId,
    );
    const snapshot = JSON.stringify({ ...lesson, content_blocks: blocks });
    const [review] = await tx.$queryRawUnsafe(
      `INSERT INTO lesson_content_versions(id,lesson_id,status,snapshot,author_id) VALUES($1::uuid,$2::uuid,'in_review',$3::jsonb,$4::uuid)
       ON CONFLICT(lesson_id) WHERE status='in_review' DO NOTHING RETURNING ${historyColumns}`,
      randomUUID(), lessonId, snapshot, actorId,
    );
    if (!review) throw new HttpError(409, 'Review the pending version before submitting another.');
    // Establish a baseline at the first submission so further edits stay in the draft.
    await tx.$executeRawUnsafe(
      `INSERT INTO lesson_content_versions(id,lesson_id,status,snapshot,review_note)
       VALUES($1::uuid,$2::uuid,'published',$3::jsonb,'Baseline when versioning was enabled')
       ON CONFLICT(lesson_id) WHERE status='published' DO NOTHING`, randomUUID(), lessonId, snapshot,
    );
    return review;
  });
}

export async function readLessonVersion(lessonId, versionId) {
  const [version] = await prisma.$queryRawUnsafe(
    `SELECT ${historyColumns},snapshot FROM lesson_content_versions WHERE lesson_id=$1::uuid AND id=$2::uuid`, lessonId, versionId,
  );
  if (!version) throw new HttpError(404, 'Lesson version not found.');
  return version;
}

export function reviewLessonVersion(lessonId, versionId, actorId, { decision, note }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe('SELECT id FROM lessons WHERE id=$1::uuid FOR UPDATE', lessonId);
    const [version] = await tx.$queryRawUnsafe(
      'SELECT status FROM lesson_content_versions WHERE lesson_id=$1::uuid AND id=$2::uuid', lessonId, versionId,
    );
    if (!version) throw new HttpError(404, 'Lesson version not found.');
    if (decision !== version.status && version.status !== 'in_review' && !(decision === 'published' && version.status === 'archived')) {
      throw new HttpError(409, 'This lesson version is no longer available for that action.');
    }
    if (decision === 'published' && version.status !== 'published') {
      await tx.$executeRawUnsafe("UPDATE lesson_content_versions SET status='archived' WHERE lesson_id=$1::uuid AND status='published'", lessonId);
    }
    const [result] = await tx.$queryRawUnsafe(
      `UPDATE lesson_content_versions SET status=$3,
       reviewer_id=CASE WHEN status=$3 THEN reviewer_id ELSE $4::uuid END,
       review_note=CASE WHEN status=$3 THEN review_note ELSE $5 END,
       reviewed_at=CASE WHEN status=$3 THEN reviewed_at ELSE NOW() END
       WHERE lesson_id=$1::uuid AND id=$2::uuid RETURNING ${historyColumns}`,
      lessonId, versionId, decision, actorId, note,
    );
    return result;
  });
}

export async function publishedLessonContent(id) {
  const [version] = await prisma.$queryRawUnsafe(
    "SELECT snapshot FROM lesson_content_versions WHERE lesson_id=$1::uuid AND status='published'", id,
  );
  return version?.snapshot;
}
