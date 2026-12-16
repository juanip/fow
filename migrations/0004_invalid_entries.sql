-- The Invalid Entries each Import skipped. Unknown (NULL) for the Imports done before they were counted.
ALTER TABLE import ADD COLUMN entries_invalid integer;
