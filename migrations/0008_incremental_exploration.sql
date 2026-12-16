-- Exploration works per map cell, so that an Import only recomputes the cells its Points change; the Fog Query reads,
-- when the map is seen from far, an overview of the zones that is already merged and simplified for each zoom level.
-- Cells are those of a grid of latitude and longitude: at level L, a cell spans 180 / 2^L degrees each way, numbered
-- from (-180, -90). Exploration's cells are those of level 11, about 10 km.

-- The pieces of the Legs, as Exploration last derived them from the History and the Settings. A piece is at most
-- 10 km of a Leg's great-circle arc, or a Point that clears its own Sight Radius. It belongs to the cell where it
-- starts, whose zones it clears.
CREATE TABLE leg (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The Point the Leg arrives at, or the Point alone.
  point_id bigint NOT NULL REFERENCES point (id),
  kind text NOT NULL CHECK (kind IN ('explored', 'transit')),
  cell_x integer NOT NULL,
  cell_y integer NOT NULL,
  geom geometry(Geometry, 4326) NOT NULL
);

CREATE INDEX leg_point_idx ON leg (point_id);
CREATE INDEX leg_cell_idx ON leg (cell_x, cell_y);

-- Finding the Points just before and after one in the History.
CREATE INDEX point_history_order_idx ON point (recorded_at, id);
DROP INDEX point_recorded_at_idx;

-- Each zone belongs to a cell of level 11: for Exploration, the one whose pieces it is made of; for a zone stored
-- otherwise, the one its bounding box is centered in. A zone may reach beyond its cell.
ALTER TABLE zone ADD COLUMN cell_x integer, ADD COLUMN cell_y integer;

CREATE FUNCTION zone_cell() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.cell_x := coalesce(NEW.cell_x,
                         least(4095, floor(((ST_XMin(NEW.geom) + ST_XMax(NEW.geom)) / 2 + 180) / (180.0 / 2048))));
  NEW.cell_y := coalesce(NEW.cell_y,
                         least(2047, floor(((ST_YMin(NEW.geom) + ST_YMax(NEW.geom)) / 2 + 90) / (180.0 / 2048))));
  RETURN NEW;
END $$;

CREATE TRIGGER zone_cell BEFORE INSERT OR UPDATE ON zone FOR EACH ROW EXECUTE FUNCTION zone_cell();

-- The zones stored until now are recomputed: they belong to no cell yet.
DELETE FROM exploration;
DELETE FROM zone;

ALTER TABLE zone ALTER COLUMN cell_x SET NOT NULL, ALTER COLUMN cell_y SET NOT NULL;
CREATE INDEX zone_cell_idx ON zone (cell_x, cell_y, kind);

-- The overview: for each zoom level up to 14, the zones of each cell of that level (of level 11, for the finer ones)
-- merged, in Web Mercator, and simplified less than the eye can tell at that zoom. Like the zones, an overview may reach
-- beyond its cell.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE zone_overview (
  level smallint NOT NULL,
  cell_x integer NOT NULL,
  cell_y integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('explored', 'transit')),
  geom geometry(Geometry, 3857) NOT NULL,
  PRIMARY KEY (level, cell_x, cell_y, kind)
);

CREATE INDEX zone_overview_geom_idx ON zone_overview USING gist (level, geom);

-- The cells of level 11 whose zones changed since the overview was last brought up to date.
CREATE TABLE zone_overview_outdated (
  cell_x integer NOT NULL,
  cell_y integer NOT NULL
);

CREATE FUNCTION zone_overview_outdate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    INSERT INTO zone_overview_outdated SELECT DISTINCT cell_x, cell_y FROM new_zone;
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    INSERT INTO zone_overview_outdated SELECT DISTINCT cell_x, cell_y FROM old_zone;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER zone_inserted AFTER INSERT ON zone REFERENCING NEW TABLE AS new_zone
  FOR EACH STATEMENT EXECUTE FUNCTION zone_overview_outdate();
CREATE TRIGGER zone_updated AFTER UPDATE ON zone REFERENCING OLD TABLE AS old_zone NEW TABLE AS new_zone
  FOR EACH STATEMENT EXECUTE FUNCTION zone_overview_outdate();
CREATE TRIGGER zone_deleted AFTER DELETE ON zone REFERENCING OLD TABLE AS old_zone
  FOR EACH STATEMENT EXECUTE FUNCTION zone_overview_outdate();
