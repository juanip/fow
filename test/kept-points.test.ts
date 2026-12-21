import { describe, expect, test } from "vitest";
import { keptPointsIn } from "../src/web/kept-points.ts";
import type { RecordedPoint } from "../src/web/recorder.ts";
import { spot } from "./support/spot.ts";

const point: RecordedPoint = {
  lat: spot.lat,
  lon: spot.lon,
  accuracyMeters: 8,
  recordedAt: "2024-05-01T10:00:00.000Z",
  liveSession: "5f0c2a7e-3b1d-4c8e-9a6f-2d4b8e1c7a90",
};
const later: RecordedPoint = { ...point, lat: spot.lat + 0.001, recordedAt: "2024-05-01T10:00:10.000Z" };

/** Browser storage, in memory, which may be full. */
class FakeStorage implements Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  readonly items = new Map<string, string>();
  full = false;

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.full) throw new DOMException("Storage is full", "QuotaExceededError");
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/** The Points kept in this storage, as another opening of the app reads them. */
const readAnew = (storage: FakeStorage) => keptPointsIn(storage).read();

describe("the Live Exploration Points kept on a device", () => {
  test("are none when nothing is kept", () => {
    expect(keptPointsIn(new FakeStorage()).read()).toEqual([]);
  });

  test("are read back as they were kept, in order, by any opening of the app", () => {
    const storage = new FakeStorage();
    keptPointsIn(storage).keep([point, later]);

    expect(readAnew(storage)).toEqual([point, later]);
  });

  test("leave nothing in storage once none is pending", () => {
    const storage = new FakeStorage();
    const kept = keptPointsIn(storage);
    kept.keep([point]);
    kept.keep([]);

    expect(storage.items.size).toBe(0);
  });

  test("are none when what is kept isn't readable", () => {
    for (const text of ["not JSON", '{"points": []}']) {
      const storage = new FakeStorage();
      storage.items.set("fow.pendingLivePoints", text);

      expect(readAnew(storage)).toEqual([]);
    }
  });

  test("skip anything kept that the server wouldn't take as a Point", () => {
    const storage = new FakeStorage();
    const wrong = [
      { ...point, lat: "north" },
      { ...point, lat: 91 },
      { ...point, lon: -181 },
      { ...point, accuracyMeters: -1 },
      { ...point, recordedAt: "yesterday" },
      { ...point, liveSession: undefined },
      { ...point, liveSession: "not a session" },
      null,
      3,
    ];
    storage.items.set("fow.pendingLivePoints", JSON.stringify([point, ...wrong, later]));

    expect(readAnew(storage)).toEqual([point, later]);
  });

  test("are kept in memory while storage is full, and in storage again once it takes them", () => {
    const storage = new FakeStorage();
    const kept = keptPointsIn(storage);
    storage.full = true;
    kept.keep([point]);
    expect(kept.read()).toEqual([point]);

    storage.full = false;
    kept.keep([point, later]);
    expect(readAnew(storage)).toEqual([point, later]);
  });

  test("are kept in memory where the browser offers no storage", () => {
    const kept = keptPointsIn(undefined);
    kept.keep([point]);

    expect(kept.read()).toEqual([point]);
  });
});
