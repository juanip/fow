import { expandPeriod, type CompactPeriod, type Period } from "../shared/period.ts";
import type { RequestFailure } from "./map-editing.ts";

/** A range of local days, both included, as `YYYY-MM-DD`; a day the user hasn't given yet is empty. */
export interface DayRange {
  from: string;
  to: string;
}

/** Asking for a Period failed, as `failure` tells. */
export class PeriodRequestFailed extends Error {
  readonly failure: RequestFailure;
  constructor(failure: RequestFailure) {
    super(failure.reason === "failed" ? `Asking for the Period failed: ${String(failure.status)}` : "The server can't be reached");
    this.failure = failure;
  }
}

/** The Period of these days, as the API tells it. */
export async function fetchPeriod(days: DayRange, signal: AbortSignal): Promise<Period> {
  const query = new URLSearchParams({ from: days.from, to: days.to });
  let response: Response;
  try {
    response = await fetch(`/api/period?${query.toString()}`, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PeriodRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new PeriodRequestFailed({ reason: "failed", status: response.status });
  return expandPeriod((await response.json()) as CompactPeriod);
}

/**
 * Why the days chosen are not shown: a day is missing; the first is after the last; they have no Points; or asking for
 * their Period failed.
 */
export type PeriodProblem =
  | { reason: "incomplete" }
  | { reason: "backwards" }
  | { reason: "empty" }
  | { reason: "failed"; failure: RequestFailure };

/** A Period shown on the map, and the days it was asked for. */
export interface ShownPeriod {
  days: DayRange;
  period: Period;
}

/**
 * Where rediscovering stands: off, with the full map; choosing the days of a Period in the dialog; or showing a Period
 * on the map, as if the rest of the History didn't exist.
 */
export type RediscoveringStep = "off" | "choosing" | "shown";

/** What rediscovering shows. */
export interface RediscoveringState {
  readonly step: RediscoveringStep;
  /** The days in the dialog, kept from one opening to the next. */
  readonly days: DayRange;
  /** Whether the Period of the days chosen is being prepared: asked for, and not yet told. */
  readonly asking: boolean;
  /** Why the days chosen were not shown, until they change or are asked for again. */
  readonly problem: PeriodProblem | null;
  /** The Period on the map, while one is: never one without Points. */
  readonly shown: ShownPeriod | null;
}

/** Rediscovering a Period: its steps, as the page tells what the user does. */
export interface Rediscovering {
  readonly state: RediscoveringState;
  /** The user asked to rediscover: the dialog opens, with the days last chosen, or the last 7 up to today. */
  open(): void;
  /** The user changed the days in the dialog. */
  choose(days: DayRange): void;
  /** The user asked to see the days chosen: their Period is asked for, and shown once told, if it has Points. */
  accept(): void;
  /** The dialog closed without seeing new days: what was on the map stays. */
  close(): void;
  /** The user left: the full map comes back, and everything but the days chosen is dropped. */
  leave(): void;
}

/** The day `days` before `day`, both as `YYYY-MM-DD`. */
function daysBefore(day: string, days: number): string {
  const time = Date.parse(`${day}T00:00:00Z`);
  return new Date(time - days * 86_400_000).toISOString().slice(0, 10);
}

/** How many days the dialog starts with, today included. */
const STARTING_DAYS = 7;

/**
 * Keeps the steps of rediscovering a Period, asking the server for one with `askPeriod`, and telling `onChange` each
 * change of what it shows. `today` tells the local day it is now, as `YYYY-MM-DD`. It knows nothing of the page nor of
 * the map, and keeps everything in memory only: reloading the page starts it off.
 *
 * An answer for days changed since, or once the dialog closed or the user left, is dropped, and its request cancelled.
 */
export function startRediscovering(options: {
  askPeriod: (days: DayRange, signal: AbortSignal) => Promise<Period>;
  today: () => string;
  onChange?: () => void;
}): Rediscovering {
  const { askPeriod, today, onChange = () => undefined } = options;
  let state: RediscoveringState = {
    step: "off",
    days: { from: "", to: "" },
    asking: false,
    problem: null,
    shown: null,
  };
  let opened = false;
  /** The request for the Period last asked for, if it hasn't been answered. */
  let request: AbortController | null = null;

  const update = (changes: Partial<RediscoveringState>) => {
    state = { ...state, ...changes };
    onChange();
  };

  const cancel = () => {
    request?.abort();
    request = null;
  };

  const ask = (days: DayRange) => {
    cancel();
    const controller = new AbortController();
    request = controller;
    update({ asking: true, problem: null });
    const stillWanted = () => {
      if (request !== controller) return false;
      request = null;
      return true;
    };
    askPeriod(days, controller.signal).then(
      (period) => {
        if (!stillWanted()) return;
        if (period.size === 0) update({ asking: false, problem: { reason: "empty" } });
        else update({ step: "shown", asking: false, shown: { days, period } });
      },
      (reason: unknown) => {
        if (!stillWanted()) return;
        const failure = reason instanceof PeriodRequestFailed ? reason.failure : { reason: "unreachable" as const };
        update({ asking: false, problem: { reason: "failed", failure } });
      },
    );
  };

  return {
    get state() {
      return state;
    },
    open() {
      if (state.step === "choosing") return;
      const days = opened ? state.days : { from: daysBefore(today(), STARTING_DAYS - 1), to: today() };
      opened = true;
      update({ step: "choosing", days, problem: null });
    },
    choose(days) {
      if (state.step !== "choosing") return;
      if (days.from === state.days.from && days.to === state.days.to) return;
      const wasAsking = request !== null;
      cancel();
      update({ days: { ...days }, problem: null, asking: wasAsking ? false : state.asking });
    },
    accept() {
      if (state.step !== "choosing" || state.asking) return;
      const { days } = state;
      if (!days.from || !days.to) update({ problem: { reason: "incomplete" } });
      else if (days.from > days.to) update({ problem: { reason: "backwards" } });
      else ask(days);
    },
    close() {
      if (state.step !== "choosing") return;
      cancel();
      update({ step: state.shown ? "shown" : "off", asking: false, problem: null });
    },
    leave() {
      if (state.step === "off") return;
      cancel();
      update({ step: "off", asking: false, problem: null, shown: null });
    },
  };
}
