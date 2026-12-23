CREATE TABLE IF NOT EXISTS assignment_similarity_sources (
  id uuid PRIMARY KEY,
  assessment_id uuid NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
  source_url text,
  body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_assignment_similarity_sources_assessment
  ON assignment_similarity_sources(assessment_id,created_at,id);

ALTER TABLE assignment_attachments ADD COLUMN IF NOT EXISTS similarity_text text;
