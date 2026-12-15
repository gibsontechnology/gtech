import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { learnerFollowUp } from './learning-insights.js';

export const gradebookCategories = ['quiz', 'assignment', 'project'];
const defaultSettings = {
  weights: { quiz: 34, assignment: 33, project: 33 }, mastery_threshold: 70, revision: 0,
};

function settingsOut(row) {
  if (!row) return defaultSettings;
  return {
    weights: { quiz: row.quiz_weight, assignment: row.assignment_weight, project: row.project_weight },
    mastery_threshold: row.mastery_threshold,
    revision: row.revision,
  };
}

export async function saveGradebookSettings(courseId, { weights, mastery_threshold, revision }) {
  const values = [courseId, weights.quiz, weights.assignment, weights.project, mastery_threshold];
  const rows = revision === 0
    ? await prisma.$queryRawUnsafe(
      `INSERT INTO course_gradebook_settings(course_id,quiz_weight,assignment_weight,project_weight,mastery_threshold)
       VALUES($1::uuid,$2,$3,$4,$5) ON CONFLICT(course_id) DO NOTHING RETURNING *`, ...values,
    )
    : await prisma.$queryRawUnsafe(
      `UPDATE course_gradebook_settings
       SET quiz_weight=$2,assignment_weight=$3,project_weight=$4,mastery_threshold=$5,revision=revision+1
       WHERE course_id=$1::uuid AND revision=$6 RETURNING *`, ...values, revision,
    );
  if (!rows.length) throw new HttpError(409, 'Gradebook settings changed. Refresh before saving again.');
  return settingsOut(rows[0]);
}

export async function saveCourseCompetencies(courseId, { competencies, revision }) {
  return prisma.$transaction(async (tx) => {
    const assessments = await tx.$queryRawUnsafe(
      `SELECT a.id FROM assessments a JOIN lessons l ON l.id=a.lesson_id
       JOIN course_sections cs ON cs.id=l.section_id
       WHERE cs.course_id=$1::uuid AND a.assessment_type IN ('quiz','assignment','project')`, courseId,
    );
    const allowed = new Set(assessments.map(({ id }) => id));
    if (competencies.some((skill) => skill.assessment_ids.some((id) => !allowed.has(id)))) {
      throw new HttpError(422, 'Use only existing assessments from this course.');
    }
    const values = [courseId, JSON.stringify(competencies)];
    const [saved] = revision === 0
      ? await tx.$queryRawUnsafe(
        `INSERT INTO course_competency_settings(course_id,competencies) VALUES($1::uuid,$2::jsonb)
         ON CONFLICT(course_id) DO NOTHING RETURNING competencies,revision`, ...values,
      )
      : await tx.$queryRawUnsafe(
        `UPDATE course_competency_settings SET competencies=$2::jsonb,revision=revision+1
         WHERE course_id=$1::uuid AND revision=$3 RETURNING competencies,revision`, ...values, revision,
      );
    if (!saved) throw new HttpError(409, 'Competencies changed. Refresh before saving again.');
    return saved;
  });
}

export function competencyProgress(competencies, cells) {
  const byAssessment = new Map(cells.map((cell) => [cell.assessment_id, cell]));
  return competencies.map(({ id, assessment_ids }) => {
    const evidence = assessment_ids.map((assessmentId) => byAssessment.get(assessmentId));
    const passed = evidence.filter((cell) => cell?.status === 'passed').length;
    const status = evidence.some((cell) => !cell) ? 'needs_mapping'
      : passed === evidence.length ? 'demonstrated'
        : evidence.some((cell) => cell.status === 'failed') ? 'needs_practice' : 'pending';
    return { id, status, passed, total: evidence.length };
  });
}

export function summarizeGradebookLearner(assessments, records, settings, enrolledAt, now) {
  const totals = Object.fromEntries(gradebookCategories.map((category) => [category, { sum: 0, count: 0 }]));
  const statuses = { passed: 0, failed: 0, awaiting_grade: 0, missing: 0, locked: 0 };
  let requiredOutstanding = 0;
  const cells = assessments.map((assessment) => {
    const record = records.get(assessment.id);
    const locked = now.getTime() < enrolledAt.getTime() + (assessment.available_after_days ?? 0) * 86_400_000;
    let status = locked ? 'locked' : 'missing';
    let score = null;
    if (record) {
      status = record.status;
      if (record.score_percent != null) {
        score = Number(record.score_percent);
        const total = totals[assessment.category];
        total.sum += score;
        total.count++;
      }
    }
    statuses[status]++;
    if (assessment.required && status !== 'passed') requiredOutstanding++;
    return { assessment_id: assessment.id, status, score_percent: score };
  });

  let sum = 0;
  let includedWeight = 0;
  const categoryScores = {};
  for (const category of gradebookCategories) {
    const { sum: grades, count } = totals[category];
    const average = count ? grades / count : null;
    categoryScores[category] = average;
    if (average !== null) {
      sum += average * settings.weights[category];
      includedWeight += settings.weights[category];
    }
  }
  const weightedScore = includedWeight ? sum / includedWeight : null;
  return {
    cells, statuses, category_scores: categoryScores, required_outstanding: requiredOutstanding,
    weighted_score: weightedScore,
    mastered: weightedScore !== null && weightedScore >= settings.mastery_threshold && requiredOutstanding === 0,
  };
}

