-- A Point remembers every Source it came from, with what each one said about it: a Duplicate Point is stored once.
CREATE TABLE point_source (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  point_id bigint NOT NULL REFERENCES point (id),
  source text NOT NULL,
  -- json, not jsonb: the original metadata is kept as the Source wrote it, key order included.
  metadata json NOT NULL,
  UNIQUE (point_id, source)
);

INSERT INTO point_source (point_id, source, metadata)
SELECT id, source, metadata FROM point ORDER BY id;

ALTER TABLE point DROP COLUMN source, DROP COLUMN metadata;

-- Finding a Duplicate Point starts with the Points recorded within a second of it.
CREATE INDEX point_recorded_at_idx ON point (recorded_at);

-- The Imports done. Earlier Imports were not recorded.
CREATE TABLE import (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  points_read integer NOT NULL,
  points_new integer NOT NULL,
  points_duplicate integer NOT NULL
);
