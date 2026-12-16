/** A place on the globe, in degrees. */
export interface Place {
  lat: number;
  lon: number;
}

type Vector = [x: number, y: number, z: number];

/** The Earth's mean radius: on a sphere, the distances it measures stray under 0.5% from the ellipsoid's. */
const EARTH_RADIUS_METERS = 6_371_009;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;

function vectorOf({ lat, lon }: Place): Vector {
  return [
    Math.cos(radians(lat)) * Math.cos(radians(lon)),
    Math.cos(radians(lat)) * Math.sin(radians(lon)),
    Math.sin(radians(lat)),
  ];
}

function placeOf([x, y, z]: Vector): [lat: number, lon: number] {
  return [degrees(Math.atan2(z, Math.hypot(x, y))), degrees(Math.atan2(y, x))];
}

const plus = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vector, factor: number): Vector => [a[0] * factor, a[1] * factor, a[2] * factor];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vector) => times(a, 1 / Math.sqrt(dot(a, a)));

/**
 * The shorter great-circle arc between two places that aren't antipodal, worked out on a sphere: the places along
 * it, and the places a given distance across it.
 */
export function greatCircleArc(from: Place, to: Place) {
  const start = vectorOf(from);
  const end = vectorOf(to);
  const angle = Math.acos(Math.min(1, dot(start, end)));
  // Perpendicular to the arc's plane: the direction to its left, everywhere along it.
  const left = unit(cross(start, end));
  const along = (fraction: number): Vector =>
    plus(
      times(start, Math.sin((1 - fraction) * angle) / Math.sin(angle)),
      times(end, Math.sin(fraction * angle) / Math.sin(angle)),
    );
  return {
    /** The place this fraction of the way along the arc. */
    at: (fraction: number) => placeOf(along(fraction)),
    /** The place this many meters to the left of the arc (negative: right), this fraction of the way along it. */
    across: (fraction: number, meters: number) => {
      const turn = meters / EARTH_RADIUS_METERS;
      return placeOf(plus(times(along(fraction), Math.cos(turn)), times(left, Math.sin(turn))));
    },
  };
}
