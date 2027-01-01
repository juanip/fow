import { ANDROID_TIMELINE_SOURCE } from "../../shared/android-timeline.ts";
import type { ConnectionOutcome, LinkableConnector, SourceKind } from "../connectors.ts";
import type { Jump } from "../map-editing.ts";
import { ago, areaValue, clockOf, counter, dateOf, dayRange, importRangeText, jumpDistance, jumpTime, listed, percent, radiusValue, settingValue, someListed, sourceName, speedOf, trackMomentOf, type Catalogue } from "./messages.ts";

const nameOf = sourceName({ [ANDROID_TIMELINE_SOURCE]: "Cronología de Android" });

const SOURCE_KINDS: Record<SourceKind, string> = { continuous: "Continua", sporadic: "Esporádica" };

/** The services the user can link, by their own names. */
const CONNECTORS: Record<LinkableConnector, string> = { immich: "Immich" };

/** Spanish, the interface's default language. */
export const es: Catalogue = {
  name: "Español",
  concepts: { journal: "Diario", settings: "Ajustes", import: "Importar", liveExploration: "Exploración en vivo" },
  messages: (locale, names) => {
    const count = counter(locale);
    const distance = jumpDistance(locale);
    const jumpText = ({ meters, seconds }: Jump) => `salto de ${distance(meters)} en ${jumpTime(seconds)}`;
    const rangeOf = importRangeText(locale, "completa");
    const immichOutcome = (outcome: ConnectionOutcome) => {
      switch (outcome.outcome) {
        case "authorized":
          return "Conexión correcta: la clave puede leer las fotos.";
        case "unreachable":
          return "No responde ningún Immich en esa dirección.";
        case "rejected":
          return "Immich rechazó la clave.";
        case "forbidden":
          return "La clave no tiene permiso para leer fotos (asset.read).";
        case "failed":
          return `Immich falló (error ${String(outcome.status)}).`;
      }
    };
    return {
      subtitle: "Crónicas del explorador",
      compassLabel: "Centrar el mapa en tu posición, con el norte arriba",
      compassTitle: "¿Dónde estoy?",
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
      importReading: (read) => `Leyendo el archivo… ${percent(locale, read)}`,
      importSending: (sent) => `Enviando el archivo… ${percent(locale, sent)}`,
      importDrawing: "Trazando el mapa…",
      importFrom: "Importar desde",
      importLinkHint: "Sus fotos y videos con GPS",
      importComplete: "Todas sus fotos y videos",
      importRange: "Solo las tomadas en estos días",
      importFileComplete: "Todo el archivo",
      importFileRange: "Solo los puntos registrados en estos días",
      importNothingInRange: ({ from, to }) =>
        `El archivo no tiene puntos del ${dayRange(locale)(from, to)}.`,
      importRangeFrom: "Desde",
      importRangeTo: "Hasta",
      importReadingLibrary: (assets) =>
        `Leyendo la biblioteca… ${count(assets, "foto o video leído", "fotos y videos leídos")}`,
      importFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "El servidor no responde. Probá de nuevo en un rato.";
          case "unrecognized":
            return "Ese archivo no es una exportación de la Cronología de Android.";
          case "failed":
            return `Algo falló en el servidor (error ${String(failure.status)}).`;
          case "immich":
            return immichOutcome(failure.immich);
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
          nameOf(imported),
          rangeOf(imported),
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

      rediscover: "Redescubrir",
      rediscoverFrom: "Desde",
      rediscoverTo: "Hasta",
      rediscoverShortcuts: "Atajos",
      rediscoverLastDays: "Últimos 7 días con puntos",
      rediscoverMonth: "Este mes",
      rediscoverYear: "Este año",
      rediscoverCounting: "Contando los días con puntos…",
      rediscoverCountFailed: "No se pudieron contar los días con puntos.",
      rediscoverHolds: (days, points) => `${count(days, "día", "días")} con puntos · ${count(points, "punto", "puntos")}`,
      rediscoverHoldsNothing: "No hay puntos en esos días.",
      rediscoverNearest: "Días con puntos más cercanos",
      rediscoverStartOn: (day) => `Empezar el ${dateOf(locale, day, { day: "numeric", month: "short", year: "numeric" })}`,
      rediscoverEndOn: (day) => `Terminar el ${dateOf(locale, day, { day: "numeric", month: "short", year: "numeric" })}`,
      rediscoverSee: "Ver esos días",
      rediscoverPreparing: "Preparando esos días…",
      rediscoverProblem: (problem) => {
        switch (problem.reason) {
          case "incomplete":
            return "Elegí el primer día y el último.";
          case "backwards":
            return "El primer día es posterior al último.";
          case "empty":
            return "No hay puntos en esos días.";
          case "failed":
            return problem.failure.reason === "unreachable"
              ? "Sin conexión con el servidor: no se pudieron traer esos días."
              : `Algo falló en el servidor (error ${String(problem.failure.status)}): no se pudieron traer esos días.`;
        }
      },
      periodBar: "Días que muestra el mapa",
      periodDays: dayRange(locale),
      periodChange: (from, to) => `${dayRange(locale)(from, to)}: cambiar los días`,
      periodLeave: "Salir",
      periodLeaveLabel: "Salir al mapa completo",
      replayPlay: "Reproducir",
      replayPause: "Pausar",
      replayClock: "Hora local de donde estabas",
      replayClockDay: clockOf(locale, "day"),
      replayClockTime: clockOf(locale, "time"),
      replayTrack: "Momento de la reproducción",
      replayTrackMoment: trackMomentOf(locale),
      replaySlower: "Más lento",
      replayFaster: "Más rápido",
      replaySpeedName: "Velocidad de la reproducción",
      replaySpeed: speedOf(locale, {
        month: { one: "mes", many: "meses" },
        week: { one: "sem", many: "sem" },
        day: { one: "día", many: "días" },
        hour: { one: "h", many: "h" },
        minute: { one: "min", many: "min" },
      }),
      editMap: "Editar mapa",
      editSheet: "Edición del mapa",
      editTapHint: "Tocá en el mapa donde están los puntos que querés ignorar.",
      editLeave: "Dejar de editar el mapa",
      editRadius: "Radio",
      editRadiusValue: radiusValue(locale),
      editAsking: "Buscando los días con puntos…",
      editNoPoints: "No hay ningún punto en el círculo.",
      editOnlyLegs: (legs) =>
        `No hay ningún punto en el círculo. ${legs === 1 ? "Lo despejó un tramo que pasa" : `Lo despejó el paso de ${count(legs, "tramo", "tramos")}`}. Un tramo no se puede ignorar: cambia cuando ignorás el punto de uno de sus extremos.`,
      editDaysFound: (days) => `${count(days, "día", "días")} con puntos en el círculo`,
      editDays: "Días con puntos en el círculo",
      editDayDate: (day) => dateOf(locale, day, { day: "numeric", month: "short" }),
      editDayPoints: (points) => count(points, "punto", "puntos"),
      editJump: jumpText,
      editDayLabel: (day, points, jump) =>
        `${dateOf(locale, day, { dateStyle: "long" })}: ${count(points, "punto", "puntos")}${jump ? `, ${jumpText(jump)}` : ""}`,
      editChooseAll: "Todos",
      editChooseAllLabel: "Elegir todos los días",
      editChooseNone: "Ninguno",
      editChooseNoneLabel: "No elegir ningún día",
      editChosen: (points, days) =>
        days === 0
          ? "Ningún día elegido"
          : `${count(days, "día elegido", "días elegidos")}, con ${count(points, "punto", "puntos")}`,
      editDaysFailure: (failure) =>
        failure.reason === "unreachable"
          ? "Sin conexión con el servidor: no se pudieron buscar los días."
          : `Algo falló en el servidor (error ${String(failure.status)}): no se pudieron buscar los días.`,
      editRetry: "Reintentar",
      editPreview: "Ver qué cambia",
      editPreviewing: "Calculando qué cambiaría en el mapa…",
      editPreviewFailure: (failure) =>
        failure.reason === "unreachable"
          ? "Sin conexión con el servidor: no se pudo calcular qué cambiaría."
          : `Algo falló en el servidor (error ${String(failure.status)}): no se pudo calcular qué cambiaría.`,
      editFogReturns: (squareMeters) => `Vuelve la niebla sobre unos ${areaValue(locale)(squareMeters)}`,
      editJoiningLegs: (legs, meters) =>
        legs === 1
          ? `Lo que queda se une con un tramo recto de ${distance(meters)}, que sigue despejando niebla`
          : `Lo que queda se une con ${count(legs, "tramo recto", "tramos rectos")}, que siguen despejando niebla`,
      editPlacesLost: (names) =>
        `Dejás de conocer ${someListed(locale, names, (more) => count(more, "lugar más", "lugares más"))}`,
      editNothingChanges: "El mapa queda igual: esa zona también la despejan otros puntos.",
      editMapChanges: "El mapa cambia en esa zona, pero no vuelve la niebla.",
      editAsLeft: "Ver cómo queda",
      editAsIs: "Ver cómo está",
      editShownAsLeft: "El mapa muestra cómo quedaría.",
      editShownAsIs: "El mapa muestra cómo está.",
      editConfirm: (points) => `Ignorar ${count(points, "punto", "puntos")}…`,
      editCannotUndo: "No se puede deshacer desde la app.",
      editConfirmation: (points, days) =>
        points === 1
          ? `Este punto deja de verse y de contar en el mapa y en *${names.journal}*, y no vuelve al importar de nuevo.`
          : `Estos ${count(points, "punto", "puntos")}, de ${days === 1 ? "un día" : count(days, "día", "días")}, dejan de verse y de contar en el mapa y en *${names.journal}*, y no vuelven al importar de nuevo.`,
      editConfirmShown: "El mapa ya muestra cómo queda.",
      editBack: "Volver",
      editIgnore: (points) => `Ignorar ${count(points, "punto", "puntos")}`,
      editIgnoring: (points) => `Ignorando ${count(points, "punto", "puntos")}…`,
      editIgnored: (points) => (points === 1 ? "Se ignoró 1 punto." : `Se ignoraron ${count(points, "punto", "puntos")}.`),
      editIgnoreFailure: (failure) =>
        failure.reason === "unreachable"
          ? "Sin conexión con el servidor: no se pudieron ignorar los puntos."
          : `Algo falló en el servidor (error ${String(failure.status)}): no se pudieron ignorar los puntos.`,
      editChoiceChanged:
        "Los puntos elegidos cambiaron desde que viste qué cambia, así que no se ignoró ninguno. Revisá los días y volvé a ver qué cambia.",

      importsHeading: "Importaciones",
      importsEmpty: "Todavía no se importó nada.",
      languageHeading: "Idioma",
      languageNames: { es: "español", en: "inglés" },

      screenHeading: "Pantalla",
      keepScreenOn: "Mantener la pantalla encendida",
      keepScreenOnHint: "Mientras la aplicación está a la vista, el teléfono no se bloquea solo. Se recuerda en este dispositivo.",
      keepScreenOnUnavailable: "Este navegador no puede mantener la pantalla encendida: hace falta HTTPS y un navegador que lo permita.",

      gazetteerHeading: "Nomenclátor",
      gazetteerLoaded: (loadedAt, places, now) =>
        `Cargado ${ago(locale, loadedAt, now)}, con ${count(places, "lugar", "lugares")}.`,
      gazetteerNeverLoaded: "Todavía no se cargó.",
      gazetteerRefresh: "Actualizar",
      gazetteerRefreshing: "Actualizando el nomenclátor desde GeoNames…",
      gazetteerFailed: "La última actualización falló: el nomenclátor quedó como estaba.",
      gazetteerFailure: ({ request, failure }) => {
        if (request === "refresh" && failure.reason === "failed" && failure.status === 409) return "La aplicación no tiene de dónde cargar el nomenclátor.";
        const outcome = request === "refresh" ? "no se pudo actualizar" : "no se sabe cómo está el nomenclátor";
        return failure.reason === "unreachable"
          ? `El servidor no responde: ${outcome}.`
          : `Algo falló en el servidor (error ${String(failure.status)}): ${outcome}.`;
      },

      connectorsHeading: "Conectores",
      fileConnector: "Archivo de Cronología de Android",
      fileConnectorHint: "Siempre disponible: se importa desde el diario.",
      liveExplorationHint: "Siempre disponible. Apagarla la apaga en todos tus dispositivos.",
      liveExplorationRecorded: ({ points, lastPointAt }, now) => {
        if (lastPointAt === null) return "Ningún punto todavía";
        const last = ago(locale, new Date(lastPointAt), now);
        return points === 1 ? `1 punto, ${last}` : `${count(points, "punto", "puntos")} · el último, ${last}`;
      },
      liveExplorationFailure: (failure) =>
        failure.reason === "unreachable"
          ? "El servidor no responde: la exploración en vivo no cambió."
          : `Algo falló en el servidor (error ${String(failure.status)}): la exploración en vivo no cambió.`,
      liveExplorationUnavailable: "Este dispositivo no puede grabar: el navegador no le da la posición (hace falta HTTPS).",
      linkDetails: (link) => `${CONNECTORS[link.connector]} · ${SOURCE_KINDS[link.kind].toLowerCase()}`,
      linkImmich: "Vincular Immich",
      linkFields: { alias: "Alias", address: "Dirección", apiKey: "Clave de API", kind: "Tipo" },
      linkKindHint: "Los puntos de una fuente continua forman tramos; los de una esporádica, como las fotos, despejan solo su radio de visión. Cambiarlo redibuja el mapa, sin volver a importar.",
      sourceKinds: SOURCE_KINDS,
      linkKeyKept: "Sin cambios",
      linkTest: "Probar conexión",
      linkSave: "Guardar",
      linkCancel: "Cancelar",
      linkEdit: "Editar",
      linkUnlink: "Desvincular",
      linkEditLabel: (alias) => `Editar ${alias}`,
      linkUnlinkLabel: (alias) => `Desvincular ${alias}`,
      linkUnlinkConfirm: (alias) =>
        `¿Desvincular ${alias}? Sus puntos y sus importaciones quedan en el historial.`,
      linkLinked: (alias) => `${alias} quedó vinculado.`,
      linkEdited: (alias) => `${alias} quedó guardado.`,
      linkUnlinked: (alias) => `${alias} quedó desvinculado; sus puntos siguen en el historial.`,
      linkTesting: "Probando la conexión…",
      connectionOutcome: immichOutcome,
      linkFailure: (failure) => {
        switch (failure.reason) {
          case "unreachable":
            return "El servidor no responde. Probá de nuevo en un rato.";
          case "aliasTaken":
            return "Ya hay otro vínculo con ese alias, quizás uno desvinculado.";
          case "invalid":
            return "Revisá los datos: el alias no puede quedar vacío y la dirección tiene que empezar con http:// o https://.";
          case "failed":
            return `Algo falló en el servidor (error ${String(failure.status)}).`;
        }
      },

      explorerHeading: "Explorador",
      explorerName: "Nombre del explorador",
      explorerNameHint: "Se muestra junto a tu posición en el mapa, en todos tus dispositivos. Vacío, no se muestra.",
      explorerNameValue: (name) => name.trim() || "sin nombre",
      explorerNameFailure: (failure) =>
        failure.reason === "unreachable"
          ? "El servidor no responde: el nombre no se guardó."
          : `Algo falló en el servidor (error ${String(failure.status)}): el nombre no se guardó.`,

      explorationHeading: "Exploración",
      settingNames: {
        sightRadiusMeters: "Radio de visión",
        explorationSpeedKmh: "Velocidad de exploración",
        inferenceWindowMinutes: "Ventana de inferencia",
        inferenceSpeedKmh: "Velocidad de inferencia",
        accuracyThresholdMeters: "Umbral de precisión",
        minimumVisibleSizePx: "Tamaño mínimo visible",
        mergeDistancePx: "Distancia de fusión",
        knownCityDistanceMeters: "Ciudad conocida",
        knownTownDistanceMeters: "Pueblo conocido",
        knownVillageDistanceMeters: "Aldea conocida",
        knownNeighbourhoodDistanceMeters: "Barrio conocido",
      },
      settingHints: {
        sightRadiusMeters: "Cuánto se despeja alrededor de cada punto y a lo largo de cada tramo.",
        explorationSpeedKmh: "Un tramo más rápido, como un vuelo, queda apenas despejado.",
        inferenceWindowMinutes: "Las fotos sacadas con hasta este tiempo de diferencia se unen por el camino probable entre ellas.",
        inferenceSpeedKmh: "Las fotos que pedirían un viaje más rápido que esto, como uno en taxi, quedan sin unir.",
        accuracyThresholdMeters: "Un punto con una precisión peor no despeja la niebla.",
        minimumVisibleSizePx: "Lo más chica que se ve una zona despejada al alejar el mapa.",
        mergeDistancePx: "Las zonas despejadas más cerca que esto en pantalla se ven como una sola.",
        knownCityDistanceMeters: "Una ciudad muestra su nombre si se exploró a esta distancia de su centro.",
        knownTownDistanceMeters: "Un pueblo muestra su nombre si se exploró a esta distancia de su centro.",
        knownVillageDistanceMeters: "Una aldea muestra su nombre si se exploró a esta distancia de su centro.",
        knownNeighbourhoodDistanceMeters: "Un barrio muestra su nombre si se exploró a esta distancia de su centro.",
      },
      settingValue: settingValue(locale),
      redrawing: "Redibujando el mapa…",
      settingsFailure: (failure) =>
        failure.reason === "unreachable"
          ? "El servidor no responde: los ajustes no se guardaron."
          : `Algo falló en el servidor (error ${String(failure.status)}): los ajustes no se guardaron.`,
      pendingChanges: "Cambios pendientes",
      applyChanges: (n) => `Aplicar ${count(n, "cambio", "cambios")}`,
      discardChanges: "Descartar",
      pendingChange: (from, to) => `${from} → ${to}`,
      switchValue: (on) => (on ? "encendido" : "apagado"),
      applyingChanges: "Aplicando los cambios…",
      undoChange: "Deshacer",
      undoChangeLabel: (name, back) => `Deshacer el cambio de ${name}: vuelve a ${back}`,
      changesPending: (n) => (n === 0 ? "Ningún cambio pendiente" : count(n, "cambio pendiente", "cambios pendientes")),
      changesApplied: "Cambios aplicados.",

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
