CREATE EXTENSION IF NOT EXISTS postgis;

-- What Exploration computes from the History and stores for the Fog Query:
-- the Explored Zone and the Transit Zone, in WGS 84.
CREATE TABLE zone (
  kind text NOT NULL CHECK (kind IN ('explored', 'transit')),
  geom geometry(MultiPolygon, 4326) NOT NULL
);

CREATE INDEX zone_geom_idx ON zone USING gist (geom);
