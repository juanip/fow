import { describe, expect, test } from "vitest";
import type { RequestFailure } from "../src/web/api-request.ts";
import { textsFor } from "../src/web/i18n/texts.ts";
import type { Import } from "../src/web/imports.ts";
import { cartographer } from "../src/web/skins/cartographer.ts";

const anImport = (overrides: Partial<Import> = {}): Import => ({
  id: 1,
  source: "android-timeline",
  connector: "file",
  importedAt: "2026-03-05T14:30:00Z",
  read: 0,
  new: 0,
  duplicates: 0,
  imprecise: 0,
  invalid: 0,
  range: null,
  ...overrides,
});

const spanish = textsFor("es", {});
const english = textsFor("en", {});

const unreachable: RequestFailure = { reason: "unreachable" };
const failedWith = (status: number): RequestFailure => ({ reason: "failed", status });

describe("an Import in the list of Imports", () => {
  const imported = anImport({ read: 60_000, new: 48_020, duplicates: 11_980, imprecise: 12_345, invalid: 10_001 });

  test("tells its Source, new Points, Imprecise Points and Invalid Entries", () => {
    expect(spanish.importDetails(imported)).toBe(
      "Cronología de Android · completa · 48.020 puntos nuevos · 12.345 puntos imprecisos · 10.001 entradas inválidas",
    );
  });

  test("tells them in English", () => {
    expect(english.importDetails(imported)).toBe(
      "Android Timeline · complete · 48,020 new points · 12,345 imprecise points · 10,001 invalid entries",
    );
  });

  test("leaves out the Imprecise Points and Invalid Entries it had none of, or didn't count", () => {
    expect(spanish.importDetails(anImport({ read: 1, new: 1, imprecise: 0, invalid: null }))).toBe(
      "Cronología de Android · completa · 1 punto nuevo",
    );
  });

  test("counts one of each in the singular", () => {
    const single = anImport({ read: 1, imprecise: 1, invalid: 1, duplicates: 1 });
    expect(spanish.importDetails(single)).toBe(
      "Cronología de Android · completa · 0 puntos nuevos · 1 punto impreciso · 1 entrada inválida",
    );
    expect(english.importDetails(single)).toBe(
      "Android Timeline · complete · 0 new points · 1 imprecise point · 1 invalid entry",
    );
  });

  test("names a Source the interface doesn't know by its identifier", () => {
    expect(english.importDetails(anImport({ source: "some-source" }))).toBe("some-source · complete · 0 new points");
  });
});

describe("the summary of an Import just done", () => {
  const imported = anImport({ read: 60_000, new: 48_020, duplicates: 11_980, imprecise: 12_345, invalid: 10_001 });

  test("tells the Points read, new and already in the History, and the Imprecise Points and Invalid Entries", () => {
    expect(spanish.importSummary(imported)).toBe(
      "60.000 puntos leídos: 48.020 nuevos y 11.980 que ya estaban en el historial. 12.345 puntos imprecisos. 10.001 entradas inválidas omitidas.",
    );
  });

  test("tells them in English", () => {
    expect(english.importSummary(imported)).toBe(
      "60,000 points read: 48,020 new and 11,980 already in the history. 12,345 imprecise points. 10,001 invalid entries skipped.",
    );
  });

  test("leaves out the Imprecise Points and Invalid Entries it had none of, and counts one in the singular", () => {
    expect(spanish.importSummary(anImport({ read: 1, new: 1 }))).toBe(
      "1 punto leído: 1 nuevo y 0 que ya estaban en el historial.",
    );
    expect(english.importSummary(anImport({ read: 1, new: 1, imprecise: 1, invalid: 1 }))).toBe(
      "1 point read: 1 new and 0 already in the history. 1 imprecise point. 1 invalid entry skipped.",
    );
  });
});

describe("the progress of an Import", () => {
  test("tells how much of the file has been read on the device, then sent, in whole percents", () => {
    // Spanish keeps the sign apart with a no-break space.
    expect(spanish.importReading(0.429)).toBe("Leyendo el archivo… 42 %");
    expect(english.importReading(0.429)).toBe("Reading the file… 42%");
    expect(spanish.importSending(0.429)).toBe("Enviando el archivo… 42 %");
    expect(english.importSending(0.429)).toBe("Sending the file… 42%");
  });

  test("tells when the map is being drawn", () => {
    expect(spanish.importDrawing).toBe("Trazando el mapa…");
    expect(english.importDrawing).toBe("Drawing the map…");
  });

  test("doesn't fall a percent short of a part a hair under it in binary", () => {
    expect(english.importReading(0.29)).toBe("Reading the file… 29%");
    expect(english.importReading(1)).toBe("Reading the file… 100%");
  });
});

