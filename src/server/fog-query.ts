import type { MultiPolygon, Polygon } from "geojson";
import type pg from "pg";
import type { Settings } from "./settings.ts";
import { EARTH_RADIUS_METERS, MAX_LATITUDE, mercatorMetersPerPixel } from "../shared/web-mercator.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import { FINEST_LEVEL, overviewError, refreshOutdatedZoneOverview } from "./zone-overview.ts";

export type { ZoneKind };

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
   * The outline of the Explored, Inferred and Transit Zones together, which the map cuts out of the opaque Fog. Present
   * only when there is Inferred or Transit Zone in the rectangle: without them, this is just the Explored Zone.
   */
  outline?: Polygon | MultiPolygon;
}

/** How far the geometry shown may stray inside the real one: less than the eye can tell. */
const SIMPLIFICATION_TOLERANCE_PX = 0.5;
/**
 * How much less than that zones grow by. The map stretches the ground more on the side of a zone further from the
 * equator, so growing it by the full allowance would leave it a little more than that allowance wider than the Minimum
 * Visible Size.
 */
const GROWTH_SHORTFALL_PX = 0.05;
/**
 * The Explored, Inferred and Transit Zones as the map shows them at a zoom level, clipped to the rectangle.
 *
 * Seen from far, every zone grows up to the Minimum Visible Size. Every part of what they cover lies in a Sight Radius
 * circle (around a Point, or along a Leg or an Inferred Leg), so widening them by the pixels that such a circle lacks
 * to measure the Minimum Visible Size on screen leaves every part inside a spot at least that wide, and adds nothing
 * beyond what lies near it. Zones of a kind that grow into each other come back
 * merged. Then zones of a kind closer on screen than the Merge Distance show merged too: each kind is grown by half
 * of it and shrunk back by as much, which fills the gaps narrower than it and leaves the outer edges where they were.
 * The geometry is simplified for the zoom. Where zones of several kinds overlap, the most certain one shows: what is
 * explored shows as explored, and what is inferred and transited, as inferred.
 */
