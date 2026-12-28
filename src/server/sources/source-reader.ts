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
  /**
   * Reads the contents as they arrive, never holding them whole. Yields an `InvalidEntry` for each entry of the file
   * it can't understand, and goes on. Throws `UnrecognizedFormatError` if the contents aren't a file of this Source,
   * possibly after yielding some Points.
   */
  read(contents: AsyncIterable<Uint8Array>): AsyncIterable<SourcePoint | InvalidEntry>;
}

/** An entry of a Source's file that its Source Reader can't understand: skipped and counted, never stored. */
export class InvalidEntry {
  /** Why it was skipped, for whoever debugs the Source Reader. */
  readonly reason: string;
  /**
   * The days (`YYYY-MM-DD`) of the readable times the file gives it, each as the file writes it: there is no reliable
   * position to count it in local time by. None when it gives no readable time.
   */
  readonly days: readonly string[];

  constructor(reason: string, days: readonly string[] = []) {
    this.reason = reason;
    this.days = days;
  }
}

export class UnrecognizedFormatError extends Error {}
