/** Bare feet drawn in ink, for the Skins that show the explorer walking. */

import type { Side, Stance } from "../footprints.ts";

/** The toes, as x, y and radii in units of the foot's length, on a right foot pointing up: the big toe inner, left. */
const TOES: readonly (readonly [number, number, number, number])[] = [
  [-0.085, -0.385, 0.075, 0.095],
  [0.035, -0.405, 0.048, 0.06],
  [0.115, -0.37, 0.042, 0.052],
  [0.175, -0.315, 0.037, 0.045],
  [0.215, -0.245, 0.032, 0.038],
];

/** A bare footprint: a right foot pointing up, of length 1, centred on the origin. */
function footPath(): Path2D {
  const path = new Path2D();
  // The ball and the outer edge down to the heel, in one blob: a wide forefoot, a narrow outer arch, a round heel.
  path.moveTo(-0.15, -0.2);
  path.bezierCurveTo(-0.17, -0.33, 0.12, -0.36, 0.19, -0.2);
  path.bezierCurveTo(0.23, -0.1, 0.2, 0.02, 0.16, 0.12);
  path.bezierCurveTo(0.13, 0.2, 0.17, 0.3, 0.12, 0.42);
  path.bezierCurveTo(0.07, 0.5, -0.11, 0.5, -0.13, 0.38);
  path.bezierCurveTo(-0.15, 0.27, -0.06, 0.2, -0.03, 0.1);
  // The inner arch bites into the print.
  path.bezierCurveTo(0.0, 0.02, -0.02, -0.05, -0.1, -0.08);
  path.bezierCurveTo(-0.16, -0.11, -0.14, -0.16, -0.15, -0.2);
  path.closePath();
  for (const [x, y, rx, ry] of TOES) {
    path.moveTo(x + rx, y);
    path.ellipse(x, y, rx, ry, -0.15, 0, Math.PI * 2);
  }
  return path;
}

/** The colours of a pair of feet engraved in ink. */
export interface EngravedInk {
  ink: string;
  /** The paper's colour: the fine hatching over the ink, and the rim that sets the feet apart from the map below. */
  paper: string;
}

/** A square canvas off the page, `size` pixels a side; a page's own where the browser has no other (Safari before 16.4). */
function canvas(size: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(size, size);
  const element = document.createElement("canvas");
  element.width = size;
  element.height = size;
  return element;
}

/** How far from the middle each foot of a pair stands, in units of the foot's length. */
const PAIR_GAP = 0.2;
/** How far ahead of the middle a foot stepping forward stands, and the other behind, in units of the foot's length. */
const STEP = 0.18;

/** How far ahead each foot of a pair stands in `stance`, in units of the foot's length: the left's, then the right's. */
function stepsIn(stance: Stance): [left: number, right: number] {
  if (stance === "leftAhead") return [STEP, -STEP];
  if (stance === "rightAhead") return [-STEP, STEP];
  return [0, 0];
}

/**
 * A pair of bare feet toes up, side by side or one a step ahead as `stance` says, engraved in ink: filled, crossed by
 * fine diagonal hatching of paper, and rimmed with paper. They fill `size` × `size` pixels, each foot `footLength` of
 * them long, centred. A foot a step ahead needs some room: `size` should be at least 1.4 times `footLength`.
 */
export function engravedFeet(size: number, footLength: number, { ink, paper }: EngravedInk, stance: Stance): ImageData {
  const context = canvas(size).getContext("2d");
  if (!context) throw new Error("No 2D canvas to draw the feet on");
  const foot = footPath();
  const [leftStep, rightStep] = stepsIn(stance);
  for (const [side, step] of [
    [-1, leftStep],
    [1, rightStep],
  ] as const) {
    context.save();
    context.translate(size / 2 + side * PAIR_GAP * footLength, size / 2 - step * footLength);
    // The left foot is the right one mirrored.
    context.scale(side * footLength, footLength);
    context.lineJoin = "round";
    context.strokeStyle = paper;
    context.globalAlpha = 0.85;
    context.lineWidth = 3 / footLength;
    context.stroke(foot);
    context.globalAlpha = 1;
    context.fillStyle = ink;
    context.fill(foot);
    context.clip(foot);
    context.strokeStyle = paper;
    context.globalAlpha = 0.35;
    context.lineWidth = 1.2 / footLength;
    const spacing = 4 / footLength;
    context.beginPath();
    for (let d = -1; d < 1; d += spacing) {
      context.moveTo(d - 0.5, -0.5);
      context.lineTo(d + 0.5, 0.5);
    }
    context.stroke();
    context.restore();
  }
  return context.getImageData(0, 0, size, size);
}

/**
 * One bare footprint, toes up, as an image for the map to tint and haze (a signed-distance image): black, its edge
 * blurred, so that the map can spread a halo around it like wet ink bleeding into the paper. It fills `size` × `size`
 * pixels, the foot `footLength` of them long, centred.
 */
export function blurredFootprint(size: number, footLength: number, side: Side): ImageData {
  const context = canvas(size).getContext("2d");
  if (!context) throw new Error("No 2D canvas to draw the footprint on");
  // Where the browser can't blur a canvas (Safari before 18), the print's edge stays sharp: only the halo is thinner.
  context.filter = "blur(2px)";
  context.translate(size / 2, size / 2);
  // The left foot is the right one mirrored.
  context.scale(side === "left" ? -footLength : footLength, footLength);
  context.fillStyle = "#000";
  context.fill(footPath());
  return context.getImageData(0, 0, size, size);
}
