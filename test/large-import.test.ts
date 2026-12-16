import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../src/server/app.ts";
import { isExplored } from "./support/api.ts";
import { freshDatabase } from "./support/fresh-database.ts";
import { metersAway } from "./support/spot.ts";
import { positionSignal } from "./support/timeline-builder.ts";

let app: App;

beforeEach(async () => {
  app = await buildApp({ databaseUrl: await freshDatabase() });
});

afterEach(async () => {
  await app.close();
});

const MB = 1024 * 1024;

/** One position every this many bytes of Wi-Fi scans. */
const SCANS_BETWEEN_POSITIONS = MB;

/**
 * A synthetic `Timeline.json` of about `bytes`, generated as it is sent, so the test never holds it whole either.
 * Like the real exports, it is mostly Wi-Fi scans, with a position signal every megabyte: a walk east, 50 m and a
 * minute at a time.
 */
function largeTimeline(bytes: number): { contents: Readable; positions: number } {
  const scan = JSON.stringify({
    wifiScan: {
      deliveryTime: "2024-05-01T10:00:00.000-03:00",
      devicesRecords: Array.from({ length: 30 }, (_, index) => ({ mac: 200_000_000_000 + index, rawRssi: -70 })),
    },
  });
  const scans = Buffer.from(`${scan},`.repeat(Math.ceil(SCANS_BETWEEN_POSITIONS / (scan.length + 1))));
  const positions = Math.ceil(bytes / scans.length);
  const start = Date.parse("2024-05-01T10:00:00.000-03:00");

  async function* generate() {
    yield await Promise.resolve(Buffer.from('{"semanticSegments": [], "rawSignals": ['));
    for (let index = 0; index < positions; index++) {
      yield scans;
      const [lat, lon] = metersAway(0, 50 * index);
      const time = new Date(start + index * 60_000).toISOString();
      const comma = index < positions - 1 ? "," : "";
      yield Buffer.from(JSON.stringify(positionSignal({ lat, lon, time, accuracyMeters: 10 })) + comma);
    }
    yield Buffer.from('], "userLocationProfile": {}}');
  }
  return { contents: Readable.from(generate()), positions };
}

/** The most memory the process used while `work` ran, beyond what it used before. */
async function peakMemoryGrowth(work: () => Promise<unknown>): Promise<number> {
  const used = () => {
    const { heapUsed, arrayBuffers } = process.memoryUsage();
    return heapUsed + arrayBuffers;
  };
  const before = used();
  let peak = before;
  const sampler = setInterval(() => {
    peak = Math.max(peak, used());
  }, 10);
  try {
    await work();
  } finally {
    clearInterval(sampler);
  }
  return Math.max(peak, used()) - before;
}

describe("Import of a large Timeline.json", () => {
  it(
    "reads hundreds of MB without holding the file in memory",
    async () => {
      const size = 300 * MB;
      const { contents, positions } = largeTimeline(size);
      let response: Awaited<ReturnType<App["inject"]>> | undefined;

      const growth = await peakMemoryGrowth(async () => {
        response = await app.inject({
          method: "POST",
          url: "/api/imports?source=android-timeline",
          headers: { "content-type": "application/octet-stream" },
          payload: contents,
        });
      });

      expect(growth).toBeLessThan(size / 4);
      expect(response?.statusCode).toBe(201);
      expect(response?.json()).toMatchObject({ read: positions, new: positions, duplicates: 0, invalid: 0 });
      expect(await isExplored(app, ...metersAway(0, 50 * (positions - 1)))).toBe(true);
    },
    180_000,
  );
});
