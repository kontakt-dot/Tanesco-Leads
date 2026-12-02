import { berlinBound, berlinDay, quickRange } from "./partner-report";

/**
 * Leadmenge einer Bestellung (v426, Wunsch vom 02.12.: „Bau hier wöchentliche, monatliche und einmalige Mengen ein – und wieder unbegrenzt“):
 *  - Einmalig: so viele Leads insgesamt – dann ist die Bestellung erfüllt (so war bis v425 jede Bestellung mit einer Zahl).
 *  - Täglich (v428): so viele Leads je Kalendertag (deutsche Zeit). Ist die Menge erreicht, nimmt die Bestellung bis Mitternacht keine Leads mehr.
 *  - Wöchentlich: so viele Leads je Woche (Montag bis Sonntag, deutsche Zeit). Ist die Menge erreicht, nimmt die Bestellung bis Montag keine Leads –
 *    dann läuft sie von selbst weiter. Sie wird nie „erfüllt“.
 *  - Monatlich: dasselbe je Kalendermonat.
 *  - Unbegrenzt: keine Menge (Leadmenge leer).
 * Je Kategorie (v428, Wunsch vom 02.12.: „die Menge pro Kategorie, die ausgewählt ist, z. B. 100 WP am Tag und 30 PV am Tag“): Statt einer Menge für alle
 * Kategorien der Bestellung bekommt jede Kategorie ihre eigene (gleicher Zeitraum). Eine Kategorie ohne Zahl hat keine Grenze. Gespeichert in
 * orderOperationalConfigs.categoryQuantities als { "<Kategorie>": Menge }; orders.quantity ist dann die Summe – nur wenn jede Kategorie eine Menge hat.
 * Gezählt wird wie bei „Bestellmenge erreicht“: angebotene und angenommene Lieferungen über die Bestellung – abgelehnte und reklamierte nicht.
 * Wochen und Monate wie bei den Kontingenten der Partner (shared/partner-report.ts quickRange, berlinBound). Server, Vorschau und Seiten rechnen hiermit.
 */
export type QuantityPeriod = "einmalig" | "tag" | "woche" | "monat";
export type QuantityMode = QuantityPeriod | "unbegrenzt";
export const QUANTITY_PERIODS = ["einmalig", "tag", "woche", "monat"] as const;
/** Was auf die Menge zählt (wie seit jeher bei „Bestellmenge erreicht“) */
export const QUANTITY_COUNTED_RESULTS = ["angeboten", "angenommen"] as const;
export const QUANTITY_MODES: Array<{ key: QuantityMode; label: string; unit: string; hint: string }> = [
  { key: "einmalig", label: "Einmalig", unit: "Leads insgesamt", hint: "Die Auslieferung endet, sobald so viele Leads geliefert sind." },
  { key: "tag", label: "Täglich", unit: "Leads am Tag", hint: "So viele Leads je Tag. Ist die Menge erreicht, pausiert die Auslieferung bis Mitternacht und läuft am nächsten Tag von selbst weiter." },
  { key: "woche", label: "Wöchentlich", unit: "Leads je Woche", hint: "So viele Leads je Woche (Montag bis Sonntag). Ist die Menge erreicht, pausiert die Auslieferung bis Montag und läuft dann von selbst weiter." },
  { key: "monat", label: "Monatlich", unit: "Leads je Monat", hint: "So viele Leads je Kalendermonat. Ist die Menge erreicht, pausiert die Auslieferung bis zum Monatsersten und läuft dann von selbst weiter." },
  { key: "unbegrenzt", label: "Unbegrenzt", unit: "", hint: "Keine Obergrenze – jeder passende Lead geht raus." },
];
export const readQuantityPeriod = (value: unknown): QuantityPeriod => (value === "tag" || value === "woche" || value === "monat" ? value : "einmalig");
/** Eine Bestellung ohne Menge ist unbegrenzt – egal, welcher Zeitraum gespeichert ist. Mit Mengen je Kategorie (v428) zählt der Zeitraum. */
export const quantityMode = (quantity: number | null | undefined, period: unknown, categoryQuantities?: unknown): QuantityMode => (readCategoryQuantities(categoryQuantities).length || (quantity && quantity > 0) ? readQuantityPeriod(period) : "unbegrenzt");
/** Einheit hinter der Zahl: „Leads am Tag“, „Leads je Woche“ … */
export const quantityUnit = (period: unknown) => QUANTITY_MODES.find((mode) => mode.key === readQuantityPeriod(period))!.unit;

