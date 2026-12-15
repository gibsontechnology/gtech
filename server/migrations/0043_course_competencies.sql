CREATE TABLE IF NOT EXISTS course_competency_settings (
  course_id UUID PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  competencies JSONB NOT NULL CHECK (jsonb_typeof(competencies) = 'array'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);

ALTER TABLE team_member_projects ADD COLUMN IF NOT EXISTS is_organizational BOOLEAN NOT NULL DEFAULT FALSE;
