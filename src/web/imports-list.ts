/** An Import as the API reports it. */
export interface Import {
  id: number;
  source: string;
  importedAt: string;
  read: number;
  new: number;
  duplicates: number;
}

const SOURCE_NAMES: Record<string, string> = { "android-timeline": "Android Timeline" };

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Shows the Imports done in the section: date, Source and number of new Points. Hidden while there are none. */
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
  const newPoints = imported.new === 1 ? "1 new Point" : `${imported.new.toLocaleString()} new Points`;
  details.textContent = `${SOURCE_NAMES[imported.source] ?? imported.source} · ${newPoints}`;
  item.append(date, details);
  return item;
}
