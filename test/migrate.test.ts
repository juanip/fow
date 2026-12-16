import { readFile } from "node:fs/promises";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readHistory } from "../src/server/history.ts";
import { listImports } from "../src/server/imports.ts";
import { migrate } from "../src/server/migrate.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { spot } from "./support/spot.ts";

let pool: pg.Pool;

beforeEach(async () => {
  pool = new pg.Pool({ connectionString: await freshDatabase() });
});

afterEach(async () => {
  await pool.end();
});

/** Brings the database to where it was before Points remembered their Sources. */
async function applyUpTo0002(): Promise<void> {
  await pool.query("CREATE TABLE schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const name of ["0001_zones.sql", "0002_points.sql"]) {
    await pool.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    await pool.query("INSERT INTO schema_migration (name) VALUES ($1)", [name]);
  }
}

describe("Migrations", () => {
  it("keep the Points imported before Duplicate Points existed, each with its Source and metadata", async () => {
    await applyUpTo0002();
    const metadata = { dataType: "timelinePath", entry: { point: "-34.6037°, -58.3816°", time: spot.time } };
    await pool.query(
      `INSERT INTO point (geom, recorded_at, accuracy_m, source, metadata)
       VALUES (ST_SetSRID(ST_MakePoint($1, $2), 4326), $3, NULL, 'android-timeline', $4)`,
      [spot.lon, spot.lat, spot.time, JSON.stringify(metadata)],
    );

    await migrate(pool);

    const client = await pool.connect();
    try {
      expect(await readHistory(client)).toEqual([
        {
          lat: spot.lat,
          lon: spot.lon,
          recordedAt: new Date(spot.time),
          accuracyMeters: null,
          sources: [{ source: "android-timeline", metadata }],
        },
      ]);
      expect(await listImports(client)).toEqual([]);
    } finally {
      client.release();
    }
  });
});
