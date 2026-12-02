import { berlinBound, berlinDay, quickRange } from "./partner-report";

/**
 * Leadmenge einer Bestellung (v426, Wunsch vom 02.12.: „Bau hier wöchentliche, monatliche und einmalige Mengen ein – und wieder unbegrenzt“):
 *  - Einmalig: so viele Leads insgesamt – dann ist die Bestellung erfüllt (so war bis v425 jede Bestellung mit einer Zahl).
 *  - Wöchentlich: so viele Leads je Woche (Montag bis Sonntag, deutsche Zeit). Ist die Menge erreicht, nimmt die Bestellung bis Montag keine Leads –
 *    dann läuft sie von selbst weiter. Sie wird nie „erfüllt“.
 *  - Monatlich: dasselbe je Kalendermonat.
 *  - Unbegrenzt: keine Menge (Leadmenge leer).
 * Gezählt wird wie bei „Bestellmenge erreicht“: angebotene und angenommene Lieferungen über die Bestellung – abgelehnte und reklamierte nicht.
 * Wochen und Monate wie bei den Kontingenten der Partner (shared/partner-report.ts quickRange, berlinBound). Server, Vorschau und Seiten rechnen hiermit.
 */
export type QuantityPeriod = "einmalig" | "woche" | "monat";
export type QuantityMode = QuantityPeriod | "unbegrenzt";
export const QUANTITY_PERIODS = ["einmalig", "woche", "monat"] as const;
/** Was auf die Menge zählt (wie seit jeher bei „Bestellmenge erreicht“) */
export const QUANTITY_COUNTED_RESULTS = ["angeboten", "angenommen"] as const;
export const QUANTITY_MODES: Array<{ key: QuantityMode; label: string; unit: string; hint: string }> = [
  { key: "einmalig", label: "Einmalig", unit: "Leads insgesamt", hint: "Die Bestellung endet, sobald so viele Leads geliefert sind." },
  { key: "woche", label: "Wöchentlich", unit: "Leads je Woche", hint: "So viele Leads je Woche (Montag bis Sonntag). Ist die Menge erreicht, pausiert die Bestellung bis Montag und läuft dann von selbst weiter." },
  { key: "monat", label: "Monatlich", unit: "Leads je Monat", hint: "So viele Leads je Kalendermonat. Ist die Menge erreicht, pausiert die Bestellung bis zum Monatsersten und läuft dann von selbst weiter." },
  { key: "unbegrenzt", label: "Unbegrenzt", unit: "", hint: "Keine Obergrenze – jeder passende Lead geht raus." },
];
export const readQuantityPeriod = (value: unknown): QuantityPeriod => (value === "woche" || value === "monat" ? value : "einmalig");
/** Eine Bestellung ohne Menge ist unbegrenzt – egal, welcher Zeitraum gespeichert ist. */
export const quantityMode = (quantity: number | null | undefined, period: unknown): QuantityMode => (quantity && quantity > 0 ? readQuantityPeriod(period) : "unbegrenzt");

const dayMonth = (date: Date) => date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });
const count = (value: number) => value.toLocaleString("de-DE");

/** Der laufende Zeitraum einer Wochen- oder Monatsmenge (deutsche Zeit, Sommer- und Winterzeit stimmen) – bei „einmalig“ keiner. `next`: Beginn des nächsten. */
export function quantityWindow(period: unknown, now: Date): { from: Date; until: Date; next: Date } | null {
  const key = readQuantityPeriod(period); if (key === "einmalig") return null;
  const range = quickRange(key === "woche" ? "week" : "month", berlinDay(now)); const until = berlinBound(range.to, true);
  return { from: berlinBound(range.from), until, next: new Date(until.getTime() + 1) };
}

/** Wie viele Lieferungen auf die Menge zählen: alle (einmalig) bzw. die im laufenden Zeitraum. `rows`: schon auf die gezählten Ergebnisse beschränkt. */
export function countTowardsQuantity(rows: Array<{ occurredAt: Date | string }>, period: unknown, now: Date): number {
  const window = quantityWindow(period, now); if (!window) return rows.length;
  const from = window.from.getTime(); return rows.filter((row) => new Date(row.occurredAt).getTime() >= from).length;
}

