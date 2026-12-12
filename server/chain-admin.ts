/**
 * Lieferkette (Wasserfall-Routing) – Übersicht, Detailseite, Ketten-Einstellungen, Stops, Reklamationsgründe je Stop, Aktivität.
 * Ein Lead läuft der Reihe nach über die Stops (Käufer + Preis); passt eine Bedingung nicht, wird der Stop übersprungen (keine Lieferung, keine Belastung).
 */
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { berlinDayStart, shiftDay } from "../shared/call-period"; // v495
import { categoryFields, deliveryChains, deliveryEndpoints, deliveryStopReasons, deliveryStops, leadCategories, leadDeliveries, leads, memberships, orderOperationalConfigs, orders, reclamationReasons, suppliers, users } from "../drizzle/schema";
import { chainLinkGroups, chainLinksSaved, chainSignature, extraStops, planChainCopy, relinkChains, stopBuyerKey, stopPassOn, type PassOn, type RouteRule, type RouteStop } from "../shared/order-route";
import { byChainOrder, chainPlaces, reorderedPriorities, suggestChainName, supplierText, type SupplierFilterMode } from "../shared/chain-rules";
import { daysInShort, describeOrderStation, orderAreaText, orderCategoryIds } from "../shared/order-chain";
import { DEFAULT_REASONS, missingDefaultReasons } from "../shared/default-reasons";
import { tenants } from "../drizzle/schema";
import type { Db } from "./lead-pipeline";

/** Station 1 einer Bestell-Kette kommt aus der Bestellung – Käufer und Preis ändert man dort, löschen und verschieben geht hier nicht. */
export const ORDER_STATION_LOCKED = "Station 1 kommt aus der Auslieferung. Käufer und Preis änderst du in der Auslieferung – löschen oder verschieben lässt sie sich hier nicht.";

/** v495: „tag:JJJJ-MM-TT“ = „Einzelner Tag“ (deutsche Zeit, 0 bis 24 Uhr) */
export type ChainRange = "heute" | "gestern" | "7_tage" | "14_tage" | "30_tage" | "maximal" | `tag:${string}`;
export type FieldFilter = { field: string; op: "gleich" | "ungleich" | "enthaelt" | "gesetzt" | "leer" | "groesser" | "kleiner"; value?: string };
export type StopRuleInput = { reasonId: number; allowed: boolean; passOn: boolean };

/** Zeitraum-Filter der Übersicht (Heute · Gestern · Letzte 7/14/30 Tage · Maximal). */
export function rangeBounds(range: ChainRange, now = new Date()): { from: Date | null; until: Date | null } {
  const startOfDay = (date: Date) => { const copy = new Date(date); copy.setHours(0, 0, 0, 0); return copy; };
  const today = startOfDay(now);
  if (range === "heute") return { from: today, until: null };
  if (range === "gestern") return { from: new Date(today.getTime() - 86_400_000), until: today };
  if (range === "7_tage") return { from: new Date(today.getTime() - 6 * 86_400_000), until: null };
  if (range === "14_tage") return { from: new Date(today.getTime() - 13 * 86_400_000), until: null };
  if (range === "30_tage") return { from: new Date(today.getTime() - 29 * 86_400_000), until: null };
  const day = /^tag:(\d{4}-\d{2}-\d{2})$/.exec(range)?.[1];
  if (day) return { from: berlinDayStart(day), until: new Date(berlinDayStart(shiftDay(day, 1)).getTime() - 1) }; // v495
  return { from: null, until: null };
}

export type DeliveryLike = { result: "angeboten" | "angenommen" | "abgelehnt" | "übersprungen" | "reklamiert"; windowEndsAt: Date | null; acceptedAt?: Date | null; skipReason?: string | null };
/** Angenommen = geliefert und Fenster vorbei (bzw. sofort angenommen bei 0 h). */
export const isAccepted = (row: DeliveryLike, now: Date) => row.result === "angenommen" && (Boolean(row.acceptedAt) || !row.windowEndsAt || row.windowEndsAt.getTime() <= now.getTime());

/** Ges./Ang./Abg. aus Lieferungen: gesamt = geschickt (ohne Skips) · angenommen = angenommen (Fenster abgelaufen oder ohne Fenster) · abgelehnt = abgelehnt + reklamiert. */
export function summarize(rows: DeliveryLike[], now = new Date()) {
  const sent = rows.filter((row) => row.result !== "übersprungen");
  const accepted = sent.filter((row) => isAccepted(row, now));
  const inWindow = sent.filter((row) => row.result === "angenommen" && !isAccepted(row, now));
  const rejected = sent.filter((row) => row.result === "abgelehnt" || row.result === "reklamiert");
  const reclaimed = sent.filter((row) => row.result === "reklamiert");
  const skipped = rows.filter((row) => row.result === "übersprungen");
  const duplicates = skipped.filter((row) => (row.skipReason ?? "").toLowerCase().startsWith("dublette"));
  const decided = accepted.length + rejected.length;
  return { total: sent.length, accepted: accepted.length, inWindow: inWindow.length, rejected: rejected.length, reclaimed: reclaimed.length, skipped: skipped.length, duplicates: duplicates.length, offered: sent.filter((row) => row.result === "angeboten").length, acceptanceRate: decided ? Math.round((accepted.length / decided) * 100) : null };
}

async function deliveriesFor(db: Db, tenantId: number, chainIds: number[], range: ChainRange) {
  if (!chainIds.length) return [];
  const bounds = rangeBounds(range);
  const conditions = [eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.chainId, chainIds)];
  if (bounds.from) conditions.push(gte(leadDeliveries.occurredAt, bounds.from));
  if (bounds.until) conditions.push(lte(leadDeliveries.occurredAt, bounds.until));
  return db.select().from(leadDeliveries).where(and(...conditions)).orderBy(desc(leadDeliveries.occurredAt));
}

const idList = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number).filter((id) => Number.isInteger(id) && id > 0) : []);

/**
 * Übersichtsseite: alle Ketten in ihrer festen Reihenfolge – je Kette die Kategorie, von welchen Lieferanten, an welche Kunden
 * (in Reihenfolge), Ziel und Ges./Ang./Abg. im Zeitraum. `place` = Platz in der Kategorie, `before` = Ketten, die bei demselben Lead vorher drankommen.
 */
