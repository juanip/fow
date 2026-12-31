import type { FeatureCollection } from "geojson";
import type * as maplibregl from "maplibre-gl";
import type { LayerSpecification } from "maplibre-gl";
import { describe, expect, test } from "vitest";
import type { IgnoringPreview } from "../src/shared/ignoring-preview.ts";
import type { FogQueryResult } from "../src/web/fog.ts";
import type { Print } from "../src/web/footprints.ts";
import {
  ageFootprints,
  markerAt,
  showCurrentPosition,
  showEditCircle,
  showIgnoringPreview,
  showFootprints,
  showZones,
  styleFor,
} from "../src/web/map-layers.ts";
import { DEFAULT_SKIN } from "../src/web/skins/index.ts";
import type { Skin } from "../src/web/skins/skin.ts";

/** A Fog Query's answer with an Explored Zone, so that some street names show. */
const zones: FogQueryResult = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { zone: "explored" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [[[[-58.39, -34.61], [-58.37, -34.61], [-58.37, -34.59], [-58.39, -34.59], [-58.39, -34.61]]]],
      },
    },
  ],
};

/** The layers whose filter `showZones` changes, as a map that only records what it is asked. */
function layersFilteredByShowZones(): string[] {
  const filtered: string[] = [];
  const map = {
    getSource: () => ({ setData: () => Promise.resolve() }),
    setFilter: (layer: string) => {
      filtered.push(layer);
    },
  };
  showZones(map as unknown as maplibregl.Map, zones);
  return filtered;
}

describe("showing the zones a Fog Query found", () => {
  // MapLibre parses again every tile of a source when a filter of one of its layers changes. The base map's tiles are
  // the heaviest the map has, and the zones change after every move of the map: on a phone, parsing them all again
  // each time makes the map stutter.
  test("leaves the base map's tiles alone: the layers it filters have a source of their own", () => {
    const { layers } = styleFor(DEFAULT_SKIN, "es");
    const sourceOf = (layer: LayerSpecification | undefined) => (layer && "source" in layer ? layer.source : undefined);
    const sourceOfLayer = (id: string) => sourceOf(layers.find((layer) => layer.id === id));

    const filtered = layersFilteredByShowZones();

    expect(filtered).not.toEqual([]);
    for (const id of filtered) {
      const sharing = layers.filter((layer) => layer.id !== id && sourceOf(layer) === sourceOfLayer(id));
      expect(sharing.map((layer) => layer.id)).toEqual([]);
    }
  });
});

/** What the map's sources were given, by source, as a map that only records what it is asked. */
function recordingMap(): { map: maplibregl.Map; data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const map = {
    getSource: (id: string) => ({
      setData: (value: unknown) => {
        data.set(id, value);
        return Promise.resolve();
      },
    }),
    removeFeatureState: () => undefined,
  };
  return { map: map as unknown as maplibregl.Map, data };
}

/** A layer of the style, by its id, and the source it draws. */
function layerOf(id: string, skin: Skin = DEFAULT_SKIN): { layer: LayerSpecification | undefined; source: string | undefined } {
  const layer = styleFor(skin, "es").layers.find((each) => each.id === id);
  return { layer, source: layer && "source" in layer ? layer.source : undefined };
}

/** The ids of the style's layers, from the bottom up. */
const layerIds = (skin: Skin = DEFAULT_SKIN) => styleFor(skin, "es").layers.map((layer) => layer.id);

/** The Current Position's layer, and the source it draws. */
const currentPositionLayer = () => layerOf("current-position");

const here = { lat: -34.6037, lon: -58.3816 };

