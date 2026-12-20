import type pg from "pg";
import { lockExploration } from "./exploration.ts";
import type { PlaceKind } from "./gazetteer.ts";
import type { NameLanguage } from "./geonames/dump.ts";
import { knownPlaceDistances, knownPlaceMatch } from "./known-places.ts";
import type { Settings } from "./settings.ts";

/** Raise it whenever the same History, Gazetteer and Settings give other days, so that the stored ones are derived again. */
const JOURNAL_VERSION = 1;

/** The kinds of place the Journal tells: not neighbourhoods. */
export const JOURNAL_KINDS = ["city", "town", "village"] as const satisfies readonly PlaceKind[];
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/**
 * How many degrees apart the spots are whose time zone is looked up: each Point takes the time zone of the place
 * nearest to the spot of its area, about a kilometer across, rather than to itself. Few places lie within a kilometer
 * of a border between time zones, and a History has far fewer areas than Points.
 */
const TIME_ZONE_AREA_DEGREES = 0.01;

/** How many of the places nearest by degrees are measured on the globe, to find the nearest of them there. */
const NEAREST_CANDIDATES = 16;

/** A place as the Journal tells it: named as it was when it first entered the Journal, and where it was then. */
export interface JournalPlace {
  /** GeoNames' id for the place. */
  id: number;
  name: string;
  kind: JournalKind;
  /** Whether the user was only near it: no place was known on those days. */
  near: boolean;
  /** Longitude and latitude. */
  position: [number, number];
}

/** A Journal Entry: a range of local days, its places, and those it only went via. */
export interface JournalEntry {
  /** The first and last local days, as `YYYY-MM-DD`. */
  firstDay: string;
  lastDay: string;
  /** The larger kinds first, then in the order they were reached. */
  places: JournalPlace[];
  /** In the order they were passed through. */
  via: Omit<JournalPlace, "near">[];
  /** West, south, east and north of the places and those it went via. */
  bounds: [number, number, number, number];
}

/** What the stored days depend on besides the History and the Gazetteer. */
function computedWith(settings: Settings) {
  const distances = knownPlaceDistances(settings);
  return {
    version: JOURNAL_VERSION,
    sightRadiusMeters: settings.sightRadiusMeters,
    explorationSpeedKmh: settings.explorationSpeedKmh,
    accuracyThresholdMeters: settings.accuracyThresholdMeters,
    ...Object.fromEntries(JOURNAL_KINDS.map((kind) => [kind, distances[kind]])),
  };
}

/**
 * Whether the stored days are outdated: an older version of the Journal, or other Settings, derived them, or the History
 * changed since without deriving them again.
 */
export async function journalIsOutdated(client: pg.ClientBase | pg.Pool, settings: Settings): Promise<boolean> {
  const { rowCount } = await client.query("SELECT FROM journal WHERE settings = $1::jsonb", [
    JSON.stringify(computedWith(settings)),
  ]);
  return rowCount === 0;
}

/** Derives the stored days again if they are outdated. */
export async function recomputeOutdatedJournal(client: pg.ClientBase, settings: Settings): Promise<void> {
  await lockExploration(client);
  if (await journalIsOutdated(client, settings)) await recomputeJournal(client, settings);
}

/**
 * Marks the stored days outdated, for a change of the History too frequent to derive them again each time: they are
 * derived again when next read. Run it within the exploration lock.
 */
export async function markJournalOutdated(client: pg.ClientBase): Promise<void> {
  await client.query("DELETE FROM journal");
}

/**
 * Derives the Journal's days again from the History, the Gazetteer and the stored Legs, which must be up to date with
 * the Settings. Run it inside a transaction.
 *
 * A Point counts in the local day it was recorded in, in the time zone of the nearest place. Imprecise Points don't
 * count, nor Points in flight: those both arrived at and left by a Leg faster than the Exploration Speed (a Point of
 * Sporadic Sources, in no Leg, never is). A day's places are the cities, towns and villages its Points make Known
 * Places, with the Sight Radius around each and the Legs between two of them: a Leg from one day to another is left out, so that a phone that stopped recording in one
 * city and started again in another doesn't put either city in the other's day. A day with Points but no Known Place
 * was near the place closest to its Points.
 *
 * Each place a day tells for the first time enters the Journal with the names and position it has now.
 */