/* ------------------------------------------------------------------ Mengen je Kategorie (v428) */

export type CategoryQuantity = { categoryId: number; amount: number };
/** Gespeicherte Mengen je Kategorie lesen ({ "12": 100 } oder [{ categoryId, amount }]) – nur Kategorien mit einer Menge ab 1, aufsteigend. */
export function readCategoryQuantities(value: unknown): CategoryQuantity[] {
  const entries: Array<[unknown, unknown]> = Array.isArray(value) ? value.map((item) => [item && typeof item === "object" ? (item as Record<string, unknown>).categoryId : null, item && typeof item === "object" ? (item as Record<string, unknown>).amount : null]) : value && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : [];
  const out = new Map<number, number>();
  for (const [id, raw] of entries) { const categoryId = Number(id); const amount = Math.floor(Number(raw)); if (Number.isInteger(categoryId) && categoryId > 0 && Number.isFinite(amount) && amount >= 1) out.set(categoryId, Math.min(amount, 100_000)); }
  return Array.from(out, ([categoryId, amount]) => ({ categoryId, amount })).sort((a, b) => a.categoryId - b.categoryId);
}
/** Zum Speichern: nur Kategorien der Bestellung mit einer Menge – keine übrig: null (eine Menge für alle bzw. unbegrenzt). */
export function storeCategoryQuantities(list: Array<{ categoryId: number; amount: number | null | undefined }> | null | undefined, categoryIds: number[]): Record<string, number> | null {
  const allowed = new Set(categoryIds); const kept = readCategoryQuantities((list ?? []).filter((item) => allowed.has(item.categoryId)));
  return kept.length ? Object.fromEntries(kept.map((item) => [String(item.categoryId), item.amount])) : null;
}
/** Menge einer Kategorie – null: keine eigene Menge (keine Grenze für diese Kategorie bzw. es gilt die Menge für alle). */
export const categoryAmount = (value: unknown, categoryId: number | null | undefined): number | null => readCategoryQuantities(value).find((item) => item.categoryId === categoryId)?.amount ?? null;
/** Summe für orders.quantity: nur, wenn jede Kategorie der Bestellung eine Menge hat – sonst null (mindestens eine Kategorie ohne Grenze). */
export function categoryQuantitySum(value: unknown, categoryIds: number[]): number | null {
  const list = readCategoryQuantities(value); if (!list.length || !categoryIds.length) return null;
  if (!categoryIds.every((id) => list.some((item) => item.categoryId === id))) return null;
  return list.filter((item) => categoryIds.includes(item.categoryId)).reduce((sum, item) => sum + item.amount, 0);
}

const dayMonth = (date: Date) => date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });
const count = (value: number) => value.toLocaleString("de-DE");

/** Der laufende Zeitraum einer Tages-, Wochen- oder Monatsmenge (deutsche Zeit, Sommer- und Winterzeit stimmen) – bei „einmalig“ keiner. `next`: Beginn des nächsten. */
export function quantityWindow(period: unknown, now: Date): { from: Date; until: Date; next: Date } | null {
  const key = readQuantityPeriod(period); if (key === "einmalig") return null;
  const range = quickRange(key === "tag" ? "today" : key === "woche" ? "week" : "month", berlinDay(now)); const until = berlinBound(range.to, true);
  return { from: berlinBound(range.from), until, next: new Date(until.getTime() + 1) };
}

