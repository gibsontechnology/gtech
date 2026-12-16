ALTER TABLE course_cohorts ADD COLUMN IF NOT EXISTS registration_open timestamptz;
ALTER TABLE course_cohorts ADD COLUMN IF NOT EXISTS registration_close timestamptz;
ALTER TABLE course_cohorts ADD COLUMN IF NOT EXISTS seat_limit integer CHECK(seat_limit BETWEEN 1 AND 10000);
ALTER TABLE course_cohorts ADD COLUMN IF NOT EXISTS self_registration boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS course_cohort_waitlist (
  cohort_id uuid NOT NULL REFERENCES course_cohorts(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(cohort_id,enrollment_id)
);
CREATE INDEX IF NOT EXISTS ix_course_waitlist_queue ON course_cohort_waitlist(cohort_id,queued_at,enrollment_id);
