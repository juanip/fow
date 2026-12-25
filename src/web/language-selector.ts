import { LANGUAGES, type Language } from "./i18n/locale.ts";
import { LANGUAGE_NAMES, type Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";
import { pendingMark } from "./pending-mark.ts";

/** What the Settings panel shows of the interface's language. */
export interface LanguageValues {
  language: Language;
}

/** The language selector, wired. */
export interface LanguageSelector {
  /** Shows the language as it is pending, or in force, and lets it be changed unless changes are being applied. */
  show(state: PendingState<LanguageValues>): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * Offers the languages the interface speaks, each by its own name. Choosing one makes it a Pending Change, told to
 * `pending`, and a changed language shows the language in force and the new one, with a button that undoes that change.
 * The selector stays disabled until `show` gives it the language in force.
 */
export function setUpLanguageSelector(
  select: HTMLSelectElement,
  texts: () => Texts,
  pending: Pick<PendingChanges<LanguageValues>, "change" | "undo">,
): LanguageSelector {
  select.replaceChildren(
    ...LANGUAGES.map((language) => {
      const option = document.createElement("option");
      option.value = language;
      option.lang = language;
      option.textContent = LANGUAGE_NAMES[language];
      return option;
    }),
  );
  select.disabled = true;
  const mark = pendingMark(() => {
    pending.undo("language");
  }, select);
  select.after(mark.element);
  select.addEventListener("change", () => {
    const language = LANGUAGES.find((candidate) => candidate === select.value);
    if (language) pending.change("language", language);
  });

  let shown: PendingState<LanguageValues> | undefined;

  const show = (state: PendingState<LanguageValues>) => {
    shown = state;
    const now = texts();
    const inForce = state.inForce.language;
    if (inForce === undefined) return;
    const changed = state.changes.language;
    select.value = changed ?? inForce;
    select.disabled = state.applying;
    mark.show(
      changed === undefined
        ? undefined
        : { name: now.languageHeading, from: now.languageNames[inForce], to: now.languageNames[changed] },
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
