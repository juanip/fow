-- The distances within which some Explored Zone makes a place a Known Place, one per kind of place. Settings chosen
-- before there were any get the initial values.
ALTER TABLE settings
  ADD COLUMN known_city_distance_m double precision NOT NULL DEFAULT 2000 CHECK (known_city_distance_m > 0),
  ADD COLUMN known_town_distance_m double precision NOT NULL DEFAULT 1000 CHECK (known_town_distance_m > 0),
  ADD COLUMN known_village_distance_m double precision NOT NULL DEFAULT 500 CHECK (known_village_distance_m > 0),
  ADD COLUMN known_neighbourhood_distance_m double precision NOT NULL DEFAULT 300
    CHECK (known_neighbourhood_distance_m > 0);

ALTER TABLE settings
  ALTER COLUMN known_city_distance_m DROP DEFAULT,
  ALTER COLUMN known_town_distance_m DROP DEFAULT,
  ALTER COLUMN known_village_distance_m DROP DEFAULT,
  ALTER COLUMN known_neighbourhood_distance_m DROP DEFAULT;
