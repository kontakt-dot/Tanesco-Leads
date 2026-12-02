import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { deliveryChains, deliveryStops, memberships, orderOperationalConfigs, orders, users } from "../drizzle/schema";
import { memberLabel } from "../shared/member-label";
import type { Db } from "./lead-pipeline";

/**
 * v423 (Wunsch vom 02.12.: Bei „Lieferkette“ stand der Name der Person, der das Käufer-Konto gehört, statt des Firmennamens):
 * Ein Käufer heißt überall gleich – mit seinem Firmennamen (seit v418 in Leads, Export und Auswahl). Bis v422 übernahm die Bestellung beim
 * Wählen des Käufers den Namen der Person; daraus entstand Station 1 der Lieferkette, und Auslieferungen über die Kette trugen diesen Namen.
 */

/**
 * Der Firmenname des Käufer-Kontos – `null`, wenn das Konto hier kein Käufer ist oder keinen Firmennamen hat (dann bleibt der Name, den die
 * Bestellung mitbringt; das Formular setzt ihn seit v423 ebenfalls mit memberLabel).
 */
export async function buyerLabel(db: Db, tenantId: number, userId: number): Promise<string | null> {
  const row = (await db.select({ id: users.id, name: users.name, email: users.email, company: users.company, partnerType: memberships.partnerType }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(users.id, userId), eq(memberships.tenantId, tenantId))).limit(1))[0];
  return row && row.partnerType === "käufer" && row.company?.trim() ? memberLabel(row) : null;
}

/**
 * Bestehende Bestellungen und Stationen, die noch genau den Namen der Person tragen, bekommen den Firmennamen des Käufers. Nur der Name –
 * Käufer, Preis, Stationen und frühere Auslieferungen bleiben, wie sie sind. Läuft beim Start; hat ein Konto keinen Firmennamen oder heißt
 * die Bestellung schon anders, passiert nichts (es wird also nur einmal umbenannt).
 */
export async function alignBuyerNames(db: Db): Promise<{ orders: number; stops: number }> {
  const buyers = await db.select({ tenantId: memberships.tenantId, userId: users.id, name: users.name, email: users.email, company: users.company, partnerType: memberships.partnerType }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.partnerType, "käufer"), isNotNull(users.company)));
  let orderCount = 0; let stopCount = 0;
  for (const buyer of buyers) {
    const label = memberLabel({ id: buyer.userId, name: buyer.name, email: buyer.email, company: buyer.company, partnerType: buyer.partnerType });
    const person = (buyer.name ?? "").trim();
    if (!label || !person || person === label) continue;
    const orderIds = (await db.select({ orderId: orderOperationalConfigs.orderId }).from(orderOperationalConfigs).where(and(eq(orderOperationalConfigs.tenantId, buyer.tenantId), eq(orderOperationalConfigs.buyerUserId, buyer.userId)))).map((row) => row.orderId);
    if (orderIds.length) {
      const renamed = await db.update(orders).set({ buyerName: label }).where(and(eq(orders.tenantId, buyer.tenantId), inArray(orders.id, orderIds), eq(orders.buyerName, person)));
      orderCount += Number((renamed as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);
    }
    const chainIds = (await db.select({ id: deliveryChains.id }).from(deliveryChains).where(eq(deliveryChains.tenantId, buyer.tenantId))).map((row) => row.id);
    if (chainIds.length) {
      const renamed = await db.update(deliveryStops).set({ buyerName: label }).where(and(inArray(deliveryStops.chainId, chainIds), eq(deliveryStops.buyerUserId, buyer.userId), eq(deliveryStops.buyerName, person)));
      stopCount += Number((renamed as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);
    }
  }
  return { orders: orderCount, stops: stopCount };
}
