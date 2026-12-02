import { and, eq, gte, inArray } from "drizzle-orm";
import { leadDeliveries, leads } from "../drizzle/schema";
import { QUANTITY_COUNTED_RESULTS, countByCategory, quantityWindow, readCategoryQuantities, readQuantityPeriod } from "../shared/order-quantity";
import type { Db } from "./lead-pipeline";

/**
 * v426: Lieferungen je Bestellung im laufenden Zeitraum ihrer Leadmenge (Tag – seit v428 –, Woche oder Monat, deutsche Zeit) – für die Bestellübersicht,
 * die Bestellungen eines Käufers und den Kundenbereich („12 von 50 diese Woche“). Gezählt wird, was auch bei der Auslieferung auf die Menge zählt (angeboten, angenommen).
 * Bestellungen mit einmaliger oder ohne Menge fehlen in der Antwort – dort zählt `orders.deliveredCount`.
 */
export async function deliveredThisPeriod(db: Db, tenantId: number, rows: Array<{ orderId: number; quantityPeriod: unknown }>, now = new Date()): Promise<Map<number, number>> {
  const windows = new Map<number, { from: Date }>();
  for (const row of rows) { if (readQuantityPeriod(row.quantityPeriod) === "einmalig") continue; const window = quantityWindow(row.quantityPeriod, now); if (window) windows.set(row.orderId, window); }
  const out = new Map<number, number>(Array.from(windows.keys()).map((orderId) => [orderId, 0]));
  if (!windows.size) return out;
  const earliest = new Date(Math.min(...Array.from(windows.values()).map((window) => window.from.getTime())));
  const deliveries = await db.select({ orderId: leadDeliveries.orderId, occurredAt: leadDeliveries.occurredAt }).from(leadDeliveries)
    .where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.orderId, Array.from(windows.keys())), inArray(leadDeliveries.result, [...QUANTITY_COUNTED_RESULTS]), gte(leadDeliveries.occurredAt, earliest)));
  for (const row of deliveries) { const window = row.orderId ? windows.get(row.orderId) : undefined; if (window && new Date(row.occurredAt).getTime() >= window.from.getTime()) out.set(row.orderId!, (out.get(row.orderId!) ?? 0) + 1); }
  return out;
}

/**
 * v428: Wie deliveredThisPeriod – dazu je Kategorie des Leads, für Bestellungen mit Mengen je Kategorie („PV 12/30 · WP 80/100 heute“).
 * `total`: gezählt im laufenden Zeitraum (null bei einmaliger Menge ohne Mengen je Kategorie – dort zählt orders.deliveredCount);
 * `byCategory`: { Kategorie: gezählt } – bei einmaliger Menge insgesamt, sonst im laufenden Zeitraum. Nur für Bestellungen mit Zeitraum oder Mengen je Kategorie.
 */
export async function orderPeriodCounts(db: Db, tenantId: number, rows: Array<{ orderId: number; quantityPeriod: unknown; categoryQuantities?: unknown }>, now = new Date()): Promise<Map<number, { total: number | null; byCategory: Record<string, number> }>> {
  const wanted = rows.filter((row) => readQuantityPeriod(row.quantityPeriod) !== "einmalig" || readCategoryQuantities(row.categoryQuantities).length);
  const out = new Map<number, { total: number | null; byCategory: Record<string, number> }>();
  if (!wanted.length) return out;
  const windows = new Map(wanted.map((row) => [row.orderId, quantityWindow(row.quantityPeriod, now)]));
  const allTime = Array.from(windows.values()).some((window) => !window); // einmalige Menge je Kategorie: alle Lieferungen
  const earliest = allTime ? null : new Date(Math.min(...Array.from(windows.values()).map((window) => window!.from.getTime())));
  const deliveries = await db.select({ orderId: leadDeliveries.orderId, occurredAt: leadDeliveries.occurredAt, categoryId: leads.categoryId }).from(leadDeliveries).innerJoin(leads, eq(leads.id, leadDeliveries.leadId))
    .where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.orderId, wanted.map((row) => row.orderId)), inArray(leadDeliveries.result, [...QUANTITY_COUNTED_RESULTS]), ...(earliest ? [gte(leadDeliveries.occurredAt, earliest)] : [])));
  for (const row of wanted) {
    const own = deliveries.filter((item) => item.orderId === row.orderId); const window = windows.get(row.orderId);
    const total = window ? own.filter((item) => new Date(item.occurredAt).getTime() >= window.from.getTime()).length : null;
    out.set(row.orderId, { total, byCategory: Object.fromEntries(Array.from(countByCategory(own, row.quantityPeriod, now), ([categoryId, value]) => [String(categoryId), value])) });
  }
  return out;
}
