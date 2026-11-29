/**
 * Produkte und Lead-Shop (Version 396).
 *
 * Admin: Produkte anlegen, bearbeiten, duplizieren, (de)aktivieren, löschen (nur ohne Buchungen), Käufer freischalten, Buchungen freigeben.
 * Käufer: im Shop die freigeschalteten, aktiven Produkte sehen, Menge/Gebiet/Zahlungsart wählen und verbindlich buchen.
 * Aus einer Buchung wird eine Bestellung (Liefergebiet als PLZ-Liste, Station 1 der Lieferkette). Pakete bekommen sofort ihre Rechnung
 * (mit Guthaben bezahlt oder offen), „je Lead“ rechnet der Abrechnungslauf ab – oder, seit Version 397, die Software selbst jede Woche bzw.
 * alle zwei Wochen (Zahlungsrhythmus, den der Käufer beim Buchen wählt). Gerechnet wird in shared/shop.ts.
 */
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { balanceTransactions, invoices, leadCategories, memberOperationalSettings, memberships, orderEvents, orderOperationalConfigs, orders, productBuyers, products, shopOrders, tenantSettings, users } from "../drizzle/schema";
import { BILLING_INTERVAL_WORD, geoDeliveryFilter, geoLabel, normalizeIntervals, normalizeZones, paymentOptions, shopOrderState, shopQuote, validateProduct, type BillingInterval, type GeoChoice, type GeoPrice, type GeoScope, type PaymentMethod, type ShopProductInput } from "../shared/shop";
import { billingLines, lastRhythmPeriod, money as moneyOf, periodLabel, rhythmPeriodOf } from "../shared/invoices";
import type { PlaceLookup } from "../shared/territories";
import * as activity from "./activity";
import * as invoicing from "./invoicing";
import { syncOrderChains, type Db } from "./lead-pipeline";

type ProductRow = typeof products.$inferSelect;
type ShopRow = typeof shopOrders.$inferSelect;
const fail = (message: string): never => { throw new Error(message); };
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const euro = (value: number) => `${value.toFixed(2).replace(".", ",")} €`;
const affected = (result: unknown) => Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);
const asList = <T>(value: unknown): T[] => { if (Array.isArray(value)) return value as T[]; if (typeof value === "string" && value) { try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? (parsed as T[]) : []; } catch { return []; } } return []; };
const ALL_DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const buyerName = (user: { company?: string | null; name?: string | null; email?: string | null }) => user.company || user.name || user.email || "Kunde";
/** Hinweis auf der Paket-Rechnung je Zahlungsart (bezahlt ist sie nur mit Guthaben – Karte/SEPA verbucht ihr, sobald das Geld da ist). */
export const SHOP_REMARK: Partial<Record<PaymentMethod, string>> = { guthaben: "Bezahlt mit Ihrem Guthaben.", karte: "Der Betrag wird von Ihrer hinterlegten Karte abgebucht.", sepa: "Der Betrag wird per SEPA-Lastschrift eingezogen." };

/** PLZ-Koordinaten (Deutschland) für Umkreise – einmal geladen und behalten. */
let lookupCache: PlaceLookup | null = null;
export async function plzLookup(): Promise<PlaceLookup> {
  if (lookupCache) return lookupCache;
  const module = await import("../shared/data/plz-geo.json");
  const file = ((module as unknown as { default?: { plz: Record<string, [string, number, number, string]> } }).default ?? module) as unknown as { plz: Record<string, [string, number, number, string]> };
  const entries = Object.entries(file.plz).map(([plz, [place, lat, lng]]) => ({ plz, place, lat, lng })); const byPlz = new Map(entries.map((entry) => [entry.plz, entry]));
  lookupCache = { place: (name) => entries.filter((entry) => entry.place.toLowerCase() === name.trim().toLowerCase()), coords: (plz) => { const entry = byPlz.get(plz); return entry ? { lat: entry.lat, lng: entry.lng } : null; }, all: () => entries };
  return lookupCache;
}

export function productInputOf(row: ProductRow): ShopProductInput & { id: number; active: boolean } {
  const scope = (row.geoScope ?? "nationwide") as GeoScope;
  return {
    id: row.id, name: row.name, description: row.description ?? null, categoryId: row.categoryId ?? null, price: money(row.price), minQuantity: row.minQuantity ?? 1, maxQuantity: row.maxQuantity ?? null, paymentModel: row.paymentModel ?? "prepaid", allowOpenEnded: Boolean(row.allowOpenEnded),
    selfServiceGeo: Boolean(row.selfServiceGeo), geoCountry: row.geoCountry ?? "DE", geoScope: scope, geoPostalCode: row.geoPostalCode ?? null, geoRadiusKm: row.geoRadiusKm ?? null,
    geoZones: normalizeZones(scope, asList(row.geoZones)), geoPrices: asList<GeoPrice>(row.geoPrices), active: row.status === "aktiv",
    billingIntervals: (row.paymentModel ?? "prepaid") === "per_lead" ? normalizeIntervals(asList(row.billingIntervals)) : ["monthly"],
  };
}
async function productOf(db: Db, tenantId: number, id: number) { return (await db.select().from(products).where(and(eq(products.id, id), eq(products.tenantId, tenantId))).limit(1))[0] ?? fail("Produkt nicht gefunden."); }
async function categoriesOf(db: Db, tenantId: number) { return db.select({ id: leadCategories.id, name: leadCategories.name, emoji: leadCategories.emoji, color: leadCategories.color }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)); }
const geoTextOf = (input: ShopProductInput) => input.selfServiceGeo ? "Käufer wählt selbst" : geoLabel({ scope: input.geoScope, postalCode: input.geoPostalCode, radiusKm: input.geoRadiusKm, zones: input.geoZones });
function shopOrderView(shop: ShopRow, order?: { status?: string | null; deliveredCount?: number | null } | null) {
  const state = shopOrderState(shop, order ?? null);
  return { id: shop.id, productId: shop.productId, productName: shop.productName, membershipId: shop.membershipId, orderId: shop.orderId, invoiceId: shop.invoiceId, status: shop.status, state: state.key, stateLabel: state.label, delivered: state.delivered, progress: state.progress, quantity: shop.quantity, unitPrice: money(shop.unitPrice), netAmount: shop.netAmount === null ? null : money(shop.netAmount), paymentModel: shop.paymentModel, paymentMethod: shop.paymentMethod, billingInterval: (shop.billingInterval ?? null) as BillingInterval | null, geoScope: shop.geoScope, geoLabel: shop.geoLabel, note: shop.note, decisionNote: shop.decisionNote, decidedAt: shop.decidedAt, createdAt: shop.createdAt, categoryId: shop.categoryId };
}

