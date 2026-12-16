import { importDetails, type Import } from "./imports.ts";

/** The Imports done, newest first, as the API lists them. */
export async function fetchImports(): Promise<Import[]> {
  const response = await fetch("/api/imports");
  if (!response.ok) throw new Error(`Listing the Imports failed (${String(response.status)})`);
  return (await response.json()) as Import[];
}

/** Shows the Imports in the section's list (date, Source and counts), and its `.empty` note while there are none. */
export function showImports(section: HTMLElement, imports: readonly Import[], locale: string): void {
  const list = section.querySelector("ol");
  const empty = section.querySelector<HTMLElement>(".empty");
  if (!list || !empty) throw new Error("The Imports list is missing");

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  list.replaceChildren(
    ...imports.map((imported) => {
      const item = document.createElement("li");
      const date = document.createElement("time");
      date.dateTime = imported.importedAt;
      date.textContent = dateFormat.format(new Date(imported.importedAt));
      const details = document.createElement("span");
      details.textContent = importDetails(imported, locale);
      item.append(date, details);
      return item;
    }),
  );
  empty.hidden = imports.length > 0;
}
