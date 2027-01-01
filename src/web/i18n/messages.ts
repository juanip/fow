import type { RequestFailure } from "../api-request.ts";
import type { ConnectionOutcome, Link, LinkFailure, LiveExploration, SourceKind } from "../connectors.ts";
import type { GazetteerFailure } from "../gazetteer.ts";
import type { Import, ImportFailure, ImportRange } from "../imports.ts";
import type { Jump } from "../map-editing.ts";
import type { PeriodProblem } from "../rediscovering.ts";
import type { SettingName } from "../settings.ts";
import type { Language, Locale } from "./locale.ts";
import type { ConceptNames } from "./thematic-names.ts";

/**
 * Every text of the interface in one language, other than the names of domain concepts (see `ConceptNames`).
 *
 * The page binds its elements to these texts by key (see `page-texts.ts`). Texts marked rich may set words in
 * `*emphasis*` and `` `code` ``.
 */
export interface Messages {
  /** The cartouche's subtitle, under the app's name. */
  subtitle: string;
  compassLabel: string;
  compassTitle: string;
  /** The flaps that open the panels, as a whole. */
  panels: string;
  close: string;

  guideHeading: string;
  guideIntro: string;
  /** Rich. */
  guideSteps: string[];

  importHint: string;
  /** `read` is the part of the file read so far on the device, to send only the days chosen, from 0 to 1. */
  importReading: (read: number) => string;
  /** `sent` is the part sent so far of what is sent of the file, from 0 to 1. */
  importSending: (sent: number) => string;
  /** While the server works the Points into the History. */
  importDrawing: string;
  /** Over the choice of Connector to import from. */
  importFrom: string;
  /** Under the Import action, when it imports from a link. */
  importLinkHint: string;
  /** The choice of importing everything a link holds. */
  importComplete: string;
  /** The choice of importing only what was recorded on an Import Range's days, over its two dates. */
  importRange: string;
  /** The choice of importing the whole file. */
  importFileComplete: string;
  /** The choice of importing only the file's Points recorded on an Import Range's days, over its two dates. */
  importFileRange: string;
  /** An Import of the file limited to an Import Range found no Points on its days. */
  importNothingInRange: (range: ImportRange) => string;
  /** Over an Import Range's first day. */
  importRangeFrom: string;
  /** Over an Import Range's last day. */
  importRangeTo: string;
  /** How many assets of a linked library have been read so far. */
  importReadingLibrary: (assets: number) => string;
  importFailure: (failure: ImportFailure) => string;
  /** The summary of an Import just done. */
  importSummary: (imported: Import) => string;
  /** How the list of Imports describes one, with its Import Range or as complete. */
  importDetails: (imported: Import) => string;

  /** A Journal Entry's days, from the first to the last: local dates, as `YYYY-MM-DD`. */
  journalDays: (firstDay: string, lastDay: string) => string;
  /** A Journal Entry's places, each by its name, or near it when the user was only near it. */
  journalPlaces: (places: readonly { name: string; near: boolean }[]) => string;
  /** The places a Journal Entry only went via. */
  journalVia: (names: readonly string[]) => string;
  /** While the History has Points, but the Journal tells no place yet. */
  journalEmpty: string;
  /** What tapping a Journal Entry does. */
  journalShow: string;