/* ---------- Admin ---------- */

export async function productsOverview(db: Db, tenantId: number, now = new Date()) {
  const [rows, categories, buyerRows, orderRows, settings] = await Promise.all([
    db.select().from(products).where(eq(products.tenantId, tenantId)).orderBy(desc(products.createdAt), desc(products.id)),
    categoriesOf(db, tenantId),
    db.select({ productId: productBuyers.productId, count: sql<number>`count(*)` }).from(productBuyers).where(eq(productBuyers.tenantId, tenantId)).groupBy(productBuyers.productId),
    db.select({ shop: shopOrders, order: { status: orders.status, deliveredCount: orders.deliveredCount, orderNumber: orders.orderNumber }, user: { name: users.name, company: users.company, email: users.email }, invoice: { number: invoices.invoiceNumber, status: invoices.status } }).from(shopOrders).leftJoin(orders, eq(orders.id, shopOrders.orderId)).leftJoin(memberships, eq(memberships.id, shopOrders.membershipId)).leftJoin(users, eq(users.id, memberships.userId)).leftJoin(invoices, eq(invoices.id, shopOrders.invoiceId)).where(eq(shopOrders.tenantId, tenantId)).orderBy(desc(shopOrders.createdAt), desc(shopOrders.id)).limit(300),
    invoicing.settingsRow(db, tenantId),
  ]);
  const category = new Map(categories.map((item) => [item.id, item])); const buyers = new Map(buyerRows.map((item) => [item.productId, Number(item.count)]));
  const ordersByProduct = new Map<number, number>(); for (const row of orderRows) ordersByProduct.set(row.shop.productId, (ordersByProduct.get(row.shop.productId) ?? 0) + 1);
  const list = rows.map((row) => { const input = productInputOf(row); const cat = row.categoryId ? category.get(row.categoryId) : undefined; return { ...input, category: cat ? { id: cat.id, name: cat.name, emoji: cat.emoji ?? null, color: cat.color ?? null } : null, buyers: buyers.get(row.id) ?? 0, orders: ordersByProduct.get(row.id) ?? 0, geoText: geoTextOf(input), createdAt: row.createdAt }; });
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const shopList = orderRows.map(({ shop, order, user, invoice }) => ({ ...shopOrderView(shop, order), buyer: user ? buyerName(user) : "Kunde", orderNumber: order?.orderNumber ?? null, invoice: invoice?.number ? (invoice.status === "entwurf" ? { number: "Entwurf", status: "entwurf" } : { number: invoice.number, status: invoice.status ?? "offen" }) : null }));
  const thisMonth = shopList.filter((item) => new Date(item.createdAt) >= monthStart && (item.status === "aktiv" || item.status === "wartet"));
  return {
    products: list, orders: shopList, manualApproval: Boolean(settings.shopManualApproval), categories: categories.map((item) => ({ id: item.id, name: item.name, emoji: item.emoji ?? null, color: item.color ?? null })),
    kpis: { active: list.filter((item) => item.active).length, total: list.length, waiting: shopList.filter((item) => item.status === "wartet").length, ordersMonth: thisMonth.length, revenueMonth: Math.round(thisMonth.filter((item) => item.status === "aktiv").reduce((sum, item) => sum + (item.netAmount ?? 0), 0) * 100) / 100, running: shopList.filter((item) => item.state === "aktiv").length },
  };
}
export async function shopWaitingCount(db: Db, tenantId: number) {
  const row = (await db.select({ count: sql<number>`count(*)` }).from(shopOrders).where(and(eq(shopOrders.tenantId, tenantId), eq(shopOrders.status, "wartet"))))[0];
  return { waiting: Number(row?.count ?? 0) };
}

