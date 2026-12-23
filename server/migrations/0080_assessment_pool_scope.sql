DO $$
DECLARE old_check text;
BEGIN
  FOR old_check IN
    SELECT conname FROM pg_constraint
      WHERE conrelid='assessments'::regclass AND contype='c'
        AND conname<>'ck_assessments_question_pool_scope'
        AND pg_get_constraintdef(oid) LIKE '%question_pool_size%'
        AND pg_get_constraintdef(oid) LIKE '%assessment_type%'
  LOOP
    EXECUTE format('ALTER TABLE assessments DROP CONSTRAINT %I',old_check);
  END LOOP;
END $$;
ALTER TABLE assessments DROP CONSTRAINT IF EXISTS ck_assessments_question_pool_scope;
ALTER TABLE assessments ADD CONSTRAINT ck_assessments_question_pool_scope
  CHECK (question_pool_size IS NULL OR (assessment_type='quiz' AND question_pool_size BETWEEN 1 AND 200));