  /** The Journal's button that opens the dialog choosing a Period, and that dialog's heading. */
  rediscover: string;
  /** Over a Period's first day, in the dialog. */
  rediscoverFrom: string;
  /** Over a Period's last day, in the dialog. */
  rediscoverTo: string;
  /** The dialog's shortcuts to some days, as a group, and each one. */
  rediscoverShortcuts: string;
  rediscoverLastDays: string;
  rediscoverMonth: string;
  rediscoverYear: string;
  /** While the days that have Points are counted, and when they couldn't be. */
  rediscoverCounting: string;
  rediscoverCountFailed: string;
  /** What the days chosen hold: how many days with Points, and how many Points. */
  rediscoverHolds: (days: number, points: number) => string;
  /** When the days chosen hold no Points. */
  rediscoverHoldsNothing: string;
  /** The days with Points nearest to days without any, as a group, and the buttons widening them to one, by its date. */
  rediscoverNearest: string;
  rediscoverStartOn: (day: string) => string;
  rediscoverEndOn: (day: string) => string;
  /** The dialog's button that shows the Period of the days chosen. */
  rediscoverSee: string;
  /** While the Period of the days chosen is prepared. */
  rediscoverPreparing: string;
  /** Why the days chosen can't be shown. */
  rediscoverProblem: (problem: PeriodProblem) => string;
  /** The bar at the map's foot while a Period is shown, as a whole. */
  periodBar: string;
  /** A Period's days, from the first to the last, in the bar. */
  periodDays: (from: string, to: string) => string;
  /** What the button of a Period's days in the bar does, told with the days: it opens the dialog to change them. */
  periodChange: (from: string, to: string) => string;
  /** The bar's button back to the full map. */
  periodLeave: string;
  /** Its accessible name. */
  periodLeaveLabel: string;
  /** The Replay's button, as it plays it or pauses it. */
  replayPlay: string;
  replayPause: string;
  /** What the Replay's clock tells: the local time of where the marker was. */
  replayClock: string;
  /** The day and date, and the time, the Replay's clock tells, of a moment in a time zone. */
  replayClockDay: (time: number, timeZone: string) => string;
  replayClockTime: (time: number, timeZone: string) => string;
  /** The Replay's track, as a screen reader names it, and the moment it is at, as a date and time, in a time zone. */
  replayTrack: string;
  replayTrackMoment: (time: number, timeZone: string) => string;
  /** The buttons for the next slower and faster speed, by their accessible names. */
  replaySlower: string;
  replayFaster: string;
  /** What tells the speed: its accessible name, and how much recorded time goes by per second at one (milliseconds). */
  replaySpeedName: string;
  replaySpeed: (speed: number) => string;
  /** The Journal's button that starts editing the map. */
  editMap: string;
  /** The sheet at the map's foot while editing it, as a whole. */
  editSheet: string;
  /** Once editing starts: to tap the map where the Points to ignore are. */
  editTapHint: string;
  /** The accessible name of the button that leaves editing, dropping everything. */
  editLeave: string;
  /** Over the slider of the circle's radius. */
  editRadius: string;
  /** The circle's radius, with its unit. */
  editRadiusValue: (meters: number) => string;
  /** While the days with Points in the circle are looked for. */
  editAsking: string;
  /** The circle has no Points, and no Leg passes through it. */
  editNoPoints: string;
  /**
   * The circle has no Points, but Legs or Inferred Legs pass through it: they cleared it, and change only as an end of
   * theirs does.
   */
  editOnlyLegs: (legs: number) => string;
  /** How many days have Points in the circle, as a screen reader is told once they are known. */
  editDaysFound: (days: number) => string;
  /** The list of the days with Points in the circle, as a whole. */
  editDays: string;
  /** A day's date without its year, which heads its group: a local date, as `YYYY-MM-DD`. */
  editDayDate: (day: string) => string;
  /** How many Points a day has in the circle. */
  editDayPoints: (points: number) => string;
  /** A day's implausibly fast jump, by its distance and time. */
  editJump: (jump: Jump) => string;
  /** A day's accessible name: its whole date, how many Points it has in the circle, and its jump, if any. */
  editDayLabel: (day: string, points: number, jump?: Jump) => string;
  /** The buttons that choose every day in the circle, and none, and their accessible names. */
  editChooseAll: string;
  editChooseAllLabel: string;
  editChooseNone: string;
  editChooseNoneLabel: string;
  /** How many days are chosen, and how many Points they have in the circle. */
  editChosen: (points: number, days: number) => string;
  /** Looking for the days failed. */
  editDaysFailure: (failure: RequestFailure) => string;
  /** The button that looks for the days again, or asks again for what ignoring the days chosen would do. */
  editRetry: string;
  /** The button asking what ignoring the days chosen would do to the map. */
  editPreview: string;
  /** While what ignoring them would do is worked out. */
  editPreviewing: string;
  /** Working out what ignoring them would do failed. */
  editPreviewFailure: (failure: RequestFailure) => string;
  /** Roughly over how many square meters the Fog would return. */
  editFogReturns: (squareMeters: number) => string;
  /** How the Points left would be joined, by how many Legs that still clear Fog, and how long the one is. */
  editJoiningLegs: (legs: number, meters: number) => string;
  /** The Known Places that would be lost, by their names. */
  editPlacesLost: (names: readonly string[]) => string;
  /** Ignoring the days chosen would change nothing on the map. */
  editNothingChanges: string;
  /** Ignoring them would change the map, but neither bring the Fog back, nor join Legs, nor lose a place. */
  editMapChanges: string;
  /** The toggle showing the map as ignoring would leave it, and back as it is. */
  editAsLeft: string;
  editAsIs: string;
  /** As a screen reader is told once the toggle is used. */
  editShownAsLeft: string;
  editShownAsIs: string;
  /** The button opening the confirmation of ignoring the Points previewed, as many as `points`. */
  editConfirm: (points: number) => string;
  /** The confirmation's warning. */
  editCannotUndo: string;
  /**
   * Rich. What ignoring `points` Points of `days` days does: they stop counting on the map and in the Journal, and
   * importing them again won't bring them back.
   */
  editConfirmation: (points: number, days: number) => string;
  /** While confirming, as the map shows how ignoring would leave it. */
  editConfirmShown: string;
  /** The confirmation's button going back to choosing. */
  editBack: string;
  /** The confirmation's button ignoring the Points, as many as `points`. */
  editIgnore: (points: number) => string;
  /** While ignoring `points` Points. */
  editIgnoring: (points: number) => string;
  /** The brief message once `points` Points were ignored. */
  editIgnored: (points: number) => string;
  /** Why ignoring the Points failed, the choice kept. */
  editIgnoreFailure: (failure: RequestFailure) => string;
  /** Nothing was ignored: the choice no longer held the Points previewed. */
  editChoiceChanged: string;

