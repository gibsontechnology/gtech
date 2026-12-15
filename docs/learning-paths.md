# Learning paths

In **Teaching courses → Manage learning paths**, create a draft, select
courses, and move them into the order learners should follow. A step can
require completion of the preceding course. Clear that option to make the
step independently available. Staff can add courses they manage. Publishing
requires all selected courses to be published and any prerequisites inside
the path to precede the courses that depend on them.

Learners can discover published paths from the course catalog, sign in,
join, and use **My learning paths** to continue. Existing course completions
count as soon as a learner joins. A course that becomes unavailable keeps
its place in the sequence. Unpublishing a path pauses it for its members.

Step locks apply inside the path. The path opens the existing course page
or player. Standalone enrollment still follows the course's own rules for
prerequisites, payment and access codes. Joining a path does not enroll the
learner in its courses. Changes to the path apply to current members.

## API

Paths are under `/api/v1/courses/paths`.

| Method and path | Behavior |
| --- | --- |
| GET `/` | List published path summaries. |
| GET `/mine` | List the signed-in learner's memberships and progress. |
| GET `/{path_id}` | Read progress for a published path or an existing membership. |
| POST `/{path_id}/join` | Join a published path. Retrying preserves the membership. |
| GET `/{path_id}/steps/{position}?revision={revision}` | Open a zero-based step after checking membership, revision, and eligibility. |
| GET `/manage` | List editable paths. |
| POST `/manage` | Create a path with `title`, `description`, `published`, and ordered `steps` containing `course_id` and `requires_previous`. |
| PUT `/manage/{path_id}` | Save a full edit using the current `revision`. |
