import { describe, expect, test } from "vitest";
import { startPendingChanges } from "../src/web/pending-changes.ts";

/** Synthetic values the panel shows: two kept together, as the Settings are, and one kept on its own. */
interface Values {
  radius: number;
  speed: number;
  name: string;
  /** A switch, kept on its own: its value off is still a value. */
  live: boolean;
}

/** Lets every promise pending settle: the stores' answers, and what the Pending Changes do with them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A store whose answer to each request the test gives, which keeps what it was asked to store. */
class FakeStore<K extends keyof Values> {
  readonly requests: {
    changes: Partial<Pick<Values, K>>;
    inForce: Partial<Values>;
    succeed: (inForce?: Partial<Values>) => Promise<void>;
    fail: (reason: Error) => Promise<void>;
  }[] = [];

  readonly keys: readonly K[];

  constructor(keys: readonly K[]) {
    this.keys = keys;
  }

  store = (changes: Partial<Pick<Values, K>>, inForce: Partial<Values>) =>
    new Promise<Partial<Values> | undefined>((resolve, reject) => {
      this.requests.push({
        changes,
        inForce,
        succeed: async (inForce) => {
          resolve(inForce);
          await settle();
        },
        fail: async (reason) => {
          reject(reason);
          await settle();
        },
      });
    });

  /** The latest request. */
  get request() {
    const request = this.requests.at(-1);
    if (!request) throw new Error("Nothing was asked to be stored");
    return request;
  }
}

const IN_FORCE: Values = { radius: 100, speed: 50, name: "Ada", live: true };

/** Pending Changes over fresh fake stores, the values in force known and the panel open. */
function setUp() {
  const settings = new FakeStore(["radius", "speed"] as const);
  const names = new FakeStore(["name"] as const);
  const lives = new FakeStore(["live"] as const);
  let told = 0;
  const pending = startPendingChanges<Values>({
    stores: [settings, names, lives],
    same: { name: (a, b) => a.trim() === b.trim() },
    onChange: () => {
      told += 1;
    },
  });
  pending.know(IN_FORCE);
  pending.opened();
  return {
    pending,
    settings,
    names,
    lives,
    get told() {
      return told;
    },
  };
}

describe("a Pending Change", () => {
  test("is shown, but stores nothing", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    await settle();

    expect(pending.state.changes).toEqual({ radius: 250 });
    expect(pending.state.inForce.radius).toBe(100);
    expect(settings.requests).toEqual([]);
  });

  test("ends when the value is put back as it was", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.change("radius", 100);

    expect(pending.state.changes).toEqual({});
  });

  test("undone, leaves the others pending", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.change("speed", 80);
    pending.undo("radius");

    expect(pending.state.changes).toEqual({ speed: 80 });
  });

  test("is no longer one once every one is discarded", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.change("speed", 80);
    pending.discard();

    expect(pending.state.changes).toEqual({});
  });

  test("is dropped when the panel is closed, and the panel shows the values in force again", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.closed();
    pending.opened();

    expect(pending.state.changes).toEqual({});
    expect(pending.state.inForce).toEqual(IN_FORCE);
  });

  test("stays when its value in force is learned anew, otherwise", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.know({ radius: 150 });

    expect(pending.state.changes).toEqual({ radius: 250 });
    expect(pending.state.inForce.radius).toBe(150);
  });

  test("ends when its value in force is learned anew, equal to it", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    pending.know({ radius: 250 });

    expect(pending.state.changes).toEqual({});
  });

  test("isn't one for a name differing only in the spaces around it", () => {
    const { pending } = setUp();
    pending.change("name", "  Ada ");

    expect(pending.state.changes).toEqual({});
  });

  test("is one for a name given where none was", () => {
    const { pending } = setUp();
    pending.know({ name: "" });
    pending.change("name", "Grace");

    expect(pending.state.changes).toEqual({ name: "Grace" });
  });

  test("of a switch turned off stays when it is learned on anew, and ends when it is learned off", () => {
    const { pending } = setUp();
    pending.change("live", false);
    pending.know({ live: true });

    expect(pending.state.changes).toEqual({ live: false });

    pending.know({ live: false });

    expect(pending.state.changes).toEqual({});
  });

  test("can't be made of a value not known yet", () => {
    const settings = new FakeStore(["radius", "speed"] as const);
    const pending = startPendingChanges<Values>({ stores: [settings] });
    pending.opened();
    pending.change("radius", 250);

    expect(pending.state.changes).toEqual({});
  });
});

