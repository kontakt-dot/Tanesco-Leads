import { barRange, customRangePreset, toDateInput, type DashboardPeriod, type DashboardRange, type OpenDays } from "@/lib/dashboardPeriod";
import type { CallRange } from "../../../shared/call-overview";
import { shiftDay, type CallPeriodKey } from "../../../shared/call-period";

/**
 * v429 (Wunsch vom 02.12.: „bau hier den Filter ein wie beim Dashboard mit Zeitraum und Lead-Kategorien – 1 zu 1 gleich“):
 * Die Gespräche (Liste und Bestenliste) zeigen dieselbe Filterleiste wie das Dashboard. Die Leiste rechnet in den Zeiträumen
 * des Dashboards („Letzte 7 Tage“, „Erstellt ab …“, „Erstellt zwischen …“, seit v495 „Einzelner Tag …“) – der Server der Gespräche in seinen eigenen
 * (Kurzwahl oder deutsche Tage von/bis, bis einschließlich). Hier wird übersetzt, in beide Richtungen.
 */
export type CallBar = { period: DashboardPeriod; custom: { from: string; to: string }; open: OpenDays };
/** Start wie im Dashboard: eigener Zeitraum = die letzten 7 Tage, „Erstellt ab/vor“ = der Erste dieses Monats – so stehen beim Umschalten sofort Zahlen da. */
export const callBarStart = (period: DashboardPeriod, now = new Date()): CallBar => { const first = toDateInput(new Date(now.getFullYear(), now.getMonth(), 1)); return { period, custom: customRangePreset("last7", now), open: { since: first, before: first, day: toDateInput(now) } }; }; // v495: „Einzelner Tag“ startet mit heute

const TO_CALL: Partial<Record<DashboardPeriod, CallPeriodKey>> = { today: "heute", yesterday: "gestern", last_7: "7", last_30: "30", week: "woche", last_week: "letzte_woche", last_two_weeks: "letzte_2_wochen", month: "monat", last_month: "letzter_monat", all: "alle" };
const FROM_CALL = new Map<CallPeriodKey, DashboardPeriod>(Object.entries(TO_CALL).map(([period, key]) => [key as CallPeriodKey, period as DashboardPeriod]));

/** Zeitraum der Leiste – genau wie im Dashboard (für Anzeige, „n Tage“ und „Bitte Tag wählen“). */
export function callBarRange(bar: CallBar, now = new Date()): DashboardRange {
  return barRange(bar.period, bar.custom, bar.open, now);
}

/**
 * Was die Gespräche daraus machen. Ein Zeitraum, der noch nicht vollständig gewählt ist (Tag fehlt, Bis vor Von), filtert nicht –
 * die Liste zeigt dann alles, bis der Tag gewählt ist. „Erstellt vor 10.12.“ heißt: bis einschließlich 09.12.
 */
export function callRangeOfBar(bar: CallBar, now = new Date()): CallRange {
  const valid = callBarRange(bar, now).valid; const none: CallRange = { period: "alle", from: "", to: "" };
  if (bar.period === "custom") return valid ? { period: "alle", from: bar.custom.from, to: bar.custom.to, open: "zwischen" } : none;
  if (bar.period === "day") return valid ? { period: "alle", from: bar.open.day, to: bar.open.day, open: "zwischen" } : none; // v495: ein Tag = von diesem Tag bis zu diesem Tag
  if (bar.period === "since") return valid ? { period: "alle", from: bar.open.since, to: "", open: "ab" } : none;
  if (bar.period === "before") return valid ? { period: "alle", from: "", to: shiftDay(bar.open.before, -1), open: "vor" } : none;
  return { period: TO_CALL[bar.period] ?? "alle", from: "", to: "" };
}

/** Umgekehrt: Zeitraum der Gespräche → Leiste (die Bestenliste öffnet die Liste mit ihrem Zeitraum). */
export function callBarOfRange(range: CallRange): CallBar {
  const base = callBarStart("all");
  if (range.from && range.to && range.from === range.to) return { ...base, period: "day", open: { ...base.open, day: range.from } }; // v495
  if (range.from && range.to) return { ...base, period: "custom", custom: { from: range.from, to: range.to } };
  if (range.from) return { ...base, period: "since", open: { ...base.open, since: range.from } };
  if (range.to) return { ...base, period: "before", open: { ...base.open, before: shiftDay(range.to, 1) } };
  return { ...base, period: FROM_CALL.get(range.period) ?? "all" };
}

/** Beschriftungen der Felder (für Vorlesen und Tests) – wie im Dashboard, mit „Gespräche“ statt „Dashboard“. */
export const CALL_BAR_LABELS = { period: "Gespräche-Zeitraum", customFrom: "Gespräche-Zeitraum von", customTo: "Gespräche-Zeitraum bis", since: "Gespräche: ab Tag", before: "Gespräche: vor Tag", day: "Gespräche: einzelner Tag" };
/** v466 (Wunsch vom 09.12.: „benenne Sparte um zu Kategorie“): In den Gesprächen heißt das Feld „Kategorie“ – so wie die Lead-Kategorie am Gespräch. */
export const CALL_BAR_CATEGORY = { caption: "Kategorie", words: { all: "Alle Kategorien", choose: "Kategorien wählen", many: "Kategorien", picked: "Gewählte Kategorien" } };
