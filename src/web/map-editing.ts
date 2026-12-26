import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import type { LatLon } from "./lat-lon.ts";

/** A circle around a spot, measured on the globe, within which Points are chosen. */
export interface Circle {
  centre: LatLon;
  radiusMeters: number;
}

/**
 * An implausibly fast jump, as the API tells it: a Leg between a Point within a circle and one outside it, faster than
 * the Exploration Speed and long, by its length and the time between its ends.
 */
export interface Jump {
  meters: number;
  seconds: number;
}

/** A local day with Points within a circle, as the API tells it, how many it has there, and its fastest jump, if any. */
export interface SpotDay {
  /** As `YYYY-MM-DD`. */
  day: string;
  points: number;
  jump?: Jump;
}

/**
 * What the API tells of the Points around a spot: the days with Points within the circle, newest first, and, when there
 * are none, how many Legs and Inferred Legs pass through it.
 */
export interface PointsAround {
  days: SpotDay[];
  legs?: number;
}

/** Why something couldn't be asked of the server: it couldn't be reached, or failed with an HTTP status. */
export type RequestFailure = { reason: "unreachable" } | { reason: "failed"; status: number };

/** Why the days around a spot couldn't be asked for. */
export type DaysFailure = RequestFailure;

/** Asking for the days around a spot failed, as `failure` tells. */
export class DaysRequestFailed extends Error {
  readonly failure: DaysFailure;
  constructor(failure: DaysFailure) {
    super(failure.reason === "failed" ? `Asking for the days failed: ${String(failure.status)}` : "The server can't be reached");
    this.failure = failure;
  }
}

/** Asking what ignoring Points would do failed, as `failure` tells. */
export class PreviewRequestFailed extends Error {
  readonly failure: RequestFailure;
  constructor(failure: RequestFailure) {
    super(failure.reason === "failed" ? `Asking for the preview failed: ${String(failure.status)}` : "The server can't be reached");
    this.failure = failure;
  }
}

/**
 * The days with Points within `circle`, newest first, each with its number of Points there and its fastest jump; when
 * there are none, how many Legs and Inferred Legs pass through it.
 */
export async function fetchPointsAround(circle: Circle, signal: AbortSignal): Promise<PointsAround> {
  const query = new URLSearchParams({
    lat: String(circle.centre.lat),
    lon: String(circle.centre.lon),
    radiusMeters: String(circle.radiusMeters),
  });
  let response: Response;
  try {
    response = await fetch(`/api/points-around?${query.toString()}`, { signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new DaysRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new DaysRequestFailed({ reason: "failed", status: response.status });
  return (await response.json()) as PointsAround;
}

/**
 * Why ignoring the Points chosen failed: the choice no longer holds the Points previewed, so nothing was ignored; or
 * the server couldn't be reached, or failed.
 */
export type IgnoreFailure = RequestFailure | { reason: "choiceChanged" };

/** Ignoring the Points chosen failed, as `failure` tells. */
export class IgnoreRequestFailed extends Error {
  readonly failure: IgnoreFailure;
  constructor(failure: IgnoreFailure) {
    super(
      failure.reason === "choiceChanged"
        ? "The choice no longer holds the Points previewed"
        : failure.reason === "failed"
          ? `Ignoring the Points failed: ${String(failure.status)}`
          : "The server can't be reached",
    );
    this.failure = failure;
  }
}

/** Points chosen, as the API takes them. */
export function choiceQuery(choice: PointChoice) {
  return {
    lat: choice.circle.centre.lat,
    lon: choice.circle.centre.lon,
    radiusMeters: choice.circle.radiusMeters,
    days: choice.days,
  };
}

/**
 * Ignores the Points of `choice`, provided it still holds `expectedPoints`, as previewed; once the map and the Journal
 * are told without them, how many were ignored.
 */
export async function fetchIgnoring(choice: PointChoice, expectedPoints: number): Promise<number> {
  let response: Response;
  try {
    response = await fetch("/api/ignored-points", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...choiceQuery(choice), expectedPoints }),
    });
  } catch {
    throw new IgnoreRequestFailed({ reason: "unreachable" });
  }
  if (response.status === 409) throw new IgnoreRequestFailed({ reason: "choiceChanged" });
  if (!response.ok) throw new IgnoreRequestFailed({ reason: "failed", status: response.status });
  return ((await response.json()) as { ignored: number }).ignored;
}