describe("applying the Pending Changes", () => {
  test("stores the changed Settings in one request, and nothing else", () => {
    const { pending, settings, names } = setUp();
    pending.change("radius", 250);
    pending.change("speed", 80);
    void pending.apply();

    expect(settings.requests.map(({ changes }) => changes)).toEqual([{ radius: 250, speed: 80 }]);
    expect(names.requests).toEqual([]);
  });

  test("puts them in force once stored, with what the store answers in force", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    const applied = pending.apply();
    await settings.request.succeed({ radius: 260, speed: 50 });
    await applied;

    expect(pending.state.changes).toEqual({});
    expect(pending.state.inForce).toEqual({ radius: 260, speed: 50, name: "Ada", live: true });
    expect(pending.state.applying).toBe(false);
  });

  test("tells whoever shows them each change of state, also when a store answers", async () => {
    const shown = setUp();
    shown.pending.change("radius", 250);
    const toldOnChange = shown.told;
    void shown.pending.apply();
    const toldOnApplying = shown.told;
    await shown.settings.request.succeed();

    expect(toldOnChange).toBeGreaterThan(0);
    expect(toldOnApplying).toBeGreaterThan(toldOnChange);
    expect(shown.told).toBeGreaterThan(toldOnApplying);
  });

  test("refuses changes meanwhile, also once the panel is closed and opened again", () => {
    const { pending } = setUp();
    pending.change("radius", 250);
    void pending.apply();
    pending.change("speed", 80);
    pending.undo("radius");
    pending.discard();
    pending.closed();
    pending.opened();
    pending.change("speed", 90);

    expect(pending.state.applying).toBe(true);
    expect(pending.state.changes).toEqual({ radius: 250 });
  });

  test("goes on with the panel closed", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    const applied = pending.apply();
    pending.closed();
    await settings.request.succeed();
    await applied;

    expect(pending.state.inForce.radius).toBe(250);
  });

  test("leaves in force what was stored, and pending what failed, with the reason", async () => {
    const { pending, settings, names } = setUp();
    pending.change("radius", 250);
    pending.change("name", "Grace");
    const applied = pending.apply();
    const refused = new Error("Refused");
    await settings.request.fail(refused);
    await names.request.succeed();
    await applied;

    expect(pending.state.inForce).toEqual({ radius: 100, speed: 50, name: "Grace", live: true });
    expect(pending.state.changes).toEqual({ radius: 250 });
    expect(pending.state.failures).toEqual([refused]);
    expect(pending.state.applying).toBe(false);
  });

  test("again, stores only what failed", async () => {
    const { pending, settings, names } = setUp();
    pending.change("radius", 250);
    pending.change("name", "Grace");
    const first = pending.apply();
    await settings.request.fail(new Error("Refused"));
    await names.request.succeed();
    await first;
    void pending.apply();

    expect(settings.requests.map(({ changes }) => changes)).toEqual([{ radius: 250 }, { radius: 250 }]);
    expect(names.requests).toHaveLength(1);
    expect(pending.state.failures).toEqual([]);
  });

  test("failing with the panel closed, drops the changes and tells the reason when it is next opened", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    const applied = pending.apply();
    pending.closed();
    const refused = new Error("Refused");
    await settings.request.fail(refused);
    await applied;
    pending.opened();

    expect(pending.state.changes).toEqual({});
    expect(pending.state.inForce.radius).toBe(100);
    expect(pending.state.failures).toEqual([refused]);
  });

  test("a failure told is forgotten once what failed is discarded", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    const applied = pending.apply();
    await settings.request.fail(new Error("Refused"));
    await applied;
    pending.discard();

    expect(pending.state.failures).toEqual([]);
  });

  test("a failure told is forgotten once the panel is closed", async () => {
    const { pending, settings } = setUp();
    pending.change("radius", 250);
    const applied = pending.apply();
    await settings.request.fail(new Error("Refused"));
    await applied;
    pending.closed();
    pending.opened();

    expect(pending.state.failures).toEqual([]);
    expect(pending.state.changes).toEqual({});
  });

  test("tells why each store that failed did, apart", async () => {
    const { pending, settings, names, lives } = setUp();
    pending.change("radius", 250);
    pending.change("name", "Grace");
    pending.change("live", false);
    const applied = pending.apply();
    const settingsRefused = new Error("Settings refused");
    const liveRefused = new Error("Live refused");
    await settings.request.fail(settingsRefused);
    await names.request.succeed();
    await lives.request.fail(liveRefused);
    await applied;

    expect(pending.state.failures).toEqual([settingsRefused, liveRefused]);
    expect(pending.state.changes).toEqual({ radius: 250, live: false });
    expect(pending.state.inForce.name).toBe("Grace");
  });

  test("puts in force what was stored, though its value in force was learned anew meanwhile", async () => {
    const { pending, lives } = setUp();
    pending.change("live", false);
    const applied = pending.apply();
    pending.know({ live: true });
    await lives.request.succeed({ live: false });
    await applied;

    expect(pending.state.inForce.live).toBe(false);
    expect(pending.state.changes).toEqual({});
  });

  test("gives each store the values in force of its own values only", () => {
    const { pending, settings, names } = setUp();
    pending.change("speed", 80);
    pending.change("name", "Grace");
    void pending.apply();

    expect(settings.request.inForce).toEqual({ radius: 100, speed: 50 });
    expect(names.request.inForce).toEqual({ name: "Ada" });
  });
});