describe("the interface's wording", () => {
  test("follows the cartographer's Thematic Names in each language", () => {
    const es = textsFor("es-AR", cartographer.thematicNames);
    const en = textsFor("en-US", cartographer.thematicNames);
    expect([es.journal, es.settings, es.import]).toEqual(["Bitácora", "Instrumentos", "Asentar un viaje"]);
    expect([en.journal, en.settings, en.import]).toEqual(["Logbook", "Instruments", "Log a voyage"]);
    expect(es.guideSteps.at(-1)).toContain("*Asentar un viaje*");
  });

  test("uses the domain's terms with a Skin that names nothing", () => {
    const es = textsFor("es", {});
    expect([es.journal, es.settings, es.import]).toEqual(["Diario", "Ajustes", "Importar"]);
  });

  test("differs between Spanish and English in every text", () => {
    const strings = (texts: object) =>
      Object.entries(texts).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[0] !== "locale");
    const englishTexts = new Map(strings(english));
    const same = strings(spanish).filter(([key, text]) => englishTexts.get(key) === text);
    expect(same).toEqual([]);
  });
});

describe("a Journal Entry", () => {
  test("tells its days as a range, sharing what its first and last days share", () => {
    expect(spanish.journalDays("2024-05-03", "2024-05-10")).toBe("3–10 may 2024");
    expect(english.journalDays("2024-05-03", "2024-05-10")).toBe("May 3\u2009–\u200910, 2024");
    expect(spanish.journalDays("2024-12-30", "2025-01-02")).toBe("30 dic 2024\u2009–\u20092 ene 2025");
  });

  test("tells a single day as one date", () => {
    expect(spanish.journalDays("2024-05-03", "2024-05-03")).toBe("3 may 2024");
    expect(english.journalDays("2024-05-03", "2024-05-03")).toBe("May 3, 2024");
  });

  test("tells the days as they were where the user was, whatever the device's time zone", () => {
    // The days are dates, not instants: the first of the month is the first wherever it is read.
    expect(english.journalDays("2024-05-01", "2024-05-01")).toBe("May 1, 2024");
  });

  test("lists its places, telling those it was only near", () => {
    expect(spanish.journalPlaces([{ name: "Ardencia", near: false }, { name: "Eastholm", near: false }])).toBe(
      "Ardencia y Eastholm",
    );
    expect(spanish.journalPlaces([{ name: "Fennick", near: true }])).toBe("cerca de Fennick");
    expect(english.journalPlaces([{ name: "Fennick", near: true }])).toBe("near Fennick");
  });

  test("lists the places it went via", () => {
    expect(spanish.journalVia(["Corvel", "Dunmere", "Eastholm"])).toBe("vía Corvel, Dunmere y Eastholm");
    expect(english.journalVia(["Corvel", "Dunmere", "Eastholm"])).toBe("via Corvel, Dunmere, and Eastholm");
  });
});

