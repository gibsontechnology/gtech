import { prisma } from '../lib/prisma.js';
import { readLearnerPaths } from './learning-paths.js';

export function learnerFollowUp(status, lastActivity, now, grades, competency) {
  if (status !== 'active') return [];
  const flags = [];
  if (now.getTime() - new Date(lastActivity).getTime() >= 14 * 86_400_000) {
    flags.push('no_recorded_activity');
  }
  if (competency.some((item) => item.status === 'needs_practice') || grades.some((item) => item.status === 'failed')) {
    flags.push('practice_needed');
  }
  return flags;
}

export function recommendCourseLessons(lessons) {
  const seen = new Set();
  const recommendations = [];
  for (const lesson of lessons) {
    if (seen.has(lesson.course_id)) continue;
    seen.add(lesson.course_id);
    const { course_id, course_title, lesson_id, lesson_title, reason, skill } = lesson;
    recommendations.push({ course_id, course_title, lesson_id, lesson_title, reason, skill });
    if (recommendations.length === 5) break;
  }
  return recommendations;
}

export async function getLearningRecommendations(userId) {
  const [lessons, paths] = await Promise.all([
    prisma.$queryRawUnsafe(
      `WITH eligible AS (
        SELECT e.id enrollment_id,c.id course_id,c.title course_title,e.enrolled_at,
          l.id lesson_id,l.title lesson_title,cs.order_index section_order,l.order_index lesson_order,
          e.last_accessed_lesson_id=l.id last_accessed,
          COALESCE(lp.is_completed,FALSE) complete
        FROM enrollments e JOIN courses c ON c.id=e.course_id
        JOIN course_sections cs ON cs.course_id=c.id JOIN lessons l ON l.section_id=cs.id
        LEFT JOIN lesson_progress lp ON lp.enrollment_id=e.id AND lp.lesson_id=l.id
        WHERE e.user_id=$1::uuid AND e.status='active' AND c.is_published
          AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
          AND NOW() >= e.enrolled_at + COALESCE(l.available_after_days,0) * INTERVAL '1 day'
      ), evidence AS (
        SELECT el.*,a.id assessment_id, a.is_mandatory,
          CASE WHEN a.assessment_type='quiz' AND qa.attempts>0 AND NOT qa.passed
                 AND (a.max_attempts IS NULL OR qa.attempts<a.max_attempts) THEN 'retry'
               WHEN a.assessment_type IN ('assignment','project') AND sub.status='failed' THEN 'retry'
               WHEN a.assessment_type='quiz' AND qa.attempts=0 THEN 'submit'
               WHEN a.assessment_type IN ('assignment','project') AND sub.id IS NULL THEN 'submit'
          END action
        FROM eligible el JOIN assessments a ON a.lesson_id=el.lesson_id
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int attempts,COALESCE(BOOL_OR(passed),false) passed
          FROM quiz_attempts WHERE enrollment_id=el.enrollment_id AND assessment_id=a.id
        ) qa ON a.assessment_type='quiz'
        LEFT JOIN assignment_submissions sub ON sub.enrollment_id=el.enrollment_id AND sub.assessment_id=a.id
        WHERE a.assessment_type IN ('quiz','assignment','project')
      ), candidates AS (
        SELECT ev.course_id,ev.course_title,ev.lesson_id,ev.lesson_title,ev.enrolled_at,ev.section_order,
          ev.lesson_order,ev.last_accessed,ev.action reason,skill.title skill,
          CASE WHEN ev.action='retry' AND skill.title IS NOT NULL THEN 0
               WHEN ev.action='retry' THEN 1 WHEN skill.title IS NOT NULL THEN 2 ELSE 3 END priority
        FROM evidence ev LEFT JOIN course_competency_settings settings ON settings.course_id=ev.course_id
        LEFT JOIN LATERAL (
          SELECT item->>'title' title FROM jsonb_array_elements(settings.competencies) WITH ORDINALITY AS skills(item,position)
          WHERE (item->'assessment_ids') ? ev.assessment_id::text ORDER BY position LIMIT 1
        ) skill ON TRUE
        WHERE ev.action IS NOT NULL AND (ev.is_mandatory OR skill.title IS NOT NULL)
        UNION ALL
        SELECT course_id,course_title,lesson_id,lesson_title,enrolled_at,section_order,lesson_order,last_accessed,
          'continue',NULL,4 FROM eligible WHERE NOT complete
      ), ranked AS (
        SELECT *,ROW_NUMBER() OVER (PARTITION BY course_id ORDER BY priority,last_accessed DESC NULLS LAST,
          section_order,lesson_order,lesson_id,skill) course_rank FROM candidates
      )
      SELECT * FROM ranked WHERE course_rank=1 ORDER BY priority,enrolled_at DESC,course_id LIMIT 5`,
      userId,
    ),
    readLearnerPaths(userId),
  ]);
  return {
    lessons: recommendCourseLessons(lessons),
    paths: paths.filter((path) => path.published && path.next_step >= 0).slice(0, 5)
      .map((path) => ({ id: path.id, title: path.title, next_course: path.steps[path.next_step].title })),
  };
}
