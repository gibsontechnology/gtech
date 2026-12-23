CREATE TABLE IF NOT EXISTS lesson_cmi5_units (
  lesson_id uuid PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  title text NOT NULL,
  launch_url text NOT NULL,
  publisher_id text NOT NULL,
  move_on text NOT NULL CHECK(move_on IN ('Completed','Passed','CompletedAndPassed','CompletedOrPassed','NotApplicable'))
);
CREATE TABLE IF NOT EXISTS cmi5_launch_sessions (
  id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  unit jsonb NOT NULL,
  fetch_hash text UNIQUE,
  authorization_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT(now()+INTERVAL '4 hours'),
  terminated_at timestamptz
);
CREATE INDEX IF NOT EXISTS ix_cmi5_sessions_expiry ON cmi5_launch_sessions(expires_at);
CREATE TABLE IF NOT EXISTS cmi5_statements (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES cmi5_launch_sessions(id) ON DELETE CASCADE,
  verb text NOT NULL,
  statement jsonb NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(session_id,verb)
);