describe("the texts of the Pending Changes", () => {
  test("the apply button tells how many there are, in the singular for one", () => {
    expect(spanish.applyChanges(1)).toBe("Aplicar 1 cambio");
    expect(spanish.applyChanges(2)).toBe("Aplicar 2 cambios");
    expect(english.applyChanges(1)).toBe("Apply 1 change");
    expect(english.applyChanges(11)).toBe("Apply 11 changes");
  });

  test("a changed Setting's mark tells its old and new values, with their units", () => {
    const from = spanish.settingValue("sightRadiusMeters", 100);
    const to = spanish.settingValue("sightRadiusMeters", 12_500);
    expect(spanish.pendingChange(from, to)).toBe("100\u00a0m → 12.500\u00a0m");
    expect(english.pendingChange(english.settingValue("explorationSpeedKmh", 1000), english.settingValue("explorationSpeedKmh", 80))).toBe(
      "1,000\u00a0km/h → 80\u00a0km/h",
    );
  });

  test("undoing one names the value it puts back", () => {
    expect(spanish.undoChangeLabel("Radio de visión", "100\u00a0m")).toBe("Deshacer el cambio de Radio de visión: vuelve a 100\u00a0m");
    expect(english.undoChangeLabel("Sight radius", "100\u00a0m")).toBe("Undo the change of Sight radius: back to 100\u00a0m");
  });

  test("what is told of them as they change", () => {
    expect(spanish.changesPending(1)).toBe("1 cambio pendiente");
    expect(english.changesPending(3)).toBe("3 changes pending");
    expect(spanish.changesPending(0)).toBe("Ningún cambio pendiente");
    expect(english.changesPending(0)).toBe("No changes pending");
    expect(spanish.discardChanges).toBe("Descartar");
    expect(english.discardChanges).toBe("Discard");
    expect(spanish.changesApplied).toBe("Cambios aplicados.");
    expect(english.changesApplied).toBe("Changes applied.");
  });

  test("while applied without redrawing the map, they are told to be applied", () => {
    expect(spanish.applyingChanges).toBe("Aplicando los cambios…");
    expect(english.applyingChanges).toBe("Applying the changes…");
  });

  test("a changed Explorer's Name's mark tells a name not given", () => {
    expect(spanish.pendingChange(spanish.explorerNameValue(""), spanish.explorerNameValue("Grace"))).toBe("sin nombre → Grace");
    expect(english.pendingChange(english.explorerNameValue("Grace"), english.explorerNameValue(""))).toBe("Grace → no name");
  });

  test("a changed language's mark names both languages in the interface's language", () => {
    expect(spanish.pendingChange(spanish.languageNames.es, spanish.languageNames.en)).toBe("español → inglés");
    expect(english.pendingChange(english.languageNames.es, english.languageNames.en)).toBe("Spanish → English");
  });

  test("a changed switch's mark tells it off or on", () => {
    expect(spanish.pendingChange(spanish.switchValue(true), spanish.switchValue(false))).toBe("encendido → apagado");
    expect(english.pendingChange(english.switchValue(false), english.switchValue(true))).toBe("off → on");
  });

  test("turning Live Exploration may fail, as the name may", () => {
    expect(spanish.liveExplorationFailure(unreachable)).toBe("El servidor no responde: la exploración en vivo no cambió.");
    expect(english.liveExplorationFailure(failedWith(503))).toBe(
      "Something failed on the server (error 503): live exploration didn't change.",
    );
    expect(spanish.explorerNameFailure(failedWith(500))).toBe("Algo falló en el servidor (error 500): el nombre no se guardó.");
    expect(english.explorerNameFailure(unreachable)).toBe("The server doesn't answer: the name wasn't saved.");
  });

  test("storing the Settings may fail, with the server unreachable or failing", () => {
    expect(spanish.settingsFailure(unreachable)).toBe("El servidor no responde: los ajustes no se guardaron.");
    expect(english.settingsFailure(failedWith(500))).toBe(
      "Something failed on the server (error 500): the settings weren't saved.",
    );
  });
});

