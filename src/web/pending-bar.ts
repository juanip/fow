import type { Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";

/** The bar that applies or discards the Pending Changes, wired. */
export interface PendingBar<V> {
  /** Shows the Pending Changes as they stand. */
  show(state: PendingState<V>): void;
  /** Tells everything again, in the texts in use now, also to a screen reader: what is pending, applied or failed. */
  retell(): void;
}

/**
 * Wires the bar at the foot of the Settings panel (`bar`, with a `p.told`, a `button.apply` and a `button.discard`)
 * and the live region that tells its changes of state (`live`). The bar shows only while something is pending, being
 * applied, or has failed: its apply button tells how many changes there are, and its discard button drops them all,
 * as well as a failure told. While they are applied, it tells so, and that the map is redrawn when `redraws` says
 * their changes do; once they failed, why, as `reasonOf` tells each store's failure. When the bar's buttons are locked or
 * go away with the focus on one, the focus goes to the bar, or to `focusWhenGone`, rather than being lost.
 */
export function setUpPendingBar<V>(
  bar: HTMLElement,
  live: HTMLElement,
  texts: () => Texts,
  pending: Pick<PendingChanges<V>, "apply" | "discard">,
  options: {
    redraws: (changes: Partial<V>) => boolean;
    reasonOf: (failure: unknown, texts: Texts) => string;
    focusWhenGone: HTMLElement;
  },
): PendingBar<V> {
  const told = bar.querySelector("p.told");
  const apply = bar.querySelector<HTMLButtonElement>("button.apply");
  const discard = bar.querySelector<HTMLButtonElement>("button.discard");
  if (!told || !apply || !discard) throw new Error("The bar of the Pending Changes is missing its parts");
  const { focusWhenGone } = options;

  apply.addEventListener("click", () => {
    void pending.apply();
  });
  discard.addEventListener("click", () => {
    pending.discard();
  });

  let shown: PendingState<V> | undefined;

  const count = (state: PendingState<V>) => Object.keys(state.changes).length;

  /** What the bar tells of the Pending Changes as they stand: that the map is redrawn, or why they failed. */
  const telling = (state: PendingState<V>, now: Texts): string => {
    if (state.applying) return options.redraws(state.changes) ? now.redrawing : now.applyingChanges;
    return state.failures.map((failure) => options.reasonOf(failure, now)).join(" ");
  };

  /** What a screen reader is told of the Pending Changes as they stand, when it is told anew. */
  const standing = (state: PendingState<V>, now: Texts): string =>
    state.applying || state.failures.length > 0 ? telling(state, now) : count(state) > 0 ? now.changesPending(count(state)) : "";

  /** What a screen reader is told of going from `before` to `state`, if anything. */
  const news = (before: PendingState<V> | undefined, state: PendingState<V>, now: Texts): string | undefined => {
    if (state.applying && !before?.applying) return telling(state, now);
    if (!state.applying && before?.applying) return state.failures.length > 0 ? telling(state, now) : now.changesApplied;
    if (count(state) !== (before ? count(before) : 0)) return now.changesPending(count(state));
    return undefined;
  };

  const show = (state: PendingState<V>) => {
    const before = shown;
    shown = state;
    const now = texts();
    const changes = count(state);
    const focused = bar.contains(document.activeElement);
    bar.hidden = changes === 0 && !state.applying && state.failures.length === 0;
    bar.setAttribute("aria-busy", String(state.applying));
    told.textContent = telling(state, now);
    if (!state.applying && state.failures.length > 0) told.setAttribute("data-state", "error");
    else told.removeAttribute("data-state");
    apply.hidden = changes === 0;
    apply.textContent = now.applyChanges(changes);
    apply.disabled = state.applying;
    discard.textContent = now.discardChanges;
    discard.disabled = state.applying;
    if (focused && bar.hidden) focusWhenGone.focus();
    else if (focused && (apply.disabled || apply.hidden) && document.activeElement !== discard) bar.focus();
    const toldLive = news(before, state, now);
    if (toldLive !== undefined) live.textContent = toldLive;
  };

  return {
    show,
    retell() {
      if (!shown) return;
      show(shown);
      // Emptied first, so that a screen reader tells it even if it reads as it did.
      const telling = standing(shown, texts());
      live.textContent = "";
      setTimeout(() => {
        live.textContent = telling;
      }, 100);
    },
  };
}
