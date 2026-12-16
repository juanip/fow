import { en } from "./en.ts";
import { es } from "./es.ts";
import { languageOf, type Language, type Locale } from "./locale.ts";
import type { Catalogue, Messages } from "./messages.ts";
import { CONCEPTS, thematicName, type ConceptNames, type DomainNames, type ThematicNames } from "./thematic-names.ts";

/** The message catalogues, one per language the interface speaks. */
const CATALOGUES: Record<Language, Catalogue> = { es, en };

/** The domain's own terms for the concepts, from the catalogues. */
const DOMAIN_NAMES: DomainNames = { es: es.concepts, en: en.concepts };

/** The interface's texts in one locale: the messages, and the concepts under their Thematic Names. */
export type Texts = Messages & ConceptNames & { locale: Locale };

/** The interface's texts for `locale`, with the concepts named as the Skin's Thematic Names say. */
export function textsFor(locale: Locale, skinNames: ThematicNames): Texts {
  const names = Object.fromEntries(
    CONCEPTS.map((concept) => [concept, thematicName(concept, locale, skinNames, DOMAIN_NAMES)]),
  ) as ConceptNames;
  return { ...CATALOGUES[languageOf(locale)].messages(locale, names), ...names, locale };
}

/** Each language's own name, for the language selector. */
export const LANGUAGE_NAMES = Object.fromEntries(
  Object.entries(CATALOGUES).map(([language, catalogue]) => [language, catalogue.name]),
) as Record<Language, string>;
