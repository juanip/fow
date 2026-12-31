import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FillLayerSpecification,
  LineLayerSpecification,
  SymbolLayerSpecification,
} from "maplibre-gl";
import type { Side, Stance } from "../footprints.ts";
import type { ThematicNames } from "../i18n/thematic-names.ts";
import { type Tone, tonedSkin } from "./tone.ts";

export type FillPaint = NonNullable<FillLayerSpecification["paint"]>;
export type LinePaint = NonNullable<LineLayerSpecification["paint"]>;
export type CirclePaint = NonNullable<CircleLayerSpecification["paint"]>;
export type TextPaint = NonNullable<SymbolLayerSpecification["paint"]>;
export type IconPaint = NonNullable<SymbolLayerSpecification["paint"]>;
export type TextSize = NonNullable<SymbolLayerSpecification["layout"]>["text-size"];

/**
 * How a Skin draws the base map: a paint for each kind of feature it shows, and the typefaces and sizes of the names.
 * Which features show, and from which zoom, is the same for every Skin.
 */
export interface BaseMapLook {
  land: string;
  landcover: FillPaint;
  park: FillPaint;
  urban: FillPaint;
  water: FillPaint;
  waterway: LinePaint;
  building: FillPaint;
  minorRoad: LinePaint;
  majorRoad: LinePaint;
  motorway: LinePaint;
  boundary: LinePaint;
  names: {
    paint: TextPaint;
    /** Font stacks, named as the base map's glyph server names them. */
    streetFont: string[];
    streetSize: TextSize;
    placeFont: string[];
    /** May depend on the Known Place's `kind`: city, town, village or neighbourhood. */
    placeSize: TextSize;
  };
}

/**
 * How a Skin draws the Current Position: an image facing north, which the map turns to the explorer's heading and
 * tilts with itself, at a size that changes with the zoom.
 */
export interface CurrentPositionLook {
  /**
   * Built when the map first needs it, centred on the Current Position: one for each stance of the explorer's feet,
   * side by side while still, and stepping forward in turn while moving.
   */
  image: (stance: Stance) => ImageData;
  /** How many of the image's pixels make one pixel of the screen, at size 1. */
  pixelRatio: number;
  /** The image's scale, by zoom: small far out, so it hides little of the map; larger close up. */
  size: ExpressionSpecification;
}

/**
 * How a Skin draws the footprints the explorer leaves as they move: an image of each foot's print facing north, which
 * the map turns to the way the explorer faced, tilts with itself, sets aside from the path towards its own side, and
 * tints and fades as the print ages.
 */
export interface FootprintsLook {
  /**
   * Built when the map first needs it, centred: a signed-distance image, which the map fills with the paint's
   * `icon-color` and can surround with a halo.
   */
  image: (side: Side) => ImageData;
  /** How many of the image's pixels make one pixel of the screen, at size 1. */
  pixelRatio: number;
  /** The image's scale, by zoom. */
  size: ExpressionSpecification;
  /** How far from the path each print lies, towards its own side, in pixels of the screen at size 1. */
  sideways: number;
  /** How a print looks as it ages, from when it is left until it is gone: its paints read its age with `printAge`. */
  paint: IconPaint;
}

/**
 * A footprint's age, in milliseconds since it was left, for the paints of `FootprintsLook`; 0 until the map is told.
 * It changes every frame, so the map keeps it apart from the print's own properties.
 */
export const printAge: ExpressionSpecification = ["number", ["feature-state", "age"], 0];

/**
 * An image that a Skin stretches to fit a text, as MapLibre takes it: its stretchable parts, and the box the text is
 * fitted into, in the image's own pixels. The rest of it keeps its shape, at the image's scale.
 */
export interface StretchableImage {
  /** Built when the map first needs it. */
  image: () => ImageData;
  /** How many of the image's pixels make one pixel of the screen, at size 1. */
  pixelRatio: number;
  /** The spans, left to right, that stretch to fit the text's width. */
  stretchX: [number, number][];
  /** The spans, top to bottom, that stretch to fit the text's height. */
  stretchY: [number, number][];
  /** The box the text fits into: left, top, right, bottom. */
  content: [number, number, number, number];
}

/** A look in two states: while the map moves freely, and while it follows the explorer, which a drag stops. */
export interface WhileFollowing<T> {
  free: T;
  following: T;
}

/**
 * How a Skin shows the Explorer's Name beside the Current Position: written on an image stretched to fit it, upright on
 * the screen whichever way the map turns, growing with the zoom as the marker does. It shows whether the map follows the
 * explorer.
 */
