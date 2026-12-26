import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon } from "geojson";
import type { ZoneKind } from "./zone-kind.ts";

/** A Known Place, by its id as the map's Known Places tell it, its name in the language asked for, and its kind. */
export interface LostKnownPlace {
  id: number;
  name: string;
  kind: "city" | "town" | "village" | "neighbourhood";
}

/**
 * What ignoring the Points of a choice would do to the map, as the API tells it before doing it. Its geometries are
 * the zones as stored: the map grows and merges them for the zoom, so seen from far it may show them slightly otherwise.
 */
export interface IgnoringPreview {
  /** How many Points the choice holds: as many as ignoring them takes. */
  points: number;
  /** Whether ignoring them would change what the map shows anywhere. */
  changesTheMap: boolean;
  /** The areas whose zone would change, each with the zone it would show then: none where the Fog would return. */
  areas: FeatureCollection<Polygon | MultiPolygon, { zone: ZoneKind | null }>;
  /**
   * The Legs and Inferred Legs that would join the Points left, each with the zone it clears: a Leg clears Explored
   * Zone, or Transit Zone if it is faster than the Exploration Speed; an Inferred Leg, Inferred Zone.
   */
  legs: FeatureCollection<LineString | MultiLineString, { zone: ZoneKind }>;
  /** Over how many square meters the Fog would return: the areas that would show no zone. */
  fogReturnsSquareMeters: number;
  /** The Known Places that would no longer be known, the larger kinds and the most populated first. */
  knownPlacesLost: LostKnownPlace[];
}