export async function queryFog(
  pool: pg.Pool,
  settings: Settings,
  rectangle: Rectangle,
  zoom: number,
): Promise<FogQueryResult> {
  const south = Math.max(rectangle.south, -MAX_LATITUDE);
  const north = Math.min(rectangle.north, MAX_LATITUDE);
  if (south >= north) return { type: "FeatureCollection", features: [] };

  const metersPerPixel = mercatorMetersPerPixel(zoom);
  // Seen from far, the zones are read from their overview at the zoom level, which strays from them by a small
  // fraction of a pixel; simplifying for the zoom then strays less, so that both together stray no more than
  // simplifying the zones themselves would. Closer, the zones themselves are read.
  const fromOverview = zoom < FINEST_LEVEL + 1;
  const level = Math.max(0, Math.floor(zoom));
  const overviewStray = fromOverview ? overviewError(level) : 0;
  if (fromOverview) await refreshOutdatedZoneOverview(pool);
  const parts = fromOverview
    ? `SELECT overview.kind, polygon.geom
         FROM zone_overview AS overview,
              nearby,
              setting,
              ST_Dump(CASE WHEN ST_Covers(nearby.mercator_box, overview.geom) THEN overview.geom
                           ELSE ST_CollectionExtract(ST_Intersection(overview.geom, nearby.mercator_box), 3)
                      END) AS polygon
        WHERE overview.level = setting.level AND overview.geom && nearby.mercator_box`
    : `SELECT zone.kind, ST_Transform(polygon.geom, 3857) AS geom
         FROM zone,
              nearby,
              ST_Dump(CASE WHEN ST_Covers(nearby.box, zone.geom) THEN zone.geom
                           ELSE ST_CollectionExtract(ST_Intersection(zone.geom, nearby.box), 3)
                      END) AS polygon
        WHERE zone.geom && nearby.box`;
  // Everything is worked out in Web Mercator (EPSG:3857), where a pixel spans the same distance anywhere on the
  // map. There the Sight Radius spans more the further from the equator, as the map stretches the ground, so a
  // zone grows by what its circles lack where they look smallest: at its latitude nearest the equator.
  // Simplifying can cut up to its tolerance into a zone, so the growth makes up for it too, and for what the overview
  // may have cut into it: the simplification tolerance is what is left of the allowance. The cells of the overview
  // overlap, like the zones they come from, so simplifying each on its own leaves no cracks between them.
  // The rectangle is widened by the most a zone can grow, and by the Merge Distance, so that zones just outside it
  // grow into it too, and merge with those inside it.
  // Clipping the zone and the rectangle in the same projection keeps their shared edges exactly equal, and where
  // the rectangle only touches a zone, the intersection is a line or a point: only polygons are kept.
  const { rows } = await pool.query<{ kind: ZoneKind | "outline"; geometry: Polygon | MultiPolygon }>(
    `WITH setting AS (
       SELECT $5::float8 AS max_growth, $6::float8 AS max_latitude,
              $7::float8 AS sight_radius, $8::float8 AS tolerance, $9::smallint AS level,
              $10::float8 AS overview_stray, $11::float8 AS earth_radius, $12::float8 AS merge_distance
     ), shown AS (
       SELECT ST_Transform(ST_MakeEnvelope($1, $2, $3, $4, 4326), 3857) AS envelope
     ), map_edges AS (
       SELECT ST_MakeEnvelope(-180, -setting.max_latitude, 180, setting.max_latitude, 4326) AS box FROM setting
     ), nearby AS (
       SELECT ST_Intersection(ST_Transform(widened.envelope, 4326), map_edges.box) AS box,
              ST_Intersection(widened.envelope, ST_Transform(map_edges.box, 3857)) AS mercator_box
         FROM shown, setting, map_edges,
              ST_Expand(shown.envelope, setting.max_growth + setting.merge_distance) AS widened (envelope)
     ), part AS (
       ${parts}
     ), placed AS (
       SELECT part.kind, part.geom,
              CASE WHEN ST_YMin(part.geom) <= 0 AND ST_YMax(part.geom) >= 0 THEN 0
                   ELSE degrees(atan(sinh(LEAST(abs(ST_YMin(part.geom)), abs(ST_YMax(part.geom)))
                                          / setting.earth_radius)))
              END AS latitude_nearest_equator
         FROM part, setting
        WHERE NOT ST_IsEmpty(part.geom)
     ), growth AS (
       SELECT placed.kind, placed.geom,
              setting.max_growth - setting.sight_radius / cos(radians(placed.latitude_nearest_equator)) AS meters
         FROM placed, setting
     ), grown AS (
       SELECT kind, CASE WHEN meters > 0 THEN ST_Buffer(geom, meters) ELSE geom END AS geom FROM growth
     ), united AS (
       SELECT COALESCE(ST_Union(geom) FILTER (WHERE kind = 'explored'), 'SRID=3857;POLYGON EMPTY') AS explored,
              COALESCE(ST_Union(geom) FILTER (WHERE kind = 'inferred'), 'SRID=3857;POLYGON EMPTY') AS inferred,
              COALESCE(ST_Union(geom) FILTER (WHERE kind = 'transit'), 'SRID=3857;POLYGON EMPTY') AS transit
         FROM grown
     ), merged AS (
       SELECT ST_Buffer(ST_Buffer(explored, setting.merge_distance / 2), -setting.merge_distance / 2) AS explored,
              ST_Buffer(ST_Buffer(inferred, setting.merge_distance / 2), -setting.merge_distance / 2) AS inferred,
              ST_Buffer(ST_Buffer(transit, setting.merge_distance / 2), -setting.merge_distance / 2) AS transit
         FROM united, setting
     ), simplified AS (
       SELECT ST_SimplifyPreserveTopology(explored, setting.tolerance) AS explored,
              ST_SimplifyPreserveTopology(inferred, setting.tolerance) AS inferred,
              ST_SimplifyPreserveTopology(transit, setting.tolerance) AS transit
         FROM merged, setting
     ), less_certain AS (
       -- What is explored is neither inferred nor transited, and what is inferred is not transited: each zone is taken
       -- out of the less certain ones, once all are simplified (each on its own).
       SELECT explored, inferred_only, ST_Difference(transit, ST_Union(explored, inferred_only)) AS transit_only
         FROM simplified, ST_Difference(inferred, explored) AS inferred_only
     ), zone_shown AS (
       -- With nothing inferred nor transited, the outline is just the Explored Zone.
       SELECT kind, geom
         FROM less_certain,
              LATERAL (VALUES ('explored', explored),
                              ('inferred', inferred_only),
                              ('transit', transit_only),
                              ('outline', CASE WHEN ST_IsEmpty(inferred_only) AND ST_IsEmpty(transit_only) THEN explored
                                               ELSE ST_Union(ARRAY[explored, inferred_only, transit_only])
                                          END)) AS of_kind (kind, geom)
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
      (settings.minimumVisibleSizePx / 2 + SIMPLIFICATION_TOLERANCE_PX - GROWTH_SHORTFALL_PX) * metersPerPixel,
      MAX_LATITUDE,
      settings.sightRadiusMeters,
      (SIMPLIFICATION_TOLERANCE_PX - GROWTH_SHORTFALL_PX) * metersPerPixel - overviewStray,
      level,
      overviewStray,
      EARTH_RADIUS_METERS,
      settings.mergeDistancePx * metersPerPixel,
    ],
  );
  const features: ZoneFeature[] = [];
  let outline: Polygon | MultiPolygon | undefined;
  for (const { kind, geometry } of rows) {
    if (kind === "outline") outline = geometry;
    else features.push({ type: "Feature", properties: { zone: kind }, geometry });
  }
  const lessCertain = features.some((feature) => feature.properties.zone !== "explored");
  return { type: "FeatureCollection", features, ...(lessCertain && outline ? { outline } : {}) };
}
