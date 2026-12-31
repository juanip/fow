import type { MultiPolygon, Position } from "geojson";
import type { Period } from "../shared/period.ts";
import { EARTH_RADIUS_METERS, MAX_LATITUDE, worldSizePx } from "../shared/web-mercator.ts";
import type { ZoneKind } from "../shared/zone-kind.ts";
import type { FogQueryResult } from "./fog.ts";

/**
 * A part of the map, in Web Mercator normalized to the world: x from 0 at 180° W to 1 at 180° E, y from 0 at the top
 * (the north end of the map) to 1 at its foot. And the zoom level it is seen at.
 */
export interface MercatorView {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  zoom: number;
}

/** What the zones' sizes follow: the Sight Radius, and the Minimum Visible Size. */
export interface FogSizes {
  sightRadiusMeters: number;
  minimumVisibleSizePx: number;
}

/** The Fog of a Period, as the map shows it at any moment. */
export interface PeriodFog {
  /**
   * The Explored, Inferred and Transit Zones in view, as a Fog Query tells them, that the Period has cleared by
   * `moment`: the index of the last of its Points reached, with a fraction while going on to the next one, along the
   * Legs and Inferred Legs that join the two (one that skips Points in between clears whole once its end is reached).
   * Its last Point's index, or more, clears all of it; below 0, nothing.
   */
  zonesAt(view: MercatorView, moment: number): FogQueryResult;
}

/** How far apart the samples of what clears are, in pixels of the screen. */
const SAMPLE_PX = 3;
/**
 * How many samples, at least, the Sight Radius spans: closer than where it spans this many at 3 px, the samples are
 * farther apart, keeping its circles as round at a fraction of the work.
 */
const SAMPLES_PER_RADIUS = 20;
/** How many times the Sight Radius a cell of the index of shapes is, at least. */
const CELL_RADII = 8;
/** How wide a cell of the index of shapes is, in pixels at the zoom level it is made for. */
const CELL_PX = 256;
/** How much of the view's size the samples reach beyond it on each side, so that panning reuses them. */
const MARGIN = 0.3;
/** How much of that margin the view may move into before the samples are taken anew. */
const INNER_MARGIN = 0.6 * MARGIN;
/** How many samples beyond the view its zones are drawn, so that their edges lie out of sight. */
const WINDOW_MARGIN_SAMPLES = 4;
/** How many cells of the index a shape may span before it is kept apart, and looked at whatever the view. */
const MOST_CELLS = 4;
/**
 * How close, in normalized Web Mercator, two shapes' ends must be for them to be taken as at the same place: about a
 * meter at the equator, less elsewhere. No cell `distinct` sorts shapes by is finer, so that they fit in its numbers.
 */
const SAME_PLACE = 1 / (2 * Math.PI * EARTH_RADIUS_METERS);
/** How long the straight stretches drawing a great-circle arc are, at most. */
const ARC_STEP_METERS = 50_000;
/** How long, in normalized Web Mercator, a Leg is when its arc is drawn in several stretches: about 50 km at the equator. */
const LONG_LEG = 50_000 / (2 * Math.PI * EARTH_RADIUS_METERS);
/** The highest zoom level the index of shapes is made for; closer, the one for it is used. */
const MAX_INDEX_ZOOM = 18;
/** How far the edge of a zone may stray from the samples' isoline, in samples, once simplified. */
const SIMPLIFY_SAMPLES = 0.3;
/** The Earth's mean radius, as the server's distances on the globe take it. */
const GLOBE_RADIUS_METERS = 6_371_009;

const KINDS: readonly ZoneKind[] = ["explored", "inferred", "transit"];
const EXPLORED = 0;
const INFERRED = 1;
const TRANSIT = 2;

/** Web Mercator x, normalized, of a longitude. */
const mercatorX = (lon: number) => (lon + 180) / 360;
/** Web Mercator y, normalized, of a latitude. */
function mercatorY(lat: number): number {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  return (1 - Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) / Math.PI) / 2;
}
/** The longitude and latitude at a normalized Web Mercator position. */
const lonLatOf = (x: number, y: number): Position => [
  x * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
];
/** How long `meters` on the ground are in normalized Web Mercator, at a latitude. */
const mercatorLength = (meters: number, lat: number) =>
  meters / (2 * Math.PI * EARTH_RADIUS_METERS * Math.cos((Math.min(Math.abs(lat), MAX_LATITUDE) * Math.PI) / 180));

/** A line on the map, in normalized Web Mercator (its x running on past the world's edges, so as not to jump), and the latitude of each vertex. */
interface Path {
  x: number[];
  y: number[];
  lat: number[];
}

