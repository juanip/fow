/** A compass rose engraved in ink, for the Skins that draw the compass as one. */

/** How an engraved compass rose looks: its inks, the N's typeface, and how much of it shows. */
export interface RoseLook {
  /** The rings, the north–south needle and the N. */
  ink: string;
  /** The east–west cross, behind the needle. */
  muted: string;
  /** The needle's north half. */
  north: string;
  /** A font stack for the N, as CSS takes it. */
  font: string;
  /** How much of the rose shows, from 0 to 1. */
  opacity: number;
}

/**
 * An engraved compass rose, north up, as SVG markup in a 100 × 100 box: two rings, the dotted one inside, a needle
 * pointing north and south over a cross pointing east and west, its north half inked apart, and an N above.
 */
export function engravedRose({ ink, muted, north, font, opacity }: RoseLook): string {
  return `
    <g opacity="${String(opacity)}">
      <g fill="none" stroke="${ink}" stroke-width="1.5">
        <circle cx="50" cy="50" r="38" />
        <circle cx="50" cy="50" r="33" stroke-dasharray="2 3" />
      </g>
      <path fill="${ink}" d="M50 10 58 50 50 90 42 50Z" />
      <path fill="${muted}" d="M10 50 50 42 90 50 50 58Z" />
      <path fill="${north}" d="M50 10 58 50H42Z" />
      <text x="50" y="9" text-anchor="middle" fill="${ink}" font-size="11" font-family='${font}'>N</text>
    </g>`;
}
