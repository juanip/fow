-- When the user chose to ignore a Point, which makes it an Ignored Point; none for a Point that counts. A moment rather
-- than a flag, so that Points ignored together can be told apart. No Point is ignored yet, so the zones and the Journal
-- stay as they were computed.
ALTER TABLE point ADD COLUMN ignored_at timestamptz;

-- Whether the Point is ignored, as queries test it. Not `ignored_at IS NULL`: without statistics of the Points (a new
-- database, or Points just added) the planner takes that for one row in two hundred, and finding the next Point that
-- counts by time turns into scanning every Point. It takes a boolean for one in two.
ALTER TABLE point ADD COLUMN ignored boolean NOT NULL GENERATED ALWAYS AS (ignored_at IS NOT NULL) STORED;

-- Finding the Points not yet ignored within a distance of a spot, measured on the globe, across the antimeridian too.
-- Partial, so that matching Duplicate Points, which sees Ignored Points too, never uses it: in the middle of an Import
-- the planner, with no statistics of the Points being added, would combine it with the index by time, and scan every
-- Point around home for each Point read.
CREATE INDEX point_globe_idx ON point USING gist ((geom::geography)) WHERE NOT ignored;
