CREATE TABLE IF NOT EXISTS course_bundles (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL,
  price_cents integer NOT NULL CHECK(price_cents=0 OR price_cents BETWEEN 50 AND 10000000),
  currency varchar(3) NOT NULL,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS course_bundle_courses (
  bundle_id uuid NOT NULL REFERENCES course_bundles(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  position integer NOT NULL,
  PRIMARY KEY(bundle_id,course_id),
  UNIQUE(bundle_id,position)
);
CREATE TABLE IF NOT EXISTS course_bundle_purchases (
  id uuid PRIMARY KEY,
  bundle_id uuid NOT NULL REFERENCES course_bundles(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  course_ids uuid[] NOT NULL,
  amount_cents integer NOT NULL,
  currency varchar(3) NOT NULL,
  stripe_session_id text UNIQUE,
  status text NOT NULL CHECK(status IN ('pending','paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(bundle_id,user_id)
);