export async function chainOverview(db: Db, tenantId: number, range: ChainRange) {
  const chains = await db.select().from(deliveryChains).where(eq(deliveryChains.tenantId, tenantId)).orderBy(deliveryChains.priority, deliveryChains.id);
  const categories = await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId));
  const stops = chains.length ? await db.select({ id: deliveryStops.id, chainId: deliveryStops.chainId, active: deliveryStops.active, buyerName: deliveryStops.buyerName, position: deliveryStops.position, unitPrice: deliveryStops.unitPrice }).from(deliveryStops).where(inArray(deliveryStops.chainId, chains.map((chain) => chain.id))).orderBy(deliveryStops.position) : [];
  const orderRows = chains.some((chain) => chain.orderId) ? await db.select({ id: orders.id, orderNumber: orders.orderNumber }).from(orders).where(eq(orders.tenantId, tenantId)) : [];
  const supplierRows = chains.some((chain) => chain.supplierFilterMode !== "all") ? await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.tenantId, tenantId)) : [];
  const rows = await deliveriesFor(db, tenantId, chains.map((chain) => chain.id), range);
  const places = chainPlaces(chains.map((chain) => ({ id: chain.id, name: chain.name, categoryId: chain.categoryId, priority: chain.priority, status: chain.status, supplierFilterMode: chain.supplierFilterMode, supplierIds: idList(chain.supplierIds) })));
  return {
    chains: chains.map((chain) => {
      const supplierIds = idList(chain.supplierIds); const supplierNames = supplierIds.map((id) => supplierRows.find((supplier) => supplier.id === id)?.name ?? `Lieferant #${id}`);
      const own = stops.filter((stop) => stop.chainId === chain.id); const place = places.get(chain.id);
      return {
        id: chain.id, name: chain.name, categoryId: chain.categoryId, categoryName: categories.find((category) => category.id === chain.categoryId)?.name ?? "–", orderId: chain.orderId, orderNumber: orderRows.find((order) => order.id === chain.orderId)?.orderNumber ?? null,
        priority: chain.priority, place: place?.place ?? 1, overlapsWith: place?.overlapsWith ?? [], before: place?.before ?? [],
        supplierFilterMode: chain.supplierFilterMode, supplierIds, supplierNames, supplierText: supplierText(chain.supplierFilterMode, supplierNames), country: chain.country,
        buyers: own.map((stop) => ({ name: stop.buyerName, active: stop.active, unitPrice: stop.unitPrice })), stops: own.length, sellTarget: chain.sellTarget, status: chain.status, stats: summarize(rows.filter((row) => row.chainId === chain.id)),
      };
    }),
  };
}

export type FixedChainInput = { categoryIds: number[]; supplierMode: SupplierFilterMode; supplierIds: number[]; buyers: Array<{ buyerUserId?: number | null; buyerName?: string | null; unitPrice: number; reclamationWindowHours?: number }>; name?: string | null; active: boolean };
/**
 * Feste Zuordnung anlegen: je gewählter Kategorie eine Kette – von diesen Lieferanten, an diese Kunden in dieser Reihenfolge.
 * Eine neue Kette kommt in ihrer Kategorie hinter die vorhandenen (sie nimmt niemandem den Platz weg).
 */
export async function createFixedChains(db: Db, tenantId: number, input: FixedChainInput) {
  const categoryIds = Array.from(new Set(input.categoryIds));
  const categoryRows = categoryIds.length ? await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), inArray(leadCategories.id, categoryIds))) : [];
  if (!categoryRows.length || categoryRows.length !== categoryIds.length) throw new Error("Bitte mindestens eine Lead-Kategorie wählen.");
  const supplierIds = input.supplierMode === "all" ? [] : Array.from(new Set(input.supplierIds));
  const supplierRows = supplierIds.length ? await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(and(eq(suppliers.tenantId, tenantId), inArray(suppliers.id, supplierIds))) : [];
  if (supplierRows.length !== supplierIds.length) throw new Error("Ein gewählter Lieferant wurde nicht gefunden.");
  if (input.supplierMode === "include" && !supplierIds.length) throw new Error("Bitte mindestens einen Lieferanten wählen – oder „Alle Lieferanten“.");
  if (input.active && !input.buyers.length) throw new Error("Eine aktive Kette braucht mindestens einen Kunden.");
  // Namen der Kunden vorab klären (für den Namen der Kette und damit ein Fehler nichts halb anlegt)
  const buyerNames: string[] = [];
  for (const buyer of input.buyers) {
    let name = (buyer.buyerName ?? "").trim();
    if (buyer.buyerUserId) { const row = (await db.select({ name: users.name, company: users.company }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(users.id, buyer.buyerUserId), eq(memberships.tenantId, tenantId))).limit(1))[0]; if (!row) throw new Error("Käufer-Konto wurde nicht gefunden."); name = name || `${row.company ?? row.name ?? "Käufer"}`; }
    if (!name) throw new Error("Bitte bei jedem Kunden ein Käufer-Konto wählen oder einen Namen angeben.");
    buyerNames.push(name);
  }
  const existing = await db.select({ categoryId: deliveryChains.categoryId, priority: deliveryChains.priority }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), inArray(deliveryChains.categoryId, categoryIds)));
  const supplierNames = supplierIds.map((id) => supplierRows.find((row) => row.id === id)?.name ?? "");
  const created: Array<{ chainId: number; name: string; categoryId: number; priority: number }> = [];
  for (const categoryId of categoryIds) {
    const category = categoryRows.find((row) => row.id === categoryId)!;
    const priority = Math.min(999, existing.filter((row) => row.categoryId === categoryId).reduce((highest, row) => Math.max(highest, row.priority), 0) + 1);
    const custom = (input.name ?? "").trim();
    const name = (custom ? (categoryIds.length > 1 ? `${custom} – ${category.name}` : custom) : suggestChainName(category.name, input.supplierMode === "exclude" ? [`Alle außer ${supplierNames.join(", ")}`] : supplierNames, buyerNames)).slice(0, 160);
    const inserted = await db.insert(deliveryChains).values({ tenantId, categoryId, name, priority, sellTarget: 1, status: input.active ? "aktiv" : "inaktiv", supplierFilterMode: input.supplierMode, supplierIds });
    const chainId = Number(inserted[0]?.insertId) || 0;
    for (const buyer of input.buyers) await addStop(db, tenantId, { chainId, buyerUserId: buyer.buyerUserId ?? null, buyerName: buyer.buyerName ?? null, unitPrice: buyer.unitPrice, reclamationWindowHours: buyer.reclamationWindowHours });
    created.push({ chainId, name, categoryId, priority });
  }
  return { success: true, created };
}

