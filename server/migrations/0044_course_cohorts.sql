CREATE TABLE IF NOT EXISTS course_cohorts (
  id UUID PRIMARY KEY,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_course_cohorts_course ON course_cohorts (course_id);

CREATE TABLE IF NOT EXISTS course_cohort_members (
  cohort_id UUID NOT NULL REFERENCES course_cohorts(id) ON DELETE CASCADE,
  enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  PRIMARY KEY (cohort_id, enrollment_id)
);
CREATE INDEX IF NOT EXISTS ix_course_cohort_members_enrollment ON course_cohort_members (enrollment_id);

CREATE TABLE IF NOT EXISTS course_cohort_posts (
  id UUID PRIMARY KEY,
  cohort_id UUID NOT NULL REFERENCES course_cohorts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('announcement','live_session','office_hours')),
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  meeting_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind='announcement' AND starts_at IS NULL AND ends_at IS NULL AND meeting_url IS NULL)
    OR (kind<>'announcement' AND starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at>starts_at))
);
CREATE INDEX IF NOT EXISTS ix_course_cohort_posts_cohort ON course_cohort_posts (cohort_id, created_at DESC);
