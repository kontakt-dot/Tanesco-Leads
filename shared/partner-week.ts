/**
 * v541 – Wochenstand aus dem Meeting mit WattFox. Wunsch vom 22.12., 09:21: „… bei Plattformen, bei WattFox brauche ich ein Tracking-Feld … wo ich selber
 * reinschreiben kann aus einem wöchentlichen Meeting … wo wir gerade umsatztechnisch stehen und wo die Kosten liegen bei dem CPL … pro eingeliefertem Lead
 * für Photovoltaik oder Wärmepumpe … und wie viel Umsatz … und halt die Dublettenquote soll da auch nochmal stehen, die soll aber automatisch übernommen werden.“
 *
 * Je Meeting eine Zeile: CPL Photovoltaik, CPL Wärmepumpe, Umsatz und eine Notiz – von Hand eingetragen. Ein Tag hat höchstens einen Wochenstand
 * (noch einmal speichern ersetzt ihn). Die Dublettenquote rechnet die Software selbst: Dubletten von den gesendeten Leads in den 7 Tagen bis zum Meeting
 * (der Tag des Meetings zählt mit) – gezählt wie auf der Karte („Nicht genommen“ → Dubletten).
 */
import { euro, isDay, share } from "./partner-report";

/** So viele Tage bis zum Meeting zählen für die Dublettenquote (der Tag des Meetings eingeschlossen). */
export const WEEK_DAYS = 7;
/** So viele Meetings zeigt die Karte (die neuesten zuerst) – zwei Jahre. */
export const MAX_WEEK_ENTRIES = 104;
export const MAX_CPL = 100_000;
export const MAX_REVENUE = 100_000_000;
export const MAX_WEEK_NOTE = 500;
export const FIRST_WEEK_DAY = "2020-01-01";

export const WEEK_TEXT = {
  title: (who: string) => `Wochenstand aus dem Meeting mit ${who}`,
  intro: (who: string) => `Nach dem wöchentlichen Meeting mit ${who} hier CPL und Umsatz eintragen. Die Dublettenquote rechnet die Software selbst.`,
  none: "Noch kein Wochenstand eingetragen.",
  saved: "Wochenstand gespeichert.",
  replaced: "Wochenstand gespeichert – er ersetzt den Eintrag vom selben Tag.",
  deleted: "Wochenstand gelöscht.",
  sameDay: "Für diesen Tag gibt es schon einen Wochenstand – Speichern ersetzt ihn.",
  sameDayEdit: "Für diesen Tag gibt es schon einen Wochenstand – bitte den bearbeiten oder einen anderen Tag wählen.",
  needValue: "Bitte mindestens einen Wert eintragen: CPL Photovoltaik, CPL Wärmepumpe oder Umsatz.",
  badDay: "Bitte den Tag des Meetings wählen.",
  future: "Der Tag des Meetings darf nicht in der Zukunft liegen.",
  tooOld: "Der Tag des Meetings ist zu alt.",
  badNumber: (label: string) => `${label}: Bitte eine Zahl eintragen, zum Beispiel 42,50.`,
  tooBig: (label: string) => `${label}: Die Zahl ist zu groß.`,
  noAccount: "Das Plattform-Konto wurde nicht gefunden.",
  revenueBoth: "Zeitraum des Umsatzes: Bitte Von und Bis wählen – oder beide leer lassen.",
  revenueOrder: "Zeitraum des Umsatzes: „Von“ muss vor „Bis“ liegen.",
  revenueLong: "Zeitraum des Umsatzes: höchstens ein Jahr.",
  notFound: "Dieser Wochenstand wurde nicht gefunden – vielleicht wurde er gerade gelöscht.",
} as const;

