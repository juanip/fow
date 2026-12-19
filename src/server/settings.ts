import type pg from "pg";

/**
 * What the user can tune about how the History turns into the map, from the Settings panel. Changing them needs no new Import:
 * what derives from them is recomputed from the History.
 */
export interface Settings {
  /** The Sight Radius, in meters. */
  sightRadiusMeters: number;
  /** The Exploration Speed, in km/h. */
  explorationSpeedKmh: number;
  /** The Inference Window, in minutes. */
  inferenceWindowMinutes: number;
  /** The Inference Speed, in km/h. */
  inferenceSpeedKmh: number;
  /** A Point whose accuracy is worse than this many meters is an Imprecise Point. */
  accuracyThresholdMeters: number;
  /** The Minimum Visible Size, in pixels. Only the Fog Query uses it: changing it recomputes nothing. */
  minimumVisibleSizePx: number;
  /** The Merge Distance, in pixels. Only the Fog Query uses it: changing it recomputes nothing. */
  mergeDistancePx: number;
  /**
   * Within how many meters of a city's position some Explored Zone makes it a Known Place; and likewise for the other
   * kinds of place. Only the Known Places and the Journal use them: changing them recomputes the Journal, not the zones.
   */
  knownCityDistanceMeters: number;
  knownTownDistanceMeters: number;
  knownVillageDistanceMeters: number;
  knownNeighbourhoodDistanceMeters: number;
}

export const DEFAULT_SETTINGS: Settings = {
  sightRadiusMeters: 100,
  explorationSpeedKmh: 300,
  inferenceWindowMinutes: 30,
  inferenceSpeedKmh: 30,
  accuracyThresholdMeters: 200,
  minimumVisibleSizePx: 12,
  mergeDistancePx: 12,
  knownCityDistanceMeters: 2_000,
  knownTownDistanceMeters: 1_000,
  knownVillageDistanceMeters: 500,
  knownNeighbourhoodDistanceMeters: 300,
};

/** The Settings' names, in the order the API and the Settings panel list them. */
export const SETTING_NAMES = [
  "sightRadiusMeters",
  "explorationSpeedKmh",
  "inferenceWindowMinutes",
  "inferenceSpeedKmh",
  "accuracyThresholdMeters",
  "minimumVisibleSizePx",
  "mergeDistancePx",
  "knownCityDistanceMeters",
  "knownTownDistanceMeters",
  "knownVillageDistanceMeters",
  "knownNeighbourhoodDistanceMeters",
] as const satisfies readonly (keyof Settings)[];

/** The environment variable each Setting's initial value is read from. */
const ENV_VARIABLES: Record<keyof Settings, string> = {
  sightRadiusMeters: "FOW_SIGHT_RADIUS_METERS",
  explorationSpeedKmh: "FOW_EXPLORATION_SPEED_KMH",
  inferenceWindowMinutes: "FOW_INFERENCE_WINDOW_MINUTES",
  inferenceSpeedKmh: "FOW_INFERENCE_SPEED_KMH",
  accuracyThresholdMeters: "FOW_ACCURACY_THRESHOLD_METERS",
  minimumVisibleSizePx: "FOW_MINIMUM_VISIBLE_SIZE_PX",
  mergeDistancePx: "FOW_MERGE_DISTANCE_PX",
  knownCityDistanceMeters: "FOW_KNOWN_CITY_DISTANCE_METERS",
  knownTownDistanceMeters: "FOW_KNOWN_TOWN_DISTANCE_METERS",
  knownVillageDistanceMeters: "FOW_KNOWN_VILLAGE_DISTANCE_METERS",
  knownNeighbourhoodDistanceMeters: "FOW_KNOWN_NEIGHBOURHOOD_DISTANCE_METERS",
};

/**
 * The initial Settings as the environment gives them, with the initial value for each variable that is unset or empty. Throws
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

/** The Settings as JSON Schema: each a positive number, all of them required. */
export const settingsSchema = {
  type: "object",
  required: [...SETTING_NAMES],
  properties: Object.fromEntries(SETTING_NAMES.map((name) => [name, { type: "number", exclusiveMinimum: 0 }])),
} as const;

/** Only the Settings, of an object that has them and maybe more. */
export function pickSettings(source: Settings): Settings {
  return Object.fromEntries(SETTING_NAMES.map((name) => [name, source[name]])) as unknown as Settings;
}

/** The column each Setting is stored in. */
const COLUMNS: Record<keyof Settings, string> = {
  sightRadiusMeters: "sight_radius_m",
  explorationSpeedKmh: "exploration_speed_kmh",
  inferenceWindowMinutes: "inference_window_min",
  inferenceSpeedKmh: "inference_speed_kmh",
  accuracyThresholdMeters: "accuracy_threshold_m",
  minimumVisibleSizePx: "minimum_visible_size_px",
  mergeDistancePx: "merge_distance_px",
  knownCityDistanceMeters: "known_city_distance_m",
  knownTownDistanceMeters: "known_town_distance_m",
  knownVillageDistanceMeters: "known_village_distance_m",
  knownNeighbourhoodDistanceMeters: "known_neighbourhood_distance_m",
};

/** The Settings the user chose, or null while they have chosen none. */
export async function storedSettings(client: pg.ClientBase): Promise<Settings | null> {
  const { rows } = await client.query<Settings>(
    `SELECT ${SETTING_NAMES.map((name) => `${COLUMNS[name]} AS "${name}"`).join(", ")} FROM settings`,
  );
  return rows[0] ?? null;
}

/** Keeps the Settings the user chose, in place of any chosen before. */
export async function storeSettings(client: pg.ClientBase, settings: Settings): Promise<void> {
  const columns = SETTING_NAMES.map((name) => COLUMNS[name]);
  await client.query(
    `INSERT INTO settings (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(", ")})
     ON CONFLICT (only_row) DO UPDATE SET ${columns.map((column) => `${column} = EXCLUDED.${column}`).join(", ")}`,
    SETTING_NAMES.map((name) => settings[name]),
  );
}
