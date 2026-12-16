ALTER TABLE assessments ADD COLUMN IF NOT EXISTS question_pool_size integer
  CHECK (question_pool_size BETWEEN 1 AND 200 AND assessment_type = 'quiz');

ALTER TABLE quiz_questions ADD COLUMN IF NOT EXISTS max_points integer NOT NULL DEFAULT 1
  CHECK (max_points BETWEEN 1 AND 100);
ALTER TABLE quiz_questions ADD COLUMN IF NOT EXISTS partial_credit boolean NOT NULL DEFAULT false
  CHECK (NOT partial_credit OR is_multi_select);

CREATE TABLE IF NOT EXISTS quiz_attempt_items (
  attempt_id uuid NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
  question_id uuid NOT NULL,
  position integer NOT NULL,
  question_text text NOT NULL,
  max_points integer NOT NULL CHECK (max_points > 0),
  earned_points numeric(12,6) NOT NULL CHECK (earned_points BETWEEN 0 AND max_points),
  fully_correct boolean NOT NULL,
  skipped boolean NOT NULL,
  PRIMARY KEY (attempt_id, position)
);

CREATE TABLE IF NOT EXISTS quiz_accommodations (
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  time_percent integer NOT NULL CHECK (time_percent BETWEEN 100 AND 400),
  PRIMARY KEY (assessment_id, enrollment_id)
);
