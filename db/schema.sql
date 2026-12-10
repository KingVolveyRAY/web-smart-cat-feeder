BEGIN;

CREATE TABLE IF NOT EXISTS pawsense_telemetry (
  device_id text PRIMARY KEY,
  observed_at timestamptz NOT NULL,
  data jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS pawsense_schedules (
  id uuid PRIMARY KEY,
  device_id text NOT NULL,
  time_of_day text NOT NULL CHECK (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  grams smallint NOT NULL CHECK (grams BETWEEN 10 AND 100),
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (device_id, time_of_day)
);

CREATE TABLE IF NOT EXISTS pawsense_events (
  device_id text NOT NULL,
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cat_detected', 'feeding_verified', 'consumption', 'scheduled_feed', 'jam')),
  observed_at timestamptz NOT NULL,
  food_g double precision,
  water_ml double precision,
  dispensed_g double precision,
  confidence double precision,
  snapshot bytea,
  PRIMARY KEY (device_id, id)
);

CREATE INDEX IF NOT EXISTS pawsense_events_history
  ON pawsense_events (device_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS pawsense_events_snapshots
  ON pawsense_events (device_id, observed_at DESC) WHERE snapshot IS NOT NULL;

CREATE TABLE IF NOT EXISTS pawsense_meals (
  device_id text NOT NULL,
  id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  portion_g double precision NOT NULL CHECK (portion_g BETWEEN 0.1 AND 5000),
  leftover_g double precision NOT NULL CHECK (leftover_g BETWEEN 0 AND portion_g),
  cat_seen boolean NOT NULL,
  PRIMARY KEY (device_id, id)
);

CREATE INDEX IF NOT EXISTS pawsense_meals_history
  ON pawsense_meals (device_id, recorded_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS pawsense_commands (
  id uuid PRIMARY KEY,
  device_id text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'completed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '2 minutes',
  lease_until timestamptz,
  dispensed_g double precision
);

CREATE INDEX IF NOT EXISTS pawsense_commands_device
  ON pawsense_commands (device_id, created_at DESC);

COMMIT;