describe("the texts of editing the map", () => {
  test("the circle's radius is told with its unit, in meters up to a kilometer", () => {
    expect(spanish.editRadiusValue(50)).toBe("50 m");
    expect(spanish.editRadiusValue(990)).toBe("990 m");
    expect(spanish.editRadiusValue(1500)).toBe("1,5 km");
    expect(english.editRadiusValue(1500)).toBe("1.5 km");
    expect(english.editRadiusValue(77_000)).toBe("77 km");
    expect(spanish.editRadiusValue(300_000)).toBe("300 km");
  });

  test("a day tells its date, and its Points in the singular for one", () => {
    expect(spanish.editDayDate("2024-05-03")).toBe("3 may");
    expect(english.editDayDate("2024-05-03")).toBe("May 3");
    expect(spanish.editDayPoints(1)).toBe("1 punto");
    expect(english.editDayPoints(1_234)).toBe("1,234 points");
  });

  test("a day's accessible name tells its whole date and its Points", () => {
    expect(spanish.editDayLabel("2024-05-03", 12)).toBe("3 de mayo de 2024: 12 puntos");
    expect(english.editDayLabel("2023-12-31", 1)).toBe("December 31, 2023: 1 point");
  });

  test("a day's jump tells its distance, in meters under a kilometer and with a decimal only under 10 km", () => {
    expect(spanish.editJump({ meters: 31_000, seconds: 60 })).toBe("salto de 31\u00a0km en 1\u00a0min");
    expect(english.editJump({ meters: 31_000, seconds: 60 })).toBe("jump of 31\u00a0km in 1\u00a0min");
    expect(spanish.editJump({ meters: 31_490, seconds: 60 })).toBe("salto de 31\u00a0km en 1\u00a0min");
    expect(spanish.editJump({ meters: 5_430, seconds: 60 })).toBe("salto de 5,4\u00a0km en 1\u00a0min");
    expect(english.editJump({ meters: 9_940, seconds: 60 })).toBe("jump of 9.9\u00a0km in 1\u00a0min");
    expect(english.editJump({ meters: 800, seconds: 60 })).toBe("jump of 800\u00a0m in 1\u00a0min");
  });

  test("a day's jump tells its time, at least a minute, and in hours past one", () => {
    expect(spanish.editJump({ meters: 31_000, seconds: 5 })).toBe("salto de 31\u00a0km en 1\u00a0min");
    expect(spanish.editJump({ meters: 31_000, seconds: 89 })).toBe("salto de 31\u00a0km en 1\u00a0min");
    expect(spanish.editJump({ meters: 31_000, seconds: 150 })).toBe("salto de 31\u00a0km en 3\u00a0min");
    expect(english.editJump({ meters: 900_000, seconds: 3_600 })).toBe("jump of 900\u00a0km in 1\u00a0h");
    expect(english.editJump({ meters: 9_000_000, seconds: 9 * 3_600 + 25 * 60 })).toBe("jump of 9,000\u00a0km in 9\u00a0h 25\u00a0min");
  });

  test("a day's jump between Points recorded at the same moment tells it took no minutes", () => {
    expect(spanish.editJump({ meters: 105_000, seconds: 0 })).toBe("salto de 105\u00a0km en 0\u00a0min");
    expect(english.editJump({ meters: 105_000, seconds: 0 })).toBe("jump of 105\u00a0km in 0\u00a0min");
  });

  test("a day's accessible name tells its jump too", () => {
    expect(spanish.editDayLabel("2024-05-03", 12, { meters: 31_000, seconds: 60 })).toBe(
      "3 de mayo de 2024: 12 puntos, salto de 31\u00a0km en 1\u00a0min",
    );
    expect(english.editDayLabel("2023-12-31", 1, { meters: 31_000, seconds: 60 })).toBe(
      "December 31, 2023: 1 point, jump of 31\u00a0km in 1\u00a0min",
    );
  });

  test("a circle with no Points but Legs through it tells that they cleared it, in the singular for one", () => {
    expect(spanish.editOnlyLegs(1)).toBe(
      "No hay ningún punto en el círculo. Lo despejó un tramo que pasa. Un tramo no se puede ignorar: cambia cuando ignorás el punto de uno de sus extremos.",
    );
    expect(spanish.editOnlyLegs(3)).toBe(
      "No hay ningún punto en el círculo. Lo despejó el paso de 3 tramos. Un tramo no se puede ignorar: cambia cuando ignorás el punto de uno de sus extremos.",
    );
    expect(english.editOnlyLegs(1)).toBe(
      "There are no points in the circle. A leg passing through cleared it. A leg can't be ignored: it changes when you ignore the point at one of its ends.",
    );
    expect(english.editOnlyLegs(3)).toBe(
      "There are no points in the circle. 3 legs passing through cleared it. A leg can't be ignored: it changes when you ignore the point at one of its ends.",
    );
  });

  test("what is chosen tells its Points and days, in the singular for one", () => {
    expect(spanish.editChosen(0, 0)).toBe("Ningún día elegido");
    expect(english.editChosen(0, 0)).toBe("No day chosen");
    expect(spanish.editChosen(1, 1)).toBe("1 día elegido, con 1 punto");
    expect(spanish.editChosen(12_000, 3)).toBe("3 días elegidos, con 12.000 puntos");
    expect(english.editChosen(5, 1)).toBe("1 day chosen, with 5 points");
    expect(english.editChosen(1, 1)).toBe("1 day chosen, with 1 point");
  });

  test("the days found are counted, in the singular for one", () => {
    expect(spanish.editDaysFound(1)).toBe("1 día con puntos en el círculo");
    expect(english.editDaysFound(2_000)).toBe("2,000 days with points in the circle");
    expect(spanish.editNoPoints).toBe("No hay ningún punto en el círculo.");
    expect(english.editNoPoints).toBe("There are no points in the circle.");
  });

  test("the map is to be tapped where the Points to ignore are", () => {
    expect(spanish.editMap).toBe("Editar mapa");
    expect(english.editMap).toBe("Edit map");
    expect(spanish.editTapHint).toBe("Tocá en el mapa donde están los puntos que querés ignorar.");
    expect(english.editTapHint).toBe("Tap the map where the points you want to ignore are.");
  });

  test("a failure to look for the days tells why", () => {
    expect(spanish.editDaysFailure({ reason: "unreachable" })).toBe(
      "Sin conexión con el servidor: no se pudieron buscar los días.",
    );
    expect(english.editDaysFailure({ reason: "failed", status: 500 })).toBe(
      "Something failed on the server (error 500): the days couldn't be looked for.",
    );
  });

  test("never speaks of hiding or deleting", () => {
    for (const texts of [spanish, english]) {
      const editing = [
        texts.editMap,
        texts.editSheet,
        texts.editTapHint,
        texts.editLeave,
        texts.editAsking,
        texts.editNoPoints,
        texts.editOnlyLegs(2),
        texts.editJump({ meters: 31_000, seconds: 60 }),
        texts.editDays,
        texts.editChooseAllLabel,
        texts.editChooseNoneLabel,
        texts.editChosen(2, 1),
        texts.editPreview,
        texts.editPreviewing,
        texts.editPreviewFailure({ reason: "unreachable" }),
        texts.editFogReturns(17_000_000),
        texts.editJoiningLegs(1, 867),
        texts.editJoiningLegs(7, 9_000),
        texts.editPlacesLost(["Corvel"]),
        texts.editNothingChanges,
        texts.editMapChanges,
        texts.editAsLeft,
        texts.editAsIs,
        texts.editShownAsLeft,
        texts.editShownAsIs,
        texts.editConfirm(1),
        texts.editConfirm(34),
        texts.editCannotUndo,
        texts.editConfirmation(1, 1),
        texts.editConfirmation(34, 2),
        texts.editConfirmShown,
        texts.editBack,
        texts.editIgnore(34),
        texts.editIgnoring(34),
        texts.editIgnored(1),
        texts.editIgnored(34),
        texts.editIgnoreFailure({ reason: "unreachable" }),
        texts.editIgnoreFailure({ reason: "failed", status: 500 }),
        texts.editChoiceChanged,
      ];
      expect(editing.join(" ")).not.toMatch(/ocult|borr|elimin|hide|delet|remov/i);
    }
  });

  test("the preview is asked for with a button, and told while it is worked out", () => {
    expect(spanish.editPreview).toBe("Ver qué cambia");
    expect(english.editPreview).toBe("See what changes");
    expect(spanish.editPreviewing).toBe("Calculando qué cambiaría en el mapa…");
    expect(english.editPreviewing).toBe("Working out what would change on the map…");
  });

  test("a failure to preview tells why", () => {
    expect(spanish.editPreviewFailure({ reason: "unreachable" })).toBe(
      "Sin conexión con el servidor: no se pudo calcular qué cambiaría.",
    );
    expect(english.editPreviewFailure({ reason: "failed", status: 500 })).toBe(
      "Something failed on the server (error 500): what would change couldn't be worked out.",
    );
  });

  test("the Fog that returns is told roughly: in whole km² from 10, with two decimals under", () => {
    expect(spanish.editFogReturns(17_300_000)).toBe("Vuelve la niebla sobre unos 17\u00a0km²");
    expect(english.editFogReturns(1_234_000_000)).toBe("The fog returns over about 1,234\u00a0km²");
    expect(spanish.editFogReturns(2_345_000)).toBe("Vuelve la niebla sobre unos 2,35\u00a0km²");
    expect(english.editFogReturns(50_000)).toBe("The fog returns over about 0.05\u00a0km²");
  });

  test("the Fog that returns over less than a hundredth of a km² is told in m², to two figures", () => {
    expect(spanish.editFogReturns(3_456)).toBe("Vuelve la niebla sobre unos 3500\u00a0m²");
    expect(english.editFogReturns(812)).toBe("The fog returns over about 810\u00a0m²");
  });

  test("the Legs joining what is left tell the length of one, and how many otherwise", () => {
    expect(spanish.editJoiningLegs(1, 867)).toBe("Lo que queda se une con un tramo recto de 867\u00a0m, que sigue despejando niebla");
    expect(english.editJoiningLegs(1, 2_430)).toBe("What is left joins up by a straight leg of 2.4\u00a0km, which still clears fog");
    expect(spanish.editJoiningLegs(7, 12_000)).toBe("Lo que queda se une con 7 tramos rectos, que siguen despejando niebla");
    expect(english.editJoiningLegs(2, 900)).toBe("What is left joins up by 2 straight legs, which still clear fog");
  });

  test("the Known Places lost are named, the first three and how many more", () => {
    expect(spanish.editPlacesLost(["Corvel"])).toBe("Dejás de conocer Corvel");
    expect(english.editPlacesLost(["Corvel", "Ardencia"])).toBe("You no longer know Corvel and Ardencia");
    expect(spanish.editPlacesLost(["A", "B", "C"])).toBe("Dejás de conocer A, B y C");
    expect(spanish.editPlacesLost(["A", "B", "C", "D"])).toBe("Dejás de conocer A, B, C y 1 lugar más");
    expect(english.editPlacesLost(["A", "B", "C", "D", "E"])).toBe("You no longer know A, B, C, and 2 more places");
  });

  test("a choice that changes nothing on the map says so", () => {
    expect(spanish.editNothingChanges).toBe("El mapa queda igual: esa zona también la despejan otros puntos.");
    expect(english.editNothingChanges).toBe("The map stays the same: other points clear that area too.");
  });

  test("the toggle shows the map as it would be left, and as it is", () => {
    expect(spanish.editAsLeft).toBe("Ver cómo queda");
    expect(spanish.editAsIs).toBe("Ver cómo está");
    expect(english.editAsLeft).toBe("See how it would be");
    expect(english.editAsIs).toBe("See how it is");
    expect(spanish.editShownAsLeft).toBe("El mapa muestra cómo quedaría.");
    expect(english.editShownAsIs).toBe("The map shows how it is.");
  });
});