  importsHeading: string;
  importsEmpty: string;
  languageHeading: string;
  /** Each language the interface speaks, by its name in this language, as a Pending Change's mark tells it. */
  languageNames: Record<Language, string>;

  screenHeading: string;
  /** Beside the switch that keeps the screen on. */
  keepScreenOn: string;
  /** What the switch does, in a line under it. */
  keepScreenOnHint: string;
  /** Why the switch can't be used: the browser can't keep the screen on. */
  keepScreenOnUnavailable: string;

  gazetteerHeading: string;
  /** How long ago the Gazetteer was loaded, as of `now`, and how many places it holds. */
  gazetteerLoaded: (loadedAt: Date, places: number, now: Date) => string;
  gazetteerNeverLoaded: string;
  gazetteerRefresh: string;
  /** While the Gazetteer is loaded again from GeoNames. */
  gazetteerRefreshing: string;
  /** The last refresh failed, and the Gazetteer is as it was. */
  gazetteerFailed: string;
  /** Asking how the Gazetteer stands, or for a refresh, failed. */
  gazetteerFailure: (failure: GazetteerFailure) => string;

  connectorsHeading: string;
  /** The file Connector, by the Sources it reads. */
  fileConnector: string;
  /** That the file Connector is always there. */
  fileConnectorHint: string;
  /** That Live Exploration is always there, and that turning it off does so on every device. */
  liveExplorationHint: string;
  /** How many Points Live Exploration recorded, and how long before `now` the last of them was. */
  liveExplorationRecorded: (recorded: Pick<LiveExploration, "points" | "lastPointAt">, now: Date) => string;
  /** Turning Live Exploration failed: the server failed with an HTTP status, or couldn't be reached (null). */
  liveExplorationFailure: (status: number | null) => string;
  /** Why this device can't record: the browser gives it no position. */
  liveExplorationUnavailable: string;
  /** How the list of Connectors describes a link, under its alias: its service and kind. */
  linkDetails: (link: Link) => string;
  linkImmich: string;
  /** The link form's fields. */
  linkFields: Record<"alias" | "address" | "apiKey" | "kind", string>;
  /** What each kind of Source does, in a line under the kind's field. */
  linkKindHint: string;
  sourceKinds: Record<SourceKind, string>;
  /** In the key's field when editing: leaving it empty keeps the saved key. */
  linkKeyKept: string;
  linkTest: string;
  linkSave: string;
  linkCancel: string;
  linkEdit: string;
  linkUnlink: string;
  /** The accessible names of the buttons that edit and unlink a link. */
  linkEditLabel: (alias: string) => string;
  linkUnlinkLabel: (alias: string) => string;
  /** Asked before unlinking. */
  linkUnlinkConfirm: (alias: string) => string;
  linkLinked: (alias: string) => string;
  linkEdited: (alias: string) => string;
  linkUnlinked: (alias: string) => string;
  /** While a connection is tested. */
  linkTesting: string;
  connectionOutcome: (outcome: ConnectionOutcome) => string;
  linkFailure: (failure: LinkFailure) => string;