/** Wann eine Wochen- bzw. Monatsmenge wieder Leads nimmt: „ab Montag, 07.12.“ bzw. „ab 01.01.“ */
export function quantityResume(period: unknown, now: Date): string {
  const key = readQuantityPeriod(period); const window = quantityWindow(key, now); if (!window) return "";
  return key === "woche" ? `ab Montag, ${dayMonth(window.next)}` : `ab ${dayMonth(window.next)}`;
}

/** Der Grund, wenn die Menge erreicht ist – steht bei der Auslieferung („Auslieferung nicht möglich: …“) und im Lead-Log. */
export function quantityReached(period: unknown, delivered: number, amount: number, now: Date): string {
  const key = readQuantityPeriod(period);
  if (key === "einmalig") return `Bestellmenge erreicht (${delivered}/${amount})`;
  return `${key === "woche" ? "Wochenmenge" : "Monatsmenge"} erreicht (${delivered}/${amount}) – ${quantityResume(key, now)} wieder`;
}

/** „50 Leads je Woche“, „120 Leads insgesamt“, „unbegrenzt“ */
export function quantityText(quantity: number | null | undefined, period: unknown): string {
  const mode = quantityMode(quantity, period); if (mode === "unbegrenzt") return "unbegrenzt";
  const amount = Number(quantity); const word = amount === 1 ? "Lead" : "Leads";
  return mode === "einmalig" ? `${count(amount)} ${word} insgesamt` : `${count(amount)} ${word} je ${mode === "woche" ? "Woche" : "Monat"}`;
}

export type OrderProgress = {
  mode: QuantityMode; amount: number | null;
  /** was auf die Menge zählt: insgesamt (einmalig, unbegrenzt) bzw. im laufenden Zeitraum */
  counted: number; share: number | null; remaining: number | null; reached: boolean;
  /** „diese Woche“, „diesen Monat“ – leer bei einmalig und unbegrenzt */
  scope: string;
  /** der ganze Satz: „38 offen“, „38 offen bis Sonntag“, „Wochenmenge erreicht – ab Montag, 07.12. wieder“ – leer bei unbegrenzt (beim Drüberfahren) */
  foot: string;
  /** v427: was unter dem Balken passt – bei voller Wochen- oder Monatsmenge „Voll – weiter ab Montag, 07.12.“ (der ganze Satz wurde in der Spalte abgeschnitten) */
  label: string;
};
/** Lieferstand einer Bestellung für die Seiten (Bestellübersicht, Kunden, Käufer im Team). `periodDelivered`: gezählte Lieferungen im laufenden Zeitraum. */
export function orderProgress(input: { quantity: number | null | undefined; deliveredCount: number | null | undefined; quantityPeriod?: unknown; periodDelivered?: number | null }, now = new Date()): OrderProgress {
  const mode = quantityMode(input.quantity, input.quantityPeriod); const total = Math.max(0, Number(input.deliveredCount) || 0);
  if (mode === "unbegrenzt") return { mode, amount: null, counted: total, share: null, remaining: null, reached: false, scope: "", foot: "", label: "" };
  const amount = Number(input.quantity); const counted = mode === "einmalig" ? total : Math.max(0, Number(input.periodDelivered) || 0);
  const share = Math.min(100, Math.round((counted / amount) * 100)); const remaining = Math.max(0, amount - counted); const reached = counted >= amount;
  const scope = mode === "woche" ? "diese Woche" : mode === "monat" ? "diesen Monat" : "";
  const foot = mode === "einmalig" ? `${count(remaining)} offen` : reached ? `${mode === "woche" ? "Wochenmenge" : "Monatsmenge"} erreicht – ${quantityResume(mode, now)} wieder` : `${count(remaining)} offen ${mode === "woche" ? "bis Sonntag" : "bis Monatsende"}`;
  const label = mode !== "einmalig" && reached ? `Voll – weiter ${quantityResume(mode, now)}` : foot;
  return { mode, amount, counted, share, remaining, reached, scope, foot, label };
}
