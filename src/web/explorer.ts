import { apiRequest } from "./api-request.ts";
import type { Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";
import { pendingMark } from "./pending-mark.ts";

/** Who the explorer is, as the API tells it: their Explorer's Name, empty while they have given none. */
export interface Explorer {
  name: string;
}

/** What the server keeps about the explorer. Fails with a RequestFailed. */
export const fetchExplorer = (): Promise<Explorer> => apiRequest<Explorer>("GET", "/api/explorer");

/** Stores the Explorer's Name, and gives it as kept: the server drops the spaces around it. Fails with a RequestFailed. */
export const saveExplorer = (explorer: Explorer): Promise<Explorer> =>
  apiRequest<Explorer>("PUT", "/api/explorer", { body: explorer });

/** What the Settings panel shows of the explorer. */
export interface ExplorerValues {
  explorerName: string;
}

/** The explorer's section of the Settings panel, wired. */
export interface ExplorerSection {
  /** Shows the Explorer's Name as it is pending, or in force, and lets it be changed unless changes are being applied. */
  show(state: PendingState<ExplorerValues>): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/** Whether two Explorer's Names are the same once kept: the server drops the spaces around one. */
export const sameExplorerName = (a: string, b: string): boolean => a.trim() === b.trim();

/**
 * Wires the section: typing in its `input` makes the Explorer's Name a Pending Change, told to `pending`, and a changed
 * name shows the name in force and the new one, with a button that undoes that change. The field stays disabled until
 * `show` gives it the name in force. The name is no Setting: storing it redraws nothing but the Current Position.
 */
export function setUpExplorerSection(
  section: HTMLElement,
  texts: () => Texts,
  pending: Pick<PendingChanges<ExplorerValues>, "change" | "undo">,
): ExplorerSection {
  const input = section.querySelector("input");
  const label = section.querySelector("label");
  if (!input || !label) throw new Error("The explorer's section is missing its field");
  const mark = pendingMark(() => {
    pending.undo("explorerName");
  }, input);
  label.after(mark.element);

  input.addEventListener("input", () => {
    pending.change("explorerName", input.value);
  });

  let shown: PendingState<ExplorerValues> | undefined;

  const show = (state: PendingState<ExplorerValues>) => {
    shown = state;
    const now = texts();
    const inForce = state.inForce.explorerName;
    // Without the name in force, the field stays disabled: nothing is shown that might not be kept.
    if (inForce === undefined) return;
    const changed = state.changes.explorerName;
    const wanted = changed ?? inForce;
    // Set again only when it differs, kept or not, so as not to disturb the field while it is typed in.
    if (!sameExplorerName(input.value, wanted) || (document.activeElement !== input && input.value !== wanted)) {
      input.value = wanted;
    }
    input.disabled = state.applying;
    mark.show(
      changed === undefined
        ? undefined
        : { name: now.explorerName, from: now.explorerNameValue(inForce), to: now.explorerNameValue(changed) },
      now,
      state.applying,
    );
  };

  return {
    show,
    retell() {
      if (shown) show(shown);
    },
  };
}
