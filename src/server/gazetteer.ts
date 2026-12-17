import type { FeatureCollection, Point } from "geojson";
import type pg from "pg";
import type { Rectangle } from "./fog-query.ts";
import { readGeoNames, type GeoNamesPlace, type NameLanguage } from "./geonames/dump.ts";
import { inTransaction } from "./transaction.ts";

/** The kinds of place the Gazetteer knows, from the largest to the smallest. */
export const PLACE_KINDS = ["city", "town", "village", "neighbourhood"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** From how many inhabitants a place is a city, though it is the seat of nothing. */
export const CITY_POPULATION = 100_000;
/** From how many inhabitants a place is a town. */
export const TOWN_POPULATION = 10_000;

/**
 * GeoNames' feature codes of capitals and seats that make a place a city, whatever its population: a country's capital,
 * a seat of government, and the seat of a first-order division (a province, a state). Lesser seats (`PPLA2`…) are
 * often villages, and are told apart by their population.
 */
const CITY_CODES = new Set(["PPLC", "PPLG", "PPLA"]);
/** A section of a populated place. */
const NEIGHBOURHOOD_CODE = "PPLX";
/** Places that aren't any more: historical (gone), abandoned or destroyed. A former capital (`PPLCH`) still is one. */
const PAST_CODES = new Set(["PPLH", "PPLQ", "PPLW"]);

/** A place's kind, from its GeoNames feature code and population; null for a place that isn't one today. */
export function placeKind(featureCode: string, population: number): PlaceKind | null {
  if (PAST_CODES.has(featureCode)) return null;
  if (featureCode === NEIGHBOURHOOD_CODE) return "neighbourhood";
  if (CITY_CODES.has(featureCode) || population >= CITY_POPULATION) return "city";
  if (population >= TOWN_POPULATION) return "town";
  return "village";
}

/** How the Gazetteer stands: when it was last loaded (null if never), how many places it holds, and its refresh. */
export interface GazetteerStatus {
  loadedAt: Date | null;
  places: number;
  /** Whether it is being loaded now. */
  refreshing: boolean;
  /** Whether the last refresh failed, leaving the Gazetteer as it was. */
  failed: boolean;
}

/** A place of the Gazetteer, with its name in each language kept: its own there, or GeoNames' name. */
export type PlaceFeatureCollection = FeatureCollection<
  Point,
  { id: number; kind: PlaceKind; names: Record<NameLanguage, string>; timeZone: string | null }
>;

/** The Gazetteer: what it holds, and its refresh, which runs in the background. */
export interface Gazetteer {
  status(): Promise<GazetteerStatus>;
  /**
   * Starts loading it again from GeoNames, unless it is already being loaded. Returns false, and starts nothing, if
   * there is nowhere to load it from.
   */
  refresh(): boolean;
  /** Its places in the rectangle, the most populated first, at most `limit` of them. */
  placesIn(rectangle: Rectangle, limit: number): Promise<PlaceFeatureCollection>;
  /** Calls off a refresh under way, and waits for it to stop. */
  close(): Promise<void>;
}

/** How many places are written to the database at a time. */
const PLACES_AT_A_TIME = 10_000;
// Arbitrary key, unlike the others, so that two refreshes of the same database, from two apps, write one after the other.
const GAZETTEER_LOCK = 4_242_005;

/** What else is done as the Gazetteer is loaded, and what is done when loading it fails. */
export interface GazetteerHooks {
  /** Run within the transaction that stores the places loaded, so that what derives from them changes with them. */
  onLoaded: (client: pg.ClientBase) => Promise<void>;
  onFailure: (error: unknown) => void;
}

/**
 * The Gazetteer stored in the database, loaded from GeoNames' dump at `geoNames` (a URL ending in `/`), or never
 * loaded if there is none.
 */
export function openGazetteer(pool: pg.Pool, geoNames: URL | undefined, hooks: GazetteerHooks): Gazetteer {
  let refreshing: Promise<void> | undefined;
  let controller: AbortController | undefined;
  let failed = false;

  const load = async (source: URL, signal: AbortSignal) => {
    const places = await readGeoNames(source, (place) => placeKind(place.featureCode, place.population) !== null, signal);
    signal.throwIfAborted();
    await storePlaces(pool, places, signal, hooks.onLoaded);
  };

  return {
    async status() {
      const { rows } = await pool.query<{ loadedAt: Date | null; places: number }>(
        `SELECT (SELECT loaded_at FROM gazetteer) AS "loadedAt", (SELECT count(*)::int FROM gazetteer_place) AS places`,
      );
      const [row] = rows;
      return { loadedAt: row?.loadedAt ?? null, places: row?.places ?? 0, refreshing: refreshing !== undefined, failed };
    },

    refresh() {
      if (!geoNames) return false;
      if (refreshing) return true;
      const ownController = new AbortController();
      controller = ownController;
      failed = false;
      refreshing = load(geoNames, ownController.signal)
        .catch((error: unknown) => {
          if (ownController.signal.aborted) return;
          failed = true;
          hooks.onFailure(error);
        })
        .finally(() => {
          refreshing = undefined;
        });
      return true;
    },

    async placesIn(rectangle, limit) {
      const { rows } = await pool.query<{
        id: number;
        kind: PlaceKind;
        lon: number;
        lat: number;
        es: string;
        en: string;
        timeZone: string | null;
      }>(
        `SELECT id, kind, ST_X(position) AS lon, ST_Y(position) AS lat, coalesce(name_es, name) AS es,
                coalesce(name_en, name) AS en, time_zone AS "timeZone"
           FROM gazetteer_place
          WHERE position && ST_MakeEnvelope($1, $2, $3, $4, 4326)
          ORDER BY population DESC, id
          LIMIT $5`,
        [rectangle.west, rectangle.south, rectangle.east, rectangle.north, limit],
      );
      return {
        type: "FeatureCollection",
        features: rows.map(({ id, kind, lon, lat, es, en, timeZone }) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lon, lat] },
          properties: { id, kind, names: { es, en }, timeZone },
        })),
      };
    },

    async close() {
      controller?.abort();
      await refreshing;
    },
  };
}