describe("the Current Position", () => {
  // A marker of the page, over the map, makes the map stutter while it moves on a phone: the map draws it itself.
  test("is drawn by the map, above everything but the Explorer's Name, facing the explorer's heading", () => {
    const { sources } = styleFor(DEFAULT_SKIN, "es");
    const { source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 135, stance: "standing", name: "", following: false });

    expect(layerIds().slice(-2)).toEqual(["current-position", "explorer-name"]);
    expect(source && sources[source]?.type).toBe("geojson");
    expect(source && data.get(source)).toEqual({
      type: "Feature",
      properties: { heading: 135, stance: "standing", name: "", following: false },
      geometry: { type: "Point", coordinates: [-58.3816, -34.6037] },
    });
  });

  test("faces north while the heading is unknown", () => {
    const { source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: null, stance: "standing", name: "", following: false });

    expect(source && data.get(source)).toMatchObject({ properties: { heading: 0 } });
  });

  // The heading is a direction on the ground: the marker turns and tilts with the map, like everything drawn on it.
  test("is turned to its heading on the map, not on the screen", () => {
    const { layer } = currentPositionLayer();

    expect(layer?.type).toBe("symbol");
    expect(layer?.type === "symbol" && layer.layout).toMatchObject({
      "icon-rotate": ["get", "heading"],
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
    });
  });

  test("is drawn nowhere once it is lost", () => {
    const { source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 135, stance: "standing", name: "", following: false });
    showCurrentPosition(map, null);

    expect(source && data.get(source)).toEqual({ type: "FeatureCollection", features: [] });
  });
});

describe("the marker's feet", () => {
  test("are drawn in the stance the explorer's walk puts them in", () => {
    const { layer, source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 0, stance: "leftAhead", name: "", following: false });

    expect(source && data.get(source)).toMatchObject({ properties: { stance: "leftAhead" } });
    expect(layer?.type === "symbol" && layer.layout?.["icon-image"]).toEqual([
      "concat",
      "current-position-",
      ["get", "stance"],
    ]);
  });
});

describe("the Explorer's Name", () => {
  test("is written beside the Current Position, above it, upright on the screen and on the Skin's ribbon", () => {
    const { layer, source } = layerOf("explorer-name");
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 135, stance: "standing", name: "Ana", following: false });

    expect(source).toBe(currentPositionLayer().source);
    expect(source && data.get(source)).toMatchObject({ properties: { name: "Ana" } });
    expect(layer?.type).toBe("symbol");
    expect(layer?.type === "symbol" && layer.layout).toMatchObject({
      "text-field": ["get", "name"],
      "text-anchor": "left",
      "text-rotation-alignment": "viewport",
      "icon-text-fit": "both",
      "icon-rotation-alignment": "viewport",
    });
  });

  test("shows no ribbon while it is empty", () => {
    const { layer } = layerOf("explorer-name");

    expect(layer?.type === "symbol" && layer.filter).toEqual(["!=", ["get", "name"], ""]);
  });

  test("is shown nowhere by a Skin that doesn't show it", () => {
    const skin: Skin = { ...DEFAULT_SKIN, explorerName: null };

    expect(layerIds(skin)).not.toContain("explorer-name");
    expect(layerIds(skin).at(-1)).toBe("current-position");
  });
});

// The Replay's marker fades out and in where it jumps: the Skin's marker, its ribbon and its name, all together.
describe("the marker fading", () => {
  const OPACITY = ["coalesce", ["get", "opacity"], 1];

  test("is drawn as opaque as it is told, and as opaque as ever when it isn't", () => {
    const { source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 0, stance: "standing", name: "Ana", following: false, opacity: 0.4 });
    expect(source && data.get(source)).toMatchObject({ properties: { opacity: 0.4 } });

    showCurrentPosition(map, { position: here, heading: 0, stance: "standing", name: "Ana", following: false });
    expect(source && data.get(source)).not.toHaveProperty("properties.opacity");
  });

  test("makes the feet, the ribbon and the name that opaque", () => {
    const feet = currentPositionLayer().layer;
    const name = layerOf("explorer-name").layer;

    expect(feet?.type === "symbol" && feet.paint).toMatchObject({ "icon-opacity": OPACITY });
    expect(name?.type === "symbol" && name.paint).toMatchObject({
      "icon-opacity": OPACITY,
      "text-opacity": OPACITY,
      "text-color": expect.anything() as unknown,
    });
  });
});

