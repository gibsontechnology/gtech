import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export function readCourseTranslations(courseId, staff = false) {
  return prisma.$queryRawUnsafe(
    `SELECT t.language,t.language_name,t.title,t.description,t.short_description,t.section_titles
     FROM course_translations t JOIN courses c ON c.id=t.course_id
     WHERE c.id=$1::uuid AND ($2::boolean OR c.is_published)
     ORDER BY t.language`, courseId, staff,
  );
}

export function saveCourseTranslation(courseId, language, input) {
  return prisma.$transaction(async tx => {
    const [course] = await tx.$queryRawUnsafe('SELECT id FROM courses WHERE id=$1::uuid FOR UPDATE', courseId);
    if (!course) throw new HttpError(404,'Course not found.');
    const sectionIds = Object.keys(input.section_titles);
    if (sectionIds.length) {
      const [{ count }] = await tx.$queryRawUnsafe(
        'SELECT COUNT(*)::int count FROM course_sections WHERE course_id=$1::uuid AND id=ANY($2::uuid[])',courseId,sectionIds,
      );
      if (count !== sectionIds.length) throw new HttpError(422,'Include sections belonging to this course only.');
    }
    const [existing] = await tx.$queryRawUnsafe(
      `SELECT count(*)::int count,bool_or(language=$2) known FROM course_translations WHERE course_id=$1::uuid`,courseId,language,
    );
    if (!existing.known && existing.count >= 12) throw new HttpError(409,'A course can have up to 12 translations.');
    await tx.$executeRawUnsafe(
      `INSERT INTO course_translations(course_id,language,language_name,title,description,short_description,section_titles)
       VALUES($1::uuid,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(course_id,language) DO UPDATE SET
       language_name=EXCLUDED.language_name,title=EXCLUDED.title,description=EXCLUDED.description,
       short_description=EXCLUDED.short_description,section_titles=EXCLUDED.section_titles`,
      courseId,language,input.language_name,input.title,input.description,input.short_description,JSON.stringify(input.section_titles),
    );
  });
}

export function deleteCourseTranslation(courseId, language) {
  return prisma.$executeRawUnsafe(
    'DELETE FROM course_translations WHERE course_id=$1::uuid AND language=$2',courseId,language,
  );
}
