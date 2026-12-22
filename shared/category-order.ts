/**
 * v536 (Wunsch vom 21.12., 20:13: „Außerdem möchte ich noch, dass die Reihenfolge der Lead-Kategorien immer die gleiche ist, weil jetzt gerade ist es ja so,
 * dass die Lead-Kategorie, die am meisten ausgeliefert hat, oben steht und dann abfallend … Das möchte ich so nicht haben. Ich will Stand jetzt Photovoltaik
 * zuerst und Wärmepumpe als zweites und diese Logik und Ordnung soll immer beim Dashboard erhalten bleiben“): feste Reihenfolge der Lead-Kategorien im
 * Dashboard – Photovoltaik zuerst, Wärmepumpe als zweites, danach die übrigen in der Reihenfolge der Liste „Lead-Kategorien“. Nie nach Menge.
 * Erkannt wird Photovoltaik am Kürzel („PV…“) oder am Namen („Photovoltaik …“, „PV …“), Wärmepumpe ebenso („WP…“, „Wärmepumpe …“) – auch mehrere Kategorien
 * je Sparte; untereinander wie in der Liste.
 */
export type OrderedCategory = { id: number; name: string; shortcode?: string | null };

const isPv = (category: Pick<OrderedCategory, "name" | "shortcode">) => /^pv/i.test((category.shortcode ?? "").trim()) || /photovoltaik|^pv\b/i.test(category.name.trim());
const isWp = (category: Pick<OrderedCategory, "name" | "shortcode">) => /^wp/i.test((category.shortcode ?? "").trim()) || /w(ä|ae)rmepumpe|^wp\b/i.test(category.name.trim());
/**
 * v538 (Kombi-Leads, Wunsch vom 22.12.): Die Kategorie „Kombi-Leads“ (PV + Wärmepumpe) steht als drittes – nach Photovoltaik und Wärmepumpe.
 * Erkannt am Wort „Kombi“ in Name oder Kürzel. In diese Kategorie kommen Leads nur als Kopie eines PV-Leads (shared/kombi-leads.ts), nie direkt
 * aus einem Gespräch oder vom Dialer.
 */
export const isKombiCategory = (category: Pick<OrderedCategory, "name"> & { shortcode?: string | null }): boolean => /kombi/i.test(`${category.name ?? ""} ${category.shortcode ?? ""}`);
const STEP = 100_000;
/** Stufe einer Kategorie: 0 Photovoltaik, 1 Wärmepumpe, 2 Kombi-Leads (seit v538), 3 alle übrigen. */
export const categoryTier = (category: Pick<OrderedCategory, "name" | "shortcode">): number => (isKombiCategory(category) ? 2 : isPv(category) ? 0 : isWp(category) ? 1 : 3);
export const CATEGORY_ORDER_TEXT = "Photovoltaik zuerst, Wärmepumpe als zweites, dann die Kombi-Leads, danach die übrigen wie unter „Lead-Kategorien“";

/** Rang je Kategorie (kleiner = weiter vorn). Unbekannte Kategorien und „ohne Kategorie“ stehen am Ende. */
export function categoryRanker(categories: readonly OrderedCategory[]): (categoryId: number | null | undefined) => number {
  const rank = new Map<number, number>();
  categories.forEach((category, index) => { if (!rank.has(category.id)) rank.set(category.id, categoryTier(category) * STEP + index); });
  return (categoryId) => (typeof categoryId === "number" && rank.has(categoryId) ? rank.get(categoryId)! : Number.MAX_SAFE_INTEGER);
}
/** Dasselbe für Listen, die nur den Namen kennen (Karten unter „Plattformen“): erst über die Liste, sonst am Namen selbst. */
export function categoryNameRanker(categories: readonly OrderedCategory[]): (name: string | null | undefined) => number {
  const byName = new Map<string, number>(); const byId = categoryRanker(categories);
  for (const category of categories) { const key = category.name.trim().toLowerCase(); if (key && !byName.has(key)) byName.set(key, byId(category.id)); }
  return (name) => { const key = String(name ?? "").trim().toLowerCase(); if (!key) return Number.MAX_SAFE_INTEGER; return byName.get(key) ?? categoryTier({ name: key, shortcode: null }) * STEP + STEP - 1; };
}
/** Stabil sortieren: zuerst nach der festen Reihenfolge, bei gleicher Kategorie bleibt die bisherige Reihenfolge. */
export function byCategoryOrder<T>(items: readonly T[], rankOf: (item: T) => number): T[] {
  return items.map((item, index) => ({ item, index, rank: rankOf(item) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.item);
}
