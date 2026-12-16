import { positionSignal } from "../test/support/timeline-builder.ts";

/**
 * A large synthetic History, written as an Android `Timeline.json`: years of the days of a made-up person who lives in
 * Buenos Aires, commutes, goes out, explores on weekends and travels a few times a year, by road or by plane. Only
 * public city centers and random spots around them are used, never anyone's History (ADR 0003).
 *
 * It is generated as it is written, so that neither it nor whoever reads it holds it whole, and it is the same for the
 * same options.
 */
export interface SyntheticHistoryOptions {
  /** The first day, from its midnight in UTC. */
  start: Date;
  /** How many days of History. A longer History with the same start and seed begins with the shorter one. */
  days: number;
  seed: number;
}

/** A place on the globe, in degrees. */
interface Place {
  lat: number;
  lon: number;
}

interface City extends Place {
  name: string;
}

/** Public city centers. */
const HOME_CITY: City = { name: "Buenos Aires", lat: -34.6037, lon: -58.3816 };
const TRIP_CITIES: City[] = [
  { name: "Montevideo", lat: -34.9058, lon: -56.1913 },
  { name: "Rosario", lat: -32.9468, lon: -60.6393 },
  { name: "Córdoba", lat: -31.4167, lon: -64.1833 },
  { name: "Mendoza", lat: -32.8895, lon: -68.8458 },
  { name: "Mar del Plata", lat: -38.0023, lon: -57.5575 },
  { name: "Santiago", lat: -33.4372, lon: -70.6506 },
  { name: "São Paulo", lat: -23.5505, lon: -46.6333 },
  { name: "Lima", lat: -12.0464, lon: -77.0428 },
  { name: "Bariloche", lat: -41.1335, lon: -71.3103 },
  { name: "Madrid", lat: 40.4168, lon: -3.7038 },
  { name: "Rome", lat: 41.9028, lon: 12.4964 },
  { name: "Istanbul", lat: 41.0082, lon: 28.9784 },
  { name: "New York", lat: 40.7128, lon: -74.006 },
  { name: "Tokyo", lat: 35.6762, lon: 139.6503 },
];

/** Beyond this distance a trip is by plane; closer, by road. */
const FLIGHT_DISTANCE_METERS = 700_000;
const EARTH_RADIUS_METERS = 6_371_009;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How often the phone records a position, in ms, while staying somewhere and while on the move. */
const STAYING_EVERY = 2 * MINUTE;
const MOVING_EVERY = 15_000;
/** Speeds, in m/s. */
const WALKING = 1.4;
const BY_BUS = 7;
const BY_CAR = 25;
const BY_PLANE = 230;
/** Roughly one Point in this many is recorded from a cell tower, with an accuracy of an Imprecise Point. */
const IMPRECISE_ONE_IN = 50;

/** A deterministic random number generator (mulberry32), uniform in [0, 1). */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The place this many meters north and east of another, for distances where the Earth looks flat. */
function offset(from: Place, northMeters: number, eastMeters: number): Place {
  const lat = from.lat + (northMeters / EARTH_RADIUS_METERS) * (180 / Math.PI);
  const lon = from.lon + (eastMeters / (EARTH_RADIUS_METERS * Math.cos((from.lat * Math.PI) / 180))) * (180 / Math.PI);
  return { lat, lon };
}

/** The great-circle distance between two places, in meters. */
function distance(a: Place, b: Place): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const between = (a: Place, b: Place, fraction: number): Place => ({
  lat: a.lat + (b.lat - a.lat) * fraction,
  lon: a.lon + (b.lon - a.lon) * fraction,
});

/** The person whose days are generated: where they are, when, and what the phone recorded. */
class Person {
  readonly random: () => number;
  place: Place;
  time: number;
  /** The position signals recorded since the last time they were taken. */
  recorded: string[] = [];

  constructor(seed: number, place: Place, time: number) {
    this.random = randomFrom(seed);
    this.place = place;
    this.time = time;
  }

  /** A random number in [min, max). */
  between(min: number, max: number): number {
    return min + (max - min) * this.random();
  }

