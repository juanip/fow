/** An Import as the API reports it. */
export interface Import {
  id: number;
  source: string;
  importedAt: string;
  read: number;
  new: number;
  duplicates: number;
  /** Imprecise Points among the Points read; null for the Imports done before they were counted. */
  imprecise: number | null;
  /** Invalid Entries skipped; null for the Imports done before they were counted. */
  invalid: number | null;
}

/**
 * Why an Import failed: the server couldn't be reached, the file isn't one the Source's reader understands, or the
 * server failed otherwise (with the HTTP status).
 */
export type ImportFailure = { reason: "unreachable" } | { reason: "unrecognized" } | { reason: "failed"; status: number };

/** Whether the History has no Points: every Point in it was new to some Import. */
export function historyIsEmpty(imports: readonly Import[]): boolean {
  return imports.every((imported) => imported.new === 0);
}
