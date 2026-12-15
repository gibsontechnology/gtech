# Course gradebook

Authorized course staff can open **Teaching courses** from the account menu,
select a course, and open its gradebook. The course builder also has a
**Gradebook** button. The roster includes active and completed learners.
Instructors can search by name or email, page through results, and open
the assessment breakdown for an individual learner.

## Grading rules

- The gradebook uses the highest recorded quiz score and the current
  assignment or project grade. A quiz counts as passed when any attempt
  passed. A revision awaiting review has no current grade.
- Missing, awaiting grading, and locked work are separate statuses. An
  actual score of zero counts as a grade.
- Each category averages its graded assessments. The course average uses
  those category averages and their configured weights. Categories with no
  graded work are omitted from the average, and a category weighted at zero
  does not contribute to it. Until a positively weighted category contains a
  grade, the course grade is blank.
- Mastery requires the weighted score to meet the configured threshold and
  every required assessment to be passed, including those scheduled to
  unlock later. Gradebook mastery is separate from course completion and
  certificate issuance.
- The default weights are quizzes 34%, assignments 33%, and projects 33%,
  with a 70% mastery threshold. Settings affect the live course gradebook.
  They do not change recorded assessment grades.

## Competencies

Open **Course competencies** in the gradebook to define a skill and select
the quizzes, assignments, or projects that demonstrate it. A learner
demonstrates the skill when all mapped assessments are passed. Failed
evidence shows **Needs practice** and missing, locked, or ungraded evidence
shows **Awaiting evidence**, unless another assessment has failed. If a
mapped assessment is deleted, the gradebook flags the mapping for repair.

## API

Both endpoints require an authenticated course manager with access to the
specified course. The base path is
`/api/v1/courses/admin/{course_id}/gradebook`.

| Method | Request | Response |
| --- | --- | --- |
| GET | Optional `page`, `page_size` (5–50), and `search` parameters | Grading settings, assessment metadata, and the filtered roster page with scores, statuses and mastery. |
| PATCH `/settings` | Send integer `weights.quiz`, `weights.assignment`, `weights.project`, `mastery_threshold` and the current `revision`. | Saved settings and the next revision. Concurrent edits return 409. |
| PUT `/competencies` | Send the current competency `revision` and a `competencies` array. Each entry has `id`, `title`, `description`, and `assessment_ids` belonging to the course. | Saved definitions and the next revision. Learner evidence appears in the gradebook response. |
