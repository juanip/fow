import type { FeatureCollection, Point } from "geojson";
import type pg from "pg";
import type { Rectangle } from "./fog-query.ts";
import { PLACE_KINDS, type PlaceKind } from "./gazetteer.ts";
import type { NameLanguage } from "./geonames/dump.ts";
import type { Settings } from "./settings.ts";

/**
 * Within how many meters of its position some Explored Zone makes a place of each kind a Known Place, as the Settings
 * have it. The distance grows with the kind: entering a city makes it known, skirting it on a ring road doesn't.
 */
export function knownPlaceDistances(settings: Settings): Record<PlaceKind, number> {
  return {
    city: settings.knownCityDistanceMeters,
    town: settings.knownTownDistanceMeters,
    village: settings.knownVillageDistanceMeters,
    neighbourhood: settings.knownNeighbourhoodDistanceMeters,
  };
}

/**
 * Fewer meters than a degree of latitude spans anywhere on the globe, and than a degree of longitude spans on the
 * equator: a degree of longitude spans this times the cosine of the latitude, or more.
 */
const MIN_METERS_PER_DEGREE = 110_000;

/** From this latitude on, the box around a place spans every longitude. */
const POLAR_LATITUDE = 89;

/**
 * The Known Place rule, as a SQL condition: true for the Gazetteer place `place` (a row of `gazetteer_place`) when the
 * geometry `explored` (in WGS 84) clears the Fog within its kind's distance of its position. `distances` is the SQL of
 * a jsonb parameter holding `knownPlaceDistances`. `sight` is how many meters around itself the geometry clears: none
 * for Explored Zone, the Sight Radius for the Points and pieces of Legs that clear it (the SQL of a number).
 *
 * Whatever `explored` holds is all that counts: it must be Explored Zone, or what clears it, and never Transit Zone. The
 * geometry is first matched against a box around the place, as far as its distance reaches in any direction, which an
 * index on it can answer; then measured on the globe. Rectangles don't cross the antimeridian (see the Fog Query), so
 * neither does the box.
 */
export function knownPlaceMatch(place: string, explored: string, distances: string, sight = "0"): string {
  const distanceMeters = `((${distances}::jsonb ->> ${place}.kind)::float8 + ${sight})`;
  return `${explored} && ${boxAround(`${place}.position`, `abs(ST_Y(${place}.position))`, distanceMeters)}
          AND ST_DWithin(${explored}::geography, ${place}.position::geography, ${distanceMeters})`;
}

/**
 * Whether the Gazetteer place `place` lies near enough the geometry `explored` (in WGS 84) to be a Known Place through
 * it, as a SQL condition that an index on the places' positions can answer: true wherever `knownPlaceMatch` is, and
 * somewhat beyond. `farthest` is the SQL of the largest distance of `knownPlaceDistances`, in meters.
 */
export function nearEnoughToBeKnown(place: string, explored: string, farthest: string): string {
  const latitude = `GREATEST(abs(ST_YMin(${explored})), abs(ST_YMax(${explored})))`;
  return `${place}.position && ${boxAround(explored, latitude, farthest)}`;
}

/**
 * The box, in degrees, around a geometry (SQL) that holds everything within some meters of it (SQL), as SQL. `latitude`
 * is the SQL of the geometry's latitude furthest from the equator, where a degree of longitude spans the least.
 */
function boxAround(geometry: string, latitude: string, meters: string): string {
  const reachDegrees = `${meters} / ${String(MIN_METERS_PER_DEGREE)}`;
  const farthestLatitude = `${latitude} + ${reachDegrees}`;
  const reachLongitude = `CASE WHEN ${farthestLatitude} >= ${String(POLAR_LATITUDE)} THEN 360
                               ELSE ${reachDegrees} / cos(radians(${farthestLatitude})) END`;
  return `ST_Expand(${geometry}, ${reachLongitude}, ${reachDegrees})`;
}

/**
 * The Known Place rule over a whole Explored Zone: true for the Gazetteer place `place` when some geometry of
 * `explored` (a table, or a subquery in parentheses, with a `geom`) makes it a Known Place (see `knownPlaceMatch`).
 */
export function knownPlaceCondition(place: string, explored: string, distances: string): string {
  return `EXISTS (SELECT FROM ${explored} AS explored WHERE ${knownPlaceMatch(place, "explored.geom", distances)})`;
}

/**
 * The name of the Gazetteer place `place` (a row of `gazetteer_place`) in a language (the SQL of its code), or
 * GeoNames' name where it has none in it, as SQL.
 */
export function placeName(place: string, language: string): string {
  return `coalesce(CASE ${language} WHEN 'es' THEN ${place}.name_es WHEN 'en' THEN ${place}.name_en END, ${place}.name)`;
}

/**
 * From which zoom level the map shows the names of each kind of place: the lower kinds are dropped as it zooms out, as
 * base maps do.
 */
const KIND_MIN_ZOOM: Record<PlaceKind, number> = { city: 0, town: 7, village: 10, neighbourhood: 12 };

/** The kinds of place whose names the map shows at a zoom level. */
const kindsShownAt = (zoom: number): PlaceKind[] => PLACE_KINDS.filter((kind) => zoom >= KIND_MIN_ZOOM[kind]);

/** Known Places, each with its kind and its name in one language. */
export type KnownPlaceCollection = FeatureCollection<Point, { id: number; kind: PlaceKind; name: string }>;

/**
 * The Known Places in the rectangle whose names the map shows at the zoom level, named in `language` (or with
 * GeoNames' name where they have none in it): the larger kinds first, and the most populated first within a kind, at
 * most `limit` of them.
 */
export async function knownPlacesIn(
  pool: pg.Pool,
  settings: Settings,
  rectangle: Rectangle,
  zoom: number,
  language: NameLanguage,
  limit: number,
): Promise<KnownPlaceCollection> {
  const kinds = kindsShownAt(zoom);
  const { rows } = await pool.query<{ id: number; kind: PlaceKind; lon: number; lat: number; name: string }>(
    `SELECT place.id, place.kind, ST_X(place.position) AS lon, ST_Y(place.position) AS lat,
            ${placeName("place", "$6")} AS name
       FROM gazetteer_place AS place
      WHERE place.position && ST_MakeEnvelope($1, $2, $3, $4, 4326)
        AND place.kind = ANY ($5::text[])
        AND ${knownPlaceCondition("place", "(SELECT geom FROM zone WHERE kind = 'explored')", "$7")}
      ORDER BY array_position($8::text[], place.kind), place.population DESC, place.id
      LIMIT $9`,
    [
      rectangle.west,
      rectangle.south,
      rectangle.east,
      rectangle.north,
      kinds,
      language,
      JSON.stringify(knownPlaceDistances(settings)),
      PLACE_KINDS,
      limit,
    ],
  );
  return {
    type: "FeatureCollection",
    features: rows.map(({ id, kind, lon, lat, name }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { id, kind, name },
    })),
  };
}
