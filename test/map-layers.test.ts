import type * as maplibregl from "maplibre-gl";
import type { LayerSpecification } from "maplibre-gl";
import { describe, expect, test } from "vitest";
import type { FogQueryResult } from "../src/web/fog.ts";
import { showZones, styleFor } from "../src/web/map-layers.ts";
import { DEFAULT_SKIN } from "../src/web/skins/index.ts";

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