  /** The heading of what the panel tells about the explorer, apart from the Settings. */
  explorerHeading: string;
  /** Over the Explorer's Name's field. */
  explorerName: string;
  /** What the Explorer's Name does, in a line under its field. */
  explorerNameHint: string;
  /** An Explorer's Name as a Pending Change's mark tells it, maybe none. */
  explorerNameValue: (name: string) => string;
  /** Storing the name failed: the server failed with an HTTP status, or couldn't be reached (null). */
  explorerNameFailure: (status: number | null) => string;

  /** The heading of the Settings that shape the map. */
  explorationHeading: string;
  settingNames: Record<SettingName, string>;
  /** What each Setting does, in a line under its slider. */
  settingHints: Record<SettingName, string>;
  /** A Setting's value, with its unit. */
  settingValue: (name: SettingName, value: number) => string;
  /** While a change of Settings, or of a link's kind, is stored and the map recomputed. */
  redrawing: string;
  /** The server failed with an HTTP status, or couldn't be reached (null). */
  settingsFailure: (status: number | null) => string;

  /** The bar that applies or discards the Pending Changes, as a whole. */
  pendingChanges: string;
  /** The button that applies every Pending Change, telling how many there are. */
  applyChanges: (count: number) => string;
  /** The button that drops every Pending Change. */
  discardChanges: string;
  /** A Pending Change's mark: the value in force and the value changed to, each told as the value's kind tells it. */
  pendingChange: (from: string, to: string) => string;
  /** A switch's value, off or on, as a Pending Change's mark tells it. */
  switchValue: (on: boolean) => string;
  /** While Pending Changes are applied, when none of them redraws the map. */
  applyingChanges: string;
  /** The button that undoes a Pending Change. */
  undoChange: string;
  /** Its accessible name: the value it undoes, by its name, and the value it puts back, told as its kind tells it. */
  undoChangeLabel: (name: string, back: string) => string;
  /** How many Pending Changes there are now, as a screen reader is told. */
  changesPending: (count: number) => string;
  /** Every Pending Change was applied. */
  changesApplied: string;

  /** MapLibre's own texts, by its keys. */
  mapControls: Record<
    | "Map.Title"
    | "NavigationControl.ZoomIn"
    | "NavigationControl.ZoomOut"
    | "AttributionControl.ToggleAttribution"
    | "AttributionControl.MapFeedback",
    string
  >;
}

/** One language's catalogue: its terms for the domain concepts, and its messages in a locale under some names. */
export interface Catalogue {
  /** The language's own name, as the language selector offers it. */
  name: string;
  concepts: ConceptNames;
  /** The messages for `locale`, calling the concepts by `names` (their Thematic Names). */
  messages(locale: Locale, names: ConceptNames): Messages;
}

/** Counts in `locale`'s numerals, with the singular for exactly one. */
export const counter =
  (locale: Locale) =>
  (value: number, one: string, many: string): string =>
    `${value.toLocaleString(locale)} ${value === 1 ? one : many}`;