/** The index of the shapes that clear the Fog at a zoom level, those that would draw as one with another dropped. */
interface ShapeIndex {
  cellSize: number;
  /** Each cell's shapes, by the cell's id. */
  cells: Map<number, number[]>;
  /** The shapes looked at whatever the view: those spanning many cells. */
  everywhere: number[];
}

/** The samples of what clears around the view, and how far through the moments of the Period they were stamped. */
interface Grid {
  zoom: number;
  /** Normalized Web Mercator per sample, and the position of sample (0, 0). */
  step: number;
  x0: number;
  y0: number;
  width: number;
  height: number;
  /** The view must stay within this for the samples to serve. */
  inner: { x0: number; y0: number; x1: number; y1: number };
  /** The Minimum Visible Size's radius, in samples. */
  minRadius: number;
  /** The shapes in or around the view, in the order the Period clears them, and the moment each clears. */
  shapes: number[];
  momentOf: Float64Array;
  /** How many of them are stamped, and the moment they are stamped as of. */
  stamped: number;
  moment: number;
  /** How much each sample is cleared, by each kind, from 0 to 1. */
  fields: [Float32Array, Float32Array, Float32Array];
  /** Whether anything inferred or transited is stamped. */
  some: [boolean, boolean, boolean];
}

/** An id of a cell of an index, from its column and row. */
const cellId = (column: number, row: number) => column * 4_194_304 + row;

/**
 * The Fog of a Period, computed in the browser: a grid of samples over the view, a few pixels apart, where what each of
 * its Points and of its Legs and Inferred Legs clears is stamped as the moment advances, turned into the zones' polygons.
 * Every Point clears its Sight Radius as Explored Zone, and each Leg and Inferred Leg the Sight Radius along its arc, as
 * its kind; none narrower on screen than the Minimum Visible Size. An area both explored and inferred or transited is
 * explored; one both inferred and transited, inferred. The Merge Distance isn't applied.
 */
