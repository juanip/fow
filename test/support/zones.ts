import pg from "pg";
import type { ZoneKind } from "../../src/server/fog-query.ts";

/**
 * Stores zones of a kind straight into the database, each a Sight Radius circle (100 m) around a center. For states no
 * Import leaves: a Leg joins every two consecutive Points of an Import, so an Import never leaves two zones apart.
 */
export async function storeCircles(
  databaseUrl: string,
  kind: ZoneKind,
  centers: [lat: number, lon: number][],
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    for (const [lat, lon] of centers) {
      await client.query(
        "INSERT INTO zone SELECT $1, ST_Multi(ST_Buffer(ST_MakePoint($2, $3)::geography, 100)::geometry)",
        [kind, lon, lat],
      );
    }
  } finally {
    await client.end();
  }
}
