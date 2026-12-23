CREATE TABLE IF NOT EXISTS lesson_offline_files (
  id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  filename text NOT NULL,
  size_bytes int NOT NULL CHECK(size_bytes BETWEEN 1 AND 12582912),
  content bytea NOT NULL CHECK(octet_length(content)=size_bytes),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_lesson_offline_files ON lesson_offline_files(lesson_id,created_at,id);
