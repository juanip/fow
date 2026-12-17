-- The places the Journal has told, each with the names and position it had in the Gazetteer when it first entered the
-- Journal: refreshing the Gazetteer never renames them. Kept even when no day tells them any more.
CREATE TABLE journal_place (
  -- GeoNames' id for the place.
  id integer PRIMARY KEY,
  position geometry(Point, 4326) NOT NULL,
  name_es text NOT NULL,
  name_en text NOT NULL
);

-- The places of each local day with Points, as last derived from the History, the Gazetteer and the Settings: the
-- Known Places the day's Points make, or the place it was near.
CREATE TABLE journal_day (
  day date NOT NULL,
  place_id integer NOT NULL REFERENCES journal_place (id),
  kind text NOT NULL CHECK (kind IN ('city', 'town', 'village')),
  -- Whether the day was only near the place: none was known on it.
  near boolean NOT NULL,
  -- When the day's Points first reached the place.
  reached_at timestamptz NOT NULL,
  PRIMARY KEY (day, place_id)
);

-- How the stored days were derived: at most one row, none until they first are. Another version, or other Settings,
-- means they are outdated and are derived again when the app starts.
CREATE TABLE journal (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  version integer NOT NULL,
  settings jsonb NOT NULL
);
