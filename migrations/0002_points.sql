-- The History: every Point, with what its Source said about it.
CREATE TABLE point (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  geom geometry(Point, 4326) NOT NULL,
  recorded_at timestamptz NOT NULL,
  accuracy_m double precision,
  source text NOT NULL,
  -- json, not jsonb: the original metadata is kept as the Source wrote it, key order included.
  metadata json NOT NULL
);