describe("the texts of ignoring the Points chosen", () => {
  const cartographerSpanish = textsFor("es", cartographer.thematicNames);
  const cartographerEnglish = textsFor("en", cartographer.thematicNames);

  test("the button opening the confirmation tells how many Points, in singular and plural", () => {
    expect(spanish.editConfirm(34)).toBe("Ignorar 34 puntos…");
    expect(spanish.editConfirm(1)).toBe("Ignorar 1 punto…");
    expect(english.editConfirm(1_234)).toBe("Ignore 1,234 points…");
    expect(english.editConfirm(1)).toBe("Ignore 1 point…");
  });

  test("the confirmation warns that it can't be undone from the app", () => {
    expect(spanish.editCannotUndo).toBe("No se puede deshacer desde la app.");
    expect(english.editCannotUndo).toBe("This can't be undone from the app.");
  });

  test("the confirmation tells the Points and days, where they stop counting, and that importing won't bring them back", () => {
    expect(cartographerSpanish.editConfirmation(34, 2)).toBe(
      "Estos 34 puntos, de 2 días, dejan de verse y de contar en el mapa y en *Bitácora*, y no vuelven al importar de nuevo.",
    );
    expect(cartographerSpanish.editConfirmation(1_200, 1)).toBe(
      "Estos 1200 puntos, de un día, dejan de verse y de contar en el mapa y en *Bitácora*, y no vuelven al importar de nuevo.",
    );
    expect(cartographerSpanish.editConfirmation(1, 1)).toBe(
      "Este punto deja de verse y de contar en el mapa y en *Bitácora*, y no vuelve al importar de nuevo.",
    );
    expect(cartographerEnglish.editConfirmation(34, 2)).toBe(
      "These 34 points, from 2 days, stop showing and counting on the map and in *Logbook*, and importing them again won't bring them back.",
    );
    expect(cartographerEnglish.editConfirmation(5, 1)).toBe(
      "These 5 points, from one day, stop showing and counting on the map and in *Logbook*, and importing them again won't bring them back.",
    );
    expect(cartographerEnglish.editConfirmation(1, 1)).toBe(
      "This point stops showing and counting on the map and in *Logbook*, and importing it again won't bring it back.",
    );
  });

  test("the confirmation calls the Journal by the domain's term without a Skin's name", () => {
    expect(spanish.editConfirmation(1, 1)).toContain("en el mapa y en *Diario*");
    expect(english.editConfirmation(1, 1)).toContain("on the map and in *Journal*");
  });

  test("the confirmation says the map shows the result, and offers going back or ignoring", () => {
    expect(spanish.editConfirmShown).toBe("El mapa ya muestra cómo queda.");
    expect(english.editConfirmShown).toBe("The map already shows how it will be.");
    expect(spanish.editBack).toBe("Volver");
    expect(english.editBack).toBe("Back");
    expect(spanish.editIgnore(34)).toBe("Ignorar 34 puntos");
    expect(spanish.editIgnore(1)).toBe("Ignorar 1 punto");
    expect(english.editIgnore(1)).toBe("Ignore 1 point");
  });

  test("while ignoring, and once done, tell how many Points", () => {
    expect(spanish.editIgnoring(34)).toBe("Ignorando 34 puntos…");
    expect(english.editIgnoring(1)).toBe("Ignoring 1 point…");
    expect(spanish.editIgnored(34)).toBe("Se ignoraron 34 puntos.");
    expect(spanish.editIgnored(1)).toBe("Se ignoró 1 punto.");
    expect(english.editIgnored(34)).toBe("34 points ignored.");
    expect(english.editIgnored(1)).toBe("1 point ignored.");
  });

  test("a failure to ignore tells why", () => {
    expect(spanish.editIgnoreFailure({ reason: "unreachable" })).toBe(
      "Sin conexión con el servidor: no se pudieron ignorar los puntos.",
    );
    expect(english.editIgnoreFailure({ reason: "failed", status: 500 })).toBe(
      "Something failed on the server (error 500): the points couldn't be ignored.",
    );
  });

  test("a choice whose Points changed since the preview says nothing was ignored, and to look again", () => {
    expect(spanish.editChoiceChanged).toBe(
      "Los puntos elegidos cambiaron desde que viste qué cambia, así que no se ignoró ninguno. Revisá los días y volvé a ver qué cambia.",
    );
    expect(english.editChoiceChanged).toBe(
      "The points chosen changed since you saw what changes, so none was ignored. Check the days and see what changes again.",
    );
  });
});

