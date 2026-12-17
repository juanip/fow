import type { Texts } from "./i18n/texts.ts";

/** The Gazetteer as the API reports it: when it was loaded (null if never), its places, and its refresh. */
export interface GazetteerStatus {
  loadedAt: string | null;
  places: number;
  refreshing: boolean;
  /** Whether the last refresh failed, leaving the Gazetteer as it was. */
  failed: boolean;
}

/** What was asked about the Gazetteer: how it stands, or a refresh. */
export type GazetteerRequest = "status" | "refresh";

/** Asking about the Gazetteer failed: the server answered with an HTTP status, or couldn't be reached (null). */
export interface GazetteerFailure {
  request: GazetteerRequest;
  status: number | null;
}

class GazetteerRequestFailed extends Error {
  readonly failure: GazetteerFailure;
  constructor(failure: GazetteerFailure) {
    super(`Asking for the Gazetteer's ${failure.request} failed (${String(failure.status ?? "unreachable")})`);
    this.failure = failure;
  }
}

const REQUESTS: Record<GazetteerRequest, { method: string; path: string }> = {
  status: { method: "GET", path: "/api/gazetteer" },
  refresh: { method: "POST", path: "/api/gazetteer/refresh" },
};

/** Asks about the Gazetteer: its answer is how the Gazetteer stands. */
async function ask(request: GazetteerRequest): Promise<GazetteerStatus> {
  const { method, path } = REQUESTS[request];
  let response: Response;
  try {
    response = await fetch(path, { method });
  } catch {
    throw new GazetteerRequestFailed({ request, status: null });
  }
  if (!response.ok) throw new GazetteerRequestFailed({ request, status: response.status });
  return (await response.json()) as GazetteerStatus;
}

/** How often the status is asked for again while the Gazetteer is being loaded. */
const POLL_MS = 2_000;
/** How often the age shown is brought up to date. */
const AGE_MS = 60_000;

/** The Gazetteer's section of the Settings panel, wired. */
export interface GazetteerSection {
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires the section: its `output.status` tells the Gazetteer's age and size, or that it is being refreshed, and its
 * `button.refresh` asks for a refresh, which it then follows until it is over. `onLoaded` is called whenever the
 * Gazetteer is found loaded anew since the section first asked about it.
 */
export function setUpGazetteerSection(
  section: HTMLElement,
  texts: () => Texts,
  onLoaded: () => void = () => undefined,
): GazetteerSection {
  const output = section.querySelector("output.status");
  const button = section.querySelector<HTMLButtonElement>("button.refresh");
  if (!output || !button) throw new Error("The Gazetteer's section is missing its status or its button");

  let status: GazetteerStatus | undefined;
  /** A failure to ask about the Gazetteer, told until the next answer. */
  let failure: GazetteerFailure | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;

  const render = () => {
    const current = texts();
    const lines: string[] = [];
    let state: "busy" | "error" | undefined;
    if (status?.refreshing) {
      lines.push(current.gazetteerRefreshing);
      state = "busy";
    } else if (status) {
      lines.push(
        status.loadedAt
          ? current.gazetteerLoaded(new Date(status.loadedAt), status.places, new Date())
          : current.gazetteerNeverLoaded,
      );
      if (status.failed) {
        lines.push(current.gazetteerFailed);
        state = "error";
      }
    }
    if (failure !== undefined) {
      lines.push(current.gazetteerFailure(failure));
      state = "error";
    }
    output.textContent = lines.join(" ");
    if (state) output.setAttribute("data-state", state);
    else output.removeAttribute("data-state");
    button.disabled = !status || status.refreshing;
  };

  const show = (request: GazetteerRequest) =>
    ask(request)
      .then((answer) => {
        const reloaded = status !== undefined && answer.loadedAt !== status.loadedAt;
        status = answer;
        failure = undefined;
        if (reloaded) onLoaded();
      })
      .catch((error: unknown) => {
        if (!(error instanceof GazetteerRequestFailed)) console.error(error);
        failure = error instanceof GazetteerRequestFailed ? error.failure : { request, status: null };
      })
      .finally(() => {
        render();
        clearTimeout(poll);
        // Followed until the refresh is over, also when the server failed to answer meanwhile.
        if (status?.refreshing) {
          poll = setTimeout(() => void show("status"), POLL_MS);
        }
      });

  button.addEventListener("click", () => {
    button.disabled = true;
    void show("refresh");
  });

  setInterval(render, AGE_MS);
  void show("status");
  render();
  return { retell: render };
}