/** Feste Reihenfolge der Ketten einer Kategorie neu setzen: Die Ketten bekommen die Zahlen 1, 2, 3 … in der gewünschten Folge. */
export async function reorderChains(db: Db, tenantId: number, categoryId: number, chainIds: number[]) {
  const rows = (await db.select({ id: deliveryChains.id, priority: deliveryChains.priority }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.categoryId, categoryId)))).sort(byChainOrder);
  const known = new Set(rows.map((row) => row.id));
  const ordered = chainIds.filter((id) => known.has(id)); for (const row of rows) if (!ordered.includes(row.id)) ordered.push(row.id);
  const next = reorderedPriorities(ordered);
  for (const item of next) if (rows.find((row) => row.id === item.id)?.priority !== item.priority) await db.update(deliveryChains).set({ priority: item.priority }).where(and(eq(deliveryChains.id, item.id), eq(deliveryChains.tenantId, tenantId)));
  return { success: true, order: next };
}

/**
 * v445 (Wunsch vom 06.12.: „Schreib hier dazu, welche Bedingung weitergegeben wird, als z. B. Dublette“): je Station, wann sie den Lead an die
 * nächste weitergibt – für die Zeile „Lieferkette“ der Auslieferungen (shared/order-route.ts, stopPassOn). Dafür: Schnittstelle des Käufers,
 * Reklamationsgründe der Station (ohne eigene Zeile gilt die Vorgabe des Grundes) und bei Station 1 Gebiet und Liefertage der Auslieferung.
 */
export async function stopPassOnMap(db: Db, tenantId: number, chains: Array<{ id: number; orderId: number | null }>, stops: Array<typeof deliveryStops.$inferSelect>): Promise<Map<number, PassOn[]>> {
  const out = new Map<number, PassOn[]>(); if (!stops.length) return out;
  const orderIds = Array.from(new Set(chains.map((chain) => chain.orderId).filter((id): id is number => typeof id === "number")));
  const [reasons, rules, buyers, endpoints, configs] = await Promise.all([
    db.select({ id: reclamationReasons.id, name: reclamationReasons.name, forwardToNextStop: reclamationReasons.forwardToNextStop }).from(reclamationReasons).where(and(eq(reclamationReasons.tenantId, tenantId), eq(reclamationReasons.active, true))).orderBy(reclamationReasons.id),
    db.select({ stopId: deliveryStopReasons.stopId, reasonId: deliveryStopReasons.reasonId, allowed: deliveryStopReasons.allowed, passOn: deliveryStopReasons.passOn }).from(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, stops.map((stop) => stop.id))),
    db.select({ userId: memberships.userId, membershipId: memberships.id, integrationId: memberships.integrationId }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer"))),
    db.select({ membershipId: deliveryEndpoints.membershipId, enabled: deliveryEndpoints.enabled }).from(deliveryEndpoints).where(eq(deliveryEndpoints.tenantId, tenantId)),
    orderIds.length ? db.select({ orderId: orderOperationalConfigs.orderId, buyerUserId: orderOperationalConfigs.buyerUserId, advancedFilters: orderOperationalConfigs.advancedFilters, deliveryDays: orderOperationalConfigs.deliveryDays }).from(orderOperationalConfigs).where(inArray(orderOperationalConfigs.orderId, orderIds)) : Promise.resolve([]),
  ]);
  const apiUsers = new Set(buyers.filter((buyer) => Boolean(buyer.integrationId) || endpoints.some((endpoint) => endpoint.membershipId === buyer.membershipId && endpoint.enabled)).map((buyer) => buyer.userId));
  for (const stop of stops) {
    const chain = chains.find((item) => item.id === stop.chainId); const isOrder = Boolean(stop.orderStop) && Boolean(chain?.orderId);
    const config = isOrder ? configs.find((row) => row.orderId === chain!.orderId) : undefined; const buyerUserId = stop.buyerUserId ?? (isOrder ? config?.buyerUserId ?? null : null);
    const forwarding = reasons.filter((reason) => { const rule = rules.find((item) => item.stopId === stop.id && item.reasonId === reason.id); return (rule ? Boolean(rule.allowed) : true) && (rule ? Boolean(rule.passOn) : Boolean(reason.forwardToNextStop)); }).map((reason) => reason.name);
    out.set(stop.id, stopPassOn({ stop, orderStop: isOrder, api: Boolean(buyerUserId && apiUsers.has(buyerUserId)), reclaim: { forwarding, total: reasons.length }, order: isOrder ? { area: orderAreaText(config).text, days: daysInShort(config?.deliveryDays) } : null }));
  }
  return out;
}

/** Käufer-Konten (Mitglieder vom Typ Käufer) und Lieferanten für die Auswahlfelder. */
export async function chainPickers(db: Db, tenantId: number) {
  const buyers = await db.select({ userId: memberships.userId, membershipId: memberships.id, status: memberships.status, name: users.name, company: users.company, email: users.email, integrationId: memberships.integrationId }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer")));
  const supplierRows = await db.select({ id: suppliers.id, name: suppliers.name, email: suppliers.email, status: suppliers.status }).from(suppliers).where(eq(suppliers.tenantId, tenantId));
  const endpoints = buyers.length ? await db.select({ membershipId: deliveryEndpoints.membershipId, url: deliveryEndpoints.url, method: deliveryEndpoints.method, enabled: deliveryEndpoints.enabled }).from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), inArray(deliveryEndpoints.membershipId, buyers.map((buyer) => buyer.membershipId)))) : [];
  return {
    buyers: buyers.map((buyer) => { const own = endpoints.filter((endpoint) => endpoint.membershipId === buyer.membershipId && endpoint.enabled); return { userId: buyer.userId, membershipId: buyer.membershipId, label: `${buyer.company ?? buyer.name ?? "Käufer"} — ${buyer.name ?? buyer.email ?? ""}`, company: buyer.company ?? buyer.name ?? "Käufer", contact: buyer.name ?? "", email: buyer.email ?? "", status: buyer.status, api: own.length > 0 || Boolean(buyer.integrationId), endpoint: own[0] ? `${own[0].method} ${own[0].url}` : null }; }),
    suppliers: supplierRows.map((supplier) => ({ id: supplier.id, label: supplier.email ? `${supplier.name} — ${supplier.email}` : supplier.name, status: supplier.status })),
    categories: await db.select({ id: leadCategories.id, name: leadCategories.name, status: leadCategories.status, isTemplate: leadCategories.isTemplate }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
  };
}

