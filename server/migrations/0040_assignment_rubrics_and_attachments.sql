ALTER TABLE assessments ADD COLUMN IF NOT EXISTS rubric JSONB NOT NULL DEFAULT '[]';
ALTER TABLE assignment_submissions ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS assignment_revisions (
  submission_id UUID NOT NULL REFERENCES assignment_submissions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  submission_text TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL,
  passing_score INTEGER NOT NULL CHECK (passing_score BETWEEN 0 AND 100),
  rubric JSONB NOT NULL DEFAULT '[]',
  criterion_scores JSONB,
  score_percent DOUBLE PRECISION,
  feedback TEXT,
  graded_at TIMESTAMPTZ,
  graded_by_id UUID REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (submission_id, revision)
);

INSERT INTO assignment_revisions
  (submission_id,revision,submission_text,submitted_at,passing_score,score_percent,feedback,graded_at,graded_by_id)
SELECT s.id,s.revision,s.submission_text,s.submitted_at,COALESCE(a.passing_score,70),s.score_percent,s.feedback,s.graded_at,s.graded_by_id
FROM assignment_submissions s JOIN assessments a ON a.id=s.assessment_id
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS assignment_attachments (
  id UUID PRIMARY KEY,
  submission_id UUID NOT NULL,
  revision INTEGER NOT NULL,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 3145728),
  content BYTEA NOT NULL CHECK (octet_length(content) = size_bytes),
  FOREIGN KEY (submission_id, revision) REFERENCES assignment_revisions(submission_id, revision) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ix_assignment_attachments_revision
  ON assignment_attachments (submission_id, revision);
