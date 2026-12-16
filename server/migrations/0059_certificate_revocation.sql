ALTER TABLE certificates ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS revoked_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS revocation_reason text;
