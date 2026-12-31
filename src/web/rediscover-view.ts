import type { Texts } from "./i18n/texts.ts";
import type { Rediscovering, RediscoveringState } from "./rediscovering.ts";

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
 * Period is shown (`bar`: the Period's days, `.days`, and the way back to the full map, `button.leave`, which calls
 * `onLeave`) to `mode`. Escape closes the dialog as its close button does. It speaks with the texts `texts` gives at
 * each moment.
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

  let shown: RediscoveringState | null = null;

  const show = (state: RediscoveringState) => {
    shown = state;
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
    days.textContent = state.shown ? now.periodDays(state.shown.days.from, state.shown.days.to) : "";
  };

  return {
    show,
    retell() {
      if (shown) show(shown);
    },
  };
}