/** Detailseite einer Kette: Einstellungen, Stops mit Statistik und Käuferinfo, Reklamationsgründe je Stop, Aktivität. */
export async function chainDetail(db: Db, tenantId: number, chainId: number, range: ChainRange) {
  const chain = (await db.select().from(deliveryChains).where(and(eq(deliveryChains.id, chainId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!chain) throw new Error("Lieferkette wurde nicht gefunden.");
  const category = (await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.id, chain.categoryId)).limit(1))[0];
  const stops = await db.select().from(deliveryStops).where(eq(deliveryStops.chainId, chain.id)).orderBy(deliveryStops.position);
  const pickers = await chainPickers(db, tenantId);
  const rows = await deliveriesFor(db, tenantId, [chain.id], range);
  const allRows = await db.select({ stopId: leadDeliveries.stopId, result: leadDeliveries.result, windowEndsAt: leadDeliveries.windowEndsAt, acceptedAt: leadDeliveries.acceptedAt, skipReason: leadDeliveries.skipReason }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.chainId, chain.id)));
  const reasons = await db.select({ id: reclamationReasons.id, name: reclamationReasons.name, active: reclamationReasons.active, forwardToNextStop: reclamationReasons.forwardToNextStop }).from(reclamationReasons).where(and(eq(reclamationReasons.tenantId, tenantId), eq(reclamationReasons.active, true))).orderBy(reclamationReasons.id);
  const rules = stops.length ? await db.select().from(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, stops.map((stop) => stop.id))) : [];
  const leadIds = Array.from(new Set(rows.map((row) => row.leadId)));
  const leadRows = leadIds.length ? await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, city: leads.city, status: leads.status }).from(leads).where(inArray(leads.id, leadIds)) : [];
  // Kette einer Bestellung: die Bestellung als Station 1 (alles, was von dort gilt), ihre weiteren Ketten (je Kategorie eine) und ob Station 1 fehlt
  const order = chain.orderId ? (await db.select().from(orders).where(and(eq(orders.id, chain.orderId), eq(orders.tenantId, tenantId))).limit(1))[0] : undefined;
  const orderConfig = order ? (await db.select().from(orderOperationalConfigs).where(eq(orderOperationalConfigs.orderId, order.id)).limit(1))[0] : undefined;
  const categoryRows = order ? await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)) : [];
  const siblings = order ? await db.select({ id: deliveryChains.id, categoryId: deliveryChains.categoryId, status: deliveryChains.status, name: deliveryChains.name, supplierFilterMode: deliveryChains.supplierFilterMode, supplierIds: deliveryChains.supplierIds, linkGroup: deliveryChains.linkGroup }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, order.id))) : [];
  const siblingStops = siblings.length ? await db.select().from(deliveryStops).where(inArray(deliveryStops.chainId, siblings.map((row) => row.id))) : [];
  const orderCategories = order ? orderCategoryIds(order, orderConfig) : [];
  // Mehrere Leadsparten (v379): Welche Sparten haben nach Station 1 dieselbe Kette wie diese? Für sie lässt sich die Kette gemeinsam festlegen.
  const several = siblings.filter((row) => orderCategories.includes(row.categoryId)).length > 1;
  const siblingRules: RouteRule[] = several && siblingStops.length ? await db.select({ stopId: deliveryStopReasons.stopId, reasonId: deliveryStopReasons.reasonId, allowed: deliveryStopReasons.allowed, passOn: deliveryStopReasons.passOn }).from(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, siblingStops.map((stop) => stop.id))) : [];
  const fieldKeys = several ? await categoryFieldKeys(db, tenantId, siblings.map((row) => row.categoryId)) : new Map<number, Set<string>>();
  const stopsOf = (chainId: number) => siblingStops.filter((stop) => stop.chainId === chainId) as RouteStop[];
  const sameAsThis = (row: { id: number; categoryId: number }) => row.id === chain.id || chainSignature({ stops: stopsOf(chain.id), rules: siblingRules, reasons, foreignFields: foreignFieldsOf(fieldKeys, chain.categoryId, row.categoryId) }) === chainSignature({ stops: stopsOf(row.id), rules: siblingRules, reasons });
  // Gespeichert (v391): Welche Sparten teilen sich diese Kette? Vor dem ersten Speichern entscheidet „same“ (dieselben Stationen) wie bis v390.
  const orderSiblings = siblings.filter((row) => orderCategories.includes(row.categoryId)); const linksSaved = chainLinksSaved(orderSiblings); const groups = chainLinkGroups(orderSiblings);
  const orderInfo = order ? { ...describeOrderStation({ order, config: orderConfig, mainCategoryId: order.categoryId, supplierName: (id) => pickers.suppliers.find((supplier) => supplier.id === id)?.label.split(" — ")[0] ?? `Lieferant #${id}`, categoryName: (id) => categoryRows.find((row) => row.id === id)?.name ?? "" }),
    /** Diese Kette hat (noch) keine Station 1 aus der Bestellung – sie läuft wie vor v376, bis jemand „aus der Bestellung übernehmen“ wählt oder die Bestellung speichert */
    missingStation: !stops.some((stop) => stop.orderStop),
    /** Die Auswahl „Für welche Sparten gilt diese Kette?“ wurde schon einmal gespeichert – dann gilt `linked` */ linksSaved,
    chains: siblings.filter((row) => orderCategories.includes(row.categoryId)).sort((a, b) => orderCategories.indexOf(a.categoryId) - orderCategories.indexOf(b.categoryId)).map((row) => ({ chainId: row.id, categoryId: row.categoryId, categoryName: categoryRows.find((item) => item.id === row.categoryId)?.name ?? "–", status: row.status, stops: siblingStops.filter((stop) => stop.chainId === row.id).length, missingStation: !siblingStops.some((stop) => stop.chainId === row.id && stop.orderStop), /** nach Station 1 dieselbe Kette wie die gezeigte */ same: several ? sameAsThis(row) : true, /** gespeichert: teilt sich die Kette mit der gezeigten (v391) */ linked: linksSaved ? row.id !== chain.id && groups.get(row.id) === groups.get(chain.id) : false, /** die Käufer nach Station 1, der Reihe nach */ route: extraStops(stopsOf(row.id)).map((stop) => stop.buyerName) })) } : null;
  const now = new Date();
  const describe = (row: typeof rows[number]) => {
    if (row.result === "übersprungen") return { status: "übersprungen" as const, info: row.skipReason ?? "" };
    if (row.result === "reklamiert") return { status: "reklamiert" as const, info: "" };
    if (row.result === "abgelehnt") return { status: "abgelehnt" as const, info: "vom Käufer abgelehnt (API)" };
    if (row.result === "angeboten") return { status: "angeboten" as const, info: "wartet auf Übergabe" };
    if (!isAccepted(row, now) && row.windowEndsAt) return { status: "im_fenster" as const, info: `angenommen ab ${row.windowEndsAt.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}` };
    return { status: "angenommen" as const, info: "" };
  };
  return {
    order: orderInfo,
    chain: { id: chain.id, name: chain.name, categoryId: chain.categoryId, categoryName: category?.name ?? "–", orderId: chain.orderId, priority: chain.priority, sellTarget: chain.sellTarget, dailyCap: chain.dailyCap, totalCap: chain.totalCap, status: chain.status, exhaustedAction: chain.exhaustedAction, exhaustedOverrides: Array.isArray(chain.exhaustedOverrides) ? (chain.exhaustedOverrides as Array<{ supplierId: number; action: "return" | "release" }>) : [], country: chain.country, supplierFilterMode: chain.supplierFilterMode, supplierIds: Array.isArray(chain.supplierIds) ? (chain.supplierIds as unknown[]).map(Number) : [] },
    stops: stops.map((stop) => {
      const buyer = pickers.buyers.find((item) => item.userId === stop.buyerUserId);
      const stopRows = rows.filter((row) => row.stopId === stop.id);
      const stopAll = allRows.filter((row) => row.stopId === stop.id);
      return { id: stop.id, position: stop.position, orderStop: Boolean(stop.orderStop) && Boolean(chain.orderId), buyerName: stop.buyerName, buyerUserId: stop.buyerUserId, buyerLabel: buyer?.label ?? stop.buyerName, buyerCompany: buyer?.company ?? stop.buyerName, buyerContact: buyer?.contact ?? "", api: buyer?.api ?? false, endpoint: buyer?.endpoint ?? null, membershipId: buyer?.membershipId ?? null, unitPrice: stop.unitPrice, reclamationWindowHours: stop.reclamationWindowHours, maxLeads: stop.maxLeads, active: stop.active, geoCountry: stop.geoCountry, geoMode: stop.geoMode, geoValues: Array.isArray(stop.geoValues) ? (stop.geoValues as unknown[]).map(String) : [], fieldFilters: Array.isArray(stop.fieldFilters) ? (stop.fieldFilters as FieldFilter[]) : [], excludedSupplierIds: Array.isArray(stop.excludedSupplierIds) ? (stop.excludedSupplierIds as unknown[]).map(Number) : [], excludedBuyerUserIds: Array.isArray(stop.excludedBuyerUserIds) ? (stop.excludedBuyerUserIds as unknown[]).map(Number) : [], excludeAutomationDuplicates: stop.excludeAutomationDuplicates, phoneFilter: stop.phoneFilter, maxLeadAgeMinutes: stop.maxLeadAgeMinutes, stats: summarize(stopRows, now), lifetime: summarize(stopAll, now), rules: reasons.map((reason) => { const rule = rules.find((item) => item.stopId === stop.id && item.reasonId === reason.id); return { reasonId: reason.id, name: reason.name, allowed: rule?.allowed ?? true, passOn: rule?.passOn ?? reason.forwardToNextStop }; }), activity: { total: stopRows.length, recent: stopRows.slice(0, 10).map((row) => { const lead = leadRows.find((item) => item.id === row.leadId); const state = describe(row); return { deliveryId: row.id, leadId: row.leadId, publicId: lead?.publicId ?? "", name: lead ? `${lead.firstName ?? ""} ${lead.lastName ?? ""}`.trim() || lead.publicId : `Lead #${row.leadId}`, city: lead?.city ?? "", status: state.status, info: state.info, occurredAt: row.occurredAt }; }) } };
    }),
    activity: { delivered: rows.filter((row) => row.result !== "übersprungen").length, inTransit: rows.filter((row) => row.result === "angenommen" && !isAccepted(row, now)).length },
    reasons,
    buyers: pickers.buyers,
    suppliers: pickers.suppliers,
  };
}