describe("rediscovering a Period", () => {
  test("is offered in the Journal by a button that names its dialog too", () => {
    expect(spanish.rediscover).toBe("Redescubrir");
    expect(english.rediscover).toBe("Rediscover");
    expect(spanish.rediscoverSee).toBe("Ver esos días");
    expect(english.rediscoverSee).toBe("See those days");
  });

  test("tells why the days chosen can't be shown", () => {
    expect(spanish.rediscoverProblem({ reason: "backwards" })).toBe("El primer día es posterior al último.");
    expect(english.rediscoverProblem({ reason: "backwards" })).toBe("The first day is after the last.");
    expect(spanish.rediscoverProblem({ reason: "empty" })).toBe("No hay puntos en esos días.");
    expect(english.rediscoverProblem({ reason: "empty" })).toBe("There are no points on those days.");
    expect(spanish.rediscoverProblem({ reason: "incomplete" })).toBe("Elegí el primer día y el último.");
    expect(english.rediscoverProblem({ reason: "incomplete" })).toBe("Choose the first day and the last.");
    expect(spanish.rediscoverProblem({ reason: "failed", failure: { reason: "unreachable" } })).toBe(
      "Sin conexión con el servidor: no se pudieron traer esos días.",
    );
    expect(english.rediscoverProblem({ reason: "failed", failure: { reason: "failed", status: 500 } })).toBe(
      "Something failed on the server (error 500): those days couldn't be brought.",
    );
  });

  test("tells the Period's days in the bar as the Journal tells days, and the way back to the full map", () => {
    expect(spanish.periodDays("2024-12-30", "2025-01-02")).toBe("30 dic 2024 – 2 ene 2025");
    expect(english.periodDays("2024-05-03", "2024-05-10")).toBe("May 3 – 10, 2024");
    expect(spanish.periodDays("2024-05-03", "2024-05-03")).toBe("3 may 2024");
    expect(spanish.periodLeaveLabel).toBe("Salir al mapa completo");
    expect(english.periodLeaveLabel).toBe("Leave for the full map");
    // Its name starts with the word it shows, so that it can be called by that word.
    for (const texts of [spanish, english]) expect(texts.periodLeaveLabel.startsWith(texts.periodLeave)).toBe(true);
  });

  test("plays and pauses the Replay", () => {
    expect(spanish.replayPlay).toBe("Reproducir");
    expect(english.replayPlay).toBe("Play");
    expect(spanish.replayPause).toBe("Pausar");
    expect(english.replayPause).toBe("Pause");
  });

  test("tells the day, the date and the local time of where the marker is, in the time zone of there", () => {
    const morning = Date.parse("2024-05-01T11:05:00Z");
    expect(spanish.replayClockDay(morning, "America/Argentina/Buenos_Aires")).toBe("mié, 1 may 2024");
    expect(spanish.replayClockTime(morning, "America/Argentina/Buenos_Aires")).toBe("08:05");
    expect(english.replayClockDay(morning, "America/Argentina/Buenos_Aires")).toBe("Wed, May 1, 2024");
    expect(english.replayClockTime(morning, "America/Argentina/Buenos_Aires")).toBe("08:05");
    // The same moment, in Madrid: another day there.
    expect(spanish.replayClockDay(Date.parse("2024-05-01T22:30:00Z"), "Europe/Madrid")).toBe("jue, 2 may 2024");
    expect(spanish.replayClockTime(Date.parse("2024-05-01T22:30:00Z"), "Europe/Madrid")).toBe("00:30");
    expect(spanish.replayClock).toBe("Hora local de donde estabas");
    expect(english.replayClock).toBe("Local time where you were");
  });

  test("tells the time on 24 hours in both languages, whatever the browser's region", () => {
    const afternoon = Date.parse("2024-05-01T18:04:00Z");
    const pastMidnight = Date.parse("2024-05-01T03:04:00Z");
    const zone = "America/Argentina/Buenos_Aires";
    for (const texts of [spanish, english, textsFor("es-AR", {}), textsFor("en-US", {})]) {
      expect(texts.replayClockTime(afternoon, zone)).toBe("15:04");
      expect(texts.replayClockTime(pastMidnight, zone)).toBe("00:04");
    }
    expect(textsFor("es-AR", {}).replayTrackMoment(afternoon, zone)).toBe("mié, 1 may 2024, 15:04");
    expect(textsFor("en-US", {}).replayTrackMoment(afternoon, zone)).toBe("Wed, May 1, 2024, 15:04");
  });

  test("tells how much recorded time goes by per second, at each of the spec's steps", () => {
    const MINUTE = 60_000;
    const HOUR = 60 * MINUTE;
    const DAY = 24 * HOUR;
    const steps: [number, string, string][] = [
      [MINUTE, "1 min/s", "1 min/s"],
      [30 * MINUTE, "30 min/s", "30 min/s"],
      [HOUR, "1 h/s", "1 h/s"],
      [12 * HOUR, "12 h/s", "12 h/s"],
      [DAY, "1 día/s", "1 day/s"],
      [3 * DAY, "3 días/s", "3 days/s"],
      [7 * DAY, "1 sem/s", "1 wk/s"],
      [30 * DAY, "1 mes/s", "1 mo/s"],
      [90 * DAY, "3 meses/s", "3 mo/s"],
    ];
    for (const [speed, inSpanish, inEnglish] of steps) {
      expect(spanish.replaySpeed(speed)).toBe(inSpanish);
      expect(english.replaySpeed(speed)).toBe(inEnglish);
    }
  });

  test("names the Replay's track and speed buttons, and tells the track's moment as a date and time", () => {
    const morning = Date.parse("2024-05-01T11:05:00Z");
    expect(spanish.replayTrackMoment(morning, "America/Argentina/Buenos_Aires")).toBe("mié, 1 may 2024, 08:05");
    expect(english.replayTrackMoment(morning, "America/Argentina/Buenos_Aires")).toBe("Wed, May 1, 2024, 08:05");
    expect(spanish.replayTrack).toBe("Momento de la reproducción");
    expect(english.replayTrack).toBe("Moment of the replay");
    expect(spanish.replaySlower).toBe("Más lento");
    expect(english.replaySlower).toBe("Slow down");
    expect(spanish.replayFaster).toBe("Más rápido");
    expect(english.replayFaster).toBe("Speed up");
    expect(spanish.replaySpeedName).toBe("Velocidad de la reproducción");
    expect(english.replaySpeedName).toBe("Replay speed");
  });
});

