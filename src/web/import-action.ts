import type { Texts } from "./i18n/texts.ts";
import type { Import, ImportFailure } from "./imports.ts";

/** The Import action, wired. */
export interface ImportAction {
  /** Tells what it last told again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires the Import action: choosing a file sends it as an Import at once, showing how much of it has been sent, then
 * the Import's summary, and calls `onImported`. It speaks with the texts `texts` gives at each moment.
 */
export function setUpImportAction(
  section: HTMLElement,
  texts: () => Texts,
  onImported: (imported: Import) => void,
): ImportAction {
  const input = section.querySelector<HTMLInputElement>('input[type="file"]');
  const progress = section.querySelector("progress");
  const output = section.querySelector("output");
  if (!input || !progress || !output) throw new Error("The Import action is missing its controls");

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

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;

    input.disabled = true;
    showProgress(0);
    sendImport(file, showProgress)
      .then((imported) => {
        tell((t) => t.importSummary(imported), "done");
        onImported(imported);
      })
      .catch((error: unknown) => {
        const failure = error instanceof ImportFailed ? error.failure : null;
        if (failure) tell((t) => t.importFailure(failure), "error");
        else tell(() => (error instanceof Error ? error.message : String(error)), "error");
      })
      .finally(() => {
        progress.hidden = true;
        input.disabled = false;
        // So that choosing the same file again is a change too.
        input.value = "";
      });
  });

  return {
    retell() {
      if (told) output.textContent = told(texts());
    },
  };
}

class ImportFailed extends Error {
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
