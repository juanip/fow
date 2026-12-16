import { describe, expect, it } from "vitest";
import { androidTimeline } from "../src/server/sources/android-timeline.ts";
import type { SourcePoint } from "../src/server/sources/source-reader.ts";
import { timelineJson } from "./support/timeline-builder.ts";

async function read(contents: string): Promise<SourcePoint[]> {
  async function* chunks() {
    // Split mid-file: a Source Reader can't assume it gets the contents in one chunk.
    const bytes = new TextEncoder().encode(contents);
    const middle = Math.floor(bytes.length / 2);
    yield await Promise.resolve(bytes.subarray(0, middle));
    yield bytes.subarray(middle);
  }
  const points: SourcePoint[] = [];
  for await (const point of androidTimeline.read(chunks())) points.push(point);
  return points;
}

describe("Android Timeline.json Source Reader", () => {
  it("turns the recorded paths into Points with their original metadata", async () => {
    const file = timelineJson(
      [
        { lat: -34.6037, lon: -58.3816, time: "2024-05-01T10:05:00.000-03:00" },
        { lat: -34.6083, lon: -58.3712, time: "2024-05-01T10:15:00.000-03:00" },
      ],
      [{ lat: 41.0082, lon: 28.9784, time: "2024-06-10T18:30:00.000+03:00" }],
    );

    const firstSegment = { startTime: "2024-05-01T10:05:00.000-03:00", endTime: "2024-05-01T10:15:00.000-03:00" };
    expect(await read(file)).toEqual([
      {
        lat: -34.6037,
        lon: -58.3816,
        recordedAt: new Date("2024-05-01T13:05:00Z"),
        accuracyMeters: null,
        metadata: {
          dataType: "timelinePath",
          segment: firstSegment,
          entry: { point: "-34.6037°, -58.3816°", time: "2024-05-01T10:05:00.000-03:00" },
        },
      },
      {
        lat: -34.6083,
        lon: -58.3712,
        recordedAt: new Date("2024-05-01T13:15:00Z"),
        accuracyMeters: null,
        metadata: {
          dataType: "timelinePath",
          segment: firstSegment,
          entry: { point: "-34.6083°, -58.3712°", time: "2024-05-01T10:15:00.000-03:00" },
        },
      },
      {
        lat: 41.0082,
        lon: 28.9784,
        recordedAt: new Date("2024-06-10T15:30:00Z"),
        accuracyMeters: null,
        metadata: {
          dataType: "timelinePath",
          segment: { startTime: "2024-06-10T18:30:00.000+03:00", endTime: "2024-06-10T18:30:00.000+03:00" },
          entry: { point: "41.0082°, 28.9784°", time: "2024-06-10T18:30:00.000+03:00" },
        },
      },
    ]);
  });
});
