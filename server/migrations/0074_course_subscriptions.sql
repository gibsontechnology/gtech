ALTER TABLE course_bundles ADD COLUMN IF NOT EXISTS recurring_monthly boolean NOT NULL DEFAULT false;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS subscription_only boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS course_subscriptions (
  id uuid PRIMARY KEY,
  bundle_id uuid NOT NULL REFERENCES course_bundles(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  course_ids uuid[] NOT NULL,
  amount_cents integer NOT NULL CHECK(amount_cents>=50),
  currency varchar(3) NOT NULL,
  stripe_session_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  stripe_customer_id text,
  paid_until timestamptz,
  terminated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_course_subscriptions_open ON course_subscriptions(bundle_id,user_id) WHERE terminated_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_course_subscriptions_access ON course_subscriptions(user_id,paid_until);

CREATE OR REPLACE FUNCTION gtech_has_learning_access(p_user uuid,p_course uuid,p_subscription_only boolean)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT p_subscription_only OR EXISTS(
    SELECT 1 FROM course_subscriptions s WHERE s.user_id=p_user AND p_course=ANY(s.course_ids)
       AND s.paid_until>NOW() AND s.terminated_at IS NULL
  )
$$;