export async function productDetail(db: Db, tenantId: number, id: number) {
  const row = await productOf(db, tenantId, id);
  const buyers = await db.select({ membershipId: productBuyers.membershipId, name: users.name, company: users.company, email: users.email }).from(productBuyers).innerJoin(memberships, eq(memberships.id, productBuyers.membershipId)).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(productBuyers.productId, id), eq(productBuyers.tenantId, tenantId)));
  const used = (await db.select({ count: sql<number>`count(*)` }).from(shopOrders).where(and(eq(shopOrders.productId, id), eq(shopOrders.tenantId, tenantId))))[0];
  return { product: productInputOf(row), buyers: buyers.map((item) => ({ membershipId: item.membershipId, name: buyerName(item), person: item.name ?? null, email: item.email ?? null })), orders: Number(used?.count ?? 0) };
}
/** Käufer, die man einem Produkt zuweisen kann (Suche nach Name, Firma oder E-Mail im Formular). */
export async function assignableBuyers(db: Db, tenantId: number) {
  const rows = await db.select({ membershipId: memberships.id, status: memberships.status, name: users.name, company: users.company, email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer")));
  return rows.map((row) => ({ membershipId: row.membershipId, name: buyerName(row), person: row.name ?? null, email: row.email ?? null, active: row.status === "aktiv" })).sort((a, b) => a.name.localeCompare(b.name, "de"));
}

async function setBuyers(db: Db, tenantId: number, productId: number, membershipIds: number[]) {
  const ids = Array.from(new Set(membershipIds.filter((id) => Number.isInteger(id) && id > 0)));
  const allowed = ids.length ? (await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.tenantId, tenantId), inArray(memberships.id, ids), eq(memberships.partnerType, "käufer")))).map((row) => row.id) : [];
  await db.delete(productBuyers).where(and(eq(productBuyers.productId, productId), eq(productBuyers.tenantId, tenantId)));
  if (allowed.length) await db.insert(productBuyers).values(allowed.map((membershipId) => ({ tenantId, productId, membershipId })));
  return allowed.length;
}

export type SaveProductInput = ShopProductInput & { id?: number; active?: boolean; buyerIds?: number[] };
export async function saveProduct(db: Db, tenantId: number, input: SaveProductInput) {
  const { errors, product } = validateProduct(input); if (errors.length) fail(errors[0]);
  const category = (await db.select({ id: leadCategories.id }).from(leadCategories).where(and(eq(leadCategories.id, product.categoryId!), eq(leadCategories.tenantId, tenantId))).limit(1))[0]; if (!category) fail("Bitte eine Lead-Kategorie wählen.");
  const values = { name: product.name, description: product.description ?? null, categoryId: product.categoryId, price: product.price.toFixed(2), minQuantity: product.minQuantity, maxQuantity: product.maxQuantity, paymentModel: product.paymentModel, allowOpenEnded: product.allowOpenEnded, selfServiceGeo: product.selfServiceGeo, geoCountry: product.geoCountry, geoScope: product.geoScope, geoPostalCode: product.geoPostalCode ?? null, geoRadiusKm: product.geoRadiusKm ?? null, geoZones: product.geoZones, geoPrices: product.geoPrices, billingIntervals: product.billingIntervals ?? ["monthly"] };
  let id = input.id;
  if (id) { await productOf(db, tenantId, id); await db.update(products).set({ ...values, ...(input.active === undefined ? {} : { status: input.active ? "aktiv" as const : "inaktiv" as const }) }).where(and(eq(products.id, id), eq(products.tenantId, tenantId))); }
  else { const inserted = await db.insert(products).values({ tenantId, ...values, status: input.active === false ? "inaktiv" : "aktiv" }); id = Number(inserted[0]?.insertId) || fail("Das Produkt konnte nicht angelegt werden."); }
  if (input.buyerIds) await setBuyers(db, tenantId, id!, input.buyerIds);
  return { id: id!, created: !input.id };
}
export async function setProductBuyers(db: Db, tenantId: number, productId: number, membershipIds: number[]) { await productOf(db, tenantId, productId); return { count: await setBuyers(db, tenantId, productId, membershipIds) }; }
export async function setProductActive(db: Db, tenantId: number, productId: number, active: boolean) { await productOf(db, tenantId, productId); await db.update(products).set({ status: active ? "aktiv" : "inaktiv" }).where(and(eq(products.id, productId), eq(products.tenantId, tenantId))); return { success: true as const, active }; }
/** Kopie mit Gebiet, Preisen und freigeschalteten Käufern – zunächst inaktiv, damit sie nicht doppelt im Shop steht. */
export async function duplicateProduct(db: Db, tenantId: number, productId: number) {
  const row = await productOf(db, tenantId, productId);
  const name = `Kopie von ${row.name}`.slice(0, 120);
  const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = row;
  const inserted = await db.insert(products).values({ ...rest, name, status: "inaktiv" }); const id = Number(inserted[0]?.insertId) || fail("Produkt konnte nicht dupliziert werden.");
  const buyers = await db.select({ membershipId: productBuyers.membershipId }).from(productBuyers).where(and(eq(productBuyers.productId, productId), eq(productBuyers.tenantId, tenantId)));
  if (buyers.length) await db.insert(productBuyers).values(buyers.map((buyer) => ({ tenantId, productId: id, membershipId: buyer.membershipId })));
  return { id, name };
}
export async function deleteProduct(db: Db, tenantId: number, productId: number) {
  await productOf(db, tenantId, productId);
  const used = (await db.select({ count: sql<number>`count(*)` }).from(shopOrders).where(and(eq(shopOrders.productId, productId), eq(shopOrders.tenantId, tenantId))))[0];
  if (Number(used?.count ?? 0) > 0) fail("Produkt kann nicht gelöscht werden — es wird noch von Bestellungen verwendet. Deaktiviere es stattdessen.");
  await db.delete(productBuyers).where(and(eq(productBuyers.productId, productId), eq(productBuyers.tenantId, tenantId))); await db.delete(products).where(and(eq(products.id, productId), eq(products.tenantId, tenantId)));
  return { success: true as const };
}
export async function saveShopSettings(db: Db, tenantId: number, input: { manualApproval: boolean }) {
  await invoicing.settingsRow(db, tenantId); await db.update(tenantSettings).set({ shopManualApproval: input.manualApproval }).where(eq(tenantSettings.tenantId, tenantId));
  return { manualApproval: input.manualApproval };
}

