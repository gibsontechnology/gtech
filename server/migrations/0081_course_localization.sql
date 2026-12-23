CREATE TABLE IF NOT EXISTS course_translations (
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  language varchar(30) NOT NULL,
  language_name varchar(80) NOT NULL,
  title varchar(200) NOT NULL,
  description text NOT NULL,
  short_description varchar(500) NOT NULL DEFAULT '',
  section_titles jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(section_titles)='object'),
  PRIMARY KEY(course_id,language)
);
