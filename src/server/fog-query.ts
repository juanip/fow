import type { MultiPolygon, Polygon } from "geojson";
import type pg from "pg";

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
}

/** The Explored Zone and the Transit Zone, clipped to the rectangle. */
export async function queryFog(pool: pg.Pool, rectangle: Rectangle): Promise<FogQueryResult> {
  const { rows } = await pool.query<{ kind: ZoneKind; geometry: Polygon | MultiPolygon }>(
    // Where the rectangle only touches a zone, the intersection is a line or a point: only polygons are kept.
    `SELECT zone.kind, ST_AsGeoJSON(clipped.geom)::json AS geometry
       FROM zone,
            ST_MakeEnvelope($1, $2, $3, $4, 4326) AS envelope,
            ST_CollectionExtract(ST_Intersection(zone.geom, envelope), 3) AS clipped (geom)
      WHERE zone.geom && envelope
        AND NOT ST_IsEmpty(clipped.geom)`,
    [rectangle.west, rectangle.south, rectangle.east, rectangle.north],
  );
  return {
    type: "FeatureCollection",
    features: rows.map((row) => ({ type: "Feature", properties: { zone: row.kind }, geometry: row.geometry })),
  };
}
