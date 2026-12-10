import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { berlinDaysBetween, berlinLastDays, shiftDay } from "../shared/berlin-days";
import { berlinBound, berlinDay } from "../shared/partner-report";

/**
 * v473 – Haustür-Übersicht „je Tag“ in deutscher Zeit (beim Prüfen gefunden, 10.12. kurz nach Mitternacht).
 * Die Seite schickt ihre Tage von Mitternacht bis Mitternacht bei uns. Bis v472 zählte der Verlauf nach Weltzeit und in
 * 24-Stunden-Schritten: Der heutige Tag fehlte, dafür stand vorne ein Tag zu viel. Der Tagesabgleich von Aroundhome speichert
 * deutsche Tage – zwischen 0 und 1 Uhr passten die beiden nicht zusammen.
 */
describe("v473: Haustür-Verlauf zählt Kalendertage in deutscher Zeit", () => {
  it("sieben Tage bis heute, so wie die Seite sie schickt (Winterzeit) – der heutige Tag steht rechts", () => {
    const from = berlinBound("2026-12-04"); const until = berlinBound("2026-12-10", true);
    expect(from.toISOString()).toBe("2026-12-03T23:00:00.000Z"); expect(until.toISOString()).toBe("2026-12-10T22:59:59.999Z");
    expect(berlinDaysBetween(from, until)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    // so war es bis v472: ein Tag zu früh, heute fehlte
    const old: string[] = []; for (let cursor = new Date(from); cursor <= until; cursor = new Date(cursor.getTime() + 24 * 3_600_000)) old.push(cursor.toISOString().slice(0, 10));
    expect(old[0]).toBe("2026-12-03"); expect(old).not.toContain("2026-12-10");
  });

  it("ein einzelner Tag bleibt ein Tag – auch in der Sommerzeit", () => {
    expect(berlinDaysBetween(berlinBound("2026-07-01"), berlinBound("2026-07-01", true))).toEqual(["2026-07-01"]);
    expect(berlinBound("2026-07-01").toISOString()).toBe("2026-06-30T22:00:00.000Z");
  });

  it("Zeitumstellung: der Tag mit 25 Stunden steht einmal da, der mit 23 Stunden fehlt nicht", () => {
    expect(berlinDaysBetween(berlinBound("2026-10-24"), berlinBound("2026-10-26", true))).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
    expect(berlinDaysBetween(berlinBound("2026-03-28"), berlinBound("2026-03-30", true))).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
    expect(berlinDaysBetween(berlinBound("2026-10-25"), berlinBound("2026-10-25", true))).toEqual(["2026-10-25"]);
  });

  it("kurz nach Mitternacht bei uns ist schon der neue Tag – in Weltzeit wäre es noch der alte", () => {
    const now = new Date("2026-12-09T23:18:00Z"); // 0:18 Uhr am 10.12. bei uns
    expect(berlinDay(now)).toBe("2026-12-10"); expect(now.toISOString().slice(0, 10)).toBe("2026-12-09");
    const week = berlinLastDays(7, now);
    expect(berlinDaysBetween(week.from, week.until)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(week.from.toISOString()).toBe("2026-12-03T23:00:00.000Z"); expect(week.until.toISOString()).toBe("2026-12-10T22:59:59.999Z");
    expect(berlinDaysBetween(berlinLastDays(1, now).from, berlinLastDays(1, now).until)).toEqual(["2026-12-10"]);
  });

  it("Kalenderrechnung über Monats- und Jahresgrenzen; verdrehter Zeitraum → keine Tage", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01"); expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28"); expect(shiftDay("2028-03-01", -1)).toBe("2028-02-29");
    expect(berlinDaysBetween(berlinBound("2026-12-30"), berlinBound("2027-01-02", true))).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(berlinDaysBetween(berlinBound("2026-12-10"), berlinBound("2026-12-08", true))).toEqual([]);
  });

  it("die Übersicht auf dem Server und ihr Spiegel in der Vorschau rechnen beide mit diesen Tagen", () => {
    const server = readFileSync(new URL("./d2d.ts", import.meta.url), "utf8");
    expect(server).toContain("for (const day of berlinDaysBetween(from, until))"); expect(server).toContain("const dayKey = (date: Date) => berlinDay(date);");
    expect(server).not.toContain("cursor.getTime() + 24 * 3_600_000");
    const mirror = readFileSync(new URL("../client/src/demo/" + "back" + "end.ts", import.meta.url), "utf8");
    const start = mirror.indexOf('"leadops.d2dOverview"'); const block = mirror.slice(start, mirror.indexOf("\n", start));
    expect(block).toContain("for (const day of berlinDaysBetween(from, until))"); expect(block).not.toContain("toISOString().slice(0, 10)");
  });
});
