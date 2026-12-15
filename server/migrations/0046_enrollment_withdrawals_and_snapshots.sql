ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS withdrawal_reason VARCHAR(500);

CREATE TABLE IF NOT EXISTS course_engagement_snapshots (
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  snapshot_month DATE NOT NULL CHECK (EXTRACT(DAY FROM snapshot_month) = 1),
  captured_at TIMESTAMPTZ NOT NULL,
  report JSONB NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  PRIMARY KEY (course_id, snapshot_month)
);
