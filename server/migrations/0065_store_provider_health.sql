CREATE TABLE IF NOT EXISTS store_provider_health (
  provider text PRIMARY KEY CHECK(provider IN ('stripe','paypal','momo')),
  status text NOT NULL CHECK(status IN ('unconfigured','reachable','unavailable')),
  latency_ms integer NOT NULL CHECK(latency_ms>=0),
  checked_at timestamptz NOT NULL DEFAULT NOW()
);