/** Replaces the stored places with these, all at once, and records when; then runs `onStored` in the same transaction. */
async function storePlaces(
  pool: pg.Pool,
  places: GeoNamesPlace[],
  signal: AbortSignal,
  onStored: (client: pg.ClientBase) => Promise<void>,
): Promise<void> {
  await inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [GAZETTEER_LOCK]);
    await client.query("DELETE FROM gazetteer_place");
    for (let start = 0; start < places.length; start += PLACES_AT_A_TIME) {
      signal.throwIfAborted();
      const batch = places.slice(start, start + PLACES_AT_A_TIME);
      await client.query(
        `INSERT INTO gazetteer_place (id, kind, position, population, time_zone, name, name_es, name_en)
         SELECT id, kind, ST_SetSRID(ST_MakePoint(lon, lat), 4326), population, time_zone, name, name_es, name_en
           FROM unnest($1::int[], $2::text[], $3::float8[], $4::float8[], $5::bigint[], $6::text[], $7::text[],
                       $8::text[], $9::text[])
             AS place (id, kind, lon, lat, population, time_zone, name, name_es, name_en)`,
        [
          batch.map((place) => place.id),
          batch.map((place) => placeKind(place.featureCode, place.population)),
          batch.map((place) => place.lon),
          batch.map((place) => place.lat),
          batch.map((place) => place.population),
          batch.map((place) => place.timeZone),
          batch.map((place) => place.name),
          batch.map((place) => place.names.es ?? null),
          batch.map((place) => place.names.en ?? null),
        ],
      );
    }
    await client.query(
      `INSERT INTO gazetteer (loaded_at) VALUES (now()) ON CONFLICT (only_row) DO UPDATE SET loaded_at = EXCLUDED.loaded_at`,
    );
    signal.throwIfAborted();
    await onStored(client);
  });
}
