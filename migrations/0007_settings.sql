-- The Settings the stored zones were computed with: when the app starts with others, they are recomputed from the
-- History. The zones stored until now were computed with the initial values, which were fixed.
ALTER TABLE exploration ADD COLUMN sight_radius_m double precision NOT NULL DEFAULT 100;
ALTER TABLE exploration ALTER COLUMN sight_radius_m DROP DEFAULT;

ALTER TABLE exploration ADD COLUMN accuracy_threshold_m double precision NOT NULL DEFAULT 200;
ALTER TABLE exploration ALTER COLUMN accuracy_threshold_m DROP DEFAULT;

ALTER TABLE exploration ADD COLUMN exploration_speed_kmh double precision NOT NULL DEFAULT 300;
ALTER TABLE exploration ALTER COLUMN exploration_speed_kmh DROP DEFAULT;
