import type { ZoneKind } from "./zone-kind.ts";

/**
 * A Period as the API answers it: its Points and what joins them, written compactly, since a Period may hold the whole
 * History. Lists of numbers are written as the difference from the value before (the first one from 0), so that what
 * changes little takes few characters: neighbouring Points lie close together, and close in time.
 */
export interface CompactPeriod {
  /** The Points, in the order of the History. */
  points: {
    /** Latitudes and longitudes, in millionths of a degree (about a tenth of a meter), as differences. */
    lat: number[];
    lon: number[];
    /** Moments, in whole seconds since 1970 (UTC), as differences. */
    time: number[];
  };
  /** Runs of Points one after the other on the same local day: the index of each run's first Point, and its day. */
  days: { first: number[]; day: string[] };
  /** Runs of Points one after the other in the same time zone: the index of each run's first Point, and its zone. */
  timeZones: { first: number[]; timeZone: string[] };
  /**
   * The Legs and Inferred Legs, by the Point each arrives at and then the one it leaves: the index of the Point it
   * arrives at (as differences), how many Points before that one it leaves from, and its kind, a letter for each.
   */
  legs: { to: number[]; back: number[]; kinds: string };
  /**
   * The places the Period's own Points make known (the Known Place rule, over the Period alone), the larger kinds first
   * and the most populated first within a kind. Each is told by the Point that made it known, or else by the Leg, with
   * how far along it the place comes within reach: a place's `point` is -1 where a Leg made it known, and its `leg` is
   * -1 where a Point did.
   */
  places: {
    id: number[];
    /** A letter for each kind. */
    kinds: string;
    /** Positions, in millionths of a degree. */
    lat: number[];
    lon: number[];
    name: string[];
    point: number[];
    /** The index of the Leg, among `legs`. */
    leg: number[];
    /** How far along the Leg, in thousandths: 1000 for one that skips Points, which clears whole at its end. */
    along: number[];
  };
}

/** The kinds of place the Gazetteer knows, from the largest to the smallest. */
export type PlaceKind = "city" | "town" | "village" | "neighbourhood";

/** A place the Period's own Points make known. */
export interface PeriodPlace {
  id: number;
  kind: PlaceKind;
  lat: number;
  lon: number;
  /** In the language the Period was asked for. */
  name: string;
  /** The Point that made it known (its index), or -1 where a Leg did. */
  point: number;
  /** The Leg that made it known (its index among the Period's `legs`), or -1 where a Point did. */
  leg: number;
  /** How far along that Leg the place comes within reach, from 0 to 1. */
  along: number;
}

/** A Leg or an Inferred Leg of a Period, between two of its Points (their indexes), and the zone it clears. */
export interface PeriodLeg {
  from: number;
  to: number;
  kind: ZoneKind;
}

/** A run of Points one after the other that share a value: the index of its first Point, and the value. */
interface Run {
  first: number;
  value: string;
}

/**
 * A Period as the map works with it: its Points, in the order of the History, as columns (the Point at an index is
 * found at that index of each), and the Legs and Inferred Legs that join them.
 */
export interface Period {
  /** How many Points it has. */
  readonly size: number;
  /** Latitude and longitude of each Point, in degrees. */
  readonly lat: Float64Array;
  readonly lon: Float64Array;
  /** When each Point was recorded, in milliseconds since 1970 (UTC), to the second. */
  readonly time: Float64Array;
  readonly legs: readonly PeriodLeg[];
  readonly days: readonly Run[];
  readonly timeZones: readonly Run[];
  /** The Known Places the Period's Points make, the larger kinds first, and the most populated first within a kind. */
  readonly places: readonly PeriodPlace[];
}

/** One of a Period's Points, whole. */
export interface PeriodPoint {
  lat: number;
  lon: number;
  /** As `toISOString` writes it. */
  recordedAt: string;
  /** As `YYYY-MM-DD`. */
  day: string;
  timeZone: string;
}

