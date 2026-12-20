import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readHistory } from "../src/server/history.ts";
import { listImports } from "../src/server/imports.ts";
import { migrate } from "../src/server/migrate.ts";
import { listSources } from "../src/server/sources.ts";
import { emptyDatabase } from "./support/fresh-database.ts";
import { spot } from "./support/spot.ts";

let pool: pg.Pool;

beforeEach(async () => {
  pool = new pg.Pool({ connectionString: await emptyDatabase() });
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

  it("make the phone Timeline a Continuous Source, keeping its Points and Imports as they were", async () => {
    // Before Sources were records with a kind.
    await applyOnly(
      "0001_zones.sql",
      "0002_points.sql",
      "0003_sources_and_imports.sql",
      "0004_invalid_entries.sql",
      "0005_exploration.sql",
      "0006_imprecise_points.sql",
      "0007_settings.sql",
      "0008_incremental_exploration.sql",
      "0009_stored_settings.sql",
      "0010_gazetteer.sql",
      "0011_known_place_distances.sql",
      "0012_journal.sql",
    );
    const metadata = { dataType: "timelinePath", entry: { point: "-34.6037°, -58.3816°", time: spot.time } };
    await pool.query(
      `WITH new_point AS (
         INSERT INTO point (geom, recorded_at, accuracy_m, best_accuracy_m)
         VALUES (ST_SetSRID(ST_MakePoint($1, $2), 4326), $3, 12, 12)
         RETURNING id
       )
       INSERT INTO point_source (point_id, source, metadata) SELECT id, 'android-timeline', $4 FROM new_point`,
      [spot.lon, spot.lat, spot.time, JSON.stringify(metadata)],
    );
    await pool.query(
      `INSERT INTO import (source, points_read, points_new, points_duplicate, points_imprecise, entries_invalid)
       VALUES ('android-timeline', 1, 1, 0, 0, 0)`,
    );
    await migrate(pool);

    const client = await pool.connect();
    try {
      expect(await readHistory(client)).toEqual([
        {
          lat: spot.lat,
          lon: spot.lon,
          recordedAt: new Date(spot.time),
          accuracyMeters: 12,
          sources: [{ source: "android-timeline", metadata }],
        },
      ]);
      expect(await listImports(client)).toMatchObject([
        { source: "android-timeline", read: 1, new: 1, duplicates: 0, imprecise: 0, invalid: 0 },
      ]);
      expect(await listSources(client)).toEqual([{ name: "android-timeline", kind: "continuous" }]);
    } finally {
      client.release();
    }
  });

  it("keep the Live Session of the Points recorded by no Continuous Source but Live Exploration", async () => {
    const files = (await readdir(new URL("../migrations/", import.meta.url))).filter((file) => file.endsWith(".sql"));
    await applyOnly(...files.filter((file) => file < "0022").sort());
    await pool.query(
      `INSERT INTO source (connector, alias, address, api_key, kind)
       VALUES ('immich', 'Photos', 'http://photos.test', 'synthetic-key', 'sporadic')`,
    );
    const session = "6a1f6c1e-2f43-4d36-9a57-1d2c3b4a5e6f";
    // Points Live Exploration recorded, a minute apart: alone, with the phone Timeline, and with a photo.
    await pool.query(
      `WITH new_point AS (
         INSERT INTO point (geom, recorded_at, accuracy_m, best_accuracy_m, continuous)
         SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326), $3::timestamptz + minutes * interval '1 minute', 10, 10, true
           FROM generate_series(0, 2) AS minutes
         RETURNING id, extract(epoch FROM recorded_at - $3::timestamptz)::int / 60 AS minute
       )
       INSERT INTO point_source (point_id, source_id, metadata)
       SELECT new_point.id, source.id, CASE WHEN source.connector = 'live' THEN $4::json ELSE '{}' END
         FROM new_point, source
        WHERE source.connector = 'live'
           OR (minute = 1 AND source.name = 'android-timeline')
           OR (minute = 2 AND source.alias = 'Photos')`,
      [spot.lon, spot.lat, spot.time, JSON.stringify({ dataType: "currentPosition", liveSession: session })],
    );

    await migrate(pool);

    const { rows } = await pool.query<{ liveSession: string | null }>(
      'SELECT live_session AS "liveSession" FROM point ORDER BY recorded_at',
    );
    expect(rows).toEqual([{ liveSession: session }, { liveSession: null }, { liveSession: session }]);
  });

  it("start with the phone Timeline as the only Source, a Continuous Source", async () => {
    await migrate(pool);

    expect(await listSources(pool)).toEqual([{ name: "android-timeline", kind: "continuous" }]);
  });
});
