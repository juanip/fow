/** The kinds of place the Gazetteer knows, from the largest to the smallest. */
export const PLACE_KINDS = ["city", "town", "village", "neighbourhood"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/**
 * From which zoom level the map shows the names of each kind of place: the lower kinds are dropped as it zooms out, as
 * base maps do.
 */
const KIND_MIN_ZOOM: Record<PlaceKind, number> = { city: 0, town: 7, village: 10, neighbourhood: 12 };

/** The kinds of place whose names the map shows at a zoom level. */
export const kindsShownAt = (zoom: number): PlaceKind[] => PLACE_KINDS.filter((kind) => zoom >= KIND_MIN_ZOOM[kind]);

/** The most names of Known Places the map is given at once. */
export const MAX_PLACES_LISTED = 1_000;
