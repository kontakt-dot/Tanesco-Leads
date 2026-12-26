/**
 * v550 – das Kontingent im Dashboard steuert die Auslieferung (Regeln: shared/quota-gate.ts). Hier: die Daten aus der Datenbank, der Vermerk am Lead
 * („wartet auf das Kontingent“) und das Nachschieben durch den Zeitplaner (ab 8 Uhr morgens, der älteste zuerst).
 * v560: Nachgeliefert wird nach dem Plan der Auslieferung („Nachliefern“, shared/refill.ts) – nie montags, je Tag höchstens die Menge, spätestens am letzten
 * Tag des Plans in der Woche danach; danach bleibt der Lead liegen (API Controlling → „Kontingent voll“, quotaFullOverview / quotaFullAction).
 */
import { and, asc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { readRefill, refillDeadline, refillNote, refillOver, refillPlanFor, refillStoppedNote, refillToday, refillWaitText, type RefillOrder } from "../shared/refill"; // v560
import { deliveryEndpoints, deliveryStops, leadCategories, leadDeliveries, leadStatusEvents, leads, memberships, orderOperationalConfigs, orders, partnerAccounts, users } from "../drizzle/schema";
import { assembleReport, berlinBound, berlinDay, readQuotaRules, type RawAccount, type RawBuyer, type RawEndpoint } from "../shared/partner-report";
import { QUOTA_COUNTED_RESULTS, gatesFor, orderQuotaInfo, quotaWaitNote, quotaWaitOf, ruleUsed, ruleWindow, type BuyerGate, type GateData, type QuotaWait } from "../shared/quota-gate";
import type { Db } from "./lead-pipeline";

type LeadRow = typeof leads.$inferSelect;
export type QuotaBlocked = { buyerUserId: number; accountId: number; who: string; block: string; categoryId: number };
const WAITING_STATUSES = ["genehmigt", "neu"] as const;
const metaOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/**
 * Alles, was die Prüfung braucht – null, wenn keine Karte ein Kontingent hat (dann gilt wie bisher nur die Leadmenge der Auslieferung).
 * Gezählt wird genau wie auf der Karte im Dashboard (server/partner-report.ts, loadReportRows): dieselben Zeilen der Auslieferungen, dieselbe Zuordnung
 * zur Karte (assembleReport – Station, Auslieferung oder bei direkt gesendeten Leads der Name des Käufers), dieselbe Zählung (buildQuota) – nur der laufende Zeitraum.
 */
export async function loadGateData(db: Db, tenantId: number, now: Date): Promise<GateData | null> {
  const accountRows = await db.select({ id: partnerAccounts.id, provider: partnerAccounts.provider, buyerUserId: partnerAccounts.buyerUserId, label: partnerAccounts.label, quotas: partnerAccounts.quotas, quotaAmount: partnerAccounts.quotaAmount, quotaPeriod: partnerAccounts.quotaPeriod })
    .from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), ne(partnerAccounts.provider, "hlrlookup"))).orderBy(partnerAccounts.id);
  const accounts: RawAccount[] = accountRows.map((row) => ({ id: row.id, provider: row.provider, label: row.label ?? null, buyerUserId: row.buyerUserId ?? null, hasAccess: false, lastSyncAt: null, lastSyncNote: null, quotaAmount: row.quotaAmount ?? null, quotaPeriod: (row.quotaPeriod ?? null) as RawAccount["quotaPeriod"], quotas: row.quotas }));
  const rules = accounts.flatMap((account) => readQuotaRules(account)); if (!rules.length) return null;
  const endpointRows = await db.select({ id: deliveryEndpoints.id, url: deliveryEndpoints.url, bodyTemplate: deliveryEndpoints.bodyTemplate, enabled: deliveryEndpoints.enabled, membershipId: deliveryEndpoints.membershipId, buyerUserId: memberships.userId, name: users.name, company: users.company })
    .from(deliveryEndpoints).leftJoin(memberships, eq(memberships.id, deliveryEndpoints.membershipId)).leftJoin(users, eq(users.id, memberships.userId)).where(eq(deliveryEndpoints.tenantId, tenantId));
  const endpoints: RawEndpoint[] = endpointRows.map((row) => ({ id: row.id, url: row.url, bodyTemplate: row.bodyTemplate ?? null, enabled: Boolean(row.enabled), buyerUserId: row.buyerUserId ?? null, membershipId: row.buyerUserId ? row.membershipId : null, buyerName: row.company ?? row.name ?? null }));
  const from = new Date(Math.min(...rules.map((rule) => ruleWindow(rule.period, now).from.getTime())));
  const rows = await db.select({ id: leadDeliveries.id, leadId: leadDeliveries.leadId, orderId: leadDeliveries.orderId, orderBuyerName: orders.buyerName, buyerName: leadDeliveries.buyerName, categoryId: leads.categoryId, result: leadDeliveries.result, occurredAt: leadDeliveries.occurredAt, skipReason: leadDeliveries.skipReason, stopBuyerUserId: deliveryStops.buyerUserId, orderBuyerUserId: orderOperationalConfigs.buyerUserId })
    .from(leadDeliveries).leftJoin(leads, eq(leadDeliveries.leadId, leads.id)).leftJoin(orders, eq(leadDeliveries.orderId, orders.id)).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId))
    .where(and(eq(leadDeliveries.tenantId, tenantId), gte(leadDeliveries.occurredAt, from), inArray(leadDeliveries.result, Array.from(QUOTA_COUNTED_RESULTS) as never)));
  // die Käufer mit Namen – wie im Dashboard (für direkt gesendete Leads: Lieferung nur mit dem Namen des Käufers)
  const buyerIds = Array.from(new Set(accounts.map((account) => account.buyerUserId).filter((id): id is number => typeof id === "number")));
  const [ownRows, allRows] = await Promise.all([
    buyerIds.length ? db.select({ id: users.id, name: users.name, company: users.company, membershipId: memberships.id }).from(users).leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.tenantId, tenantId))).where(inArray(users.id, buyerIds)) : Promise.resolve([] as Array<{ id: number; name: string | null; company: string | null; membershipId: number | null }>),
    db.select({ id: users.id, name: users.name, company: users.company, membershipId: memberships.id }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer"))),
  ]);
  const buyerList = new Map<number, RawBuyer>(); for (const row of [...ownRows, ...allRows]) if (!buyerList.has(row.id)) buyerList.set(row.id, { userId: row.id, membershipId: row.membershipId ?? null, name: row.company ?? row.name ?? null });
  const { deliveries } = assembleReport({ accounts, endpoints, events: [], buyers: Array.from(buyerList.values()), rows: rows.map((row) => ({ ...row, categoryId: row.categoryId ?? null, result: String(row.result) })) });
  const waitingRows = await db.select({ id: leads.id, categoryId: leads.categoryId, createdAt: leads.createdAt, metadata: leads.metadata }).from(leads)
    .where(and(eq(leads.tenantId, tenantId), inArray(leads.status, [...WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`));
  const waiting = waitingRows.flatMap((row) => { const wait = quotaWaitOf(row.metadata); return wait ? [{ id: row.id, categoryId: row.categoryId, createdAt: row.createdAt, wait }] : []; });
  const names = new Map<number, string>(Array.from(buyerList.values()).map((buyer) => [buyer.userId, String(buyer.name ?? "").trim()] as [number, string]));
  return { accounts, endpoints, used: (rule) => ruleUsed(rule, deliveries, now), waiting, names };
}

export async function quotaGates(db: Db, tenantId: number, buyerUserIds: number[], lead: { id: number; categoryId: number }, now: Date, releasing = false): Promise<Map<number, BuyerGate>> {
  if (!buyerUserIds.length) return new Map();
  return gatesFor(await loadGateData(db, tenantId, now), buyerUserIds, lead, now, releasing);
}

/** Der Lead wartet jetzt auf das Kontingent (Vermerk am Lead und einmal im Lead-Log) */
export async function markQuotaWait(db: Db, tenantId: number, leadId: number, blocked: QuotaBlocked, now: Date, actorUserId: number | null) {
  const lead = (await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))).limit(1))[0];
  if (!lead || !(WAITING_STATUSES as readonly string[]).includes(lead.status)) return;
  const meta = metaOf(lead.metadata); const before = quotaWaitOf(meta);
  const same = Boolean(before && before.accountId === blocked.accountId && !before.stopped); // v560: lag er schon (letzter Tag vorbei), wartet er von heute an neu
  const wait: QuotaWait = { accountId: blocked.accountId, buyerUserId: blocked.buyerUserId, categoryId: blocked.categoryId, since: same ? before!.since : now.toISOString(), who: blocked.who };
  await db.update(leads).set({ metadata: { ...meta, quotaWait: wait } }).where(eq(leads.id, lead.id));
  if (!same) { const { plan, order } = refillPlanFor(await loadRefillOrders(db, tenantId), blocked.buyerUserId, blocked.categoryId); await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note: quotaWaitNote(wait, blocked.block, refillWaitText(plan, wait.since, order)) }); }
}
export async function clearQuotaWait(db: Db, leadId: number) {
  const lead = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!lead) return;
  const { quotaWait: _done, ...rest } = metaOf(lead.metadata); if (_done === undefined) return;
  await db.update(leads).set({ metadata: rest }).where(eq(leads.id, leadId));
}

/** v560: die laufenden Auslieferungen mit ihrem Plan zum Nachliefern – die erste passende (Rang, dann die ältere) gibt den Plan für einen wartenden Lead */
export async function loadRefillOrders(db: Db, tenantId: number): Promise<RefillOrder[]> {
  const rows = await db.select({ id: orders.id, orderNumber: orders.orderNumber, name: orders.name, categoryId: orders.categoryId, buyerUserId: orderOperationalConfigs.buyerUserId, categoryIds: orderOperationalConfigs.categoryIds, advancedFilters: orderOperationalConfigs.advancedFilters, priority: orderOperationalConfigs.priority })
    .from(orders).innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id))
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ["offen", "aktiv"]), eq(orderOperationalConfigs.active, true)));
  return rows.sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1) || a.id - b.id).map((row) => ({ orderId: row.id, orderNumber: row.orderNumber, name: row.name ?? null, buyerUserId: row.buyerUserId ?? null, categoryIds: Array.isArray(row.categoryIds) && row.categoryIds.length ? (row.categoryIds as unknown[]).map(Number).filter((id) => Number.isInteger(id) && id > 0) : [row.categoryId], plan: readRefill(row.advancedFilters) }));
}

export type QuotaReleaseSummary = { checked: number; released: number; waiting: number; expired: number; details: string[] };
/** Vermerk am Lead, wenn er nachgeliefert wurde – zählt die Menge des Tages je Auslieferung */
type RefillMark = { at: string; key: string };
const refillMarkOf = (metadata: unknown): RefillMark | null => { const value = metaOf(metadata).quotaRefill; if (!value || typeof value !== "object") return null; const row = value as Record<string, unknown>; return typeof row.at === "string" && typeof row.key === "string" ? { at: row.at, key: row.key } : null; };
/**
 * Zeitplaner (v560 „Nachliefern“): wartende Leads nach dem Plan ihrer Auslieferung losschicken – nur an den Tagen des Plans (nie montags), ab 8 Uhr, je
 * Auslieferung und Tag höchstens die Menge, je Kontingent der älteste zuerst und nur, wenn das Kontingent Platz hat. Ist der letzte Tag vorbei
 * (voreingestellt Donnerstag der Woche danach), wartet er nicht mehr von selbst: Er bleibt liegen (API Controlling → „Kontingent voll“).
 */
export async function releaseQuotaWaiting(db: Db, tenantId: number, now: Date, deliver: (lead: LeadRow) => Promise<{ result: string }>): Promise<QuotaReleaseSummary> {
  const summary: QuotaReleaseSummary = { checked: 0, released: 0, waiting: 0, expired: 0, details: [] };
  const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.status, [...WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`)).orderBy(asc(leads.createdAt), asc(leads.id));
  const list = rows.flatMap((lead) => { const wait = quotaWaitOf(lead.metadata); return wait && !wait.stopped ? [{ lead, wait }] : []; }).sort((a, b) => a.wait.since.localeCompare(b.wait.since) || new Date(a.lead.createdAt).getTime() - new Date(b.lead.createdAt).getTime() || a.lead.id - b.lead.id);
  summary.checked = list.length; if (!list.length) return summary;
  const refillOrders = await loadRefillOrders(db, tenantId);
  const planned = list.map((item) => ({ ...item, ...refillPlanFor(refillOrders, item.wait.buyerUserId, item.wait.categoryId) }));
  // letzter Tag vorbei: wartet nicht mehr von selbst – bleibt liegen, steht unter „Kontingent voll“
  for (const item of planned) if (refillOver(item.plan, item.wait.since, now)) {
    const deadline = refillDeadline(item.plan, item.wait.since);
    await db.update(leads).set({ metadata: { ...metaOf(item.lead.metadata), quotaWait: { ...item.wait, stopped: now.toISOString() } } }).where(eq(leads.id, item.lead.id)); summary.expired += 1;
    await db.insert(leadStatusEvents).values({ tenantId, leadId: item.lead.id, previousStatus: item.lead.status, nextStatus: item.lead.status, actorUserId: null, note: refillStoppedNote(item.wait.who, deadline) });
  }
  const open = planned.filter((item) => !refillOver(item.plan, item.wait.since, now)); summary.waiting = open.length;
  const due = open.filter((item) => refillToday(item.plan, now)); if (!due.length) return summary;
  // schon heute nachgeliefert – je Auslieferung (die Menge des Tages)
  const todayStart = berlinBound(berlinDay(now)).toISOString();
  const doneRows = await db.select({ metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), sql`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.quotaRefill.at')) >= ${todayStart}`));
  const doneToday = new Map<string, number>(); for (const row of doneRows) { const mark = refillMarkOf(row.metadata); if (mark && mark.at >= todayStart) doneToday.set(mark.key, (doneToday.get(mark.key) ?? 0) + 1); }
  const stuck = new Set<string>(); // Kontingent (Karte + Kategorie), das in diesem Lauf voll ist – die übrigen Leads dazu warten weiter
  for (const item of due) {
    const key = `${item.wait.accountId}:${item.wait.categoryId}`; if (stuck.has(key)) continue;
    const day = refillToday(item.plan, now)!; const planKey = item.order ? `auslieferung-${item.order.orderId}` : "standard";
    if (day.amount !== null && (doneToday.get(planKey) ?? 0) >= day.amount) continue; // die Menge des Tages ist erreicht – morgen (am nächsten Tag des Plans) weiter
    const gate = (await quotaGates(db, tenantId, [item.wait.buyerUserId], { id: item.lead.id, categoryId: item.lead.categoryId }, now, true)).get(item.wait.buyerUserId);
    if (gate?.states.some((state) => state.full)) { stuck.add(key); continue; }
    const fresh = (await db.select().from(leads).where(eq(leads.id, item.lead.id)).limit(1))[0]; if (!fresh) continue;
    try {
      const result = await deliver(fresh);
      if (result.result === "abgelehnt") { summary.details.push(`${fresh.publicId}: noch kein Abnehmer`); if (quotaWaitOf((await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, fresh.id)).limit(1))[0]?.metadata)) stuck.add(key); }
      else {
        summary.released += 1; summary.details.push(`${fresh.publicId}: nachgeliefert (${planKey})`); doneToday.set(planKey, (doneToday.get(planKey) ?? 0) + 1);
        const after = (await db.select({ metadata: leads.metadata, status: leads.status }).from(leads).where(eq(leads.id, fresh.id)).limit(1))[0];
        await db.update(leads).set({ metadata: { ...metaOf(after?.metadata), quotaRefill: { at: now.toISOString(), key: planKey } } }).where(eq(leads.id, fresh.id));
        await db.insert(leadStatusEvents).values({ tenantId, leadId: fresh.id, previousStatus: after?.status ?? fresh.status, nextStatus: after?.status ?? fresh.status, actorUserId: null, note: refillNote(item.plan, day) });
      }
    } catch (error) { summary.details.push(`${fresh.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); stuck.add(key); }
  }
  summary.waiting = open.length - summary.released;
  return summary;
}

/** Für die Auslieferung: die Kontingente im Dashboard ihres Käufers (Stand, wartende Leads) – null ohne Käufer oder ohne Kontingent */
export async function orderDashboardQuotas(db: Db, tenantId: number, buyerUserId: number | null | undefined, now = new Date()) {
  if (!buyerUserId) return null;
  return orderQuotaInfo(await loadGateData(db, tenantId, now), buyerUserId, now);
}

/** Für die Karten im Dashboard: wie viele Leads auf jedes Kontingent warten (je Karte und Kontingent) */
export async function waitingForQuotas(db: Db, tenantId: number): Promise<Array<{ accountId: number; categoryId: number }>> {
  const rows = await db.select({ metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.status, [...WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`));
  return rows.flatMap((row) => { const wait = quotaWaitOf(row.metadata); return wait && !wait.stopped ? [{ accountId: wait.accountId, categoryId: wait.categoryId }] : []; }); // v560: liegen gebliebene warten nicht mehr
}

