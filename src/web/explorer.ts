import type { Texts } from "./i18n/texts.ts";

/** Who the explorer is, as the API tells it: their Explorer's Name, empty while they have given none. */
export interface Explorer {
  name: string;
}

/** Asking for the Explorer's Name, or storing it, failed: the server answered with an HTTP status, or couldn't be reached (null). */
export class ExplorerRequestFailed extends Error {
  readonly status: number | null;
  constructor(status: number | null) {
    super(status === null ? "The server can't be reached" : `The Explorer request failed (${String(status)})`);
    this.status = status;
  }
}

async function ask(init?: RequestInit): Promise<Explorer> {
  let response: Response;
  try {
    response = await fetch("/api/explorer", init);
  } catch {
    throw new ExplorerRequestFailed(null);
  }
  if (!response.ok) throw new ExplorerRequestFailed(response.status);
  return (await response.json()) as Explorer;
}

/** What the server keeps about the explorer. */
export const fetchExplorer = (): Promise<Explorer> => ask();

/** Stores the Explorer's Name, and gives it as kept: the server drops the spaces around it. */
export const saveExplorer = (explorer: Explorer): Promise<Explorer> =>
  ask({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(explorer) });

/** The explorer's section of the Settings panel, wired. */
export interface ExplorerSection {
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires the section: its `input` edits the Explorer's Name, stored once the field is left or Enter is pressed, telling
 * in its `output.status` how that went; `onChanged` hears the name in force, first as the server gives it, then after
 * each change stored. The field stays disabled until the name is known. The name is no Setting: storing it redraws
 * nothing but the Current Position.
 */
export function setUpExplorerSection(
  section: HTMLElement,
  texts: () => Texts,
  onChanged: (name: string) => void,
): ExplorerSection {
  const input = section.querySelector("input");
  const output = section.querySelector("output.status");
  if (!input || !output) throw new Error("The explorer's section is missing its field or its status");

  /** The name in force, as the server last gave it. */
  let inForce: string | undefined;
  let saving = false;
  let told: ((texts: Texts) => string) | undefined;

  const tell = (message: (texts: Texts) => string, state?: "error") => {
    told = message;
    output.textContent = message(texts());
    if (state) output.setAttribute("data-state", state);
    else output.removeAttribute("data-state");
  };

  const show = (name: string) => {
    inForce = name;
    input.value = name;
    input.disabled = false;
    onChanged(name);
  };

  const store = async () => {
    if (saving || inForce === undefined) return;
    const asked = input.value.trim();
    if (asked === inForce) {
      input.value = inForce;
      return;
    }
    // Not edited again until it is stored: what is kept then takes the field's place.
    saving = true;
    input.readOnly = true;
    try {
      const kept = await saveExplorer({ name: asked });
      show(kept.name);
      tell((t) => t.explorerNameSaved(kept.name));
    } catch (error) {
      const status = error instanceof ExplorerRequestFailed ? error.status : null;
      if (!(error instanceof ExplorerRequestFailed)) console.error(error);
      tell((t) => t.explorerNameFailure(status), "error");
      input.value = inForce;
    } finally {
      saving = false;
      input.readOnly = false;
    }
  };

  input.addEventListener("change", () => void store());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") input.blur();
  });

  fetchExplorer()
    .then((explorer) => {
      show(explorer.name);
    })
    // Without the name in force, the field stays disabled: nothing is shown that might not be kept.
    .catch(console.error);

  return {
    retell() {
      if (told) output.textContent = told(texts());
    },
  };
}