export type PartnerWeekStats = { from: string; to: string; delivered: number; duplicates: number; /** Anteil 0–1; null, wenn nichts gesendet wurde */ rate: number | null };
export type PartnerWeekEntry = {
  id: number; accountId: number; meetingDate: string; cplPv: number | null; cplWp: number | null; revenue: number | null; note: string | null;
  /** v543: Zeitraum, in dem der Umsatz entstanden ist (nur bei WattFox eingetragen; leer bei Einträgen davor) */ revenueFrom: string | null; revenueTo: string | null;
  /** Vorname der Person, die zuletzt gespeichert hat */ updatedBy: string | null; updatedAt: string | null; stats: PartnerWeekStats;
};
export type PartnerWeekInput = { id?: number | null; accountId: number; meetingDate: string; cplPv?: number | null; cplWp?: number | null; revenue?: number | null; note?: string | null; /** v543 */ revenueFrom?: string | null; revenueTo?: string | null };
export type CleanWeekInput = { meetingDate: string; cplPv: number | null; cplWp: number | null; revenue: number | null; note: string | null; revenueFrom: string | null; revenueTo: string | null };
/** v543: so lang darf der Zeitraum des Umsatzes höchstens sein */
export const MAX_REVENUE_DAYS = 366;

const addDays = (day: string, count: number): string => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };

/** Die 7 Tage bis zum Meeting (beide Tage eingeschlossen). */
export function weekWindow(meetingDate: string): { from: string; to: string } {
  return { from: addDays(meetingDate, -(WEEK_DAYS - 1)), to: meetingDate };
}

/** Kalenderwoche nach ISO 8601 (Woche mit Montag, die erste Woche enthält den 4. Januar). */
export function isoWeek(day: string): number {
  const [y, m, d] = day.split("-").map(Number); const date = new Date(Date.UTC(y, m - 1, d));
  const weekday = (date.getUTCDay() + 6) % 7; date.setUTCDate(date.getUTCDate() - weekday + 3); // Donnerstag derselben Woche
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4)); firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  return 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
}

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
/** „Di, 22.12.2026“ */
export function weekDayLabel(day: string): string {
  const [y, m, d] = day.split("-"); return `${WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]}, ${d}.${m}.${y}`;
}

/** Zahlen der 7 Tage → Dublettenquote. */
export function weekStats(window: { from: string; to: string }, counts: { delivered: number; duplicates: number } | null): PartnerWeekStats {
  const delivered = Math.max(0, Math.floor(counts?.delivered ?? 0)); const duplicates = Math.min(delivered, Math.max(0, Math.floor(counts?.duplicates ?? 0)));
  return { from: window.from, to: window.to, delivered, duplicates, rate: delivered > 0 ? duplicates / delivered : null };
}

/** „12,0 %“ – ohne gesendete Leads ein Gedankenstrich. */
export const weekRateText = (stats: PartnerWeekStats | null | undefined): string => (stats && stats.delivered > 0 ? share(stats.duplicates, stats.delivered) : "—");

/** „30 von 250 gesendeten Leads in den 7 Tagen bis zum Meeting“ */
export function weekStatsText(stats: PartnerWeekStats | null | undefined, who: string, until = "bis zum Meeting"): string {
  if (!stats) return "wird berechnet …";
  if (!stats.delivered) return `In den ${WEEK_DAYS} Tagen ${until} ging kein Lead an ${who}.`;
  return `${stats.duplicates.toLocaleString("de-DE")} von ${stats.delivered.toLocaleString("de-DE")} gesendeten Leads in den ${WEEK_DAYS} Tagen ${until}`;
}

/** Geldbetrag oder Gedankenstrich. */
export const weekMoney = (value: number | null | undefined): string => (typeof value === "number" && Number.isFinite(value) ? euro(value) : "—");

/** „vorher 40,00 €“ – nur, wenn es beim letzten Meeting einen Wert gab. */
export function weekBefore(value: number | null | undefined, before: number | null | undefined): string | null {
  if (typeof before !== "number" || !Number.isFinite(before)) return null;
  if (typeof value === "number" && Math.abs(value - before) < 0.005) return "wie beim letzten Meeting";
  return `vorher ${euro(before)}`;
}

/**
 * Geld aus einem Eingabefeld: „1.234,56“, „1234,5“, „12.50“, „42 €“ → Zahl mit zwei Nachkommastellen. Leer → null, keine Zahl → NaN.
 * Ein Punkt mit genau drei Ziffern danach ist ein Tausenderpunkt („1.234“ = 1234), sonst ein Dezimalpunkt („12.50“).
 */