describe("while the map follows the explorer", () => {
  test("the Current Position is drawn knowing it", () => {
    const { source } = currentPositionLayer();
    const { map, data } = recordingMap();

    showCurrentPosition(map, { position: here, heading: 0, stance: "standing", name: "Ana", following: true });

    expect(source && data.get(source)).toMatchObject({ properties: { following: true } });
  });

  test("the Explorer's Name is written in the Skin's look for following, and in its other look otherwise", () => {
    const look = DEFAULT_SKIN.explorerName;
    const { layer } = layerOf("explorer-name");
    const layout = layer?.type === "symbol" ? layer.layout : undefined;

    expect(look).not.toBeNull();
    expect(layout?.["text-font"]).toEqual([
      "case",
      ["get", "following"],
      ["literal", look?.font.following],
      ["literal", look?.font.free],
    ]);
    expect(layout?.["icon-image"]).toEqual([
      "case",
      ["get", "following"],
      "explorer-name-ribbon-following",
      "explorer-name-ribbon",
    ]);
  });

  // The cartographer's ribbon turns bold: a following map shows it, so that the explorer knows a drag stops it.
  test("looks different in the cartographer's Skin than while the map moves freely", () => {
    const look = DEFAULT_SKIN.explorerName;

    expect(look?.font.following).not.toEqual(look?.font.free);
    expect(look?.ribbon.following).not.toBe(look?.ribbon.free);
  });
});

/** What a tap at a point of the screen asks the map for, and whether it found the explorer there. */
function tapAt(found: unknown[], skin: Skin = DEFAULT_SKIN): { box: unknown; layers: unknown; tapped: boolean } {
  let asked: { box: unknown; layers: unknown } = { box: undefined, layers: undefined };
  const map = {
    getLayer: (id: string) => styleFor(skin, "es").layers.find((layer) => layer.id === id),
    queryRenderedFeatures: (box: unknown, options: { layers: unknown }) => {
      asked = { box, layers: options.layers };
      return found;
    },
  } as unknown as maplibregl.Map;
  const tapped = markerAt(map, { x: 100, y: 200 });
  return { ...asked, tapped };
}

describe("tapping the explorer", () => {
  test("finds them on their feet or on the ribbon with their name, a fingertip around the tap", () => {
    const { box, layers, tapped } = tapAt([{}]);

    expect(tapped).toBe(true);
    expect(layers).toEqual(["current-position", "explorer-name"]);
    expect(box).toEqual([
      [88, 188],
      [112, 212],
    ]);
  });

  test("finds nothing where they aren't drawn", () => {
    expect(tapAt([]).tapped).toBe(false);
  });

  test("finds them on their feet alone, under a Skin that shows no name", () => {
    expect(tapAt([{}], { ...DEFAULT_SKIN, explorerName: null }).layers).toEqual(["current-position"]);
  });
});

const prints: Print[] = [
  { id: 7, position: here, heading: 90, side: "left", bornAt: 1000 },
  { id: 8, position: { lat: -34.6036, lon: -58.3815 }, heading: 95, side: "right", bornAt: 2000 },
];

/** The layer just under the Current Position's, and the source it draws. */
const footprintsLayer = () => layerOf("footprints");