/* ---------- Käufer ---------- */

async function buyerContext(db: Db, tenantId: number, userId: number) {
  const row = (await db.select({ membership: memberships, user: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId))).limit(1))[0] ?? fail("Für diesen Benutzer ist kein Zugang hinterlegt.");
  if (row.membership.partnerType !== "käufer") fail("Der Shop ist für Käufer-Zugänge da.");
  const settings = (await db.select().from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, row.membership.id)).limit(1))[0];
  const billing = await invoicing.customerBillingInfo(db, tenantId, row.membership.id);
  return { ...row, settings, billing, balance: money(settings?.prepaidBalance), paymentMode: settings?.paymentMode ?? "standard" };
}
/** Hat der Käufer etwas im Shop? (freigeschaltetes aktives Produkt oder eigene Buchung) – sonst bleibt der Menüpunkt weg. */
export async function shopVisibleFor(db: Db, tenantId: number, membershipId: number) {
  const product = (await db.select({ id: productBuyers.id }).from(productBuyers).innerJoin(products, eq(products.id, productBuyers.productId)).where(and(eq(productBuyers.tenantId, tenantId), eq(productBuyers.membershipId, membershipId), eq(products.status, "aktiv"))).limit(1))[0];
  if (product) return true;
  return Boolean((await db.select({ id: shopOrders.id }).from(shopOrders).where(and(eq(shopOrders.tenantId, tenantId), eq(shopOrders.membershipId, membershipId))).limit(1))[0]);
}

export async function shopCatalog(db: Db, tenantId: number, userId: number) {
  const context = await buyerContext(db, tenantId, userId);
  const [assigned, categories, settings] = await Promise.all([
    db.select({ product: products }).from(productBuyers).innerJoin(products, eq(products.id, productBuyers.productId)).where(and(eq(productBuyers.tenantId, tenantId), eq(productBuyers.membershipId, context.membership.id), eq(products.status, "aktiv"))),
    categoriesOf(db, tenantId), invoicing.settingsRow(db, tenantId),
  ]);
  const category = new Map(categories.map((item) => [item.id, item]));
  return {
    products: assigned.map(({ product }) => { const input = productInputOf(product); const cat = product.categoryId ? category.get(product.categoryId) : undefined; return { ...input, category: cat ? { id: cat.id, name: cat.name, emoji: cat.emoji ?? null, color: cat.color ?? null } : null, geoText: geoTextOf(input) }; }).sort((a, b) => a.name.localeCompare(b.name, "de")),
    balance: context.balance, paymentMode: context.paymentMode, taxRate: context.billing.taxRate, taxMode: context.billing.taxMode, paymentTermsDays: context.billing.paymentTermsDays, manualApproval: Boolean(settings.shopManualApproval), company: buyerName(context.user), active: context.membership.status === "aktiv",
  };
}

export async function myShopOrders(db: Db, tenantId: number, userId: number) {
  const context = await buyerContext(db, tenantId, userId);
  const rows = await db.select({ shop: shopOrders, order: { status: orders.status, deliveredCount: orders.deliveredCount, orderNumber: orders.orderNumber }, invoice: { id: invoices.id, number: invoices.invoiceNumber, status: invoices.status, amount: invoices.amount } }).from(shopOrders).leftJoin(orders, eq(orders.id, shopOrders.orderId)).leftJoin(invoices, eq(invoices.id, shopOrders.invoiceId)).where(and(eq(shopOrders.tenantId, tenantId), eq(shopOrders.membershipId, context.membership.id))).orderBy(desc(shopOrders.createdAt), desc(shopOrders.id)).limit(200);
  return rows.map(({ shop, order, invoice }) => ({ ...shopOrderView(shop, order), orderNumber: order?.orderNumber ?? null, invoice: invoice?.id && invoice.status !== "entwurf" ? { id: invoice.id, number: invoice.number ?? "", status: invoice.status ?? "offen", amount: money(invoice.amount) } : null }));
}

