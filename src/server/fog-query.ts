import type { MultiPolygon, Polygon } from "geojson";
import type pg from "pg";
import { SIGHT_RADIUS_METERS } from "./exploration.ts";

export type ZoneKind = "explored" | "transit";

/** A map rectangle in WGS 84 degrees. */
export interface Rectangle {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface ZoneFeature {
  type: "Feature";
  properties: { zone: ZoneKind };
  geometry: Polygon | MultiPolygon;
}

export interface FogQueryResult {
  type: "FeatureCollection";
  features: ZoneFeature[];
  /**
   * The outline of the Explored Zone and the Transit Zone together, which the map cuts out of the opaque Fog. Present
   * only when there is Transit Zone in the rectangle: without it, this is just the Explored Zone.
   */
  outline?: Polygon | MultiPolygon;
}

/** The narrowest an Explored Zone or a Transit Zone shows on screen, however far the map is zoomed out. */
const MINIMUM_VISIBLE_SIZE_PX = 8;
/** How far the simplified geometry may stray from the real one: less than the eye can tell. */
const SIMPLIFICATION_TOLERANCE_PX = 0.5;
/** The Web Mercator limit, where the map ends. */
const MAX_LATITUDE = 85.051_128_78;
/** The sphere Web Mercator projects. */
const EARTH_RADIUS_METERS = 6_378_137;
/** MapLibre's zoom levels: the whole world is 512 px wide at zoom 0, and doubles at each level. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;

/** How many Web Mercator meters one pixel spans at a zoom level, the same everywhere on the map. */
function mercatorMetersPerPixel(zoom: number): number {
  return (2 * Math.PI * EARTH_RADIUS_METERS) / (WORLD_SIZE_AT_ZOOM_0_PX * 2 ** zoom);
}

/**
 * The Explored Zone and the Transit Zone as the map shows them at a zoom level, clipped to the rectangle.
 *
 * Seen from far, both zones grow up to the Minimum Visible Size, and what both grow over shows as explored. Every
 * part of what they cover lies in a Sight Radius circle (around a Point, or along a Leg), so widening them by the
 * pixels that such a circle lacks to measure the Minimum Visible Size on screen leaves every part inside a spot at
 * least that wide, and adds nothing beyond what lies near it. Zones of a kind that grow into each other come back
 * merged. The geometry is simplified for the zoom.
 */
export async function queryFog(pool: pg.Pool, rectangle: Rectangle, zoom: number): Promise<FogQueryResult> {
  const south = Math.max(rectangle.south, -MAX_LATITUDE);
  const north = Math.min(rectangle.north, MAX_LATITUDE);
  if (south >= north) return { type: "FeatureCollection", features: [] };

  const metersPerPixel = mercatorMetersPerPixel(zoom);
  // Everything is worked out in Web Mercator (EPSG:3857), where a pixel spans the same distance anywhere on the
  // map. There the Sight Radius spans more the further from the equator, as the map stretches the ground, so a
  // zone grows by what its circles lack where they look smallest: at its latitude nearest the equator.
  // Simplifying can cut up to its tolerance into a zone, so the growth makes up for it too.
  // The rectangle is widened by the most a zone can grow, so that zones just outside it grow into it too.
  // Clipping the zone and the rectangle in the same projection keeps their shared edges exactly equal, and where
  // the rectangle only touches a zone, the intersection is a line or a point: only polygons are kept.
  const { rows } = await pool.query<{ kind: ZoneKind | "outline"; geometry: Polygon | MultiPolygon }>(
    `WITH setting AS (
       SELECT $5::float8 AS max_growth, $6::float8 AS max_latitude,
              $7::float8 AS sight_radius, $8::float8 AS tolerance
     ), shown AS (
       SELECT ST_Transform(ST_MakeEnvelope($1, $2, $3, $4, 4326), 3857) AS envelope
     ), nearby AS (
       SELECT ST_Intersection(
                ST_Transform(ST_Expand(shown.envelope, setting.max_growth), 4326),
                ST_MakeEnvelope(-180, -setting.max_latitude, 180, setting.max_latitude, 4326)) AS box
         FROM shown, setting
     ), part AS (
       SELECT zone.kind, part.geom,
              CASE WHEN ST_YMin(part.geom) <= 0 AND ST_YMax(part.geom) >= 0 THEN 0
                   ELSE LEAST(abs(ST_YMin(part.geom)), abs(ST_YMax(part.geom)))
              END AS latitude_nearest_equator
         FROM zone, nearby, ST_CollectionExtract(ST_Intersection(zone.geom, nearby.box), 3) AS part (geom)
        WHERE zone.geom && nearby.box
          AND NOT ST_IsEmpty(part.geom)
     ), grown AS (
       SELECT part.kind,
              ST_Buffer(ST_Transform(part.geom, 3857),
                        GREATEST(0, setting.max_growth
                                    - setting.sight_radius / cos(radians(part.latitude_nearest_equator)))) AS geom
         FROM part, setting
     ), merged AS (
       SELECT COALESCE(ST_Union(geom) FILTER (WHERE kind = 'explored'), 'SRID=3857;POLYGON EMPTY') AS explored,
              COALESCE(ST_Union(geom) FILTER (WHERE kind = 'transit'), 'SRID=3857;POLYGON EMPTY') AS transit
         FROM grown
     ), simplified AS (
       SELECT ST_SimplifyPreserveTopology(explored, setting.tolerance) AS explored,
              ST_SimplifyPreserveTopology(ST_Difference(transit, explored), setting.tolerance) AS transit
         FROM merged, setting
     ), zone_shown AS (
       -- Each was simplified on its own, so the Explored Zone is taken out of the Transit Zone once more.
       SELECT kind, geom
         FROM simplified,
              ST_Difference(transit, explored) AS transit_only,
              LATERAL (VALUES ('explored', explored),
                              ('transit', transit_only),
                              ('outline', ST_Union(explored, transit_only))) AS of_kind (kind, geom)
     )
     SELECT zone_shown.kind, ST_AsGeoJSON(ST_Transform(visible.geom, 4326))::json AS geometry
       FROM zone_shown,
            shown,
            ST_CollectionExtract(ST_Intersection(zone_shown.geom, shown.envelope), 3) AS visible (geom)
      WHERE NOT ST_IsEmpty(visible.geom)`,
    [
      rectangle.west,
      south,
      rectangle.east,
      north,
      (MINIMUM_VISIBLE_SIZE_PX / 2 + SIMPLIFICATION_TOLERANCE_PX) * metersPerPixel,
      MAX_LATITUDE,
      SIGHT_RADIUS_METERS,
      SIMPLIFICATION_TOLERANCE_PX * metersPerPixel,
    ],
  );
  const features: ZoneFeature[] = [];
  let outline: Polygon | MultiPolygon | undefined;
  for (const { kind, geometry } of rows) {
    if (kind === "outline") outline = geometry;
    else features.push({ type: "Feature", properties: { zone: kind }, geometry });
  }
  const transited = features.some((feature) => feature.properties.zone === "transit");
  return { type: "FeatureCollection", features, ...(transited && outline ? { outline } : {}) };
}
