-- Inferred Legs: the pieces they are cut into, and the zones and overviews those pieces clear, are of a third kind.
-- Exploration's version is raised with it, so the zones stored until now are recomputed when the app starts.
ALTER TABLE leg DROP CONSTRAINT leg_kind_check,
  ADD CONSTRAINT leg_kind_check CHECK (kind IN ('explored', 'inferred', 'transit'));
ALTER TABLE zone DROP CONSTRAINT zone_kind_check,
  ADD CONSTRAINT zone_kind_check CHECK (kind IN ('explored', 'inferred', 'transit'));
ALTER TABLE zone_overview DROP CONSTRAINT zone_overview_kind_check,
  ADD CONSTRAINT zone_overview_kind_check CHECK (kind IN ('explored', 'inferred', 'transit'));
