/**
 * The Settings as the API gives them: the Sight Radius, Exploration Speed, Inference Window and Inference Speed,
 * accuracy threshold, Minimum Visible Size, Merge Distance, and the distance that makes each kind of place a Known
 * Place.
 */
export interface Settings {
  sightRadiusMeters: number;
  explorationSpeedKmh: number;
  inferenceWindowMinutes: number;
  inferenceSpeedKmh: number;
  accuracyThresholdMeters: number;
  minimumVisibleSizePx: number;
  mergeDistancePx: number;
  knownCityDistanceMeters: number;
  knownTownDistanceMeters: number;
  knownVillageDistanceMeters: number;
  knownNeighbourhoodDistanceMeters: number;
}

export type SettingName = keyof Settings;

/** How a Setting is tuned in the Settings panel: a slider over a range that suits it, in steps. */
export interface SettingSlider {
  name: SettingName;
  min: number;
  max: number;
  step: number;
}

/** A slider per Setting, in the order the Settings panel shows them. */
export const SETTING_SLIDERS: readonly SettingSlider[] = [
  { name: "sightRadiusMeters", min: 10, max: 500, step: 10 },
  { name: "explorationSpeedKmh", min: 50, max: 1000, step: 10 },
  { name: "inferenceWindowMinutes", min: 5, max: 120, step: 5 },
  { name: "inferenceSpeedKmh", min: 5, max: 100, step: 5 },
  { name: "accuracyThresholdMeters", min: 10, max: 1000, step: 10 },
  { name: "minimumVisibleSizePx", min: 1, max: 32, step: 1 },
  { name: "mergeDistancePx", min: 1, max: 32, step: 1 },
  { name: "knownCityDistanceMeters", min: 100, max: 10_000, step: 100 },
  { name: "knownTownDistanceMeters", min: 50, max: 5_000, step: 50 },
  { name: "knownVillageDistanceMeters", min: 50, max: 3_000, step: 50 },
  { name: "knownNeighbourhoodDistanceMeters", min: 50, max: 2_000, step: 50 },
];

/**
 * The ends of a Setting's slider: its range, reaching as far as the value if the value lies outside it (as the
 * environment may set it), so that the slider never shows another value than the one in force.
 */
export function sliderBounds(slider: SettingSlider, value: number): { min: number; max: number } {
  return { min: Math.min(slider.min, value), max: Math.max(slider.max, value) };
}

/** The Settings in force. */
export async function fetchSettings(): Promise<Settings> {
  const response = await fetch("/api/settings");
  if (!response.ok) throw new SettingsFailed(response.status);
  return (await response.json()) as Settings;
}

/** Stores the Settings, and answers once what derives from them has been recomputed: the Settings now in force. */
export async function saveSettings(settings: Settings): Promise<Settings> {
  let response: Response;
  try {
    response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(settings),
    });
  } catch {
    throw new SettingsFailed(null);
  }
  if (!response.ok) throw new SettingsFailed(response.status);
  return (await response.json()) as Settings;
}

/** The Settings couldn't be read or stored: the server failed with an HTTP status, or couldn't be reached (null). */
export class SettingsFailed extends Error {
  readonly status: number | null;
  constructor(status: number | null) {
    super(status === null ? "The server can't be reached" : `The Settings request failed (${String(status)})`);
    this.status = status;
  }
}
