CREATE TABLE IF NOT EXISTS lesson_lti_tools (
  lesson_id uuid PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  deployment_id text NOT NULL,
  title text NOT NULL,
  login_url text NOT NULL,
  target_url text NOT NULL,
  redirect_url text NOT NULL
);
CREATE TABLE IF NOT EXISTS lesson_lti_sessions (
  token_hash text PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  tool jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT(NOW()+INTERVAL '5 minutes')
);
CREATE INDEX IF NOT EXISTS ix_lesson_lti_sessions_expiry ON lesson_lti_sessions(expires_at);
