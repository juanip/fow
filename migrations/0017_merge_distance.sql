-- The Merge Distance: how close on screen zones of a kind lie before they show merged. Settings chosen before there was
-- one get the initial value.
ALTER TABLE settings
  ADD COLUMN merge_distance_px double precision NOT NULL DEFAULT 12 CHECK (merge_distance_px > 0);

ALTER TABLE settings ALTER COLUMN merge_distance_px DROP DEFAULT;