export async function recomputeJournal(client: pg.ClientBase, settings: Settings): Promise<void> {
  await lockExploration(client);
  await client.query(
    `CREATE TEMP TABLE journal_point ON COMMIT DROP AS
     WITH precise AS (
       SELECT id, geom, recorded_at, continuous,
              EXISTS (SELECT FROM leg WHERE leg.point_id = point.id AND leg.kind = 'transit') AS arrived_flying,
              floor(ST_X(geom) / $2)::int AS area_x, floor(ST_Y(geom) / $2)::int AS area_y
         FROM point
        WHERE best_accuracy_m <= $1
     ), area AS (
       SELECT area_x, area_y,
              (SELECT time_zone
                 FROM (SELECT time_zone, position
                         FROM gazetteer_place
                        WHERE time_zone IS NOT NULL
                        ORDER BY position <-> spot
                        LIMIT $3) AS candidate
                ORDER BY ST_Distance(candidate.position::geography, spot::geography)
                LIMIT 1) AS time_zone
         FROM (SELECT DISTINCT area_x, area_y FROM precise) AS areas,
              LATERAL (SELECT ST_SetSRID(ST_MakePoint((area_x + 0.5) * $2, (area_y + 0.5) * $2), 4326) AS spot) AS area_spot
     ), dated AS (
       -- A time zone the database doesn't know is taken as UTC.
       SELECT precise.id, precise.geom, precise.recorded_at, precise.continuous, precise.arrived_flying,
              (precise.recorded_at AT TIME ZONE coalesce(known_zone.name, 'UTC'))::date AS day
         FROM precise
         JOIN area USING (area_x, area_y)
         LEFT JOIN pg_timezone_names AS known_zone ON known_zone.name = area.time_zone
     ), sequenced AS (
       -- Legs join continuous Points only: a Point of Sporadic Sources is never in flight, nor joined to another day.
       SELECT *, lead(arrived_flying, 1, false) OVER history AS left_flying, lag(day) OVER history AS previous_day
         FROM dated
       WINDOW history AS (PARTITION BY continuous ORDER BY recorded_at, id)
     )
     SELECT id, geom, recorded_at, day, previous_day IS NOT DISTINCT FROM day AS same_day_as_previous
       FROM sequenced
      WHERE NOT (arrived_flying AND left_flying)`,
    [settings.accuracyThresholdMeters, TIME_ZONE_AREA_DEGREES, NEAREST_CANDIDATES],
  );
  // What clears the Fog on each day: every Point, which clears its Sight Radius, and the pieces of the Legs between
  // two Points of the same day.
  await client.query(
    `CREATE TEMP TABLE journal_piece ON COMMIT DROP AS
     SELECT day, recorded_at, geom FROM journal_point
      UNION ALL
     SELECT journal_point.day, journal_point.recorded_at, leg.geom
       FROM journal_point
       JOIN leg ON leg.point_id = journal_point.id
      WHERE leg.kind = 'explored' AND journal_point.same_day_as_previous`,
  );
  await client.query("CREATE INDEX ON journal_piece USING gist (geom)");
  await client.query("ANALYZE journal_piece");
  await client.query(
    `CREATE TEMP TABLE journal_day_place ON COMMIT DROP AS
     SELECT piece.day, place.id AS place_id, place.kind, false AS near, min(piece.recorded_at) AS reached_at
       FROM gazetteer_place AS place
       JOIN journal_piece AS piece ON ${knownPlaceMatch("place", "piece.geom", "$1", "$2::float8")}
      WHERE place.kind = ANY ($3::text[])
      GROUP BY piece.day, place.id, place.kind`,
    [JSON.stringify(knownPlaceDistances(settings)), settings.sightRadiusMeters, JOURNAL_KINDS],
  );
  await client.query(
    `INSERT INTO journal_day_place (day, place_id, kind, near, reached_at)
     SELECT day.day, nearest.id, nearest.kind, true, day.reached_at
       FROM (SELECT day, ST_Collect(geom) AS geom, min(recorded_at) AS reached_at
               FROM journal_point
              GROUP BY day) AS day
       CROSS JOIN LATERAL (
         SELECT id, kind
           FROM (SELECT id, kind, position
                   FROM gazetteer_place
                  WHERE kind = ANY ($1::text[])
                  ORDER BY position <-> day.geom
                  LIMIT $2) AS candidate
          ORDER BY ST_Distance(candidate.position::geography, day.geom::geography), id
          LIMIT 1
       ) AS nearest
      WHERE NOT EXISTS (SELECT FROM journal_day_place AS known WHERE known.day = day.day)`,
    [JOURNAL_KINDS, NEAREST_CANDIDATES],
  );
  await client.query(
    `INSERT INTO journal_place (id, position, name_es, name_en)
     SELECT id, position, coalesce(name_es, name), coalesce(name_en, name)
       FROM gazetteer_place
      WHERE id IN (SELECT place_id FROM journal_day_place)
     ON CONFLICT (id) DO NOTHING`,
  );
  await client.query("DELETE FROM journal_day");
  await client.query(
    `INSERT INTO journal_day (day, place_id, kind, near, reached_at)
     SELECT day, place_id, kind, near, reached_at FROM journal_day_place`,
  );
  await client.query("DROP TABLE journal_point, journal_piece, journal_day_place");
  await client.query(
    `INSERT INTO journal (version, settings) VALUES ($1, $2::jsonb)
     ON CONFLICT (only_row) DO UPDATE SET version = EXCLUDED.version, settings = EXCLUDED.settings`,
    [JOURNAL_VERSION, JSON.stringify(computedWith(settings))],
  );
}

