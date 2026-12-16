import { importSummary, type Import } from "./imports.ts";

/**
 * Wires the Import action: choosing a file sends it as an Import at once, showing how much of it has been sent, then
 * the Import's summary, and calls `onImported`.
 */
export function setUpImportAction(section: HTMLElement, locale: string, onImported: (imported: Import) => void): void {
  const input = section.querySelector<HTMLInputElement>('input[type="file"]');
  const progress = section.querySelector("progress");
  const output = section.querySelector("output");
  if (!input || !progress || !output) throw new Error("The Import action is missing its controls");

  const show = (message: string, state: "busy" | "done" | "error") => {
    output.textContent = message;
    output.dataset.state = state;
  };
  const showProgress = (sent: number | null) => {
    progress.hidden = false;
    if (sent === null) {
      // Indeterminate: the server is still working the Points into the History.
      progress.removeAttribute("value");
      show("Trazando el mapa…", "busy");
    } else {
      progress.value = sent;
      show(`Leyendo el viaje… ${Math.floor(sent * 100).toLocaleString(locale)} %`, "busy");
    }
  };

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;

    input.disabled = true;
    showProgress(0);
    sendImport(file, showProgress)
      .then((imported) => {
        show(importSummary(imported, locale), "done");
        onImported(imported);
      })
      .catch((error: unknown) => {
        show(error instanceof Error ? error.message : String(error), "error");
      })
      .finally(() => {
        progress.hidden = true;
        input.disabled = false;
        // So that choosing the same file again is a change too.
        input.value = "";
      });
  });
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
      reject(new Error("No se pudo asentar el viaje: el servidor no responde."));
    });
    request.addEventListener("load", () => {
      const body = request.response as unknown;
      if (request.status === 201) {
        resolve(body as Import);
        return;
      }
      // Only a 400 carries a message meant for the user.
      const message = (body as { error?: unknown } | null)?.error;
      reject(
        new Error(
          request.status === 400 && typeof message === "string"
            ? message
            : `No se pudo asentar el viaje (${String(request.status)}).`,
        ),
      );
    });
    request.send(file);
  });
}
