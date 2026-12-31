import type { ExpressionSpecification } from "maplibre-gl";
import { PRINT_LIFE } from "../footprints.ts";
import { engravedRose } from "./compass-rose.ts";
import { blurredFootprint, engravedFeet } from "./feet.ts";
import { engravedRibbon, RIBBON_TEXT_SIZE } from "./ribbon.ts";
import { byZoom, printAge, type Skin } from "./skin.ts";
import { mix, rgb, seededRandom, tileableNoise } from "./textures.ts";
import type { Tone } from "./tone.ts";

const PARCHMENT_LIGHT = "#ead9b0";
const PARCHMENT_DARK = "#cdb27c";
const AGED_PAPER = "#e6d3a8";
const LAND = "#efe0b9";
const PAPER = "#f1e3bf";
const MEADOW = "#b9b98a";
const WATER = "#a9bdb6";
const INK = "#4a3520";
const SEPIA = "#3e2f1c";
const BROWN_INK = "#7a5a36";
const FADED_INK = "#a88a62";
const OXBLOOD = "#8b3a2b";
const OCHRE = "#d08a2e";
const DEEP_OCHRE = "#c27a20";
const BURNT_EDGE = "#9b7a48";
const TARNISHED_INK = "#8a6a44";
const FADED_OXBLOOD = "#b98a72";
const SERIF = 'Georgia, "Iowan Old Style", "Palatino Linotype", serif';

const PARCHMENT_SIZE = 256;

/** Aged paper: soft blotches of a lighter and a darker tone, with a few specks. */
function parchment(): ImageData {
  const noise = tileableNoise(PARCHMENT_SIZE, 8, 5, 99);
  const specks = seededRandom(7);
  const [light, dark] = [rgb(PARCHMENT_LIGHT), rgb(PARCHMENT_DARK)];
  const image = new ImageData(PARCHMENT_SIZE, PARCHMENT_SIZE);
  noise.forEach((value, i) => {
    const speck = specks() < 0.004 ? 0.5 : 0;
    const tone = Math.min(1, Math.max(0, (value - 0.35) * 1.8) + speck);
    image.data.set([...mix(light, dark, tone), 255], i * 4);
  });
  return image;
}

const HATCH_SIZE = 12;
const HATCH_INK = "#6e502d";

/** How diagonal ink strokes on a wash of paper look: sizes in pixels, opacities from 0 to 255. */
interface Strokes {
  /** How far apart the strokes are: it divides the tile, so the strokes run on across tiles. */
  spacing: number;
  width: number;
  inkAlpha: number;
  paperAlpha: number;
}

/** Diagonal ink strokes on a wash of paper. */
function diagonalStrokes({ spacing, width, inkAlpha, paperAlpha }: Strokes): ImageData {
  const image = new ImageData(HATCH_SIZE, HATCH_SIZE);
  const stroke = [...rgb(HATCH_INK), inkAlpha];
  const paper = [...rgb(PARCHMENT_LIGHT), paperAlpha];
  for (let y = 0; y < HATCH_SIZE; y++) {
    for (let x = 0; x < HATCH_SIZE; x++) {
      image.data.set((x + y) % spacing < width ? stroke : paper, (y * HATCH_SIZE + x) * 4);
    }
  }
  return image;
}

/**
 * Close strokes, reading as Fog at about 70%: a third of it is ink at about three quarters opacity, the rest paper at
 * about three fifths, so most of the base map is veiled while the land still shows.
 */
const hatch = () => diagonalStrokes({ spacing: 6, width: 2, inkAlpha: 190, paperAlpha: 160 });

/**
 * Sparse, fainter strokes, reading as Fog at about 50%: a twelfth of it is ink at about three fifths opacity, the rest
 * paper at under half, so the base map shows through more than under the hatch.
 */
const lightHatch = () => diagonalStrokes({ spacing: 12, width: 1, inkAlpha: 150, paperAlpha: 115 });

/** A width at zoom 8, 13 and 17: the frontier stays thin far out, so it doesn't swallow small zones. */
const frontierWidth = (z8: number, z13: number, z17: number): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  8,
  z8,
  13,
  z13,
  17,
  z17,
];

/** A road's width, through pairs of zoom and width, growing faster the closer the map is zoomed in. */
const roadWidth = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.6], ["zoom"], ...stops] as ExpressionSpecification;

/** The feet's image: its side, in pixels, at twice the screen's density, and each foot's length in it. */
const FEET_IMAGE = 192;
const FEET_PIXEL_RATIO = 2;
const FOOT_LENGTH = 0.7 * FEET_IMAGE;

/**
 * Each foot's length on the screen, in pixels, by zoom: never under 16 far out, so that it is easy to see and to tap,
 * growing ever faster close up.
 */
const FOOT_ON_SCREEN: readonly (readonly [zoom: number, pixels: number])[] = [
  [10, 16],
  [14, 24],
  [17, 44],
  [20, 110],
];

