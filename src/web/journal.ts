import type { Language } from "./i18n/locale.ts";
import type { Texts } from "./i18n/texts.ts";

/** A place of a Journal Entry, as the API gives it: named as it was when it entered the Journal. */
export interface JournalPlace {
  id: number;
  name: string;
  kind: "city" | "town" | "village";
  /** Longitude and latitude. */
  position: [number, number];
}

/** A Journal Entry, as the API gives it. */
export interface JournalEntry {
  /** Local dates, as `YYYY-MM-DD`. */
  firstDay: string;
  lastDay: string;
  places: (JournalPlace & { near: boolean })[];
  via: JournalPlace[];
  /** West, south, east and north. */
  bounds: [number, number, number, number];
}

/** The Journal, newest first, its places named in `language`. */
export async function fetchJournal(language: Language, signal: AbortSignal): Promise<JournalEntry[]> {
  const response = await fetch(`/api/journal?${new URLSearchParams({ lang: language }).toString()}`, { signal });
  if (!response.ok) throw new Error(`Asking for the Journal failed: ${String(response.status)}`);
  return (await response.json()) as JournalEntry[];
}

/** The Journal's list in the page, wired. */
export interface JournalList {
  /** Shows these entries, in place of those shown. */
  show(entries: readonly JournalEntry[]): void;
  /** Tells the entries shown again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires the section's list (`ol`) of Journal Entries, and its `.empty` note while there are none. Tapping an entry
 * calls `onChoose` with it. It speaks with the texts `texts` gives at each moment.
 */
export function setUpJournalList(
  section: HTMLElement,
  texts: () => Texts,
  onChoose: (entry: JournalEntry) => void,
): JournalList {
  const list = section.querySelector("ol");
  const empty = section.querySelector<HTMLElement>(".empty");
  if (!list || !empty) throw new Error("The Journal's list is missing");

  let shown: readonly JournalEntry[] = [];

  const render = () => {
    const current = texts();
    list.replaceChildren(
      ...shown.map((entry) => {
        const button = document.createElement("button");
        button.type = "button";
        button.title = current.journalShow;
        button.addEventListener("click", () => {
          onChoose(entry);
        });

        const days = document.createElement("time");
        days.dateTime = entry.firstDay;
        days.textContent = current.journalDays(entry.firstDay, entry.lastDay);
        const places = document.createElement("span");
        places.className = "places";
        places.textContent = current.journalPlaces(entry.places);
        button.append(days, places);
        if (entry.via.length > 0) {
          const via = document.createElement("small");
          via.className = "via";
          via.textContent = current.journalVia(entry.via.map((place) => place.name));
          button.append(via);
        }

        const item = document.createElement("li");
        item.append(button);
        return item;
      }),
    );
    empty.hidden = shown.length > 0;
  };

  return {
    show(entries) {
      shown = entries;
      render();
    },
    retell: render,
  };
}