export type PlaceOrderInput = { productId: number; quantity: number | null; openEnded?: boolean; geo: GeoChoice; paymentMethod: PaymentMethod; note?: string | null; /** v397: Zahlungsrhythmus bei „Je Lead“ */ billingInterval?: BillingInterval | null };
/** Verbindlich buchen: prüft Produkt, Menge, Gebiet und Zahlungsart und legt die Buchung an – ohne „Manuelle Freigabe“ läuft sie sofort. */
export async function placeShopOrder(db: Db, tenantId: number, userId: number, input: PlaceOrderInput) {
  const context = await buyerContext(db, tenantId, userId);
  if (context.membership.status !== "aktiv") fail("Dein Zugang ist gerade nicht aktiv.");
  const assigned = (await db.select({ product: products }).from(productBuyers).innerJoin(products, eq(products.id, productBuyers.productId)).where(and(eq(productBuyers.tenantId, tenantId), eq(productBuyers.membershipId, context.membership.id), eq(productBuyers.productId, input.productId))).limit(1))[0];
  if (!assigned || assigned.product.status !== "aktiv") fail("Dieses Produkt ist im Shop nicht (mehr) verfügbar.");
  const product = productInputOf(assigned!.product);
  if (!product.categoryId) fail("Dieses Produkt hat keine Lead-Kategorie – bitte melde dich bei uns.");
  const quote = shopQuote(product, { quantity: input.quantity, openEnded: input.openEnded, geo: input.geo, interval: input.billingInterval ?? null }, { rate: context.billing.taxRate, mode: context.billing.taxMode });
  if (quote.errors.length) fail(quote.errors[0]);
  const option = paymentOptions({ paymentModel: product.paymentModel, memberPaymentMode: context.paymentMode, balance: context.balance, gross: quote.gross, interval: quote.interval }).find((item) => item.method === input.paymentMethod);
  if (!option?.enabled) fail(option?.note ? `${option.label}: ${option.note}` : "Diese Zahlungsart ist nicht möglich.");
  const filter = geoDeliveryFilter(quote.geo, await plzLookup()); if (filter.error) fail(filter.error);
  const settings = await invoicing.settingsRow(db, tenantId);
  const inserted = await db.insert(shopOrders).values({ tenantId, productId: product.id, membershipId: context.membership.id, status: "wartet", productName: product.name.slice(0, 160), categoryId: product.categoryId!, quantity: quote.quantity, unitPrice: quote.unitPrice.toFixed(2), netAmount: quote.net === null ? null : quote.net.toFixed(2), paymentModel: product.paymentModel, paymentMethod: input.paymentMethod, geoScope: quote.geo.scope, geo: quote.geo, geoLabel: quote.geoLabel.slice(0, 300), note: String(input.note ?? "").trim().slice(0, 500) || null, billingInterval: quote.interval });
  const id = Number(inserted[0]?.insertId) || fail("Die Buchung konnte nicht angelegt werden.");
  await activity.logActivity(db, tenantId, { kind: "bestellung", title: `Shop: ${buyerName(context.user)} hat „${product.name}“ gebucht – ${quote.quantity ? `${quote.quantity} Leads` : "laufend"}`, detail: `${quote.geoLabel} · ${euro(quote.unitPrice)} je Lead${quote.interval ? ` · Abrechnung ${BILLING_INTERVAL_WORD[quote.interval]}` : ""}${settings.shopManualApproval ? " · wartet auf Freigabe" : ""}`, actorUserId: userId, refType: "shopOrder", refId: id });
  if (settings.shopManualApproval) return { id, status: "wartet" as const, orderNumber: null, invoiceNumber: null };
  try { const done = await activateShopOrder(db, tenantId, null, id); return { id, status: "aktiv" as const, orderNumber: done.orderNumber, invoiceNumber: done.invoiceNumber }; }
  catch (error) { await db.update(shopOrders).set({ status: "abgelehnt", decidedAt: new Date(), decisionNote: (error instanceof Error ? error.message : "Fehler beim Starten").slice(0, 300) }).where(eq(shopOrders.id, id)); throw error; }
}

/**
 * Buchung starten: Guthaben abbuchen (Paket mit Guthaben), Bestellung mit Liefergebiet anlegen und in die Lieferkette bringen,
 * bei Paketen die Rechnung schreiben (festgeschrieben, wenn deine Angaben als Rechnungssteller vollständig sind – sonst als Entwurf).
 * Zweimal klicken startet nichts doppelt: die Buchung wird zuerst „belegt“ (decidedAt), erst dann geht es los.
 */
