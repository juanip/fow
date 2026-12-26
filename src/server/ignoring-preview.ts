import type { FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Polygon } from "geojson";
import type pg from "pg";
import type { IgnoringPreview, LostKnownPlace } from "../shared/ignoring-preview.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import { PLACE_KINDS } from "./gazetteer.ts";
import type { NameLanguage } from "./geonames/dump.ts";
import { ignoreChosenPoints, type PointChoice } from "./ignored-points.ts";
import { knownPlaceCondition, knownPlaceDistances, knownPlaceMatch, nearEnoughToBeKnown, placeName } from "./known-places.ts";
import type { Settings } from "./settings.ts";

/**
 * How thin a change may be and still be told of none: a zone made again from its pieces comes back a little otherwise,
 * where its Sight Radius circles are drawn with other vertices, by well under this.
 */
const SLIVER_METERS = 1;
/** As many degrees: about that many meters along a meridian, and fewer along a parallel. */
const SLIVER_DEGREES = SLIVER_METERS / 111_320;

const EMPTY_POLYGON = "'SRID=4326;POLYGON EMPTY'::geometry";

/**
 * The size of the grid, in degrees, that what each kind shows is snapped to before telling where it changed: far under
 * a millimeter. The zones before and after nearly share many edges, and GEOS's overlays of such polygons, unsnapped,
 * now and then lose a whole polygon, or fail.
 */
const GRID_DEGREES = 1e-9;

/** The polygons of a geometry (SQL), snapped to the grid of `GRID_DEGREES`, as SQL. */
const onTheGrid = (geometry: string) =>
  `ST_ReducePrecision(ST_CollectionExtract(${geometry}, 3), ${String(GRID_DEGREES)})`;

/**
 * What ignoring the Points of a choice would do, found by ignoring them: run it in a transaction, with the Settings in
 * force, and roll the transaction back afterwards, always. So it tells what ignoring the same Points does, by the same
 * rules. The Journal is left alone.
 */
