/** An Import as the API reports it. */
export interface Import {
  id: number;
  source: string;
  importedAt: string;
  read: number;
  new: number;
  duplicates: number;
  /** Invalid Entries skipped; null for the Imports done before they were counted. */
  invalid: number | null;
}

const SOURCE_NAMES: Record<string, string> = { "android-timeline": "Android Timeline" };

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Shows the Imports done in the section: date, Source, number of new Points and of Invalid Entries, if any. Hidden
 * while there are none.
 */
export async function showImports(section: HTMLElement): Promise<void> {
  const list = section.querySelector("ol");
  if (!list) throw new Error("The Imports list is missing");

  const response = await fetch("/api/imports");
  if (!response.ok) throw new Error(`Listing the Imports failed (${String(response.status)})`);
  const imports = (await response.json()) as Import[];

  list.replaceChildren(...imports.map(itemFor));
  section.hidden = imports.length === 0;
}

function itemFor(imported: Import): HTMLLIElement {
  const item = document.createElement("li");
  const date = document.createElement("time");
  date.dateTime = imported.importedAt;
  date.textContent = dateFormat.format(new Date(imported.importedAt));
  const details = document.createElement("span");
  details.className = "details";
  const newPoints = countOf(imported.new, "new Point", "new Points");
  const invalid = imported.invalid ? ` · ${countOf(imported.invalid, "Invalid Entry", "Invalid Entries")}` : "";
  details.textContent = `${SOURCE_NAMES[imported.source] ?? imported.source} · ${newPoints}${invalid}`;
  item.append(date, details);
  return item;
}

function countOf(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count.toLocaleString()} ${many}`;
}