export async function activateShopOrder(db: Db, tenantId: number, actorUserId: number | null, shopOrderId: number) {
  const claimed = await db.update(shopOrders).set({ decidedAt: new Date(), decidedBy: actorUserId }).where(and(eq(shopOrders.id, shopOrderId), eq(shopOrders.tenantId, tenantId), eq(shopOrders.status, "wartet"), isNull(shopOrders.orderId), isNull(shopOrders.decidedAt)));
  if (affected(claimed) !== 1) fail("Diese Buchung ist schon entschieden.");
  const shop = (await db.select().from(shopOrders).where(eq(shopOrders.id, shopOrderId)).limit(1))[0]!;
  let charged = 0;
  try {
    const member = (await db.select({ membership: memberships, user: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.id, shop.membershipId)).limit(1))[0] ?? fail("Kunde nicht gefunden.");
    const billing = await invoicing.customerBillingInfo(db, tenantId, shop.membershipId);
    const net = shop.netAmount === null ? null : money(shop.netAmount); const rate = billing.taxMode === "standard" ? billing.taxRate : 0; const gross = net === null ? null : Math.round(net * (1 + rate / 100) * 100) / 100;
    if (shop.paymentModel === "prepaid" && shop.paymentMethod === "guthaben" && gross !== null) {
      // in einem Schritt abbuchen – nur, wenn das Guthaben (noch) reicht
      const result = await db.update(memberOperationalSettings).set({ prepaidBalance: sql`${memberOperationalSettings.prepaidBalance} - ${gross.toFixed(2)}` }).where(and(eq(memberOperationalSettings.membershipId, shop.membershipId), sql`${memberOperationalSettings.prepaidBalance} >= ${gross.toFixed(2)}`));
      if (affected(result) !== 1) { const balance = money((await db.select({ balance: memberOperationalSettings.prepaidBalance }).from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, shop.membershipId)).limit(1))[0]?.balance); fail(`Das Guthaben reicht nicht (${euro(balance)} verfügbar, ${euro(gross)} nötig).`); }
      charged = gross;
      await db.insert(balanceTransactions).values({ tenantId, membershipId: shop.membershipId, kind: "abbuchung", amount: gross.toFixed(2), description: `Shop: ${shop.productName} (${shop.quantity} Leads)`.slice(0, 320), actorUserId: actorUserId ?? member.user.id });
    }
    const geo = (shop.geo ?? { scope: shop.geoScope }) as GeoChoice; const filter = geoDeliveryFilter(geo, await plzLookup()); if (filter.error) fail(filter.error);
    const orderNumber = `ORD-${nanoid(8).toUpperCase()}`; const company = buyerName(member.user);
    const insertedOrder = await db.insert(orders).values({ tenantId, orderNumber, name: shop.productName.slice(0, 160), buyerName: company.slice(0, 160), categoryId: shop.categoryId, quantity: shop.quantity, unitPrice: money(shop.unitPrice).toFixed(2), status: "aktiv" });
    const orderId = Number(insertedOrder[0]?.insertId) || fail("Die Bestellung konnte nicht angelegt werden.");
    await db.insert(orderOperationalConfigs).values({ tenantId, orderId, orderNote: `Aus dem Lead-Shop: ${shop.productName} · ${shop.geoLabel}${shop.paymentModel === "per_lead" && shop.billingInterval ? ` · Abrechnung ${BILLING_INTERVAL_WORD[shop.billingInterval as BillingInterval]}` : ""}${shop.note ? ` · Hinweis des Käufers: ${shop.note}` : ""}`.slice(0, 2000), buyerUserId: member.user.id, categoryIds: [shop.categoryId], requestedQuantity: shop.quantity ?? 0, compensateClaims: shop.paymentModel === "prepaid", ongoing: true, deliveryDays: ALL_DAYS, deliveryArea: geo.scope === "nationwide" ? "landesweit" : geo.scope === "state" ? "regional" : "postleitzahlen", advancedFilters: filter.postcodes ? { minAgeDays: null, maxLeadPrice: null, postcodes: filter.postcodes, areaLabel: filter.label } : null, syncKey: `sync_${nanoid(18)}`, active: true });
    await db.insert(orderEvents).values({ tenantId, orderId, eventType: "erstellt", actorUserId: actorUserId ?? member.user.id, note: `Aus dem Lead-Shop gebucht: ${shop.quantity ? `${shop.quantity} Leads` : "laufend"} · ${shop.geoLabel}.` });
    await db.update(shopOrders).set({ orderId }).where(eq(shopOrders.id, shop.id));
    await syncOrderChains(db, tenantId, orderId, { mode: "background" }).catch((error) => console.error("[shop] Lieferkette:", error instanceof Error ? error.message : error));
    let invoiceId: number | null = null; let invoiceNumber: string | null = null;
    if (shop.paymentModel === "prepaid" && shop.quantity) {
      const draft = await invoicing.saveInvoiceDraft(db, tenantId, actorUserId, { ...billing, membershipId: shop.membershipId, items: [{ kind: "leistung", title: shop.productName, description: `Lead-Paket · ${shop.geoLabel}`.slice(0, 500), quantity: shop.quantity, unitName: "Leads", unitPrice: money(shop.unitPrice), categoryId: shop.categoryId }], source: "shop", intro: null, remark: SHOP_REMARK[shop.paymentMethod] ?? null });
      invoiceId = draft.id;
      await db.update(shopOrders).set({ invoiceId }).where(eq(shopOrders.id, shop.id)); // vor dem Festschreiben: dort wird die Zahlung mit Guthaben verbucht
      try { invoiceNumber = (await invoicing.finalizeInvoice(db, tenantId, actorUserId, draft.id)).invoiceNumber; } catch (error) { console.warn("[shop] Rechnung bleibt Entwurf:", error instanceof Error ? error.message : error); }
    }
    await db.update(shopOrders).set({ status: "aktiv", invoiceId }).where(eq(shopOrders.id, shop.id));
    await activity.logActivity(db, tenantId, { kind: "bestellung", title: `Shop-Buchung läuft: ${shop.productName} für ${company}`, detail: `Bestellung ${orderNumber}${invoiceNumber ? ` · Rechnung ${invoiceNumber}` : shop.paymentModel === "prepaid" ? " · Rechnung als Entwurf" : " · Abrechnung je Lead"}`, actorUserId, refType: "order", refId: orderId });
    return { orderId, orderNumber, invoiceId, invoiceNumber };
  } catch (error) {
    // nichts halb stehen lassen: Guthaben zurück, Bestellung (falls angelegt) beenden, Buchung wieder freigeben
    if (charged > 0) { await db.update(memberOperationalSettings).set({ prepaidBalance: sql`${memberOperationalSettings.prepaidBalance} + ${charged.toFixed(2)}` }).where(eq(memberOperationalSettings.membershipId, shop.membershipId)); await db.insert(balanceTransactions).values({ tenantId, membershipId: shop.membershipId, kind: "aufladung", amount: charged.toFixed(2), description: `Shop: Rückbuchung ${shop.productName}`.slice(0, 320), actorUserId }); }
    const current = (await db.select({ orderId: shopOrders.orderId }).from(shopOrders).where(eq(shopOrders.id, shop.id)).limit(1))[0];
    if (current?.orderId) { await db.update(orders).set({ status: "storniert" }).where(eq(orders.id, current.orderId)); await db.update(orderOperationalConfigs).set({ active: false }).where(eq(orderOperationalConfigs.orderId, current.orderId)); }
    await db.update(shopOrders).set({ decidedAt: null, decidedBy: null, orderId: null }).where(eq(shopOrders.id, shop.id));
    throw error;
  }
}

