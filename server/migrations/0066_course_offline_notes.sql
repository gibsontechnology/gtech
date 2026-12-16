ALTER TABLE courses ADD COLUMN IF NOT EXISTS offline_notes_enabled boolean NOT NULL DEFAULT false;
