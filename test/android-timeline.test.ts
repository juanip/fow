import { describe, expect, it } from "vitest";
import { androidTimeline } from "../src/server/sources/android-timeline.ts";
import { InvalidEntry, type SourcePoint, UnrecognizedFormatError } from "../src/server/sources/source-reader.ts";
import { latLng, pathSegment, positionSignal, timeline, timelineJson, visitSegment } from "./support/timeline-builder.ts";

/** What the Source Reader makes of a file: its Points, and the reasons it gave for each entry it skipped. */
interface Reading {
  points: SourcePoint[];
  invalid: string[];
}

async function read(contents: string, chunkSize = 7): Promise<Reading> {
  async function* chunks() {
    // Small chunks: a Source Reader can't assume where the contents are split, not even inside a character.
    const bytes = new TextEncoder().encode(contents);
    for (let start = 0; start < bytes.length; start += chunkSize) {
      yield await Promise.resolve(bytes.subarray(start, start + chunkSize));
    }
  }
  const reading: Reading = { points: [], invalid: [] };
  for await (const item of androidTimeline.read(chunks())) {
    if (item instanceof InvalidEntry) reading.invalid.push(item.reason);
    else reading.points.push(item);
  }
  return reading;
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
    expect(await read(file)).toEqual({
      invalid: [],
      points: [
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
      ],
    });
  });

  it("turns a visit into a Point at the place when it started and another when it ended", async () => {
    const segment = visitSegment({
      lat: 48.8584,
      lon: 2.2945,
      startTime: "2024-07-14T09:00:00.000+02:00",
      endTime: "2024-07-14T11:30:00.000+02:00",
    });

    expect(await read(timeline({ semanticSegments: [segment] }))).toEqual({
      invalid: [],
      points: [
        {
          lat: 48.8584,
          lon: 2.2945,
          recordedAt: new Date("2024-07-14T07:00:00Z"),
          accuracyMeters: null,
          metadata: { dataType: "visit", recordedAs: "startTime", segment },
        },
        {
          lat: 48.8584,
          lon: 2.2945,
          recordedAt: new Date("2024-07-14T09:30:00Z"),
          accuracyMeters: null,
          metadata: { dataType: "visit", recordedAs: "endTime", segment },
        },
      ],
    });
  });

  it("turns a visit that starts and ends at once into a single Point", async () => {
    const at = "2024-07-14T09:00:00.000+02:00";
    const segment = visitSegment({ lat: 48.8584, lon: 2.2945, startTime: at, endTime: at });

    const { points } = await read(timeline({ semanticSegments: [segment] }));

    expect(points.map((point) => point.recordedAt)).toEqual([new Date("2024-07-14T07:00:00Z")]);
  });

  it("turns the raw position signals into Points with their accuracy", async () => {
    const signal = positionSignal({ lat: 35.6595, lon: 139.7005, time: "2024-09-01T20:00:00.000+09:00", accuracyMeters: 13 });

    expect(await read(timeline({ semanticSegments: [], rawSignals: [signal] }))).toEqual({
      invalid: [],
      points: [
        {
          lat: 35.6595,
          lon: 139.7005,
          recordedAt: new Date("2024-09-01T11:00:00Z"),
          accuracyMeters: 13,
          metadata: { dataType: "position", signal },
        },
      ],
    });
  });

  it("takes a raw position signal that reports no accuracy as precise", async () => {
    const signal = positionSignal({ lat: 35.6595, lon: 139.7005, time: "2024-09-01T20:00:00.000+09:00" });

    const { points } = await read(timeline({ rawSignals: [signal] }));

    expect(points).toMatchObject([{ accuracyMeters: null }]);
  });

  it("reads paths, visits and raw signals together, skipping the kinds of entries it doesn't read yet", async () => {
    const file = timeline({
      semanticSegments: [
        visitSegment({ lat: 1, lon: 2, startTime: "2024-01-01T10:00:00Z", endTime: "2024-01-01T11:00:00Z" }),
        { startTime: "2024-01-01T11:00:00Z", endTime: "2024-01-01T11:30:00Z", activity: { distanceMeters: 900 } },
        { startTime: "2024-01-01T00:00:00Z", endTime: "2024-01-02T00:00:00Z", timelineMemory: { destinations: [] } },
        pathSegment([{ lat: 1.001, lon: 2.001, time: "2024-01-01T11:10:00Z" }]),
      ],
      rawSignals: [
        { activityRecord: { probableActivities: [] } },
        { wifiScan: { devicesRecords: [{ mac: 1, rawRssi: -70 }] } },
        positionSignal({ lat: 1.002, lon: 2.002, time: "2024-01-01T11:20:00Z", accuracyMeters: 30 }),
      ],
    });

    const { points, invalid } = await read(file);

    expect(invalid).toEqual([]);
    expect(points.map((point) => point.metadata.dataType)).toEqual(["visit", "visit", "timelinePath", "position"]);
  });

  it("keeps the metadata as written, whatever characters it holds", async () => {
    const segment = visitSegment({ lat: 1, lon: 2, startTime: "2024-01-01T10:00:00Z", endTime: "2024-01-01T10:00:00Z" });
    segment.note = 'Café "Ñandú" \\ 東京 🗺️ ]}[{,:';

    const { points } = await read(timeline({ semanticSegments: [segment] }), 1);

    expect(points.map((point) => point.metadata)).toEqual([{ dataType: "visit", recordedAs: "startTime", segment }]);
  });

  it("skips and counts the entries it doesn't understand, reading the rest", async () => {
    const good = { lat: 10, lon: 20, time: "2024-03-01T12:00:00Z" };
    const file = timeline({
      semanticSegments: [
        "not a segment",
        { startTime: "2024-03-01T09:00:00Z", endTime: "2024-03-01T10:00:00Z" },
        { startTime: "2024-03-01T09:00:00Z", timelinePath: "not a path" },
        {
          startTime: "2024-03-01T09:00:00Z",
          timelinePath: [
            { point: "north of here", time: "2024-03-01T09:00:00Z" },
            { point: "10°, 20°", time: "yesterday" },
            { point: "91°, 20°", time: "2024-03-01T09:00:00Z" },
            { point: "10°, 181°", time: "2024-03-01T09:00:00Z" },
            { point: "10°, 20°" },
            { point: latLng(good.lat, good.lon), time: good.time },
          ],
        },
        { startTime: "2024-03-01T09:00:00Z", endTime: "2024-03-01T10:00:00Z", visit: { topCandidate: {} } },
        { startTime: "never", endTime: "2024-03-01T10:00:00Z", visit: visitSegment({ ...good, startTime: "", endTime: "" }).visit },
      ],
      rawSignals: [
        42,
        { somethingNew: {} },
        { position: { LatLng: "10°, 20°" } },
        { position: { LatLng: "10°, 20°", timestamp: good.time, accuracyMeters: "13" } },
        { position: { LatLng: "10°, 20°", timestamp: good.time, accuracyMeters: -1 } },
      ],
    });

    const { points, invalid } = await read(file);

    expect(points.map(({ lat, lon, recordedAt }) => ({ lat, lon, recordedAt }))).toEqual([
      { lat: 10, lon: 20, recordedAt: new Date(good.time) },
    ]);
    expect(invalid).toHaveLength(15);
  });

  it("skips and counts an entry that isn't valid JSON, reading the rest", async () => {
    const good = positionSignal({ lat: 10, lon: 20, time: "2024-03-01T12:00:00Z" });
    const file = `{"semanticSegments": [{"startTime": oops}], "rawSignals": [{"position": nope}, ${JSON.stringify(good)}]}`;

    const { points, invalid } = await read(file);

    expect(points).toHaveLength(1);
    expect(invalid).toHaveLength(2);
  });

  it.each([
    ["isn't JSON", "a photo of my cat"],
    ["is empty", ""],
    ["is JSON cut short", timelineJson([{ lat: 10, lon: 20, time: "2024-03-01T12:00:00Z" }]).slice(0, -20)],
    ["has something after its JSON", `${timeline({})} and more`],
    ["is a JSON array", "[]"],
    ["is some other JSON", JSON.stringify({ locations: [{ latitudeE7: 1, longitudeE7: 2 }] })],
    ["has semanticSegments that aren't a list", JSON.stringify({ semanticSegments: {} })],
  ])("rejects a file that %s", async (_case, contents) => {
    await expect(read(contents)).rejects.toThrow(UnrecognizedFormatError);
    await expect(read(contents)).rejects.toThrow(/not a Timeline\.json/);
  });
});

