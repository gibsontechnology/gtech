ALTER TABLE lesson_accessibility ADD COLUMN IF NOT EXISTS translated_title text NOT NULL DEFAULT '';
ALTER TABLE lesson_accessibility ADD COLUMN IF NOT EXISTS translated_notes text NOT NULL DEFAULT '';
ALTER TABLE lesson_accessibility DROP CONSTRAINT IF EXISTS lesson_accessibility_check;
ALTER TABLE lesson_accessibility DROP CONSTRAINT IF EXISTS ck_lesson_language_content;
ALTER TABLE lesson_accessibility ADD CONSTRAINT ck_lesson_language_content CHECK(
  transcript<>'' OR captions IS NOT NULL OR translated_title<>'' OR translated_notes<>''
);
