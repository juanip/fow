import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { Readable } from "node:stream";
import { parseArgs } from "node:util";
import { buildApp, type App } from "../src/server/app.ts";
import type { Rectangle } from "../src/server/fog-query.ts";
import { DEFAULT_SETTINGS } from "../src/server/settings.ts";
import { ANDROID_TIMELINE_SOURCE } from "../src/shared/android-timeline.ts";
import { MAX_LATITUDE, worldSizePx } from "../src/shared/web-mercator.ts";
import { POSTGIS_IMAGE } from "../test/postgis.global-setup.ts";
import { syntheticTimeline } from "./synthetic-history.ts";

/**
 * Times the Import of a large synthetic History and the Fog Queries of a map being panned and zoomed over it, against
 * an ephemeral PostGIS, never the app's database. See docs/benchmark.md.
 */

const { values } = parseArgs({
  options: {
    years: { type: "string", default: "6" },
    seed: { type: "string", default: "1" },
  },
});
const days = Math.round(Number(values.years) * 365);
const seed = Number(values.seed);
const start = new Date("2019-01-01T00:00:00Z");

/** The screen the map is shown on, in pixels: a laptop's browser window. */
const SCREEN = { width: 1440, height: 900 };

/** Where a map centered on a place at a zoom level shows, as MapLibre lays it out. */
function view(center: { lat: number; lon: number }, zoom: number): Rectangle {
  const worldSize = worldSizePx(zoom);
  const toY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const toLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  const y = toY(center.lat);
  const halfHeight = SCREEN.height / 2 / worldSize;
  const halfWidth = ((SCREEN.width / 2 / worldSize) * 360);
  return {
    west: Math.max(-180, center.lon - halfWidth),
    east: Math.min(180, center.lon + halfWidth),
    north: Math.min(MAX_LATITUDE, toLat(Math.max(0, y - halfHeight))),
    south: Math.max(-MAX_LATITUDE, toLat(Math.min(1, y + halfHeight))),
  };
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const began = performance.now();
  const result = await work();
  return [result, performance.now() - began];
}

async function importHistory(app: App, historyDays: number) {
  return timed(async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/imports?source=${ANDROID_TIMELINE_SOURCE}`,
      headers: { "content-type": "application/octet-stream" },
      payload: Readable.from(syntheticTimeline({ start, days: historyDays, seed })),
    });
    if (response.statusCode !== 201) throw new Error(`Import failed: ${response.body}`);
    return response.json<{ read: number; new: number; duplicates: number; imprecise: number }>();
  });
}

/** Runs the Fog Query for a view and times it, with the size of the answer. */
async function fogQuery(app: App, rectangle: Rectangle, zoom: number): Promise<{ ms: number; bytes: number }> {
  const [response, ms] = await timed(() =>
    app.inject({
      method: "GET",
      url: "/api/fog",
      query: Object.fromEntries(Object.entries({ ...rectangle, zoom }).map(([key, value]) => [key, String(value)])),
    }),
  );
  if (response.statusCode !== 200) throw new Error(`Fog Query failed: ${response.body}`);
  return { ms, bytes: response.rawPayload.length };
}

const percentile = (sorted: number[], fraction: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))] ?? Number.NaN;

const home = { lat: -34.6037, lon: -58.3816 };
const places = [
  home,
  { lat: -34.58, lon: -58.43 },
  { lat: -34.63, lon: -58.36 },
  { lat: 40.4168, lon: -3.7038 }, // Madrid, a trip
  { lat: -32.8895, lon: -68.8458 }, // Mendoza, a trip
  { lat: -20, lon: -30 }, // The Atlantic, nothing explored
];
/** The zoom bands the results are grouped in, and the zoom levels each is sampled at. */
const BANDS: [name: string, zooms: number[]][] = [
  ["world (0–3)", [0, 0.7, 1.5, 2, 2.5, 3]],
  ["country (4–7)", [4, 4.6, 5, 6, 6.3, 7]],
  ["city (8–12)", [8, 9, 10, 10.5, 11, 11.8, 12]],
  ["street (13–18)", [13, 14, 14.5, 15, 16, 17, 18]],
];

async function benchmarkFogQuery(app: App): Promise<string[]> {
  const lines = ["| Zoom | Queries | Median | p95 | Max | Largest answer |", "|---|---|---|---|---|---|"];
  for (const [band, zooms] of BANDS) {
    const times: number[] = [];
    let largest = 0;
    for (const zoom of zooms) {
      for (const place of places) {
        // Panning: the view centered on the place, then half a screen in each direction.
        const panned = [0, 1, 2, 3, 4].map((step) => {
          const shift = (step === 0 ? 0 : 0.5) * (SCREEN.width / worldSizePx(zoom)) * 360;
          return { lat: place.lat, lon: Math.max(-179, Math.min(179, place.lon + (step % 2 ? 1 : -1) * shift * step)) };
        });
        for (const center of panned) {
          const { ms, bytes } = await fogQuery(app, view(center, zoom), zoom);
          times.push(ms);
          largest = Math.max(largest, bytes);
        }
      }
    }
    times.sort((a, b) => a - b);
    const format = (ms: number) => `${String(Math.round(ms))} ms`;
    lines.push(
      `| ${band} | ${String(times.length)} | ${format(percentile(times, 0.5))} | ${format(percentile(times, 0.95))} | ${format(times.at(-1) ?? Number.NaN)} | ${String(Math.round(largest / 1024))} KiB |`,
    );
  }
  return lines;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const count = (value: number) => value.toLocaleString("en");

// The database is stopped below, even if the benchmark fails; the reaper testcontainers would start instead stops it
// on its own when it loses touch for a while, which over an hour of importing it may.
process.env.TESTCONTAINERS_RYUK_DISABLED = "true";
console.error(`Starting PostGIS (${POSTGIS_IMAGE})…`);
const container = await new PostgreSqlContainer(POSTGIS_IMAGE).start();
try {
  const databaseUrl = container.getConnectionUri();
  const app = await buildApp({ databaseUrl });
  try {
    console.error(`Importing ${String(days)} days of synthetic History…`);
    const [summary, importMs] = await importHistory(app, days);
    console.log(
      `Synthetic History: ${String(days)} days (seed ${String(seed)}), ${count(summary.read)} Points read, ` +
        `${count(summary.new)} new, ${count(summary.imprecise)} imprecise.`,
    );
    console.log("\n| Step | Time |\n|---|---|");
    console.log(`| First Import (the whole History) | ${seconds(importMs)} |`);

    console.error("Importing a newer export, overlapping the History…");
    const [refresh, refreshMs] = await importHistory(app, days + 30);
    console.log(
      `| Import of a newer export (the whole History again plus 30 days: ${count(refresh.new)} new) | ${seconds(refreshMs)} |`,
    );

    console.error("Querying the Fog…");
    // Once to warm up the database's cache, as a map in use would have it.
    await benchmarkFogQuery(app);
    const fogLines = await benchmarkFogQuery(app);
    console.error("Recomputing for other Settings…");
    const [restarted, settingsMs] = await timed(() =>
      buildApp({ databaseUrl, settings: { ...DEFAULT_SETTINGS, sightRadiusMeters: 120 } }),
    );
    await restarted.close();
    console.log(`| Start with another Sight Radius (recomputes the zones) | ${seconds(settingsMs)} |`);
    console.log(["", ...fogLines].join("\n"));
  } finally {
    await app.close();
  }
} finally {
  await container.stop();
}
