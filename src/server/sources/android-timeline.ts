import { ANDROID_TIMELINE_SOURCE, TIMELINE_ARRAYS, TIMELINE_SEGMENTS } from "../../shared/android-timeline.ts";
import { JsonObjectSyntaxError, readJsonObject } from "../../shared/json-object-stream.ts";
import { InvalidEntry, type SourcePoint, type SourceReader, UnrecognizedFormatError } from "./source-reader.ts";

type Entry = SourcePoint | InvalidEntry;

/**
 * The `Timeline.json` exported by the on-device Timeline on Android: its recorded paths, its visits and its raw
 * position signals. Activities, and raw signals other than positions, are not read yet.
 */
export const androidTimeline: SourceReader = {
  source: ANDROID_TIMELINE_SOURCE,

  async *read(contents) {
    let hasSegments = false;
    try {
      for await (const event of readJsonObject(contents, TIMELINE_ARRAYS)) {
        if (event.kind === "property") {
          if (event.key === TIMELINE_SEGMENTS) hasSegments = event.isArray;
          continue;
        }
        if (event.kind === "malformed-element") yield new InvalidEntry(`An entry of ${event.key} isn't valid JSON`);
        else if (event.key === TIMELINE_SEGMENTS) yield* fromSegment(event.value);
        else yield* fromRawSignal(event.value);
      }
    } catch (error) {
      if (!(error instanceof JsonObjectSyntaxError)) throw error;
      throw new UnrecognizedFormatError(`This is not a Timeline.json: ${error.message}`);
    }
    if (!hasSegments) {
      throw new UnrecognizedFormatError("This is not a Timeline.json exported from Android: it has no semanticSegments");
    }
  },
};

/** Semantic segments the Source Reader understands but doesn't take Points from. */
const UNREAD_SEGMENTS = ["activity", "timelineMemory"];

function* fromSegment(segment: unknown): Generator<Entry> {
  if (!isObject(segment)) {
    yield new InvalidEntry("A semantic segment isn't an object");
    return;
  }
  const { timelinePath, ...rest } = segment;
  if (timelinePath !== undefined) yield* fromPath(timelinePath, rest);
  if (rest.visit !== undefined) yield* fromVisit(rest);
  if (timelinePath === undefined && rest.visit === undefined && !UNREAD_SEGMENTS.some((kind) => kind in rest)) {
    yield new InvalidEntry(
      "A semantic segment has no timelinePath or visit, nor any other known kind",
      daysOf(rest.startTime, rest.endTime),
    );
  }
}

function* fromPath(path: unknown, segment: Record<string, unknown>): Generator<Entry> {
  if (!Array.isArray(path)) {
    yield new InvalidEntry("A timelinePath isn't a list", daysOf(segment.startTime, segment.endTime));
    return;
  }
  for (const entry of path as unknown[]) {
    const place = isObject(entry) ? whereAndWhen(entry.point, entry.time) : null;
    if (!place) {
      const time = isObject(entry) ? entry.time : undefined;
      yield new InvalidEntry("An entry of a timelinePath has no valid point and time", daysOf(time));
    }
    else yield { ...place, accuracyMeters: null, metadata: { dataType: "timelinePath", segment, entry } };
  }
}

/** A visit brings a Point at the place when it started and, if later, another when it ended. */
function* fromVisit(segment: Record<string, unknown>): Generator<Entry> {
  const { visit } = segment;
  const location = isObject(visit) && isObject(visit.topCandidate) ? visit.topCandidate.placeLocation : undefined;
  const latLng = isObject(location) ? location.latLng : undefined;
  const start = whereAndWhen(latLng, segment.startTime);
  const end = whereAndWhen(latLng, segment.endTime);
  if (!start || !end) {
    yield new InvalidEntry(
      "A visit has no valid place location, startTime and endTime",
      daysOf(segment.startTime, segment.endTime),
    );
    return;
  }
  yield { ...start, accuracyMeters: null, metadata: { dataType: "visit", recordedAs: "startTime", segment } };
  if (end.recordedAt.getTime() !== start.recordedAt.getTime()) {
    yield { ...end, accuracyMeters: null, metadata: { dataType: "visit", recordedAs: "endTime", segment } };
  }
}

/** Raw signals the Source Reader understands but doesn't take Points from. */
const UNREAD_RAW_SIGNALS = ["activityRecord", "wifiScan"];

function* fromRawSignal(signal: unknown): Generator<Entry> {
  if (!isObject(signal)) {
    yield new InvalidEntry("A raw signal isn't an object");
    return;
  }
  const { position } = signal;
  if (position === undefined) {
    // Of an unknown kind, it gives no time the reader knows where to find.
    if (!UNREAD_RAW_SIGNALS.some((kind) => kind in signal)) yield new InvalidEntry("A raw signal of an unknown kind");
    return;
  }
  const place = isObject(position) ? whereAndWhen(position.LatLng ?? position.latLng, position.timestamp) : null;
  const accuracyMeters = isObject(position) ? accuracyOf(position.accuracyMeters) : undefined;
  if (!place || accuracyMeters === undefined) {
    yield new InvalidEntry(
      "A raw position signal has no valid LatLng, timestamp and accuracy",
      daysOf(isObject(position) ? position.timestamp : undefined),
    );
    return;
  }
  yield { ...place, accuracyMeters, metadata: { dataType: "position", signal } };
}

/** The accuracy reported, null when none was, or undefined when what was reported isn't an accuracy. */
function accuracyOf(reported: unknown): number | null | undefined {
  if (reported === undefined || reported === null) return null;
  return typeof reported === "number" && Number.isFinite(reported) && reported >= 0 ? reported : undefined;
}

// "-34.6037°, -58.3816°": latitude, then longitude.
const COORDINATES = /^\s*(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)°?\s*$/;

/** Where and when, from coordinates as Android writes them and an ISO 8601 time; null if either is not valid. */
function whereAndWhen(latLng: unknown, time: unknown): Pick<SourcePoint, "lat" | "lon" | "recordedAt"> | null {
  if (typeof latLng !== "string" || typeof time !== "string") return null;
  const match = COORDINATES.exec(latLng);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  const recordedAt = new Date(time);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || Number.isNaN(recordedAt.getTime())) return null;
  return { lat, lon, recordedAt };
}

/** The days of these times as the file writes them (`2024-05-01T23:30:00-05:00` is May 1st), the unreadable ones left out. */
function daysOf(...times: unknown[]): string[] {
  const days = times.flatMap((time) => {
    if (typeof time !== "string" || Number.isNaN(new Date(time).getTime())) return [];
    const day = /^\d{4}-\d{2}-\d{2}/.exec(time)?.[0];
    return day === undefined ? [] : [day];
  });
  return [...new Set(days)];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
