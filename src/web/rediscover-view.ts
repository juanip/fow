import type { Texts } from "./i18n/texts.ts";
import { nearestDaysWithPoints, rangeHolds, type DayRange, type NearestDays, type RangeHolds } from "./period-choice.ts";
import type { AvailableDays, DayShortcut, Rediscovering, RediscoveringState, ReplayState } from "./rediscovering.ts";
import { marksFor } from "./replay-marks.ts";

/** The track is a slider of this many steps, from the Replay's start to its end: finer than a pixel on any screen. */
const TRACK_STEPS = 10_000;
/** How far the arrow keys move the track, as a part of it, and Page Up and Page Down. */
const SMALL_KEY_STEP = 0.01;
const LARGE_KEY_STEP = 0.1;
/** How wide the slider's thumb is, in pixels: the marks lie between its centre at either end of the track. */
const THUMB_PX = 20;

/** The dialog choosing a Period and the bar at the map's foot while one is shown, wired. */
export interface RediscoverView {
  /** Shows what rediscovering shows now. */
  show(state: RediscoveringState): void;
  /** Tells what is shown again, in the texts in use now. */
  retell(): void;
}

/** Finds an element the dialog or the bar is built with, of the kind it must be. */
function part<T extends HTMLElement>(within: HTMLElement, selector: string, kind: new () => T): T {
  const element = within.querySelector(selector);
  if (!(element instanceof kind)) throw new Error(`#${within.id} is missing ${selector}`);
  return element;
}

/**
 * Wires the dialog choosing a Period's days (`dialog`: its close button, `button.close`, its shortcuts, the buttons
 * `button[data-shortcut]`, its first and last day, `input[name=from]` and `input[name=to]`, what the days hold, `.holds`,
 * the buttons widening them to the nearest days that have Points, `.nearest` with `button.before` and `button.after`, what
 * it is doing or why the days can't be shown, `.status`, a `progress` while preparing them, and its button showing them,
 * the form's submit button) and the bar at the map's foot while a Period is shown (`bar`: the button of the Period's
 * days, `button.days`, which changes them, the Replay's clock, `.clock` with its `.day` and its `.time`, the
 * way back to the full map, `button.leave`, which calls `onLeave`, and the button playing and pausing the Replay,
 * `button.play`), its track (`.track`, with the marks of the days' starts in `.marks` and the slider `input.moment`) and its
 * speed (the buttons `button.slower` and `button.faster`, and what tells it, `.rate`) to `mode`. Escape closes the dialog as its close button does; Space plays or pauses the Replay, unless
 * it is meant for a control. It speaks with the texts `texts` gives at each moment.
 */
