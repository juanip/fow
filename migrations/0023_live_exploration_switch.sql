-- Whether Live Exploration records, for every device at once: at most one row. While there is none, it is on.
CREATE TABLE live_exploration (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  is_on boolean NOT NULL
);
