import type { IgnoringPreview } from "../shared/ignoring-preview.ts";
import type { Texts } from "./i18n/texts.ts";
import { joiningLegs } from "./ignoring-preview.ts";
import { byYear, radiusAt, RADIUS_STEPS, stepOf, type EditingState, type MapEditing, type PreviewState, type SpotDay } from "./map-editing.ts";

/** The sheet at the map's foot while editing it, wired. */
export interface EditingSheet {
  /** Shows what editing the map shows now. */
  show(state: EditingState): void;
  /** Tells what is shown again, in the texts in use now. */
  retell(): void;
  /** Puts the focus on the sheet, as editing starts. */
  focus(): void;
  /**
   * How far to move the map, in pixels, for the sheet to leave in view a spot of it (a point of the map's container,
   * whose box `mapBox` is), or null if it does: once it lists the days, too.
   */
  uncovering(spot: { x: number; y: number }, mapBox: DOMRect): [number, number] | null;
}

/** How far from the sheet, in pixels, a spot must lie to be left where it is. */
const SHEET_MARGIN = 48;

/**
 * What a preview tells, each figure only when it applies: that the map would stay the same; or roughly how much Fog
 * would return, how the Points left would be joined by Legs that still clear Fog, and the Known Places lost.
 */
function figuresOf(preview: IgnoringPreview, texts: Texts): string[] {
  if (!preview.changesTheMap) return [texts.editNothingChanges];
  const figures: string[] = [];
  if (preview.fogReturnsSquareMeters > 0) figures.push(texts.editFogReturns(preview.fogReturnsSquareMeters));
  const legs = joiningLegs(preview).features;
  if (legs.length > 0) figures.push(texts.editJoiningLegs(legs.length, legs[0]?.properties.meters ?? 0));
  if (preview.knownPlacesLost.length > 0) figures.push(texts.editPlacesLost(preview.knownPlacesLost.map((place) => place.name)));
  return figures.length > 0 ? figures : [texts.editMapChanges];
}

/** What the sheet says of a preview while it is worked out, or once it failed; null otherwise. */
function previewStatus(preview: PreviewState, texts: Texts): string | null {
  if (preview.status === "asking") return texts.editPreviewing;
  if (preview.status === "failed") return texts.editPreviewFailure(preview.failure);
  return null;
}

/** Finds an element the sheet is built with. */
function part(sheet: HTMLElement, selector: string): HTMLElement {
  const element = sheet.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`The editing sheet is missing ${selector}`);
  return element;
}

/**
 * Wires the sheet that edits the map to `editing`: its heading, its button leaving it (`button.close`, which calls
 * `onLeave`), the hint to tap the map (`.hint`), the radius's slider (`.radius input`, with its `output`), the days
 * chosen and the buttons choosing all and none (`.chosen`, `button.all`, `button.none`), what it is doing (`.status`,
 * with `button.retry` after a failure, or why a circle without Points may be cleared), what ignoring the days chosen
 * would do (`.preview`: the button asking for it, `button.ask-preview`, its figures, `.figures`, and the toggle showing
 * the map as it would be left, `button.as-left`), the days with Points in the circle grouped by year (`.days`, each
 * marked with its jump, if any), and a live region telling what changed (`.told`). It speaks with the texts `texts`
 * gives at each moment.
 *
 * The list of days is built once per answer from the server, however many days it holds, and each day's button only
 * marked chosen or not as the choice changes.
 */
