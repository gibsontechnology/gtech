CREATE TABLE IF NOT EXISTS lesson_accessibility (
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  language text NOT NULL,
  language_name text NOT NULL,
  transcript text NOT NULL DEFAULT '',
  captions text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(lesson_id,language),
  CHECK(transcript<>'' OR captions IS NOT NULL)
);
