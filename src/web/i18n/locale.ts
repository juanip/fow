/** The languages the interface speaks. */
export const LANGUAGES = ["es", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

/** The interface's language until the user chooses another. */
export const DEFAULT_LANGUAGE: Language = "es";

/** A language, or a regional variant of one (`es-AR`, `en-US`). */
export type Locale = Language | `${Language}-${string}`;

/** The language a locale is a variant of. */
export function languageOf(locale: Locale): Language {
  return locale.split("-")[0] as Language;
}

/** The language chosen on this device, as browser storage keeps it: the default if none was, or it isn't one. */
export function chosenLanguage(stored: string | null): Language {
  return LANGUAGES.find((language) => language === stored) ?? DEFAULT_LANGUAGE;
}

/**
 * The locale the interface asks for in `language`: the browser's first preferred one that is a variant of it (so a
 * browser set to `es-AR` gets the Argentine wording), or the language itself.
 */
export function localeFor(language: Language, preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const locale = parsed(tag);
    if (locale?.language === language) return locale.region ? `${language}-${locale.region}` : language;
  }
  return language;
}

function parsed(tag: string): Intl.Locale | undefined {
  try {
    return new Intl.Locale(tag);
  } catch {
    return undefined;
  }
}
