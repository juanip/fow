import type { Import } from "./imports-list.ts";

/** Wires the Import form: sends the chosen file as an Import, shows its summary, and calls `onImported`. */
export function setUpImportForm(form: HTMLFormElement, onImported: () => void): void {
  const input = form.querySelector<HTMLInputElement>('input[type="file"]');
  const button = form.querySelector("button");
  const output = form.querySelector("output");
  if (!input || !button || !output) throw new Error("The Import form is missing its controls");

  const show = (message: string, state: "busy" | "done" | "error") => {
    output.textContent = message;
    output.dataset.state = state;
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const file = input.files?.[0];
    if (!file) return;

    button.disabled = true;
    show("Importing…", "busy");
    void sendImport(file)
      .then((summary) => {
        show(
          `Points read: ${String(summary.read)}. New: ${String(summary.new)}. Already in the History: ${String(summary.duplicates)}. Imprecise Points: ${String(summary.imprecise ?? 0)}. Invalid Entries skipped: ${String(summary.invalid ?? 0)}.`,
          "done",
        );
        form.reset();
        onImported();
      })
      .catch((error: unknown) => {
        show(error instanceof Error ? error.message : String(error), "error");
      })
      .finally(() => {
        button.disabled = false;
      });
  });
}

async function sendImport(file: File): Promise<Import> {
  const response = await fetch("/api/imports?source=android-timeline", {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  }).catch(() => {
    throw new Error("The Import failed: the server can't be reached");
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    // Only a 400 carries a message meant for the user.
    if (response.status === 400 && typeof body?.error === "string") throw new Error(body.error);
    throw new Error(`The Import failed (${String(response.status)})`);
  }
  return (await response.json()) as Import;
}
