-- Live Exploration: a third kind of Connector, built in and never linked nor unlinked, with exactly one Source, always
-- continuous. Like a Source of the file Connector, it is known by a name.
ALTER TABLE source
  DROP CONSTRAINT source_connector_check,
  ADD CONSTRAINT source_connector_check CHECK (connector IN ('file', 'live', 'immich')),
  DROP CONSTRAINT source_file_or_link,
  ADD CONSTRAINT source_file_or_link CHECK (
    CASE
      WHEN connector IN ('file', 'live')
        THEN name IS NOT NULL AND alias IS NULL AND address IS NULL AND api_key IS NULL AND unlinked_at IS NULL
      ELSE name IS NULL AND alias IS NOT NULL AND address IS NOT NULL AND api_key IS NOT NULL
    END
  ),
  ADD CONSTRAINT source_live_is_continuous CHECK (connector <> 'live' OR kind = 'continuous');

CREATE UNIQUE INDEX source_one_live ON source (connector) WHERE connector = 'live';

INSERT INTO source (connector, name, kind) VALUES ('live', 'live-exploration', 'continuous');