export function setUpRediscoverView(
  dialog: HTMLDialogElement,
  bar: HTMLElement,
  texts: () => Texts,
  mode: Rediscovering,
  onLeave: () => void,
): RediscoverView {
  const form = part(dialog, "form", HTMLFormElement);
  const from = part(dialog, 'input[name="from"]', HTMLInputElement);
  const to = part(dialog, 'input[name="to"]', HTMLInputElement);
  const status = part(dialog, ".status", HTMLElement);
  const progress = part(dialog, "progress", HTMLElement);
  const see = part(dialog, "button.see", HTMLButtonElement);
  const holds = part(dialog, ".holds", HTMLElement);
  const nearest = part(dialog, ".nearest", HTMLElement);
  const before = part(nearest, "button.before", HTMLButtonElement);
  const after = part(nearest, "button.after", HTMLButtonElement);
  const shortcuts = [...dialog.querySelectorAll<HTMLButtonElement>("button[data-shortcut]")];
  if (shortcuts.length === 0) throw new Error("#rediscover is missing its shortcuts");
  const days = part(bar, "button.days", HTMLButtonElement);
  const clockDay = part(bar, ".clock .day", HTMLElement);
  const clockTime = part(bar, ".clock .time", HTMLElement);
  const play = part(bar, "button.play", HTMLButtonElement);
  const track = part(bar, ".track", HTMLElement);
  const marks = part(bar, ".marks", HTMLElement);
  const moment = part(bar, "input.moment", HTMLInputElement);
  const slower = part(bar, "button.slower", HTMLButtonElement);
  const faster = part(bar, "button.faster", HTMLButtonElement);
  const rate = part(bar, ".rate", HTMLElement);

  const chosen = () => {
    mode.choose({ from: from.value, to: to.value });
  };
  from.addEventListener("input", chosen);
  to.addEventListener("input", chosen);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // A date typed in part is told apart from none by the field alone.
    mode.choose({ from: from.validity.badInput ? "" : from.value, to: to.validity.badInput ? "" : to.value });
    mode.accept();
  });
  part(dialog, "button.close", HTMLButtonElement).addEventListener("click", () => {
    mode.close();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    mode.close();
  });
  for (const shortcut of shortcuts) {
    shortcut.addEventListener("click", () => {
      mode.shortcut(shortcut.dataset.shortcut as DayShortcut);
    });
  }
  // Widening the days to one that has Points: the day each button offers is the one it was last given.
  for (const button of [before, after]) {
    button.addEventListener("click", () => {
      const day = button.dataset.day;
      if (day) mode.widen(day);
      // The buttons go away with what they answered, and the way on is to see the days.
      see.focus();
    });
  }
  part(bar, "button.leave", HTMLButtonElement).addEventListener("click", onLeave);
  // The days in the bar change the Period shown: the dialog opens with them.
  days.addEventListener("click", () => {
    mode.open();
  });

  const playOrPause = () => {
    if (mode.state.replay?.playing) mode.pause();
    else mode.play();
  };
  play.addEventListener("click", playOrPause);
  slower.addEventListener("click", () => {
    mode.slower();
  });
  faster.addEventListener("click", () => {
    mode.faster();
  });

  /** Goes to the moment the slider tells, or to `part` of the Replay (0 to 1). */
  const goTo = (part: number) => {
    const replay = mode.state.replay;
    if (replay) mode.seek(Math.max(0, Math.min(1, part)) * replay.length);
  };
  moment.addEventListener("input", () => {
    goTo(Number(moment.value) / TRACK_STEPS);
  });
  // Dragging holds the moment: the Replay stands where the finger is, and plays on from there once let go.
  moment.addEventListener("pointerdown", () => {
    mode.grab();
  });
  for (const event of ["pointerup", "pointercancel", "change", "blur"]) {
    moment.addEventListener(event, () => {
      mode.release();
    });
  }
  moment.addEventListener("keydown", (event) => {
    const steps: Record<string, number> = {
      ArrowLeft: -SMALL_KEY_STEP,
      ArrowDown: -SMALL_KEY_STEP,
      ArrowRight: SMALL_KEY_STEP,
      ArrowUp: SMALL_KEY_STEP,
      PageDown: -LARGE_KEY_STEP,
      PageUp: LARGE_KEY_STEP,
    };
    const step = steps[event.key];
    const replay = mode.state.replay;
    if (step === undefined || !replay || replay.length === 0) return;
    // The slider's own step is a hair of the track: the keys move it by a part of the whole.
    event.preventDefault();
    goTo(replay.at / replay.length + step);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== " " || event.repeat || mode.state.step !== "shown" || !mode.state.replay) return;
    if (!spacePlaysOn(event.target)) return;
    event.preventDefault();
    playOrPause();
  });

  /** Writes `text` into `element`, only if it isn't there already: the Replay tells it again at every frame. */
  const write = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text;
  };

  /** What was shown last. */
  let shown: RediscoveringState | null = null;

  /** The marks drawn, and what they were drawn from: they are drawn again only when either changes. */
  let marked: { dayStarts: ReplayState["dayStarts"]; length: number; width: number } | null = null;

  /** Draws where each day starts on the track, as many as stay readable at its width. */
  const drawMarks = (replay: ReplayState) => {
    const width = Math.max(0, track.clientWidth - THUMB_PX);
    if (marked?.dayStarts === replay.dayStarts && marked.length === replay.length && marked.width === width) return;
    marked = { dayStarts: replay.dayStarts, length: replay.length, width };
    marks.replaceChildren(
      ...marksFor(replay.dayStarts, replay.length, width).map((mark) => {
        const element = document.createElement("span");
        element.style.left = `${String(mark.at * 100)}%`;
        return element;
      }),
    );
  };
  new ResizeObserver(() => {
    if (shown?.replay) drawMarks(shown.replay);
  }).observe(track);

  /** Shows the Replay's moment: its clock, the track and the speed, and whether it plays. */
  const showReplay = (replay: ReplayState | null) => {
    const now = texts();
    write(clockDay, replay ? now.replayClockDay(replay.clock.time, replay.clock.timeZone) : "");
    write(clockTime, replay ? now.replayClockTime(replay.clock.time, replay.clock.timeZone) : "");
    const steps = replay && replay.length > 0 ? Math.round((replay.at / replay.length) * TRACK_STEPS) : TRACK_STEPS;
    if (Number(moment.value) !== steps) moment.value = String(steps);
    moment.disabled = !replay || replay.length === 0;
    // A screen reader is told the moment as a date and time, not as a part of the track.
    const told = replay ? now.replayTrackMoment(replay.clock.time, replay.clock.timeZone) : "";
    if (moment.getAttribute("aria-valuetext") !== told) moment.setAttribute("aria-valuetext", told);
    write(rate, replay ? now.replaySpeed(replay.speeds[replay.speedStep] ?? 0) : "");
    slower.disabled = !replay || replay.speedStep <= 0;
    faster.disabled = !replay || replay.speedStep >= replay.speeds.length - 1;
    if (replay) drawMarks(replay);
    const playing = replay?.playing ?? false;
    play.toggleAttribute("data-playing", playing);
    const label = playing ? now.replayPause : now.replayPlay;
    if (play.getAttribute("aria-label") !== label) play.setAttribute("aria-label", label);
  };


  /** Tells what the days chosen hold, from the days that have Points, and the nearest of them when they hold none. */
  const showWhatDaysHold = (state: RediscoveringState) => {
    const now = texts();
    const { available } = state;
    const held = daysHeld(available, state.days);
    let told = "";
    let near: NearestDays | null = null;
    if (held.told === "counting") told = now.rediscoverCounting;
    else if (held.told === "countFailed") told = now.rediscoverCountFailed;
    else if (held.told === "holds") {
      if (held.days > 0) told = now.rediscoverHolds(held.days, held.points);
      // The Period asked for and found empty says so itself.
      else if (state.problem?.reason !== "empty") told = now.rediscoverHoldsNothing;
      if (held.days === 0) near = held.near;
    }
    write(holds, told);
    const offer = (button: HTMLButtonElement, day: string | null | undefined, text: (day: string) => string) => {
      button.hidden = !day;
      if (day) {
        write(button, text(day));
        button.dataset.day = day;
      } else delete button.dataset.day;
    };
    offer(before, near?.before, now.rediscoverStartOn);
    offer(after, near?.after, now.rediscoverEndOn);
    nearest.hidden = !near || (!near.before && !near.after);
    // The last days with Points can be chosen once they are known, also while they are asked for again.
    for (const shortcut of shortcuts) {
      if (shortcut.dataset.shortcut === "lastDays") shortcut.disabled = available.days.length === 0;
    }
  };

  const show = (state: RediscoveringState) => {
    const before = shown;
    shown = state;
    // While the Replay plays, only it changes, at every frame: nothing else is told again.
    if (before && before.replay !== state.replay && sameBut(before, state)) {
      showReplay(state.replay);
      return;
    }
    const now = texts();
    const choosing = state.step === "choosing";
    if (choosing && !dialog.open) {
      dialog.showModal();
      from.focus();
    } else if (!choosing && dialog.open) dialog.close();
    // Only what changed: a field being typed in keeps its caret.
    if (from.value !== state.days.from) from.value = state.days.from;
    if (to.value !== state.days.to) to.value = state.days.to;
    form.toggleAttribute("aria-busy", state.asking);
    // Disabled, the focused button would drop the focus: it tells it instead, and asking twice does nothing.
    see.setAttribute("aria-disabled", String(state.asking));
    progress.hidden = !state.asking;
    if (state.asking) {
      status.textContent = now.rediscoverPreparing;
      delete status.dataset.state;
    } else if (state.problem) {
      status.textContent = now.rediscoverProblem(state.problem);
      status.dataset.state = "error";
    } else {
      status.textContent = "";
      delete status.dataset.state;
    }
    bar.hidden = state.shown === null;
    write(days, state.shown ? now.periodDays(state.shown.days.from, state.shown.days.to) : "");
    // Told with its days, as the visible text is, and as what it does.
    const change = state.shown ? now.periodChange(state.shown.days.from, state.shown.days.to) : "";
    if (change) days.setAttribute("aria-label", change);
    else days.removeAttribute("aria-label");
    showWhatDaysHold(state);
    showReplay(state.replay);
  };

  return {
    show,
    retell() {
      if (shown) show(shown);
    },
  };
}