const KIND_LETTERS: Record<ZoneKind, string> = { explored: "e", inferred: "i", transit: "t" };
const LETTER_KINDS = new Map(Object.entries(KIND_LETTERS).map(([kind, letter]) => [letter, kind as ZoneKind]));

const PLACE_KIND_LETTERS: Record<PlaceKind, string> = { city: "c", town: "t", village: "v", neighbourhood: "n" };
const LETTER_PLACE_KINDS = new Map(Object.entries(PLACE_KIND_LETTERS).map(([kind, letter]) => [letter, kind as PlaceKind]));

/** How many parts a Leg is divided in, for telling how far along it a place comes within reach. */
const ALONG_PARTS = 1000;

/** How many units of the compact form a degree is. */
const UNITS_PER_DEGREE = 1_000_000;

/** Each value as the difference from the one before it. */
function differences(values: readonly number[]): number[] {
  return values.map((value, index) => value - (index > 0 ? (values[index - 1] ?? 0) : 0));
}

/** The values back from their differences, scaled by `scale`. */
function summed(differences: readonly number[], scale: number): Float64Array {
  const values = new Float64Array(differences.length);
  let value = 0;
  differences.forEach((difference, index) => {
    value += difference;
    values[index] = value * scale;
  });
  return values;
}

/** The runs of the same value among `values`, one after the other. */
function runsOf(values: readonly string[]): { first: number[]; value: string[] } {
  const first: number[] = [];
  const value: string[] = [];
  values.forEach((current, index) => {
    if (index === 0 || current !== values[index - 1]) {
      first.push(index);
      value.push(current);
    }
  });
  return { first, value };
}

/**
 * A Known Place as the server has it: made known by the Point `point`, or else by the Leg between the Points `leg.from`
 * and `leg.to`, `along` of the way (from 0 to 1) where it comes within reach.
 */
export interface ToldPlace {
  id: number;
  kind: PlaceKind;
  lat: number;
  lon: number;
  name: string;
  madeBy: { point: number } | { leg: { from: number; to: number }; along: number };
}

/**
 * A Period written compactly, from its Points in the order of the History (positions in degrees, moments in seconds
 * since 1970, local days as `YYYY-MM-DD`) and its Legs and Inferred Legs, in any order.
 */
export function compactPeriod(
  points: { lat: readonly number[]; lon: readonly number[]; seconds: readonly number[]; day: readonly string[]; timeZone: readonly string[] },
  legs: readonly PeriodLeg[],
  places: readonly ToldPlace[] = [],
): CompactPeriod {
  const sorted = legs.toSorted((a, b) => a.to - b.to || a.from - b.from);
  const legIndexes = new Map(sorted.map((leg, index) => [`${String(leg.from)}:${String(leg.to)}`, index]));
  const days = runsOf(points.day);
  const timeZones = runsOf(points.timeZone);
  return {
    points: {
      lat: differences(points.lat.map((lat) => Math.round(lat * UNITS_PER_DEGREE))),
      lon: differences(points.lon.map((lon) => Math.round(lon * UNITS_PER_DEGREE))),
      time: differences(points.seconds.map(Math.floor)),
    },
    days: { first: days.first, day: days.value },
    timeZones: { first: timeZones.first, timeZone: timeZones.value },
    legs: {
      to: differences(sorted.map((leg) => leg.to)),
      back: sorted.map((leg) => leg.to - leg.from),
      kinds: sorted.map((leg) => KIND_LETTERS[leg.kind]).join(""),
    },
    places: {
      id: places.map((place) => place.id),
      kinds: places.map((place) => PLACE_KIND_LETTERS[place.kind]).join(""),
      lat: places.map((place) => Math.round(place.lat * UNITS_PER_DEGREE)),
      lon: places.map((place) => Math.round(place.lon * UNITS_PER_DEGREE)),
      name: places.map((place) => place.name),
      point: places.map((place) => ("point" in place.madeBy ? place.madeBy.point : -1)),
      leg: places.map((place) => {
        if (!("leg" in place.madeBy)) return -1;
        const { from, to } = place.madeBy.leg;
        return legIndexes.get(`${String(from)}:${String(to)}`) ?? -1;
      }),
      along: places.map((place) => ("leg" in place.madeBy ? Math.round(place.madeBy.along * ALONG_PARTS) : 0)),
    },
  };
}

