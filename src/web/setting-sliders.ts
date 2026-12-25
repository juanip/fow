import type { Texts } from "./i18n/texts.ts";
import type { PendingChanges, PendingState } from "./pending-changes.ts";
import { pendingMark } from "./pending-mark.ts";
import { SETTING_SLIDERS, sliderBounds, type Settings } from "./settings.ts";

/** The Settings' sliders, wired. */
export interface SettingSliders {
  /** Shows each Setting as it is pending, or in force, and lets it be changed unless the changes are being applied. */
  show(state: PendingState<Settings>): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * Wires a slider per Setting into the section's `.sliders`. Moving one shows its value and makes it a Pending Change,
 * told to `pending`; a changed slider shows its value in force and its new one, with a button that undoes only that
 * change. The sliders stay disabled until `show` gives them the Settings in force.
 */
export function setUpSettingSliders(
  section: HTMLElement,
  texts: () => Texts,
  pending: Pick<PendingChanges<Settings>, "change" | "undo">,
): SettingSliders {
  const container = section.querySelector(".sliders");
  if (!container) throw new Error("The Settings' sliders are missing their place");

  const rows = SETTING_SLIDERS.map((slider) => {
    const row = document.createElement("div");
    row.className = "setting";
    const label = document.createElement("label");
    label.htmlFor = `setting-${slider.name}`;
    const name = document.createElement("span");
    const value = document.createElement("output");
    value.htmlFor.add(label.htmlFor);
    label.append(name, value);
    const input = document.createElement("input");
    input.type = "range";
    input.id = label.htmlFor;
    input.step = String(slider.step);
    input.disabled = true;
    const mark = pendingMark(() => {
      pending.undo(slider.name);
    }, input);
    const hint = document.createElement("small");
    row.append(label, input, mark.element, hint);

    input.addEventListener("input", () => {
      pending.change(slider.name, input.valueAsNumber);
    });
    return { slider, name, value, input, mark, hint, row };
  });
  container.replaceChildren(...rows.map(({ row }) => row));

  let shown: PendingState<Settings> | undefined;

  const show = (state: PendingState<Settings>) => {
    shown = state;
    const now = texts();
    for (const { slider, value, input, mark } of rows) {
      const inForce = state.inForce[slider.name];
      if (inForce === undefined) continue;
      const changed = state.changes[slider.name];
      const wanted = changed ?? inForce;
      const around = sliderBounds(slider, inForce);
      input.min = String(Math.min(around.min, wanted));
      input.max = String(Math.max(around.max, wanted));
      // Set again only when it differs, so as not to disturb a slider being moved.
      if (input.valueAsNumber !== wanted) input.value = String(wanted);
      input.disabled = state.applying;
      value.textContent = now.settingValue(slider.name, wanted);
      mark.show(
        changed === undefined
          ? undefined
          : {
              name: now.settingNames[slider.name],
              from: now.settingValue(slider.name, inForce),
              to: now.settingValue(slider.name, changed),
            },
        now,
        state.applying,
      );
    }
  };

  const retell = () => {
    const now = texts();
    for (const { slider, name, hint } of rows) {
      name.textContent = now.settingNames[slider.name];
      hint.textContent = now.settingHints[slider.name];
    }
    if (shown) show(shown);
  };
  retell();

  return { show, retell };
}
