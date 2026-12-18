-- An Import is complete, with no Import Range, or limited to one: two days, both included, kept as dates.
ALTER TABLE import
  ADD COLUMN range_from date,
  ADD COLUMN range_to date,
  ADD CONSTRAINT import_range CHECK (
    (range_from IS NULL AND range_to IS NULL) OR (range_from IS NOT NULL AND range_to IS NOT NULL AND range_from <= range_to)
  );