  /** A normally distributed random number. */
  gaussian(deviation: number): number {
    const u = 1 - this.random();
    return deviation * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random());
  }

  /** A random spot within this many meters of a place. */
  near(place: Place, meters: number): Place {
    const reach = meters * Math.sqrt(this.random());
    const angle = 2 * Math.PI * this.random();
    return offset(place, reach * Math.cos(angle), reach * Math.sin(angle));
  }

  /** Records where the person is now, as a phone would: off by a few meters, and now and then by far more. */
  record(errorMeters: number): void {
    const imprecise = this.random() * IMPRECISE_ONE_IN < 1;
    const accuracy = imprecise ? this.between(300, 1_500) : this.between(errorMeters / 2, errorMeters * 2);
    const seen = offset(this.place, this.gaussian(accuracy / 2), this.gaussian(accuracy / 2));
    const signal = positionSignal({
      lat: Number(seen.lat.toFixed(7)),
      lon: Number(seen.lon.toFixed(7)),
      time: new Date(this.time).toISOString(),
      accuracyMeters: Math.round(accuracy),
    });
    this.recorded.push(JSON.stringify(signal));
  }

  /** Stays where it is until a time of the day (ms since its midnight), if it isn't past it yet. */
  stayUntil(dayStart: number, timeOfDay: number): void {
    const until = dayStart + timeOfDay;
    while (this.time < until) {
      this.record(25);
      this.time = Math.min(until, this.time + this.between(0.5, 1.5) * STAYING_EVERY);
    }
  }

  /** Goes in a straight line to a place at a speed, recording along the way. */
  goStraight(to: Place, speed: number): void {
    const from = this.place;
    const total = distance(from, to);
    const start = this.time;
    for (let covered = 0; covered < total; covered += speed * (MOVING_EVERY / 1000)) {
      this.place = between(from, to, covered / total);
      this.time = start + (covered / speed) * 1000;
      this.record(10);
    }
    this.place = to;
    this.time = start + (total / speed) * 1000;
    this.record(10);
  }

  /** Goes to a place along the streets of a grid: first east or west, then north or south, through a waypoint. */
  goByStreets(to: Place, speed: number, via?: Place): void {
    for (const stop of via ? [via, to] : [to]) {
      this.goStraight({ lat: this.place.lat, lon: stop.lon }, speed);
      this.goStraight(stop, speed);
    }
  }

  /** Wanders on foot for a while around where it is, turning at random corners. */
  wander(meters: number): void {
    let left = meters;
    while (left > 0) {
      const block = Math.min(left, this.between(100, 600));
      const north = this.random() < 0.5;
      const sign = this.random() < 0.5 ? -1 : 1;
      this.goStraight(offset(this.place, north ? sign * block : 0, north ? 0 : sign * block), WALKING);
      left -= block;
    }
  }

  /** Flies to a place: the phone records nothing while airborne. */
  fly(to: Place): void {
    this.record(10);
    this.time += HOUR + (distance(this.place, to) / BY_PLANE) * 1000;
    this.place = to;
    this.record(10);
  }

  /** The position signals recorded since the last call, each as JSON. */
  take(): string[] {
    const recorded = this.recorded;
    this.recorded = [];
    return recorded;
  }
}

/** Where the person lives, works, and the streets of their ways to work. */
interface Routine {
  home: Place;
  work: Place;
  commutes: Place[];
}

