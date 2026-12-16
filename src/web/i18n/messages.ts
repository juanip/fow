import type { Import, ImportFailure } from "../imports.ts";
import type { Locale } from "./locale.ts";
import type { ConceptNames } from "./thematic-names.ts";

/**
 * Every text of the interface in one language, other than the names of domain concepts (see `ConceptNames`).
 *
 * The page binds its elements to these texts by key (see `page-texts.ts`). Texts marked rich may set words in
 * `*emphasis*` and `` `code` ``.
 */
export interface Messages {
  /** The cartouche's subtitle, under the app's name. */
  subtitle: string;
  compassLabel: string;
  compassTitle: string;
  /** The flaps that open the panels, as a whole. */
  panels: string;
  close: string;

  guideHeading: string;
  guideIntro: string;
  /** Rich. */
  guideSteps: string[];

  importHint: string;
  /** `sent` is the part of the file sent so far, from 0 to 1. */
  importReading: (sent: number) => string;
  /** While the server works the Points into the History. */
  importDrawing: string;
  importFailure: (failure: ImportFailure) => string;
  /** The summary of an Import just done. */
  importSummary: (imported: Import) => string;
  /** How the list of Imports describes one. */
  importDetails: (imported: Import) => string;

  importsHeading: string;
  importsEmpty: string;
  languageHeading: string;

  /** MapLibre's own texts, by its keys. */
  mapControls: Record<
    | "Map.Title"
    | "NavigationControl.ZoomIn"
    | "NavigationControl.ZoomOut"
    | "AttributionControl.ToggleAttribution"
    | "AttributionControl.MapFeedback",
    string
  >;
}

/** One language's catalogue: its terms for the domain concepts, and its messages in a locale under some names. */
export interface Catalogue {
  /** The language's own name, as the language selector offers it. */
  name: string;
  concepts: ConceptNames;
  /** The messages for `locale`, calling the concepts by `names` (their Thematic Names). */
  messages(locale: Locale, names: ConceptNames): Messages;
}

/** Counts in `locale`'s numerals, with the singular for exactly one. */
export const counter =
  (locale: Locale) =>
  (value: number, one: string, many: string): string =>
    `${value.toLocaleString(locale)} ${value === 1 ? one : many}`;

/** A part from 0 to 1 as a percentage in whole percents, rounded down, in `locale`'s way. */
export const percent = (locale: Locale, part: number): string =>
  // Nudged, so that a part such as 0.29, a hair under it in binary, isn't rounded down a whole percent.
  new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.floor(part * 100 + 1e-9) / 100);
