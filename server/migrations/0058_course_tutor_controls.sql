ALTER TABLE courses ADD COLUMN IF NOT EXISTS tutor_enabled boolean NOT NULL DEFAULT true;