export function periodFog(period: Period, sizes: FogSizes): PeriodFog {
  const { size, legs } = period;
  const x = new Float64Array(size);
  const y = new Float64Array(size);
  for (let index = 0; index < size; index++) {
    x[index] = mercatorX(period.lon[index] ?? 0);
    y[index] = mercatorY(period.lat[index] ?? 0);
  }
  // Shape `id` is the circle of the Point of that index or, past the Points, the Leg of that index past them.
  const kindOf = (id: number) => (id < size ? EXPLORED : KINDS.indexOf(legs[id - size]?.kind ?? "explored"));
  const momentOf = (id: number) => (id < size ? id : (legs[id - size]?.to ?? 0));

  /** The Legs' paths, worked out once, for the long ones. */
  const paths = new Map<number, Path>();
  const pathOf = (id: number): Path => {
    if (id < size) return { x: [x[id] ?? 0], y: [y[id] ?? 0], lat: [period.lat[id] ?? 0] };
    const known = paths.get(id);
    if (known) return known;
    const leg = legs[id - size];
    const path = leg ? arc(period, leg.from, leg.to) : { x: [], y: [], lat: [] };
    if (path.x.length > 2) paths.set(id, path);
    return path;
  };

  /** The order the Period clears its shapes in: each Point's circle after the Legs arriving at it. */
  const order: number[] = [];
  {
    let leg = 0;
    for (let point = 0; point < size; point++) {
      while (leg < legs.length && (legs[leg]?.to ?? 0) <= point) order.push(size + leg++);
      order.push(point);
    }
  }

  /** A shape's ends in normalized Web Mercator, the second the shorter way across the antimeridian, and its radius. */
  const endsOf = (id: number, minRadius: number) => {
    const leg = id < size ? undefined : legs[id - size];
    const a = leg ? leg.from : id;
    const b = leg ? leg.to : id;
    const ax = x[a] ?? 0;
    const ay = y[a] ?? 0;
    let bx = x[b] ?? 0;
    const by = y[b] ?? 0;
    if (bx - ax > 0.5) bx -= 1;
    else if (ax - bx > 0.5) bx += 1;
    const radius = Math.max(minRadius, mercatorLength(sizes.sightRadiusMeters, period.lat[a] ?? 0));
    return { ax, ay, bx, by, radius };
  };

  /**
   * The shapes of `shapes` but those that would draw as one with a shape before them, where none is narrower than
   * `minRadius`: the same kind of shape, whose ends fall in the same cells of a grid as the other's, so within a cell's
   * width of them. Only the first clears there, in the order given. A cell is `tolerance` wide, but never narrower than
   * an eighth of the shape's radius nor wider than half of it: the Fog may fall short of what a dropped shape clears
   * by up to a cell's diagonal, about a sixth of the Sight Radius where it is wide on screen. That is less than the
   * Points' own accuracy, and it keeps the many shapes of a place stayed at often from being drawn one by one.
   */
  const distinct = (shapes: readonly number[], minRadius: number, tolerance: number): number[] => {
    const kept: number[] = [];
    const circles = [new Set<number>(), new Set<number>(), new Set<number>()];
    const lines = [new Map<number, Set<number>>(), new Map<number, Set<number>>(), new Map<number, Set<number>>()];
    for (const id of shapes) {
      const kind = kindOf(id);
      const { ax, ay, bx, by, radius } = endsOf(id, minRadius);
      const snap = Math.max(SAME_PLACE, Math.min(radius / 2, Math.max(radius / 8, tolerance)));
      const sa = Math.round(ax / snap) * 67_108_864 + Math.round(ay / snap);
      if (Math.hypot(bx - ax, by - ay) > snap) {
        const sb = Math.round(bx / snap) * 67_108_864 + Math.round(by / snap);
        const ofKind = lines[kind];
        if (!ofKind) continue;
        const ends = ofKind.get(sa);
        if (ends?.has(sb)) continue;
        if (ends) ends.add(sb);
        else ofKind.set(sa, new Set([sb]));
      } else {
        const ofKind = circles[kind];
        if (!ofKind || ofKind.has(sa)) continue;
        ofKind.add(sa);
      }
      kept.push(id);
    }
    return kept;
  };

  /**
   * The shapes in the order the Period clears them, but those that would draw as one with another whatever the zoom
   * level (within an eighth of the Sight Radius, which no zoom level's index is finer than): each zoom level's index is
   * made from these.
   */
  let distinctShapes: number[] | null = null;
  const base = () => (distinctShapes ??= distinct(order, 0, 0));

  const indexes = new Map<number, ShapeIndex>();
  const indexFor = (zoom: number): ShapeIndex => {
    const known = indexes.get(zoom);
    if (known) return known;
    const world = worldSizePx(zoom);
    const cellSize = Math.max(CELL_PX / world, CELL_RADII * mercatorLength(sizes.sightRadiusMeters, 0));
    const minRadius = sizes.minimumVisibleSizePx / 2 / world;
    const index: ShapeIndex = { cellSize, cells: new Map(), everywhere: [] };
    /** Keeps a shape in the cells its box (`x0` to `x1`, `y0` to `y1`, within `reach`) touches, or apart if many. */
    const keep = (id: number, x0: number, y0: number, x1: number, y1: number, reach: number) => {
      const c0 = Math.floor((x0 - reach) / cellSize);
      const c1 = Math.floor((x1 + reach) / cellSize);
      const r0 = Math.floor((y0 - reach) / cellSize);
      const r1 = Math.floor((y1 + reach) / cellSize);
      if (c1 - c0 > MOST_CELLS || r1 - r0 > MOST_CELLS || x0 - reach < 0 || x1 + reach > 1) {
        index.everywhere.push(id);
        return;
      }
      for (let column = c0; column <= c1; column++) {
        for (let row = r0; row <= r1; row++) {
          const cell = cellId(column, row);
          const list = index.cells.get(cell);
          if (list) list.push(id);
          else index.cells.set(cell, [id]);
        }
      }
    };
    // Shapes closer than this to one before them can hardly be told from it on screen: within a quarter of a sample at
    // this zoom level, and so within half of one at any zoom level the index serves (up to twice as close).
    for (const id of distinct(base(), minRadius, SAMPLE_PX / 4 / world)) {
      const { ax, ay, bx, by, radius } = endsOf(id, minRadius);
      if (id >= size && Math.hypot(bx - ax, by - ay) > LONG_LEG) {
        // Long: its arc may bow away from its ends.
        const path = pathOf(id);
        keep(id, Math.min(...path.x), Math.min(...path.y), Math.max(...path.x), Math.max(...path.y), radius);
      } else keep(id, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), radius);
    }
    indexes.set(zoom, index);
    return index;
  };

  let grid: Grid | null = null;

  const buildGrid = (view: MercatorView, zoom: number): Grid => {
    const world = worldSizePx(zoom);
    const latitude = (Math.atan(Math.sinh(Math.PI * (1 - (view.y0 + view.y1)))) * 180) / Math.PI;
    const radiusPx = mercatorLength(sizes.sightRadiusMeters, latitude) * world;
    const samplePx = Math.max(SAMPLE_PX, radiusPx / SAMPLES_PER_RADIUS);
    const step = samplePx / world;
    const marginX = (view.x1 - view.x0) * MARGIN;
    const marginY = (view.y1 - view.y0) * MARGIN;
    const x0 = Math.floor((view.x0 - marginX) / step) * step;
    const y0 = Math.floor((view.y0 - marginY) / step) * step;
    const width = Math.ceil((view.x1 + marginX - x0) / step) + 1;
    const height = Math.ceil((view.y1 + marginY - y0) / step) + 1;
    const index = indexFor(Math.max(0, Math.min(MAX_INDEX_ZOOM, Math.floor(zoom))));
    const found = new Set<number>(index.everywhere);
    const c0 = Math.floor(x0 / index.cellSize);
    const c1 = Math.floor((x0 + width * step) / index.cellSize);
    const r0 = Math.floor(y0 / index.cellSize);
    const r1 = Math.floor((y0 + height * step) / index.cellSize);
    for (let column = c0; column <= c1; column++) {
      for (let row = r0; row <= r1; row++) {
        for (const id of index.cells.get(cellId(column, row)) ?? []) found.add(id);
      }
    }
    const inView = [...found].sort((a, b) => momentOf(a) - momentOf(b) || (a < size ? 1 : 0) - (b < size ? 1 : 0) || a - b);
    const samples = width * height;
    const inner = INNER_MARGIN;
    return {
      zoom,
      step,
      x0,
      y0,
      width,
      height,
      inner: {
        x0: view.x0 - (view.x1 - view.x0) * inner,
        y0: view.y0 - (view.y1 - view.y0) * inner,
        x1: view.x1 + (view.x1 - view.x0) * inner,
        y1: view.y1 + (view.y1 - view.y0) * inner,
      },
      minRadius: sizes.minimumVisibleSizePx / 2 / samplePx,
      shapes: inView,
      momentOf: Float64Array.from(inView, momentOf),
      stamped: 0,
      moment: -Infinity,
      fields: [new Float32Array(samples), new Float32Array(samples), new Float32Array(samples)],
      some: [false, false, false],
    };
  };

  /**
   * Stamps a shape, or its first `fraction` along its path, into a field of `width` samples, whose sample (0, 0) is
   * the grid's (`left`, `top`).
   */
  const stamp = (
    g: Grid,
    id: number,
    fraction: number,
    field: Float32Array,
    window: { left: number; top: number; width: number; height: number },
  ) => {
    const whole = pathOf(id);
    const path = fraction < 1 ? cut(whole, fraction) : whole;
    const radii = path.lat.map((lat) => Math.max(g.minRadius, mercatorLength(sizes.sightRadiusMeters, lat) / g.step));
    for (const shift of [0, -1, 1]) {
      const px = path.x.map((value) => (value + shift - g.x0) / g.step - window.left);
      const py = path.y.map((value) => (value - g.y0) / g.step - window.top);
      const segments = Math.max(1, px.length - 1);
      for (let segment = 0; segment < segments; segment++) {
        const next = Math.min(segment + 1, px.length - 1);
        stampCapsule(
          field,
          window.width,
          window.height,
          px[segment] ?? 0,
          py[segment] ?? 0,
          px[next] ?? 0,
          py[next] ?? 0,
          Math.max(radii[segment] ?? 0, radii[next] ?? 0),
        );
      }
    }
  };

  return {
    zonesAt(view, moment) {
      const zoom = Math.round(view.zoom * 4) / 4;
      let g = grid;
      const within =
        g !== null && view.x0 >= g.inner.x0 && view.y0 >= g.inner.y0 && view.x1 <= g.inner.x1 && view.y1 <= g.inner.y1;
      if (!g || g.zoom !== zoom || !within) g = grid = buildGrid(view, zoom);
      if (moment < g.moment) {
        for (const field of g.fields) field.fill(0);
        g.stamped = 0;
        g.some = [false, false, false];
      }
      const whole = { left: 0, top: 0, width: g.width, height: g.height };
      while (g.stamped < g.shapes.length && (g.momentOf[g.stamped] ?? Infinity) <= moment) {
        const id = g.shapes[g.stamped++] ?? 0;
        const kind = kindOf(id);
        g.some[kind] = true;
        const field = g.fields[kind];
        if (field) stamp(g, id, 1, field, whole);
      }
      g.moment = moment;

      // Only the view, and a few samples around it, is drawn: the grid's margin is there for panning.
      const left = Math.max(0, Math.floor((view.x0 - g.x0) / g.step) - WINDOW_MARGIN_SAMPLES);
      const top = Math.max(0, Math.floor((view.y0 - g.y0) / g.step) - WINDOW_MARGIN_SAMPLES);
      const width = Math.min(g.width, Math.ceil((view.x1 - g.x0) / g.step) + WINDOW_MARGIN_SAMPLES + 1) - left;
      const height = Math.min(g.height, Math.ceil((view.y1 - g.y0) / g.step) + WINDOW_MARGIN_SAMPLES + 1) - top;
      const window = { left, top, width, height };
      const cropped = (source: Float32Array) => {
        const out = new Float32Array(width * height);
        for (let row = 0; row < height; row++) {
          const from = (top + row) * g.width + left;
          out.set(source.subarray(from, from + width), row * width);
        }
        return out;
      };
      const some = [...g.some];
      const fields = g.fields.map((field, kind) => (kind === EXPLORED || some[kind] ? cropped(field) : null));
      // The Legs and Inferred Legs going on to the next Point from the one before it grow along their arcs. A Leg that
      // skips Points in between clears whole once the next Point is reached.
      const reached = Math.floor(moment);
      const fraction = moment - reached;
      if (fraction > 0) {
        for (let at = g.stamped; at < g.shapes.length && (g.momentOf[at] ?? Infinity) === reached + 1; at++) {
          const id = g.shapes[at] ?? 0;
          if (id < size || legs[id - size]?.from !== reached) continue;
          const kind = kindOf(id);
          some[kind] = true;
          const field = fields[kind] ?? new Float32Array(width * height);
          fields[kind] = field;
          stamp(g, id, fraction, field, window);
        }
      }
      return zonesOf(fields, some, width, height, (ring) => {
        const positions: Position[] = [];
        for (let at = 0; at < ring.length; at += 2) {
          positions.push(lonLatOf(g.x0 + ((ring[at] ?? 0) + left) * g.step, g.y0 + ((ring[at + 1] ?? 0) + top) * g.step));
        }
        // Closed, as GeoJSON's rings are.
        const [first] = positions;
        if (first) positions.push(first);
        return positions;
      });
    },
  };
}

