import type { Period } from "../shared/period.ts";
import { mercatorX, mercatorY } from "../shared/web-mercator.ts";

/** How long the straight stretches drawing a great-circle arc are, at most. */
const ARC_STEP_METERS = 50_000;
/** The Earth's mean radius, as the server's distances on the globe take it. */
const GLOBE_RADIUS_METERS = 6_371_009;

/**
 * A line on the map, in normalized Web Mercator (its x running on past the world's edges, so as not to jump), and the
 * latitude of each vertex.
 */
export interface Path {
  x: number[];
  y: number[];
  lat: number[];
}

/** The distance between two Points of a Period on the globe, along its great circle, in meters. */
export function distanceBetween(period: Period, a: number, b: number): number {
  const radians = Math.PI / 180;
  const lat1 = (period.lat[a] ?? 0) * radians;
  const lat2 = (period.lat[b] ?? 0) * radians;
  const haversine =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin((((period.lon[b] ?? 0) - (period.lon[a] ?? 0)) * radians) / 2) ** 2;
  return 2 * GLOBE_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

/** The path of a Leg between two Points of a Period: its great-circle arc, in straight stretches where it is long. */
export function arc(period: Period, from: number, to: number): Path {
  const radians = Math.PI / 180;
  const lat1 = (period.lat[from] ?? 0) * radians;
  const lon1 = (period.lon[from] ?? 0) * radians;
  const lat2 = (period.lat[to] ?? 0) * radians;
  const lon2 = (period.lon[to] ?? 0) * radians;
  const meters = distanceBetween(period, from, to);
  const angle = meters / GLOBE_RADIUS_METERS;
  const stretches = Math.max(1, Math.ceil(meters / ARC_STEP_METERS));
  const path: Path = { x: [], y: [], lat: [] };
  let previousLon: number | null = null;
  for (let at = 0; at <= stretches; at++) {
    let lat: number;
    let lon: number;
    if (stretches === 1 || angle === 0) {
      lat = at === 0 ? lat1 : lat2;
      lon = at === 0 ? lon1 : lon2;
    } else {
      const share = at / stretches;
      const a = Math.sin((1 - share) * angle) / Math.sin(angle);
      const b = Math.sin(share * angle) / Math.sin(angle);
      const cx = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
      const cy = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
      const cz = a * Math.sin(lat1) + b * Math.sin(lat2);
      lat = Math.atan2(cz, Math.hypot(cx, cy));
      lon = Math.atan2(cy, cx);
    }
    let degrees = lon / radians;
    // Past the antimeridian, the longitude runs on rather than jumping back.
    if (previousLon !== null) {
      while (degrees - previousLon > 180) degrees -= 360;
      while (degrees - previousLon < -180) degrees += 360;
    }
    previousLon = degrees;
    path.x.push(mercatorX(degrees));
    path.y.push(mercatorY(lat / radians));
    path.lat.push(lat / radians);
  }
  return path;
}

/** The first part of a path, `fraction` of its length on the map. */
export function cut(path: Path, fraction: number): Path {
  const out: Path = { x: [path.x[0] ?? 0], y: [path.y[0] ?? 0], lat: [path.lat[0] ?? 0] };
  if (fraction <= 0 || path.x.length < 2) return out;
  const lengths = [0];
  for (let at = 1; at < path.x.length; at++) {
    lengths.push(
      (lengths[at - 1] ?? 0) +
        Math.hypot((path.x[at] ?? 0) - (path.x[at - 1] ?? 0), (path.y[at] ?? 0) - (path.y[at - 1] ?? 0)),
    );
  }
  const target = fraction * (lengths.at(-1) ?? 0);
  for (let at = 1; at < path.x.length; at++) {
    const reached = lengths[at] ?? 0;
    if (reached >= target) {
      const before = lengths[at - 1] ?? 0;
      const share = (target - before) / (reached - before || 1);
      const mix = (values: number[]) => (values[at - 1] ?? 0) + ((values[at] ?? 0) - (values[at - 1] ?? 0)) * share;
      out.x.push(mix(path.x));
      out.y.push(mix(path.y));
      out.lat.push(mix(path.lat));
      break;
    }
    out.x.push(path.x[at] ?? 0);
    out.y.push(path.y[at] ?? 0);
    out.lat.push(path.lat[at] ?? 0);
  }
  return out;
}

/** Where a path is `fraction` of its length along it, on the map: its x, y and latitude. */
export function pointAlong(path: Path, fraction: number): { x: number; y: number; lat: number } {
  const part = cut(path, Math.min(1, fraction));
  const last = part.x.length - 1;
  return { x: part.x[last] ?? 0, y: part.y[last] ?? 0, lat: part.lat[last] ?? 0 };
}
