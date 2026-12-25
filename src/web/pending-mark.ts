import type { Texts } from "./i18n/texts.ts";

/** What a Pending Change's mark tells: the value's name, and its value in force and the one changed to, as told. */
export interface Marked {
  /** The value's name, as its control is labelled. */
  name: string;
  /** Its value in force, told as its kind tells it. */
  from: string;
  /** The value it was changed to, told the same way. */
  to: string;
}

/** A Pending Change's mark, beside the control of its value. */
export interface PendingMark {
  /** The mark, to be put beside its value's control. */
  readonly element: HTMLElement;
  /** Shows the Pending Change, or hides the mark while there is none; its button is locked while `locked`. */
  show(marked: Marked | undefined, texts: Texts, locked: boolean): void;
}

/**
 * Builds a mark that tells a value's Pending Change, its value in force and the one changed to, with a button that
 * undoes only that change: `undo` is called, and the focus goes to `focusAfter`, since the button goes away with the
 * change, rather than being lost.
 */
export function pendingMark(undo: () => void, focusAfter: HTMLElement): PendingMark {
  const element = document.createElement("div");
  element.className = "pending-mark";
  element.hidden = true;
  const change = document.createElement("span");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "undo";
  element.append(change, button);
  button.addEventListener("click", () => {
    undo();
    focusAfter.focus();
  });
  return {
    element,
    show(marked, texts, locked) {
      element.hidden = marked === undefined;
      if (!marked) return;
      change.textContent = texts.pendingChange(marked.from, marked.to);
      button.textContent = texts.undoChange;
      button.setAttribute("aria-label", texts.undoChangeLabel(marked.name, marked.from));
      button.disabled = locked;
    },
  };
}
