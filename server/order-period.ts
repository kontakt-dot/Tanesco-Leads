import { and, eq, gte, inArray } from "drizzle-orm";
import { leadDeliveries } from "../drizzle/schema";
import { QUANTITY_COUNTED_RESULTS, quantityWindow, readQuantityPeriod } from "../shared/order-quantity";
import type { Db } from "./lead-pipeline";

/**
 * v426: Lieferungen je Bestellung im laufenden Zeitraum ihrer Leadmenge (Woche oder Monat, deutsche Zeit) – für die Bestellübersicht, die Bestellungen
 * eines Käufers und den Kundenbereich („12 von 50 diese Woche“). Gezählt wird, was auch bei der Auslieferung auf die Menge zählt (angeboten, angenommen).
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
