/**
 * v432: Kunden-Filter des Dashboards – welche Firmenkunden und Plattformen es gibt und ob eine Auslieferung zur Wahl gehört.
 * Die Rechnung steht in shared/customer-scope.ts (dieselbe für die Vorschau); hier werden nur die Zeilen geladen – kurz gemerkt, weil jede
 * Kachel des Dashboards dieselbe Liste braucht.
 */
import { and, eq } from "drizzle-orm";
import { deliveryStops, leadDeliveries, memberships, orderOperationalConfigs, orders, users } from "../drizzle/schema";
import { accountBuyer, customerMatcher, customerOptions, isPlatformCustomer, type CustomerKind, type CustomerMatcher, type CustomerOption, type CustomerScope, type PlatformIdentity } from "../shared/customer-scope";
import { platformIdentityOf } from "../shared/partner-report";
import { loadReportRows } from "./partner-report";
import type { Db } from "./lead-pipeline";

export type CustomerContext = { options: CustomerOption[]; platforms: PlatformIdentity; accounts: Array<{ id: number; buyerUserId: number | null; buyerName: string | null; providerName: string }>; /** v434: was die Erkennung ohne eigene Wahl sagt (für „Automatisch – …“ unter Kunden) */ autoPlatforms: PlatformIdentity };
/** Platzhalter einer Bestellung ohne Käufer – kein Kunde */
export const NO_BUYER_YET = "noch nicht gewählt";
const cache = new Map<number, { at: number; value: CustomerContext }>();
/** Lädt gerade jemand die Liste? Dann warten alle Kacheln auf dieselbe Abfrage (beim Öffnen des Dashboards kommen sie gleichzeitig). */
const loading = new Map<number, Promise<CustomerContext>>();
export const forgetCustomerContext = (tenantId?: number) => { if (tenantId === undefined) { cache.clear(); loading.clear(); } else { cache.delete(tenantId); loading.delete(tenantId); } };

export async function customerContext(db: Db, tenantId: number): Promise<CustomerContext> {
  const cached = cache.get(tenantId);
  if (cached && Date.now() - cached.at < 15_000) return cached.value;
  const running = loading.get(tenantId); if (running) return running;
  const work = loadCustomerContext(db, tenantId).finally(() => { if (loading.get(tenantId) === work) loading.delete(tenantId); });
  loading.set(tenantId, work);
  return work;
}

async function loadCustomerContext(db: Db, tenantId: number): Promise<CustomerContext> {
  const [report, deliveryRows, orderRows, buyerRows] = await Promise.all([
    loadReportRows(db, tenantId),
    db.selectDistinct({ buyerName: leadDeliveries.buyerName, stopBuyerUserId: deliveryStops.buyerUserId, orderBuyerUserId: orderOperationalConfigs.buyerUserId }).from(leadDeliveries).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId)).where(eq(leadDeliveries.tenantId, tenantId)),
    db.select({ buyerName: orders.buyerName, buyerUserId: orderOperationalConfigs.buyerUserId }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(eq(orders.tenantId, tenantId)),
    db.select({ userId: memberships.userId, status: memberships.status, name: users.name, company: users.company, email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer"))),
  ]);
  const identity = platformIdentityOf(report); // seit v434 mit der eigenen Wahl unter Kunden („Art des Kunden“)
  const auto = platformIdentityOf({ accounts: report.accounts, deliveries: report.deliveries });
  const options = customerOptions({
    platforms: identity, platformAccounts: identity.accounts,
    deliveries: deliveryRows.map((row) => ({ buyerName: row.buyerName, buyerUserId: row.stopBuyerUserId ?? row.orderBuyerUserId ?? null })),
    orders: orderRows.map((row) => ({ buyerName: (row.buyerName ?? "").trim().toLowerCase() === NO_BUYER_YET ? null : row.buyerName, buyerUserId: row.buyerUserId ?? null })),
    buyers: buyerRows.map((row) => ({ userId: row.userId, name: row.name || row.email, company: row.company, active: row.status === "aktiv" })),
  });
  const value: CustomerContext = { options, platforms: { buyerUserIds: identity.buyerUserIds, buyerNames: identity.buyerNames }, accounts: identity.accounts, autoPlatforms: { buyerUserIds: auto.buyerUserIds, buyerNames: auto.buyerNames } };
  cache.set(tenantId, { at: Date.now(), value });
  return value;
}

/**
 * v434: Art eines Käufers – `auto`: was die Erkennung sagt (Plattform = Partnerkonto mit Rückmeldung oder ihr Name), `kind`: was gilt
 * (die eigene Wahl unter Kunden, sonst die Erkennung). Dieselbe Liste wie im Dashboard.
 */
export async function customerKindOf(db: Db, tenantId: number, buyer: { userId: number; name: string | null; company: string | null }): Promise<{ auto: CustomerKind; kind: CustomerKind }> {
  const context = await customerContext(db, tenantId);
  return { auto: isPlatformCustomer(context.autoPlatforms, buyer.userId, buyer.company, buyer.name) ? "plattform" : "firma", kind: isPlatformCustomer(context.platforms, buyer.userId, buyer.company, buyer.name) ? "plattform" : "firma" };
}

/** Filter für eine Abfrage des Dashboards: `match` ist null, wenn alle Kunden zählen. `accountIds`: die gewählten Plattform-Konten (für ihr Geld). */
export async function customerFilterFor(db: Db, tenantId: number, scope: CustomerScope | null | undefined): Promise<{ match: CustomerMatcher | null; context: CustomerContext | null; accountIds: number[] | null }> {
  if (!scope) return { match: null, context: null, accountIds: null };
  const context = await customerContext(db, tenantId);
  const match = customerMatcher(scope, context.options, context.platforms);
  if (!match) return { match: null, context, accountIds: null };
  return { match, context, accountIds: context.accounts.filter((account) => match(accountBuyer(account))).map((account) => account.id) };
}
