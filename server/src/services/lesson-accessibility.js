import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export function readLessonAccessibility(id) {
  return prisma.$queryRawUnsafe(
    `SELECT language,language_name,transcript,captions,translated_title,translated_notes FROM lesson_accessibility
     WHERE lesson_id=$1::uuid ORDER BY language`, id,
  );
}

export async function readLearnerLessonAccessibility(courseId, lessonId, userId) {
  const [access] = await prisma.$queryRawUnsafe(
    `SELECT (l.is_preview OR (e.status IN ('active','completed') AND
         gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only) AND
         NOW() >= e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day')) allowed
     FROM lessons l JOIN course_sections s ON s.id=l.section_id JOIN courses c ON c.id=s.course_id
     LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=$3::uuid
     WHERE l.id=$2::uuid AND c.id=$1::uuid AND c.is_published`, courseId, lessonId, userId,
  );
  if (!access?.allowed) throw new HttpError(404, 'Lesson resources are unavailable.');
  return readLessonAccessibility(lessonId);
}

export async function saveLessonAccessibility(id, language, { language_name, transcript, captions, translated_title='',translated_notes='' }) {
  if (!transcript && !captions && !translated_title && !translated_notes) {
    await prisma.$executeRawUnsafe('DELETE FROM lesson_accessibility WHERE lesson_id=$1::uuid AND language=$2', id, language);
    return;
  }
  await prisma.$executeRawUnsafe(
    `INSERT INTO lesson_accessibility(lesson_id,language,language_name,transcript,captions,translated_title,translated_notes)
     VALUES($1::uuid,$2,$3,$4,$5,$6,$7) ON CONFLICT(lesson_id,language) DO UPDATE
     SET language_name=EXCLUDED.language_name,transcript=EXCLUDED.transcript,captions=EXCLUDED.captions,
     translated_title=EXCLUDED.translated_title,translated_notes=EXCLUDED.translated_notes,updated_at=NOW()`,
    id, language, language_name, transcript, captions,translated_title,translated_notes,
  );
}
