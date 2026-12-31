import type * as maplibregl from "maplibre-gl";
import { beforeAll, describe, expect, test } from "vitest";
import { dressMap, styleFor } from "../src/web/map-layers.ts";
import { cartographer } from "../src/web/skins/cartographer.ts";
import { type Rgb, tonedSkin, tonePixels, toneColours } from "../src/web/skins/tone.ts";
import { inThePast, type Skin } from "../src/web/skins/skin.ts";

/** The browser's `ImageData`, as far as the Skin's images need it: made from its size, or from pixels and a width. */
class StubImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(first: Uint8ClampedArray | number, second: number, third?: number) {
    if (typeof first === "number") {
      this.data = new Uint8ClampedArray(first * second * 4);
      [this.width, this.height] = [first, second];
    } else {
      this.data = first;
      [this.width, this.height] = [second, third ?? first.length / 4 / second];
    }
  }
}

// A test runs without a browser, and so without `ImageData`.
beforeAll(() => {
  if (!("ImageData" in globalThis)) (globalThis as { ImageData?: unknown }).ImageData = StubImageData;
});

const colourOf = (text: string): Rgb => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16));
  return [r ?? 0, g ?? 0, b ?? 0];
};

/** WCAG's contrast ratio between two colours. */
function contrast(a: Rgb, b: Rgb): number {
  const light = ([r, g, bl]: Rgb) => {
    const lin = (v: number) => ((v / 255 <= 0.03928) ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl);
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe("the cartographer's tone of the past", () => {
  test("takes each colour 55% of the way to a sepia of its own lightness, then 10% towards the paper", () => {
    // y = 100; the sepia is [121, 101, 76]; 55% of the way: [111.55, 100.55, 86.8]; 10% towards [244, 232, 205].
    expect(toneColours("#646464", cartographer.pastTone)).toBe("#7d7263");
  });

  test("lifts black off and warms white: nothing is as dark nor as bright as it was", () => {
    expect(toneColours("#000000", cartographer.pastTone)).toBe("#1f1a15");
    expect(toneColours("#ffffff", cartographer.pastTone)).toBe("#fff9dc");
  });
});

describe("toning the colours in a text", () => {
  const halve = (c: Rgb): Rgb => [Math.round(c[0] / 2), Math.round(c[1] / 2), Math.round(c[2] / 2)];

  test("tones a #rrggbb colour", () => {
    expect(toneColours("#c8641e", halve)).toBe("#64320f");
  });

  test("tones the colours in a longer text, leaving the rest as it is", () => {
    expect(toneColours("1.5px solid #c8641e", halve)).toBe("1.5px solid #64320f");
  });

  test("tones rgb() and rgba() colours, in both syntaxes, keeping their opacity", () => {
    expect(toneColours("rgb(200 100 30 / 0.25)", halve)).toBe("rgb(100 50 15 / 0.25)");
    expect(toneColours("rgb(200, 100, 30)", halve)).toBe("rgb(100 50 15)");
    expect(toneColours("rgba(200, 100, 30, 0.5)", halve)).toBe("rgb(100 50 15 / 0.5)");
  });

  test("leaves a text without colours as it is", () => {
    expect(toneColours("Georgia, serif", halve)).toBe("Georgia, serif");
    expect(toneColours("parchment", halve)).toBe("parchment");
  });
});

describe("toning an image's pixels", () => {
  test("tones the colour of each pixel and keeps its opacity", () => {
    const pixels = new Uint8ClampedArray([200, 100, 30, 255, 10, 20, 30, 128]);

    tonePixels(pixels, (c) => [c[0] / 2, c[1] / 2, c[2] / 2]);

    expect([...pixels]).toEqual([100, 50, 15, 255, 5, 10, 15, 128]);
  });
});

/** Every colour, in `#rrggbb`, that the Skin's text holds. */
function coloursIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(...(value.match(/#[0-9a-f]{6}\b/gi) ?? []));
  else if (Array.isArray(value)) value.forEach((v) => coloursIn(v, found));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => coloursIn(v, found));
  return found;
}

describe("the Skin in the tone of the past", () => {
  const past = inThePast(cartographer);

  test("turns every colour of the Skin, in the map's layers and in the interface", () => {
    const before = coloursIn(cartographer);
    const after = coloursIn(past);

    expect(after).toHaveLength(before.length);
    // Every colour changes, but the sepia of its own lightness can bring two to the same, so look at the set as a whole.
    expect(after.filter((colour, i) => colour.toLowerCase() === before[i]?.toLowerCase()).length).toBe(0);
  });

  test("leaves the Skin itself as it was", () => {
    const snapshot = JSON.stringify(styleFor(cartographer, "es"));

    inThePast(cartographer);

    expect(JSON.stringify(styleFor(cartographer, "es"))).toBe(snapshot);
  });

  test("gives the map the same layers, in the same order, with the same patterns and sizes", () => {
    const plain = styleFor(cartographer, "es").layers;
    const toned = styleFor(past, "es").layers;

    expect(toned.map((l) => l.id)).toEqual(plain.map((l) => l.id));
    expect(toned.map((l) => JSON.stringify(l.layout))).toEqual(plain.map((l) => JSON.stringify(l.layout)));
    for (const [i, layer] of toned.entries()) {
      const paint = layer.paint as Record<string, unknown> | undefined;
      const before = plain[i]?.paint as Record<string, unknown> | undefined;
      expect(Object.keys(paint ?? {})).toEqual(Object.keys(before ?? {}));
      expect(paint?.["fill-pattern"]).toEqual(before?.["fill-pattern"]);
    }
  });

  test("tones the textures of the Fog and of its zones", () => {
    for (const id of ["parchment", "hatch", "light-hatch"]) {
      const plain = cartographer.images[id]?.() as unknown as StubImageData;
      const toned = past.images[id]?.() as unknown as StubImageData;

      expect([...toned.data]).not.toEqual([...plain.data]);
      // Only the colour: each pixel is as opaque as it was.
      expect([...toned.data].filter((_, i) => i % 4 === 3)).toEqual([...plain.data].filter((_, i) => i % 4 === 3));
    }
  });

  test("tones the compass the interface draws", () => {
    expect(past.compass.drawing(false)).not.toBe(cartographer.compass.drawing(false));
    expect(past.compass.drawing(true)).not.toBe(cartographer.compass.drawing(true));
  });

  test("tones the colour of the browser around the app", () => {
    expect(past.themeColor).not.toBe(cartographer.themeColor);
  });

  test("keeps what is not a colour as it is: the Thematic Names, the typeface and the sizes", () => {
    expect(past.thematicNames).toEqual(cartographer.thematicNames);
    expect(past.interface["--font"]).toBe(cartographer.interface["--font"]);
    expect(past.interface["--panel-radius"]).toBe(cartographer.interface["--panel-radius"]);
    expect(past.currentPosition.size).toEqual(cartographer.currentPosition.size);
    expect(past.currentPosition.pixelRatio).toBe(cartographer.currentPosition.pixelRatio);
  });

  describe("stays legible", () => {
    const pairs: readonly (readonly [string, string])[] = [
      ["--panel-ink", "--panel-background"],
      ["--panel-muted", "--panel-background"],
      ["--error-ink", "--panel-background"],
      ["--button-ink", "--button-background"],
      ["--accent-ink", "--accent"],
    ];

    test.each(pairs)("the interface's %s on its %s reads as well as it did, or at least as AA asks", (ink, background) => {
      const key = (name: string) => name as keyof Skin["interface"];
      const before = contrast(colourOf(cartographer.interface[key(ink)]), colourOf(cartographer.interface[key(background)]));
      const after = contrast(colourOf(past.interface[key(ink)]), colourOf(past.interface[key(background)]));

      expect(after).toBeGreaterThanOrEqual(Math.min(4.5, before));
    });

    test("the names on the map read as they did", () => {
      const names = past.baseMap.names.paint as Record<string, string>;
      const plain = cartographer.baseMap.names.paint as Record<string, string>;

      const before = contrast(colourOf(plain["text-color"] ?? ""), colourOf(plain["text-halo-color"] ?? ""));
      const after = contrast(colourOf(names["text-color"] ?? ""), colourOf(names["text-halo-color"] ?? ""));
      expect(after).toBeGreaterThanOrEqual(Math.min(4.5, before));
    });
  });

  describe("keeps the zones told apart", () => {
    const fill = (paint: object) => colourOf((paint as Record<string, string>)["fill-color"] ?? "");

    test("the wash of the Explored Zone stands out from the land and from the Fog's paper", () => {
      const wash = fill(past.wash.fill);
      const land = colourOf(past.baseMap.land);

      expect(distance(wash, land)).toBeGreaterThan(40);
      const fogPaper = past.images.parchment?.() as unknown as StubImageData;
      const [r, g, b] = [...fogPaper.data];
      expect(distance(wash, [r ?? 0, g ?? 0, b ?? 0])).toBeGreaterThan(40);
    });

    test("the Inferred and the Transit Zone keep their own patterns, the second the denser", () => {
      const coverage = (id: string) => {
        const image = past.images[id]?.() as unknown as StubImageData;
        const inked = [...image.data].filter((_, i) => i % 4 === 0).filter((v) => v < 140).length;
        return inked / (image.data.length / 4);
      };

      expect(past.inferredZone).toEqual({ "fill-pattern": "light-hatch" });
      expect(past.transitZone).toEqual({ "fill-pattern": "hatch" });
      expect(coverage("hatch")).toBeGreaterThan(coverage("light-hatch"));
      // And each shows against the paper under it: the strokes are darker than the paper between them.
      const hatch = past.images.hatch?.() as unknown as StubImageData;
      const strokes = [...hatch.data].filter((_, i) => i % 4 === 0);
      expect(Math.max(...strokes) - Math.min(...strokes)).toBeGreaterThan(40);
    });
  });
});

describe("a Skin with a tone of its own", () => {
  test("is in the past as its own tone says, not the cartographer's", () => {
    const night: Skin = { ...cartographer, pastTone: ([r, g, b]) => [Math.round(r / 4), Math.round(g / 4), Math.round(b / 4)] };

    expect(inThePast(night).themeColor).toBe(tonedSkin(night, night.pastTone).themeColor);
    expect(inThePast(night).themeColor).not.toBe(inThePast(cartographer).themeColor);
    expect(colourOf(inThePast(night).themeColor)).toEqual(colourOf(night.themeColor).map((v) => Math.round(v / 4)));
  });
});

/** The cartographer with plain squares for the images that are drawn on a canvas, which a test has none of. */
const withoutCanvas: Skin = {
  ...cartographer,
  currentPosition: { ...cartographer.currentPosition, image: () => new ImageData(1, 1) },
  footprints: { ...cartographer.footprints, image: () => new ImageData(1, 1) },
  explorerName: cartographer.explorerName && {
    ...cartographer.explorerName,
    ribbon: {
      free: { ...cartographer.explorerName.ribbon.free, image: () => new ImageData(1, 1) },
      following: { ...cartographer.explorerName.ribbon.following, image: () => new ImageData(1, 1) },
    },
  },
};

/** A map that records its paint properties and the images it holds, as `dressMap` changes them. */
function recordingMap(images: string[]) {
  const paints = new Map<string, Record<string, unknown>>();
  const updated: string[] = [];
  const map = {
    setPaintProperty: (layer: string, name: string, value: unknown) => {
      paints.set(layer, { ...paints.get(layer), [name]: value });
    },
    hasImage: (id: string) => images.includes(id),
    updateImage: (id: string) => {
      updated.push(id);
    },
  };
  return { map: map as unknown as maplibregl.Map, paints, updated };
}

describe("dressing the map in a Skin", () => {
  test("gives each layer the Skin's paint", () => {
    const { map, paints } = recordingMap([]);

    dressMap(map, withoutCanvas, "es");

    for (const layer of styleFor(withoutCanvas, "es").layers) {
      const paint = (layer.paint ?? {}) as Record<string, unknown>;
      for (const [name, value] of Object.entries(paint)) expect(paints.get(layer.id)?.[name]).toEqual(value);
    }
  });

  test("brings the full map's paints back exactly as they were, after the past's", () => {
    const { map, paints } = recordingMap([]);

    dressMap(map, inThePast(withoutCanvas), "es");
    const past = JSON.stringify([...paints]);
    dressMap(map, withoutCanvas, "es");

    expect(past).not.toBe(JSON.stringify([...paints]));
    for (const layer of styleFor(withoutCanvas, "es").layers) {
      const paint = (layer.paint ?? {}) as Record<string, unknown>;
      expect(paints.get(layer.id) ?? {}).toEqual(paint);
    }
  });

  test("changes the images the map already holds: the textures, the feet and the ribbon", () => {
    const held = ["parchment", "hatch", "current-position-standing", "footprint-left", "explorer-name-ribbon"];
    const { map, updated } = recordingMap([...held, "something-else"]);

    dressMap(map, inThePast(withoutCanvas), "es");

    expect(updated.sort()).toEqual([...held].sort());
  });

  test("leaves alone the images the map doesn't hold yet: it asks for them, in the Skin it has then", () => {
    const { map, updated } = recordingMap(["parchment"]);

    dressMap(map, inThePast(withoutCanvas), "es");

    expect(updated).toEqual(["parchment"]);
  });
});
