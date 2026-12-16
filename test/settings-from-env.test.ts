import { describe, expect, it } from "vitest";
import { settingsFromEnv } from "../src/server/settings.ts";

describe("Settings from the environment", () => {
  it("are the initial values when no variable is set", () => {
    expect(settingsFromEnv({})).toEqual({
      sightRadiusMeters: 100,
      explorationSpeedKmh: 300,
      accuracyThresholdMeters: 200,
      minimumVisibleSizePx: 8,
    });
  });

  it("are read each from its variable", () => {
    expect(
      settingsFromEnv({
        FOW_SIGHT_RADIUS_METERS: "150",
        FOW_EXPLORATION_SPEED_KMH: "250.5",
        FOW_ACCURACY_THRESHOLD_METERS: "500",
        FOW_MINIMUM_VISIBLE_SIZE_PX: "12",
      }),
    ).toEqual({
      sightRadiusMeters: 150,
      explorationSpeedKmh: 250.5,
      accuracyThresholdMeters: 500,
      minimumVisibleSizePx: 12,
    });
  });

  // docker compose passes a variable nobody set as an empty one.
  it.each(["", "  "])("take the initial value for a variable set to %j", (value) => {
    expect(settingsFromEnv({ FOW_SIGHT_RADIUS_METERS: value }).sightRadiusMeters).toBe(100);
  });

  it.each([
    ["FOW_SIGHT_RADIUS_METERS", "a lot"],
    ["FOW_SIGHT_RADIUS_METERS", "0"],
    ["FOW_EXPLORATION_SPEED_KMH", "-300"],
    ["FOW_ACCURACY_THRESHOLD_METERS", "Infinity"],
    ["FOW_MINIMUM_VISIBLE_SIZE_PX", "8px"],
  ])("are rejected when %s is %j, naming the variable", (variable, value) => {
    expect(() => settingsFromEnv({ [variable]: value })).toThrow(variable);
  });
});
