import { describe, expect, test } from "vitest";
import { textsFor } from "../src/web/i18n/texts.ts";

const spanish = textsFor("es", {});
const english = textsFor("en", {});

const now = new Date("2026-03-20T12:00:00Z");
const ago = (milliseconds: number) => new Date(now.getTime() - milliseconds);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("the Gazetteer's age", () => {
  test("tells how long ago it was loaded, and how many places it holds", () => {
    expect(spanish.gazetteerLoaded(ago(3 * DAY), 231_456, now)).toBe("Cargado hace 3 días, con 231.456 lugares.");
    expect(english.gazetteerLoaded(ago(3 * DAY), 231_456, now)).toBe("Loaded 3 days ago, with 231,456 places.");
  });

  test("counts one place in the singular", () => {
    expect(spanish.gazetteerLoaded(ago(3 * DAY), 1, now)).toBe("Cargado hace 3 días, con 1 lugar.");
    expect(english.gazetteerLoaded(ago(3 * DAY), 1, now)).toBe("Loaded 3 days ago, with 1 place.");
  });

  test.each([
    [0, "este minuto"],
    [40 * 1000, "este minuto"],
    [5 * MINUTE, "hace 5 minutos"],
    [59 * MINUTE, "hace 59 minutos"],
    [2 * HOUR, "hace 2 horas"],
    [23 * HOUR, "hace 23 horas"],
    [30 * HOUR, "ayer"],
    [29 * DAY, "hace 29 días"],
    [65 * DAY, "hace 2 meses"],
    [400 * DAY, "el año pasado"],
    [1_000 * DAY, "hace 2 años"],
  ])("after %d ms, in the largest unit that fits: %s", (elapsed, said) => {
    expect(spanish.gazetteerLoaded(ago(elapsed), 10, now)).toBe(`Cargado ${said}, con 10 lugares.`);
  });

  test("takes a clock running a little behind the server's as just loaded", () => {
    expect(english.gazetteerLoaded(new Date(now.getTime() + 5_000), 10, now)).toBe(
      "Loaded this minute, with 10 places.",
    );
  });
});

describe("a failure to ask about the Gazetteer", () => {
  test("tells whether it was the refresh that failed, or learning how the Gazetteer stands", () => {
    expect(spanish.gazetteerFailure({ request: "refresh", failure: { reason: "failed", status: 500 } })).toBe(
      "Algo falló en el servidor (error 500): no se pudo actualizar.",
    );
    expect(english.gazetteerFailure({ request: "status", failure: { reason: "unreachable" } })).toBe(
      "The server doesn't answer: the gazetteer's state is unknown.",
    );
  });

  test("tells when the app has nowhere to load the Gazetteer from", () => {
    expect(spanish.gazetteerFailure({ request: "refresh", failure: { reason: "failed", status: 409 } })).toBe(
      "La aplicación no tiene de dónde cargar el nomenclátor.",
    );
  });
});
