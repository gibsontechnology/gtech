CREATE TABLE IF NOT EXISTS timed_quiz_sessions (
  id UUID PRIMARY KEY,
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  questions JSONB NOT NULL,
  answers JSONB NOT NULL DEFAULT '[]',
  passing_score INTEGER NOT NULL,
  question_seconds INTEGER,
  quiz_deadline TIMESTAMPTZ,
  question_deadline TIMESTAMPTZ,
  result JSONB
);

CREATE UNIQUE INDEX IF NOT EXISTS ix_pending_timed_quiz_session
  ON timed_quiz_sessions (enrollment_id, assessment_id) WHERE result IS NULL;
