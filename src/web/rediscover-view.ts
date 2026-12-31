import type { Texts } from "./i18n/texts.ts";
import type { Rediscovering, RediscoveringState, ReplayState } from "./rediscovering.ts";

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
 * `button.play`) to `mode`. Escape closes the dialog as its close button does; Space plays or pauses the Replay, unless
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

  /** Shows the Replay's moment: its clock, and whether it plays. */
  const showReplay = (replay: ReplayState | null) => {
    const now = texts();
    write(clockDay, replay ? now.replayClockDay(replay.clock.time, replay.clock.timeZone) : "");
    write(clockTime, replay ? now.replayClockTime(replay.clock.time, replay.clock.timeZone) : "");
    const playing = replay?.playing ?? false;
    play.toggleAttribute("data-playing", playing);
    const label = playing ? now.replayPause : now.replayPlay;
    if (play.getAttribute("aria-label") !== label) play.setAttribute("aria-label", label);
  };

  let shown: RediscoveringState | null = null;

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
