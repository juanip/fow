import { ago, counter, dayRange, listed, percent, settingValue, type Catalogue } from "./messages.ts";

const SOURCES: Record<string, string> = { "android-timeline": "Cronología de Android" };

/** Spanish, the interface's default language. */
export const es: Catalogue = {
  name: "Español",
  concepts: { journal: "Diario", settings: "Ajustes", import: "Importar" },
  messages: (locale, names) => {
    const count = counter(locale);
    return {
      subtitle: "Crónicas del explorador",
      compassLabel: "Orientar el mapa al norte",
      compassTitle: "Norte",
      panels: "Paneles",
      close: "Cerrar",

      guideHeading: "Para empezar",
      guideIntro: "Estas crónicas se escriben con la Cronología de tu teléfono Android:",
      guideSteps: [
        "En el teléfono, abrí *Configuración › Ubicación › Servicios de ubicación › Cronología*.",
        "Tocá *Exportar datos de Cronología* y guardá el archivo `Timeline.json`.",
        `Volvé acá, tocá *${names.import}* y elegí ese archivo.`,
      ],

      importHint: "Un archivo Timeline.json",
      importReading: (sent) => `Leyendo el archivo… ${percent(locale, sent)}`,
      importDrawing: "Trazando el mapa…",
      importFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "El servidor no responde. Probá de nuevo en un rato.";
          case "unrecognized":
            return "Ese archivo no es una exportación de la Cronología de Android.";
          case "failed":
            return `Algo falló en el servidor (error ${String(failure.status)}).`;
        }
      },
      importSummary: (imported) =>
        [
          `${count(imported.read, "punto leído", "puntos leídos")}: ${count(imported.new, "nuevo", "nuevos")} y ${imported.duplicates.toLocaleString(locale)} que ya estaban en el historial.`,
          imported.imprecise ? `${count(imported.imprecise, "punto impreciso", "puntos imprecisos")}.` : [],
          imported.invalid ? `${count(imported.invalid, "entrada inválida omitida", "entradas inválidas omitidas")}.` : [],
        ]
          .flat()
          .join(" "),
      importDetails: (imported) =>
        [
          SOURCES[imported.source] ?? imported.source,
          count(imported.new, "punto nuevo", "puntos nuevos"),
          imported.imprecise ? count(imported.imprecise, "punto impreciso", "puntos imprecisos") : [],
          imported.invalid ? count(imported.invalid, "entrada inválida", "entradas inválidas") : [],
        ]
          .flat()
          .join(" · "),

      journalDays: dayRange(locale),
      journalPlaces: (places) =>
        listed(
          locale,
          places.map(({ name, near }) => (near ? `cerca de ${name}` : name)),
        ),
      journalVia: (names) => `vía ${listed(locale, names)}`,
      journalEmpty: "Ningún lugar conocido todavía.",
      journalShow: "Ver en el mapa",

      importsHeading: "Importaciones",
      importsEmpty: "Todavía no se importó nada.",
      languageHeading: "Idioma",

      gazetteerHeading: "Nomenclátor",
      gazetteerLoaded: (loadedAt, places, now) =>
        `Cargado ${ago(locale, loadedAt, now)}, con ${count(places, "lugar", "lugares")}.`,
      gazetteerNeverLoaded: "Todavía no se cargó.",
      gazetteerRefresh: "Actualizar",
      gazetteerRefreshing: "Actualizando el nomenclátor desde GeoNames…",
      gazetteerFailed: "La última actualización falló: el nomenclátor quedó como estaba.",
      gazetteerFailure: ({ request, status }) => {
        if (request === "refresh" && status === 409) return "La aplicación no tiene de dónde cargar el nomenclátor.";
        const outcome = request === "refresh" ? "no se pudo actualizar" : "no se sabe cómo está el nomenclátor";
        return status === null
          ? `El servidor no responde: ${outcome}.`
          : `Algo falló en el servidor (error ${String(status)}): ${outcome}.`;
      },

      explorationHeading: "Exploración",
      settingNames: {
        sightRadiusMeters: "Radio de visión",
        explorationSpeedKmh: "Velocidad de exploración",
        accuracyThresholdMeters: "Umbral de precisión",
        minimumVisibleSizePx: "Tamaño mínimo visible",
        knownCityDistanceMeters: "Ciudad conocida",
        knownTownDistanceMeters: "Pueblo conocido",
        knownVillageDistanceMeters: "Aldea conocida",
        knownNeighbourhoodDistanceMeters: "Barrio conocido",
      },
      settingHints: {
        sightRadiusMeters: "Cuánto se despeja alrededor de cada punto y a lo largo de cada tramo.",
        explorationSpeedKmh: "Un tramo más rápido, como un vuelo, queda a medio despejar.",
        accuracyThresholdMeters: "Un punto con una precisión peor no despeja la niebla.",
        minimumVisibleSizePx: "Lo más chica que se ve una zona despejada al alejar el mapa.",
        knownCityDistanceMeters: "Una ciudad muestra su nombre si se exploró a esta distancia de su centro.",
        knownTownDistanceMeters: "Un pueblo muestra su nombre si se exploró a esta distancia de su centro.",
        knownVillageDistanceMeters: "Una aldea muestra su nombre si se exploró a esta distancia de su centro.",
        knownNeighbourhoodDistanceMeters: "Un barrio muestra su nombre si se exploró a esta distancia de su centro.",
      },
      settingValue: settingValue(locale),
      settingsSaving: "Redibujando el mapa…",
      settingsFailure: (status) =>
        status === null
          ? "El servidor no responde: el ajuste no se guardó."
          : `Algo falló en el servidor (error ${String(status)}): el ajuste no se guardó.`,

      mapControls: {
        "Map.Title": "Mapa",
        "NavigationControl.ZoomIn": "Acercar",
        "NavigationControl.ZoomOut": "Alejar",
        "AttributionControl.ToggleAttribution": "Mostrar u ocultar los créditos",
        "AttributionControl.MapFeedback": "Corregir el mapa",
      },
    };
  },
};
