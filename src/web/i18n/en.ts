import { counter, percent, type Catalogue } from "./messages.ts";

const SOURCES: Record<string, string> = { "android-timeline": "Android Timeline" };

/** English. */
export const en: Catalogue = {
  name: "English",
  concepts: { journal: "Journal", settings: "Settings", import: "Import" },
  messages: (locale, names) => {
    const count = counter(locale);
    return {
      subtitle: "Chronicles of the explorer",
      compassLabel: "Turn the map to north",
      compassTitle: "North",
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
      importReading: (sent) => `Reading the file… ${percent(locale, sent)}`,
      importDrawing: "Drawing the map…",
      importFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "The server doesn't answer. Try again in a while.";
          case "unrecognized":
            return "That file isn't an export of the Android Timeline.";
          case "failed":
            return `Something failed on the server (error ${String(failure.status)}).`;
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
          SOURCES[imported.source] ?? imported.source,
          count(imported.new, "new point", "new points"),
          imported.imprecise ? count(imported.imprecise, "imprecise point", "imprecise points") : [],
          imported.invalid ? count(imported.invalid, "invalid entry", "invalid entries") : [],
        ]
          .flat()
          .join(" · "),

      importsHeading: "Imports",
      importsEmpty: "Nothing has been imported yet.",
      languageHeading: "Language",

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