/** Points chosen to ignore: those within a circle, on some of its days. */
export interface PointChoice {
  circle: Circle;
  /** As `YYYY-MM-DD`, oldest first. */
  days: string[];
}

/**
 * What ignoring the Points chosen would do, as asked for with a button: not asked for the choice as it is; being asked
 * for; told, and whether the map is shown as it would be left rather than as it is; or failed.
 */
export type PreviewState =
  | { status: "none" }
  | { status: "asking" }
  | { status: "told"; told: IgnoringPreview; asLeft: boolean }
  | { status: "failed"; failure: RequestFailure };

/**
 * Where editing the map stands: off; waiting for a tap on the map to place the circle; choosing, among the days with
 * Points within the circle placed, which to ignore; confirming that the Points chosen, previewed, are to be ignored,
 * with the map shown as it would be left; or ignoring them. Neither while confirming nor while ignoring can the choice
 * change.
 */
export type EditingStep = "off" | "placing" | "choosing" | "confirming" | "ignoring";

/** What editing the map shows. */
export interface EditingState {
  readonly step: EditingStep;
  /** The circle placed, as it is drawn now; null until the map is tapped. */
  readonly circle: Circle | null;
  /**
   * The days with Points within the circle, newest first, as last told: while the days of a circle changed since are
   * asked for, those of the circle before. Null until the first are told.
   */
  readonly days: readonly SpotDay[] | null;
  /** How many Legs and Inferred Legs pass through the circle, when it has no Points, as told with `days`; else null. */
  readonly legs: number | null;
  /** Whether the days of the circle placed are being asked for: meanwhile, no day can be chosen or unchosen. */
  readonly asking: boolean;
  /** Why asking for the days of the circle placed failed, until asked again. */
  readonly failure: DaysFailure | null;
  /** The days chosen, all of them among `days`. */
  readonly chosen: ReadonlySet<string>;
  /** How many Points the days chosen have within the circle. */
  readonly chosenPoints: number;
  /** What ignoring the Points chosen would do, for the choice as it is now. */
  readonly preview: PreviewState;
  /**
   * Why ignoring the Points chosen last failed: while confirming, until trying again; or, once back to choosing as the
   * choice no longer held the Points previewed, until the preview is asked for again.
   */
  readonly ignoreFailure: IgnoreFailure | null;
}

/** Editing the map: its steps, as the page and the map tell what the user does. */
export interface MapEditing {
  readonly state: EditingState;
  /** The user asked to edit the map: it waits for a tap on it. */
  begin(): void;
  /**
   * The map was tapped at `centre`: the circle is placed there, as wide as `startingRadiusMeters` if none was placed
   * yet, else as wide as it was, and its days are asked for.
   */
  tap(centre: LatLon, startingRadiusMeters: number): void;
  /** The slider moved: the circle is as wide as `radiusMeters`, and its days are asked for only once the slider rests. */
  resize(radiusMeters: number): void;
  /** The slider rests: the days of the circle as it is now are asked for, unless they already are. */
  rest(): void;
  /** Chooses a day within the circle, or unchooses it. */
  choose(day: string, chosen: boolean): void;
  /** Chooses every day within the circle. */
  chooseAll(): void;
  /** Unchooses every day. */
  chooseNone(): void;
  /** Asks what ignoring the Points chosen would do, if any are chosen. */
  askPreview(): void;
  /** Shows the map as ignoring the Points chosen would leave it, or as it is, once the preview tells a change. */
  showAsLeft(asLeft: boolean): void;
  /** Asks to confirm ignoring the Points chosen, once the preview of the choice as it is tells some. */
  confirm(): void;
  /** Goes back from the confirmation to choosing, with the choice as it was. */
  back(): void;
  /** Ignores the Points chosen, as confirmed; or tries again, once that failed. */
  ignore(): void;
  /** Asks again for what failed: the days of the circle, or the preview. */
  retry(): void;
  /** The user left, in any way but while ignoring: everything is dropped. */
  leave(): void;
}

