/** A recorded position in a synthetic path. */
export interface PathStep {
  lat: number;
  lon: number;
  /** ISO 8601 with offset, as Android writes it. */
  time: string;
}

/**
 * A synthetic `Timeline.json`, shaped like the Android on-device export, with one semantic segment per path.
 * This is the only way tests obtain Timeline files (ADR 0003).
 */
export function timelineJson(...paths: PathStep[][]): string {
  return JSON.stringify({
    semanticSegments: paths.map((path) => ({
      startTime: path[0]?.time,
      endTime: path.at(-1)?.time,
      timelinePath: path.map(({ lat, lon, time }) => ({ point: `${String(lat)}°, ${String(lon)}°`, time })),
    })),
    rawSignals: [],
    userLocationProfile: {},
  });
}
