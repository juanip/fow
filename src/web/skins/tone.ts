/**
 * Tones: how a Skin turns every colour it uses into another, as the past does. A tone is a function of one colour; this
 * module applies it to everything a Skin is made of, so that a Skin only has to say how a single colour changes.
 */

import type { Skin } from "./skin.ts";

/** A colour as its red, green and blue, from 0 to 255. */
export type Rgb = readonly [number, number, number];

/** How a colour turns into another. It is given colours in 0 to 255 and may give any number: the result is rounded and kept in range. */
export type Tone = (colour: Rgb) => Rgb;

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
const toned = (tone: Tone, colour: Rgb): Rgb => {
  const [r, g, b] = tone(colour);
  return [clamp(r), clamp(g), clamp(b)];
};

/** A colour written `#rrggbb`. */
const HEX = /#([0-9a-f]{6})\b/gi;
/** A colour written `rgb(r g b)`, `rgb(r g b / a)`, `rgb(r, g, b)` or `rgba(r, g, b, a)`, in whole numbers. */
const FUNCTION = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)/gi;

/**
 * The text with every colour in it toned: those written `#rrggbb`, which stay so, and `rgb()` or `rgba()`, which come
 * out as `rgb(r g b)` or `rgb(r g b / a)` with their opacity as it was. The rest of the text stays as it is.
 */
export function toneColours(text: string, tone: Tone): string {
  return text
    .replace(HEX, (_, hex: string) => {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return `#${toned(tone, [r ?? 0, g ?? 0, b ?? 0])
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("")}`;
    })
    .replace(FUNCTION, (_, r: string, g: string, b: string, opacity?: string) => {
      const [x, y, z] = toned(tone, [Number(r), Number(g), Number(b)]);
      return opacity ? `rgb(${String(x)} ${String(y)} ${String(z)} / ${opacity})` : `rgb(${String(x)} ${String(y)} ${String(z)})`;
    });
}

/** Tones the colour of each pixel of RGBA data, as the browser's images hold it, and leaves each pixel as opaque as it was. */
export function tonePixels(data: Uint8ClampedArray, tone: Tone): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b] = toned(tone, [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

/** An image with its colours toned: another one, the given one stays as it was. */
function tonedImage(image: ImageData, tone: Tone): ImageData {
  const data = new Uint8ClampedArray(image.data);
  tonePixels(data, tone);
  return new ImageData(data, image.width, image.height);
}

/**
 * The same value with every colour in it toned: in the texts, in the images the functions build, and in the drawings they
 * give. A function keeps building as it did, and its result is toned as it is built. Nothing is changed in place.
 */
function toneValue(value: unknown, tone: Tone): unknown {
  if (typeof value === "string") return toneColours(value, tone);
  if (typeof value === "function") {
    const build = value as (...args: unknown[]) => unknown;
    return (...args: unknown[]) => {
      const built = build(...args);
      if (typeof built === "string") return toneColours(built, tone);
      if (typeof ImageData !== "undefined" && built instanceof ImageData) return tonedImage(built, tone);
      return built;
    };
  }
  if (Array.isArray(value)) return value.map((item) => toneValue(item, tone));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toneValue(item, tone)]));
  }
  return value;
}

/** The text on its background, in the interface's custom properties. */
const TEXT_ON_BACKGROUND: readonly (readonly [text: keyof Skin["interface"], background: keyof Skin["interface"]])[] = [
  ["--panel-ink", "--panel-background"],
  ["--panel-muted", "--panel-background"],
  ["--error-ink", "--panel-background"],
  ["--button-ink", "--button-background"],
  ["--accent-ink", "--accent"],
];

/** What the contrast between a text and its background should at least be, for it to be read with ease (WCAG AA). */
const LEGIBLE = 4.5;

const asColour = (text: string): Rgb | null => {
  const match = /^#([0-9a-f]{6})$/i.exec(text.trim());
  if (!match?.[1]) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(match[1]?.slice(i, i + 2) ?? "0", 16));
  return [r ?? 0, g ?? 0, b ?? 0];
};
const asText = ([r, g, b]: Rgb) => `#${[r, g, b].map((v) => clamp(v).toString(16).padStart(2, "0")).join("")}`;

/** The relative luminance of a colour, from 0 to 1. */
function luminance([r, g, b]: Rgb): number {
  const linear = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** The contrast between two colours, from 1 to 21. */
function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The text's colour moved away from the background, towards black or white, until it reads as well as `wanted` asks. */
function legibleOn(text: Rgb, background: Rgb, wanted: number): Rgb {
  const end: Rgb = luminance(text) <= luminance(background) ? [0, 0, 0] : [255, 255, 255];
  for (let step = 1; step <= 20; step++) {
    const moved = text.map((v, i) => v + ((end[i] ?? 0) - v) * (step / 20)) as unknown as Rgb;
    const colour = moved.map(clamp) as unknown as Rgb;
    if (contrast(colour, background) >= wanted) return colour;
  }
  return end;
}

/**
 * The Skin with every colour of it turned by `tone`: the base map, the Fog with its textures and edges, the zones, the
 * names, the marker, the compass and the interface. A tone that would make a text hard to read against its background
 * leaves it as legible as it was, or as AA asks, whichever is less. The Skin given isn't changed.
 */
export function tonedSkin(skin: Skin, tone: Tone): Skin {
  const result = toneValue(skin, tone) as Skin;
  const properties = { ...result.interface };
  for (const [text, background] of TEXT_ON_BACKGROUND) {
    const [before, backgroundBefore] = [asColour(skin.interface[text]), asColour(skin.interface[background])];
    const [after, backgroundAfter] = [asColour(properties[text]), asColour(properties[background])];
    if (!before || !backgroundBefore || !after || !backgroundAfter) continue;
    const wanted = Math.min(LEGIBLE, contrast(before, backgroundBefore));
    if (contrast(after, backgroundAfter) < wanted) properties[text] = asText(legibleOn(after, backgroundAfter, wanted));
  }
  return { ...result, interface: properties };
}