/** A part from 0 to 1 as a percentage in whole percents, rounded down, in `locale`'s way. */
export const percent = (locale: Locale, part: number): string =>
  // Nudged, so that a part such as 0.29, a hair under it in binary, isn't rounded down a whole percent.
  new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(Math.floor(part * 100 + 1e-9) / 100);

/**
 * A moment as the Replay's clock tells it, in `locale`'s way, in the time zone given: its day and date, or its time,
 * always on 24 hours ("15:04", "00:04"), whatever the region's custom. The formats are kept, one per time zone, since
 * the clock is told again at every frame.
 */
export const clockOf = (locale: Locale, part: "day" | "time") => {
  const formats = new Map<string, Intl.DateTimeFormat>();
  const options: Intl.DateTimeFormatOptions =
    part === "day"
      ? { weekday: "short", day: "numeric", month: "short", year: "numeric" }
      : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  return (time: number, timeZone: string): string => {
    let format = formats.get(timeZone);
    if (!format) {
      format = new Intl.DateTimeFormat(locale, { ...options, timeZone });
      formats.set(timeZone, format);
    }
    return format.format(time);
  };
};

/** A moment as a screen reader is told the Replay's track is at: its day and date, and its time, in a time zone. */
export const trackMomentOf = (locale: Locale) => {
  const day = clockOf(locale, "day");
  const time = clockOf(locale, "time");
  return (moment: number, timeZone: string): string => `${day(moment, timeZone)}, ${time(moment, timeZone)}`;
};

/** The units of how much recorded time goes by per second, largest first: their length in milliseconds. */
const SPEED_UNITS = [
  { key: "month", milliseconds: 30 * 86_400_000 },
  { key: "week", milliseconds: 7 * 86_400_000 },
  { key: "day", milliseconds: 86_400_000 },
  { key: "hour", milliseconds: 3_600_000 },
  { key: "minute", milliseconds: 60_000 },
] as const;

/**
 * How much recorded time goes by per second at a speed (milliseconds): "30 min/s", "3 days/s". A speed is told in the
 * largest unit that holds it whole.
 */
export const speedOf =
  (locale: Locale, units: Record<(typeof SPEED_UNITS)[number]["key"], { one: string; many: string }>) =>
  (speed: number): string => {
    const unit = SPEED_UNITS.find((candidate) => speed >= candidate.milliseconds && speed % candidate.milliseconds === 0) ?? SPEED_UNITS[4];
    const value = Math.round(speed / unit.milliseconds);
    const words = units[unit.key];
    return `${value.toLocaleString(locale)} ${value === 1 ? words.one : words.many}/s`;
  };

/**
 * A range of local dates (`YYYY-MM-DD`) in `locale`'s words, sharing what both ends share ("3–10 may 2024"); a single
 * date when they are the same. Dates are read and told in UTC, so that the device's time zone never moves them.
 */
export const dayRange =
  (locale: Locale) =>
  (firstDay: string, lastDay: string): string => {
    const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    const date = (day: string) => new Date(`${day}T00:00:00Z`);
    return firstDay === lastDay ? format.format(date(firstDay)) : format.formatRange(date(firstDay), date(lastDay));
  };

/**
 * How an Import names its Source: a link by its alias, as the user gave it; a Source of the file Connector by the name
 * `sources` gives its kind of file, or by its identifier when it gives none.
 */
export const sourceName =
  (sources: Readonly<Record<string, string>>) =>
  (imported: Import): string =>
    imported.connector === "file" ? (sources[imported.source] ?? imported.source) : imported.source;

/**
 * What an Import covered, as the list of Imports tells it: its Import Range's days, or `complete` when it had none.
 */
export const importRangeText =
  (locale: Locale, complete: string) =>
  (imported: Import): string[] => [imported.range ? dayRange(locale)(imported.range.from, imported.range.to) : complete];

/** Items listed in `locale`'s way: "A, B y C". */
export const listed = (locale: Locale, items: readonly string[]): string =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(items);

