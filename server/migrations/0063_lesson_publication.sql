CREATE TABLE IF NOT EXISTS lesson_content_versions (
  id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('in_review','published','archived','rejected')),
  snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
  author_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewer_id uuid REFERENCES users(id) ON DELETE SET NULL,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  reviewed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_lesson_published_version
  ON lesson_content_versions(lesson_id) WHERE status='published';
CREATE UNIQUE INDEX IF NOT EXISTS ux_lesson_review_version
  ON lesson_content_versions(lesson_id) WHERE status='in_review';