/** v560: API Controlling → „Kontingent voll“ – je Kunde sein Kontingent und die wartenden bzw. liegen gebliebenen Leads (nur lesen) */
export async function quotaFullOverview(db: Db, tenantId: number, now = new Date()) {
  const { buildQuotaFull } = await import("../shared/quota-full");
  const rows = await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, categoryId: leads.categoryId, createdAt: leads.createdAt, metadata: leads.metadata }).from(leads)
    .where(and(eq(leads.tenantId, tenantId), inArray(leads.status, [...WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`)).orderBy(asc(leads.createdAt), asc(leads.id));
  const [orderList, gate, categoryRows] = await Promise.all([loadRefillOrders(db, tenantId), rows.length ? loadGateData(db, tenantId, now) : Promise.resolve(null), rows.length ? db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)) : Promise.resolve([] as Array<{ id: number; name: string }>)]);
  const names = new Map(categoryRows.map((row) => [row.id, row.name] as [number, string]));
  return buildQuotaFull({ leads: rows.map((row) => ({ id: row.id, publicId: row.publicId, name: [row.firstName, row.lastName].filter(Boolean).join(" ").trim() || row.company || row.publicId, categoryId: row.categoryId, createdAt: row.createdAt, metadata: row.metadata })), orders: orderList, gate, categoryName: (id) => names.get(id) ?? "Kategorie", now });
}

/** v560: Aktionen unter „Kontingent voll“ – jetzt ausliefern (an den wartenden Kunden, auch über das Kontingent hinaus), an einen anderen Kunden, nicht mehr ausliefern */
export async function quotaFullAction(db: Db, tenantId: number, actorUserId: number, input: { publicIds: string[]; action: "jetzt" | "kunde" | "stopp"; buyerUserId?: number | null }) {
  const { QUOTA_FULL_NOW_NOTE, QUOTA_FULL_STOP_NOTE } = await import("../shared/quota-full");
  const { deliverLeadToBuyer } = await import("./direct-delivery");
  const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.publicId, input.publicIds)));
  if (!rows.length) throw new Error("Lead wurde nicht gefunden.");
  if (input.action === "kunde" && !input.buyerUserId) throw new Error("Bitte einen Kunden wählen.");
  const results: Array<{ publicId: string; name: string; ok: boolean; message: string }> = [];
  for (const lead of rows) {
    const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || lead.company || lead.publicId; const wait = quotaWaitOf(lead.metadata);
    if (!wait) { results.push({ publicId: lead.publicId, name, ok: false, message: "Wartet nicht (mehr) auf ein Kontingent." }); continue; }
    if (input.action === "stopp") {
      await clearQuotaWait(db, lead.id);
      await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note: QUOTA_FULL_STOP_NOTE });
      results.push({ publicId: lead.publicId, name, ok: true, message: "wird nicht mehr nachgeliefert" }); continue;
    }
    const buyerUserId = input.action === "jetzt" ? wait.buyerUserId : input.buyerUserId!;
    const result = await deliverLeadToBuyer(db, { tenantId, actorUserId, lead, buyerUserId, overQuota: input.action === "jetzt" });
    if (result.ok && input.action === "jetzt") await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note: QUOTA_FULL_NOW_NOTE });
    results.push({ publicId: lead.publicId, name, ok: result.ok, message: result.ok ? `an ${result.buyerName} ausgeliefert` : result.message });
  }
  return { done: results.filter((row) => row.ok).length, failed: results.filter((row) => !row.ok).length, results };
}
