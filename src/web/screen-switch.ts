import type { Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";
import { pendingMark } from "./pending-mark.ts";

/** What the Settings panel shows of keeping the screen on. */
export interface ScreenValues {
  keepScreenOn: boolean;
}

/** The switch that keeps the screen on, wired. */
export interface ScreenSwitch {
  /** Shows the switch as it is pending, or in force, and lets it be turned unless changes are being applied. */
  show(state: PendingState<ScreenValues>): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires the screen's section: turning its switch makes keeping the screen on a Pending Change, told to `pending`, and a
 * changed switch shows its value in force and its new one, with a button that undoes that change. Where the browser
 * can't keep the screen on (`available` false), the switch stays disabled, and says why in place of what it does; and
 * elsewhere, until `show` gives it the value in force.
 */
export function setUpScreenSwitch(
  section: HTMLElement,
  texts: () => Texts,
  available: boolean,
  pending: Pick<PendingChanges<ScreenValues>, "change" | "undo">,
): ScreenSwitch {
  const input = section.querySelector("input");
  const label = section.querySelector("label");
  const hint = section.querySelector<HTMLElement>(".hint");
  const unavailable = section.querySelector<HTMLElement>(".unavailable");
  if (!input || !label || !hint || !unavailable) {
    throw new Error("The screen's section is missing its switch or what it says");
  }
  if (!available) {
    // Why it can't be used takes the place of what it does, also for a screen reader.
    hint.hidden = true;
    unavailable.hidden = false;
    input.setAttribute("aria-describedby", unavailable.id);
  }
  const mark = pendingMark(() => {
    pending.undo("keepScreenOn");
  }, input);
  label.after(mark.element);
  input.addEventListener("change", () => {
    pending.change("keepScreenOn", input.checked);
  });

  let shown: PendingState<ScreenValues> | undefined;

  const show = (state: PendingState<ScreenValues>) => {
    shown = state;
    const now = texts();
    const inForce = state.inForce.keepScreenOn;
    if (!available || inForce === undefined) return;
    const changed = state.changes.keepScreenOn;
    input.checked = changed ?? inForce;
    input.disabled = state.applying;
    mark.show(
      changed === undefined
        ? undefined
        : { name: now.keepScreenOn, from: now.switchValue(inForce), to: now.switchValue(changed) },
      now,
      state.applying,
    );
  };

  return {
    show,
    retell() {
      if (shown) show(shown);
    },
  };
}
