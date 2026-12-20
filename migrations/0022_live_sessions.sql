-- The Live Session of a Point Live Exploration recorded with no other Continuous Source, which it remembers so that
-- two such Points of different Live Sessions form no Leg; none for any other Point, which behaves as any Point of its
-- Sources.
ALTER TABLE point ADD COLUMN live_session uuid;
UPDATE point
   SET live_session = (point_source.metadata ->> 'liveSession')::uuid
  FROM point_source
  JOIN source ON source.id = point_source.source_id
 WHERE point_source.point_id = point.id
   AND source.connector = 'live'
   AND NOT EXISTS (SELECT FROM point_source AS other
                     JOIN source AS other_source ON other_source.id = other.source_id
                    WHERE other.point_id = point.id
                      AND other.source_id <> point_source.source_id
                      AND other_source.kind = 'continuous');

-- The Live Session the Point a piece belongs to had when the piece was derived, so that a Point that has since come
-- from another Source too gets its Legs again. Exploration's version is raised with it, so every piece is derived anew
-- when the app starts.
ALTER TABLE leg ADD COLUMN point_live_session uuid;
