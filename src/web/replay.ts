import { timeZoneOf, type Period, type PeriodLeg } from "../shared/period.ts";
import { mercatorX, mercatorY } from "../shared/web-mercator.ts";
import type { LatLon } from "./lat-lon.ts";
import { arc, distanceBetween, pointAlong, type Path } from "./period-arc.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** How near the place where the marker last stopped a Point must be, in meters, to be skipped: it takes no time. */
const STILL_METERS = 50;
/** How long walking a meter takes, at 3 km/h, in milliseconds: no stretch takes longer. */
const WALKING_MS_PER_METER = HOUR / 3000;
/** How long a Replay lasts to begin with, about, in seconds. */
const STARTING_SECONDS = 30;
/**
 * The Replay's speeds, in milliseconds of replay time per second: 5, 15 and 30 min; 1, 3, 6 and 12 h; 1 and 3 days;
 * 1 week; 1 month.
 */
const SPEEDS: readonly number[] = [
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  3 * DAY,
  7 * DAY,
  30 * DAY,
];
/** The speeds added at either end of the list when a Replay would last far from 30 seconds even at that end. */
const SLOWER_SPEED = MINUTE;
const FASTER_SPEED = 90 * DAY;
/** How many times faster or slower than the end of the list a Replay must want to be for another step there. */
const FAR_FROM_THE_LIST = 1.7;

/** What joins a Point with the one before it: nothing, or a Leg or an Inferred Leg, the transit one told apart. */
const UNJOINED = 0;
const JOINED = 1;
const TRANSITED = 2;

/** Where the marker is, which way it faces, in degrees clockwise from north, and what the map and the clock show then. */
export interface ReplayMoment {
  /**
   * How far through the Period's Points the Fog has cleared, as `PeriodFog.zonesAt` takes it: the index of the last
   * Point reached, with the fraction of the way on to the next one.
   */
  moment: number;
  marker: { position: LatLon; heading: number };
  /** The recorded time the clock tells, in milliseconds since 1970, and the time zone of where the marker is. */
  clock: { time: number; timeZone: string };
}

/** A local day (`YYYY-MM-DD`) and when the Replay reaches its first Point, in replay time (milliseconds). */
export interface DayStart {
  day: string;
  at: number;
}

/** The Replay of a Period: how long it lasts, in replay time (milliseconds), and what it shows at each moment of it. */
export interface Replay {
  readonly length: number;
  /** Where each local day starts, in replay time: when the marker reaches its first Point. In order, one for each day. */
  readonly dayStarts: readonly DayStart[];
  /**
   * When the marker jumps, in replay time, in order: where it reaches a Point that nothing joins with the one before,
   * not even a Leg that skips Points and passes over both. It is then at the Point it jumps to, and was at the place
   * it left at the moment before.
   */
  readonly jumps: readonly number[];
  /** What it shows at `at`, in replay time: from 0, its first Point, to its length, everything cleared. */
  at(at: number): ReplayMoment;
  /**
   * When it first shows `moment`, as `ReplayMoment.moment` tells it, in replay time: a Point's index is when the
   * marker reaches it, and a fraction of the way on to the next Point that fraction of the time it takes.
   */
  timeOf(moment: number): number;
}

/** Which way one place lies from another, in degrees clockwise from north. */
function bearing(from: LatLon, to: LatLon): number {
  const radians = Math.PI / 180;
  const lat1 = from.lat * radians;
  const lat2 = to.lat * radians;
  const lon = (to.lon - from.lon) * radians;
  const y = Math.sin(lon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon);
  return ((Math.atan2(y, x) / radians) % 360 + 360) % 360;
}

/** The place at a normalized Web Mercator position, its longitude within the one world. */
function placeAt(x: number, y: number): LatLon {
  const lon = ((((x * 360) % 360) + 360) % 360) - 180;
  return { lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, lon };
}

