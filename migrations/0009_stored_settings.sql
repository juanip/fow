-- The Settings the user chose in the Settings panel: at most one row. While there is none, the app uses the initial
-- values its environment gives.
CREATE TABLE settings (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  sight_radius_m double precision NOT NULL CHECK (sight_radius_m > 0),
  exploration_speed_kmh double precision NOT NULL CHECK (exploration_speed_kmh > 0),
  accuracy_threshold_m double precision NOT NULL CHECK (accuracy_threshold_m > 0),
  minimum_visible_size_px double precision NOT NULL CHECK (minimum_visible_size_px > 0)
);
