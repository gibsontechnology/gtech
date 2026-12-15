# Assignment submissions and rubrics

In the course builder, create an assignment or project under **Quizzes &
Assessments**, then open **Rubric and submissions**. Add grading criteria
with maximum points and optional descriptions. A submission retains the
rubric and passing threshold from when it was submitted. Existing work
without a rubric uses a percentage grade.

Learners can submit text, files, or both. Each revision accepts up to three
files at 3 MB per file. Supported formats are PDF, JPEG, PNG, TXT and
Markdown. Files are stored with their submission revisions in PostgreSQL.
Downloads require authentication and are sent as attachments. Only the
submitting learner or course staff with permission can download them.
File checks cover format and size. This workflow does not scan for malware
or plagiarism.

An ungraded or failed submission can be resubmitted. Attach each file that
should appear on the new revision. Instructors can still view earlier
submissions, grades, feedback and files. A passed submission is locked.
The server rejects a grade submitted for a stale revision.

The grade is the total awarded points divided by the total available
points, multiplied by 100. For example, 30 points out of 40 is 75%.

## API

Routes are relative to `/api/v1/courses`.

| Method and path | Request |
| --- | --- |
| GET `/assessments/{id}/submissions/me` | Get the authenticated learner's latest submission. |
| POST `/assessments/{id}/submissions` | JSON may contain `submission` and `expected_revision`. Multipart supports the same fields plus repeated `attachments`. Include the latest revision when resubmitting. |
| PATCH `/assessments/{id}/rubric` | Authorized course staff send `rubric`, an array of up to 12 criteria with `title`, optional `description`, and integer `max_points`. |
| GET `/assessments/{id}/submissions` | Authorized course staff list the latest submissions. |
| GET `/assignment-submissions/{id}/revisions` | Authorized course staff list submission revisions with file metadata. |
| PATCH `/assignment-submissions/{id}/grade` | Authorized course staff send `revision`, optional `feedback`, and either `criterion_scores` in rubric order or `score_percent` for work without a rubric. |
| GET `/assignment-submissions/{id}/my-attachments/{fileId}` | The learner downloads their own file. |
| GET `/assignment-submissions/{id}/attachments/{fileId}` | Authorized course staff download a file. |
