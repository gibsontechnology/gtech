# Timed quizzes

In the course builder, set a quiz-wide time limit, a per-question limit, or
both. Learners explicitly start or resume the quiz in the course player.
Timed quizzes display one question at a time. Submitting or skipping a
question locks it and moves to the next. The server snapshots the questions
and passing score when the learner starts.

The quiz-wide clock keeps running if the learner leaves. The per-question
clock starts when the server opens that question. Only submitted answers
survive a refresh. When a question deadline passes, the server records a
skip and opens the next question on the next request. When the overall
deadline passes, the next request finalizes the attempt with the answers
the server accepted before the deadline. Expired attempts count toward the
configured limit when finalized.

Learners can resume from another tab or device. A duplicate submission for
an earlier question returns the current question, and a duplicate final
submission returns the recorded result. Detailed review is released after
a pass or after the final permitted attempt.

## Learner API

Both operations require a bearer token and active enrollment in the
published course, and respect the lesson's scheduled release. Requests
and responses use JSON.

| Method and path | Body | Behavior |
| --- | --- | --- |
| POST `/api/v1/courses/assessments/{assessment_id}/timed-session` | `{}` or `{"previous_session_id":"<uuid>"}` | Start or resume, or retrieve the last result. Pass that result's session ID to request a new attempt. |
| POST `/api/v1/courses/assessments/{assessment_id}/timed-session/{session_id}/answer` | `{"question_index":0,"answer":0}` | Submit the current question's answer and return the next question or result. An answer is a zero-based option index, an array of indices for multi-select, or null to skip. |

An active response includes `id`, the current `question`, `question_index`,
`question_count`, `server_time`, `quiz_deadline`, and `question_deadline`.
Deadlines are ISO timestamps or null. A finished response includes `id`
and `result` with the grade, pass flag, attempt number, remaining attempts
(null for unlimited), and any available review.

Responses include 403 for missing authentication, 404 for an unavailable
quiz or session, 409 for an exhausted limit or incompatible quiz mode,
422 for invalid inputs, and 429 for rate limiting. The existing bulk
submission endpoint is available for untimed quizzes.