export async function decideShopOrder(db: Db, tenantId: number, actorUserId: number, input: { id: number; approve: boolean; note?: string | null }) {
  if (input.approve) return { approved: true as const, ...(await activateShopOrder(db, tenantId, actorUserId, input.id)) };
  const result = await db.update(shopOrders).set({ status: "abgelehnt", decidedAt: new Date(), decidedBy: actorUserId, decisionNote: String(input.note ?? "").trim().slice(0, 300) || null }).where(and(eq(shopOrders.id, input.id), eq(shopOrders.tenantId, tenantId), eq(shopOrders.status, "wartet"), isNull(shopOrders.decidedAt)));
  if (affected(result) !== 1) fail("Diese Buchung ist schon entschieden.");
  return { approved: false as const, orderId: null, orderNumber: null, invoiceId: null, invoiceNumber: null };
}

/**
 * Käufer: wartende Buchung zurückziehen oder eine laufende Buchung „je Lead“ beenden. Bezahlte Pakete beendet ihr (Erstattung über die Rechnung).
 */
export async function cancelShopOrder(db: Db, tenantId: number, userId: number, id: number) {
  const context = await buyerContext(db, tenantId, userId);
  const shop = (await db.select().from(shopOrders).where(and(eq(shopOrders.id, id), eq(shopOrders.tenantId, tenantId), eq(shopOrders.membershipId, context.membership.id))).limit(1))[0] ?? fail("Buchung nicht gefunden.");
  if (shop.status === "wartet") { const result = await db.update(shopOrders).set({ status: "storniert", decisionNote: "Vom Käufer zurückgezogen" }).where(and(eq(shopOrders.id, id), eq(shopOrders.status, "wartet"), isNull(shopOrders.decidedAt))); if (affected(result) !== 1) fail("Diese Buchung wird gerade gestartet – bitte kurz warten."); return { status: "storniert" as const }; }
  if (shop.status !== "aktiv") fail("Diese Buchung läuft nicht mehr.");
  if (shop.paymentModel !== "per_lead") fail("Bezahlte Pakete lassen sich hier nicht beenden – bitte melde dich bei uns.");
  await db.update(shopOrders).set({ status: "storniert", decisionNote: "Vom Käufer beendet" }).where(eq(shopOrders.id, id));
  if (shop.orderId) { await db.update(orders).set({ status: "storniert" }).where(eq(orders.id, shop.orderId)); await db.update(orderOperationalConfigs).set({ active: false }).where(eq(orderOperationalConfigs.orderId, shop.orderId)); await db.insert(orderEvents).values({ tenantId, orderId: shop.orderId, eventType: "pausiert", actorUserId: userId, note: "Vom Käufer im Shop beendet." }); }
  await activity.logActivity(db, tenantId, { kind: "bestellung", title: `Shop: ${buyerName(context.user)} hat „${shop.productName}“ beendet`, detail: shop.geoLabel, actorUserId: userId, refType: "shopOrder", refId: id });
  return { status: "storniert" as const };
}

/* ---------- Abrechnung im Rhythmus (v397) ---------- */

