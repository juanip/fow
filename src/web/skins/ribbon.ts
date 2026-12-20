/** A ribbon drawn in ink on paper, for the Skins that write the Explorer's Name on one. */

import type { StretchableImage } from "./skin.ts";
import { canvas } from "./textures.ts";

/** How high on the screen, in pixels, the text the ribbon is drawn for is at size 1. */
export const RIBBON_TEXT_SIZE = 12;

/** The ribbon's image, in pixels at twice the screen's density: for a text `RIBBON_TEXT_SIZE` high at size 1. */
const WIDTH = 128;
const HEIGHT = 36;
const PIXEL_RATIO = 2;
/** The band's edges, and how deep the notch cut into each of its ends is. */
const TOP = 4;
const BOTTOM = 32;
const NOTCH = 12;
/** The thin rules along the band, inside its edges. */
const RULE_INSET = 4;

/** The colours of an engraved ribbon, and how heavy its ink is. */
export interface RibbonInk {
  ink: string;
  paper: string;
  /** The paper where the band folds away, at its ends. */
  shade: string;
  /** Bold: its edges and rules drawn in heavier strokes. */
  bold?: boolean;
}

/**
 * A band of paper with a notch cut into each end, edged in ink with a thin rule along it inside, its ends shaded where
 * they fold away: stretched along its middle to fit the name, its ends and edges keeping their shape.
 */
export function engravedRibbon({ ink, paper, shade, bold = false }: RibbonInk): StretchableImage {
  const middle = (TOP + BOTTOM) / 2;
  const weight = bold ? 1.8 : 1;
  return {
    image: () => {
      const context = canvas(WIDTH, HEIGHT).getContext("2d");
      if (!context) throw new Error("No 2D canvas to draw the ribbon on");
      const band = new Path2D();
      band.moveTo(1, TOP);
      band.lineTo(WIDTH - 1, TOP);
      band.lineTo(WIDTH - 1 - NOTCH, middle);
      band.lineTo(WIDTH - 1, BOTTOM);
      band.lineTo(1, BOTTOM);
      band.lineTo(1 + NOTCH, middle);
      band.closePath();

      const fold = context.createLinearGradient(0, 0, WIDTH, 0);
      fold.addColorStop(0, shade);
      fold.addColorStop(0.2, paper);
      fold.addColorStop(0.8, paper);
      fold.addColorStop(1, shade);
      context.fillStyle = fold;
      context.fill(band);

      context.lineJoin = "round";
      context.strokeStyle = ink;
      context.lineWidth = 2.5 * weight;
      context.stroke(band);

      context.globalAlpha = bold ? 0.9 : 0.6;
      context.lineWidth = weight;
      context.beginPath();
      for (const y of [TOP + RULE_INSET, BOTTOM - RULE_INSET]) {
        context.moveTo(NOTCH + 6, y);
        context.lineTo(WIDTH - NOTCH - 6, y);
      }
      context.stroke();
      return context.getImageData(0, 0, WIDTH, HEIGHT);
    },
    pixelRatio: PIXEL_RATIO,
    // The notched ends keep their shape, and the rules their thickness.
    stretchX: [[30, WIDTH - 30]],
    stretchY: [[TOP + RULE_INSET + 4, BOTTOM - RULE_INSET - 4]],
    content: [22, TOP + RULE_INSET + 2, WIDTH - 22, BOTTOM - RULE_INSET - 2],
  };
}