export async function previewIgnoring(
  client: pg.ClientBase,
  settings: Settings,
  choice: PointChoice,
  language: NameLanguage,
): Promise<IgnoringPreview> {
  const { rows: lastPieces } = await client.query<{ id: string }>("SELECT coalesce(max(id), 0)::text AS id FROM leg");
  const lastPiece = lastPieces[0]?.id ?? "0";
  // The overview of the zones is left as it was: the transaction is rolled back, and nothing here reads it.
  const points = await ignoreChosenPoints(client, settings, choice, { keepPreviousZones: true, refreshOverview: false });
  if (points === 0) return nothingChanges(0);

  // Only the zones that changed (each a kind in a cell) can change what the map shows, and only where they changed:
  // there, what each kind covers is what the zones of that kind cover, the others' included, since zones reach beyond
  // their cells. Where kinds overlap, the most certain shows, as on the map. It is worked out cell by cell, each over
  // the region where its own zones changed, and the cells' answers are merged: a region the size of a cell, and the
  // zones that reach it, are cheap to work with, where one region along every changed cell would span the globe.
  const { rows: areaRows } = await client.query<{
    zone: ZoneKind | null;
    geometry: Polygon | MultiPolygon;
    square_meters: number;
  }>(
    `WITH region AS MATERIALIZED (
       SELECT previous.cell_x, previous.cell_y, ST_Union(part.geom) AS geom
         FROM previous_zone AS previous
         LEFT JOIN zone AS now USING (cell_x, cell_y, kind),
              ST_Dump(ST_SymDifference(coalesce(previous.geom, ${EMPTY_POLYGON}), coalesce(now.geom, ${EMPTY_POLYGON}))) AS part
        WHERE ST_Dimension(part.geom) = 2 AND NOT ST_IsEmpty(ST_Buffer(part.geom, -$1::float8))
        GROUP BY previous.cell_x, previous.cell_y
     ), state AS (
       SELECT region.cell_x, region.cell_y, zones.state, zones.kind,
              ST_CollectionExtract(ST_Intersection(zones.geom, region.geom), 3) AS geom
         FROM region,
              LATERAL (SELECT 'after' AS state, zone.kind, zone.geom FROM zone WHERE zone.geom && region.geom
                        UNION ALL
                       SELECT 'before', zone.kind, zone.geom
                         FROM zone
                        WHERE zone.geom && region.geom
                          AND NOT EXISTS (SELECT FROM previous_zone AS previous
                                           WHERE (previous.cell_x, previous.cell_y, previous.kind)
                                                 = (zone.cell_x, zone.cell_y, zone.kind))
                        UNION ALL
                       SELECT 'before', previous.kind, previous.geom
                         FROM previous_zone AS previous
                        WHERE previous.geom && region.geom) AS zones
     ), covered AS (
       SELECT region.cell_x, region.cell_y, states.state,
              coalesce(ST_Union(state.geom) FILTER (WHERE state.kind = 'explored'), ${EMPTY_POLYGON}) AS explored,
              coalesce(ST_Union(state.geom) FILTER (WHERE state.kind = 'inferred'), ${EMPTY_POLYGON}) AS inferred,
              coalesce(ST_Union(state.geom) FILTER (WHERE state.kind = 'transit'), ${EMPTY_POLYGON}) AS transit
         FROM region
              CROSS JOIN (VALUES ('before'), ('after')) AS states (state)
              LEFT JOIN state USING (cell_x, cell_y, state)
        GROUP BY region.cell_x, region.cell_y, states.state
     ), shown AS (
       SELECT covered.cell_x, covered.cell_y, covered.state,
              ${onTheGrid("covered.explored")} AS explored,
              ${onTheGrid("ST_Difference(covered.inferred, covered.explored)")} AS inferred,
              ${onTheGrid("ST_Difference(covered.transit, ST_Union(covered.explored, covered.inferred))")} AS transit,
              ${onTheGrid("ST_Difference(region.geom, ST_Union(ARRAY[covered.explored, covered.inferred, covered.transit]))")}
                AS fog
         FROM covered JOIN region USING (cell_x, cell_y)
     ), became AS (
       SELECT of_zone.zone, ST_Union(of_zone.geom) AS geom
         FROM shown AS after
              JOIN shown AS before USING (cell_x, cell_y),
              LATERAL (VALUES ('explored', ST_Difference(after.explored, before.explored)),
                              ('inferred', ST_Difference(after.inferred, before.inferred)),
                              ('transit', ST_Difference(after.transit, before.transit)),
                              (NULL, ST_Difference(after.fog, before.fog))) AS of_zone (zone, geom)
        WHERE after.state = 'after' AND before.state = 'before'
        GROUP BY of_zone.zone
     ), part AS (
       SELECT became.zone, part.geom
         FROM became, ST_Dump(ST_CollectionExtract(became.geom, 3)) AS part
        WHERE NOT ST_IsEmpty(ST_Buffer(part.geom, -$1::float8))
     )
     SELECT zone, ST_AsGeoJSON(ST_Multi(ST_Collect(geom)))::json AS geometry,
            sum(ST_Area(geom::geography)) AS square_meters
       FROM part
      GROUP BY zone
      ORDER BY zone NULLS FIRST`,
    [SLIVER_DEGREES],
  );
  // The Legs that join the Points left are the pieces derived since: those of the Points alone clear no line.
  const { rows: joiningLegs } = await client.query<{ zone: ZoneKind; geometry: LineString | MultiLineString }>(
    `SELECT kind AS zone, ST_AsGeoJSON(ST_LineMerge(ST_Collect(geom ORDER BY id)))::json AS geometry
       FROM leg
      WHERE id > $1::bigint AND ST_GeometryType(geom) = 'ST_LineString'
      GROUP BY point_id, kind
      ORDER BY min(id)`,
    [lastPiece],
  );
  const legs = featuresOf(joiningLegs);
  if (areaRows.length === 0) return { ...nothingChanges(points), legs };

  const distances = knownPlaceDistances(settings);
  // The places an Explored Zone that changed made known are looked for zone by zone, through the index on their
  // positions: those zones are few, and the places many.
  const { rows: places } = await client.query<LostKnownPlace>(
    `WITH known_before AS MATERIALIZED (
       SELECT DISTINCT place.id
         FROM previous_zone AS previous
              JOIN gazetteer_place AS place
                ON ${nearEnoughToBeKnown("place", "previous.geom", "$3::float8")}
               AND ${knownPlaceMatch("place", "previous.geom", "$1")}
        WHERE previous.kind = 'explored'
     )
     SELECT place.id, ${placeName("place", "$2")} AS name, place.kind
       FROM known_before JOIN gazetteer_place AS place USING (id)
      WHERE NOT ${knownPlaceCondition("place", "(SELECT geom FROM zone WHERE kind = 'explored')", "$1")}
      ORDER BY array_position($4::text[], place.kind), place.population DESC, place.id`,
    [JSON.stringify(distances), language, Math.max(...Object.values(distances)), PLACE_KINDS],
  );

  return {
    points,
    changesTheMap: true,
    areas: featuresOf(areaRows),
    legs,
    fogReturnsSquareMeters: Math.round(areaRows.find((row) => row.zone === null)?.square_meters ?? 0),
    knownPlacesLost: places,
  };
}

/** Geometries, each with the zone it shows or clears, as GeoJSON features. */
function featuresOf<G extends Geometry, Z extends ZoneKind | null>(
  rows: { zone: Z; geometry: G }[],
): FeatureCollection<G, { zone: Z }> {
  return {
    type: "FeatureCollection",
    features: rows.map(({ zone, geometry }) => ({ type: "Feature", properties: { zone }, geometry })),
  };
}

/** The preview of ignoring Points that change nothing on the map. */
function nothingChanges(points: number): IgnoringPreview {
  return {
    points,
    changesTheMap: false,
    areas: { type: "FeatureCollection", features: [] },
    legs: { type: "FeatureCollection", features: [] },
    fogReturnsSquareMeters: 0,
    knownPlacesLost: [],
  };
}