/** The Period a compact answer writes. */
export function expandPeriod(compact: CompactPeriod): Period {
  const lat = summed(compact.points.lat, 1 / UNITS_PER_DEGREE);
  const lon = summed(compact.points.lon, 1 / UNITS_PER_DEGREE);
  const time = summed(compact.points.time, 1000);
  const to = summed(compact.legs.to, 1);
  const legs = [...to].map((arrival, index): PeriodLeg => {
    const kind = LETTER_KINDS.get(compact.legs.kinds[index] ?? "");
    if (!kind) throw new Error(`A Leg of the Period has an unknown kind: ${compact.legs.kinds[index] ?? "none"}`);
    return { from: arrival - (compact.legs.back[index] ?? 0), to: arrival, kind };
  });
  const runs = (first: readonly number[], values: readonly string[]): Run[] =>
    first.map((index, run) => ({ first: index, value: values[run] ?? "" }));
  return {
    size: lat.length,
    lat,
    lon,
    time,
    legs,
    days: runs(compact.days.first, compact.days.day),
    timeZones: runs(compact.timeZones.first, compact.timeZones.timeZone),
    places: compact.places.id.map((id, index): PeriodPlace => {
      const kind = LETTER_PLACE_KINDS.get(compact.places.kinds[index] ?? "");
      if (!kind) throw new Error(`A place of the Period has an unknown kind: ${compact.places.kinds[index] ?? "none"}`);
      return {
        id,
        kind,
        lat: (compact.places.lat[index] ?? 0) / UNITS_PER_DEGREE,
        lon: (compact.places.lon[index] ?? 0) / UNITS_PER_DEGREE,
        name: compact.places.name[index] ?? "",
        point: compact.places.point[index] ?? -1,
        leg: compact.places.leg[index] ?? -1,
        along: (compact.places.along[index] ?? 0) / ALONG_PARTS,
      };
    }),
  };
}

/**
 * When a place becomes known as the Replay goes through the Period, as `PeriodFog.zonesAt` takes a moment: the index of
 * the Point that made it known, or, where a Leg did, the index of the Point it leaves from with the fraction of the way
 * on to the next at which the place comes within reach (a Leg that skips Points clears whole once its end is reached).
 */
export function knownAt(period: Pick<Period, "legs">, place: Pick<PeriodPlace, "point" | "leg" | "along">): number {
  const leg = period.legs[place.leg];
  if (!leg) return place.point;
  return leg.from === leg.to - 1 ? leg.from + place.along : leg.to;
}

/** The value of the run a Point is in. */
function valueAt(runs: readonly Run[], index: number): string {
  let low = 0;
  let high = runs.length - 1;
  let found = "";
  while (low <= high) {
    const middle = (low + high) >> 1;
    const run = runs[middle];
    if (!run) break;
    if (run.first <= index) {
      found = run.value;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** The local day of the Point at `index`, as `YYYY-MM-DD`. */
export function dayOf(period: Period, index: number): string {
  return valueAt(period.days, index);
}

/** The time zone of where the Point at `index` was recorded. */
export function timeZoneOf(period: Period, index: number): string {
  return valueAt(period.timeZones, index);
}

/** The Point at `index`, whole. */
export function pointOf(period: Period, index: number): PeriodPoint {
  return {
    lat: period.lat[index] ?? Number.NaN,
    lon: period.lon[index] ?? Number.NaN,
    recordedAt: new Date(period.time[index] ?? Number.NaN).toISOString(),
    day: dayOf(period, index),
    timeZone: timeZoneOf(period, index),
  };
}
