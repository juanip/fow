import { describe, expect, test } from "vitest";
import { textsFor } from "../src/web/i18n/texts.ts";
import { SETTING_SLIDERS, sliderBounds } from "../src/web/settings.ts";
import { DEFAULT_SETTINGS, SETTING_NAMES } from "../src/server/settings.ts";

const slider = { name: "sightRadiusMeters", min: 10, max: 500, step: 10 } as const;

describe("a Setting's slider", () => {
  test("spans its range when the value lies in it", () => {
    expect(sliderBounds(slider, 100)).toEqual({ min: 10, max: 500 });
  });

  test("reaches further, to a value above its range", () => {
    expect(sliderBounds(slider, 1500)).toEqual({ min: 10, max: 1500 });
  });

  test("reaches further, to a value below its range", () => {
    expect(sliderBounds(slider, 5)).toEqual({ min: 5, max: 500 });
  });
});

describe("the Settings' sliders", () => {
  test("are one per Setting, in the order the server gives them", () => {
    expect(SETTING_SLIDERS.map((each) => each.name)).toEqual(SETTING_NAMES);
  });

  test("hold each Setting's initial value, on a step", () => {
    for (const { name, min, max, step } of SETTING_SLIDERS) {
      const value = DEFAULT_SETTINGS[name];
      expect(value, name).toBeGreaterThanOrEqual(min);
      expect(value, name).toBeLessThanOrEqual(max);
      expect(Number.isInteger((value - min) / step), name).toBe(true);
    }
  });
});

describe("a Setting's value", () => {
  const spanish = textsFor("es", {});
  const english = textsFor("en", {});

  test("is told with its unit, in the locale's numerals", () => {
    expect(spanish.settingValue("sightRadiusMeters", 12_500)).toBe("12.500\u00a0m");
    expect(english.settingValue("sightRadiusMeters", 12_500)).toBe("12,500\u00a0m");
    expect(spanish.settingValue("explorationSpeedKmh", 250.5)).toBe("250,5\u00a0km/h");
    expect(english.settingValue("accuracyThresholdMeters", 200)).toBe("200\u00a0m");
    expect(english.settingValue("minimumVisibleSizePx", 8)).toBe("8\u00a0px");
    expect(spanish.settingValue("mergeDistancePx", 12)).toBe("12\u00a0px");
    expect(spanish.settingValue("inferenceWindowMinutes", 30)).toBe("30\u00a0min");
    expect(english.settingValue("inferenceSpeedKmh", 12.5)).toBe("12.5\u00a0km/h");
  });

  test("is named in each language", () => {
    expect(spanish.settingNames.sightRadiusMeters).toBe("Radio de visión");
    expect(english.settingNames.sightRadiusMeters).toBe("Sight radius");
    expect(spanish.settingNames.inferenceWindowMinutes).toBe("Ventana de inferencia");
    expect(english.settingNames.inferenceSpeedKmh).toBe("Inference speed");
  });
});