/**
 * What the dialog tells the days chosen hold: still being counted, with no days with Points known yet; not to be
 * counted; what they hold, with the nearest days with Points when they hold none; or nothing, while they lack a day or
 * are the wrong way round.
 */
export type DaysHeld =
  | { told: "counting" }
  | { told: "countFailed" }
  | ({ told: "holds"; near: NearestDays | null } & RangeHolds)
  | { told: "nothing" };

/**
 * What the days chosen hold, as the days with Points last told tell it: those are kept, and told, while they are asked
 * for again, as at each opening of the dialog.
 */
export function daysHeld(available: AvailableDays, range: DayRange): DaysHeld {
  const known = available.status === "told" || available.days.length > 0;
  if (!known) {
    if (available.status === "asking") return { told: "counting" };
    return available.status === "failed" ? { told: "countFailed" } : { told: "nothing" };
  }
  const held = rangeHolds(available.days, range);
  if (!held) return { told: "nothing" };
  return { told: "holds", ...held, near: held.days === 0 ? nearestDaysWithPoints(available.days, range) : null };
}

/** What a key can be pressed on, as far as Space needs to know: an element finds its closest one matching a selector. */
interface Pressed {
  closest: (selectors: string) => unknown;
}

const isPressed = (target: unknown): target is Pressed =>
  typeof target === "object" && target !== null && typeof (target as Partial<Pressed>).closest === "function";

/** The controls Space is the own key of: it presses a button, or types in a field. */
const SPACE_CONTROLS = "button, input, select, textarea, a[href], [contenteditable]";
/** The Replay's track, a control Space has no use of its own on. */
const TRACK = "input.moment";

/**
 * Whether Space pressed on `target` plays or pauses the Replay: anywhere but on a control, whose own key it is, or on
 * the track, which has none, as after dragging it.
 */
export function spacePlaysOn(target: EventTarget | null): boolean {
  if (!isPressed(target)) return true;
  return Boolean(target.closest(TRACK)) || !target.closest(SPACE_CONTROLS);
}

/** Whether two states of rediscovering differ in their Replay alone. */
function sameBut(a: RediscoveringState, b: RediscoveringState): boolean {
  return (
    a.step === b.step &&
    a.days === b.days &&
    a.available === b.available &&
    a.asking === b.asking &&
    a.problem === b.problem &&
    a.shown === b.shown
  );
}