/** Whether two circles, either maybe none, are the same: around the same spot, as wide. */
function sameCircle(a: Circle | null, b: Circle | null): boolean {
  return a === b || (a !== null && b !== null && a.centre === b.centre && a.radiusMeters === b.radiusMeters);
}

/** Whether two sets of days hold the same. */
function sameDays(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((day) => b.has(day));
}

const NO_PREVIEW: PreviewState = { status: "none" };

const NOTHING: EditingState = {
  step: "off",
  circle: null,
  days: null,
  legs: null,
  asking: false,
  failure: null,
  chosen: new Set(),
  chosenPoints: 0,
  preview: NO_PREVIEW,
  ignoreFailure: null,
};

/**
 * Keeps the steps of editing the map, asking the server for the days around a spot with `askDays`, for what ignoring
 * the Points chosen would do with `askPreview`, and to ignore them with `ignore` (which resolves to how many were
 * ignored, or fails with `IgnoreRequestFailed`). It tells `onChange` each change of what it shows, and `onIgnored` how
 * many Points were ignored once editing ends with them ignored. It knows nothing of the page nor of the map.
 *
 * No day is chosen to begin with. An answer for a circle that has changed since is dropped, and its request cancelled.
 * Once the days of a changed circle are told, those chosen that are still among them stay chosen.
 */