/** Wie viele Lieferungen auf die Menge zählen: alle (einmalig) bzw. die im laufenden Zeitraum. `rows`: schon auf die gezählten Ergebnisse beschränkt. */
export function countTowardsQuantity(rows: Array<{ occurredAt: Date | string }>, period: unknown, now: Date): number {
  const window = quantityWindow(period, now); if (!window) return rows.length;
  const from = window.from.getTime(); return rows.filter((row) => new Date(row.occurredAt).getTime() >= from).length;
}
/** v428: dasselbe je Kategorie des Leads – { Kategorie: Anzahl } */
export function countByCategory(rows: Array<{ occurredAt: Date | string; categoryId: number | null | undefined }>, period: unknown, now: Date): Map<number, number> {
  const window = quantityWindow(period, now); const from = window ? window.from.getTime() : -Infinity; const out = new Map<number, number>();
  for (const row of rows) if (row.categoryId && new Date(row.occurredAt).getTime() >= from) out.set(row.categoryId, (out.get(row.categoryId) ?? 0) + 1);
  return out;
}

/** Wann eine Tages-, Wochen- bzw. Monatsmenge wieder Leads nimmt: „ab morgen“, „ab Montag, 07.12.“ bzw. „ab 01.01.“ */
export function quantityResume(period: unknown, now: Date): string {
  const key = readQuantityPeriod(period); const window = quantityWindow(key, now); if (!window) return "";
  return key === "tag" ? "ab morgen" : key === "woche" ? `ab Montag, ${dayMonth(window.next)}` : `ab ${dayMonth(window.next)}`;
}
const PERIOD_WORD: Record<Exclude<QuantityPeriod, "einmalig">, string> = { tag: "Tagesmenge", woche: "Wochenmenge", monat: "Monatsmenge" };

/** Der Grund, wenn die Menge erreicht ist – steht bei der Auslieferung („Auslieferung nicht möglich: …“) und im Lead-Log. `category`: Name, wenn es die Menge einer Kategorie ist. */
export function quantityReached(period: unknown, delivered: number, amount: number, now: Date, category?: string | null): string {
  const key = readQuantityPeriod(period); const of = category ? ` für ${category}` : "";
  if (key === "einmalig") return `Leadmenge${of} erreicht (${delivered}/${amount})`;
  return `${PERIOD_WORD[key]}${of} erreicht (${delivered}/${amount}) – ${quantityResume(key, now)} wieder`;
}

/** „30 Leads am Tag“, „50 Leads je Woche“, „120 Leads insgesamt“, „unbegrenzt“ – mit Mengen je Kategorie „Photovoltaik 30 · Wärmepumpe 100 am Tag“. */
export function quantityText(quantity: number | null | undefined, period: unknown, categoryQuantities?: unknown, categoryName?: (id: number) => string): string {
  const split = readCategoryQuantities(categoryQuantities);
  if (split.length) { const key = readQuantityPeriod(period); const tail = key === "einmalig" ? "insgesamt" : key === "tag" ? "am Tag" : key === "woche" ? "je Woche" : "je Monat"; return `${split.map((item) => `${categoryName ? categoryName(item.categoryId) : `#${item.categoryId}`} ${count(item.amount)}`).join(" · ")} ${tail}`; }
  const mode = quantityMode(quantity, period); if (mode === "unbegrenzt") return "unbegrenzt";
  const amount = Number(quantity); const word = amount === 1 ? "Lead" : "Leads";
  return mode === "einmalig" ? `${count(amount)} ${word} insgesamt` : mode === "tag" ? `${count(amount)} ${word} am Tag` : `${count(amount)} ${word} je ${mode === "woche" ? "Woche" : "Monat"}`;
}