type RhythmGroup = { tenantId: number; membershipId: number; interval: "weekly" | "biweekly"; method: PaymentMethod; shops: ShopRow[] };
/** Mit Guthaben: Rechnungsbetrag in einem Schritt abbuchen – nur, wenn das Guthaben reicht. Sonst bleibt die Rechnung offen. */
async function payFromBalance(db: Db, tenantId: number, membershipId: number, invoiceId: number, now: Date) {
  const invoice = (await db.select({ amount: invoices.amount, number: invoices.invoiceNumber }).from(invoices).where(eq(invoices.id, invoiceId)).limit(1))[0]; const gross = moneyOf(invoice?.amount);
  if (!invoice || !(gross > 0)) return false;
  const result = await db.update(memberOperationalSettings).set({ prepaidBalance: sql`${memberOperationalSettings.prepaidBalance} - ${gross.toFixed(2)}` }).where(and(eq(memberOperationalSettings.membershipId, membershipId), sql`${memberOperationalSettings.prepaidBalance} >= ${gross.toFixed(2)}`));
  if (affected(result) !== 1) return false;
  await db.insert(balanceTransactions).values({ tenantId, membershipId, kind: "abbuchung", amount: gross.toFixed(2), description: `Shop: Rechnung ${invoice.number}`.slice(0, 320), actorUserId: null });
  await invoicing.addPayment(db, tenantId, null, { invoiceId, amount: gross, paidAt: now, method: "Guthaben", note: "automatisch vom Guthaben abgebucht", source: "guthaben" });
  return true;
}
async function billRhythmGroup(db: Db, group: RhythmGroup, now: Date) {
  const period = lastRhythmPeriod(group.interval, now);
  const orderIds = group.shops.map((shop) => shop.orderId).filter((id): id is number => Boolean(id));
  const rows = await invoicing.orderDeliveries(db, group.tenantId, orderIds);
  // alles bis zum Ende des abgeschlossenen Zeitraums, was noch nicht abgerechnet ist – auch aus früheren Zeiträumen, falls ein Lauf ausfiel
  const open = rows.filter((row) => (row.result === "angenommen" || row.result === "angeboten") && !row.invoiceId && new Date(row.occurredAt).getTime() <= period.end.getTime());
  const earliest = open.reduce((min, row) => Math.min(min, new Date(row.occurredAt).getTime()), period.start.getTime());
  const start = earliest < period.start.getTime() ? rhythmPeriodOf(group.interval, new Date(earliest)).start : period.start;
  const lines = billingLines(rows, { start, end: period.end });
  if (!lines.items.length) return null;
  const [info, settings] = await Promise.all([invoicing.customerBillingInfo(db, group.tenantId, group.membershipId), invoicing.settingsRow(db, group.tenantId)]);
  const rhythm = BILLING_INTERVAL_WORD[group.interval];
  const remark = [`Abrechnung ${rhythm} aus dem Lead-Shop (${periodLabel(start, period.end)}).`, SHOP_REMARK[group.method] && group.method !== "guthaben" ? SHOP_REMARK[group.method] : null].filter(Boolean).join(" ");
  const draft = await invoicing.saveInvoiceDraft(db, group.tenantId, null, { ...info, periodStart: start, periodEnd: period.end, intro: invoicing.profileOf(settings).intro, remark, items: lines.items, source: "shop", eventTitle: `Abrechnung ${rhythm} aus dem Lead-Shop angelegt` });
  // Zwei Läufe zugleich (zwei Server): Wer die Lieferungen nicht alle bekommt, räumt seinen Entwurf wieder weg – nichts wird doppelt berechnet
  const linked = await invoicing.linkDeliveries(db, group.tenantId, draft.id, lines.billIds, lines.creditIds);
  if (linked.billed !== lines.billIds.length || linked.credited !== lines.creditIds.length) { await invoicing.deleteInvoiceDraft(db, group.tenantId, draft.id); return null; }
  let invoiceNumber: string | null = null;
  try { invoiceNumber = (await invoicing.finalizeInvoice(db, group.tenantId, null, draft.id, now)).invoiceNumber; } catch (error) { console.warn("[shop] Rechnung im Rhythmus bleibt Entwurf:", error instanceof Error ? error.message : error); }
  const paid = invoiceNumber && group.method === "guthaben" ? await payFromBalance(db, group.tenantId, group.membershipId, draft.id, now) : false;
  const member = (await db.select({ user: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.id, group.membershipId)).limit(1))[0];
  await activity.logActivity(db, group.tenantId, { kind: "bestellung", title: `Shop: ${invoiceNumber ? `Rechnung ${invoiceNumber}` : "Rechnung als Entwurf"} für ${member ? buyerName(member.user) : "Kunde"} (${rhythm})`, detail: `${lines.leads} ${lines.leads === 1 ? "Lead" : "Leads"}${lines.credits ? ` · ${lines.credits} gutgeschrieben` : ""} · ${periodLabel(start, period.end)}${group.method === "guthaben" ? (paid ? " · vom Guthaben bezahlt" : " · Guthaben reichte nicht – Rechnung offen") : ""}`, actorUserId: null, refType: "invoice", refId: draft.id });
  return { invoiceId: draft.id, invoiceNumber, membershipId: group.membershipId, interval: group.interval, leads: lines.leads, credits: lines.credits, net: lines.net, paid };
}
/**
 * Buchungen „Je Lead“ mit „Wöchentlich“ oder „Alle 2 Wochen“ bekommen nach jedem abgeschlossenen Zeitraum ihre Rechnung: die gelieferten
 * Leads (jeder einmal) und Gutschriften für reklamierte – je Kunde, Rhythmus und Zahlungsart eine Rechnung. Festgeschrieben, sobald deine
 * Angaben als Rechnungssteller vollständig sind (sonst Entwurf); mit Guthaben gleich bezahlt, wenn es reicht. Was abgerechnet ist, kommt nie
 * noch einmal – darum darf der Lauf beliebig oft starten.
 */
export async function runShopRhythmBilling(db: Db, now = new Date(), options: { tenantId?: number } = {}) {
  const rows = await db.select().from(shopOrders).where(and(eq(shopOrders.paymentModel, "per_lead"), inArray(shopOrders.billingInterval, ["weekly", "biweekly"]), isNotNull(shopOrders.orderId), inArray(shopOrders.status, ["aktiv", "storniert"]), ...(options.tenantId ? [eq(shopOrders.tenantId, options.tenantId)] : [])));
  const groups = new Map<string, RhythmGroup>();
  for (const shop of rows) { const interval = shop.billingInterval as "weekly" | "biweekly"; const key = `${shop.tenantId}|${shop.membershipId}|${interval}|${shop.paymentMethod}`; const group = groups.get(key) ?? { tenantId: shop.tenantId, membershipId: shop.membershipId, interval, method: shop.paymentMethod, shops: [] }; group.shops.push(shop); groups.set(key, group); }
  const created: Array<NonNullable<Awaited<ReturnType<typeof billRhythmGroup>>>> = [];
  for (const group of Array.from(groups.values())) {
    try { const done = await billRhythmGroup(db, group, now); if (done) created.push(done); }
    catch (error) { console.warn("[shop] Abrechnung im Rhythmus:", error instanceof Error ? error.message : error); }
  }
  return { invoices: created.length, created };
}
let rhythmTimer: ReturnType<typeof setInterval> | null = null;
/** Regelmäßig nachsehen, ob ein Zeitraum abgeschlossen ist (SHOP_BILLING_MINUTES, Standard 60, 0 = aus) – kurz nach dem Start einmal. */
export function startShopRhythmBilling(minutes = Number(process.env.SHOP_BILLING_MINUTES ?? 60)) {
  if (!Number.isFinite(minutes) || minutes <= 0 || rhythmTimer) return;
  const tick = async () => { try { const { getDb } = await import("./db"); const db = await getDb(); if (db) await runShopRhythmBilling(db); } catch (error) { console.warn("[shop] Abrechnung im Rhythmus:", error instanceof Error ? error.message : error); } };
  setTimeout(() => { void tick(); }, 90_000).unref?.();
  rhythmTimer = setInterval(() => { void tick(); }, minutes * 60_000); rhythmTimer.unref?.();
}
