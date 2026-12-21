import { describe, expect, test } from "vitest";
import { pendingPointsFrom, textOfPendingPoints } from "../src/web/pending-points.ts";
import type { RecordedPoint } from "../src/web/recorder.ts";
import { spot } from "./support/spot.ts";

const point: RecordedPoint = {
  lat: spot.lat,
  lon: spot.lon,
  accuracyMeters: 8,
  recordedAt: "2024-05-01T10:00:00.000Z",
  liveSession: "5f0c2a7e-3b1d-4c8e-9a6f-2d4b8e1c7a90",
};

describe("the Live Exploration Points kept on a device", () => {
  test("are none when nothing is kept", () => {
    expect(pendingPointsFrom(null)).toEqual([]);
  });

  test("are read back as they were kept, in order", () => {
    const later = { ...point, lat: spot.lat + 0.001, recordedAt: "2024-05-01T10:00:10.000Z" };

    expect(pendingPointsFrom(textOfPendingPoints([point, later]))).toEqual([point, later]);
  });

  test("are none when what is kept isn't readable", () => {
    expect(pendingPointsFrom("not JSON")).toEqual([]);
    expect(pendingPointsFrom('{"points": []}')).toEqual([]);
  });

  test("skip anything kept that isn't a Point", () => {
    const kept = JSON.stringify([point, { ...point, lat: "north" }, { ...point, liveSession: undefined }, null, 3]);

    expect(pendingPointsFrom(kept)).toEqual([point]);
  });
});
