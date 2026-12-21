/**
 * Live Exploration on this device: while the app is in view and Live Exploration is on, it records the Current
 * Position as a Point every 10 seconds, in Live Sessions, and sends what it recorded to the History. Pure logic over a
 * device whose clock, position, visibility and connection `main.ts` gives it: it knows nothing of the browser.
 */

import type { Fix } from "./current-position.ts";

/** How often the Current Position is recorded, in milliseconds: fixed, not a Setting. */
export const RECORD_EVERY = 10_000;

/**
 * How often, in milliseconds, a batch that couldn't reach the server is sent again while nothing else prompts it (a
 * Point recorded, the connection or the app coming back).
 */
export const RETRY_EVERY = 30_000;

/** The most Points the server takes in one batch: more pending are sent in several. */
const MAX_POINTS_IN_A_BATCH = 1_000;

/** A Point recorded on this device, as the server takes it. */
export interface RecordedPoint {
  lat: number;
  lon: number;
  accuracyMeters: number;
  /** The moment it was recorded, as ISO 8601: not when it reaches the server. */
  recordedAt: string;
  /** The identity of its Live Session. */
  liveSession: string;
}

/** What the recorder needs of the device. */
export interface RecorderDevice {
  clock: {
    /** Now, in milliseconds since the epoch. */
    now(): number;
    /** Calls `tick` every `ms` milliseconds, until the returned function is called. */
    every(ms: number, tick: () => void): () => void;
  };
  /** Where the device says the user is now; null when it can't tell (no permission, no signal). */
  locate(): Promise<Fix | null>;
  visibility: {
    /** Whether the app is in view. */
    visible(): boolean;
    /** Calls `listener` each time the app goes out of view or comes back into it. */
    onChange(listener: () => void): void;
  };
  /** A new Live Session's identity, unique to it. */
  newSession(): string;
  /**
   * Sends a batch to the History: resolves with whether the server accepted or refused it, and rejects when it couldn't
   * tell (no connection, the server failing).
   */
  send(points: readonly RecordedPoint[]): Promise<"accepted" | "refused">;
  /** The server accepted a batch: the map may redraw. */
  accepted(): void;
  /**
   * The device's durable storage, which outlives the app: the Points recorded and not yet accepted by the server, the
   * oldest first.
   */
  pending: {
    read(): readonly RecordedPoint[];
    keep(points: readonly RecordedPoint[]): void;
  };
  /** Calls `listener` each time the device's connection comes back. */
  onReconnect(listener: () => void): void;
}

/** The recorder, started. */
export interface Recorder {
  /** Live Exploration is on, or off, for every device, as the server or the user just told. */
  turn(on: boolean): void;
}

/**
 * Starts recording on this device as soon as Live Exploration is on (it is taken as off until told) and the app is in
 * view. A Live Session starts each time both hold, with a Point at once, and ends as soon as either stops holding: the
 * app going out of view, closing, or Live Exploration turned off.
 *
 * Every Point recorded stays pending, in the device's durable storage, until the server accepts it: one that couldn't
 * reach the server is sent again with the next one recorded, as soon as the connection or the app comes back, and
 * every so often meanwhile; those kept when the app closed are sent as soon as it opens again. Pending Points are sent
 * whether or not Live Exploration is still on: off stops recording, it doesn't discard what was recorded. They go in
 * batches the server takes, each Point with its own moment and Live Session; a batch the server refused is dropped.
 */
export function startRecorder(device: RecorderDevice): Recorder {
  let on = false;
  /**
   * The Live Session going on, how to stop its ticks, and whether the device is still looking for where the user is for
   * its last tick; null while not recording.
   */
  let session: { id: string; stop: () => void; locating: boolean } | null = null;
  /** Recorded, and not yet accepted by the server, the oldest first: as kept in durable storage. */
  const pending: RecordedPoint[] = [...device.pending.read()];
  let sending = false;
  /** How to stop sending again what couldn't reach the server: null while not waiting to. */
  let stopRetrying: (() => void) | null = null;

  /** Keeps what is pending in durable storage, as it is now. */
  const keep = (): void => {
    device.pending.keep(pending);
  };

  /** The Live Session going on now, if any: read anew after waiting for the device. */
  const sessionNow = (): string | null => session?.id ?? null;

  const record = async (): Promise<void> => {
    if (!session || session.locating) return;
    const looking = session;
    looking.locating = true;
    const id = looking.id;
    let fix: Fix | null;
    try {
      fix = await device.locate();
    } finally {
      looking.locating = false;
    }
    // What the device found once the session ended wasn't seen within it.
    if (!fix || sessionNow() !== id) return;
    pending.push({
      lat: fix.position.lat,
      lon: fix.position.lon,
      accuracyMeters: fix.accuracyMeters,
      recordedAt: new Date(device.clock.now()).toISOString(),
      liveSession: id,
    });
    keep();
    send();
  };

  const send = (): void => {
    if (sending || pending.length === 0) return;
    sending = true;
    const batch = pending.slice(0, MAX_POINTS_IN_A_BATCH);
    device
      .send(batch)
      .then(
        (answer) => {
          // Refused, it would be refused again: sending it with every later Point would never end.
          pending.splice(0, batch.length);
          keep();
          sending = false;
          if (answer === "accepted") device.accepted();
          else console.error(`The server refused ${String(batch.length)} Live Exploration Points`);
          send();
        },
        () => {
          // It stays pending, to be sent again with the next Point recorded, or before.
          sending = false;
          retryLater();
        },
      )
      .catch(console.error);
  };

  /** Sends what is pending again every so often, until nothing is. */
  const retryLater = (): void => {
    stopRetrying ??= device.clock.every(RETRY_EVERY, () => {
      if (pending.length > 0) {
        send();
      } else {
        stopRetrying?.();
        stopRetrying = null;
      }
    });
  };

  /** Starts a Live Session, or ends the one going on, as the app's visibility and Live Exploration now say. */
  const update = (): void => {
    const recording = on && device.visibility.visible();
    if (recording && !session) {
      session = {
        id: device.newSession(),
        stop: device.clock.every(RECORD_EVERY, () => void record()),
        locating: false,
      };
      void record();
    } else if (!recording && session) {
      session.stop();
      session = null;
    }
  };

  device.visibility.onChange(() => {
    update();
    if (device.visibility.visible()) send();
  });
  device.onReconnect(send);
  send();

  return {
    turn(nowOn) {
      on = nowOn;
      update();
    },
  };
}
