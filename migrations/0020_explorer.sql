-- Who the explorer is: at most one row, holding their Explorer's Name. It is not a Setting: nothing derives from it.
-- While there is no row, the name is empty.
CREATE TABLE explorer (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  name text NOT NULL
);
