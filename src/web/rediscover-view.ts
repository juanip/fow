import type { Texts } from "./i18n/texts.ts";
import type { Rediscovering, RediscoveringState, ReplayState } from "./rediscovering.ts";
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
 * Wires the dialog choosing a Period's days (`dialog`: its close button, `button.close`, its first and last day,
 * `input[name=from]` and `input[name=to]`, what it is doing or why the days can't be shown, `.status`, a `progress`
 * while preparing them, and its button showing them, the form's submit button) and the bar at the map's foot while a
 * Period is shown (`bar`: the Period's days, `.days`, the Replay's clock, `.clock` with its `.day` and its `.time`, the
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
  const days = part(bar, ".days", HTMLElement);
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
  part(bar, "button.leave", HTMLButtonElement).addEventListener("click", onLeave);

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
    // Space on a control is the control's own: it presses a button, or types in a field.
    if (event.target instanceof Element && event.target.closest("button, input, select, textarea, a[href], [contenteditable]"))
      return;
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
    see.disabled = state.asking;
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
    showReplay(state.replay);
  };

  return {
    show,
    retell() {
      if (shown) show(shown);
    },
  };
}

/** Whether two states of rediscovering differ in their Replay alone. */
function sameBut(a: RediscoveringState, b: RediscoveringState): boolean {
  return a.step === b.step && a.days === b.days && a.asking === b.asking && a.problem === b.problem && a.shown === b.shown;
}
