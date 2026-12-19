-- The Inference Window and the Inference Speed become Settings: the user can tune them, and the stored zones record
-- which ones they were computed with. Until now both were fixed at their initial values, which the Settings and the
-- zones stored before get.
ALTER TABLE settings
  ADD COLUMN inference_window_min double precision NOT NULL DEFAULT 30 CHECK (inference_window_min > 0),
  ADD COLUMN inference_speed_kmh double precision NOT NULL DEFAULT 30 CHECK (inference_speed_kmh > 0);
ALTER TABLE settings ALTER COLUMN inference_window_min DROP DEFAULT, ALTER COLUMN inference_speed_kmh DROP DEFAULT;

ALTER TABLE exploration
  ADD COLUMN inference_window_min double precision NOT NULL DEFAULT 30,
  ADD COLUMN inference_speed_kmh double precision NOT NULL DEFAULT 30;
ALTER TABLE exploration ALTER COLUMN inference_window_min DROP DEFAULT, ALTER COLUMN inference_speed_kmh DROP DEFAULT;