/** The zones the fields of each kind clear, as a Fog Query tells them, with the rings put on the map by `place`. */
function zonesOf(
  fields: (Float32Array | null)[],
  some: boolean[],
  width: number,
  height: number,
  place: (ring: number[]) => Position[],
): FogQueryResult {
  const [explored, inferred, transit] = fields;
  const samples = width * height;
  const polygons = (field: Float32Array): Position[][][] =>
    polygonsOf(nest(contour(field, width, height))).map((polygon) => polygon.map(place));
  const zones: FogQueryResult = { type: "FeatureCollection", features: [] };
  const add = (zone: ZoneKind, coordinates: Position[][][]) => {
    if (coordinates.length > 0) {
      zones.features.push({ type: "Feature", properties: { zone }, geometry: { type: "MultiPolygon", coordinates } });
    }
  };
  if (explored) add("explored", polygons(explored));
  const beyondExplored = (field: Float32Array, also: Float32Array | null | undefined) => {
    const out = new Float32Array(samples);
    for (let at = 0; at < samples; at++) {
      out[at] = Math.min(field[at] ?? 0, 1 - (explored?.[at] ?? 0), 1 - (also?.[at] ?? 0));
    }
    return out;
  };
  if (inferred && some[INFERRED]) add("inferred", polygons(beyondExplored(inferred, null)));
  if (transit && some[TRANSIT]) add("transit", polygons(beyondExplored(transit, some[INFERRED] ? inferred : null)));
  if (zones.features.some((feature) => feature.properties.zone !== "explored")) {
    const all = new Float32Array(samples);
    for (let at = 0; at < samples; at++) {
      all[at] = Math.max(explored?.[at] ?? 0, inferred?.[at] ?? 0, transit?.[at] ?? 0);
    }
    const outline: MultiPolygon = { type: "MultiPolygon", coordinates: polygons(all) };
    zones.outline = outline;
  }
  return zones;
}