describe("the dialog choosing a Period", () => {
  test("tells what the days chosen hold, in the singular and the plural", () => {
    expect(spanish.rediscoverHolds(3, 12_345)).toBe("3 días con puntos · 12.345 puntos");
    expect(spanish.rediscoverHolds(1, 1)).toBe("1 día con puntos · 1 punto");
    expect(english.rediscoverHolds(3, 12_345)).toBe("3 days with points · 12,345 points");
    expect(english.rediscoverHolds(1, 1)).toBe("1 day with points · 1 point");
  });

  test("offers the nearest days with Points by their dates, with the year", () => {
    expect(spanish.rediscoverStartOn("2024-03-10")).toBe("Empezar el 10 mar 2024");
    expect(spanish.rediscoverEndOn("2024-06-01")).toBe("Terminar el 1 jun 2024");
    expect(english.rediscoverStartOn("2024-03-10")).toBe("Start on Mar 10, 2024");
    expect(english.rediscoverEndOn("2024-06-01")).toBe("End on Jun 1, 2024");
  });

  test("names the way to change the Period shown by its days", () => {
    // Whatever space the locale puts between the dates.
    const plain = (text: string) => text.replace(/\s/g, " ");
    expect(plain(spanish.periodChange("2024-05-01", "2024-05-03"))).toBe("1–3 may 2024: cambiar los días");
    expect(plain(english.periodChange("2024-05-01", "2024-05-03"))).toBe("May 1 – 3, 2024: change the days");
    expect(english.periodChange("2024-05-01", "2024-05-01")).toBe("May 1, 2024: change the days");
  });
});