export async function getCourseGradebook(courseId, { page, pageSize, search, includeWithdrawn = false }) {
  return prisma.$transaction(async (tx) => {
    const [settings] = await tx.$queryRawUnsafe(
      'SELECT * FROM course_gradebook_settings WHERE course_id=$1::uuid', courseId,
    );
    const [roster] = await tx.$queryRawUnsafe(
      `WITH matching AS (
         SELECT e.id,e.enrolled_at,e.status,u.full_name,u.email
         FROM enrollments e JOIN users u ON u.id=e.user_id
         WHERE e.course_id=$1::uuid
           AND (e.status IN ('active','completed') OR ($5::boolean AND e.status='dropped'))
           AND (strpos(lower(COALESCE(u.full_name,'')),lower($2))>0 OR strpos(lower(u.email),lower($2))>0)
       ), page AS (
         SELECT * FROM matching ORDER BY lower(COALESCE(full_name,email)),id LIMIT $3 OFFSET $4
       ), activity AS (
         SELECT p.*,GREATEST(p.enrolled_at,
           (SELECT MAX(updated_at) FROM lesson_progress WHERE enrollment_id=p.id),
           (SELECT MAX(submitted_at) FROM quiz_attempts WHERE enrollment_id=p.id),
           (SELECT MAX(submitted_at) FROM assignment_submissions WHERE enrollment_id=p.id)
         ) last_activity FROM page p
       )
       SELECT (SELECT COUNT(*)::int FROM matching) total, NOW() now,
         COALESCE(jsonb_agg(activity ORDER BY lower(COALESCE(full_name,email)),id),'[]') learners FROM activity`,
      courseId, search, pageSize, (page - 1) * pageSize, includeWithdrawn,
    );
    const assessments = await tx.$queryRawUnsafe(
      `SELECT a.id,a.title,l.title lesson_title,cs.title section_title,a.assessment_type category,
         a.is_mandatory required,l.available_after_days
       FROM assessments a JOIN lessons l ON l.id=a.lesson_id JOIN course_sections cs ON cs.id=l.section_id
       WHERE cs.course_id=$1::uuid AND a.assessment_type IN ('quiz','assignment','project')
       ORDER BY cs.order_index,cs.id,l.order_index,l.id,a.order_index,a.id`, courseId,
    );
    const records = roster.learners.length ? await tx.$queryRawUnsafe(
      `WITH roster AS (
         SELECT value::uuid id FROM jsonb_array_elements_text($1::jsonb)
       ), course_assessments AS (
         SELECT id,assessment_type FROM assessments
         WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text($2::jsonb))
       )
       SELECT qa.enrollment_id,qa.assessment_id,MAX(qa.score_percent) score_percent,
         CASE WHEN BOOL_OR(qa.passed) THEN 'passed' ELSE 'failed' END status
       FROM quiz_attempts qa JOIN roster r ON r.id=qa.enrollment_id
       JOIN course_assessments a ON a.id=qa.assessment_id AND a.assessment_type='quiz'
       GROUP BY qa.enrollment_id,qa.assessment_id
       UNION ALL
       SELECT sub.enrollment_id,sub.assessment_id,
         CASE WHEN sub.status='submitted' THEN NULL ELSE sub.score_percent END score_percent,
         CASE WHEN sub.status='submitted' THEN 'awaiting_grade' ELSE sub.status END status
       FROM assignment_submissions sub JOIN roster r ON r.id=sub.enrollment_id
       JOIN course_assessments a ON a.id=sub.assessment_id AND a.assessment_type IN ('assignment','project')`,
      JSON.stringify(roster.learners.map(({ id }) => id)), JSON.stringify(assessments.map(({ id }) => id)),
    ) : [];
    const byLearner = new Map(roster.learners.map(({ id }) => [id, new Map()]));
    for (const record of records) byLearner.get(record.enrollment_id).set(record.assessment_id, record);
    const normalizedSettings = settingsOut(settings);
    const [competencySettings] = await tx.$queryRawUnsafe(
      'SELECT competencies,revision FROM course_competency_settings WHERE course_id=$1::uuid', courseId,
    );
    const competency = competencySettings ?? { competencies: [], revision: 0 };
    return {
      settings: normalizedSettings, assessments, page, page_size: pageSize, total: roster.total,
      competency,
      learners: roster.learners.map(({ id, full_name, email, status, enrolled_at, last_activity }) => {
        const grades = summarizeGradebookLearner(assessments, byLearner.get(id), normalizedSettings, new Date(enrolled_at), roster.now);
        const progress = competencyProgress(competency.competencies, grades.cells);
        return {
          id, full_name, email, status, ...grades, competency_progress: progress, last_activity,
          follow_up: learnerFollowUp(status, last_activity, roster.now, grades.cells, progress),
        };
      }),
    };
  }, { isolationLevel: 'RepeatableRead' });
}

