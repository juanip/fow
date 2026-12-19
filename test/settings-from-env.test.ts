import { describe, expect, it } from "vitest";
import { settingsFromEnv } from "../src/server/settings.ts";

describe("Settings from the environment", () => {
  it("are the initial values when no variable is set", () => {
    expect(settingsFromEnv({})).toEqual({
      sightRadiusMeters: 100,
      explorationSpeedKmh: 300,
      inferenceWindowMinutes: 30,
      inferenceSpeedKmh: 30,
      accuracyThresholdMeters: 200,
      minimumVisibleSizePx: 12,
      mergeDistancePx: 12,
      knownCityDistanceMeters: 2000,
      knownTownDistanceMeters: 1000,
      knownVillageDistanceMeters: 500,
      knownNeighbourhoodDistanceMeters: 300,
    });
  });

  it("are read each from its variable", () => {
    expect(
      settingsFromEnv({
        FOW_SIGHT_RADIUS_METERS: "150",
        FOW_EXPLORATION_SPEED_KMH: "250.5",
        FOW_INFERENCE_WINDOW_MINUTES: "45",
        FOW_INFERENCE_SPEED_KMH: "12.5",
        FOW_ACCURACY_THRESHOLD_METERS: "500",
        FOW_MINIMUM_VISIBLE_SIZE_PX: "16",
        FOW_MERGE_DISTANCE_PX: "20",
        FOW_KNOWN_CITY_DISTANCE_METERS: "3000",
        FOW_KNOWN_TOWN_DISTANCE_METERS: "1500",
        FOW_KNOWN_VILLAGE_DISTANCE_METERS: "750",
        FOW_KNOWN_NEIGHBOURHOOD_DISTANCE_METERS: "250",
      }),
    ).toEqual({
      sightRadiusMeters: 150,
      explorationSpeedKmh: 250.5,
      inferenceWindowMinutes: 45,
      inferenceSpeedKmh: 12.5,
      accuracyThresholdMeters: 500,
      minimumVisibleSizePx: 16,
      mergeDistancePx: 20,
      knownCityDistanceMeters: 3000,
      knownTownDistanceMeters: 1500,
      knownVillageDistanceMeters: 750,
      knownNeighbourhoodDistanceMeters: 250,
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
    ["FOW_INFERENCE_WINDOW_MINUTES", "0"],
    ["FOW_INFERENCE_SPEED_KMH", "fast"],
    ["FOW_ACCURACY_THRESHOLD_METERS", "Infinity"],
    ["FOW_MINIMUM_VISIBLE_SIZE_PX", "8px"],
    ["FOW_MERGE_DISTANCE_PX", "0"],
    ["FOW_KNOWN_TOWN_DISTANCE_METERS", "-1"],
  ])("are rejected when %s is %j, naming the variable", (variable, value) => {
    expect(() => settingsFromEnv({ [variable]: value })).toThrow(variable);
  });
});