export function setUpEditingSheet(
  sheet: HTMLElement,
  texts: () => Texts,
  editing: MapEditing,
  onLeave: () => void,
): EditingSheet {
  const heading = part(sheet, "h2");
  const hint = part(sheet, ".hint");
  const radius = part(sheet, ".radius");
  const slider = part(radius, "input") as HTMLInputElement;
  const radiusValue = part(radius, "output") as HTMLOutputElement;
  const choice = part(sheet, ".choice");
  const chosenText = part(choice, ".chosen");
  const all = part(choice, "button.all") as HTMLButtonElement;
  const none = part(choice, "button.none") as HTMLButtonElement;
  const previewing = part(sheet, ".preview");
  const askPreview = part(previewing, "button.ask-preview") as HTMLButtonElement;
  const figures = part(previewing, ".figures");
  const asLeft = part(previewing, "button.as-left") as HTMLButtonElement;
  const status = part(sheet, ".status");
  const retry = part(sheet, "button.retry") as HTMLButtonElement;
  const list = part(sheet, ".days");
  const told = part(sheet, ".told");

  slider.min = "0";
  slider.max = String(RADIUS_STEPS);
  slider.step = "1";

  /** The days the list was built from, and each one's button. */
  let listed: readonly SpotDay[] | null = null;
  let buttons = new Map<string, HTMLButtonElement>();
  /** What was last told in the live region, and the state it was told of. */
  let lastTold = "";
  let shown: EditingState = editing.state;
  /** The preview whose figures the sheet shows, if any. */
  let figuresShownFor: (PreviewState & { status: "told" }) | null = null;

  part(sheet, "button.close").addEventListener("click", onLeave);
  slider.addEventListener("input", () => {
    editing.resize(radiusAt(Number(slider.value)));
  });
  // Once the slider rests: let go, or a key pressed on it.
  slider.addEventListener("change", () => {
    editing.rest();
  });
  all.addEventListener("click", () => {
    editing.chooseAll();
  });
  none.addEventListener("click", () => {
    editing.chooseNone();
  });
  retry.addEventListener("click", () => {
    // The button goes while the days are asked for again: the focus goes to the sheet, rather than being lost.
    heading.focus();
    editing.retry();
  });
  askPreview.addEventListener("click", () => {
    // The button goes while the preview is worked out: the focus goes to the sheet, rather than being lost.
    heading.focus();
    editing.askPreview();
  });
  asLeft.addEventListener("click", () => {
    const { preview } = editing.state;
    if (preview.status === "told") editing.showAsLeft(!preview.asLeft);
  });
  list.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-day]");
    const day = button?.dataset.day;
    if (button && day) editing.choose(day, button.getAttribute("aria-pressed") !== "true");
  });

  /** Builds the list anew from `days`, grouped by year. */
  const build = (days: readonly SpotDay[] | null) => {
    const current = texts();
    listed = days;
    buttons = new Map();
    list.replaceChildren(
      ...byYear(days ?? []).map(({ year, days: ofYear }) => {
        const group = document.createElement("section");
        group.className = "year";
        const yearHeading = document.createElement("h3");
        yearHeading.textContent = year;
        const chips = document.createElement("div");
        chips.className = "chips";
        for (const { day, points, jump } of ofYear) {
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.day = day;
          button.setAttribute("aria-pressed", "false");
          button.setAttribute("aria-label", current.editDayLabel(day, points, jump));
          const date = document.createElement("time");
          date.dateTime = day;
          date.textContent = current.editDayDate(day);
          const count = document.createElement("small");
          count.textContent = current.editDayPoints(points);
          button.append(date, count);
          if (jump) {
            // Told to screen readers by the button's name.
            const mark = document.createElement("small");
            mark.className = "jump";
            mark.textContent = `⚡\u00a0${current.editJump(jump)}`;
            button.append(mark);
          }
          chips.append(button);
          buttons.set(day, button);
        }
        group.append(yearHeading, chips);
        return group;
      }),
    );
  };

  /** What a circle without Points shows: why it may be cleared, if a Leg passes through it, or that it has nothing. */
  const nothingThere = (state: EditingState, current: Texts): string =>
    state.legs ? current.editOnlyLegs(state.legs) : current.editNoPoints;

  /**
   * What the live region tells of `state`, which changes only as an answer comes, the choice changes, or the map is
   * shown otherwise; and all of it again when `retelling`.
   */
  const toTell = (state: EditingState, current: Texts, retelling: boolean): string => {
    if (state.step !== "choosing") return "";
    if (state.failure) return current.editDaysFailure(state.failure);
    if (state.asking || !state.days) return lastTold;
    if (state.days.length === 0) return nothingThere(state, current);
    const { preview } = state;
    const working = previewStatus(preview, current);
    if (working !== null) return working;
    if (preview.status === "told") {
      const before = shown.preview;
      if (retelling || before.status !== "told" || before.told !== preview.told) {
        return `${figuresOf(preview.told, current).join(". ")}.`;
      }
      if (before.asLeft === preview.asLeft) return lastTold;
      return preview.asLeft ? current.editShownAsLeft : current.editShownAsIs;
    }
    const chosen = current.editChosen(state.chosenPoints, state.chosen.size);
    return state.days === shown.days && lastTold !== "" ? chosen : `${current.editDaysFound(state.days.length)}. ${chosen}`;
  };

  const render = (state: EditingState, retelling = false) => {
    const current = texts();
    sheet.hidden = state.step === "off";
    const choosing = state.step === "choosing";
    hint.hidden = choosing;
    radius.hidden = !choosing;
    if (state.circle) {
      const meters = state.circle.radiusMeters;
      // Moving the slider gives the circle the radius at its step: the slider is moved only by a radius given otherwise.
      if (radiusAt(Number(slider.value)) !== meters) slider.value = String(stepOf(meters));
      radiusValue.textContent = current.editRadiusValue(meters);
      slider.setAttribute("aria-valuetext", current.editRadiusValue(meters));
    }

    if (state.days !== listed || retelling) build(state.days);
    for (const [day, button] of buttons) {
      const pressed = String(state.chosen.has(day));
      if (button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
    }
    const hasDays = choosing && state.days !== null && state.days.length > 0;
    list.hidden = !hasDays;
    list.inert = state.asking;
    choice.hidden = !hasDays;
    chosenText.textContent = current.editChosen(state.chosenPoints, state.chosen.size);
    all.disabled = state.asking || state.chosen.size === state.days?.length;
    none.disabled = state.asking || state.chosen.size === 0;

    const { preview } = state;
    previewing.hidden = !hasDays || state.chosen.size === 0;
    askPreview.hidden = preview.status !== "none";
    askPreview.disabled = state.asking;
    const answered = preview.status === "told" ? preview : null;
    if (answered !== figuresShownFor || retelling) {
      figures.replaceChildren(
        ...(answered ? figuresOf(answered.told, current) : []).map((figure) => {
          const item = document.createElement("li");
          item.textContent = figure;
          return item;
        }),
      );
    }
    figuresShownFor = answered;
    figures.hidden = !answered;
    asLeft.hidden = !answered?.told.changesTheMap;
    asLeft.textContent = answered?.asLeft ? current.editAsIs : current.editAsLeft;

    sheet.setAttribute("aria-busy", String(state.asking || preview.status === "asking"));
    const failed = state.failure !== null || preview.status === "failed";
    retry.hidden = !choosing || !failed;
    status.dataset.state = failed ? "error" : "";
    status.textContent = !choosing
      ? ""
      : state.failure
        ? current.editDaysFailure(state.failure)
        : state.asking
          ? current.editAsking
          : state.days?.length === 0
            ? nothingThere(state, current)
            : (previewStatus(preview, current) ?? "");

    const telling = toTell(state, current, retelling);
    if (telling !== lastTold || (retelling && telling !== "")) told.textContent = telling;
    lastTold = state.step === "off" ? "" : telling;
    if (state.step === "off") told.textContent = "";
    shown = state;
  };

  return {
    show(state) {
      render(state);
    },
    retell() {
      render(shown, true);
    },
    focus() {
      heading.focus();
    },
    // The spot is put in the middle of what the sheet leaves in view: above it at the map's foot, beside it at a side.
    uncovering(spot, mapBox) {
      const sheetBox = sheet.getBoundingClientRect();
      const tallest = Number.parseFloat(getComputedStyle(sheet).maxHeight) || sheetBox.height;
      const top = Math.min(sheetBox.top, sheetBox.bottom - tallest);
      const x = mapBox.left + spot.x;
      const y = mapBox.top + spot.y;
      if (sheetBox.width >= mapBox.width * 0.6) {
        return y < top - SHEET_MARGIN ? null : [0, y - (mapBox.top + top) / 2];
      }
      if (x > sheetBox.right + SHEET_MARGIN || y < top - SHEET_MARGIN) return null;
      return [x - (sheetBox.right + mapBox.right) / 2, 0];
    },
  };
}
