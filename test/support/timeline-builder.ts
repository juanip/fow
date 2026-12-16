/** A recorded position in a synthetic path. */
export interface PathStep {
  lat: number;
  lon: number;
  /** ISO 8601 with offset, as Android writes it. */
  time: string;
}

/** A visit to a place, from `startTime` to `endTime` (ISO 8601 with offset). */
export interface Visit {
  lat: number;
  lon: number;
  startTime: string;
  endTime: string;
}

/** A position the phone recorded, with its estimated accuracy when it reported one. */
export interface Position extends PathStep {
  accuracyMeters?: number;
}

/** Coordinates as Android writes them: "-34.6037°, -58.3816°". */
export function latLng(lat: number, lon: number): string {
  return `${String(lat)}°, ${String(lon)}°`;
}

/** A semantic segment with a recorded path. */
export function pathSegment(path: PathStep[]): Record<string, unknown> {
  return {
    startTime: path[0]?.time,
    endTime: path.at(-1)?.time,
    timelinePath: path.map(({ lat, lon, time }) => ({ point: latLng(lat, lon), time })),
  };
}

/** A semantic segment with a visit to a place. */
export function visitSegment({ lat, lon, startTime, endTime }: Visit): Record<string, unknown> {
  return {
    startTime,
    endTime,
    visit: {
      hierarchyLevel: 0,
      probability: 0.9,
      topCandidate: { placeId: "synthetic-place", semanticType: "UNKNOWN", placeLocation: { latLng: latLng(lat, lon) } },
    },
  };
}

/** A raw signal with a recorded position. */
export function positionSignal({ lat, lon, time, accuracyMeters }: Position): Record<string, unknown> {
  return {
    position: {
      LatLng: latLng(lat, lon),
      ...(accuracyMeters === undefined ? {} : { accuracyMeters }),
      source: "WIFI",
      timestamp: time,
    },
  };
}

/**
 * A synthetic `Timeline.json`, shaped like the Android on-device export. This is the only way tests obtain Timeline
 * files (ADR 0003).
 */
export function timeline({ semanticSegments = [], rawSignals = [] }: { semanticSegments?: unknown[]; rawSignals?: unknown[] }): string {
  return JSON.stringify({ semanticSegments, rawSignals, userLocationProfile: {} });
}

/** A synthetic `Timeline.json` with one semantic segment per path. */
export function timelineJson(...paths: PathStep[][]): string {
  return timeline({ semanticSegments: paths.map(pathSegment) });
}
