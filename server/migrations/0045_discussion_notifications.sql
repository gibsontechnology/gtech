CREATE TABLE IF NOT EXISTS discussion_notifications (
  recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id UUID NOT NULL REFERENCES lesson_comments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('reply', 'mention')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  PRIMARY KEY (recipient_id, comment_id)
);

CREATE INDEX IF NOT EXISTS ix_discussion_notifications_inbox
  ON discussion_notifications (recipient_id, created_at DESC, comment_id);
