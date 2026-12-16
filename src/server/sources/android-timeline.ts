import { type SourcePoint, type SourceReader, UnrecognizedFormatError } from "./source-reader.ts";

/** The `Timeline.json` exported by the on-device Timeline on Android. For now, only its recorded paths are read. */
export const androidTimeline: SourceReader = {
  source: "android-timeline",

  async *read(contents) {
    for (const segment of semanticSegmentsOf(await parse(contents))) {
      if (!isObject(segment) || !Array.isArray(segment.timelinePath)) continue;
      const { timelinePath, ...rest } = segment;
      for (const entry of timelinePath as unknown[]) {
        const point = pointFrom(entry, rest);
        if (point) yield point;
      }
    }
  },
};

async function parse(contents: AsyncIterable<Uint8Array>): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of contents) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new UnrecognizedFormatError("This is not a Timeline.json: the file is not valid JSON");
  }
}

function semanticSegmentsOf(file: unknown): unknown[] {
  if (!isObject(file) || !Array.isArray(file.semanticSegments)) {
    throw new UnrecognizedFormatError("This is not a Timeline.json exported from Android: it has no semanticSegments");
  }
  return file.semanticSegments as unknown[];
}

// "-34.6037°, -58.3816°": latitude, then longitude.
const COORDINATES = /^\s*(-?\d+(?:\.\d+)?)°?\s*,\s*(-?\d+(?:\.\d+)?)°?\s*$/;

function pointFrom(entry: unknown, segment: Record<string, unknown>): SourcePoint | null {
  if (!isObject(entry) || typeof entry.point !== "string" || typeof entry.time !== "string") return null;
  const match = COORDINATES.exec(entry.point);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  const recordedAt = new Date(entry.time);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || Number.isNaN(recordedAt.getTime())) return null;
  return { lat, lon, recordedAt, accuracyMeters: null, metadata: { dataType: "timelinePath", segment, entry } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
