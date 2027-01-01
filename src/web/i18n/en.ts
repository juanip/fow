import { ANDROID_TIMELINE_SOURCE } from "../../shared/android-timeline.ts";
import type { ConnectionOutcome, LinkableConnector, SourceKind } from "../connectors.ts";
import type { Jump } from "../map-editing.ts";
import { ago, areaValue, clockOf, counter, dateOf, dayRange, importRangeText, jumpDistance, jumpTime, listed, percent, radiusValue, settingValue, someListed, sourceName, speedOf, trackMomentOf, type Catalogue } from "./messages.ts";

const nameOf = sourceName({ [ANDROID_TIMELINE_SOURCE]: "Android Timeline" });

const SOURCE_KINDS: Record<SourceKind, string> = { continuous: "Continuous", sporadic: "Sporadic" };

/** The services the user can link, by their own names. */
const CONNECTORS: Record<LinkableConnector, string> = { immich: "Immich" };

/** English. */
export const en: Catalogue = {
  name: "English",
  concepts: { journal: "Journal", settings: "Settings", import: "Import", liveExploration: "Live exploration" },
  messages: (locale, names) => {
    const count = counter(locale);
    const distance = jumpDistance(locale);
    const jumpText = ({ meters, seconds }: Jump) => `jump of ${distance(meters)} in ${jumpTime(seconds)}`;
    const rangeOf = importRangeText(locale, "complete");
    const immichOutcome = (outcome: ConnectionOutcome) => {
      switch (outcome.outcome) {
        case "authorized":
          return "Connected: the key can read the photos.";
        case "unreachable":
          return "No Immich answers at that address.";
        case "rejected":
          return "Immich rejected the key.";
        case "forbidden":
          return "The key has no permission to read photos (asset.read).";
        case "failed":
          return `Immich failed (error ${String(outcome.status)}).`;
      }
    };
    return {
      subtitle: "Chronicles of the explorer",
      compassLabel: "Centre the map on where you are, north up",
      compassTitle: "Where am I?",
      panels: "Panels",
      close: "Close",

      guideHeading: "Getting started",
      guideIntro: "These chronicles are written from the Timeline of your Android phone:",
      guideSteps: [
        "On the phone, open *Settings › Location › Location services › Timeline*.",
        "Tap *Export Timeline data* and save the `Timeline.json` file.",
        `Come back here, tap *${names.import}* and choose that file.`,
      ],

      importHint: "A Timeline.json file",
      importReading: (read) => `Reading the file… ${percent(locale, read)}`,
      importSending: (sent) => `Sending the file… ${percent(locale, sent)}`,
      importDrawing: "Drawing the map…",
      importFrom: "Import from",
      importLinkHint: "Its photos and videos with GPS",
      importComplete: "All its photos and videos",
      importRange: "Only those taken on these days",
      importFileComplete: "The whole file",
      importFileRange: "Only the points recorded on these days",
      importNothingInRange: ({ from, to }) =>
        `The file has no points from ${dayRange(locale)(from, to)}.`,
      importRangeFrom: "From",
      importRangeTo: "To",
      importReadingLibrary: (assets) =>
        `Reading the library… ${count(assets, "photo or video read", "photos and videos read")}`,
      importFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "The server doesn't answer. Try again in a while.";
          case "unrecognized":
            return "That file isn't an export of the Android Timeline.";
          case "failed":
            return `Something failed on the server (error ${String(failure.status)}).`;
          case "immich":
            return immichOutcome(failure.immich);
        }
      },
      importSummary: (imported) =>
        [
          `${count(imported.read, "point read", "points read")}: ${imported.new.toLocaleString(locale)} new and ${imported.duplicates.toLocaleString(locale)} already in the history.`,
          imported.imprecise ? `${count(imported.imprecise, "imprecise point", "imprecise points")}.` : [],
          imported.invalid ? `${count(imported.invalid, "invalid entry skipped", "invalid entries skipped")}.` : [],
        ]
          .flat()
          .join(" "),
      importDetails: (imported) =>
        [
          nameOf(imported),
          rangeOf(imported),
          count(imported.new, "new point", "new points"),
          imported.imprecise ? count(imported.imprecise, "imprecise point", "imprecise points") : [],
          imported.invalid ? count(imported.invalid, "invalid entry", "invalid entries") : [],
        ]
          .flat()
          .join(" · "),

      journalDays: dayRange(locale),
      journalPlaces: (places) =>
        listed(
          locale,
          places.map(({ name, near }) => (near ? `near ${name}` : name)),
        ),
      journalVia: (names) => `via ${listed(locale, names)}`,
      journalEmpty: "No known places yet.",
      journalShow: "Show on the map",

      rediscover: "Rediscover",
      rediscoverFrom: "From",
      rediscoverTo: "To",
      rediscoverShortcuts: "Shortcuts",
      rediscoverLastDays: "Last 7 days with points",
      rediscoverMonth: "This month",
      rediscoverYear: "This year",
      rediscoverCounting: "Counting the days with points…",
      rediscoverCountFailed: "The days with points couldn't be counted.",
      rediscoverHolds: (days, points) => `${count(days, "day", "days")} with points · ${count(points, "point", "points")}`,
      rediscoverHoldsNothing: "There are no points on those days.",
      rediscoverNearest: "Nearest days with points",
      rediscoverStartOn: (day) => `Start on ${dateOf(locale, day, { day: "numeric", month: "short", year: "numeric" })}`,
      rediscoverEndOn: (day) => `End on ${dateOf(locale, day, { day: "numeric", month: "short", year: "numeric" })}`,
      rediscoverSee: "See those days",
      rediscoverPreparing: "Preparing those days…",
      rediscoverProblem: (problem) => {
        switch (problem.reason) {
          case "incomplete":
            return "Choose the first day and the last.";
          case "backwards":
            return "The first day is after the last.";
          case "empty":
            return "There are no points on those days.";
          case "failed":
            return problem.failure.reason === "unreachable"
              ? "No connection to the server: those days couldn't be brought."
              : `Something failed on the server (error ${String(problem.failure.status)}): those days couldn't be brought.`;
        }
      },
      periodBar: "Days the map shows",
      periodDays: dayRange(locale),
      periodChange: (from, to) => `${dayRange(locale)(from, to)}: change the days`,
      periodLeave: "Leave",
      periodLeaveLabel: "Leave for the full map",
      replayPlay: "Play",
      replayPause: "Pause",
      replayClock: "Local time where you were",
      replayClockDay: clockOf(locale, "day"),
      replayClockTime: clockOf(locale, "time"),
      replayTrack: "Moment of the replay",
      replayTrackMoment: trackMomentOf(locale),
      replaySlower: "Slow down",
      replayFaster: "Speed up",
      replaySpeedName: "Replay speed",
      replaySpeed: speedOf(locale, {
        month: { one: "mo", many: "mo" },
        week: { one: "wk", many: "wk" },
        day: { one: "day", many: "days" },
        hour: { one: "h", many: "h" },
        minute: { one: "min", many: "min" },
      }),
      editMap: "Edit map",
      editSheet: "Map editing",
      editTapHint: "Tap the map where the points you want to ignore are.",
      editLeave: "Stop editing the map",
      editRadius: "Radius",
      editRadiusValue: radiusValue(locale),
      editAsking: "Looking for the days with points…",
      editNoPoints: "There are no points in the circle.",
      editOnlyLegs: (legs) =>
        `There are no points in the circle. ${legs === 1 ? "A leg passing through" : `${count(legs, "leg", "legs")} passing through`} cleared it. A leg can't be ignored: it changes when you ignore the point at one of its ends.`,
      editDaysFound: (days) => `${count(days, "day", "days")} with points in the circle`,
      editDays: "Days with points in the circle",
      editDayDate: (day) => dateOf(locale, day, { day: "numeric", month: "short" }),
      editDayPoints: (points) => count(points, "point", "points"),
      editJump: jumpText,
      editDayLabel: (day, points, jump) =>
        `${dateOf(locale, day, { dateStyle: "long" })}: ${count(points, "point", "points")}${jump ? `, ${jumpText(jump)}` : ""}`,
      editChooseAll: "All",
      editChooseAllLabel: "Choose every day",
      editChooseNone: "None",
      editChooseNoneLabel: "Choose no day",
      editChosen: (points, days) =>
        days === 0 ? "No day chosen" : `${count(days, "day chosen", "days chosen")}, with ${count(points, "point", "points")}`,
      editDaysFailure: (failure) =>
        failure.reason === "unreachable"
          ? "No connection to the server: the days couldn't be looked for."
          : `Something failed on the server (error ${String(failure.status)}): the days couldn't be looked for.`,
      editRetry: "Try again",
      editPreview: "See what changes",
      editPreviewing: "Working out what would change on the map…",
      editPreviewFailure: (failure) =>
        failure.reason === "unreachable"
          ? "No connection to the server: what would change couldn't be worked out."
          : `Something failed on the server (error ${String(failure.status)}): what would change couldn't be worked out.`,
      editFogReturns: (squareMeters) => `The fog returns over about ${areaValue(locale)(squareMeters)}`,
      editJoiningLegs: (legs, meters) =>
        legs === 1
          ? `What is left joins up by a straight leg of ${distance(meters)}, which still clears fog`
          : `What is left joins up by ${count(legs, "straight leg", "straight legs")}, which still clear fog`,
      editPlacesLost: (names) =>
        `You no longer know ${someListed(locale, names, (more) => count(more, "more place", "more places"))}`,
      editNothingChanges: "The map stays the same: other points clear that area too.",
      editMapChanges: "The map changes there, but the fog doesn't return.",
      editAsLeft: "See how it would be",
      editAsIs: "See how it is",
      editShownAsLeft: "The map shows how it would be.",
      editShownAsIs: "The map shows how it is.",
      editConfirm: (points) => `Ignore ${count(points, "point", "points")}…`,
      editCannotUndo: "This can't be undone from the app.",
      editConfirmation: (points, days) =>
        points === 1
          ? `This point stops showing and counting on the map and in *${names.journal}*, and importing it again won't bring it back.`
          : `These ${count(points, "point", "points")}, from ${days === 1 ? "one day" : count(days, "day", "days")}, stop showing and counting on the map and in *${names.journal}*, and importing them again won't bring them back.`,
      editConfirmShown: "The map already shows how it will be.",
      editBack: "Back",
      editIgnore: (points) => `Ignore ${count(points, "point", "points")}`,
      editIgnoring: (points) => `Ignoring ${count(points, "point", "points")}…`,
      editIgnored: (points) => `${count(points, "point", "points")} ignored.`,
      editIgnoreFailure: (failure) =>
        failure.reason === "unreachable"
          ? "No connection to the server: the points couldn't be ignored."
          : `Something failed on the server (error ${String(failure.status)}): the points couldn't be ignored.`,
      editChoiceChanged:
        "The points chosen changed since you saw what changes, so none was ignored. Check the days and see what changes again.",

      importsHeading: "Imports",
      importsEmpty: "Nothing has been imported yet.",
      languageHeading: "Language",
      languageNames: { es: "Spanish", en: "English" },

      screenHeading: "Screen",
      keepScreenOn: "Keep the screen on",
      keepScreenOnHint: "While the app is in view, the phone doesn't lock by itself. Remembered on this device.",
      keepScreenOnUnavailable: "This browser can't keep the screen on: it takes HTTPS and a browser that supports it.",

      gazetteerHeading: "Gazetteer",
      gazetteerLoaded: (loadedAt, places, now) =>
        `Loaded ${ago(locale, loadedAt, now)}, with ${count(places, "place", "places")}.`,
      gazetteerNeverLoaded: "Not loaded yet.",
      gazetteerRefresh: "Refresh",
      gazetteerRefreshing: "Refreshing the gazetteer from GeoNames…",
      gazetteerFailed: "The last refresh failed: the gazetteer is as it was.",
      gazetteerFailure: ({ request, failure }) => {
        if (request === "refresh" && failure.reason === "failed" && failure.status === 409) return "The app has nowhere to load the gazetteer from.";
        const outcome = request === "refresh" ? "it couldn't be refreshed" : "the gazetteer's state is unknown";
        return failure.reason === "unreachable"
          ? `The server doesn't answer: ${outcome}.`
          : `Something failed on the server (error ${String(failure.status)}): ${outcome}.`;
      },

      connectorsHeading: "Connectors",
      fileConnector: "Android Timeline file",
      fileConnectorHint: "Always available: import it from the journal.",
      liveExplorationHint: "Always available. Turning it off turns it off on all your devices.",
      liveExplorationRecorded: ({ points, lastPointAt }, now) => {
        if (lastPointAt === null) return "No points yet";
        const last = ago(locale, new Date(lastPointAt), now);
        return points === 1 ? `1 point, ${last}` : `${count(points, "point", "points")} · the last, ${last}`;
      },
      liveExplorationFailure: (failure) =>
        failure.reason === "unreachable"
          ? "The server doesn't answer: live exploration didn't change."
          : `Something failed on the server (error ${String(failure.status)}): live exploration didn't change.`,
      liveExplorationUnavailable: "This device can't record: the browser gives it no position (it takes HTTPS).",
      linkDetails: (link) => `${CONNECTORS[link.connector]} · ${SOURCE_KINDS[link.kind].toLowerCase()}`,
      linkImmich: "Link Immich",
      linkFields: { alias: "Alias", address: "Address", apiKey: "API key", kind: "Kind" },
      linkKindHint: "The points of a continuous source form legs; those of a sporadic one, like photos, clear only their sight radius. Changing it redraws the map, with nothing to import again.",
      sourceKinds: SOURCE_KINDS,
      linkKeyKept: "Unchanged",
      linkTest: "Test connection",
      linkSave: "Save",
      linkCancel: "Cancel",
      linkEdit: "Edit",
      linkUnlink: "Unlink",
      linkEditLabel: (alias) => `Edit ${alias}`,
      linkUnlinkLabel: (alias) => `Unlink ${alias}`,
      linkUnlinkConfirm: (alias) => `Unlink ${alias}? Its points and imports stay in the history.`,
      linkLinked: (alias) => `${alias} is linked.`,
      linkEdited: (alias) => `${alias} is saved.`,
      linkUnlinked: (alias) => `${alias} is unlinked; its points stay in the history.`,
      linkTesting: "Testing the connection…",
      connectionOutcome: immichOutcome,
      linkFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "The server isn't answering. Try again in a while.";
          case "aliasTaken":
            return "Another link already has that alias, perhaps an unlinked one.";
          case "invalid":
            return "Check the values: the alias can't be empty, and the address must start with http:// or https://.";
          case "failed":
            return `Something failed on the server (error ${String(failure.status)}).`;
        }
      },

      explorerHeading: "Explorer",
      explorerName: "Explorer's name",
      explorerNameHint: "Shown beside your position on the map, on all your devices. Left empty, none is shown.",
      explorerNameValue: (name) => name.trim() || "no name",
      explorerNameFailure: (failure) =>
        failure.reason === "unreachable"
          ? "The server doesn't answer: the name wasn't saved."
          : `Something failed on the server (error ${String(failure.status)}): the name wasn't saved.`,

      explorationHeading: "Exploration",
      settingNames: {
        sightRadiusMeters: "Sight radius",
        explorationSpeedKmh: "Exploration speed",
        inferenceWindowMinutes: "Inference window",
        inferenceSpeedKmh: "Inference speed",
        accuracyThresholdMeters: "Accuracy threshold",
        minimumVisibleSizePx: "Minimum visible size",
        mergeDistancePx: "Merge distance",
        knownCityDistanceMeters: "Known city",
        knownTownDistanceMeters: "Known town",
        knownVillageDistanceMeters: "Known village",
        knownNeighbourhoodDistanceMeters: "Known neighbourhood",
      },
      settingHints: {
        sightRadiusMeters: "How much clears around each point and along each leg.",
        explorationSpeedKmh: "A faster leg, like a flight, shows faintly cleared.",
        inferenceWindowMinutes: "Photos taken at most this far apart in time are joined by the likely path between them.",
        inferenceSpeedKmh: "Photos that would need a faster trip than this, like a taxi ride, stay unjoined.",
        accuracyThresholdMeters: "A point with worse accuracy clears no fog.",
        minimumVisibleSizePx: "The smallest a cleared zone shows as the map zooms out.",
        mergeDistancePx: "Cleared zones closer than this on screen show as one.",
        knownCityDistanceMeters: "A city shows its name once explored within this distance of its centre.",
        knownTownDistanceMeters: "A town shows its name once explored within this distance of its centre.",
        knownVillageDistanceMeters: "A village shows its name once explored within this distance of its centre.",
        knownNeighbourhoodDistanceMeters: "A neighbourhood shows its name once explored within this distance of its centre.",
      },
      settingValue: settingValue(locale),
      redrawing: "Redrawing the map…",
      settingsFailure: (failure) =>
        failure.reason === "unreachable"
          ? "The server doesn't answer: the settings weren't saved."
          : `Something failed on the server (error ${String(failure.status)}): the settings weren't saved.`,
      pendingChanges: "Pending changes",
      applyChanges: (n) => `Apply ${count(n, "change", "changes")}`,
      discardChanges: "Discard",
      pendingChange: (from, to) => `${from} → ${to}`,
      switchValue: (on) => (on ? "on" : "off"),
      applyingChanges: "Applying the changes…",
      undoChange: "Undo",
      undoChangeLabel: (name, back) => `Undo the change of ${name}: back to ${back}`,
      changesPending: (n) => (n === 0 ? "No changes pending" : count(n, "change pending", "changes pending")),
      changesApplied: "Changes applied.",

      mapControls: {
        "Map.Title": "Map",
        "NavigationControl.ZoomIn": "Zoom in",
        "NavigationControl.ZoomOut": "Zoom out",
        "AttributionControl.ToggleAttribution": "Show or hide the credits",
        "AttributionControl.MapFeedback": "Improve this map",
      },
    };
  },
};
