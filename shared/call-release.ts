/**
 * v441 – Zeitpunkt der Entscheidung und „Freigabe planen“ (Wunsch vom 04.12.: „… dass bei Freigeben ein Timer mit eingebaut wird, wann der Lead
 * freigegeben wird – Uhrzeit, Tag, Datum“; auf die Rückfrage: „Beides“ – den Zeitpunkt anzeigen und die Freigabe auf später planen).
 * Zeiten gelten in deutscher Zeit (Europe/Berlin). Gemeinsam für Server, Oberfläche und Vorschau.
 */
export const PLAN_MIN_MS = 60_000; // frühestens in einer Minute
export const PLAN_MAX_DAYS = 60;
const BERLIN = "Europe/Berlin";
const wall = (date: Date, zone: string) => new Date(date.toLocaleString("en-US", { timeZone: zone })).getTime();

/** Passt der geplante Zeitpunkt? `null` = ja, sonst der Grund in einfachen Worten. */
export function planWindowError(at: Date, now: Date = new Date()): string | null {
  if (Number.isNaN(at.getTime())) return "Bitte Tag und Uhrzeit wählen.";
  if (at.getTime() < now.getTime() + PLAN_MIN_MS) return "Der Zeitpunkt liegt nicht in der Zukunft – zum sofortigen Freigeben „Freigeben“ nehmen.";
  if (at.getTime() > now.getTime() + PLAN_MAX_DAYS * 86_400_000) return `Höchstens ${PLAN_MAX_DAYS} Tage im Voraus.`;
  return null;
}

/** Tag (JJJJ-MM-TT) und Uhrzeit (HH:MM) in deutscher Zeit → Zeitpunkt. Ungültig → ungültiges Datum. */
export function berlinWallToDate(date: string, time: string): Date {
  const [y, m, d] = String(date).split("-").map(Number); const [hh, mm] = String(time).split(":").map(Number);
  if (![y, m, d, hh, mm].every((value) => Number.isFinite(value))) return new Date(NaN);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm)); const offset = wall(guess, BERLIN) - wall(guess, "UTC");
  return new Date(guess.getTime() - offset);
}

/** Vorschlag für die Eingabefelder: morgen um 08:00 Uhr (deutsche Zeit). */
export function defaultPlanInputs(now: Date = new Date()): { date: string; time: string } {
  const [y, m, d] = now.toLocaleDateString("sv-SE", { timeZone: BERLIN }).split("-").map(Number);
  return { date: new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10), time: "08:00" };
}

/** „Montag, 7. Dezember 2026 um 08:00 Uhr“ (deutsche Zeit) */
export function berlinMoment(value: Date | string): string {
  const date = new Date(value);
  const day = date.toLocaleDateString("de-DE", { timeZone: BERLIN, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = date.toLocaleTimeString("de-DE", { timeZone: BERLIN, hour: "2-digit", minute: "2-digit" });
  return `${day} um ${time} Uhr`;
}

/** Restzeit bis dahin: „in 2 Tagen 19 Std“, „in 3 Std 5 Min“, „in 4 Min“ – kurz davor „gleich“. */
export function untilText(value: Date | string, now: Date = new Date()): string {
  const ms = new Date(value).getTime() - now.getTime(); if (ms <= 30_000) return "gleich";
  const minutes = Math.round(ms / 60_000); const days = Math.floor(minutes / 1440); const hours = Math.floor((minutes % 1440) / 60); const rest = minutes % 60;
  if (days) return `in ${days} ${days === 1 ? "Tag" : "Tagen"}${hours ? ` ${hours} Std` : ""}`;
  if (hours) return `in ${hours} Std${rest ? ` ${rest} Min` : ""}`;
  return `in ${Math.max(1, rest)} Min`;
}

/** Wann wurde entschieden? Neu gespeichert (decidedAt) – bei älteren Gesprächen die Zeit einer Entscheidung von Hand. Sonst unbekannt. */
export function decisionMoment(call: { decidedAt?: Date | string | null; reviewedAt?: Date | string | null; decidedBy?: string | null }): Date | null {
  const value = call.decidedAt ?? (call.decidedBy === "manuell" ? call.reviewedAt : null);
  if (!value) return null; const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date;
}

/** Notiz einer geplanten Freigabe, wenn keine eigene dabei ist */
export const PLANNED_RELEASE_NOTE = "Geplante Freigabe";