/** A value by zoom on the marker's curve: `scale` times a foot's length on the screen, as `FOOT_ON_SCREEN` says. */
const onFeetCurve = (scale: number): ExpressionSpecification =>
  [
    "interpolate",
    ["exponential", 2],
    ["zoom"],
    ...FOOT_ON_SCREEN.flatMap(([zoom, pixels]) => [zoom, scale * pixels]),
  ] as ExpressionSpecification;

/** An image's scale by zoom, for its feet to be as long on the screen as `FOOT_ON_SCREEN` says, times `scale`. */
const feetSize = (footLength: number, pixelRatio: number, scale = 1): ExpressionSpecification =>
  onFeetCurve(scale / (footLength / pixelRatio));

/** The Explorer's Name's size, in units of a foot's length on the screen. */
const NAME_TO_FOOT = 0.5;

/** A footprint's image: its side, in pixels, at twice the screen's density, and the foot's length in it. */
const PRINT_IMAGE = 96;
const PRINT_PIXEL_RATIO = 2;
const PRINT_FOOT_LENGTH = 0.7 * PRINT_IMAGE;

/** A footprint's colour as the ink dries, and its haze while it is still wet. */
const DRY_INK = FADED_INK;
const WET_HAZE = "rgb(62 40 20 / 0.6)";

/** A value as a footprint ages, through pairs of age in milliseconds and value. */
const byPrintAge = (...stops: (number | string)[]): ExpressionSpecification =>
  ["interpolate", ["linear"], printAge, ...stops] as ExpressionSpecification;

/** How far a colour is taken towards a sepia of its own lightness, and then towards the paper, in the past. */
const SEPIA_STRENGTH = 0.55;
const PAPER_STRENGTH = 0.1;
const PAST_PAPER = [244, 232, 205] as const;

/**
 * A faded sepia print: each colour taken 55% of the way to a sepia of its own lightness, and then 10% towards the paper,
 * so that nothing is as dark nor as bright as before, and the colours keep their lights and darks.
 */
const fadedSepia: Tone = ([r, g, b]) => {
  const lightness = 0.3 * r + 0.59 * g + 0.11 * b;
  const sepia = [lightness * 1.07 + 14, lightness * 0.95 + 6, lightness * 0.76] as const;
  const towardsPaper = (value: number, i: 0 | 1 | 2) => {
    const sepiaed = value + (sepia[i] - value) * SEPIA_STRENGTH;
    return sepiaed + (PAST_PAPER[i] - sepiaed) * PAPER_STRENGTH;
  };
  return [towardsPaper(r, 0), towardsPaper(g, 1), towardsPaper(b, 2)];
};