/**
 * Stamps a capsule, the samples within `radius` of the segment from (ax, ay) to (bx, by), into a field, keeping in
 * each sample the most it is cleared: 1 within, 0 beyond, and a sample's share across the edge. The field's outermost
 * samples are left alone, so that every edge closes within it.
 */
function stampCapsule(
  field: Float32Array,
  width: number,
  height: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
): void {
  const left = Math.max(1, Math.floor(Math.min(ax, bx) - radius - 1));
  const right = Math.min(width - 2, Math.ceil(Math.max(ax, bx) + radius + 1));
  const top = Math.max(1, Math.floor(Math.min(ay, by) - radius - 1));
  const bottom = Math.min(height - 2, Math.ceil(Math.max(ay, by) + radius + 1));
  if (left > right || top > bottom) return;
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  for (let row = top; row <= bottom; row++) {
    const start = row * width;
    for (let column = left; column <= right; column++) {
      let along = length2 > 0 ? ((column - ax) * dx + (row - ay) * dy) / length2 : 0;
      along = along < 0 ? 0 : along > 1 ? 1 : along;
      const ex = ax + along * dx - column;
      const ey = ay + along * dy - row;
      const cleared = radius - Math.sqrt(ex * ex + ey * ey) + 0.5;
      if (cleared <= 0) continue;
      const value = cleared > 1 ? 1 : cleared;
      const at = start + column;
      if (value > (field[at] ?? 0)) field[at] = value;
    }
  }
}

