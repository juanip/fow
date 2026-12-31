import { ANDROID_TIMELINE_SOURCE } from "../shared/android-timeline.ts";
import { NotATimelineError, trimTimeline } from "../shared/timeline-trim.ts";
import type { Connectors, FileSource, Link } from "./connectors.ts";
import type { Texts } from "./i18n/texts.ts";
import type { Import, ImportFailure, ImportRange } from "./imports.ts";

/** The Import action, wired. */
export interface ImportAction {
  /** Tells what it last told again, in the texts in use now. */
  retell(): void;
  /**
   * Offers the links listed to import from, besides the file, and suggests the file's Import Range from the day of
   * the last Point its Source brought.
   */
  offer(listed: Pick<Connectors, "file" | "links">): void;
  /** Knows the Imports done, newest first: a link's Import Range starts where its last one ended. */
  know(imports: readonly Import[]): void;
}

/** A day of the device's calendar, as `YYYY-MM-DD`. */
export function dayOf(moment: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(moment.getFullYear())}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`;
}

/**
 * The Import Range offered for an incremental Import from a link: from the day its last Import ended (the last day of
 * its range, or the day it was done when it was complete; none when there was none), never after today, to today.
 * A link's Imports are listed under its alias, which no other link has.
 */
export function prefilledRange(
  link: Link,
  imports: readonly Import[],
  today: string,
): { from: string | null; to: string } {
  const last = imports.find((imported) => imported.connector === link.connector && imported.source === link.alias);
  return rangeUntilToday(last && (last.range?.to ?? dayOf(new Date(last.importedAt))), today);
}

/**
 * The Import Range offered for an incremental Import of the file: from the day of the last Point the phone Timeline
 * brought into the History, that day included, never after today, to today; no first day while it has brought none.
 */
export function prefilledFileRange(sources: readonly FileSource[], today: string): { from: string | null; to: string } {
  return rangeUntilToday(sources.find((source) => source.name === ANDROID_TIMELINE_SOURCE)?.lastPointDay, today);
}

/** An Import Range offered from a first day, if any, never after today, to today. */
function rangeUntilToday(first: string | null | undefined, today: string): { from: string | null; to: string } {
  return { from: first == null ? null : first < today ? first : today, to: today };
}

/** Where an Import from a link is started: complete, or limited to an Import Range. */
export function linkImportUrl(id: number, range: ImportRange | null): string {
  const url = `/api/links/${String(id)}/imports`;
  return range ? `${url}?${new URLSearchParams({ from: range.from, to: range.to }).toString()}` : url;
}

/** Where the file is sent as an Import: complete, or limited to an Import Range. */
export function fileImportUrl(range: ImportRange | null): string {
  const query = new URLSearchParams({ source: ANDROID_TIMELINE_SOURCE, ...(range ?? {}) });
  return `/api/imports?${query.toString()}`;
}

/**
 * What the Import action tells once an Import is done: its summary, or, for an Import of the file limited to an Import
 * Range that read no Points, that the file has none on those days, which a summary of zeros would leave unnoticed.
 */
export function importOutcome(imported: Import): (texts: Texts) => string {
  const { range } = imported;
  if (imported.connector === "file" && range && imported.read === 0) return (t) => t.importNothingInRange(range);
  return (t) => t.importSummary(imported);
}

/** What the choice of Connector holds for the file Connector; a link is chosen by its id. */
const FILE = "file";

/**
 * Wires the Import action. Its `select` chooses the Connector: the file, or a link by its alias, shown only when there
 * are links. Either imports everything, or only what was recorded on the Import Range chosen above the action, in
 * words of the Connector's own, prefilled for an incremental Import each time the Connector is chosen, and again when
 * what it is suggested from moves, but not otherwise: days changed by hand stay as they are. For the file, choosing a
 * file sends it as an Import at once, only the part around the range's days if there is one, showing how much of it
 * has been read to trim it, then how much has been sent, then that the map is being drawn; for a link, its button
 * starts an Import, showing how many assets have been read. Neither starts while the days chosen make no range. Then
 * it shows how the Import went, and calls `onImported`. It speaks with the texts `texts` gives at each moment.
 */
export function setUpImportAction(
  section: HTMLElement,
  texts: () => Texts,
  onImported: (imported: Import) => void,
): ImportAction {
  const choice = section.querySelector<HTMLLabelElement>(".import-connector");
  const select = choice?.querySelector("select");
  const fileAction = section.querySelector<HTMLLabelElement>(".import-file");
  const input = fileAction?.querySelector<HTMLInputElement>('input[type="file"]');
  const linkAction = section.querySelector<HTMLButtonElement>("button.import-link");
  const rangeChoice = section.querySelector<HTMLFieldSetElement>(".import-range-choice");
  const ranged = rangeChoice?.querySelector<HTMLInputElement>('input[name="range"][value="range"]');
  const complete = rangeChoice?.querySelector<HTMLInputElement>('input[name="range"][value="complete"]');
  const from = rangeChoice?.querySelector<HTMLInputElement>('input[name="from"]');
  const to = rangeChoice?.querySelector<HTMLInputElement>('input[name="to"]');
  const fileWords = rangeChoice?.querySelectorAll<HTMLElement>('[data-connector="file"]') ?? [];
  const linkWords = rangeChoice?.querySelectorAll<HTMLElement>('[data-connector="link"]') ?? [];
  const progress = section.querySelector("progress");
  const output = section.querySelector("output");
  if (
    !choice ||
    !select ||
    !fileAction ||
    !input ||
    !linkAction ||
    !rangeChoice ||
    !ranged ||
    !complete ||
    !from ||
    !to ||
    !progress ||
    !output
  ) {
    throw new Error("The Import action is missing its controls");
  }

  let links: readonly Link[] = [];
  let fileSources: readonly FileSource[] = [];
  let imports: readonly Import[] = [];
  let importing = false;
  let told: ((texts: Texts) => string) | undefined;
  const tell = (message: (texts: Texts) => string, state: "busy" | "done" | "error") => {
    told = message;
    output.textContent = message(texts());
    output.dataset.state = state;
  };
  const showReading = (read: number) => {
    progress.hidden = false;
    progress.value = read;
    tell((t) => t.importReading(read), "busy");
  };
  const showSending = (sent: number | null) => {
    progress.hidden = false;
    if (sent === null) {
      // Indeterminate: the server is still working the Points into the History.
      progress.removeAttribute("value");
      tell((t) => t.importDrawing, "busy");
    } else {
      progress.value = sent;
      tell((t) => t.importSending(sent), "busy");
    }
  };

  /** Sends the file as an Import, trimmed to the range first if there is one. */
  const importFile = async (file: File, range: ImportRange | null): Promise<Import> => {
    if (range) showReading(0);
    const upload = await uploadOf(file, range, showReading);
    showSending(0);
    return sendImport(upload, fileImportUrl(range), showSending);
  };
  const showLibraryProgress = (assets: number) => {
    progress.hidden = false;
    progress.removeAttribute("value");
    tell((t) => t.importReadingLibrary(assets), "busy");
  };

  /** The Import Range chosen: null for a complete Import, undefined while the days chosen make none. */
  const chosenRange = (): ImportRange | null | undefined => {
    if (complete.checked) return null;
    return from.value && to.value && from.value <= to.value ? { from: from.value, to: to.value } : undefined;
  };

  /** Lets the days be chosen only for a range, each within the other's bounds, and an Import start only with one. */
  const followRangeChoice = () => {
    from.disabled = to.disabled = importing || complete.checked;
    from.max = to.value;
    to.min = from.value;
    linkAction.disabled = input.disabled = importing || chosenRange() === undefined;
  };

  const busy = (on: boolean) => {
    importing = on;
    select.disabled = on;
    ranged.disabled = complete.disabled = on;
    followRangeChoice();
  };

  const chosenLink = () => links.find((each) => String(each.id) === select.value);

  /**
   * The incremental Import suggested for the Connector chosen: for a link, from where its last Import ended; for the
   * file, from the day of the last Point the phone Timeline brought. Without a first day, a complete one.
   */
  const suggested = () => {
    const link = chosenLink();
    const today = dayOf(new Date());
    return link ? prefilledRange(link, imports, today) : prefilledFileRange(fileSources, today);
  };

  /** Offers the incremental Import suggested for the Connector chosen. */
  const prefill = () => {
    const range = suggested();
    from.value = range.from ?? "";
    to.value = range.to;
    // The first Import takes everything; the next ones, what came since.
    ranged.checked = range.from !== null;
    complete.checked = range.from === null;
    followRangeChoice();
  };

  /** Runs an Import, telling how it went. */
  const run = (importing: Promise<Import>) => {
    busy(true);
    importing
      .then((imported) => {
        tell(importOutcome(imported), "done");
        onImported(imported);
      })
      .catch((error: unknown) => {
        if (error instanceof ImportFailed) {
          const { failure } = error;
          tell((t) => t.importFailure(failure), "error");
        } else {
          tell(() => (error instanceof Error ? error.message : String(error)), "error");
        }
      })
      .finally(() => {
        progress.hidden = true;
        busy(false);
        // So that choosing the same file again is a change too.
        input.value = "";
      });
  };

  /** Shows the action for the Connector chosen. */
  const showChosen = () => {
    const linked = select.value !== FILE;
    fileAction.hidden = linked;
    linkAction.hidden = !linked;
    for (const words of fileWords) words.hidden = linked;
    for (const words of linkWords) words.hidden = !linked;
  };

  const renderChoice = () => {
    const chosen = select.value;
    const file = document.createElement("option");
    file.value = FILE;
    file.textContent = texts().fileConnector;
    select.replaceChildren(
      file,
      ...links.map((link) => {
        const option = document.createElement("option");
        option.value = String(link.id);
        option.textContent = link.alias;
        return option;
      }),
    );
    // A link no longer offered leaves the file chosen.
    select.value = links.some((link) => String(link.id) === chosen) ? chosen : FILE;
    choice.hidden = links.length === 0;
    showChosen();
  };

  select.addEventListener("change", () => {
    showChosen();
    prefill();
  });
  for (const control of [ranged, complete, from, to]) control.addEventListener("input", followRangeChoice);

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    const range = chosenRange();
    if (!file || range === undefined) return;
    run(importFile(file, range));
  });

  linkAction.addEventListener("click", () => {
    const id = Number(select.value);
    const range = chosenRange();
    if (range === undefined) return;
    showLibraryProgress(0);
    run(importFromLink(linkImportUrl(id, range), showLibraryProgress));
  });

  renderChoice();
  prefill();
  return {
    retell() {
      if (told) output.textContent = told(texts());
      renderChoice();
    },
    offer(listed) {
      const chosen = select.value;
      const before = suggested().from;
      links = listed.links;
      fileSources = listed.file.sources;
      renderChoice();
      if (select.value !== chosen || suggested().from !== before) prefill();
    },
    know(known) {
      // Only an Import from the chosen link moves its suggestion: any other leaves the days chosen as they are. The
      // file's moves with the Connectors listed anew.
      const before = suggested().from;
      imports = known;
      if (suggested().from !== before) prefill();
    },
  };
}

/** An Import failed, for the reason it tells. */
export class ImportFailed extends Error {
  readonly failure: ImportFailure;
  constructor(failure: ImportFailure) {
    super(`The Import failed: ${JSON.stringify(failure)}`);
    this.failure = failure;
  }
}

/** How many bytes of the trimmed file are gathered in memory before they are put in a Blob of their own. */
const BLOB_BYTES = 4 * 1_024 * 1_024;

/**
 * What is sent of the file for an Import: the file untouched for a complete Import; for one limited to a range, only
 * the part of it around the range's days, which imports the same. The file is read as a stream, never whole, and the
 * part kept is put in Blobs every few megabytes, which the browser holds apart from the page's memory, on disk if it
 * must: what the page holds at once stays a few megabytes, however big the file. `onRead` gets the part of the file
 * read so far, up to 1. Throws ImportFailed as unrecognized if the file isn't a `Timeline.json`.
 */
export async function uploadOf(file: Blob, range: ImportRange | null, onRead: (read: number) => void): Promise<Blob> {
  if (!range) return file;
  const blobs: Blob[] = [];
  let parts: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    for await (const part of trimTimeline(chunksOf(file, onRead), range)) {
      parts.push(part);
      bytes += part.length;
      if (bytes < BLOB_BYTES) continue;
      blobs.push(new Blob(parts));
      parts = [];
      bytes = 0;
    }
  } catch (error) {
    if (!(error instanceof NotATimelineError)) throw error;
    // Its words, like the server's about such a file, are for the developer.
    console.warn(error.message);
    throw new ImportFailed({ reason: "unrecognized" });
  }
  return new Blob([...blobs, ...parts]);
}

/** The file's bytes as they are read, telling `onRead` the part of it read so far each time. */
async function* chunksOf(file: Blob, onRead: (read: number) => void): AsyncGenerator<Uint8Array> {
  const reader = file.stream().getReader();
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.length;
      onRead(read / file.size);
      yield value;
    }
  } finally {
    // Stops reading a file whose trimming was given up midway.
    await reader.cancel();
  }
}

/**
 * Sends what is sent of the file as an Import of an Android Timeline where `url` says. `onProgress` gets the part of it
 * sent so far, then null once it is all sent. XMLHttpRequest, because fetch can't tell how much of a request body has
 * been sent.
 */
function sendImport(file: Blob, url: string, onProgress: (sent: number | null) => void): Promise<Import> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("content-type", "application/octet-stream");
    request.responseType = "json";
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    request.upload.addEventListener("load", () => {
      onProgress(null);
    });
    request.addEventListener("error", () => {
      reject(new ImportFailed({ reason: "unreachable" }));
    });
    request.addEventListener("load", () => {
      const body = request.response as unknown;
      if (request.status === 201) {
        resolve(body as Import);
        return;
      }
      // A 400 is a file the reader doesn't understand; the server's own words about it are for the developer.
      if (request.status === 400) console.warn((body as { error?: unknown } | null)?.error);
      reject(
        new ImportFailed(request.status === 400 ? { reason: "unrecognized" } : { reason: "failed", status: request.status }),
      );
    });
    request.send(file);
  });
}

/** Starts an Import from a link where `url` says, reading the server's answer as it comes. */
async function importFromLink(url: string, onRead: (assets: number) => void): Promise<Import> {
  let response: Response;
  try {
    response = await fetch(url, { method: "POST" });
  } catch {
    throw new ImportFailed({ reason: "unreachable" });
  }
  if (!response.ok || !response.body) throw new ImportFailed({ reason: "failed", status: response.status });
  return readLinkImport(response.body, onRead);
}

/** A line of the server's answer to an Import from a link. */
type ImportLine = { read: number } | { imported: Import } | { failure: ImportFailure };

/**
 * Reads the server's answer to an Import from a link, a line of JSON at a time: `onRead` gets how many assets have been
 * read each time it tells, and the Import is given once recorded. Throws ImportFailed with the server's reason, or as
 * unreachable if the answer is cut short.
 */
export async function readLinkImport(
  body: ReadableStream<Uint8Array>,
  onRead: (assets: number) => void,
): Promise<Import> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines.filter((each) => each !== "")) {
        const told = JSON.parse(line) as ImportLine;
        if ("imported" in told) return told.imported;
        if ("failure" in told) throw new ImportFailed(told.failure);
        onRead(told.read);
      }
      if (done) break;
    }
  } catch (error) {
    if (error instanceof ImportFailed) throw error;
    // The connection dropped midway.
    throw new ImportFailed({ reason: "unreachable" });
  } finally {
    reader.releaseLock();
  }
  throw new ImportFailed({ reason: "unreachable" });
}
