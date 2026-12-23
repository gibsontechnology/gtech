import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

function plainText(html) {
  return String(html ?? '').replace(/<\/?(?:p|h[1-6]|br|li|div|pre|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g,
      (_, key) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" })[key])
    .replace(/\n{3,}/g, '\n\n').trim();
}

export async function courseOfflineNotes(courseId, actorId) {
  const [course] = await prisma.$queryRawUnsafe(
    `SELECT c.title FROM courses c JOIN enrollments e ON e.course_id=c.id AND e.user_id=$2::uuid
     WHERE c.id=$1::uuid AND c.is_published AND c.offline_notes_enabled AND e.status IN ('active','completed')
     AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)`, courseId, actorId,
  );
  if (!course) throw new HttpError(404, 'Offline notes are unavailable for this course.');
  const rows = await prisma.$queryRawUnsafe(
    `WITH accessible AS (
       SELECT l.id,l.order_index,s.id section_id,s.order_index section_order,
         COALESCE(v.snapshot->>'title',l.title) title,
         CASE WHEN v.id IS NULL THEN l.lesson_type::text ELSE v.snapshot->>'lesson_type' END kind,
         CASE WHEN v.id IS NULL THEN l.content ELSE v.snapshot->>'content' END content,
         CASE WHEN v.id IS NULL THEN (
           SELECT jsonb_agg(jsonb_build_object('block_type',b.block_type,'content',b.content,'image_alt',b.image_alt)
             ORDER BY b.order_index,b.id) FROM content_blocks b WHERE b.lesson_id=l.id
         ) ELSE v.snapshot->'content_blocks' END blocks
       FROM lessons l JOIN course_sections s ON s.id=l.section_id
       JOIN enrollments e ON e.course_id=s.course_id AND e.user_id=$2::uuid AND e.status IN ('active','completed')
         AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       LEFT JOIN lesson_content_versions v ON v.lesson_id=l.id AND v.status='published'
       WHERE s.course_id=$1::uuid AND NOW()>=e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day'
       ORDER BY s.order_index,s.id,l.order_index,l.id LIMIT 200
     ) SELECT a.*,COALESCE((
       SELECT jsonb_agg(jsonb_build_object('name',language_name,'text',transcript) ORDER BY language)
       FROM lesson_accessibility WHERE lesson_id=a.id AND transcript<>''
     ),'[]'::jsonb) transcripts FROM accessible a ORDER BY section_order,section_id,order_index,id`, courseId, actorId,
  );
  const parts = [course.title, 'Offline lesson notes', 'Generated on ' + new Date().toISOString().slice(0, 10)];
  let length = parts.join('\n\n').length;
  const append = text => {
    if (!text) return;
    length += 2 + text.length;
    if (length > 4_000_000) throw new HttpError(413, 'The course notes exceed the offline export limit.');
    parts.push(text);
  };
  for (const row of rows) {
    append(row.title);
    append(row.kind === 'code' ? row.content : plainText(row.content));
    for (const block of row.blocks ?? []) {
      if (block.block_type === 'code') append(block.content);
      if (block.block_type === 'text') append(plainText(block.content));
      if (block.block_type === 'image' && block.image_alt) append('Image: ' + block.image_alt);
    }
    for (const transcript of row.transcripts) append(`Transcript · ${transcript.name}\n${transcript.text}`);
  }
  return parts.join('\n\n') + '\n';
}

export async function setOfflineNotes(courseId, enabled) {
  await prisma.$executeRawUnsafe('UPDATE courses SET offline_notes_enabled=$2,updated_at=NOW() WHERE id=$1::uuid', courseId, enabled);
}
