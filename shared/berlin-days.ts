/**
 * v473: Kalendertage in deutscher Zeit für Übersichten „je Tag“ (Haustür-Erfassung).
 * Die Seite wählt ihre Tage von Mitternacht bis Mitternacht bei uns, der Tagesabgleich von Aroundhome speichert deutsche Tage –
 * also zählt auch der Verlauf in deutschen Tagen. Bis v472 lief er nach Weltzeit und in Schritten von 24 Stunden:
 * Der heutige Tag fehlte im Verlauf, und am Tag der Zeitumstellung stand ein Tag doppelt oder gar nicht da.
 */
import { berlinBound, berlinDay } from "./partner-report";

/** Kalendertag verschieben (JJJJ-MM-TT) – reine Kalenderrechnung, ohne Uhrzeit. */
export const shiftDay = (day: string, count: number): string => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };

/** Alle Kalendertage in deutscher Zeit von `from` bis `until` (beide eingeschlossen), von alt nach neu. Schritt je Kalendertag, nicht je 24 Stunden. */
export function berlinDaysBetween(from: Date | string, until: Date | string): string[] {
  const days: string[] = []; const last = berlinDay(until);
  for (let day = berlinDay(from); day <= last; day = shiftDay(day, 1)) days.push(day);
  return days;
}

/** Die letzten `count` Kalendertage bis heute (deutsche Zeit): Beginn des ersten und Ende des letzten Tages. */
export function berlinLastDays(count: number, now: Date = new Date()): { from: Date; until: Date } {
  const today = berlinDay(now);
  return { from: berlinBound(shiftDay(today, -(Math.max(1, count) - 1))), until: berlinBound(today, true) };
}