/** The path of a Leg between two Points of a Period: its great-circle arc, in straight stretches where it is long. */
function arc(period: Period, from: number, to: number): Path {
  const radians = Math.PI / 180;
  const lat1 = (period.lat[from] ?? 0) * radians;
  const lon1 = (period.lon[from] ?? 0) * radians;
  const lat2 = (period.lat[to] ?? 0) * radians;
  const lon2 = (period.lon[to] ?? 0) * radians;
  const haversine =
    Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  const angle = 2 * Math.asin(Math.min(1, Math.sqrt(haversine)));
  const stretches = Math.max(1, Math.ceil((angle * GLOBE_RADIUS_METERS) / ARC_STEP_METERS));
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
function cut(path: Path, fraction: number): Path {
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

// Marching squares: the half-cleared isoline of a field, as closed rings of flat [x, y, x, y…] in samples.

let firstNeighbour = new Int32Array(0);
let secondNeighbour = new Int32Array(0);
let visited = new Uint8Array(0);
let insideBits = new Uint8Array(0);

/**
 * The rings where a field crosses one half, its outermost samples taken as 0 so that every ring closes, simplified.
 * The buffers are shared between calls, and left as they were found.
 */
function contour(field: Float32Array, width: number, height: number): number[][] {
  const value = (column: number, row: number) =>
    column <= 0 || row <= 0 || column >= width - 1 || row >= height - 1 ? 0 : (field[row * width + column] ?? 0);
  // Edge ids: the horizontal edge from (x, y) to (x + 1, y) is 2 (y w + x); the vertical one to (x, y + 1), one more.
  // An edge the isoline crosses joins two of its segments: its two neighbours.
  const edges = 2 * width * height;
  if (firstNeighbour.length < edges) {
    firstNeighbour = new Int32Array(edges).fill(-1);
    secondNeighbour = new Int32Array(edges).fill(-1);
    visited = new Uint8Array(edges);
  }
  if (insideBits.length < width * height) insideBits = new Uint8Array(width * height);
  const inside = insideBits;
  inside.fill(0, 0, width * height);
  let any = false;
  for (let row = 1; row < height - 1; row++) {
    for (let column = 1; column < width - 1; column++) {
      if ((field[row * width + column] ?? 0) >= 0.5) {
        inside[row * width + column] = 1;
        any = true;
      }
    }
  }
  if (!any) return [];
  const used: number[] = [];
  const link = (a: number, b: number) => {
    if (firstNeighbour[a] === -1) {
      firstNeighbour[a] = b;
      used.push(a);
    } else secondNeighbour[a] = b;
    if (firstNeighbour[b] === -1) {
      firstNeighbour[b] = a;
      used.push(b);
    } else secondNeighbour[b] = a;
  };
  for (let row = 0; row < height - 1; row++) {
    const here = row * width;
    const below = here + width;
    for (let column = 0; column < width - 1; column++) {
      const code =
        (inside[here + column] ?? 0) |
        ((inside[here + column + 1] ?? 0) << 1) |
        ((inside[below + column + 1] ?? 0) << 2) |
        ((inside[below + column] ?? 0) << 3);
      if (code === 0 || code === 15) continue;
      const topEdge = 2 * (here + column);
      const bottomEdge = 2 * (below + column);
      const leftEdge = topEdge + 1;
      const rightEdge = topEdge + 3;
      switch (code) {
        case 1:
        case 14:
          link(leftEdge, topEdge);
          break;
        case 2:
        case 13:
          link(topEdge, rightEdge);
          break;
        case 3:
        case 12:
          link(leftEdge, rightEdge);
          break;
        case 4:
        case 11:
          link(rightEdge, bottomEdge);
          break;
        case 6:
        case 9:
          link(topEdge, bottomEdge);
          break;
        case 7:
        case 8:
          link(leftEdge, bottomEdge);
          break;
        default: {
          // A saddle: the centre's value tells which corners join.
          const centre =
            (value(column, row) + value(column + 1, row) + value(column + 1, row + 1) + value(column, row + 1)) / 4 >=
            0.5;
          if ((code === 5) === centre) {
            link(topEdge, rightEdge);
            link(leftEdge, bottomEdge);
          } else {
            link(leftEdge, topEdge);
            link(rightEdge, bottomEdge);
          }
        }
      }
    }
  }
  const rings: number[][] = [];
  for (const start of used) {
    if (visited[start]) continue;
    const ring: number[] = [];
    let previous = -1;
    let current = start;
    for (;;) {
      visited[current] = 1;
      const cell = current >> 1;
      const column = cell % width;
      const row = (cell - column) / width;
      if ((current & 1) === 0) {
        const a = value(column, row);
        const b = value(column + 1, row);
        ring.push(column + (0.5 - a) / (b - a), row);
      } else {
        const a = value(column, row);
        const b = value(column, row + 1);
        ring.push(column, row + (0.5 - a) / (b - a));
      }
      const next = firstNeighbour[current] !== previous ? (firstNeighbour[current] ?? -1) : (secondNeighbour[current] ?? -1);
      previous = current;
      current = next;
      if (current < 0 || current === start || visited[current]) break;
    }
    if (ring.length >= 6) {
      const simple = simplified(ring, SIMPLIFY_SAMPLES);
      if (simple.length >= 6) {
        simple.push(simple[0] ?? 0, simple[1] ?? 0);
        rings.push(simple);
      }
    }
  }
  for (const edge of used) {
    firstNeighbour[edge] = -1;
    secondNeighbour[edge] = -1;
    visited[edge] = 0;
  }
  return rings;
}

/** A closed flat ring, without its closing vertex, simplified (Douglas–Peucker) within `tolerance` samples. */
function simplified(ring: number[], tolerance: number): number[] {
  const vertices = ring.length / 2;
  if (vertices < 8) return ring;
  const keep = new Uint8Array(vertices);
  const vx = (at: number) => ring[2 * (at % vertices)] ?? 0;
  const vy = (at: number) => ring[2 * (at % vertices) + 1] ?? 0;
  // The ring is split at its first vertex and the one farthest from it.
  let farthest = 0;
  let most = -1;
  for (let at = 1; at < vertices; at++) {
    const distance = (vx(at) - vx(0)) ** 2 + (vy(at) - vy(0)) ** 2;
    if (distance > most) {
      most = distance;
      farthest = at;
    }
  }
  keep[0] = 1;
  keep[farthest] = 1;
  const tolerance2 = tolerance * tolerance;
  const stack: [number, number][] = [
    [0, farthest],
    [farthest, vertices],
  ];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [a, b] = span;
    const dx = vx(b) - vx(a);
    const dy = vy(b) - vy(a);
    const length2 = dx * dx + dy * dy || 1;
    let worst = -1;
    let worstDistance = tolerance2;
    for (let at = a + 1; at < b; at++) {
      const cross = (vx(at) - vx(a)) * dy - (vy(at) - vy(a)) * dx;
      const distance = (cross * cross) / length2;
      if (distance > worstDistance) {
        worstDistance = distance;
        worst = at;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let at = 0; at < vertices; at++) if (keep[at]) out.push(vx(at), vy(at));
  return out;
}

/** A ring, how deep it lies within others (0: within none), and the ring it lies directly within. */
interface Nested {
  ring: number[];
  depth: number;
  parent: number;
}

/** The signed area of a flat ring, without its closing vertex. */
function areaOf(ring: number[]): number {
  let area = 0;
  for (let at = 0, before = ring.length - 2; at < ring.length; before = at, at += 2) {
    area += (ring[before] ?? 0) * (ring[at + 1] ?? 0) - (ring[at] ?? 0) * (ring[before + 1] ?? 0);
  }
  return area / 2;
}

/** Whether a point lies within a flat ring. */
function within(px: number, py: number, ring: number[]): boolean {
  let inside = false;
  for (let at = 0, before = ring.length - 2; at < ring.length; before = at, at += 2) {
    const xi = ring[at] ?? 0;
    const yi = ring[at + 1] ?? 0;
    const xj = ring[before] ?? 0;
    const yj = ring[before + 1] ?? 0;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** How many cells across, at most, the boxes of the rings are sorted into, to find which rings may lie around another. */
const NEST_CELLS = 64;

/**
 * Each ring with how deep it lies within the others, which never cross, and the one it lies directly within: the
 * smallest of those around it. The rings that may be around one are found by the cells of a grid its first vertex is
 * in, which hold the rings whose boxes touch them.
 */
function nest(rings: number[][]): Nested[] {
  const items = rings.map((ring) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let at = 0; at < ring.length; at += 2) {
      x0 = Math.min(x0, ring[at] ?? 0);
      x1 = Math.max(x1, ring[at] ?? 0);
      y0 = Math.min(y0, ring[at + 1] ?? 0);
      y1 = Math.max(y1, ring[at + 1] ?? 0);
    }
    return { ring, area: Math.abs(areaOf(ring)), box: [x0, y0, x1, y1] as const, depth: 0, parent: -1 };
  });
  const largestFirst = items.map((_, at) => at).sort((a, b) => (items[b]?.area ?? 0) - (items[a]?.area ?? 0));
  let width = 0;
  let height = 0;
  for (const { box } of items) {
    width = Math.max(width, box[2]);
    height = Math.max(height, box[3]);
  }
  const cellSize = Math.max(1, Math.max(width, height) / NEST_CELLS);
  const columns = Math.floor(width / cellSize) + 1;
  const rows = Math.floor(height / cellSize) + 1;
  const cell = (x: number, y: number) =>
    Math.min(rows - 1, Math.max(0, Math.floor(y / cellSize))) * columns +
    Math.min(columns - 1, Math.max(0, Math.floor(x / cellSize)));
  /** Each cell's rings, by their positions in `largestFirst`, from the largest. */
  const cells = new Map<number, number[]>();
  for (let position = 0; position < largestFirst.length; position++) {
    const item = items[largestFirst[position] ?? 0];
    if (!item) continue;
    const [x0, y0, x1, y1] = item.box;
    const first = cell(x0, y0);
    const last = cell(x1, y1);
    for (let row = Math.floor(first / columns); row <= Math.floor(last / columns); row++) {
      for (let column = first % columns; column <= last % columns; column++) {
        const at = row * columns + column;
        const list = cells.get(at);
        if (list) list.push(position);
        else cells.set(at, [position]);
      }
    }
  }
  for (let position = 0; position < largestFirst.length; position++) {
    const item = items[largestFirst[position] ?? 0];
    if (!item) continue;
    const px = item.ring[0] ?? 0;
    const py = item.ring[1] ?? 0;
    const candidates = cells.get(cell(px, py)) ?? [];
    // The smallest of the larger rings around it: the last of them before it, from the largest.
    let from = candidates.length - 1;
    while (from >= 0 && (candidates[from] ?? 0) >= position) from--;
    for (let at = from; at >= 0; at--) {
      const larger = largestFirst[candidates[at] ?? 0] ?? 0;
      const around = items[larger];
      if (!around) continue;
      const [x0, y0, x1, y1] = around.box;
      if (px < x0 || px > x1 || py < y0 || py > y1) continue;
      if (within(px, py, around.ring)) {
        item.parent = larger;
        item.depth = around.depth + 1;
        break;
      }
    }
  }
  return items.map(({ ring, depth, parent }) => ({ ring, depth, parent }));
}

/** A flat ring wound the other way round. */
function reversed(ring: number[]): number[] {
  const out: number[] = [];
  for (let at = ring.length - 2; at >= 0; at -= 2) out.push(ring[at] ?? 0, ring[at + 1] ?? 0);
  return out;
}

/**
 * The polygons the rings make: each ring at an even depth an outer ring, with those directly within it its holes. They
 * are wound as the server's zones are, outer rings clockwise on the map and holes counter-clockwise, which is what tells
 * a hole from a polygon of its own when drawn: in samples, whose y grows southwards, outer rings have a positive area.
 */
function polygonsOf(nested: Nested[]): number[][][] {
  const wound = (ring: number[], outer: boolean) => (areaOf(ring) > 0 === outer ? ring : reversed(ring));
  const polygons = new Map<number, number[][]>();
  nested.forEach((item, at) => {
    if (item.depth % 2 === 0) polygons.set(at, [wound(item.ring, true)]);
  });
  for (const item of nested) {
    if (item.depth % 2 === 1) polygons.get(item.parent)?.push(wound(item.ring, false));
  }
  return [...polygons.values()];
}

/**
 * The part of the map a Period clears, in longitudes and latitudes (west, south, east and north): around its Points and
 * the arcs of its Legs and Inferred Legs, which bow away from their ends when long. Null for a Period without Points.
 */
export function boundsOf(period: Period): [number, number, number, number] | null {
  if (period.size === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const include = (lon: number, lat: number) => {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  };
  for (let index = 0; index < period.size; index++) include(period.lon[index] ?? 0, period.lat[index] ?? 0);
  for (const leg of period.legs) {
    const path = arc(period, leg.from, leg.to);
    if (path.x.length <= 2) continue;
    path.x.forEach((x, at) => {
      // Within the one world the map shows.
      include(Math.max(-180, Math.min(180, x * 360 - 180)), path.lat[at] ?? 0);
    });
  }
  return [west, south, east, north];
}
