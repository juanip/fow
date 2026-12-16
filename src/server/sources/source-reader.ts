/** A Point as read from a Source, before it enters the History. */
export interface SourcePoint {
  lat: number;
  lon: number;
  recordedAt: Date;
  /** Estimated accuracy in meters, or null when the Source doesn't report one. */
  accuracyMeters: number | null;
  /** Everything the Source said about this Point, as it said it. */
  metadata: { dataType: string } & Record<string, unknown>;
}

/**
 * Turns the contents of a Source's file into Points. A Source Reader knows nothing about the database or the Fog.
 */
export interface SourceReader {
  /** Identifies the Source in the History and in the API. */
  source: string;
  /** Throws `UnrecognizedFormatError` if the contents aren't a file of this Source. */
  read(contents: AsyncIterable<Uint8Array>): AsyncIterable<SourcePoint>;
}

export class UnrecognizedFormatError extends Error {}
