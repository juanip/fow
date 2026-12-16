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
  geometry: unknown;
}

export interface FogQueryResult {
  type: "FeatureCollection";
  features: ZoneFeature[];
}

/** The Explored Zone and the Transit Zone, clipped to the rectangle. */
export async function queryFog(pool: pg.Pool, rectangle: Rectangle): Promise<FogQueryResult> {
  const { rows } = await pool.query<{ kind: ZoneKind; geometry: unknown }>(
    `SELECT zone.kind, ST_AsGeoJSON(ST_Intersection(zone.geom, envelope))::json AS geometry
       FROM zone, ST_MakeEnvelope($1, $2, $3, $4, 4326) AS envelope
      WHERE zone.geom && envelope
        AND NOT ST_IsEmpty(ST_Intersection(zone.geom, envelope))`,
    [rectangle.west, rectangle.south, rectangle.east, rectangle.north],
  );
  return {
    type: "FeatureCollection",
    features: rows.map((row) => ({ type: "Feature", properties: { zone: row.kind }, geometry: row.geometry })),
  };
}