export function startMapEditing(options: {
  askDays: (circle: Circle, signal: AbortSignal) => Promise<PointsAround>;
  askPreview: (choice: PointChoice, signal: AbortSignal) => Promise<IgnoringPreview>;
  ignore: (choice: PointChoice, expectedPoints: number) => Promise<number>;
  onChange?: () => void;
  onIgnored?: (points: number) => void;
}): MapEditing {
  const { askDays, askPreview, ignore, onChange = () => undefined, onIgnored = () => undefined } = options;
  let state: EditingState = NOTHING;
  /** The request for the days of the circle last asked for, if it hasn't been answered. */
  let request: AbortController | null = null;
  /** The circle whose days were last asked for. */
  let askedFor: Circle | null = null;
  /** The request for the preview of the choice as it is, if it hasn't been answered. */
  let previewRequest: AbortController | null = null;

  /** Drops the preview, cancelling its request if it hasn't been answered. */
  const dropPreview = () => {
    previewRequest?.abort();
    previewRequest = null;
  };

  /** Tells `changes`: one to the choice, its circle or its days, drops the preview of the choice before. */
  const update = (changes: Partial<EditingState>) => {
    const { circle, chosen } = changes;
    const choiceChanged =
      (circle !== undefined && !sameCircle(circle, state.circle)) || (chosen !== undefined && !sameDays(chosen, state.chosen));
    if (choiceChanged && state.preview.status !== "none") {
      dropPreview();
      changes = { ...changes, preview: NO_PREVIEW };
    }
    state = { ...state, ...changes };
    onChange();
  };

  /** The days chosen, as `chosen`, kept to those among `days`, and how many Points they have. */
  const keptChoice = (chosen: Iterable<string>, days: readonly SpotDay[] | null) => {
    const points = new Map((days ?? []).map(({ day, points }) => [day, points]));
    const kept = new Set([...chosen].filter((day) => points.has(day)));
    let chosenPoints = 0;
    for (const day of kept) chosenPoints += points.get(day) ?? 0;
    return { chosen: kept, chosenPoints };
  };

  const cancel = () => {
    request?.abort();
    request = null;
  };

  /** Asks for the days of `circle`, the one placed now: the answer is taken only if it still is. */
  const ask = (circle: Circle) => {
    cancel();
    const controller = new AbortController();
    request = controller;
    askedFor = circle;
    update({ asking: true, failure: null });
    /**
     * Whether an answer to this request is still for the circle drawn: once taken, it is answered. One that the slider
     * has moved away from since, before it rests, is dropped, and its circle asked for again once the slider rests.
     */
    const stillWanted = () => {
      if (request !== controller) return false;
      request = null;
      if (sameCircle(state.circle, circle)) return true;
      askedFor = null;
      return false;
    };
    askDays(circle, controller.signal).then(
      ({ days, legs }) => {
        if (!stillWanted()) return;
        update({ days, legs: legs ?? null, asking: false, ...keptChoice(state.chosen, days) });
      },
      (reason: unknown) => {
        if (!stillWanted()) return;
        const failure = reason instanceof DaysRequestFailed ? reason.failure : { reason: "unreachable" as const };
        update({ asking: false, failure });
      },
    );
  };

  /** The Points chosen, as the server takes them. */
  const choiceOf = (circle: Circle): PointChoice => ({ circle, days: [...state.chosen].sort() });

  /** Asks what ignoring the Points chosen would do: the answer is taken only if the choice is still the same. */
  const previewChoice = () => {
    const { circle } = state;
    if (!circle) return;
    dropPreview();
    const controller = new AbortController();
    previewRequest = controller;
    update({ preview: { status: "asking" }, ignoreFailure: null });
    const stillWanted = () => {
      if (previewRequest !== controller) return false;
      previewRequest = null;
      return true;
    };
    askPreview(choiceOf(circle), controller.signal).then(
      (told) => {
        if (stillWanted()) update({ preview: { status: "told", told, asLeft: false } });
      },
      (reason: unknown) => {
        if (!stillWanted()) return;
        const failure = reason instanceof PreviewRequestFailed ? reason.failure : { reason: "unreachable" as const };
        update({ preview: { status: "failed", failure } });
      },
    );
  };

  /**
   * Ignores the Points chosen, as many as previewed. Once ignored, editing ends. If the choice no longer holds them,
   * nothing was ignored: back to choosing, its days are asked for again. Any other failure is told in the confirmation.
   */
  const ignoreChoice = () => {
    const { circle, preview } = state;
    if (!circle || preview.status !== "told") return;
    update({ step: "ignoring", ignoreFailure: null });
    ignore(choiceOf(circle), preview.told.points).then(
      (ignored) => {
        state = NOTHING;
        onChange();
        onIgnored(ignored);
      },
      (reason: unknown) => {
        const failure = reason instanceof IgnoreRequestFailed ? reason.failure : { reason: "unreachable" as const };
        if (failure.reason !== "choiceChanged") {
          update({ step: "confirming", ignoreFailure: failure });
          return;
        }
        dropPreview();
        update({ step: "choosing", preview: NO_PREVIEW, ignoreFailure: failure });
        askedFor = null;
        ask(circle);
      },
    );
  };

  /** Whether days can be chosen now: those told are the circle's. */
  const canChoose = () => state.step === "choosing" && !state.asking && state.days !== null;

  return {
    get state() {
      return state;
    },
    begin() {
      cancel();
      askedFor = null;
      state = NOTHING;
      update({ step: "placing" });
    },
    tap(centre, startingRadiusMeters) {
      if (state.step !== "placing" && state.step !== "choosing") return;
      const circle = { centre, radiusMeters: state.circle?.radiusMeters ?? startingRadiusMeters };
      update({ step: "choosing", circle });
      ask(circle);
    },
    resize(radiusMeters) {
      if (state.step !== "choosing" || !state.circle) return;
      update({ circle: { ...state.circle, radiusMeters } });
    },
    rest() {
      const { circle } = state;
      if (state.step !== "choosing" || !circle) return;
      // Back where it was asked for, what was asked, or told, is the circle's.
      if (sameCircle(askedFor, circle)) return;
      ask(circle);
    },
    choose(day, chosen) {
      if (!canChoose()) return;
      const next = new Set(state.chosen);
      if (chosen) next.add(day);
      else next.delete(day);
      update(keptChoice(next, state.days));
    },
    chooseAll() {
      if (!canChoose()) return;
      update(keptChoice((state.days ?? []).map(({ day }) => day), state.days));
    },
    chooseNone() {
      if (!canChoose()) return;
      update(keptChoice([], state.days));
    },
    askPreview() {
      if (!canChoose() || state.chosen.size === 0) return;
      previewChoice();
    },
    showAsLeft(asLeft) {
      const { preview } = state;
      if (preview.status !== "told" || !preview.told.changesTheMap || preview.asLeft === asLeft) return;
      update({ preview: { ...preview, asLeft } });
    },
    confirm() {
      const { preview } = state;
      if (!canChoose() || state.chosen.size === 0 || preview.status !== "told" || preview.told.points === 0) return;
      update({ step: "confirming", preview: { ...preview, asLeft: preview.told.changesTheMap } });
    },
    back() {
      if (state.step !== "confirming") return;
      update({ step: "choosing", ignoreFailure: null });
    },
    ignore() {
      if (state.step === "confirming") ignoreChoice();
    },
    retry() {
      if (state.step !== "choosing" || !state.circle) return;
      if (state.failure) ask(state.circle);
      else if (state.preview.status === "failed") previewChoice();
    },
    leave() {
      // Once asked to ignore, the Points are ignored or not as the server tells, whatever the user does meanwhile.
      if (state.step === "ignoring") return;
      cancel();
      dropPreview();
      askedFor = null;
      state = NOTHING;
      onChange();
    },
  };
}