/** A place of a day, as stored, named in one language. */
interface DayPlace {
  day: string;
  id: number;
  kind: JournalKind;
  near: boolean;
  reachedAt: Date;
  name: string;
  position: [number, number];
}

/** The Journal, newest first, its places named in `language`. */
export async function readJournal(pool: pg.Pool, language: NameLanguage): Promise<JournalEntry[]> {
  const { rows } = await pool.query<DayPlace>(
    `SELECT to_char(journal_day.day, 'YYYY-MM-DD') AS day, journal_day.place_id AS id, journal_day.kind,
            journal_day.near, journal_day.reached_at AS "reachedAt",
            CASE $1 WHEN 'es' THEN journal_place.name_es ELSE journal_place.name_en END AS name,
            json_build_array(ST_X(journal_place.position), ST_Y(journal_place.position)) AS position
       FROM journal_day
       JOIN journal_place ON journal_place.id = journal_day.place_id
      ORDER BY journal_day.day, journal_day.reached_at, journal_day.place_id`,
    [language],
  );
  return journalEntries(rows);
}

/** The days, from the first to the last, that one place was told on one after the other. */
interface Run {
  place: DayPlace;
  /** Indexes of its first and last day among the days with Points. */
  first: number;
  last: number;
  /** Whether it was only near the place on every one of them. */
  near: boolean;
}

/**
 * The Journal Entries the days' places make, newest first.
 *
 * The days a place was told on one after the other make one run of it; days without Points don't come between them,
 * since only days with Points are told. A run of a single day, on a day that some run of several days has, goes via:
 * it is listed within each entry of that day. The other runs over the same days make one entry.
 */
function journalEntries(dayPlaces: readonly DayPlace[]): JournalEntry[] {
  const days = [...new Set(dayPlaces.map((dayPlace) => dayPlace.day))].sort();
  const dayIndex = new Map(days.map((day, index) => [day, index]));
  const indexOf = (day: string) => dayIndex.get(day) ?? Number.NaN;

  const runs: Run[] = [];
  const open = new Map<number, Run>();
  // In order of days, so each place's run grows until a day with Points goes without it.
  for (const dayPlace of dayPlaces) {
    const index = indexOf(dayPlace.day);
    const run = open.get(dayPlace.id);
    if (run && run.last === index - 1) {
      run.last = index;
      run.near &&= dayPlace.near;
    } else {
      const started: Run = { place: dayPlace, first: index, last: index, near: dayPlace.near };
      runs.push(started);
      open.set(dayPlace.id, started);
    }
  }

  // Whether each day has a run of several days, counted from where those runs start and end.
  const longRunsChange = new Array<number>(days.length + 1).fill(0);
  for (const run of runs) {
    if (run.first === run.last) continue;
    longRunsChange[run.first] = (longRunsChange[run.first] ?? 0) + 1;
    longRunsChange[run.last + 1] = (longRunsChange[run.last + 1] ?? 0) - 1;
  }
  let longRuns = 0;
  const inALongRun = longRunsChange.map((change) => (longRuns += change) > 0);

  const viaOn = new Map<number, Run[]>();
  const entries = new Map<string, Run[]>();
  for (const run of runs) {
    if (run.first === run.last && inALongRun[run.first]) {
      viaOn.set(run.first, [...(viaOn.get(run.first) ?? []), run]);
    } else {
      const key = `${String(run.first)}/${String(run.last)}`;
      entries.set(key, [...(entries.get(key) ?? []), run]);
    }
  }

  return [...entries.values()]
    .map((runsOfEntry) => {
      const [{ first, last } = { first: 0, last: 0 }] = runsOfEntry;
      const places = runsOfEntry
        .toSorted(
          (a, b) =>
            JOURNAL_KINDS.indexOf(a.place.kind) - JOURNAL_KINDS.indexOf(b.place.kind) ||
            a.place.reachedAt.getTime() - b.place.reachedAt.getTime(),
        )
        .map(({ place, near }) => ({ id: place.id, name: place.name, kind: place.kind, near, position: place.position }));
      const via = new Map<number, Omit<JournalPlace, "near">>();
      for (let index = first; index <= last; index++) {
        for (const { place } of viaOn.get(index) ?? []) {
          if (!via.has(place.id)) {
            via.set(place.id, { id: place.id, name: place.name, kind: place.kind, position: place.position });
          }
        }
      }
      const positions = [...places, ...via.values()].map((place) => place.position);
      const longitudes = positions.map(([lon]) => lon);
      const latitudes = positions.map(([, lat]) => lat);
      const entry: JournalEntry = {
        firstDay: days[first] ?? "",
        lastDay: days[last] ?? "",
        places,
        via: [...via.values()],
        bounds: [Math.min(...longitudes), Math.min(...latitudes), Math.max(...longitudes), Math.max(...latitudes)],
      };
      return { entry, first, last };
    })
    .sort((a, b) => b.last - a.last || b.first - a.first)
    .map(({ entry }) => entry);
}
