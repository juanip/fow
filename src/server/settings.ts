/**
 * What the user can tune about how the History turns into the map. Changing them needs no new Import: the zones are
 * recomputed from the History when the app starts with other values.
 */
export interface Settings {
  /** The Sight Radius, in meters. */
  sightRadiusMeters: number;
  /** The Exploration Speed, in km/h. */
  explorationSpeedKmh: number;
  /** A Point whose accuracy is worse than this many meters is an Imprecise Point. */
  accuracyThresholdMeters: number;
  /** The Minimum Visible Size, in pixels. Only the Fog Query uses it: changing it recomputes nothing. */
  minimumVisibleSizePx: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sightRadiusMeters: 100,
  explorationSpeedKmh: 300,
  accuracyThresholdMeters: 200,
  minimumVisibleSizePx: 8,
};

/** The environment variable each Setting is read from. */
const ENV_VARIABLES: Record<keyof Settings, string> = {
  sightRadiusMeters: "FOW_SIGHT_RADIUS_METERS",
  explorationSpeedKmh: "FOW_EXPLORATION_SPEED_KMH",
  accuracyThresholdMeters: "FOW_ACCURACY_THRESHOLD_METERS",
  minimumVisibleSizePx: "FOW_MINIMUM_VISIBLE_SIZE_PX",
};

/**
 * The Settings as the environment gives them, with the initial value for each variable that is unset or empty. Throws
 * on a value that is not a positive number, so that a typo doesn't recompute the zones into something else.
 */
export function settingsFromEnv(env: Record<string, string | undefined>): Settings {
  const settings = { ...DEFAULT_SETTINGS };
  for (const setting of Object.keys(ENV_VARIABLES) as (keyof Settings)[]) {
    const variable = ENV_VARIABLES[setting];
    const text = env[variable]?.trim();
    if (!text) continue;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${variable} must be a positive number, but is ${JSON.stringify(text)}`);
    }
    settings[setting] = value;
  }
  return settings;
}