describe("the footprints", () => {
  test("are drawn by the map, just under the Current Position, each where it was left", () => {
    const { sources } = styleFor(DEFAULT_SKIN, "es");
    const ids = layerIds();
    expect(ids.indexOf("footprints")).toBe(ids.indexOf("current-position") - 1);
    const { source } = footprintsLayer();
    const { map, data } = recordingMap();

    showFootprints(map, prints);

    expect(source && sources[source]?.type).toBe("geojson");
    expect(source && data.get(source)).toEqual({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          id: 7,
          properties: { heading: 90, side: "left" },
          geometry: { type: "Point", coordinates: [-58.3816, -34.6037] },
        },
        {
          type: "Feature",
          id: 8,
          properties: { heading: 95, side: "right" },
          geometry: { type: "Point", coordinates: [-58.3815, -34.6036] },
        },
      ],
    });
  });

  // The prints are marks on the paper: they turn and tilt with the map, like everything drawn on it.
  test("are turned to the way the explorer faced, on the map, and set aside towards their own foot's side", () => {
    const { layer } = footprintsLayer();
    const sideways = DEFAULT_SKIN.footprints.sideways;

    expect(layer?.type).toBe("symbol");
    expect(layer?.type === "symbol" && layer.layout).toMatchObject({
      "icon-image": ["concat", "footprint-", ["get", "side"]],
      "icon-rotate": ["get", "heading"],
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
      "icon-offset": ["match", ["get", "side"], "left", ["literal", [-sideways, 0]], ["literal", [sideways, 0]]],
    });
  });

  // The age changes every frame: as a property of the print, the map would have to take in its data again each time.
  test("are told their age apart from their data, each by its own name", () => {
    const { source } = footprintsLayer();
    const states: unknown[] = [];
    const map = {
      getSource: () => ({}),
      setFeatureState: (target: unknown, state: unknown) => {
        states.push([target, state]);
      },
    } as unknown as maplibregl.Map;

    ageFootprints(map, prints, 2500);

    expect(states).toEqual([
      [{ source, id: 7 }, { age: 1500 }],
      [{ source, id: 8 }, { age: 500 }],
    ]);
  });
});

describe("the circle placed while editing the map", () => {
  /** The distance between two places on the globe, in meters, as the server measures it within a hair. */
  const metersBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const h =
      Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
      Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
    return 2 * 6_371_009 * Math.asin(Math.sqrt(h));
  };

  /** The circle's layers, from the bottom up, and the source they draw. */
  const circleLayers = () => styleFor(DEFAULT_SKIN, "es").layers.filter((layer) => layer.id.startsWith("edit-circle"));

  // A marker of the page, over the map, makes the map stutter while it moves on a phone: the map draws it itself.
  test("is drawn by the map, above the Fog and the names, below the explorer, in the Skin's looks", () => {
    const ids = layerIds();
    const layers = circleLayers();

    expect(layers.map((layer) => layer.type)).toEqual(["fill", "line", "circle"]);
    for (const layer of layers) {
      expect(ids.indexOf(layer.id)).toBeGreaterThan(ids.indexOf("place-names"));
      expect(ids.indexOf(layer.id)).toBeLessThan(ids.indexOf("current-position"));
    }
    expect(layers.map((layer) => ("paint" in layer ? layer.paint : undefined))).toEqual([
      DEFAULT_SKIN.editCircle.fill,
      DEFAULT_SKIN.editCircle.edge,
      DEFAULT_SKIN.editCircle.centre,
    ]);
  });

  test("is drawn as wide as its radius on the globe, around its centre", () => {
    const [fill] = circleLayers();
    const source = fill && "source" in fill ? fill.source : "";
    const { map, data } = recordingMap();

    showEditCircle(map, { centre: { lat: 60, lon: 10 }, radiusMeters: 5000 });

    const drawn = data.get(source) as FeatureCollection;
    const ring = drawn.features.flatMap((feature) =>
      feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] ?? [] : [],
    );
    expect(ring.length).toBeGreaterThan(32);
    expect(ring[0]).toEqual(ring.at(-1));
    for (const [lon = 0, lat = 0] of ring) expect(metersBetween({ lat: 60, lon: 10 }, { lat, lon })).toBeCloseTo(5000, -1);
    expect(drawn.features.map((feature) => feature.geometry)).toContainEqual({ type: "Point", coordinates: [10, 60] });
  });

  test("is drawn nowhere once editing ends", () => {
    const [fill] = circleLayers();
    const source = fill && "source" in fill ? fill.source : "";
    const { map, data } = recordingMap();

    showEditCircle(map, null);

    expect(data.get(source)).toEqual({ type: "FeatureCollection", features: [] });
  });
});

