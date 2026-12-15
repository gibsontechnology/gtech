CREATE TABLE IF NOT EXISTS course_gradebook_settings (
  course_id UUID PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  quiz_weight INTEGER NOT NULL CHECK (quiz_weight BETWEEN 0 AND 100),
  assignment_weight INTEGER NOT NULL CHECK (assignment_weight BETWEEN 0 AND 100),
  project_weight INTEGER NOT NULL CHECK (project_weight BETWEEN 0 AND 100),
  mastery_threshold INTEGER NOT NULL CHECK (mastery_threshold BETWEEN 0 AND 100),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (quiz_weight + assignment_weight + project_weight = 100)
);
