import type { MultiPolygon, Polygon, Position } from "geojson";
import { describe, expect, test } from "vitest";
import type { IgnoringPreview } from "../src/shared/ignoring-preview.ts";
import type { ZoneKind } from "../src/shared/zone-kind.ts";
import { fogFrom, type FogQueryResult } from "../src/web/fog.ts";
import { joiningLegs, zonesAsLeft } from "../src/web/ignoring-preview.ts";

/** A square from `west` to `east` and from `south` to `north`, in degrees. */
function square(west: number, south: number, east: number, north: number): Position[][] {
  return [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ];
}

/** The Fog Query's answer for zones, each a kind over some squares. */
function zones(...of: [ZoneKind, Position[][][]][]): FogQueryResult {
  return {
    type: "FeatureCollection",
    features: of.map(([zone, squares]) => ({
      type: "Feature",
      properties: { zone },
      geometry: { type: "MultiPolygon", coordinates: squares },
    })),
  };
}

/** A preview whose areas would show each a zone, or the Fog. */
function preview(...areas: [ZoneKind | null, Position[][]][]): IgnoringPreview {
  return {
    points: 3,
    changesTheMap: areas.length > 0,
    areas: {
      type: "FeatureCollection",
      features: areas.map(([zone, coordinates]) => ({
        type: "Feature",
        properties: { zone },
        geometry: { type: "Polygon", coordinates },
      })),
    },
    legs: { type: "FeatureCollection", features: [] },
    fogReturnsSquareMeters: 0,
    knownPlacesLost: [],
  };
}

/** Whether `spot` lies inside a polygon, holes left out. */
function inside(spot: Position, polygon: Position[][]): boolean {
  const within = (ring: Position[]) => {
    const [x = 0, y = 0] = spot;
    let crossed = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi = 0, yi = 0] = ring[i] ?? [];
      const [xj = 0, yj = 0] = ring[j] ?? [];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) crossed = !crossed;
    }
    return crossed;
  };
  const [outer, ...holes] = polygon;
  return outer !== undefined && within(outer) && !holes.some(within);
}

const polygonsOf = (geometry: Polygon | MultiPolygon) =>
  geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;

/** What the map shows at `spot` for these zones: the most certain zone there, or the Fog. */
function shownAt(result: FogQueryResult, spot: Position): ZoneKind | "fog" {
  if (polygonsOf(fogFrom(result).geometry).some((polygon) => inside(spot, polygon))) return "fog";
  const kinds: ZoneKind[] = ["explored", "inferred", "transit"];
  return (
    kinds.find((kind) =>
      result.features.some(
        (feature) => feature.properties.zone === kind && polygonsOf(feature.geometry).some((polygon) => inside(spot, polygon)),
      ),
    ) ?? "fog"
  );
}

const WEST_HALF = [-58.395, -34.6];
const EAST_HALF = [-58.385, -34.6];
const FARTHER_EAST = [-58.37, -34.6];

describe("The map as ignoring would leave it", () => {
  test("shows the Fog back where it would return, and the rest as it is", () => {
    const explored = zones(["explored", [square(-58.4, -34.61, -58.38, -34.59)]]);

    const left = zonesAsLeft(explored, preview([null, square(-58.39, -34.62, -58.37, -34.58)]));

    expect(shownAt(left, WEST_HALF)).toBe("explored");
    expect(shownAt(left, EAST_HALF)).toBe("fog");
  });

  test("shows the zone a Leg joining what is left would clear where there was Fog", () => {
    const explored = zones(["explored", [square(-58.4, -34.61, -58.39, -34.59)]]);
    expect(shownAt(explored, FARTHER_EAST)).toBe("fog");

    const left = zonesAsLeft(explored, preview(["explored", square(-58.375, -34.605, -58.365, -34.595)]));

    expect(shownAt(left, WEST_HALF)).toBe("explored");
    expect(shownAt(left, FARTHER_EAST)).toBe("explored");
  });

  test("shows a less certain zone where it would replace a more certain one", () => {
    const mixed: FogQueryResult = {
      ...zones(["explored", [square(-58.4, -34.61, -58.38, -34.59)]], ["inferred", [square(-58.38, -34.61, -58.36, -34.59)]]),
      // As the Fog Query tells it once there is Inferred Zone: the zones together.
      outline: { type: "Polygon", coordinates: square(-58.4, -34.61, -58.36, -34.59) },
    };

    const left = zonesAsLeft(mixed, preview(["inferred", square(-58.39, -34.61, -58.38, -34.59)]));

    expect(shownAt(left, WEST_HALF)).toBe("explored");
    expect(shownAt(left, EAST_HALF)).toBe("inferred");
    expect(shownAt(left, FARTHER_EAST)).toBe("inferred");
  });

  test("is the map as it is when ignoring changes nothing on it", () => {
    const explored = zones(["explored", [square(-58.4, -34.61, -58.38, -34.59)]]);

    expect(zonesAsLeft(explored, preview())).toBe(explored);
  });
});

describe("The Legs joining what is left", () => {
  /** A preview with Legs from the spot towards the east, as long as `meters` each. */
  function withLegsEast(...meters: number[]): IgnoringPreview {
    // At the equator a degree of longitude is about 111.2 km on the globe.
    const degreesPerMeter = 1 / 111_195;
    return {
      ...preview(),
      legs: {
        type: "FeatureCollection",
        features: meters.map((length) => ({
          type: "Feature",
          properties: { zone: "explored" },
          geometry: {
            type: "LineString",
            coordinates: [
              [10, 0],
              [10 + length * degreesPerMeter, 0],
            ],
          },
        })),
      },
    };
  }

  test("are told with their length on the globe", () => {
    const legs = joiningLegs(withLegsEast(867, 2400));

    expect(legs.features.map((leg) => Math.round(leg.properties.meters))).toEqual([867, 2400]);
  });

  test("leave out those shorter than 150 m, being noise", () => {
    const legs = joiningLegs(withLegsEast(149, 151, 40));

    expect(legs.features.map((leg) => Math.round(leg.properties.meters))).toEqual([151]);
  });
});