describe("the preview of ignoring Points", () => {
  /** A preview bringing the Fog back over a square and making an area Inferred Zone, a long Leg and a short one joining what is left, and a place lost. */
  const preview: IgnoringPreview = {
    points: 3,
    changesTheMap: true,
    areas: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { zone: null },
          geometry: { type: "Polygon", coordinates: [[[10, 0], [10.01, 0], [10.01, 0.01], [10, 0.01], [10, 0]]] },
        },
        {
          type: "Feature",
          properties: { zone: "inferred" },
          geometry: { type: "Polygon", coordinates: [[[10.02, 0], [10.03, 0], [10.03, 0.01], [10.02, 0.01], [10.02, 0]]] },
        },
      ],
    },
    legs: {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { zone: "explored" }, geometry: { type: "LineString", coordinates: [[10, 0], [10.02, 0]] } },
        { type: "Feature", properties: { zone: "explored" }, geometry: { type: "LineString", coordinates: [[10, 0], [10.0001, 0]] } },
      ],
    },
    fogReturnsSquareMeters: 1_234_000,
    knownPlacesLost: [{ id: 7, name: "Corvel", kind: "town" }],
  };

  /** A map recording the data of its sources, and the filter of each layer. */
  function recordingFilters() {
    const { map, data } = recordingMap();
    const filters = new Map<string, unknown>();
    Object.assign(map, { setFilter: (layer: string, filter: unknown) => filters.set(layer, filter) });
    return { map, data, filters };
  }

  const tint = () => layerOf("returning-fog");
  const legs = () => layerOf("joining-legs");

  test("tints the Fog that would return above the Fog and its frontier, below the water's silhouette, in the Skin's look", () => {
    const ids = layerIds();
    const { layer } = tint();

    expect(layer?.type).toBe("fill");
    expect(layer && "paint" in layer ? layer.paint : undefined).toEqual(DEFAULT_SKIN.ignoringPreview.returningFog);
    for (const fogLayer of ids.filter((id) => id === "fog" || id.startsWith("fog-edge"))) {
      expect(ids.indexOf("returning-fog")).toBeGreaterThan(ids.indexOf(fogLayer));
    }
    expect(ids.indexOf("returning-fog")).toBeLessThan(ids.indexOf("silhouette-water"));
  });

  test("draws the Legs that would join what is left above the silhouette, below the names, in the Skin's look", () => {
    const ids = layerIds();
    const { layer } = legs();

    expect(layer?.type).toBe("line");
    expect(layer && "paint" in layer ? layer.paint : undefined).toEqual(DEFAULT_SKIN.ignoringPreview.joiningLegs);
    expect(ids.indexOf("joining-legs")).toBeGreaterThan(ids.indexOf("silhouette-borders"));
    expect(ids.indexOf("joining-legs")).toBeLessThan(ids.indexOf("place-names"));
  });

  test("shows where the Fog would return, and the Legs but those shorter than 150 m, over the map as it is", () => {
    const { map, data, filters } = recordingFilters();

    showIgnoringPreview(map, { preview, asLeft: false });

    const tinted = data.get(tint().source ?? "") as FeatureCollection;
    expect(tinted.features.filter((feature) => feature.geometry.type === "Polygon").map((feature) => feature.properties)).toEqual([
      { zone: null },
    ]);
    const drawn = data.get(legs().source ?? "") as FeatureCollection;
    expect(drawn.features.filter((feature) => feature.geometry.type === "LineString")).toHaveLength(1);
    expect(filters.get("place-names") ?? null).toBeNull();
  });

  test("over the map as it would be left, shows the Legs, no tint, and not the Known Places lost", () => {
    const { map, data, filters } = recordingFilters();

    showIgnoringPreview(map, { preview, asLeft: true });

    const drawn = data.get(tint().source ?? "") as FeatureCollection;
    expect(drawn.features.map((feature) => feature.geometry.type)).toEqual(["LineString"]);
    expect(filters.get("place-names")).toEqual(["!", ["in", ["get", "id"], ["literal", [7]]]]);
  });

  test("shows nothing once there is no preview, and every Known Place again", () => {
    const { map, data, filters } = recordingFilters();
    showIgnoringPreview(map, { preview, asLeft: true });

    showIgnoringPreview(map, null);

    expect(data.get(tint().source ?? "")).toEqual({ type: "FeatureCollection", features: [] });
    expect(filters.get("place-names")).toBeNull();
  });
});