/** The smallest circle: about a house. */
export const MIN_RADIUS_METERS = 50;
/** The widest circle: a whole region, as the API takes it. */
export const MAX_RADIUS_METERS = 300_000;
/** How many steps the radius's slider has, from the smallest circle to the widest. */
export const RADIUS_STEPS = 1000;
/** How wide the circle starts on the screen, in pixels: about a fingertip and a half. */
const STARTING_RADIUS_PIXELS = 32;

/** A radius kept within the smallest circle and the widest, rounded to two significant figures. */
function roundedRadius(meters: number): number {
  const within = Math.min(Math.max(meters, MIN_RADIUS_METERS), MAX_RADIUS_METERS);
  const unit = 10 ** (Math.floor(Math.log10(within)) - 1);
  return Math.round(within / unit) * unit;
}

/** The radius a circle starts with where a pixel of the screen spans `metersPerPixel`. */
export function startingRadius(metersPerPixel: number): number {
  return roundedRadius(STARTING_RADIUS_PIXELS * metersPerPixel);
}

/** The radius at a step of the slider, which grows by the same factor at every step. */
export function radiusAt(step: number): number {
  return roundedRadius(MIN_RADIUS_METERS * (MAX_RADIUS_METERS / MIN_RADIUS_METERS) ** (step / RADIUS_STEPS));
}

/** The step of the slider nearest to a radius. */
export function stepOf(radiusMeters: number): number {
  const step = (RADIUS_STEPS * Math.log(radiusMeters / MIN_RADIUS_METERS)) / Math.log(MAX_RADIUS_METERS / MIN_RADIUS_METERS);
  return Math.min(Math.max(Math.round(step), 0), RADIUS_STEPS);
}

/** The days of a year, newest first. */
export interface YearOfDays {
  year: string;
  days: SpotDay[];
}

/** Days told newest first, grouped by their year, newest first. */
export function byYear(days: readonly SpotDay[]): YearOfDays[] {
  const years: YearOfDays[] = [];
  for (const spotDay of days) {
    const year = spotDay.day.slice(0, 4);
    const last = years.at(-1);
    if (last?.year === year) last.days.push(spotDay);
    else years.push({ year, days: [spotDay] });
  }
  return years;
}
