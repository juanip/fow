-- A Source is either one of the file Connector's, known by the name of its kind of file, or a link to a service the user
-- linked, known by its alias and holding what reaching the service takes. Unlinking a link keeps it, with its Points and
-- Imports, marking when it was unlinked.
ALTER TABLE source
  ALTER COLUMN name DROP NOT NULL,
  ADD COLUMN connector text NOT NULL DEFAULT 'file' CHECK (connector IN ('file', 'immich')),
  ADD COLUMN alias text,
  ADD COLUMN address text,
  ADD COLUMN api_key text,
  ADD COLUMN unlinked_at timestamptz,
  ADD CONSTRAINT source_file_or_link CHECK (
    CASE connector
      WHEN 'file' THEN name IS NOT NULL AND alias IS NULL AND address IS NULL AND api_key IS NULL AND unlinked_at IS NULL
      ELSE name IS NULL AND alias IS NOT NULL AND address IS NOT NULL AND api_key IS NOT NULL
    END
  );

ALTER TABLE source ALTER COLUMN connector DROP DEFAULT;

-- No two links share an alias, told apart regardless of case: not even an unlinked one, whose Imports are still listed
-- under it.
CREATE UNIQUE INDEX source_link_alias ON source (lower(alias)) WHERE alias IS NOT NULL;