export function parseEuro(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input * 100) / 100 : Number.NaN;
  let text = input.replace(/[€\s\u00a0]/g, "").replace(/eur(o)?$/i, "");
  if (!text) return null;
  if (!/^-?[\d.,]+$/.test(text)) return Number.NaN;
  const lastComma = text.lastIndexOf(","); const lastDot = text.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : "."; const thousands = decimal === "," ? "." : ",";
    text = text.split(thousands).join(""); if (text.split(decimal).length > 2) return Number.NaN; text = text.replace(decimal, ".");
  } else if (lastComma >= 0) {
    const parts = text.split(","); text = parts.length === 2 ? `${parts[0]}.${parts[1]}` : parts.every((part, index) => index === 0 || part.length === 3) ? parts.join("") : "x";
  } else if (lastDot >= 0) {
    const parts = text.split("."); text = parts.length === 2 && parts[1].length !== 3 ? text : parts.every((part, index) => index === 0 || part.length === 3) ? parts.join("") : "x";
  }
  const value = Number(text);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : Number.NaN;
}

/** Eingaben prüfen: Tag des Meetings (nicht in der Zukunft), mindestens ein Wert, Zahlen 0 bis zur Grenze, Notiz gekürzt. */
export function cleanWeekInput(input: PartnerWeekInput, today: string): { ok: true; value: CleanWeekInput } | { ok: false; error: string } {
  const meetingDate = String(input.meetingDate ?? "").trim();
  if (!isDay(meetingDate)) return { ok: false, error: WEEK_TEXT.badDay };
  if (meetingDate > today) return { ok: false, error: WEEK_TEXT.future };
  if (meetingDate < FIRST_WEEK_DAY) return { ok: false, error: WEEK_TEXT.tooOld };
  const numbers: Array<[keyof Pick<CleanWeekInput, "cplPv" | "cplWp" | "revenue">, string, number]> = [["cplPv", "CPL Photovoltaik", MAX_CPL], ["cplWp", "CPL Wärmepumpe", MAX_CPL], ["revenue", "Umsatz", MAX_REVENUE]];
  const value: CleanWeekInput = { meetingDate, cplPv: null, cplWp: null, revenue: null, note: null, revenueFrom: null, revenueTo: null };
  for (const [key, label, max] of numbers) {
    const raw = input[key]; if (raw === null || raw === undefined) continue;
    const amount = parseEuro(raw); if (amount === null) continue;
    if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: WEEK_TEXT.badNumber(label) };
    if (amount > max) return { ok: false, error: WEEK_TEXT.tooBig(label) };
    value[key] = amount;
  }
  if (value.cplPv === null && value.cplWp === null && value.revenue === null) return { ok: false, error: WEEK_TEXT.needValue };
  const note = String(input.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_WEEK_NOTE); value.note = note || null;
  // v543: Zeitraum des Umsatzes – beide Tage oder keiner; nur mit Umsatz (ohne Umsatz hat er keine Bedeutung)
  const from = String(input.revenueFrom ?? "").trim(); const to = String(input.revenueTo ?? "").trim();
  if (value.revenue !== null && (from || to)) {
    if (!isDay(from) || !isDay(to)) return { ok: false, error: WEEK_TEXT.revenueBoth };
    if (from > to) return { ok: false, error: WEEK_TEXT.revenueOrder };
    if ((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000 >= MAX_REVENUE_DAYS) return { ok: false, error: WEEK_TEXT.revenueLong };
    value.revenueFrom = from; value.revenueTo = to;
  }
  return { ok: true, value };
}

/** Die neuesten zuerst; je Tag höchstens einer. */
export function sortWeeks<T extends { meetingDate: string; id: number }>(entries: T[]): T[] {
  return entries.slice().sort((a, b) => (a.meetingDate === b.meetingDate ? b.id - a.id : a.meetingDate < b.meetingDate ? 1 : -1));
}

/** v543: Zeitraum des Umsatzes in Worten – „01.12.–20.12.“ (im selben Jahr), über den Jahreswechsel mit Jahr („28.12.2026–03.01.2027“), ein Tag „20.12.2026“; ohne Zeitraum null. */
export function revenuePeriodText(from: string | null | undefined, to: string | null | undefined): string | null {
  if (!isDay(from) || !isDay(to)) return null;
  const [fy, fm, fd] = from.split("-"); const [ty, tm, td] = to.split("-");
  if (from === to) return `${fd}.${fm}.${fy}`;
  return fy === ty ? `${fd}.${fm}.–${td}.${tm}.` : `${fd}.${fm}.${fy}–${td}.${tm}.${ty}`;
}
