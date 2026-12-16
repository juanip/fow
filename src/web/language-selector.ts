import { LANGUAGES, type Language } from "./i18n/locale.ts";
import { LANGUAGE_NAMES } from "./i18n/texts.ts";

/** Offers the languages the interface speaks, each by its own name, with `chosen` selected; `onChoose` gets a new one. */
export function setUpLanguageSelector(
  select: HTMLSelectElement,
  chosen: Language,
  onChoose: (language: Language) => void,
): void {
  select.replaceChildren(
    ...LANGUAGES.map((language) => {
      const option = document.createElement("option");
      option.value = language;
      option.lang = language;
      option.textContent = LANGUAGE_NAMES[language];
      return option;
    }),
  );
  select.value = chosen;
  select.addEventListener("change", () => {
    const language = LANGUAGES.find((candidate) => candidate === select.value);
    if (language) onChoose(language);
  });
}
