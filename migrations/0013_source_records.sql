-- Every Source is a record with a kind: the Points of a Continuous Source form Legs, those of a Sporadic Source only
-- clear their Sight Radius. A Point's Sources, and an Import's, refer to these records.
CREATE TABLE source (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- How the app knows the Source: for a Source of the file Connector, the name of its kind of file.
  name text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('continuous', 'sporadic'))
);

-- The phone Timeline is always continuous. Every Source named so far is one of the file Connector's, all continuous.
INSERT INTO source (name, kind) VALUES ('android-timeline', 'continuous');
INSERT INTO source (name, kind)
SELECT name, 'continuous'
  FROM (SELECT source AS name FROM point_source UNION SELECT source FROM import) AS named
 WHERE name <> 'android-timeline'
 ORDER BY name;

ALTER TABLE point_source ADD COLUMN source_id bigint REFERENCES source (id);
UPDATE point_source SET source_id = source.id FROM source WHERE source.name = point_source.source;
ALTER TABLE point_source
  ALTER COLUMN source_id SET NOT NULL,
  DROP COLUMN source,
  ADD UNIQUE (point_id, source_id);

ALTER TABLE import ADD COLUMN source_id bigint REFERENCES source (id);
UPDATE import SET source_id = source.id FROM source WHERE source.name = import.source;
ALTER TABLE import
  ALTER COLUMN source_id SET NOT NULL,
  DROP COLUMN source;
