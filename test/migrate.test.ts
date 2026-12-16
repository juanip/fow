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

/** Brings the database to where it was after applying the given migrations only. */
async function applyOnly(...names: string[]): Promise<void> {
  await pool.query("CREATE TABLE schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const name of names) {
    await pool.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    await pool.query("INSERT INTO schema_migration (name) VALUES ($1)", [name]);
  }
}

describe("Migrations", () => {
  it("keep the Points imported before Duplicate Points existed, each with its Source and metadata", async () => {
    // Before Points remembered their Sources.
    await applyOnly("0001_zones.sql", "0002_points.sql");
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

  it("leave unknown how many Imprecise Points the Imports done before they were counted read", async () => {
    await applyOnly(
      "0001_zones.sql",
      "0002_points.sql",
      "0003_sources_and_imports.sql",
      "0004_invalid_entries.sql",
      "0005_exploration.sql",
    );
    await pool.query(
      `INSERT INTO import (source, points_read, points_new, points_duplicate, entries_invalid)
       VALUES ('android-timeline', 3, 2, 1, 0)`,
    );

    await migrate(pool);

    expect(await listImports(pool)).toMatchObject([{ read: 3, invalid: 0, imprecise: null }]);
  });

  it("keep which of the Points imported before Imprecise Points existed are imprecise", async () => {
    await applyOnly("0001_zones.sql", "0002_points.sql");
    await pool.query(
      `INSERT INTO point (geom, recorded_at, accuracy_m, source, metadata)
       SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326), $3, accuracy, 'android-timeline', '{}'
         FROM unnest(ARRAY[NULL, 12, 1500]::float8[]) AS accuracy`,
      [spot.lon, spot.lat, spot.time],
    );

    await migrate(pool);

    const { rows } = await pool.query<{ best: number }>("SELECT best_accuracy_m AS best FROM point ORDER BY id");
    expect(rows.map((row) => row.best).sort((a, b) => a - b)).toEqual([0, 12, 1500]);
  });

  it("leave unknown how many Invalid Entries the Imports done before they were counted skipped", async () => {
    await applyOnly("0001_zones.sql", "0002_points.sql", "0003_sources_and_imports.sql");
    await pool.query(
      "INSERT INTO import (source, points_read, points_new, points_duplicate) VALUES ('android-timeline', 3, 2, 1)",
    );

    await migrate(pool);

    expect(await listImports(pool)).toMatchObject([
      { source: "android-timeline", read: 3, new: 2, duplicates: 1, invalid: null },
    ]);
  });
});