/** An ordinary day at home: work on weekdays, an outing on weekends, sometimes something in the evening. */
function dayAtHome(person: Person, routine: Routine, dayStart: number): void {
  const weekday = new Date(dayStart).getUTCDay();
  const workday = weekday >= 1 && weekday <= 5;
  if (workday) {
    person.stayUntil(dayStart, 11 * HOUR + person.gaussian(0.3 * HOUR));
    const commute = routine.commutes[Math.floor(person.random() * routine.commutes.length)];
    person.goByStreets(routine.work, BY_BUS, commute);
    person.stayUntil(dayStart, 16 * HOUR);
    const lunch = person.near(routine.work, 600);
    person.goByStreets(lunch, WALKING);
    person.goByStreets(routine.work, WALKING);
    person.stayUntil(dayStart, 21 * HOUR + person.gaussian(0.3 * HOUR));
    person.goByStreets(routine.home, BY_BUS, commute);
    if (person.random() < 0.3) {
      person.stayUntil(dayStart, 22.5 * HOUR);
      person.goByStreets(person.near(HOME_CITY, 8_000), BY_BUS);
      person.wander(person.between(300, 1_500));
      person.goByStreets(routine.home, BY_BUS);
    }
  } else if (person.random() < 0.7) {
    person.stayUntil(dayStart, 14 * HOUR + person.gaussian(HOUR));
    person.goByStreets(person.near(HOME_CITY, 15_000), BY_CAR);
    person.wander(person.between(2_000, 6_000));
    person.goByStreets(routine.home, BY_CAR);
  }
  person.stayUntil(dayStart, DAY);
}

/** A day away: out of the hotel in the morning, walking around the city, back in the evening. */
function dayAway(person: Person, hotel: Place, dayStart: number): void {
  person.stayUntil(dayStart, 12.5 * HOUR + person.gaussian(HOUR));
  for (let outing = 0; outing < 2; outing++) {
    person.goByStreets(person.near(hotel, 4_000), BY_BUS);
    person.wander(person.between(1_500, 5_000));
    person.goByStreets(hotel, BY_BUS);
  }
  person.stayUntil(dayStart, DAY);
}

/** Goes to another city, by plane if it is far and by road otherwise. */
function travel(person: Person, to: Place): void {
  if (distance(person.place, to) > FLIGHT_DISTANCE_METERS) person.fly(to);
  else person.goStraight(to, BY_CAR);
}

/** The position signals of the whole History, in the order they were recorded, each as JSON. */
function* positionSignals({ start, days, seed }: SyntheticHistoryOptions): Generator<string[]> {
  const firstDay = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const person = new Person(seed, HOME_CITY, firstDay);
  const routine: Routine = {
    home: person.near(HOME_CITY, 5_000),
    work: person.near(HOME_CITY, 6_000),
    commutes: [],
  };
  routine.commutes = Array.from({ length: 3 }, () => person.near(between(routine.home, routine.work, 0.5), 1_500));
  person.place = routine.home;

  let day = 0;
  let nextTrip = Math.floor(person.between(20, 90));
  while (day < days) {
    if (day === nextTrip) {
      const city = TRIP_CITIES[Math.floor(person.random() * TRIP_CITIES.length)] ?? HOME_CITY;
      const hotel = person.near(city, 2_000);
      const length = Math.floor(person.between(3, 10));
      person.stayUntil(firstDay + day * DAY, 12 * HOUR);
      travel(person, hotel);
      for (let away = 0; away < length && day < days; away++, day++) {
        if (away > 0) dayAway(person, hotel, firstDay + day * DAY);
        else person.stayUntil(firstDay + day * DAY, DAY);
      }
      if (day < days) {
        person.stayUntil(firstDay + day * DAY, 12 * HOUR);
        travel(person, routine.home);
        person.stayUntil(firstDay + day * DAY, DAY);
        day++;
      }
      nextTrip = day + Math.floor(person.between(30, 120));
    } else {
      dayAtHome(person, routine, firstDay + day * DAY);
      day++;
    }
    yield person.take();
  }
}

/** About how many bytes each chunk of the file carries. */
const CHUNK_BYTES = 256 * 1024;

/** The `Timeline.json` of a synthetic History, in chunks of its bytes, generated as they are asked for. */
export async function* syntheticTimeline(options: SyntheticHistoryOptions): AsyncGenerator<Buffer> {
  let chunk = '{"semanticSegments": [], "rawSignals": [';
  let first = true;
  for (const signals of positionSignals(options)) {
    for (const signal of signals) {
      chunk += first ? signal : `,${signal}`;
      first = false;
    }
    if (chunk.length >= CHUNK_BYTES) {
      yield await Promise.resolve(Buffer.from(chunk));
      chunk = "";
    }
  }
  yield Buffer.from(`${chunk}], "userLocationProfile": {}}`);
}
