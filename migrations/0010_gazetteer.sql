-- The Gazetteer: the named places the app knows offline, loaded from GeoNames' cities500 and the Spanish and English
-- names of its alternate names (ADR 0006). A refresh replaces all of it.
CREATE TABLE gazetteer_place (
  -- GeoNames' id for the place.
  id integer PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('city', 'town', 'village', 'neighbourhood')),
  position geometry(Point, 4326) NOT NULL,
  population bigint NOT NULL,
  -- The IANA time zone, when GeoNames gives one.
  time_zone text,
  -- GeoNames' own name for the place, for the languages it has no name in.
  name text NOT NULL,
  name_es text,
  name_en text
);

CREATE INDEX gazetteer_place_position_idx ON gazetteer_place USING gist (position);

-- When the Gazetteer was last loaded: at most one row, none until it first is.
CREATE TABLE gazetteer (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  loaded_at timestamptz NOT NULL
);
