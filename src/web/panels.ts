/** The side panels of the interface, each opened from its flap: the Journal (with the Import action) and the Settings. */
export type Panel = "journal" | "settings";

/** What happens to the panels: a flap is tapped, or the open panel is closed (its ×, a tap on the map, Escape). */
export type PanelEvent = { flap: Panel } | "close";

/** Which panel is open after the event: never two at once. */
export function nextOpenPanel(open: Panel | null, event: PanelEvent): Panel | null {
  if (event === "close" || event.flap === open) return null;
  return event.flap;
}

/** The panels in the page, driven by their flaps, their × and Escape; anything else tells them through `dispatch`. */
export interface Panels {
  /** The panel open now. */
  readonly open: Panel | null;
  dispatch(event: PanelEvent): void;
  /** Tells `listener` each time the open panel changes: the panel open now, and the one open before. */
  onChange(listener: (open: Panel | null, before: Panel | null) => void): void;
}

/**
 * Wires the drawer: its flaps (`button.flap[data-panel]`) and its panels (`.panel`, with the panel's name as id, and
 * a `button.close`). The drawer carries the open panel's name in `data-open`; the panel last open stays shown, though
 * inert, while the drawer slides away.
 */
export function setUpPanels(drawer: HTMLElement): Panels {
  const flaps = [...drawer.querySelectorAll<HTMLButtonElement>("button.flap[data-panel]")];
  const panels = [...drawer.querySelectorAll<HTMLElement>(".panel")];
  let open: Panel | null = null;
  let shown: Panel | null = null;
  const listeners: ((open: Panel | null, before: Panel | null) => void)[] = [];

  const dispatch = (event: PanelEvent) => {
    const before = open;
    open = nextOpenPanel(open, event);
    shown = open ?? shown;
    if (open) drawer.dataset.open = open;
    else delete drawer.dataset.open;

    for (const flap of flaps) flap.setAttribute("aria-expanded", String(flap.dataset.panel === open));
    for (const panel of panels) {
      // Focus inside a panel that goes inert would be lost: it goes back to that panel's flap.
      if (panel.id !== open && panel.contains(document.activeElement)) {
        flaps.find((flap) => flap.dataset.panel === panel.id)?.focus();
      }
      panel.inert = panel.id !== open;
      panel.hidden = panel.id !== shown;
    }
    if (open !== before) for (const listener of listeners) listener(open, before);
  };

  for (const flap of flaps) {
    flap.addEventListener("click", () => {
      dispatch({ flap: flap.dataset.panel as Panel });
    });
  }
  for (const close of drawer.querySelectorAll(".panel button.close")) {
    close.addEventListener("click", () => {
      dispatch("close");
    });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) dispatch("close");
  });

  return {
    get open() {
      return open;
    },
    dispatch,
    onChange(listener) {
      listeners.push(listener);
    },
  };
}
