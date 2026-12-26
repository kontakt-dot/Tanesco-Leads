/**
 * v469 (Wunsch vom 09.12.: „Ich will, dass hier die Kunden zusammenstehen … sonst ist das schwer zu lesen, wenn da Kunden überall doppelt und
 * dreifach stehen“ und „Wir müssen das besser übersichtlich machen, dass man sieht, welche Kategorien zu welchen Kunden gehören“):
 * Die Zeilen der Auslieferungsverteilung je Kunde zusammengefasst – jeder Kunde steht einmal da, darunter seine Zeilen (Auslieferung, Lieferant,
 * Kategorie), dazu die Summe des Kunden. Reine Rechnung: Server, Vorschau und Oberfläche zählen damit gleich.
 */
export type OrderGroupFigures = { pushed: number; rejected: number; duplicates: number; accepted: number; claims: number; claimsOlder: number; cancelled: number; remaining: number; revenue: number };
export type OrderGroupRow = Omit<OrderGroupFigures, "duplicates"> & {
  key: string; orderId: number | null; buyerName: string; supplierName: string; categoryId: number | null; categoryName: string; /** davon Dubletten (fehlt bei älteren Antworten) */ duplicates?: number;
  /** v561: validiertes Geld der Plattform für die Leads dieser Zeile – nur bei Plattformen */ validated?: { amount: number; leads: number } | null;
};
export type OrderGroup<Row extends OrderGroupRow = OrderGroupRow> = {
  /** Schlüssel des Kunden: der Name, ohne Groß-/Kleinschreibung und Leerzeichen am Rand */ key: string;
  /** Name des Kunden, wie er in seiner stärksten Zeile steht */ buyerName: string;
  rows: Row[]; totals: OrderGroupFigures;
  /** Auslieferungen des Kunden (ohne „Manuell ausgeliefert“) */ orders: number; /** dazu: Gibt es Zeilen ohne Auslieferung? */ manual: boolean;
  suppliers: number; categories: number;
};

/** Derselbe Kunde? Verglichen wird der Name ohne Groß-/Kleinschreibung und ohne Leerzeichen am Rand. */
export const buyerGroupKey = (name: string | null | undefined): string => String(name ?? "").trim().toLowerCase();

const FIGURES = ["pushed", "rejected", "duplicates", "accepted", "claims", "claimsOlder", "cancelled", "remaining", "revenue"] as const;

/** v472: „Ausgeliefert“ steht vorn – danach wird auch sortiert: die meisten ausgelieferten Leads zuerst, dann gepusht, dann Reklamationen. */
const byDelivered = (a: Pick<OrderGroupFigures, "accepted" | "pushed" | "claims">, b: Pick<OrderGroupFigures, "accepted" | "pushed" | "claims">) => b.accepted - a.accepted || b.pushed - a.pushed || b.claims - a.claims;

/**
 * Zeilen je Kunde zusammenfassen. Kunden und ihre Zeilen stehen nach dem, was ankam: die meisten ausgelieferten Leads zuerst, dann gepusht, dann
 * Reklamationen, dann der Name (bis v471: meiste gepusht zuerst – seit v472 zeigt das Dashboard nur noch „Ausgeliefert“, wie oben in der Kachel).
 */
export function groupOrderRows<Row extends OrderGroupRow>(rows: readonly Row[], /** v536: feste Reihenfolge der Kategorien (PV, WP, …) – dann stehen die Zeilen eines Kunden danach, erst bei gleicher Kategorie nach Menge */ categoryRank?: (categoryId: number | null | undefined) => number): OrderGroup<Row>[] {
  const groups = new Map<string, OrderGroup<Row> & { orderIds: Set<number>; supplierNames: Set<string>; categoryKeys: Set<string> }>();
  for (const row of rows) {
    const key = buyerGroupKey(row.buyerName);
    let group = groups.get(key);
    if (!group) {
      group = { key, buyerName: row.buyerName, rows: [], totals: { pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0 }, orders: 0, manual: false, suppliers: 0, categories: 0, orderIds: new Set(), supplierNames: new Set(), categoryKeys: new Set() };
      groups.set(key, group);
    }
    group.rows.push(row);
    for (const figure of FIGURES) group.totals[figure] += Number(row[figure] ?? 0) || 0;
    if (row.orderId) group.orderIds.add(row.orderId); else group.manual = true;
    group.supplierNames.add(row.supplierName); group.categoryKeys.add(String(row.categoryId ?? row.categoryName));
  }
  return Array.from(groups.values())
    .map(({ orderIds, supplierNames, categoryKeys, ...group }) => ({ ...group, rows: group.rows.map((row, index) => ({ row, index })).sort((a, b) => (categoryRank ? categoryRank(a.row.categoryId) - categoryRank(b.row.categoryId) : 0) || byDelivered(a.row, b.row) || a.index - b.index).map((item) => item.row), totals: { ...group.totals, revenue: Math.round(group.totals.revenue * 100) / 100 }, orders: orderIds.size, suppliers: supplierNames.size, categories: categoryKeys.size }))
    .sort((a, b) => byDelivered(a.totals, b.totals) || a.buyerName.localeCompare(b.buyerName, "de"));
}

const words = (count: number, one: string, many: string) => `${count.toLocaleString("de-DE")} ${count === 1 ? one : many}`;

/** Unter dem Namen eines Kunden mit mehreren Zeilen: „Summe aus 3 Zeilen“. */
export const orderGroupLine = (group: Pick<OrderGroup, "rows">): string => `Summe aus ${words(group.rows.length, "Zeile", "Zeilen")}`;

/** Daneben in Worten, was zusammengezählt ist: „2 Lieferanten · 2 Sparten“ (kurz – die Zeile steht unter dem Namen des Kunden). */
export function orderGroupParts(group: Pick<OrderGroup, "suppliers" | "categories">): string {
  return `${words(group.suppliers, "Lieferant", "Lieferanten")} · ${words(group.categories, "Kategorie", "Kategorien")}`;
}

/**
 * Wie viele Kunden die Tabelle zeigt: höchstens `limit` – ein Kunde steht immer ganz da (alle seine Zeilen), nie halb.
 */
export function shownOrderGroups<Group extends { rows: unknown[] }>(groups: readonly Group[], limit: number, all = false): Group[] {
  return all ? [...groups] : groups.slice(0, Math.max(1, limit));
}
