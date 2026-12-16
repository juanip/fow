import type { Texts } from "./i18n/texts.ts";
import {
  SETTING_SLIDERS,
  saveSettings,
  SettingsFailed,
  sliderBounds,
  type SettingName,
  type Settings,
} from "./settings.ts";

/** The Settings' sliders, wired. */
export interface SettingSliders {
  /** Shows the Settings in force, and lets them be changed. */
  show(settings: Settings): void;
  /** Tells everything again, in the texts in use now. */
  retell(): void;
}

/**
 * How long a slider is left still before its value is stored: moving it with the keyboard changes it at each key, and
 * each change recomputes the map.
 */
const SETTLE_MS = 500;

/**
 * Wires a slider per Setting into the section's `.sliders`: moving one shows its value, and letting go of it stores the
 * Settings, telling in the section's `output` while the map is recomputed, then calls `onChanged`. Changes made
 * meanwhile are stored once that is done. The sliders stay disabled until `show` gives them the Settings in force.
 */
export function setUpSettingSliders(
  section: HTMLElement,
  texts: () => Texts,
  onChanged: (settings: Settings) => void,
): SettingSliders {
  const container = section.querySelector(".sliders");
  const output = section.querySelector("output.status");
  if (!container || !output) throw new Error("The Settings' sliders are missing their place");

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
    const hint = document.createElement("small");
    row.append(label, input, hint);
    return { slider, name, value, input, hint, row };
  });
  container.replaceChildren(...rows.map(({ row }) => row));

  /** The Settings in force, as the server last gave them. */
  let inForce: Settings | undefined;
  /** The Settings as the sliders ask for them. */
  let wanted: Settings | undefined;
  let saving = false;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let told: ((texts: Texts) => string) | undefined;
  /** The value each Setting's slider shows now, which the texts tell again in another language. */
  const shown = new Map<SettingName, number>();

  const tell = (message: ((texts: Texts) => string) | undefined, state?: "busy" | "error") => {
    told = message;
    output.textContent = message ? message(texts()) : "";
    if (state) output.setAttribute("data-state", state);
    else output.removeAttribute("data-state");
  };

  const showValue = (name: SettingName, value: number) => {
    shown.set(name, value);
    const row = rows.find((each) => each.slider.name === name);
    if (row) row.value.textContent = texts().settingValue(name, value);
  };

  const showSliders = (settings: Settings) => {
    for (const { slider, input } of rows) {
      const value = settings[slider.name];
      const { min, max } = sliderBounds(slider, value);
      input.min = String(min);
      input.max = String(max);
      input.value = String(value);
      input.disabled = false;
      showValue(slider.name, value);
    }
  };

  const store = async () => {
    if (saving || !wanted || !inForce) return;
    const asked = wanted;
    if (SETTING_SLIDERS.every(({ name }) => asked[name] === inForce?.[name])) return;
    saving = true;
    tell((t) => t.settingsSaving, "busy");
    try {
      inForce = await saveSettings(asked);
      tell(undefined);
      onChanged(inForce);
    } catch (error) {
      const status = error instanceof SettingsFailed ? error.status : null;
      if (!(error instanceof SettingsFailed)) console.error(error);
      tell((t) => t.settingsFailure(status), "error");
      // What couldn't be stored isn't asked for any more: the sliders go back to what is in force, unless they were moved
      // meanwhile, which is asked for next.
      if (wanted === asked) {
        wanted = inForce;
        showSliders(inForce);
      }
    } finally {
      saving = false;
    }
    await store();
  };

  for (const { slider, input } of rows) {
    input.addEventListener("input", () => {
      showValue(slider.name, input.valueAsNumber);
    });
    input.addEventListener("change", () => {
      if (!wanted) return;
      wanted = { ...wanted, [slider.name]: input.valueAsNumber };
      clearTimeout(settle);
      settle = setTimeout(() => void store(), SETTLE_MS);
    });
  }

  const retell = () => {
    const now = texts();
    for (const { slider, name, hint } of rows) {
      name.textContent = now.settingNames[slider.name];
      hint.textContent = now.settingHints[slider.name];
      const value = shown.get(slider.name);
      if (value !== undefined) showValue(slider.name, value);
    }
    if (told) output.textContent = told(now);
  };
  retell();

  return {
    show(settings) {
      inForce = settings;
      wanted = settings;
      showSliders(settings);
    },
    retell,
  };
}
