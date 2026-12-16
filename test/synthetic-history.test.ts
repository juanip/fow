import { describe, expect, it } from "vitest";
import { syntheticTimeline, type SyntheticHistoryOptions } from "../bench/synthetic-history.ts";
import { androidTimeline } from "../src/server/sources/android-timeline.ts";
import { InvalidEntry, type SourcePoint } from "../src/server/sources/source-reader.ts";

async function read(options: SyntheticHistoryOptions): Promise<{ points: SourcePoint[]; invalid: number }> {
  const points: SourcePoint[] = [];
  let invalid = 0;
  for await (const entry of androidTimeline.read(syntheticTimeline(options))) {
    if (entry instanceof InvalidEntry) invalid += 1;
    else points.push(entry);
  }
  return { points, invalid };
}

const options = { start: new Date("2021-01-01T00:00:00Z"), days: 30, seed: 7 };

// Generating and reading a month of History several times takes a while.
describe("Synthetic History", { timeout: 30_000 }, () => {
  it("is a Timeline.json of the days asked for, recorded in order, with no Invalid Entries", async () => {
    const { points, invalid } = await read(options);

    expect(invalid).toBe(0);
    const times = points.map((point) => point.recordedAt.getTime());
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    expect(points[0]?.recordedAt.toISOString()).toBe("2021-01-01T00:00:00.000Z");
    expect(points.at(-1)?.recordedAt.getTime()).toBeLessThanOrEqual(Date.parse("2021-01-31T03:00:00Z"));
    // Hundreds of Points a day: millions over several years.
    expect(points.length / options.days).toBeGreaterThan(500);
  });

  it("has some Imprecise Points", async () => {
    const { points } = await read(options);

    const imprecise = points.filter((point) => (point.accuracyMeters ?? 0) > 200).length;
    expect(imprecise / points.length).toBeGreaterThan(0.005);
    expect(imprecise / points.length).toBeLessThan(0.05);
  });

  it("is the same for the same seed, and a longer one begins with it", async () => {
    const { points } = await read(options);
    const again = await read(options);
    const longer = await read({ ...options, days: options.days + 10 });

    expect(again.points).toEqual(points);
    expect(longer.points.slice(0, points.length)).toEqual(points);
  });
});
