-- How the stored zones were computed: the version of Exploration that last computed them. No row, or an older
-- version, means they are outdated and are recomputed from the History when the app starts.
CREATE TABLE exploration (
  version integer NOT NULL
);
