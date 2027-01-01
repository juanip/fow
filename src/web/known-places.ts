import type { FeatureCollection, Point } from "geojson";
import type { PlaceKind } from "../shared/place-kinds.ts";
import { apiRequest } from "./api-request.ts";
import type { Language } from "./i18n/locale.ts";
import { viewQuery, type View } from "./view.ts";

export type { PlaceKind };

/** The Known Places in view, as the API gives them: each with its kind and its name in the language asked for. */
export type KnownPlaces = FeatureCollection<Point, { id: number; kind: PlaceKind; name: string }>;

/**
 * The Known Places in the view whose names the map shows at its zoom, named in `language`. Fails with a RequestFailed;
 * cancelled by `signal`, it rejects with the cancellation.
 */
export function fetchKnownPlaces(view: View, language: Language, signal: AbortSignal): Promise<KnownPlaces> {
  const params = viewQuery(view);
  params.set("lang", language);
  return apiRequest<KnownPlaces>("GET", `/api/known-places?${params.toString()}`, { signal });
}