/**
 * The Replay of a Period: a marker goes from Point to Point in the order of the History, clearing the Fog as it goes,
 * in replay time, which is recorded time shortened.
 *
 * - A Point within 50 m of where the marker last stopped (its anchor) takes no time, and the marker doesn't move: what
 *   it clears clears at once. A Point joined to the one before by a Transit Leg is never skipped, however near.
 * - Otherwise the marker goes on to it, and it becomes the anchor. Where a Leg or an Inferred Leg joins it with the
 *   Point before, the marker goes along it in the time since that Point (the last one at the anchor: the time stayed
 *   there isn't part of the way), but never longer than walking the distance from the anchor at 3 km/h. A flight thus
 *   takes as long as it took. Where nothing joins them, the marker jumps there, taking no time.
 * - A Leg that skips Points (of Sporadic Sources) joins, as it would, each stretch between them that nothing of its own
 *   joins: a flight with a photo on the way still takes as long as it took. A stretch's own Leg or Inferred Leg always
 *   wins over it. The Leg itself clears whole once the marker gets to its end.
 * - The clock runs with the recorded time up to each stretch's end, jumping over what is shortened, and tells it in the
 *   time zone of the end nearer the marker.
 */
export function replayOf(period: Period): Replay {
  const { size } = period;
  const linkOf = (leg: PeriodLeg) => (leg.kind === "transit" ? TRANSITED : JOINED);
  // What joins each Point with the one before: a Leg or an Inferred Leg of its own; or else, a Leg that skips Points
  // and passes over both.
  const joined = new Uint8Array(size);
  const passedOver = new Uint8Array(size);
  for (const leg of period.legs) {
    if (leg.from === leg.to - 1) joined[leg.to] = Math.max(joined[leg.to] ?? UNJOINED, linkOf(leg));
    else {
      for (let point = leg.from + 1; point <= leg.to; point++) {
        passedOver[point] = Math.max(passedOver[point] ?? UNJOINED, linkOf(leg));
      }
    }
  }
  for (let point = 1; point < size; point++) if (joined[point] === UNJOINED) joined[point] = passedOver[point] ?? UNJOINED;

  /** When the marker reaches each Point, in replay time; the anchor it stands at once there; and where it faces. */
  const reachedAt = new Float64Array(size);
  const anchorOf = new Int32Array(size);
  const headingOf = new Float64Array(size).fill(Number.NaN);
  const jumps: number[] = [];
  let anchor = 0;
  let at = 0;
  for (let point = 1; point < size; point++) {
    const meters = distanceBetween(period, anchor, point);
    const link = joined[point] ?? UNJOINED;
    if (meters > STILL_METERS || link === TRANSITED) {
      if (link !== UNJOINED) {
        const since = Math.max(0, (period.time[point] ?? 0) - (period.time[point - 1] ?? 0));
        at += Math.min(since, meters * WALKING_MS_PER_METER);
        headingOf[point] = bearing(placeOf(anchor), placeOf(point));
      } else jumps.push(at);
      anchor = point;
    }
    reachedAt[point] = at;
    anchorOf[point] = anchor;
  }
  // Where the way is unknown, at the first Point and after a jump, the marker faces where it goes next.
  let ahead = 0;
  for (let point = size - 1; point >= 0; point--) {
    const heading = headingOf[point] ?? Number.NaN;
    if (Number.isNaN(heading)) headingOf[point] = ahead;
    else ahead = heading;
  }
  const length = at;
  const dayStarts = period.days.map((run) => ({ day: run.value, at: reachedAt[run.first] ?? 0 }));

  function placeOf(point: number): LatLon {
    return { lat: period.lat[point] ?? 0, lon: period.lon[point] ?? 0 };
  }

  /** The last Point reached at `at`: every Point skipped or jumped to at that moment, included. */
  const reachedBy = (at: number) => {
    let low = 0;
    let high = size - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((reachedAt[middle] ?? 0) <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  let lastPath: { to: number; path: Path } | null = null;
  const pathTo = (point: number) => {
    if (lastPath?.to !== point) lastPath = { to: point, path: arc(period, point - 1, point) };
    return lastPath.path;
  };

  return {
    length,
    dayStarts,
    jumps,
    timeOf(moment) {
      const wanted = Math.max(0, Math.min(size - 1, moment));
      const reached = Math.floor(wanted);
      const from = reachedAt[reached] ?? 0;
      const to = reached + 1 < size ? (reachedAt[reached + 1] ?? from) : from;
      return from + (wanted - reached) * (to - from);
    },
    at(wanted) {
      const at = Math.max(0, Math.min(length, wanted));
      const reached = reachedBy(at);
      const next = reached + 1;
      const from = reachedAt[reached] ?? 0;
      const to = next < size ? (reachedAt[next] ?? 0) : from;
      if (to <= at) {
        const stop = anchorOf[reached] ?? 0;
        return {
          moment: reached,
          marker: { position: placeOf(stop), heading: headingOf[stop] ?? 0 },
          clock: { time: period.time[reached] ?? 0, timeZone: timeZoneOf(period, reached) },
        };
      }
      // On the way from the anchor to the next Point, along the Leg or Inferred Leg from the Point before it, which
      // lies at most 50 m from the anchor: the marker starts from the anchor, and joins the Leg's arc as it goes.
      const fraction = (at - from) / (to - from);
      const along = pointAlong(pathTo(next), fraction);
      const stop = anchorOf[reached] ?? 0;
      let offsetX = mercatorX(period.lon[stop] ?? 0) - mercatorX(period.lon[reached] ?? 0);
      if (offsetX > 0.5) offsetX -= 1;
      else if (offsetX < -0.5) offsetX += 1;
      const offsetY = mercatorY(period.lat[stop] ?? 0) - mercatorY(period.lat[reached] ?? 0);
      const position = placeAt(along.x + offsetX * (1 - fraction), along.y + offsetY * (1 - fraction));
      const target = placeOf(next);
      const heading =
        Math.abs(position.lat - target.lat) + Math.abs(position.lon - target.lon) > 1e-7
          ? bearing(position, target)
          : (headingOf[next] ?? 0);
      return {
        moment: reached + fraction,
        marker: { position, heading },
        clock: {
          time: (period.time[next] ?? 0) - (to - at),
          timeZone: timeZoneOf(period, fraction < 0.5 ? reached : next),
        },
      };
    },
  };
}

/** Whether one of the `jumps` (in order) falls after the moment `before` and up to the moment `after`, included. */
export function jumpedBetween(jumps: readonly number[], before: number, after: number): boolean {
  if (after <= before) return false;
  // The first jump after `before`, if any.
  let low = 0;
  let high = jumps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((jumps[middle] ?? 0) <= before) low = middle + 1;
    else high = middle;
  }
  return low < jumps.length && (jumps[low] ?? Infinity) <= after;
}

/**
 * The speeds a Replay of `length` (replay time, in milliseconds) can play at, in replay time per second, slowest first,
 * and the index of the one it starts at: that bringing it nearest to 30 seconds. When even an end of the spec's list
 * is far from it, one more step is added at that end: 1 min, or 3 months.
 */
export function speedsFor(length: number): { speeds: readonly number[]; speedStep: number } {
  const wanted = length / STARTING_SECONDS;
  const speeds = [...SPEEDS];
  if (wanted * FAR_FROM_THE_LIST < (SPEEDS[0] ?? 0)) speeds.unshift(SLOWER_SPEED);
  if (wanted > (SPEEDS.at(-1) ?? 0) * FAR_FROM_THE_LIST) speeds.push(FASTER_SPEED);
  if (wanted <= 0) return { speeds, speedStep: 0 };
  let speedStep = 0;
  const away = (step: number) => Math.abs(Math.log(wanted / step));
  speeds.forEach((step, index) => {
    if (away(step) < away(speeds[speedStep] ?? 0)) speedStep = index;
  });
  return { speeds, speedStep };
}
