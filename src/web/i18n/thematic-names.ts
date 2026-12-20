import { languageOf, type Language, type Locale } from "./locale.ts";

/** The domain concepts a Skin can give a Thematic Name. */
export const CONCEPTS = ["journal", "settings", "import", "liveExploration"] as const;
export type Concept = (typeof CONCEPTS)[number];

/** A name for each concept. */
export type ConceptNames = Record<Concept, string>;

/**
 * A Skin's Thematic Names, by locale key: a regional variant (`es-AR`), a language (`es`), or `default` for any
 * language. Each key may name only some concepts.
 */
export type ThematicNames = Partial<Record<Locale | "default", Partial<ConceptNames>>>;

/** The domain's own terms: every concept in each base language, and possibly some in a regional variant. */
export type DomainNames = Record<Language, ConceptNames> & Partial<Record<Locale, Partial<ConceptNames>>>;

/**
 * What the interface calls `concept` in `locale`: the Skin's name for the regional variant, then for its language, then
 * the Skin's default, then the domain's term for the regional variant, then for the language.
 */
export function thematicName(concept: Concept, locale: Locale, skin: ThematicNames, domain: DomainNames): string {
  const language = languageOf(locale);
  const keys: Locale[] = locale === language ? [language] : [locale, language];
  const candidates = [...keys.map((key) => skin[key]), skin.default, domain[locale]];
  return candidates.map((names) => names?.[concept]).find((name) => name !== undefined) ?? domain[language][concept];
}
