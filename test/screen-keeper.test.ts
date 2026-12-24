import { describe, expect, test } from "vitest";
import { screenChoiceIn, startScreenKeeper } from "../src/web/screen-keeper.ts";

/** Lets every promise pending settle: the device's answers, and what the keeper does with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A lock the fake device granted, as the browser's is: the device may take it back. */
class FakeLock {
  released = false;
  private listeners: (() => void)[] = [];

  addEventListener(_type: "release", listener: () => void): void {
    this.listeners.push(listener);
  }

  release(): Promise<void> {
    if (!this.released) {
      this.released = true;
      for (const listener of this.listeners) listener();
    }
    return Promise.resolve();
  }
}

/** A device whose visibility, touches and answers to each request the test sets, which keeps what it was asked. */
class FakeDevice {
  shown = true;
  /** Every request to keep the screen on, answered or not. */
  readonly requests: { grant: (as?: { released?: boolean }) => Promise<FakeLock>; refuse: () => Promise<void> }[] = [];
  /** Every lock granted. */
  private locks: FakeLock[] = [];
  private visibilityListeners: (() => void)[] = [];
  private touchListeners: (() => void)[] = [];

  /** What the keeper is given of the device. */
  readonly device = {
    keepScreenOn: () =>
      new Promise<FakeLock>((resolve, reject) => {
        this.requests.push({
          grant: async ({ released = false } = {}) => {
            const lock = new FakeLock();
            if (released) await lock.release();
            this.locks.push(lock);
            resolve(lock);
            await settle();
            return lock;
          },
          refuse: async () => {
            reject(new Error("Refused"));
            await settle();
          },
        });
      }),
    visibility: {
      visible: () => this.shown,
      onChange: (listener: () => void) => {
        this.visibilityListeners.push(listener);
      },
    },
    onTouch: (listener: () => void) => {
      this.touchListeners.push(listener);
    },
  };

  /** The app goes out of view, and the browser releases the lock it granted, if any. */
  async hide(lock?: FakeLock): Promise<void> {
    this.shown = false;
    await lock?.release();
    for (const listener of this.visibilityListeners) listener();
    await settle();
  }

  /** The app comes into view. */
  async show(): Promise<void> {
    this.shown = true;
    for (const listener of this.visibilityListeners) listener();
    await settle();
  }

  async touch(): Promise<void> {
    for (const listener of this.touchListeners) listener();
    await settle();
  }

  /** Whether a lock is keeping the screen on now. */
  get kept(): boolean {
    return this.locks.some((lock) => !lock.released);
  }

  /** The latest request to keep the screen on. */
  get request() {
    const request = this.requests.at(-1);
    if (!request) throw new Error("The screen was never asked for");
    return request;
  }
}

describe("keeping the screen on", () => {
  test("is asked for when the app opens in view", () => {
    const device = new FakeDevice();

    startScreenKeeper(device.device, true);

    expect(device.requests).toHaveLength(1);
  });

  test("isn't asked for while the app is out of view", () => {
    const device = new FakeDevice();
    device.shown = false;

    startScreenKeeper(device.device, true);

    expect(device.requests).toHaveLength(0);
  });

  test("is asked for again each time the app comes back into view, where the browser released it", async () => {
    const device = new FakeDevice();
    startScreenKeeper(device.device, true);
    const lock = await device.request.grant();

    // The browser releases the lock of a page that goes out of view.
    await device.hide(lock);
    expect(device.requests).toHaveLength(1);

    await device.show();
    expect(device.requests).toHaveLength(2);
  });

  test("isn't asked for again while it is held or pending, whatever the touches and visibility changes", async () => {
    const device = new FakeDevice();
    startScreenKeeper(device.device, true);

    await device.touch();
    await device.show();
    expect(device.requests).toHaveLength(1);

    await device.request.grant();
    await device.touch();
    await device.show();
    expect(device.requests).toHaveLength(1);
  });

  test.each([
    ["refused", (device: FakeDevice) => device.request.refuse()],
    ["taken back while in view", async (device: FakeDevice) => (await device.request.grant()).release()],
  ])("when %s, is asked for again on the next touch, and not before", async (_case, lose) => {
    const device = new FakeDevice();
    startScreenKeeper(device.device, true);

    await lose(device);
    await settle();
    expect(device.requests).toHaveLength(1);

    await device.touch();
    expect(device.requests).toHaveLength(2);
  });

  test.each([
    [
      "granted",
      async (device: FakeDevice) => {
        await device.request.grant();
      },
    ],
    [
      "refused",
      async (device: FakeDevice) => {
        await device.request.refuse();
        if (device.requests.length === 2) await device.request.grant();
      },
    ],
    [
      "granted already released",
      async (device: FakeDevice) => {
        await device.request.grant({ released: true });
        if (device.requests.length === 2) await device.request.grant();
      },
    ],
  ])("ends with the screen kept on when a request pending across a quick hide and show is %s", async (_case, answer) => {
    const device = new FakeDevice();
    startScreenKeeper(device.device, true);
    await device.hide();
    await device.show();

    await answer(device);

    expect(device.kept).toBe(true);
    await device.touch();
    expect(device.requests.length).toBeLessThanOrEqual(2);
  });
});

