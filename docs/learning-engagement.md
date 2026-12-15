# Learning recommendations and cohorts

## Learner recommendations

Open **My Learning** to see recommended lessons and the next available
course in joined learning paths. The service ranks retryable assessment
work first, followed by missing competency evidence, outstanding required
assessments, and available unfinished lessons. It suggests at most one
lesson per course and up to five courses. The recommendations use existing
course records and do not change grades, course access, or certificates.

## Instructor follow-up

The gradebook shows follow-up indicators for active enrollments. **No
recorded activity for 14+ days** considers enrollment date, recorded
lesson progress, quiz attempts, and assignment submissions. Viewing a
lesson without saving progress does not count. **Practice may help** uses
failed assessment or competency evidence. These are prompts for instructor
review. They do not estimate dropout probability or send messages.

## Cohorts and calendar

In **Course Builder → Cohorts**, create a cohort and add learners already
enrolled in the course. Publish announcements, or schedule live sessions
and office hours with a start time, end time, and optional HTTPS meeting
link. Sessions use an external meeting provider. The site displays times
in each user's local time zone and keeps past sessions separate.

The **Cohort calendar and announcements** section in **My Learning** shows
updates for the signed-in learner's memberships. Course enrollment and
publication checks still apply. Each cohort displays its 100 most recently
created posts. Updates are in-app only.

Learner endpoints are `GET /api/v1/courses/my/recommendations` and
`GET /api/v1/courses/my/cohorts`. The course-scoped management routes
are under `/api/v1/courses/admin/{course_id}/cohorts`.

## Discussions and inbox

Learners can reply to comments in an available lesson, including replies
already inside the thread. **Mention participants** lets them notify up to
five people who have posted in that lesson. The reply author receives one
notification even when also selected as a mention. New threads support
up to eight levels including the root.

**Discussion inbox** in **My Learning** and **Teaching courses** links
to the comment and supports marking one item or all items read. It shows
the latest 50 available notifications and counts all available unread
items. Access is checked again whenever the inbox loads. Delivery is
in-app. Instructors can open discussions from a selected lesson in the
course builder and delete comments when moderating. Deleting a comment
also removes its replies and their notifications.

Learner routes use `/api/v1/courses/my/discussion-inbox` for GET and
`/api/v1/courses/my/discussion-inbox/read` for PATCH. PATCH accepts
`{ "comment_id": "<uuid>" }` or a null comment ID to mark all read.
Posting to the existing lesson comments endpoint accepts optional
`parent_comment_id` and `mention_ids` alongside the comment text.

## Course engagement

Open **Course engagement** in the gradebook to see the enrollment,
active, completed, and inactive counts for the full course. Average
progress uses active and completed enrollments. Inactivity uses the same
14-day recorded activity window as the gradebook follow-up indicator.
The live report includes each cohort's current membership and 12 groups
by original enrollment month in UTC. Each intake row shows current
outcomes for those learners.

The dropout rate is recorded dropped enrollments divided by all
enrollment records in the group. Inactive learners count as active.
Previously deleted enrollments are absent from the denominator and
numerator. Competency rates use active and completed enrollments, with
credit only for passing every mapped assessment. Missing mappings are
flagged for repair. Groups without enrollment records have no dropout rate.
The summary is available at
`GET /api/v1/courses/admin/{course_id}/gradebook/engagement` to staff
with permission to manage the course.

### Enrollment withdrawals

Use **Withdraw learner** in the course enrollment list. Staff can record
an optional reason up to 500 characters. A withdrawal ends course access
and preserves the enrollment, lesson progress, assessment results, and
cohort membership. Staff can select **Include withdrawn learners** in the
gradebook to review previous results. Learners can see the withdrawn
status in **My Learning**. Withdrawal reasons are visible to authorized
staff.

Use `PATCH /api/v1/courses/admin/enrollments/{enrollment_id}/withdraw`
with an optional `reason` field. Course managers can withdraw active
enrollments. A repeated request returns the original withdrawal. Completed
enrollments return HTTP 409. The legacy enrollment DELETE route now
withdraws the learner and still returns HTTP 204 on success.

### Monthly snapshots

Open **Monthly snapshots** under **Course engagement** to compare up to
12 captured months and inspect the course, cohort, and competency
figures recorded at capture. The server checks hourly at minute 15 UTC
and saves the first successful snapshot for each course with enrollments
each UTC month. Each report shows the actual capture time and keeps the
cohort titles and aggregate figures from that date. Months without a
successful capture have no entry. Snapshot collection begins after
migration 0046 is applied and the server scheduler runs.

Course managers can read the history at
`GET /api/v1/courses/admin/{course_id}/gradebook/engagement/history`.