/** Each Setting's unit, the same in every language. */
const SETTING_UNITS: Record<SettingName, string> = {
  sightRadiusMeters: "m",
  explorationSpeedKmh: "km/h",
  inferenceWindowMinutes: "min",
  inferenceSpeedKmh: "km/h",
  accuracyThresholdMeters: "m",
  minimumVisibleSizePx: "px",
  mergeDistancePx: "px",
  knownCityDistanceMeters: "m",
  knownTownDistanceMeters: "m",
  knownVillageDistanceMeters: "m",
  knownNeighbourhoodDistanceMeters: "m",
};

/** A Setting's value in `locale`'s numerals, and its unit, kept on the same line. */
export const settingValue =
  (locale: Locale) =>
  (name: SettingName, value: number): string =>
    `${value.toLocaleString(locale)}\u00a0${SETTING_UNITS[name]}`;

/** A circle's radius in `locale`'s numerals: in meters below a kilometer, else in kilometers, on the same line. */
export const radiusValue =
  (locale: Locale) =>
  (meters: number): string =>
    meters < 1000
      ? `${Math.round(meters).toLocaleString(locale)}\u00a0m`
      : `${(meters / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })}\u00a0km`;

/**
 * A jump's distance in `locale`'s numerals, on the same line as its unit: in meters under a kilometer, else in
 * kilometers, with a decimal only under 10 km.
 */
export const jumpDistance =
  (locale: Locale) =>
  (meters: number): string =>
    meters < 1000
      ? `${Math.round(meters).toLocaleString(locale)}\u00a0m`
      : `${(meters / 1000).toLocaleString(locale, { maximumFractionDigits: meters < 10_000 ? 1 : 0 })}\u00a0km`;

/**
 * A jump's time, in the units every language shares: in whole minutes, at least one unless it took none (between Points
 * recorded at the same moment), and in hours past an hour.
 */
export const jumpTime = (seconds: number): string => {
  const minutes = seconds === 0 ? 0 : Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const left = minutes % 60;
  if (hours === 0) return `${String(minutes)}\u00a0min`;
  return left === 0 ? `${String(hours)}\u00a0h` : `${String(hours)}\u00a0h ${String(left)}\u00a0min`;
};

/**
 * Roughly how wide an area is, in `locale`'s numerals, on the same line as its unit: in whole km² from 10, with up to
 * two decimals under, and in m² to two significant figures under a hundredth of a km².
 */
export const areaValue =
  (locale: Locale) =>
  (squareMeters: number): string => {
    const squareKilometers = squareMeters / 1_000_000;
    if (squareKilometers >= 0.01) {
      const digits = squareKilometers < 10 ? 2 : 0;
      return `${squareKilometers.toLocaleString(locale, { maximumFractionDigits: digits })}\u00a0km²`;
    }
    return `${squareMeters.toLocaleString(locale, { maximumSignificantDigits: 2 })}\u00a0m²`;
  };

/** Names listed in `locale`'s way, the first three, and the rest told by how many as `more` says. */
export const someListed = (locale: Locale, names: readonly string[], more: (count: number) => string): string =>
  listed(locale, names.length > 3 ? [...names.slice(0, 3), more(names.length - 3)] : names);

/** A local date (`YYYY-MM-DD`) in `locale`'s words, as `options` tell it, read and told in UTC. */
export const dateOf = (locale: Locale, day: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** How long ago `then` was, as of `now`, in the largest unit that fits, rounded down: at least this minute. */
function elapsed(then: Date, now: Date): { value: number; unit: Intl.RelativeTimeFormatUnit } {
  const minutes = Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (hours < 1) return { value: -minutes, unit: "minute" };
  if (days < 1) return { value: -hours, unit: "hour" };
  if (days < 30) return { value: -days, unit: "day" };
  if (days < 365) return { value: -Math.floor(days / 30), unit: "month" };
  return { value: -Math.floor(days / 365), unit: "year" };
}

/** How long ago `then` was, as of `now`, in `locale`'s words ("hace 3 días", "yesterday"). */
export const ago = (locale: Locale, then: Date, now: Date): string => {
  const { value, unit } = elapsed(then, now);
  // Minus zero minutes is this minute too.
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(value || 0, unit);
};