/** Alle Lieferungen eines Stops („Alle N anzeigen“). */
export async function stopDeliveries(db: Db, tenantId: number, stopId: number, range: ChainRange, limit = 200) {
  const stop = (await db.select({ chainId: deliveryStops.chainId }).from(deliveryStops).innerJoin(deliveryChains, eq(deliveryChains.id, deliveryStops.chainId)).where(and(eq(deliveryStops.id, stopId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!stop) throw new Error("Stop wurde nicht gefunden.");
  const rows = (await deliveriesFor(db, tenantId, [stop.chainId], range)).filter((row) => row.stopId === stopId).slice(0, limit);
  const leadIds = Array.from(new Set(rows.map((row) => row.leadId)));
  const leadRows = leadIds.length ? await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, city: leads.city }).from(leads).where(inArray(leads.id, leadIds)) : [];
  const now = new Date();
  return rows.map((row) => { const lead = leadRows.find((item) => item.id === row.leadId); const status = row.result === "angenommen" && !isAccepted(row, now) ? "im_fenster" : row.result; return { deliveryId: row.id, leadId: row.leadId, publicId: lead?.publicId ?? "", name: lead ? `${lead.firstName ?? ""} ${lead.lastName ?? ""}`.trim() || lead.publicId : `Lead #${row.leadId}`, city: lead?.city ?? "", status, info: row.result === "übersprungen" ? row.skipReason ?? "" : status === "im_fenster" ? `angenommen ab ${row.windowEndsAt!.toLocaleString("de-DE")}` : "", occurredAt: row.occurredAt }; });
}

/**
 * Stop hinzufügen: Käufer-Konto (Name = Firma — Ansprechpartner) oder freier Käufername; Position = ans Ende.
 * `alsoSiblings` (v376): Die Kette gehört zu einer Bestellung mit mehreren Leadsparten – dieselbe Station kommt auch ans Ende der Ketten der anderen Sparten
 * (einmal bauen statt je Sparte). Wo der Käufer schon steht, bleibt die Kette, wie sie ist.
 */
export async function addStop(db: Db, tenantId: number, input: { chainId: number; buyerUserId?: number | null; buyerName?: string | null; unitPrice: number; reclamationWindowHours?: number; maxLeads?: number | null; alsoSiblings?: boolean }) {
  const chain = (await db.select({ id: deliveryChains.id, orderId: deliveryChains.orderId }).from(deliveryChains).where(and(eq(deliveryChains.id, input.chainId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!chain) throw new Error("Lieferkette wurde nicht gefunden.");
  let buyerName = (input.buyerName ?? "").trim();
  if (input.buyerUserId) { const buyer = (await db.select({ name: users.name, company: users.company }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(eq(users.id, input.buyerUserId), eq(memberships.tenantId, tenantId))).limit(1))[0]; if (!buyer) throw new Error("Käufer-Konto wurde nicht gefunden."); buyerName = buyerName || `${buyer.company ?? buyer.name ?? "Käufer"}`; }
  if (!buyerName) throw new Error("Bitte einen Käufer wählen oder einen Käufernamen angeben.");
  const existing = await db.select({ position: deliveryStops.position }).from(deliveryStops).where(eq(deliveryStops.chainId, chain.id));
  const position = existing.length ? Math.max(...existing.map((row) => row.position)) + 1 : 1;
  const inserted = await db.insert(deliveryStops).values({ chainId: chain.id, buyerName, buyerUserId: input.buyerUserId ?? null, position, unitPrice: input.unitPrice.toFixed(2), reclamationWindowHours: input.reclamationWindowHours ?? 24, maxLeads: input.maxLeads ?? null });
  let alsoAdded = 0;
  if (input.alsoSiblings && chain.orderId) {
    const siblings = await db.select({ id: deliveryChains.id }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, chain.orderId), eq(deliveryChains.status, "aktiv")));
    for (const sibling of siblings) {
      if (sibling.id === chain.id) continue;
      const own = await db.select({ position: deliveryStops.position, buyerName: deliveryStops.buyerName, buyerUserId: deliveryStops.buyerUserId }).from(deliveryStops).where(eq(deliveryStops.chainId, sibling.id));
      if (own.some((stop) => (input.buyerUserId && stop.buyerUserId ? stop.buyerUserId === input.buyerUserId : stop.buyerName.trim().toLowerCase() === buyerName.toLowerCase()))) continue;
      await db.insert(deliveryStops).values({ chainId: sibling.id, buyerName, buyerUserId: input.buyerUserId ?? null, position: own.reduce((highest, stop) => Math.max(highest, stop.position), 0) + 1, unitPrice: input.unitPrice.toFixed(2), reclamationWindowHours: input.reclamationWindowHours ?? 24, maxLeads: input.maxLeads ?? null });
      alsoAdded += 1;
    }
  }
  return { success: true, stopId: Number(inserted[0]?.insertId) || 0, position, alsoAdded };
}

/** Feldschlüssel je Kategorie – für Feld-Filter, die nur in einer Sparte gelten können. */
async function categoryFieldKeys(db: Db, tenantId: number, categoryIds: number[]): Promise<Map<number, Set<string>>> {
  const map = new Map<number, Set<string>>(); const ids = Array.from(new Set(categoryIds)); if (!ids.length) return map;
  const rows = await db.select({ categoryId: categoryFields.categoryId, fieldKey: categoryFields.fieldKey }).from(categoryFields).where(and(eq(categoryFields.tenantId, tenantId), inArray(categoryFields.categoryId, ids)));
  for (const row of rows) { const set = map.get(row.categoryId) ?? new Set<string>(); set.add(row.fieldKey); map.set(row.categoryId, set); }
  return map;
}
/** Felder, die es in der Sparte der Quelle gibt, in der des Ziels aber nicht – ein Filter darauf würde dort jeden Lead abweisen. */
const foreignFieldsOf = (keys: Map<number, Set<string>>, fromCategoryId: number, toCategoryId: number): Set<string> => { const target = keys.get(toCategoryId) ?? new Set<string>(); return new Set(Array.from(keys.get(fromCategoryId) ?? []).filter((key) => !target.has(key))); };

/**
 * Kette für andere Leadsparten derselben Bestellung übernehmen (v379): Die Ziel-Ketten haben danach nach ihrer Station 1 dieselben Stationen
 * in derselben Reihenfolge – mit Preis, Einstellungen und Regeln. Stationen mit demselben Käufer bleiben (mit ihren Zahlen) und werden
 * angepasst, fehlende kommen dazu, überzählige fallen weg. Station 1 (die Bestellung) bleibt, wie sie ist. Feld-Filter auf Felder, die es
 * in der anderen Sparte nicht gibt, gehen nicht mit – das Ergebnis nennt sie.
 */
export async function copyOrderChain(db: Db, tenantId: number, input: { fromChainId: number; toChainIds: number[] }) {
  const source = (await db.select({ id: deliveryChains.id, orderId: deliveryChains.orderId, categoryId: deliveryChains.categoryId }).from(deliveryChains).where(and(eq(deliveryChains.id, input.fromChainId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!source) throw new Error("Lieferkette wurde nicht gefunden."); if (!source.orderId) throw new Error("Diese Kette gehört zu keiner Auslieferung.");
  const wanted = Array.from(new Set(input.toChainIds)).filter((id) => id !== source.id); if (!wanted.length) return { success: true, copied: 0, dropped: [] as Array<{ categoryName: string; buyerName: string; field: string }> };
  const targets = await db.select({ id: deliveryChains.id, categoryId: deliveryChains.categoryId }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, source.orderId), inArray(deliveryChains.id, wanted)));
  if (targets.length !== wanted.length) throw new Error("Eine der gewählten Kategorien gehört nicht zu dieser Auslieferung.");
  const sourceStops = await db.select().from(deliveryStops).where(eq(deliveryStops.chainId, source.id)) as RouteStop[];
  const sourceRules: RouteRule[] = sourceStops.length ? await db.select({ stopId: deliveryStopReasons.stopId, reasonId: deliveryStopReasons.reasonId, allowed: deliveryStopReasons.allowed, passOn: deliveryStopReasons.passOn }).from(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, sourceStops.map((stop) => stop.id))) : [];
  const fieldKeys = await categoryFieldKeys(db, tenantId, [source.categoryId, ...targets.map((row) => row.categoryId)]);
  const names = await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(inArray(leadCategories.id, targets.map((row) => row.categoryId)));
  const dropped: Array<{ categoryName: string; buyerName: string; field: string }> = [];
  for (const target of targets) {
    const targetStops = await db.select().from(deliveryStops).where(eq(deliveryStops.chainId, target.id)) as RouteStop[];
    const plan = planChainCopy({ source: sourceStops, sourceRules, target: targetStops, foreignFields: foreignFieldsOf(fieldKeys, source.categoryId, target.categoryId) });
    const categoryName = names.find((row) => row.id === target.categoryId)?.name ?? "–"; for (const item of plan.dropped) dropped.push({ categoryName, ...item });
    await db.transaction(async (tx) => {
      if (plan.removes.length) { await tx.delete(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, plan.removes)); await tx.delete(deliveryStops).where(inArray(deliveryStops.id, plan.removes)); }
      const setRules = async (stopId: number, rules: typeof plan.updates[number]["rules"]) => { await tx.delete(deliveryStopReasons).where(eq(deliveryStopReasons.stopId, stopId)); if (rules.length) await tx.insert(deliveryStopReasons).values(rules.map((rule) => ({ stopId, ...rule }))); };
      for (const item of plan.updates) { await tx.update(deliveryStops).set({ ...item.values, geoMode: item.values.geoMode as "landesweit" | "bundesland" | "plz", phoneFilter: item.values.phoneFilter as "all" | "exclude_invalid" | "only_valid" }).where(eq(deliveryStops.id, item.id)); await setRules(item.id, item.rules); }
      let spare = 5000; // neue Stationen bekommen erst einen freien Platz weit hinten – die Reihenfolge setzt der nächste Schritt
      for (const item of plan.inserts) { const inserted = await tx.insert(deliveryStops).values({ chainId: target.id, position: (spare += 1), ...item.values, geoMode: item.values.geoMode as "landesweit" | "bundesland" | "plz", phoneFilter: item.values.phoneFilter as "all" | "exclude_invalid" | "only_valid" }); const stopId = Number(inserted[0]?.insertId) || 0; if (stopId) await setRules(stopId, item.rules); }
    });
    // Reihenfolge wie in der Quelle (Station 1 bleibt vorn)
    const after = await db.select({ id: deliveryStops.id, buyerName: deliveryStops.buyerName, buyerUserId: deliveryStops.buyerUserId, orderStop: deliveryStops.orderStop, position: deliveryStops.position }).from(deliveryStops).where(eq(deliveryStops.chainId, target.id));
    const rank = (stop: typeof after[number]) => (stop.orderStop ? -1 : plan.order.indexOf(stopBuyerKey(stop)));
    await reorderStops(db, tenantId, target.id, [...after].sort((a, b) => rank(a) - rank(b) || a.position - b.position).map((stop) => stop.id));
  }
  return { success: true, copied: targets.length, dropped };
}

/**
 * „Für welche Sparten gilt diese Kette?“ speichern (v391): Die angehakten Sparten bekommen dieselbe Kette (wie copyOrderChain – für schon
 * gleiche Ketten ändert sich nichts) und bleiben damit verbunden, auch nach dem Neuladen. Abgewählte behalten ihre Kette, folgen den
 * Änderungen aber nicht mehr. Eine ausgeschaltete Sparte lässt sich nicht neu dazunehmen.
 */
export async function saveChainScope(db: Db, tenantId: number, input: { chainId: number; linkedChainIds: number[] }) {
  const chain = (await db.select({ id: deliveryChains.id, orderId: deliveryChains.orderId, categoryId: deliveryChains.categoryId }).from(deliveryChains).where(and(eq(deliveryChains.id, input.chainId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!chain) throw new Error("Lieferkette wurde nicht gefunden."); if (!chain.orderId) throw new Error("Diese Kette gehört zu keiner Auslieferung.");
  const order = (await db.select().from(orders).where(and(eq(orders.id, chain.orderId), eq(orders.tenantId, tenantId))).limit(1))[0]; if (!order) throw new Error("Die Auslieferung dieser Kette wurde nicht gefunden.");
  const config = (await db.select().from(orderOperationalConfigs).where(eq(orderOperationalConfigs.orderId, order.id)).limit(1))[0];
  const orderCategories = orderCategoryIds(order, config);
  const siblings = (await db.select({ id: deliveryChains.id, categoryId: deliveryChains.categoryId, status: deliveryChains.status, linkGroup: deliveryChains.linkGroup }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, order.id)))).filter((row) => orderCategories.includes(row.categoryId));
  if (!siblings.some((row) => row.id === chain.id)) throw new Error("Diese Kategorie gehört nicht mehr zur Auslieferung.");
  const wanted = Array.from(new Set(input.linkedChainIds)).filter((id) => id !== chain.id);
  if (wanted.some((id) => !siblings.some((row) => row.id === id))) throw new Error("Eine der gewählten Kategorien gehört nicht zu dieser Auslieferung.");
  // Vor dem ersten Speichern zählen Ketten mit denselben Stationen als gemeinsam (wie bis v390) – dafür der Fingerabdruck jeder Kette
  const allStops = await db.select().from(deliveryStops).where(inArray(deliveryStops.chainId, siblings.map((row) => row.id)));
  const reasons = await db.select({ id: reclamationReasons.id, forwardToNextStop: reclamationReasons.forwardToNextStop }).from(reclamationReasons).where(and(eq(reclamationReasons.tenantId, tenantId), eq(reclamationReasons.active, true))).orderBy(reclamationReasons.id);
  const rules: RouteRule[] = allStops.length ? await db.select({ stopId: deliveryStopReasons.stopId, reasonId: deliveryStopReasons.reasonId, allowed: deliveryStopReasons.allowed, passOn: deliveryStopReasons.passOn }).from(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, allStops.map((stop) => stop.id))) : [];
  const withSignature = siblings.map((row) => ({ id: row.id, linkGroup: row.linkGroup, signature: chainSignature({ stops: allStops.filter((stop) => stop.chainId === row.id) as RouteStop[], rules, reasons }) }));
  const before = chainLinkGroups(withSignature);
  const added = wanted.filter((id) => before.get(id) !== before.get(chain.id));
  const switchedOff = added.filter((id) => siblings.find((row) => row.id === id)!.status !== "aktiv");
  if (switchedOff.length) throw new Error("Eine ausgeschaltete Kategorie lässt sich nicht dazunehmen – schalte ihre Kette zuerst ein.");
  const copied = wanted.length ? await copyOrderChain(db, tenantId, { fromChainId: chain.id, toChainIds: wanted }) : { success: true, copied: 0, dropped: [] as Array<{ categoryName: string; buyerName: string; field: string }> };
  const next = relinkChains(withSignature, chain.id, wanted);
  for (const row of siblings) { const group = next.get(row.id) ?? row.id; if (row.linkGroup !== group) await db.update(deliveryChains).set({ linkGroup: group }).where(eq(deliveryChains.id, row.id)); }
  return { success: true, linked: wanted, added, dropped: copied.dropped };
}

/** Reihenfolge der Stops neu setzen (Drag & Drop / Pfeile); Positionen werden 1..n durchnummeriert. */
export async function reorderStops(db: Db, tenantId: number, chainId: number, stopIds: number[]) {
  const stops = await db.select({ id: deliveryStops.id, orderStop: deliveryStops.orderStop, orderId: deliveryChains.orderId }).from(deliveryStops).innerJoin(deliveryChains, eq(deliveryChains.id, deliveryStops.chainId)).where(and(eq(deliveryStops.chainId, chainId), eq(deliveryChains.tenantId, tenantId)));
  const known = new Set(stops.map((stop) => stop.id));
  let ordered = stopIds.filter((id) => known.has(id)); for (const stop of stops) if (!ordered.includes(stop.id)) ordered.push(stop.id);
  const station = stops.find((stop) => stop.orderStop && stop.orderId); if (station) ordered = [station.id, ...ordered.filter((id) => id !== station.id)]; // Station 1 der Bestellung bleibt vorn
  await db.transaction(async (tx) => {
    for (let index = 0; index < ordered.length; index += 1) await tx.update(deliveryStops).set({ position: 1000 + index }).where(eq(deliveryStops.id, ordered[index]));
    for (let index = 0; index < ordered.length; index += 1) await tx.update(deliveryStops).set({ position: index + 1 }).where(eq(deliveryStops.id, ordered[index]));
  });
  return { success: true, order: ordered };
}

/** Reklamationsgründe eines Stops speichern (Erlaubt / Bei Reklamation weitergeben). */
export async function saveStopRules(db: Db, tenantId: number, stopId: number, rules: StopRuleInput[]) {
  const stop = (await db.select({ id: deliveryStops.id }).from(deliveryStops).innerJoin(deliveryChains, eq(deliveryChains.id, deliveryStops.chainId)).where(and(eq(deliveryStops.id, stopId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!stop) throw new Error("Stop wurde nicht gefunden.");
  await db.transaction(async (tx) => {
    await tx.delete(deliveryStopReasons).where(eq(deliveryStopReasons.stopId, stopId));
    if (rules.length) await tx.insert(deliveryStopReasons).values(rules.map((rule) => ({ stopId, reasonId: rule.reasonId, allowed: rule.allowed, passOn: rule.passOn })));
  });
  return { success: true };
}

export async function deleteStop(db: Db, tenantId: number, stopId: number) {
  const stop = (await db.select({ id: deliveryStops.id, chainId: deliveryStops.chainId, orderStop: deliveryStops.orderStop, orderId: deliveryChains.orderId }).from(deliveryStops).innerJoin(deliveryChains, eq(deliveryChains.id, deliveryStops.chainId)).where(and(eq(deliveryStops.id, stopId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!stop) throw new Error("Stop wurde nicht gefunden.");
  if (stop.orderStop && stop.orderId) throw new Error(ORDER_STATION_LOCKED);
  await db.delete(deliveryStopReasons).where(eq(deliveryStopReasons.stopId, stopId));
  await db.delete(deliveryStops).where(eq(deliveryStops.id, stopId));
  const remaining = await db.select({ id: deliveryStops.id }).from(deliveryStops).where(eq(deliveryStops.chainId, stop.chainId)).orderBy(deliveryStops.position);
  await reorderStops(db, tenantId, stop.chainId, remaining.map((row) => row.id));
  return { success: true };
}

export async function deleteChain(db: Db, tenantId: number, chainId: number) {
  const chain = (await db.select({ id: deliveryChains.id }).from(deliveryChains).where(and(eq(deliveryChains.id, chainId), eq(deliveryChains.tenantId, tenantId))).limit(1))[0];
  if (!chain) throw new Error("Lieferkette wurde nicht gefunden.");
  const stops = await db.select({ id: deliveryStops.id }).from(deliveryStops).where(eq(deliveryStops.chainId, chainId));
  if (stops.length) await db.delete(deliveryStopReasons).where(inArray(deliveryStopReasons.stopId, stops.map((stop) => stop.id)));
  await db.delete(deliveryStops).where(eq(deliveryStops.chainId, chainId));
  await db.delete(deliveryChains).where(eq(deliveryChains.id, chainId));
  return { success: true };
}

/**
 * Standard-Gründe anlegen (v376). `onlyIfEmpty`: nur für Mandanten ganz ohne Gründe (so läuft es einmal nach dem Start – eigene Listen bleiben,
 * wie sie sind). Ohne die Angabe werden die fehlenden Standard-Gründe ergänzt (Knopf in der Lieferkette).
 */
export async function ensureDefaultReasons(db: Db, options: { tenantId?: number; onlyIfEmpty?: boolean } = {}): Promise<{ tenants: number; added: number }> {
  const tenantIds = options.tenantId ? [options.tenantId] : (await db.select({ id: tenants.id }).from(tenants)).map((row) => row.id);
  let touched = 0; let added = 0;
  for (const tenantId of tenantIds) {
    const existing = await db.select({ name: reclamationReasons.name, sortOrder: reclamationReasons.sortOrder }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId));
    if (options.onlyIfEmpty && existing.length) continue;
    const missing = missingDefaultReasons(existing.map((row) => row.name)); if (!missing.length) continue;
    const base = existing.reduce((highest, row) => Math.max(highest, row.sortOrder), -1) + 1;
    await db.insert(reclamationReasons).values(missing.map((reason, index) => ({ tenantId, name: reason.name, description: null, systemReason: Boolean(reason.system), active: true, forwardToSupplier: false, forwardToNextStop: reason.forward, sortOrder: base + index })));
    touched += 1; added += missing.length;
  }
  return { tenants: touched, added };
}