describe("keeping the screen on, switched off", () => {
  test("releases the screen at once, and never asks for it again until switched on", async () => {
    const device = new FakeDevice();
    const keeper = startScreenKeeper(device.device, true);
    await device.request.grant();

    keeper.turn(false);
    expect(device.kept).toBe(false);

    await device.touch();
    await device.hide();
    await device.show();
    expect(device.requests).toHaveLength(1);

    keeper.turn(true);
    expect(device.requests).toHaveLength(2);
  });

  test("never asks for the screen when switched off from the start", async () => {
    const device = new FakeDevice();
    startScreenKeeper(device.device, false);

    await device.touch();
    await device.show();

    expect(device.requests).toHaveLength(0);
  });

  test("releases the lock as soon as it is granted, when switched off while the request is pending", async () => {
    const device = new FakeDevice();
    const keeper = startScreenKeeper(device.device, true);

    keeper.turn(false);
    await device.request.grant();

    expect(device.kept).toBe(false);
    expect(device.requests).toHaveLength(1);
  });

  test("keeps the lock pending when switched on again before it is granted, asking no second time", async () => {
    const device = new FakeDevice();
    const keeper = startScreenKeeper(device.device, true);

    keeper.turn(false);
    keeper.turn(true);
    expect(device.requests).toHaveLength(1);
    await device.request.grant();

    expect(device.kept).toBe(true);
  });

  test("asks again when a request pending as it was switched on again is refused", async () => {
    const device = new FakeDevice();
    const keeper = startScreenKeeper(device.device, true);
    keeper.turn(false);
    keeper.turn(true);

    await device.request.refuse();

    expect(device.requests).toHaveLength(2);
  });
});

/** Browser storage, in memory, which may be full. */
class FakeStorage implements Pick<Storage, "getItem" | "setItem"> {
  readonly items = new Map<string, string>();
  full = false;

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.full) throw new DOMException("Storage is full", "QuotaExceededError");
    this.items.set(key, value);
  }
}

describe("the choice of keeping the screen on, on a device", () => {
  test("is on when none was made", () => {
    expect(screenChoiceIn(new FakeStorage()).read()).toBe(true);
  });

  test("is remembered once changed, by any opening of the app", () => {
    const storage = new FakeStorage();
    screenChoiceIn(storage).keep(false);
    expect(screenChoiceIn(storage).read()).toBe(false);

    screenChoiceIn(storage).keep(true);
    expect(screenChoiceIn(storage).read()).toBe(true);
  });

  test("lasts until the app closes where browser storage is full", () => {
    const storage = new FakeStorage();
    const choice = screenChoiceIn(storage);
    storage.full = true;
    choice.keep(false);

    expect(choice.read()).toBe(false);
  });

  test("is on at each opening, and lasts until the app closes, where the browser offers no storage", () => {
    const choice = screenChoiceIn(undefined);
    expect(choice.read()).toBe(true);

    choice.keep(false);

    expect(choice.read()).toBe(false);
    expect(screenChoiceIn(undefined).read()).toBe(true);
  });
});