export type OrderProgress = {
  mode: QuantityMode; amount: number | null;
  /** was auf die Menge zählt: insgesamt (einmalig, unbegrenzt) bzw. im laufenden Zeitraum */
  counted: number; share: number | null; remaining: number | null; reached: boolean;
  /** „heute“, „diese Woche“, „diesen Monat“ – leer bei einmalig und unbegrenzt */
  scope: string;
  /** der ganze Satz: „38 offen“, „38 offen bis Sonntag“, „Wochenmenge erreicht – ab Montag, 07.12. wieder“ – leer bei unbegrenzt (beim Drüberfahren) */
  foot: string;
  /** v427: was unter dem Balken passt – bei voller Menge „Voll – weiter ab Montag, 07.12.“ (der ganze Satz wurde in der Spalte abgeschnitten) */
  label: string;
  /** v428: Mengen je Kategorie – je Kategorie der Bestellung: eigene Menge (null = ohne Grenze), gezählt, voll */
  categories: Array<{ categoryId: number; amount: number | null; counted: number; reached: boolean }>;
};
/**
 * Lieferstand einer Bestellung für die Seiten (Bestellübersicht, Kunden, Käufer im Team). `periodDelivered`: gezählte Lieferungen im laufenden Zeitraum.
 * v428: Mit Mengen je Kategorie zusätzlich `categoryIds` (Kategorien der Bestellung) und `periodByCategory` ({ Kategorie: gezählt } – einmalig: insgesamt).
 */
export function orderProgress(input: { quantity: number | null | undefined; deliveredCount: number | null | undefined; quantityPeriod?: unknown; periodDelivered?: number | null; categoryQuantities?: unknown; categoryIds?: unknown; periodByCategory?: Record<string, number> | null }, now = new Date()): OrderProgress {
  const split = readCategoryQuantities(input.categoryQuantities);
  const mode = quantityMode(input.quantity, input.quantityPeriod, input.categoryQuantities); const total = Math.max(0, Number(input.deliveredCount) || 0);
  if (mode === "unbegrenzt") return { mode, amount: null, counted: total, share: null, remaining: null, reached: false, scope: "", foot: "", label: "", categories: [] };
  let counted = mode === "einmalig" ? total : Math.max(0, Number(input.periodDelivered) || 0);
  const scope = mode === "tag" ? "heute" : mode === "woche" ? "diese Woche" : mode === "monat" ? "diesen Monat" : "";
  const until = mode === "tag" ? "heute" : mode === "woche" ? "bis Sonntag" : mode === "monat" ? "bis Monatsende" : "";
  let amount: number | null; let remaining: number; let reached: boolean; let categories: OrderProgress["categories"] = [];
  if (split.length) {
    const ids = Array.isArray(input.categoryIds) ? Array.from(new Set(input.categoryIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))) : split.map((item) => item.categoryId);
    const byCategory = input.periodByCategory ?? {};
    categories = ids.map((categoryId) => { const own = split.find((item) => item.categoryId === categoryId)?.amount ?? null; const done = Math.max(0, Number(byCategory[String(categoryId)]) || 0); return { categoryId, amount: own, counted: done, reached: own !== null && done >= own }; });
    const capped = categories.filter((item) => item.amount !== null);
    amount = capped.length === categories.length ? capped.reduce((sum, item) => sum + item.amount!, 0) : null;
    remaining = capped.reduce((sum, item) => sum + Math.max(0, item.amount! - item.counted), 0);
    reached = capped.length === categories.length && capped.every((item) => item.reached);
    counted = categories.reduce((sum, item) => sum + item.counted, 0); // je Kategorie gezählt (wie bei der Auslieferung)
  } else {
    amount = Number(input.quantity); remaining = Math.max(0, amount - counted); reached = counted >= amount;
  }
  const share = amount ? Math.min(100, Math.round((counted / amount) * 100)) : null;
  const foot = mode === "einmalig" ? `${count(remaining)} offen` : reached ? `${PERIOD_WORD[mode]} erreicht – ${quantityResume(mode, now)} wieder` : `${count(remaining)} offen ${until}`;
  const label = mode !== "einmalig" && reached ? `Voll – weiter ${quantityResume(mode, now)}` : foot;
  return { mode, amount, counted, share, remaining, reached, scope, foot, label, categories };
}
