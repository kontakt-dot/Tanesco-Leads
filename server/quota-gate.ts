/**
 * v550 – das Kontingent im Dashboard steuert die Auslieferung (Regeln: shared/quota-gate.ts). Hier: die Daten aus der Datenbank, der Vermerk am Lead
 * („wartet auf das Kontingent“) und das Nachschieben durch den Zeitplaner (ab 8 Uhr morgens, der älteste zuerst).
 */
import { and, asc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { deliveryEndpoints, deliveryStops, leadDeliveries, leadStatusEvents, leads, memberships, orderOperationalConfigs, orders, partnerAccounts, users } from "../drizzle/schema";
import { assembleReport, readQuotaRules, type RawAccount, type RawBuyer, type RawEndpoint } from "../shared/partner-report";
import { QUOTA_COUNTED_RESULTS, QUOTA_WAIT_EXPIRED, quotaWaitSince, gatesFor, orderQuotaInfo, quotaWaitNote, quotaWaitOf, releaseHourReached, ruleUsed, ruleWindow, waitExpired, type BuyerGate, type GateData, type QuotaWait } from "../shared/quota-gate";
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
  const wait: QuotaWait = { accountId: blocked.accountId, buyerUserId: blocked.buyerUserId, categoryId: blocked.categoryId, since: before && before.accountId === blocked.accountId ? before.since : now.toISOString(), who: blocked.who };
  await db.update(leads).set({ metadata: { ...meta, quotaWait: wait } }).where(eq(leads.id, lead.id));
  if (!before || before.accountId !== blocked.accountId) await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note: quotaWaitNote(wait, blocked.block) });
}
export async function clearQuotaWait(db: Db, leadId: number) {
  const lead = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!lead) return;
  const { quotaWait: _done, ...rest } = metaOf(lead.metadata); if (_done === undefined) return;
  await db.update(leads).set({ metadata: rest }).where(eq(leads.id, leadId));
}

export type QuotaReleaseSummary = { checked: number; released: number; waiting: number; expired: number; details: string[] };
/**
 * Zeitplaner: wartende Leads losschicken, sobald ihr Kontingent Platz hat – erst ab 8 Uhr morgens, je Kontingent der älteste zuerst. Ist es noch voll,
 * fragt er gar nicht erst (kein neuer Vermerk, keine Lieferung). Nach 14 Tagen wartet ein Lead nicht mehr von selbst.
 */
export async function releaseQuotaWaiting(db: Db, tenantId: number, now: Date, deliver: (lead: LeadRow) => Promise<{ result: string }>): Promise<QuotaReleaseSummary> {
  const summary: QuotaReleaseSummary = { checked: 0, released: 0, waiting: 0, expired: 0, details: [] };
  const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.status, [...WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`)).orderBy(asc(leads.createdAt), asc(leads.id));
  const list = rows.flatMap((lead) => { const wait = quotaWaitOf(lead.metadata); return wait ? [{ lead, wait }] : []; }).sort((a, b) => a.wait.since.localeCompare(b.wait.since) || new Date(a.lead.createdAt).getTime() - new Date(b.lead.createdAt).getTime() || a.lead.id - b.lead.id);
  summary.checked = list.length; if (!list.length) return summary;
  for (const item of list) if (waitExpired(quotaWaitSince(item.lead), now)) {
    await clearQuotaWait(db, item.lead.id); summary.expired += 1;
    await db.insert(leadStatusEvents).values({ tenantId, leadId: item.lead.id, previousStatus: item.lead.status, nextStatus: item.lead.status, actorUserId: null, note: QUOTA_WAIT_EXPIRED });
  }
  const open = list.filter((item) => !waitExpired(quotaWaitSince(item.lead), now)); summary.waiting = open.length;
  if (!open.length || !releaseHourReached(now)) return summary;
  const stuck = new Set<string>(); // Kontingent (Karte + Kategorie), das in diesem Lauf voll ist – die übrigen Leads dazu warten weiter
  for (const item of open) {
    const key = `${item.wait.accountId}:${item.wait.categoryId}`; if (stuck.has(key)) continue;
    const gate = (await quotaGates(db, tenantId, [item.wait.buyerUserId], { id: item.lead.id, categoryId: item.lead.categoryId }, now, true)).get(item.wait.buyerUserId);
    if (gate?.states.some((state) => state.full)) { stuck.add(key); continue; }
    const fresh = (await db.select().from(leads).where(eq(leads.id, item.lead.id)).limit(1))[0]; if (!fresh) continue;
    try {
      const result = await deliver(fresh);
      if (result.result === "abgelehnt") { summary.details.push(`${fresh.publicId}: noch kein Abnehmer`); if (quotaWaitOf((await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, fresh.id)).limit(1))[0]?.metadata)) stuck.add(key); }
      else { summary.released += 1; summary.details.push(`${fresh.publicId}: nachgeschoben (Kontingent)`); }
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
  return rows.flatMap((row) => { const wait = quotaWaitOf(row.metadata); return wait ? [{ accountId: wait.accountId, categoryId: wait.categoryId }] : []; });
}
