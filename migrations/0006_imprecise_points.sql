-- How many of the Points each Import read were imprecise. Unknown (NULL) for the Imports done before they were counted.
ALTER TABLE import ADD COLUMN points_imprecise integer;

-- The best accuracy a Point was recorded with, over all the times it came as a Duplicate Point, with 0 standing for a
-- time it came with no estimated accuracy. It decides whether the Point is an Imprecise Point. accuracy_m stays as the
-- Point first came.
ALTER TABLE point ADD COLUMN best_accuracy_m double precision;
UPDATE point SET best_accuracy_m = coalesce(accuracy_m, 0);
ALTER TABLE point ALTER COLUMN best_accuracy_m SET NOT NULL;