export interface ExplorerNameLook {
  /** What the name is written on. */
  ribbon: WhileFollowing<StretchableImage>;
  /** A font stack, named as the base map's glyph server names it. */
  font: WhileFollowing<string[]>;
  /** The text's size by zoom, on the marker's curve. */
  size: ExpressionSpecification;
  /** The ribbon's scale by zoom: the parts of it that don't stretch grow with it, as the text does. */
  ribbonSize: ExpressionSpecification;
  /** Where the text starts, in ems from the Current Position: beside the feet, clear of them whichever way they face. */
  offset: [number, number];
  /** How the name's text is painted on the ribbon. */
  paint: TextPaint;
}

/**
 * How a Skin draws the compass, which stays bottom left in every Skin: a drawing with north up, which the interface turns
 * as the map turns. Tapping it finds the explorer, so it looks dimmed while the Current Position is unknown.
 */
export interface CompassLook {
  /** The drawing as SVG markup, in a 100 × 100 box centred on the compass, bright or dimmed. */
  drawing: (dimmed: boolean) => string;
}

/** The CSS custom properties the interface's stylesheet is written with: every Skin gives them all. */
export interface InterfaceProperties {
  "--map-background": string;
  "--panel-background": string;
  "--panel-ink": string;
  "--panel-muted": string;
  "--panel-border": string;
  "--panel-radius": string;
  "--panel-shadow": string;
  "--button-background": string;
  "--button-ink": string;
  /** The flaps and the Import action. */
  "--accent": string;
  "--accent-ink": string;
  /** The lines of the ornaments: the cartouche's frame. */
  "--ornament": string;
  "--error-ink": string;
  "--font": string;
}

/**
 * One of the interchangeable looks of the map and the interface. The map's layers, and the interface's structure, are
 * the same for every Skin: a Skin only says how each of them looks.
 */
export interface Skin {
  baseMap: BaseMapLook;
  /** The wash over the Explored Zone, under the Fog: a fill, and a line bleeding out along its edge. */
  wash: { fill: FillPaint; bleed: LinePaint };
  /** Over the Inferred Zone, under the Fog: it reads as Fog at about 50%, lighter than over the Transit Zone. */
  inferredZone: FillPaint;
  /** Over the Transit Zone, under the Fog: it reads as Fog at about 70%, the land still showing through. */
  transitZone: FillPaint;
  /** Opaque: nothing of the base map's detail shows through it. */
  fog: FillPaint;
  /** Lines along the Fog's frontier, the bottom one first. */
  fogEdge: LinePaint[];
  /** What shows of the land through the Fog: the water and the country borders. */
  silhouette: { water: FillPaint; borders: LinePaint };
  /** The images the paints use as patterns, by name, built when the map first needs them. */
  images: Record<string, () => ImageData>;
  /** Where the explorer stands, and which way they face. */
  currentPosition: CurrentPositionLook;
  /** The trail of prints the explorer leaves as they move, under the Current Position. */
  footprints: FootprintsLook;
  /** How the Explorer's Name shows beside the Current Position; null where this Skin doesn't show it. */
  explorerName: ExplorerNameLook | null;
  /**
   * The circle the user places while editing the map, within which Points are chosen, above the Fog and the names: its
   * inside, its edge, and its centre where the map was tapped.
   */
  editCircle: { fill: FillPaint; edge: LinePaint; centre: CirclePaint };
  /**
   * What ignoring the Points chosen would do, before it is done: the tint over where the Fog would return, above the
   * Fog and under the water's silhouette, and the dotted Legs that would join the Points left.
   */
  ignoringPreview: { returningFog: FillPaint; joiningLegs: LinePaint };
  /** The compass, bottom left. */
  compass: CompassLook;
  interface: InterfaceProperties;
  /** The colour of the browser's own interface around the app (`theme-color`). */
  themeColor: string;
  /** What the interface calls the domain concepts under this Skin, by locale key. */
  thematicNames: ThematicNames;
  /**
   * How every colour of this Skin turns while a Period is shown, so that the map, the Fog, the marker and the interface
   * read as the past even with the marker out of view. It says how one colour changes: `inThePast` applies it to all.
   */
  pastTone: Tone;
}

/** The Skin as it looks while a Period is shown: every colour of it in its own tone of the past. */
export const inThePast = (skin: Skin): Skin => tonedSkin(skin, skin.pastTone);

/** A value that changes with the zoom, through its values at world (2), country (7) and city (12) zoom. */
export const byZoom = (world: number, country: number, city: number): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  2,
  world,
  7,
  country,
  12,
  city,
];
