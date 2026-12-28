import type { Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";
import { pendingMark } from "./pending-mark.ts";
import type { RecordedPoint } from "./recorder.ts";

/** Whether a Source's Points form Legs (continuous) or only clear their Sight Radius (sporadic). */
export type SourceKind = "continuous" | "sporadic";

export const SOURCE_KINDS: readonly SourceKind[] = ["continuous", "sporadic"];

/** The services the user can link. */
export type LinkableConnector = "immich";

/** A link to a service, as the API gives it: never with its key. */
export interface Link {
  id: number;
  connector: LinkableConnector;
  alias: string;
  address: string;
  kind: SourceKind;
}

/** Live Exploration as the API tells it: whether it records, for every device, and what it has recorded. */
export interface LiveExploration {
  on: boolean;
  points: number;
  /** The moment its latest Point was recorded, as ISO 8601: null while it has recorded none. */
  lastPointAt: string | null;
}

/** A Source of the file Connector: a kind of file. */
export interface FileSource {
  /** The name of its kind of file. */
  name: string;
  kind: SourceKind;
  /** The local day of the latest Point it brought into the History, as `YYYY-MM-DD`; null while it has brought none. */
  lastPointDay: string | null;
}

/**
 * The Connectors as the API lists them: the file Connector's Sources, Live Exploration, what linking Immich suggests,
 * and the links.
 */
export interface Connectors {
  file: { sources: FileSource[] };
  live: LiveExploration;
  immich: { suggestedAddress: string };
  links: Link[];
}

/** What the user typed in the link form. */
export interface LinkFormValues {
  alias: string;
  address: string;
  /** Empty, when editing, to keep the saved key. */
  apiKey: string;
  kind: SourceKind;
}

/** How testing a connection went, as the API tells it. */
export type ConnectionOutcome =
  | { outcome: "authorized" }
  | { outcome: "unreachable" }
  | { outcome: "rejected" }
  | { outcome: "forbidden" }
  | { outcome: "failed"; status: number };

/**
 * Why a request about the Connectors failed: the server couldn't be reached, another link has the alias, the values were
 * refused (an empty alias, an address that isn't a web address), or the server failed otherwise (with the HTTP status).
 */
export type LinkFailure =
  | { reason: "unreachable" }
  | { reason: "aliasTaken" }
  | { reason: "invalid" }
  | { reason: "failed"; status: number };

/** A request to the API about the Connectors. */
export interface ConnectorRequest {
  method: "POST" | "PUT" | "DELETE";
  url: string;
  body?: Record<string, unknown>;
}

/** Whether saving the form while editing `editing` changes its kind, which redraws the map. */
export const changesKind = (values: LinkFormValues, editing: Link | null): boolean =>
  editing !== null && values.kind !== editing.kind;

/**
 * Saving the form: linking anew, or editing `editing`, keeping its key if none was typed. Its kind is sent only when it
 * changes, since a change of kind redraws the map before the server answers.
 */
export function saveLinkRequest(values: LinkFormValues, editing: Link | null): ConnectorRequest {
  if (!editing) {
    return { method: "POST", url: "/api/links", body: { connector: "immich", ...values } };
  }
  const body: Record<string, unknown> = { alias: values.alias, address: values.address };
  if (values.apiKey !== "") body.apiKey = values.apiKey;
  if (changesKind(values, editing)) body.kind = values.kind;
  return { method: "PUT", url: `/api/links/${String(editing.id)}`, body };
}

/** Testing the form's values, saved or not: when editing with no key typed, the saved key is tested. */
export function testConnectionRequest(values: LinkFormValues, editing: Link | null): ConnectorRequest {
  const body: Record<string, unknown> = { connector: "immich", address: values.address };
  if (values.apiKey !== "") body.apiKey = values.apiKey;
  else if (editing) body.id = editing.id;
  return { method: "POST", url: "/api/links/test", body };
}

/** Turning Live Exploration off or on, for every device. */
export const turnLiveExplorationRequest = (on: boolean): ConnectorRequest => ({
  method: "PUT",
  url: "/api/live-exploration",
  body: { on },
});

/**
 * How long, in milliseconds, sending a batch of Live Exploration Points may take before it is taken as failed: on a
 * flaky connection a request may otherwise never end, and hold back every Point after it.
 */
const SEND_LIVE_POINTS_WITHIN = 30_000;

/**
 * Sends a batch of Points that Live Exploration recorded on this device to the History: whether the server accepted it
 * or refused it (as invalid). It rejects when the server couldn't be reached in time, or failed otherwise.
 */
export async function sendLivePoints(points: readonly RecordedPoint[]): Promise<"accepted" | "refused"> {
  const response = await fetch("/api/live-exploration/points", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ points }),
    signal: AbortSignal.timeout(SEND_LIVE_POINTS_WITHIN),
  });
  if (response.status === 400) return "refused";
  if (!response.ok) throw new Error(`Sending Live Exploration Points failed (${String(response.status)})`);
  return "accepted";
}

