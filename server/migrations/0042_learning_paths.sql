CREATE TABLE IF NOT EXISTS learning_paths (
  id UUID PRIMARY KEY,
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  published BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS learning_path_steps (
  path_id UUID NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  course_title VARCHAR(255) NOT NULL,
  requires_previous BOOLEAN NOT NULL,
  PRIMARY KEY (path_id, position),
  UNIQUE (path_id, course_id)
);

CREATE TABLE IF NOT EXISTS learning_path_members (
  path_id UUID NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (path_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_learning_path_members_user ON learning_path_members (user_id, path_id);
