import type { Link } from "./connectors.ts";
import type { Texts } from "./i18n/texts.ts";
import type { Import, ImportFailure } from "./imports.ts";

/** The Import action, wired. */
export interface ImportAction {
  /** Tells what it last told again, in the texts in use now. */
  retell(): void;
  /** Offers these links to import from, besides the file. */
  offer(links: readonly Link[]): void;
}

/** What the choice of Connector holds for the file Connector; a link is chosen by its id. */
const FILE = "file";

/**
 * Wires the Import action. Its `select` chooses the Connector: the file, or a link by its alias, shown only when there
 * are links. For the file, choosing one sends it as an Import at once, showing how much of it has been sent; for a
 * link, its button starts a complete Import, showing how many assets have been read. Then it shows the Import's
 * summary, and calls `onImported`. It speaks with the texts `texts` gives at each moment.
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
  const progress = section.querySelector("progress");
  const output = section.querySelector("output");
  if (!choice || !select || !fileAction || !input || !linkAction || !progress || !output) {
    throw new Error("The Import action is missing its controls");
  }

  let links: readonly Link[] = [];
  let told: ((texts: Texts) => string) | undefined;
  const tell = (message: (texts: Texts) => string, state: "busy" | "done" | "error") => {
    told = message;
    output.textContent = message(texts());
    output.dataset.state = state;
  };
  const showProgress = (sent: number | null) => {
    progress.hidden = false;
    if (sent === null) {
      // Indeterminate: the server is still working the Points into the History.
      progress.removeAttribute("value");
      tell((t) => t.importDrawing, "busy");
    } else {
      progress.value = sent;
      tell((t) => t.importReading(sent), "busy");
    }
  };
  const showLibraryProgress = (assets: number) => {
    progress.hidden = false;
    progress.removeAttribute("value");
    tell((t) => t.importReadingLibrary(assets), "busy");
  };

  const busy = (on: boolean) => {
    input.disabled = on;
    linkAction.disabled = on;
    select.disabled = on;
  };

  /** Runs an Import, telling how it went. */
  const run = (importing: Promise<Import>) => {
    busy(true);
    importing
      .then((imported) => {
        tell((t) => t.importSummary(imported), "done");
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

  select.addEventListener("change", showChosen);

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    showProgress(0);
    run(sendImport(file, showProgress));
  });

  linkAction.addEventListener("click", () => {
    const id = Number(select.value);
    showLibraryProgress(0);
    run(importFromLink(id, showLibraryProgress));
  });

  renderChoice();
  return {
    retell() {
      if (told) output.textContent = told(texts());
      renderChoice();
    },
    offer(offered) {
      links = offered;
      renderChoice();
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

/**
 * Sends the file as an Import of an Android Timeline. `onProgress` gets the part of the file sent so far, then null once
 * it is all sent. XMLHttpRequest, because fetch can't tell how much of a request body has been sent.
 */
function sendImport(file: File, onProgress: (sent: number | null) => void): Promise<Import> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/imports?source=android-timeline");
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

/** Starts a complete Import from a link, reading the server's answer as it comes. */
async function importFromLink(id: number, onRead: (assets: number) => void): Promise<Import> {
  let response: Response;
  try {
    response = await fetch(`/api/links/${String(id)}/imports`, { method: "POST" });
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
