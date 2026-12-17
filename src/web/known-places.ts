import type { FeatureCollection, Point } from "geojson";
import type { Language } from "./i18n/locale.ts";
import { viewQuery, type View } from "./view.ts";

/** The kinds of place the Gazetteer knows, from the largest to the smallest. */
export type PlaceKind = "city" | "town" | "village" | "neighbourhood";

/** The Known Places in view, as the API gives them: each with its kind and its name in the language asked for. */
export type KnownPlaces = FeatureCollection<Point, { id: number; kind: PlaceKind; name: string }>;

/** The Known Places in the view whose names the map shows at its zoom, named in `language`. */
export async function fetchKnownPlaces(view: View, language: Language, signal: AbortSignal): Promise<KnownPlaces> {
  const params = viewQuery(view);
  params.set("lang", language);
  const response = await fetch(`/api/known-places?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`Asking for the Known Places failed: ${String(response.status)}`);
  return (await response.json()) as KnownPlaces;
}
