-- Whether any of a Point's Sources is a Continuous Source: only such Points take part in Legs, while the others only
-- clear their Sight Radius. Every Point so far came from the file Connector's Sources, all continuous.
ALTER TABLE point ADD COLUMN continuous boolean NOT NULL DEFAULT true;
UPDATE point
   SET continuous = false
 WHERE NOT EXISTS (SELECT FROM point_source JOIN source ON source.id = point_source.source_id
                    WHERE point_source.point_id = point.id AND source.kind = 'continuous');
ALTER TABLE point ALTER COLUMN continuous DROP DEFAULT;

-- Whether the Point a piece belongs to took part in Legs when the piece was derived, so that a Point that has since
-- come from a Continuous Source too gets its Legs. Every piece so far was derived from a continuous Point.
ALTER TABLE leg ADD COLUMN point_continuous boolean NOT NULL DEFAULT true;
ALTER TABLE leg ALTER COLUMN point_continuous DROP DEFAULT;