/** The antique cartographer: a parchment world where the explored land is inked and washed in ochre watercolour. */
export const cartographer: Skin = {
  baseMap: {
    land: LAND,
    landcover: { "fill-color": MEADOW, "fill-opacity": 0.55 },
    park: { "fill-color": MEADOW, "fill-opacity": 0.5 },
    urban: { "fill-color": "#e2cfa3", "fill-opacity": 0.7 },
    water: { "fill-color": WATER },
    waterway: { "line-color": WATER, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.5, 15, 3] },
    building: { "fill-color": "#d9c294", "fill-outline-color": "#8a6a44" },
    minorRoad: { "line-color": FADED_INK, "line-width": roadWidth(12, 0.5, 18, 10) },
    majorRoad: { "line-color": BROWN_INK, "line-width": roadWidth(6, 0.4, 12, 2, 18, 16) },
    motorway: { "line-color": OXBLOOD, "line-width": roadWidth(5, 0.6, 12, 3, 18, 20) },
    boundary: { "line-color": OXBLOOD, "line-width": 1, "line-dasharray": [3, 2] },
    names: {
      paint: { "text-color": SEPIA, "text-halo-color": LAND, "text-halo-width": 1.5 },
      streetFont: ["Noto Sans Italic"],
      streetSize: 12,
      placeFont: ["Noto Sans Italic"],
      placeSize: ["match", ["get", "kind"], "city", 16, "town", 14, 12],
    },
  },
  // Strong far out, so the explored places stand out on the world map; faint up close, so the streets read clearly.
  wash: {
    fill: { "fill-color": OCHRE, "fill-opacity": byZoom(0.75, 0.4, 0.1) },
    bleed: {
      "line-color": DEEP_OCHRE,
      "line-width": byZoom(4, 6, 8),
      "line-blur": byZoom(3, 5, 8),
      "line-opacity": byZoom(0.8, 0.5, 0.15),
    },
  },
  inferredZone: { "fill-pattern": "light-hatch" },
  transitZone: { "fill-pattern": "hatch" },
  fog: { "fill-pattern": "parchment" },
  // A burnt band and a thin hand-drawn ink line.
  fogEdge: [
    {
      "line-color": BURNT_EDGE,
      "line-width": frontierWidth(2, 8, 18),
      "line-blur": frontierWidth(2, 7, 16),
      "line-opacity": 0.55,
    },
    { "line-color": INK, "line-width": frontierWidth(1, 1.3, 1.8), "line-opacity": 0.85 },
  ],
  silhouette: {
    water: { "fill-color": "#8fa59c", "fill-opacity": 0.5 },
    borders: { "line-color": "#6b4a2a", "line-opacity": 0.45, "line-width": 1, "line-dasharray": [4, 3] },
  },
  images: { parchment, hatch, "light-hatch": lightHatch },
  // A pair of bare feet engraved in ink, where the explorer stands.
  currentPosition: {
    image: (stance) => engravedFeet(FEET_IMAGE, FOOT_LENGTH, { ink: INK, paper: PAPER }, stance),
    pixelRatio: FEET_PIXEL_RATIO,
    size: feetSize(FOOT_LENGTH, FEET_PIXEL_RATIO),
  },
  // Prints of wet ink, a little smaller than the feet: each bleeds a dark haze into the paper, which soaks in within a
  // second, then dries from dark brown to faded sepia and fades out.
  footprints: {
    image: (side) => blurredFootprint(PRINT_IMAGE, PRINT_FOOT_LENGTH, side),
    pixelRatio: PRINT_PIXEL_RATIO,
    size: feetSize(PRINT_FOOT_LENGTH, PRINT_PIXEL_RATIO, 0.87),
    sideways: (0.33 * PRINT_FOOT_LENGTH) / PRINT_PIXEL_RATIO,
    paint: {
      "icon-color": byPrintAge(600, INK, 2200, DRY_INK),
      "icon-opacity": byPrintAge(0, 0, 250, 1, 2200, 1, PRINT_LIFE, 0),
      "icon-halo-color": WET_HAZE,
      "icon-halo-width": byPrintAge(0, 5, 800, 0),
      "icon-halo-blur": byPrintAge(0, 4, 800, 0),
    },
  },
  // Drawn with a compass in oxblood ink: a faint wash inside, a dashed edge and a pricked centre.
  editCircle: {
    fill: { "fill-color": OXBLOOD, "fill-opacity": 0.12 },
    edge: { "line-color": OXBLOOD, "line-width": 2.5, "line-dasharray": [3, 1.5] },
    centre: { "circle-color": OXBLOOD, "circle-radius": 4, "circle-stroke-color": PAPER, "circle-stroke-width": 1.5 },
  },
  // The Fog that would return washed in the oxblood of the compass, and the Legs that would join what is left pricked in ink.
  ignoringPreview: {
    returningFog: { "fill-color": OXBLOOD, "fill-opacity": 0.45 },
    joiningLegs: { "line-color": INK, "line-width": 3, "line-dasharray": [0, 2] },
  },
  // Written in sepia italics on a paper ribbon beside the feet, half a foot high; bold, ribbon and name, while the map
  // follows the explorer.
  explorerName: {
    ribbon: {
      free: engravedRibbon({ ink: INK, paper: PAPER, shade: PARCHMENT_DARK }),
      following: engravedRibbon({ ink: INK, paper: PAPER, shade: PARCHMENT_DARK, bold: true }),
    },
    // The glyph server has no bold italics.
    font: { free: ["Noto Sans Italic"], following: ["Noto Sans Bold"] },
    size: onFeetCurve(NAME_TO_FOOT),
    ribbonSize: onFeetCurve(NAME_TO_FOOT / RIBBON_TEXT_SIZE),
    offset: [2.1, 0],
    paint: { "text-color": SEPIA },
  },
  // A rose engraved in ink, its north point in oxblood; in faded ink while it can't find the explorer.
  compass: {
    drawing: (dimmed) =>
      dimmed
        ? engravedRose({ ink: FADED_INK, muted: FADED_INK, north: FADED_OXBLOOD, font: SERIF, opacity: 0.6 })
        : engravedRose({ ink: INK, muted: TARNISHED_INK, north: OXBLOOD, font: SERIF, opacity: 1 }),
  },
  interface: {
    "--map-background": AGED_PAPER,
    "--panel-background": PAPER,
    "--panel-ink": SEPIA,
    "--panel-muted": "#7a6040",
    "--panel-border": `1.5px solid ${INK}`,
    "--panel-radius": "2px",
    "--panel-shadow": "2px 3px 0 rgb(74 53 32 / 0.25)",
    "--button-background": INK,
    "--button-ink": PAPER,
    "--accent": OXBLOOD,
    "--accent-ink": PAPER,
    "--ornament": INK,
    "--error-ink": OXBLOOD,
    "--font": SERIF,
  },
  themeColor: AGED_PAPER,
  thematicNames: {
    es: { journal: "Bitácora", settings: "Instrumentos", import: "Asentar un viaje" },
    en: { journal: "Logbook", settings: "Instruments", import: "Log a voyage" },
  },
  pastTone: fadedSepia,
};
