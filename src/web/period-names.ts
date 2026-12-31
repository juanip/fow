import type { Feature, FeatureCollection, Point } from "geojson";
import { knownAt, type Period, type PeriodPlace } from "../shared/period.ts";
import { kindsShownAt, MAX_PLACES_LISTED, type PlaceKind } from "../shared/place-kinds.ts";
import type { View } from "./view.ts";

/** The names of Known Places, as the map takes them: each place with its kind and its name in one language. */
export type PlaceNames = FeatureCollection<Point, { id: number; kind: PlaceKind; name: string }>;

/** The names of the Known Places a Period makes, as the Replay goes through it. */
export interface PeriodNames {
  /**
   * The names the map shows at a moment of the Replay (as `PeriodFog.zonesAt` takes it) with the map as it is in `view`:
   * those of the places known by then, as the full map shows them: only the kinds its zoom level shows, those in view
   * or within half its size of it (so that panning the map doesn't change them at every step), and at most as many as it
   * is given at once, the larger kinds first. Going back to an earlier moment drops the
   * places known later. The Period's last Point's index, or more, shows all of them.
   *
   * While what shows stays as it was, it answers the same names again, the very same object: the map needn't take
   * them in again.
   */
  at(moment: number, view: View): PlaceNames;
  /**
   * The same places, known at the same moments, with the names `told` gives them (by the place's id): those of the
   * Period asked for again in another language. A place `told` doesn't have keeps its name.
   */
  named(told: readonly PeriodPlace[]): PeriodNames;
}

/** How much of the view's size, on each side, the places beyond it still have their names given. */
const VIEW_MARGIN = 0.5;

/**
 * The names of the Known Places of a Period, in the order the API gives them (the larger kinds first, the most
 * populated first within a kind), each known from the moment `knownAt` tells.
 */
export function periodNames(places: readonly PeriodPlace[], period: Pick<Period, "legs">): PeriodNames {
  const moments = Float64Array.from(places, (place) => knownAt(period, place));
  const features = places.map(
    (place): Feature<Point, { id: number; kind: PlaceKind; name: string }> => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [place.lon, place.lat] },
      properties: { id: place.id, kind: place.kind, name: place.name },
    }),
  );
  let shown: PlaceNames = { type: "FeatureCollection", features: [] };
  const margin = (from: number, to: number) => (to - from) * VIEW_MARGIN;

  return {
    at(moment, view) {
      const kinds = new Set(kindsShownAt(view.zoom));
      const west = view.west - margin(view.west, view.east);
      const east = view.east + margin(view.west, view.east);
      const south = view.south - margin(view.south, view.north);
      const north = view.north + margin(view.south, view.north);
      const now: PlaceNames["features"] = [];
      for (let index = 0; index < places.length && now.length < MAX_PLACES_LISTED; index++) {
        const place = places[index];
        const feature = features[index];
        if (
          place &&
          feature &&
          (moments[index] ?? Infinity) <= moment &&
          kinds.has(place.kind) &&
          place.lon >= west &&
          place.lon <= east &&
          place.lat >= south &&
          place.lat <= north
        ) {
          now.push(feature);
        }
      }
      const same = now.length === shown.features.length && now.every((feature, index) => feature === shown.features[index]);
      if (!same) shown = { type: "FeatureCollection", features: now };
      return shown;
    },
    named(told) {
      const names = new Map(told.map((place) => [place.id, place.name]));
      return periodNames(
        places.map((place) => ({ ...place, name: names.get(place.id) ?? place.name })),
        period,
      );
    },
  };
}
