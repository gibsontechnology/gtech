import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { assertCourseManager, managedCourseIds } from './course-access.js';

const lessonIsOpen = `(c.is_published AND e.id IS NOT NULL
  AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
  AND NOW() >= e.enrolled_at + COALESCE(l.available_after_days,0) * INTERVAL '1 day')`;

async function assertDiscussionAccess(db, courseId, lessonId, user, isModerator) {
  const [lesson] = await db.$queryRawUnsafe(
    `SELECT ${lessonIsOpen} can_discuss
     FROM lessons l JOIN course_sections cs ON cs.id=l.section_id JOIN courses c ON c.id=cs.course_id
     LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=$3::uuid AND e.status IN ('active','completed')
     WHERE c.id=$1::uuid AND l.id=$2::uuid`, courseId, lessonId, String(user.id),
  );
  if (!lesson) throw new HttpError(404, 'Lesson not found');
  if (!isModerator && !lesson.can_discuss) throw new HttpError(403, 'This discussion requires access to the lesson.');
}

async function canModerate(user, courseId) {
  const courses = await managedCourseIds(user);
  return courses === null || courses.includes(courseId);
}

export function buildDiscussionThreads(rows, userId, moderator) {
  const comments = new Map(rows.map((row) => [row.id, {
    ...row, can_delete: moderator || row.user_id === userId, replies: [],
  }]));
  const roots = [];
  for (const comment of comments.values()) {
    const parent = comments.get(comment.parent_comment_id);
    if (parent) parent.replies.push(comment);
    else roots.push(comment);
  }
  return roots;
}

export async function listDiscussion(courseId, lessonId, user) {
  const moderator = await canModerate(user, courseId);
  await assertDiscussionAccess(prisma, courseId, lessonId, user, moderator);
  const rows = await prisma.$queryRawUnsafe(
    'SELECT * FROM lesson_comments WHERE lesson_id=$1::uuid ORDER BY created_at,id', lessonId,
  );
  return buildDiscussionThreads(rows, String(user.id), moderator);
}

export async function postDiscussion(courseId, lessonId, user, body) {
  const userId = String(user.id);
  const moderator = await canModerate(user, courseId);
  return prisma.$transaction(async (tx) => {
    await assertDiscussionAccess(tx, courseId, lessonId, user, moderator);
    const parentId = body.parent_comment_id ?? null;
    if (parentId) {
      const [parent] = await tx.$queryRawUnsafe(
        `WITH RECURSIVE thread AS (
           SELECT id,parent_comment_id,1 depth FROM lesson_comments WHERE id=$1::uuid AND lesson_id=$2::uuid
           UNION ALL SELECT c.id,c.parent_comment_id,t.depth+1 FROM lesson_comments c
           JOIN thread t ON t.parent_comment_id=c.id WHERE c.lesson_id=$2::uuid AND t.depth<8
         ) SELECT MAX(depth)::int depth FROM thread`, parentId, lessonId,
      );
      if (!parent.depth) throw new HttpError(404, 'Parent comment not found');
      if (parent.depth >= 8) throw new HttpError(422, 'This thread is at its reply limit. Reply to an earlier comment.');
    }
    const [comment] = await tx.$queryRawUnsafe(
      `INSERT INTO lesson_comments(id,lesson_id,user_id,parent_comment_id,author_name,content,is_instructor_reply,created_at)
       VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,NOW()) RETURNING *`,
      randomUUID(), lessonId, userId, parentId, user.full_name || 'Course participant', body.content, moderator,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO discussion_notifications(recipient_id,comment_id,kind)
       SELECT author.user_id,$1::uuid,CASE WHEN BOOL_OR(author.id=$3::uuid) THEN 'reply' ELSE 'mention' END
       FROM lesson_comments author JOIN users u ON u.id=author.user_id AND u.is_active
       WHERE author.lesson_id=$2::uuid AND author.id<>$1::uuid AND author.user_id<>$4::uuid
         AND (author.id=$3::uuid OR author.user_id IN (SELECT value::uuid FROM jsonb_array_elements_text($5::jsonb)))
       GROUP BY author.user_id ON CONFLICT DO NOTHING`,
      comment.id, lessonId, parentId, userId, JSON.stringify(body.mention_ids),
    );
    return { ...comment, can_delete: true, replies: [] };
  });
}

export async function deleteDiscussion(commentId, user) {
  const [comment] = await prisma.$queryRawUnsafe(
    `SELECT lc.user_id,cs.course_id FROM lesson_comments lc JOIN lessons l ON l.id=lc.lesson_id
     JOIN course_sections cs ON cs.id=l.section_id WHERE lc.id=$1::uuid`, commentId,
  );
  if (!comment) throw new HttpError(404, 'Comment not found');
  if (String(comment.user_id) !== String(user.id)) await assertCourseManager(user, comment.course_id);
  await prisma.$executeRawUnsafe('DELETE FROM lesson_comments WHERE id=$1::uuid', commentId);
}

export async function discussionInbox(user) {
  const userId = String(user.id);
  const managed = await managedCourseIds(user);
  const [rows] = await prisma.$queryRawUnsafe(
    `WITH visible AS (
      SELECT n.comment_id,n.kind,n.created_at,n.read_at,lc.author_name,l.id lesson_id,l.title lesson_title,c.id course_id,
             NOT COALESCE(${lessonIsOpen},FALSE) staff_only
      FROM discussion_notifications n JOIN lesson_comments lc ON lc.id=n.comment_id
      JOIN lessons l ON l.id=lc.lesson_id JOIN course_sections cs ON cs.id=l.section_id
      JOIN courses c ON c.id=cs.course_id
      LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=$1::uuid AND e.status IN ('active','completed')
      WHERE n.recipient_id=$1::uuid AND (${lessonIsOpen} OR $2::boolean
        OR c.id IN (SELECT value::uuid FROM jsonb_array_elements_text($3::jsonb)))
    ), latest AS (
      SELECT * FROM visible ORDER BY created_at DESC,comment_id LIMIT 50
    )
    SELECT COALESCE(jsonb_agg(latest ORDER BY created_at DESC,comment_id),'[]'::jsonb) items,
           (SELECT COUNT(*)::int FROM visible WHERE read_at IS NULL) unread FROM latest`,
    userId, managed === null, JSON.stringify(managed ?? []),
  );
  return rows;
}

export function markDiscussionRead(userId, commentId) {
  return prisma.$executeRawUnsafe(
    `UPDATE discussion_notifications SET read_at=NOW() WHERE recipient_id=$1::uuid AND read_at IS NULL
     AND ($2::uuid IS NULL OR comment_id=$2::uuid)`, userId, commentId,
  );
}
