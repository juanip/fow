import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/server/app.ts";
import { listImports } from "../src/server/imports.ts";
import { migrate } from "../src/server/migrate.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import { listSources } from "../src/server/sources.ts";
import { isExplored, zonesAt } from "./support/api.ts";
import { emptyDatabase } from "./support/fresh-database.ts";
import { historyIn } from "./support/history.ts";
import { livePoint, OTHER_SESSION, recordLivePoints } from "./support/live-exploration.ts";
import { metersAway, spot } from "./support/spot.ts";
import { storeCircles } from "./support/zones.ts";

let databaseUrl: string;
let pool: pg.Pool;

beforeEach(async () => {
  databaseUrl = await emptyDatabase();
  pool = new pg.Pool({ connectionString: databaseUrl });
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

    expect(await historyIn(databaseUrl)).toEqual([
      {
        lat: spot.lat,
        lon: spot.lon,
        recordedAt: new Date(spot.time),
        accuracyMeters: null,
        sources: [{ source: "android-timeline", metadata }],
      },
    ]);
    expect(await listImports(pool)).toEqual([]);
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
    // Apart enough that each one's Sight Radius, and the Leg between two of them, stays clear of the third.
    const withoutAccuracy = metersAway(0, 0);
    const accurateTo12m = metersAway(0, 2_000);
    const accurateTo1500m = metersAway(2_000, 0);
    for (const [[lat, lon], accuracyMeters] of [
      [withoutAccuracy, null],
      [accurateTo12m, 12],
      [accurateTo1500m, 1500],
    ] as const) {
      await pool.query(
        `INSERT INTO point (geom, recorded_at, accuracy_m, source, metadata)
         VALUES (ST_SetSRID(ST_MakePoint($1, $2), 4326), $3, $4, 'android-timeline', '{}')`,
        [lon, lat, spot.time, accuracyMeters],
      );
    }

    await migrate(pool);

    // Which of them clear Fog, with the initial accuracy threshold and with one stricter than any of their accuracies.
    const clearedAt = async (accuracyThresholdMeters: number) => {
      const app = await buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, accuracyThresholdMeters } });
      try {
        return {
          withoutAccuracy: await isExplored(app, ...withoutAccuracy),
          accurateTo12m: await isExplored(app, ...accurateTo12m),
          accurateTo1500m: await isExplored(app, ...accurateTo1500m),
        };
      } finally {
        await app.close();
      }
    };
    expect(await clearedAt(DEFAULT_SETTINGS.accuracyThresholdMeters)).toEqual({
      withoutAccuracy: true,
      accurateTo12m: true,
      accurateTo1500m: false,
    });
    expect(await clearedAt(1)).toEqual({ withoutAccuracy: true, accurateTo12m: false, accurateTo1500m: false });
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

    expect(await historyIn(databaseUrl)).toEqual([
      {
        lat: spot.lat,
        lon: spot.lon,
        recordedAt: new Date(spot.time),
        accuracyMeters: 12,
        sources: [{ source: "android-timeline", metadata }],
      },
    ]);
    expect(await listImports(pool)).toMatchObject([
      { source: "android-timeline", read: 1, new: 1, duplicates: 0, imprecise: 0, invalid: 0 },
    ]);
    expect(await listSources(pool)).toEqual([
      { name: "android-timeline", kind: "continuous", lastPointDay: "2024-05-01" },
    ]);
  });

  it("keep the Live Session of the Points recorded by no Continuous Source but Live Exploration", async () => {
    const files = (await readdir(new URL("../migrations/", import.meta.url))).filter((file) => file.endsWith(".sql"));
    await applyOnly(...files.filter((file) => file < "0022").sort());
    await pool.query(
      `INSERT INTO source (connector, alias, address, api_key, kind)
       VALUES ('immich', 'Photos', 'http://photos.test', 'synthetic-key', 'sporadic')`,
    );
    // Points Live Exploration recorded, an hour and 2 km apart: alone, with the phone Timeline, and with a photo.
    const points = [
      { name: "alone", northMeters: 0, minutes: 0 },
      { name: "withTimeline", northMeters: 2_000, minutes: 60 },
      { name: "withPhoto", northMeters: 4_000, minutes: 120 },
    ];
    for (const { name, northMeters, minutes } of points) {
      const { lat, lon, recordedAt, liveSession } = livePoint(northMeters, 0, minutes);
      await pool.query(
        `WITH new_point AS (
           INSERT INTO point (geom, recorded_at, accuracy_m, best_accuracy_m, continuous)
           VALUES (ST_SetSRID(ST_MakePoint($1, $2), 4326), $3, 10, 10, true)
           RETURNING id
         )
         INSERT INTO point_source (point_id, source_id, metadata)
         SELECT new_point.id, source.id, CASE WHEN source.connector = 'live' THEN $4::json ELSE '{}' END
           FROM new_point, source
          WHERE source.connector = 'live'
             OR ($5 = 'withTimeline' AND source.name = 'android-timeline')
             OR ($5 = 'withPhoto' AND source.alias = 'Photos')`,
        [lon, lat, recordedAt, JSON.stringify({ dataType: "currentPosition", liveSession }), name],
      );
    }

    await migrate(pool);

    // The app then records, 300 m west of each a minute before it in the same Live Session, and 300 m east of it a
    // minute after in another one. Between Points recorded by the app alone, a Leg joins those of one Live Session,
    // and only an Inferred Leg those of different ones; a Point of the phone Timeline forms Legs with both.
    const app = await buildApp({ databaseUrl });
    try {
      await recordLivePoints(
        app,
        points.flatMap(({ northMeters, minutes }) => [
          livePoint(northMeters, -300, minutes - 1),
          { ...livePoint(northMeters, 300, minutes + 1), liveSession: OTHER_SESSION },
        ]),
      );

      const joined = [];
      for (const { name, northMeters } of points) {
        joined.push({
          name,
          sameSession: await zonesAt(app, ...metersAway(northMeters, -150)),
          otherSession: await zonesAt(app, ...metersAway(northMeters, 150)),
        });
      }
      expect(joined).toEqual([
        { name: "alone", sameSession: ["explored"], otherSession: ["inferred"] },
        { name: "withTimeline", sameSession: ["explored"], otherSession: ["explored"] },
        { name: "withPhoto", sameSession: ["explored"], otherSession: ["inferred"] },
      ]);
    } finally {
      await app.close();
    }
  });

  it("start with the phone Timeline as the only Source, a Continuous Source", async () => {
    await migrate(pool);

    expect(await listSources(pool)).toEqual([{ name: "android-timeline", kind: "continuous", lastPointDay: null }]);
  });

  it("ignore no Point of a History from before Ignored Points, and compute none of its zones again", async () => {
    await migrate(pool);
    const app = await buildApp({ databaseUrl });
    try {
      await recordLivePoints(app, [livePoint(0, 0, 0), livePoint(0, 300, 1)]);
    } finally {
      await app.close();
    }
    // The database as it was before Points could be ignored, with its zones computed by the current Exploration. A
    // zone where the History clears nothing tells whether they are computed again.
    await pool.query("DROP INDEX point_globe_idx");
    await pool.query("ALTER TABLE point DROP COLUMN ignored, DROP COLUMN ignored_at");
    await pool.query("DELETE FROM schema_migration WHERE name = '0024_ignored_points.sql'");
    await storeCircles(databaseUrl, "explored", [[10, 10]]);

    const upgraded = await buildApp({ databaseUrl });
    try {
      expect(await isExplored(upgraded, 10, 10)).toBe(true);
      expect(await zonesAt(upgraded, ...metersAway(0, 150))).toEqual(["explored"]);
      const response = await upgraded.inject({ method: "GET", url: "/api/history" });
      const [lat, lon] = metersAway(0, 300);
      expect(response.json()).toEqual({ empty: false, lastPoint: { lat, lon } });
    } finally {
      await upgraded.close();
    }
  });
});
