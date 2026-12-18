import type { ConnectionOutcome, LinkableConnector } from "./connectors.ts";

/** An Import as the API reports it. */
export interface Import {
  id: number;
  /** The Source: for the file Connector, the name of its kind of file; for a link, its alias. */
  source: string;
  /** The Connector it came through. */
  connector: "file" | LinkableConnector;
  importedAt: string;
  read: number;
  new: number;
  duplicates: number;
  /** Imprecise Points among the Points read; null for the Imports done before they were counted. */
  imprecise: number | null;
  /** Invalid Entries skipped; null for the Imports done before they were counted. */
  invalid: number | null;
  /** The Import Range it was limited to; null for a complete Import. */
  range: ImportRange | null;
}

/** The days an Import is limited to, both included: local dates, as `YYYY-MM-DD`. */
export interface ImportRange {
  from: string;
  to: string;
}

/** How reading from Immich failed: as testing a connection tells it. */
export type ImmichFailure = Exclude<ConnectionOutcome, { outcome: "authorized" }>;

/**
 * Why an Import failed: the server couldn't be reached (or its answer was cut short), the file isn't one the Source's
 * reader understands, the server failed otherwise (with the HTTP status), or Immich couldn't be read.
 */
export type ImportFailure =
  | { reason: "unreachable" }
  | { reason: "unrecognized" }
  | { reason: "failed"; status: number }
  | { reason: "immich"; immich: ImmichFailure };
