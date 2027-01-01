import { expandPeriod, type CompactPeriod, type Period } from "../shared/period.ts";
import type { Language } from "./i18n/locale.ts";
import type { RequestFailure } from "./map-editing.ts";
import {
  lastDaysWithPoints,
  STARTING_DAYS,
  thisMonth,
  thisYear,
  widenedTo,
  type DayCount,
  type DayRange,
} from "./period-choice.ts";
import { replayOf, speedsFor, type DayStart, type Replay, type ReplayMoment } from "./replay.ts";
import type { Settings } from "./settings.ts";

export type { DayRange };

/** The days asked for with Points: the API tells them from the first to the last. */
export async function fetchDaysWithPoints(signal: AbortSignal): Promise<DayCount[]> {
  let response: Response;
  try {
    response = await fetch("/api/period-days", { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PeriodRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new PeriodRequestFailed({ reason: "failed", status: response.status });
  return ((await response.json()) as { days: DayCount[] }).days;
}

/** Asking for a Period failed, as `failure` tells. */
export class PeriodRequestFailed extends Error {
  readonly failure: RequestFailure;
  constructor(failure: RequestFailure) {
    super(failure.reason === "failed" ? `Asking for the Period failed: ${String(failure.status)}` : "The server can't be reached");
    this.failure = failure;
  }
}

/** The Period of these days, as the API tells it, its places named in `language`, and the Settings it was worked out with. */
export async function fetchPeriod(days: DayRange, language: Language, signal: AbortSignal): Promise<ToldPeriod> {
  const query = new URLSearchParams({ from: days.from, to: days.to, lang: language });
  let response: Response;
  try {
    response = await fetch(`/api/period?${query.toString()}`, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new PeriodRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new PeriodRequestFailed({ reason: "failed", status: response.status });
  const { settings, ...period } = (await response.json()) as CompactPeriod & { settings: Settings };
  return { period: expandPeriod(period), settings };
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

/**
 * A Period as the API tells it, and the Settings its Legs, Inferred Legs and Known Places were worked out with: its Fog
 * is drawn with the same, whatever Settings the page knows.
 */
export interface ToldPeriod {
  readonly period: Period;
  readonly settings: Settings;
}

/**
 * A Period shown on the map, the days it was asked for, and which showing of a Period it is: the same while it is drawn
 * again, with other Settings, and another for the days accepted from the dialog, the same days included.
 */
export interface ShownPeriod extends ToldPeriod {
  readonly days: DayRange;
  readonly showing: number;
}

/**
 * Where rediscovering stands: off, with the full map; choosing the days of a Period in the dialog; or showing a Period
 * on the map, as if the rest of the History didn't exist.
 */
export type RediscoveringStep = "off" | "choosing" | "shown";

/** The Replay of the Period shown: where it is, whether it plays, at what speed, and what it shows there. */
export interface ReplayState extends ReplayMoment {
  /** How long it lasts, and the moment of it shown, in replay time (milliseconds). */
  readonly length: number;
  readonly at: number;
  readonly playing: boolean;
  /** The speeds it can play at, in replay time per second, slowest first, and the step of them it plays at (an index). */
  readonly speeds: readonly number[];
  readonly speedStep: number;
  /** Where each local day starts in it, in replay time: the same list all through the Period's Replay. */
  readonly dayStarts: readonly DayStart[];
  /** When the marker jumps in it, in replay time: the same list all through the Period's Replay. */
  readonly jumps: readonly number[];
  /** Whether the user holds the moment shown, as while dragging: it stands still, however it is to play. */
  readonly held: boolean;
}

/**
 * The time the Replay plays in: what time it is, in milliseconds, and a way to be called at the next frame drawn,
 * which gives a way to cancel it.
 */
export interface ReplayTime {
  now(): number;
  nextFrame(callback: () => void): () => void;
}

/** The page's time: its clock, and its frames. */
export const PAGE_TIME: ReplayTime = {
  now: () => performance.now(),
  nextFrame(callback) {
    const frame = requestAnimationFrame(callback);
    return () => {
      cancelAnimationFrame(frame);
    };
  },
};

/** The longest a frame may take, in milliseconds, before the Replay counts it as shorter: it never leaps ahead. */
const LONGEST_FRAME_MS = 250;

/**
 * The local days that have Points, as far as the dialog knows them: not asked for yet, being asked for, told (the days
 * are then up to date as of the dialog's opening), or not to be had. The days are those last told, if any.
 */
export interface AvailableDays {
  readonly status: "unknown" | "asking" | "told" | "failed";
  readonly days: readonly DayCount[];
}

/** The shortcuts to a range of days: the last days with Points, this month and this year. */
export type DayShortcut = "lastDays" | "month" | "year";

/** What rediscovering shows. */
export interface RediscoveringState {
  readonly step: RediscoveringStep;
  /** The days in the dialog, kept from one opening to the next. */
  readonly days: DayRange;
  /** The days that have Points, which tell what the days chosen hold and where to look when they hold none. */
  readonly available: AvailableDays;
  /** Whether the Period of the days chosen is being prepared: asked for, and not yet told. */
  readonly asking: boolean;
  /** Why the days chosen were not shown, until they change or are asked for again. */
  readonly problem: PeriodProblem | null;
  /** The Period on the map, while one is: never one without Points. */
  readonly shown: ShownPeriod | null;
  /** The Replay of the Period on the map, while one is. */
  readonly replay: ReplayState | null;
}

/** Rediscovering a Period: its steps, as the page tells what the user does. */
export interface Rediscovering {
  readonly state: RediscoveringState;
  /**
   * The user asked to rediscover, or to change the Period shown: the dialog opens, with the days of the Period shown, or
   * those last chosen, or the last 7 days that have Points (up to today until they are known).
   */
  open(): void;
  /** The user changed the days in the dialog. */
  choose(days: DayRange): void;
  /**
   * The user took a shortcut to some days: the last days with Points (as last told, while they are asked for again),
   * this month or this year.
   */
  shortcut(shortcut: DayShortcut): void;
  /** The user widened the days chosen to a day with Points outside them. */
  widen(day: string): void;
  /** The user asked to see the days chosen: their Period is asked for, and shown once told, if it has Points. */
  accept(): void;
  /**
   * The Settings in force changed, and the server works out Periods with them now: the Period shown, or being asked
   * for, is asked for again, and shown with them once told. Drawn again, the Period keeps its Replay's place while its
   * Points are the same: the same moment, playing or not, held or not, at the same speed; once they change, its Replay
   * starts over, as when it opens. A Period left with no Points that count gives way to the Full Map; one that can't be
   * had again stays as it was.
   */
  settingsChanged(): void;
  /** The dialog closed without seeing new days: what was on the map stays. */
  close(): void;
  /** The user left: the full map comes back, and everything but the days chosen is dropped. */
  leave(): void;
  /** The user asked to play the Replay: from where it is, or from its first Point once it has ended. */
  play(): void;
  /** The user asked to pause the Replay: the moment shown stays. */
  pause(): void;
  /** The user asked to go to a moment of the Replay, in replay time (milliseconds), back or forth. It plays on or not. */
  seek(at: number): void;
  /** The user took hold of the moment, as to drag it: it stands still, and plays on from where it is left once let go. */
  grab(): void;
  /** The user let go of the moment. */
  release(): void;
  /** The user asked for the next slower step of speed, if there is one. */
  slower(): void;
  /** The user asked for the next faster step of speed, if there is one. */
  faster(): void;
}

/** Whether two Periods have the same Points: the same places at the same moments, in the same order. */
function samePoints(one: Period, other: Period): boolean {
  if (one.size !== other.size) return false;
  for (let index = 0; index < one.size; index++) {
    if (one.lat[index] !== other.lat[index] || one.lon[index] !== other.lon[index] || one.time[index] !== other.time[index]) return false;
  }
  return true;
}

/** The day `days` before `day`, both as `YYYY-MM-DD`. */
function daysBefore(day: string, days: number): string {
  const time = Date.parse(`${day}T00:00:00Z`);
  return new Date(time - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Keeps the steps of rediscovering a Period, asking the server for one with `askPeriod`, and telling `onChange` each
 * change of what it shows. `today` tells the local day it is now, as `YYYY-MM-DD`. It knows nothing of the page nor of
 * the map, and keeps everything in memory only: reloading the page starts it off.
 *
 * An answer for days changed since, or once the dialog closed or the user left, is dropped, and its request cancelled.
 * So is the Period shown being asked for again once the user leaves or other days are shown, though not while the
 * dialog is only open over it, nor while other days are asked for.
 *
 * A Period opens all cleared, its Replay paused at its end. While it plays, the Replay moves on at every frame `time`
 * gives (the page's, unless told), by the time gone since the frame before, at its speed, and stops at its end.
 */
export function startRediscovering(options: {
  askPeriod: (days: DayRange, signal: AbortSignal) => Promise<ToldPeriod>;
  askDays: (signal: AbortSignal) => Promise<DayCount[]>;
  today: () => string;
  onChange?: () => void;
  time?: ReplayTime;
}): Rediscovering {
  const { askPeriod, askDays, today, onChange = () => undefined, time = PAGE_TIME } = options;
  let state: RediscoveringState = {
    step: "off",
    days: { from: "", to: "" },
    available: { status: "unknown", days: [] },
    asking: false,
    problem: null,
    shown: null,
    replay: null,
  };
  /** The Replay of the Period shown, the frame it waits for while it plays, and when the frame before came. */
  let replay: Replay | null = null;
  let cancelFrame: (() => void) | null = null;
  let lastFrame = 0;
  let opened = false;
  /** The request for the Period last asked for, and the days it asks for, if it hasn't been answered. */
  let request: { controller: AbortController; days: DayRange } | null = null;
  /** The request for the Period shown, being asked for again with other Settings, if it hasn't been answered. */
  let redrawing: AbortController | null = null;
  /** How many Periods have been shown: the showing of the last. */
  let showings = 0;
  /** The request for the days with Points, if it hasn't been answered. */
  let daysRequest: AbortController | null = null;
  /** Whether the days in the dialog are the ones it came with, which the user hasn't chosen or asked for yet. */
  let suggested = false;

  const update = (changes: Partial<RediscoveringState>) => {
    state = { ...state, ...changes };
    onChange();
  };

  const cancel = () => {
    request?.controller.abort();
    request = null;
  };

  /** The Period shown is no longer to be drawn again: its request is cancelled. */
  const cancelRedrawing = () => {
    redrawing?.abort();
    redrawing = null;
  };

  /** The days with Points are no longer wanted: what was asking goes back to not being known. */
  const cancelDays = (): Partial<RediscoveringState> => {
    if (!daysRequest) return {};
    daysRequest.abort();
    daysRequest = null;
    return { available: { status: "unknown", days: state.available.days } };
  };

  /** Asks for the days with Points, to tell what any days hold: once told, they start the dialog if it hasn't been used. */
  const askAvailable = (): AvailableDays => {
    daysRequest?.abort();
    const controller = new AbortController();
    daysRequest = controller;
    const stillWanted = () => {
      if (daysRequest !== controller) return false;
      daysRequest = null;
      return true;
    };
    askDays(controller.signal).then(
      (days) => {
        if (!stillWanted()) return;
        const starting = suggested && !state.asking ? lastDaysWithPoints(days) : null;
        update({ available: { status: "told", days }, ...(starting ? { days: starting } : {}) });
      },
      () => {
        if (stillWanted()) update({ available: { status: "failed", days: state.available.days } });
      },
    );
    return { status: "asking", days: state.available.days };
  };

  /** The Replay's state at `at`, in replay time, as it plays or not, at its speed. */
  const replayAt = (
    at: number,
    playing: boolean,
    speeds: Pick<ReplayState, "speeds" | "speedStep">,
    held = false,
  ): ReplayState | null =>
    replay && {
      ...replay.at(at),
      length: replay.length,
      at,
      playing,
      speeds: speeds.speeds,
      speedStep: speeds.speedStep,
      dayStarts: replay.dayStarts,
      jumps: replay.jumps,
      held,
    };

  /** The step of speed `step` away from the current one, if there is such a step. */
  const steppedBy = (step: number) => {
    const shown = state.replay;
    if (!shown) return;
    const speedStep = shown.speedStep + step;
    if (speedStep < 0 || speedStep >= shown.speeds.length) return;
    update({ replay: { ...shown, speedStep } });
  };

  const stopFrames = () => {
    cancelFrame?.();
    cancelFrame = null;
  };

  const nextFrame = () => {
    cancelFrame = time.nextFrame(() => {
      cancelFrame = null;
      const now = time.now();
      const shown = state.replay;
      if (!shown?.playing || shown.held || !replay) return;
      const elapsed = Math.min(LONGEST_FRAME_MS, Math.max(0, now - lastFrame));
      lastFrame = now;
      const at = Math.min(replay.length, shown.at + (elapsed / 1000) * (shown.speeds[shown.speedStep] ?? 0));
      const playing = at < replay.length;
      if (playing) nextFrame();
      update({ replay: replayAt(at, playing, shown) });
    });
  };

  const ask = (days: DayRange) => {
    cancel();
    suggested = false;
    const controller = new AbortController();
    request = { controller, days };
    update({ asking: true, problem: null });
    const stillWanted = () => {
      if (request?.controller !== controller) return false;
      request = null;
      return true;
    };
    askPeriod(days, controller.signal).then(
      (told) => {
        if (!stillWanted()) return;
        if (told.period.size === 0) {
          update({ asking: false, problem: { reason: "empty" } });
          return;
        }
        // The Period told takes the place of the one shown: drawing that again is no longer wanted.
        cancelRedrawing();
        stopFrames();
        replay = replayOf(told.period);
        showings += 1;
        update({
          step: "shown",
          asking: false,
          shown: { ...told, days, showing: showings },
          replay: replayAt(replay.length, false, speedsFor(replay.length)),
        });
      },
      (reason: unknown) => {
        if (!stillWanted()) return;
        const failure = reason instanceof PeriodRequestFailed ? reason.failure : { reason: "unreachable" as const };
        update({ asking: false, problem: { reason: "failed", failure } });
      },
    );
  };

  /** Asks for the Period shown again, and shows it with the Settings it is told with, keeping what it can of its Replay. */
  const redraw = (shown: ShownPeriod) => {
    cancelRedrawing();
    const controller = new AbortController();
    redrawing = controller;
    askPeriod(shown.days, controller.signal).then(
      (told) => {
        if (redrawing !== controller) return;
        redrawing = null;
        const before = state.replay;
        stopFrames();
        if (told.period.size === 0) {
          replay = null;
          // The dialog open over the Period stays open, over the Full Map.
          update({ step: state.step === "choosing" ? "choosing" : "off", shown: null, replay: null });
          return;
        }
        replay = replayOf(told.period);
        const startingSpeeds = speedsFor(replay.length);
        let next = replayAt(replay.length, false, startingSpeeds);
        if (before && samePoints(shown.period, told.period)) {
          const at = replay.timeOf(before.moment);
          // The same speed, if the Replay still has it; else the one it would start at.
          const speedStep = startingSpeeds.speeds.indexOf(before.speeds[before.speedStep] ?? Number.NaN);
          const speeds = speedStep < 0 ? startingSpeeds : { speeds: startingSpeeds.speeds, speedStep };
          const playing = before.playing && at < replay.length;
          next = replayAt(at, playing, speeds, before.held);
          if (playing && !before.held) nextFrame();
        }
        update({ shown: { ...told, days: shown.days, showing: shown.showing }, replay: next });
      },
      () => {
        // Drawn with the Settings before, the Period still agrees with itself: it stays as it was.
        if (redrawing === controller) redrawing = null;
      },
    );
  };

  /** The user changed the days in the dialog, by hand or by a shortcut. */
  const choose = (days: DayRange) => {
    if (state.step !== "choosing") return;
    if (days.from === state.days.from && days.to === state.days.to) return;
    const wasAsking = request !== null;
    cancel();
    suggested = false;
    update({ days: { ...days }, problem: null, asking: wasAsking ? false : state.asking });
  };

  return {
    get state() {
      return state;
    },
    open() {
      if (state.step === "choosing") return;
      // The Period shown tells its own days; before any days are chosen, the last 7 up to today, till those with Points are known.
      const shown = state.shown;
      const days = shown ? { ...shown.days } : opened ? state.days : { from: daysBefore(today(), STARTING_DAYS - 1), to: today() };
      suggested = !shown && !opened;
      opened = true;
      update({ step: "choosing", days, problem: null, available: askAvailable() });
    },
    choose,
    shortcut(shortcut) {
      // The last days with Points are those last told, also while they are asked for again.
      const days =
        shortcut === "lastDays"
          ? lastDaysWithPoints(state.available.days)
          : shortcut === "month"
            ? thisMonth(today())
            : thisYear(today());
      if (days) choose(days);
    },
    widen(day) {
      choose(widenedTo(state.days, day));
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
      update({ step: state.shown ? "shown" : "off", asking: false, problem: null, ...cancelDays() });
    },
    settingsChanged() {
      // The Period being asked for may be worked out with the Settings before. It may never be shown, too: the Period
      // shown is drawn again meanwhile, until the other takes its place.
      if (request) ask(request.days);
      if (state.shown) redraw(state.shown);
    },
    leave() {
      if (state.step === "off") return;
      cancel();
      cancelRedrawing();
      stopFrames();
      replay = null;
      update({ step: "off", asking: false, problem: null, shown: null, replay: null, ...cancelDays() });
    },
    play() {
      const shown = state.replay;
      if (!shown || shown.playing) return;
      lastFrame = time.now();
      nextFrame();
      update({ replay: replayAt(shown.at >= shown.length ? 0 : shown.at, true, shown) });
    },
    pause() {
      const shown = state.replay;
      if (!shown?.playing) return;
      stopFrames();
      update({ replay: { ...shown, playing: false } });
    },
    seek(wanted) {
      const shown = state.replay;
      if (!shown) return;
      const at = Math.max(0, Math.min(shown.length, wanted));
      const arrived = at >= shown.length;
      // Taken to the end while playing, it stops there, as when it gets there by itself: not while held, which stops it
      // only once let go.
      const playing = shown.playing && (shown.held || !arrived);
      if (shown.playing && !playing) stopFrames();
      update({ replay: replayAt(at, playing, shown, shown.held) });
    },
    grab() {
      const shown = state.replay;
      if (!shown || shown.held) return;
      stopFrames();
      update({ replay: { ...shown, held: true } });
    },
    release() {
      const shown = state.replay;
      if (!shown?.held) return;
      const playing = shown.playing && shown.at < shown.length;
      if (playing) {
        lastFrame = time.now();
        nextFrame();
      }
      update({ replay: { ...shown, held: false, playing } });
    },
    slower() {
      steppedBy(-1);
    },
    faster() {
      steppedBy(1);
    },
  };
}
