/** A random number generator that gives the same numbers for the same seed, so textures look the same on every load. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/**
 * Fractal value noise in [0, 1] on a `size`×`size` square that tiles seamlessly: `cells` lattice cells across at the
 * coarsest octave, each further octave twice as fine and half as strong.
 */
export function tileableNoise(size: number, cells: number, octaves: number, seed: number): Float32Array {
  const random = seededRandom(seed);
  const noise = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let octave = 0; octave < octaves; octave++) {
    const n = cells * 2 ** octave;
    const lattice = Array.from({ length: n * n }, random);
    const at = (x: number, y: number) => lattice[(y % n) * n + (x % n)] ?? 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n;
        const fy = (y / size) * n;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const sx = smoothstep(fx - x0);
        const sy = smoothstep(fy - y0);
        const top = at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx;
        const bottom = at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx;
        noise[y * size + x] = (noise[y * size + x] ?? 0) + amplitude * (top * (1 - sy) + bottom * sy);
      }
    }
    total += amplitude;
    amplitude /= 2;
  }
  return noise.map((value) => value / total);
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

export type Rgb = [number, number, number];

/** A `#rrggbb` colour's channels. */
export const rgb = (color: string): Rgb => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as Rgb;

/** The colour `t` of the way from `a` to `b`. */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((value, i) => value + ((b[i] ?? 0) - value) * t) as Rgb;

/**
 * A canvas off the page, `width` × `height` pixels (square unless told); a page's own where the browser has no other
 * (Safari before 16.4).
 */
export function canvas(width: number, height = width): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  return element;
}