/** Unlinking a link. */
export const unlinkRequest = (link: Link): ConnectorRequest => ({ method: "DELETE", url: `/api/links/${String(link.id)}` });

/** Why the server refused a request about the Connectors, from its HTTP status. */
export function linkFailureFor(status: number): LinkFailure {
  if (status === 409) return { reason: "aliasTaken" };
  if (status === 400) return { reason: "invalid" };
  return { reason: "failed", status };
}

/** A request about the Connectors failed, as `failure` tells. */
export class ConnectorRequestFailed extends Error {
  readonly failure: LinkFailure;
  constructor(failure: LinkFailure) {
    super(`A request about the Connectors failed (${failure.reason})`);
    this.failure = failure;
  }
}

/** Sends a request about the Connectors: its answer, if any. */
async function send<T>(request: ConnectorRequest): Promise<T> {
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      ...(request.body && { headers: { "content-type": "application/json" }, body: JSON.stringify(request.body) }),
    });
  } catch {
    throw new ConnectorRequestFailed({ reason: "unreachable" });
  }
  if (!response.ok) throw new ConnectorRequestFailed(linkFailureFor(response.status));
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** The Connectors and the links. */
export async function fetchConnectors(): Promise<Connectors> {
  const response = await fetch("/api/connectors");
  if (!response.ok) throw new Error(`Listing the Connectors failed (${String(response.status)})`);
  return (await response.json()) as Connectors;
}

/** What the Settings panel shows of Live Exploration. */
export interface LiveValues {
  liveExploration: boolean;
}

/** The Connectors section of the Settings panel, wired. */
export interface ConnectorsSection {
  /** Shows Live Exploration's switch as it is pending, or in force, and lets it be turned unless changes are applied. */
  show(state: PendingState<LiveValues>): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
  /** Lists the Connectors anew, as the server now tells them. */
  relist(): void;
  /**
   * Turns Live Exploration off or on, for every device, and gives it as the server now tells it. Fails with a
   * `ConnectorRequestFailed`, or with whatever else went wrong.
   */
  turnLive(on: boolean): Promise<LiveExploration>;
}

/** Finds an element the section is built with, of the kind it must be. */
function part<T extends Element>(parent: ParentNode, selector: string, kind: new () => T): T {
  const element = parent.querySelector(selector);
  if (!(element instanceof kind)) throw new Error(`The Connectors section is missing ${selector}`);
  return element;
}

/**
 * Wires the section: its `ul.connector-list` lists the file Connector and Live Exploration, neither of which can be
 * unlinked, and each link by its alias and kind, with buttons to edit and unlink it. Live Exploration's row tells what
 * it has recorded, and, where `canRecord` is false (the browser gives this device no position), why this device can't
 * record; its switch, which turns it off and on for every device, makes that a Pending Change, told to `pending`, shown
 * with its value in force and its new one and a button that undoes it. The switch stays disabled until `show` gives it
 * the value in force. `button.link-immich` opens `form.link-form` to link
 * Immich, which also edits a link, and tests a connection with `button.test` before or without saving. `onListed` gets
 * the Connectors each time they are listed anew, and `onLive` Live Exploration each time it is listed;
 * `onKindChanged` is called once a link's change of kind has redrawn the map
 * on the server.
 */
