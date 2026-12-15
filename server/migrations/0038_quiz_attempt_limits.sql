ALTER TABLE assessments ADD COLUMN IF NOT EXISTS max_attempts INTEGER
  CHECK (max_attempts BETWEEN 1 AND 100);
