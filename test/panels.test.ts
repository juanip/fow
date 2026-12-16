import { describe, expect, test } from "vitest";
import { nextOpenPanel } from "../src/web/panels.ts";

describe("which panel is open", () => {
  test("a flap opens its panel", () => {
    expect(nextOpenPanel(null, { flap: "journal" })).toBe("journal");
  });

  test("the flap of the open panel closes it", () => {
    expect(nextOpenPanel("settings", { flap: "settings" })).toBeNull();
  });

  test("the other flap opens its panel in place of the open one", () => {
    expect(nextOpenPanel("journal", { flap: "settings" })).toBe("settings");
  });

  test("closing leaves no panel open, whichever was", () => {
    expect(nextOpenPanel("journal", "close")).toBeNull();
    expect(nextOpenPanel("settings", "close")).toBeNull();
    expect(nextOpenPanel(null, "close")).toBeNull();
  });
});