export function setUpConnectorsSection(
  section: HTMLElement,
  texts: () => Texts,
  canRecord: boolean,
  pending: Pick<PendingChanges<LiveValues>, "change" | "undo">,
  onListed: (connectors: Connectors) => void,
  onLive: (live: LiveExploration) => void,
  onKindChanged: () => void,
): ConnectorsSection {
  const list = part(section, "ul.connector-list", HTMLUListElement);
  const linkButton = part(section, "button.link-immich", HTMLButtonElement);
  const form = part(section, "form.link-form", HTMLFormElement);
  const alias = part(form, 'input[name="alias"]', HTMLInputElement);
  const address = part(form, 'input[name="address"]', HTMLInputElement);
  const apiKey = part(form, 'input[name="apiKey"]', HTMLInputElement);
  const kind = part(form, 'select[name="kind"]', HTMLSelectElement);
  const testButton = part(form, "button.test", HTMLButtonElement);
  const cancel = part(form, "button.cancel", HTMLButtonElement);
  const output = part(section, "output.status", HTMLOutputElement);

  let connectors: Connectors | undefined;
  /** The link being edited, or null when linking anew. */
  let editing: Link | null = null;
  let told: { message: (texts: Texts) => string; state?: "busy" | "done" | "error" } | undefined;

  const tell = (message: ((texts: Texts) => string) | undefined, state?: "busy" | "done" | "error") => {
    told = message && { message, state };
    renderStatus();
  };

  const renderStatus = () => {
    output.textContent = told ? told.message(texts()) : "";
    if (told?.state) output.dataset.state = told.state;
    else delete output.dataset.state;
  };

  const tellFailure = (error: unknown) => {
    if (error instanceof ConnectorRequestFailed) {
      const { failure } = error;
      tell((t) => t.linkFailure(failure), "error");
    } else {
      console.error(error);
      tell(() => (error instanceof Error ? error.message : String(error)), "error");
    }
  };

  const values = (): LinkFormValues => ({
    alias: alias.value,
    address: address.value,
    apiKey: apiKey.value,
    kind: kind.value as SourceKind,
  });

  const busy = (on: boolean) => {
    for (const control of form.elements) (control as HTMLInputElement).disabled = on;
  };

  const renderList = () => {
    const current = texts();
    const file = document.createElement("li");
    const fileName = document.createElement("strong");
    fileName.textContent = current.fileConnector;
    const fileHint = document.createElement("small");
    fileHint.textContent = current.fileConnectorHint;
    file.append(fileName, fileHint);

    const live = connectors ? [liveItem(connectors, current)] : [];

    const links = (connectors?.links ?? []).map((link) => {
      const item = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = link.alias;
      const details = document.createElement("small");
      details.textContent = current.linkDetails(link);
      const actions = document.createElement("span");
      actions.className = "actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = current.linkEdit;
      edit.setAttribute("aria-label", current.linkEditLabel(link.alias));
      edit.addEventListener("click", () => {
        openForm(link);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = current.linkUnlink;
      remove.setAttribute("aria-label", current.linkUnlinkLabel(link.alias));
      remove.addEventListener("click", () => {
        if (!confirm(texts().linkUnlinkConfirm(link.alias))) return;
        remove.disabled = true;
        send(unlinkRequest(link))
          .then(async () => {
            if (editing?.id === link.id) closeForm();
            tell((t) => t.linkUnlinked(link.alias), "done");
            await refresh();
          })
          .catch((error: unknown) => {
            remove.disabled = false;
            tellFailure(error);
          });
      });
      actions.append(edit, remove);
      item.append(name, details, actions);
      return item;
    });
    if (live.length > 0 && list.contains(liveRow.item)) {
      // Live Exploration's row stays put, so that its switch keeps the focus: only the rows around it are replaced.
      for (const child of [...list.children]) if (child !== liveRow.item) child.remove();
      liveRow.item.before(file);
      liveRow.item.after(...links);
    } else list.replaceChildren(file, ...live, ...links);
  };

  /**
   * Live Exploration's row: its name, what it is, what it has recorded, and its switch. Built once, so that listing the
   * Connectors anew disturbs neither the switch's focus nor its Pending Change.
   */
  const liveRow = (() => {
    const item = document.createElement("li");
    item.className = "live";
    const name = document.createElement("strong");
    const hint = document.createElement("small");
    const recorded = document.createElement("small");
    const unavailable = document.createElement("small");
    unavailable.hidden = canRecord;
    const actions = document.createElement("span");
    actions.className = "actions";
    const turn = document.createElement("input");
    turn.type = "checkbox";
    turn.setAttribute("role", "switch");
    turn.disabled = true;
    turn.addEventListener("change", () => {
      pending.change("liveExploration", turn.checked);
    });
    const mark = pendingMark(() => {
      pending.undo("liveExploration");
    }, turn);
    actions.append(turn);
    item.append(name, actions, mark.element, hint, recorded, unavailable);
    return { item, name, hint, recorded, unavailable, turn, mark };
  })();

  let shownLive: PendingState<LiveValues> | undefined;

  /** Shows Live Exploration's switch as it is pending, or in force. */
  const showLive = (state: PendingState<LiveValues>) => {
    shownLive = state;
    const current = texts();
    const inForce = state.inForce.liveExploration;
    if (inForce === undefined) return;
    const changed = state.changes.liveExploration;
    liveRow.turn.checked = changed ?? inForce;
    liveRow.turn.disabled = state.applying;
    liveRow.mark.show(
      changed === undefined
        ? undefined
        : { name: current.liveExploration, from: current.switchValue(inForce), to: current.switchValue(changed) },
      current,
      state.applying,
    );
  };

  /** Live Exploration's row, told as listed, in the texts in use now. */
  const liveItem = (listed: Connectors, current: Texts): HTMLLIElement => {
    liveRow.name.textContent = current.liveExploration;
    liveRow.hint.textContent = current.liveExplorationHint;
    liveRow.recorded.textContent = current.liveExplorationRecorded(listed.live, new Date());
    liveRow.unavailable.textContent = canRecord ? "" : current.liveExplorationUnavailable;
    liveRow.turn.setAttribute("aria-label", current.liveExploration);
    if (shownLive) showLive(shownLive);
    return liveRow.item;
  };

  const renderForm = () => {
    const current = texts();
    for (const label of form.querySelectorAll<HTMLElement>("[data-field]")) {
      label.textContent = current.linkFields[label.dataset.field as keyof Texts["linkFields"]];
    }
    kind.replaceChildren(
      ...SOURCE_KINDS.map((each) => {
        const option = document.createElement("option");
        option.value = each;
        option.textContent = current.sourceKinds[each];
        return option;
      }),
    );
    kind.value = kind.dataset.chosen ?? editing?.kind ?? "sporadic";
    apiKey.placeholder = editing ? current.linkKeyKept : "";
  };

  const render = () => {
    renderList();
    renderForm();
    renderStatus();
  };

  const openForm = (link: Link | null) => {
    editing = link;
    alias.value = link?.alias ?? "";
    address.value = link?.address ?? connectors?.immich.suggestedAddress ?? "";
    apiKey.value = "";
    apiKey.required = link === null;
    delete kind.dataset.chosen;
    form.hidden = false;
    linkButton.hidden = true;
    busy(false);
    renderForm();
    tell(undefined);
    alias.focus();
  };

  const closeForm = () => {
    editing = null;
    form.hidden = true;
    linkButton.hidden = false;
    form.reset();
  };

  const refresh = async () => {
    connectors = await fetchConnectors();
    renderList();
    onListed(connectors);
    onLive(connectors.live);
  };

  kind.addEventListener("change", () => {
    kind.dataset.chosen = kind.value;
  });

  linkButton.addEventListener("click", () => {
    openForm(null);
  });

  cancel.addEventListener("click", () => {
    closeForm();
    tell(undefined);
  });

  testButton.addEventListener("click", () => {
    // The key is only needed when there is no saved one to test.
    if (!address.reportValidity() || (editing === null && !apiKey.reportValidity())) return;
    busy(true);
    tell((t) => t.linkTesting, "busy");
    send<ConnectionOutcome>(testConnectionRequest(values(), editing))
      .then((outcome) => {
        tell((t) => t.connectionOutcome(outcome), outcome.outcome === "authorized" ? "done" : "error");
      })
      .catch(tellFailure)
      .finally(() => {
        busy(false);
      });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const wasEditing = editing;
    const redraws = changesKind(values(), wasEditing);
    busy(true);
    // A change of kind redraws the map before the server answers, which may take a while with a large History.
    tell(redraws ? (t) => t.redrawing : undefined, redraws ? "busy" : undefined);
    send<Link>(saveLinkRequest(values(), wasEditing))
      .then(async (saved) => {
        closeForm();
        tell((t) => (wasEditing ? t.linkEdited(saved.alias) : t.linkLinked(saved.alias)), "done");
        if (redraws) onKindChanged();
        await refresh();
      })
      .catch((error: unknown) => {
        busy(false);
        tellFailure(error);
      });
  });

  render();
  refresh().catch(console.error);
  return {
    show: showLive,
    retell: render,
    relist() {
      refresh().catch(console.error);
    },
    async turnLive(on) {
      const turned = await send<LiveExploration>(turnLiveExplorationRequest(on));
      if (connectors) connectors.live = turned;
      renderList();
      return turned;
    },
  };
}
