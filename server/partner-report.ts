/**
 * Statistik „Integrationen“: Zeilen aus der Datenbank laden und an die gemeinsame Rechnung (shared/partner-report.ts) geben.
 *  - Zustellungen (seit v481): die Auslieferungen – dieselben Zeilen wie im Dashboard (Auslieferungsverteilung), je Versuch eine. Die Übergaben an die
 *    Schnittstellen zeigen nur noch, was in keiner Auslieferung steht (Hinweis auf der Karte). Bis v480: die Übergaben selbst (je Lead die letzte).
 *  - Transaktionen: was der Partner zum Lead führt – aus dem Abgleich (Aroundhome) oder aus seinen Aufrufen (WattFox).
 * Der Abgleich legt eine Transaktion über Konto + Partner-Nummer an oder aktualisiert sie – er kann beliebig oft laufen.
 */
import { and, eq, inArray, ne, or, isNull, isNotNull, sql } from "drizzle-orm";
import { deliveryEndpoints, deliveryStops, integrationEvents, leadCategories, leadDeliveries, leads, memberOperationalSettings, memberships, orderOperationalConfigs, orders, partnerAccounts, partnerTransactions, users } from "../drizzle/schema";
import { leadDisplayName } from "../shared/lead-fields";
import { HEALTH_CHECK } from "../shared/api-errors";
import { assembleReport, withWaiting, berlinBound, berlinDay, buildPartnerReport, buildPlatformCancellations, cleanQuotaRules, computePlatformMoney, platformMoneyEntries, endpointAccount, isDay, listPartnerContacts, quickRange, type ContactFilter, type ContactStatus, customerKindChoice, type CustomerKindChoice, type RawAccount, type RawEndpoint, type ReportBasis, type ReportFilter, type ReportLead, type ReportTransaction, type QuotaPeriod } from "../shared/partner-report";
import type { Db } from "./lead-pipeline";
import { onlyLeads } from "../shared/supplier-scope";
import { sharedRead } from "./shared-read";

export type ReportQuery = { from?: string | null; to?: string | null; basis?: ReportBasis | null; categoryId?: number | null; /** v400: mehrere Sparten (Leiste des Dashboards) */ categoryIds?: number[] | null };
/** Zeitraum und Zeitbasis aus der Anfrage – ohne Angabe die letzten 30 Tage nach Zustelldatum; vertauschte Tage werden gedreht. */
export function reportFilter(query: ReportQuery, now = new Date()): { filter: ReportFilter; from: string; to: string; today: string } {
  const today = berlinDay(now); const fallback = quickRange("last30", today);
  let from = isDay(query.from) ? query.from : fallback.from; let to = isDay(query.to) ? query.to : fallback.to; if (from > to) [from, to] = [to, from];
  return { filter: { from: berlinBound(from), until: berlinBound(to, true), basis: query.basis ?? "delivery", categoryId: query.categoryId ?? null, categoryIds: query.categoryIds?.length ? query.categoryIds : null }, from, to, today };
}

export { endpointAccount } from "../shared/partner-report";

/**
 * Rohdaten laden: Konten, die Schnittstellen der Käufer (mit Käufer) und ihre Übergaben. Was daraus Karten und Zustellungen werden,
 * entscheidet `assembleReport` (shared) – seit v383 bekommt auch jeder Käufer mit Schnittstelle eine Karte, zu dem es kein Konto gibt.
 */
/** v432: auch für den Kunden-Filter des Dashboards (welche Käufer Plattformen sind) */
/**
 * v555: Konten, Rückmeldungen und alle Lieferungen der Plattformen – brauchen beim Öffnen des Dashboards mehrere Kacheln gleichzeitig (Kontingente,
 * Firmenkunden, Umsatz aus Plattformen, Kunden-Auswahl); gleichzeitige Abfragen der Oberfläche laden sie einmal (server/shared-read.ts).
 */
export function loadReportRows(db: Db, tenantId: number) {
  return sharedRead(`reportRows:${tenantId}`, () => readReportRows(db, tenantId));
}
async function readReportRows(db: Db, tenantId: number) {
  const [accountRows, endpointRows, txRows] = await Promise.all([
    db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), ne(partnerAccounts.provider, "hlrlookup"))).orderBy(partnerAccounts.id),
    db.select({ id: deliveryEndpoints.id, url: deliveryEndpoints.url, bodyTemplate: deliveryEndpoints.bodyTemplate, enabled: deliveryEndpoints.enabled, membershipId: deliveryEndpoints.membershipId, buyerUserId: memberships.userId, name: users.name, company: users.company })
      .from(deliveryEndpoints).leftJoin(memberships, eq(memberships.id, deliveryEndpoints.membershipId)).leftJoin(users, eq(users.id, memberships.userId)).where(eq(deliveryEndpoints.tenantId, tenantId)),
    db.select().from(partnerTransactions).where(eq(partnerTransactions.tenantId, tenantId)),
  ]);
  const buyerIds = Array.from(new Set(accountRows.map((row) => row.buyerUserId).filter((id): id is number => typeof id === "number")));
  const buyerRows = buyerIds.length ? await db.select({ id: users.id, name: users.name, company: users.company, membershipId: memberships.id }).from(users).leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.tenantId, tenantId))).where(inArray(users.id, buyerIds)) : [];
  const rawAccounts: RawAccount[] = accountRows.map((row) => ({ id: row.id, provider: row.provider, label: row.label, buyerUserId: row.buyerUserId, hasAccess: row.provider === "wattfox" ? Boolean(row.trackingToken) : Boolean(row.credentialsEncrypted), lastSyncAt: row.lastSyncAt, lastSyncNote: row.lastSyncSummary, quotaAmount: row.quotaAmount, quotaPeriod: row.quotaPeriod, quotas: row.quotas }));
  const endpoints: RawEndpoint[] = endpointRows.map((row) => ({ id: row.id, url: row.url, bodyTemplate: row.bodyTemplate, enabled: row.enabled, buyerUserId: row.buyerUserId ?? null, membershipId: row.buyerUserId ? row.membershipId : null, buyerName: row.company ?? row.name ?? null }));
  // nur Übergaben an Schnittstellen, die zu einer Karte führen: zu einem Konto oder zu einem Käufer
  const endpointIds = endpoints.filter((endpoint) => endpoint.buyerUserId || endpointAccount(endpoint, rawAccounts)).map((endpoint) => endpoint.id);
  const events = endpointIds.length ? await db.select({ id: integrationEvents.id, endpointId: integrationEvents.endpointId, leadId: integrationEvents.leadId, categoryId: integrationEvents.categoryId, eventType: integrationEvents.eventType, occurredAt: integrationEvents.occurredAt })
    .from(integrationEvents).where(and(eq(integrationEvents.tenantId, tenantId), inArray(integrationEvents.endpointId, endpointIds), or(isNull(integrationEvents.externalReference), ne(integrationEvents.externalReference, HEALTH_CHECK)))) : [];
  // v481: die Auslieferungen – wie im Dashboard (orderDistributionData): Sparte des Leads, Käufer der Station bzw. der Auslieferung, Dubletten-Vermerk des Leads
  const rows = await db.select({ id: leadDeliveries.id, leadId: leadDeliveries.leadId, orderId: leadDeliveries.orderId, orderBuyerName: orders.buyerName, buyerName: leadDeliveries.buyerName, categoryId: leads.categoryId, result: leadDeliveries.result, occurredAt: leadDeliveries.occurredAt, skipReason: leadDeliveries.skipReason, duplicateBuyer: sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.partnerDuplicate.buyerName'))`, stopBuyerUserId: deliveryStops.buyerUserId, orderBuyerUserId: orderOperationalConfigs.buyerUserId, /** v509: wie im Dashboard – Absage unter „API-Fehler“ erledigt? */ leadStatus: leads.status, dismissedAt: sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.apiErrorsDismissedAt'))` })
    .from(leadDeliveries).leftJoin(leads, eq(leadDeliveries.leadId, leads.id)).leftJoin(orders, eq(leadDeliveries.orderId, orders.id)).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId))
    .where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.result, ["angeboten", "angenommen", "abgelehnt", "reklamiert"])));
  // Namen aller Käufer – für direkt gesendete Leads (Lieferung ohne Station und Auslieferung, nur mit dem Namen des Käufers)
  const allBuyers = await db.select({ id: users.id, name: users.name, company: users.company, membershipId: memberships.id }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer")));
  const buyerList = new Map<number, { userId: number; membershipId: number | null; name: string | null }>();
  for (const row of [...buyerRows, ...allBuyers]) if (!buyerList.has(row.id)) buyerList.set(row.id, { userId: row.id, membershipId: row.membershipId ?? null, name: row.company ?? row.name ?? null });
  const { accounts, deliveries, outside } = assembleReport({ accounts: rawAccounts, endpoints, events, buyers: Array.from(buyerList.values()), rows: rows.map((row) => ({ ...row, categoryId: row.categoryId ?? null, result: String(row.result) })) });
  // v434: eigene Wahl unter Kunden → „Art des Kunden“ (Firmenkunde oder Plattform) – schlägt die Erkennung
  const kindRows = await db.select({ userId: memberships.userId, kind: memberOperationalSettings.customerKind, name: users.name, company: users.company }).from(memberOperationalSettings).innerJoin(memberships, eq(memberships.id, memberOperationalSettings.membershipId)).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberOperationalSettings.tenantId, tenantId), eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer"), isNotNull(memberOperationalSettings.customerKind)));
  const kinds = kindRows.map(customerKindChoice).filter((row): row is CustomerKindChoice => row !== null);
  const transactions: ReportTransaction[] = txRows.map((row) => ({ id: row.id, accountId: row.accountId, leadId: row.leadId, status: row.status, transactionAt: row.transactionAt ?? row.createdAt, processedAt: row.processedAt, paidAt: row.paidAt, commission: Number(row.commission) || 0, campaignId: row.campaignId, campaignName: row.campaignName, partnerCategory: row.partnerCategory, subId: row.subId, cancelReason: row.cancelReason }));
  return { accounts, deliveries, transactions, kinds, outside };
}

/** `leadIds` (v445, Lieferanten-Filter des Dashboards): nur Übergaben und Rückmeldungen dieser Leads – ohne Filter alle */
export async function partnerReport(db: Db, tenantId: number, query: ReportQuery, leadIds: ReadonlySet<number> | null = null) {
  const range = reportFilter(query); const rows = await loadReportRows(db, tenantId);
  const cards = buildPartnerReport({ ...rows, deliveries: onlyLeads(rows.deliveries, leadIds), transactions: onlyLeads(rows.transactions, leadIds), outside: onlyLeads(rows.outside, leadIds), filter: range.filter, today: range.today });
  // v481: Nummer und Name der Leads im Hinweis „über die Schnittstelle, aber in keiner Auslieferung“ – damit man sie öffnen kann
  const wanted = Array.from(new Set(cards.flatMap((card) => card.outside.leadIds)));
  const found = wanted.length ? await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, wanted))) : [];
  const byId = new Map(found.map((lead) => [lead.id, { publicId: lead.publicId, name: leadDisplayName(lead) || lead.company || lead.publicId }]));
  // v550: Leads, die auf ein Kontingent warten – stehen an der Karte („3 Leads warten …“)
  const { waitingForQuotas } = await import("./quota-gate"); const waiting = await waitingForQuotas(db, tenantId);
  return { from: range.from, to: range.to, today: range.today, basis: range.filter.basis, categoryId: range.filter.categoryId ?? null, cards: withWaiting(cards, waiting).map((card) => ({ ...card, outsideLeads: card.outside.leadIds.map((id) => byId.get(id)).filter((lead): lead is { publicId: string; name: string } => Boolean(lead)) })) };
}

/** v400: Geld der Plattformen im Zeitraum des Dashboards (Kachel „Umsatz aus Plattformen“) – aus denselben Zeilen wie die Plattformen-Seite. */
export async function platformMoney(db: Db, tenantId: number, range: { from?: Date; until?: Date; categoryIds?: number[] | null; /** v432: nur diese Plattform-Konten (Kunden-Filter) */ onlyAccountIds?: number[] | null; /** v445: nur Geld für diese Leads (Lieferanten-Filter) */ onlyLeadIds?: ReadonlySet<number> | null }) {
  const rows = await loadReportRows(db, tenantId);
  return computePlatformMoney({ ...rows, from: range.from ?? new Date(0), until: range.until ?? new Date(), categoryIds: range.categoryIds ?? null, onlyAccountIds: range.onlyAccountIds ?? null, onlyLeadIds: range.onlyLeadIds ?? null });
}

/**
 * v559 (Wunsch vom 26.12., 16:17: „ich will, dass man die anerkannten auch anklicken kann, sodass man sieht, welche Leads ausbezahlt werden“):
 * die validierten (und offenen) Leads der Plattformen – Lead für Lead, genau die Zählung von „Umsatz aus Plattformen“ im Dashboard.
 */
export async function platformMoneyEntriesFor(db: Db, tenantId: number, range: { from?: Date; until?: Date; categoryIds?: number[] | null; onlyAccountIds?: number[] | null; onlyLeadIds?: ReadonlySet<number> | null }) {
  const rows = await loadReportRows(db, tenantId);
  return platformMoneyEntries({ ...rows, from: range.from ?? new Date(0), until: range.until ?? new Date(), categoryIds: range.categoryIds ?? null, onlyAccountIds: range.onlyAccountIds ?? null, onlyLeadIds: range.onlyLeadIds ?? null }).entries;
}

/**
 * Kontingente eines Partnerkontos setzen oder entfernen (seit v378, seit v407 mehrere – jedes mit Sparten): „30 Leads je Woche – Photovoltaik“.
 * `quotas` ist die ganze Liste (leer = keine). Ohne `quotas` gilt wie bis v406: `amount` + `period` = ein Kontingent für alle Sparten (leer oder 0 = keins).
 * Eine Sparte, die es im Lead-Bereich nicht gibt, lehnt die Software ab. quotaAmount/quotaPeriod spiegeln das erste Kontingent (für ältere Stellen).
 * Die Auslieferung ändert sich dadurch nicht – das Kontingent ist die Messlatte der Statistik („noch nachschieben“).
 */
export async function setPartnerQuota(db: Db, tenantId: number, input: { accountId: number; amount?: number | null; period?: QuotaPeriod; quotas?: Array<{ amount: number; period: QuotaPeriod; categoryIds?: number[] | null }> }) {
  const rules = input.quotas ? cleanQuotaRules(input.quotas) : input.amount && input.amount > 0 ? [{ amount: Math.min(Math.floor(input.amount), 1_000_000), period: input.period ?? "week", categoryIds: null }] : [];
  const wanted = Array.from(new Set(rules.flatMap((rule) => rule.categoryIds ?? [])));
  if (wanted.length) {
    const known = await db.select({ id: leadCategories.id }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), inArray(leadCategories.id, wanted)));
    if (known.length !== wanted.length) throw new Error("Eine gewählte Kategorie gibt es nicht mehr – bitte die Kategorien neu wählen.");
  }
  const first = rules[0]; const period: QuotaPeriod = first?.period ?? input.period ?? "week";
  const columns = { quotas: rules, quotaAmount: first?.amount ?? null, quotaPeriod: period };
  const result = { success: true as const, quotas: rules, amount: first?.amount ?? null, period };
  if (input.accountId < 0) {
    // Karte eines Käufers ohne Konto (seit v383): Das Kontingent braucht einen Platz – ein Konto „api“ für diesen Käufer, ohne Rückmeldung.
    const buyerUserId = -input.accountId;
    const member = (await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, buyerUserId))).limit(1))[0];
    if (!member) throw new Error("Der Käufer wurde nicht gefunden.");
    const known = (await db.select({ id: partnerAccounts.id }).from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.buyerUserId, buyerUserId), ne(partnerAccounts.provider, "hlrlookup"))).orderBy(partnerAccounts.id).limit(1))[0];
    if (known) { await db.update(partnerAccounts).set(columns).where(eq(partnerAccounts.id, known.id)); return result; }
    if (!rules.length) return result;
    await db.insert(partnerAccounts).values({ tenantId, provider: "api", buyerUserId, label: null, enabled: true, ...columns });
    return result;
  }
  const account = (await db.select({ id: partnerAccounts.id, provider: partnerAccounts.provider }).from(partnerAccounts).where(and(eq(partnerAccounts.id, input.accountId), eq(partnerAccounts.tenantId, tenantId))).limit(1))[0];
  if (!account || account.provider === "hlrlookup") throw new Error("Das Partnerkonto wurde nicht gefunden.");
  // Ein Konto „api“ hält nur Kontingente: ohne Kontingent hat es keinen Zweck mehr – der Käufer behält seine Karte auch ohne Konto
  if (!rules.length && account.provider === "api") { await db.delete(partnerAccounts).where(eq(partnerAccounts.id, account.id)); return result; }
  await db.update(partnerAccounts).set(columns).where(eq(partnerAccounts.id, account.id));
  return result;
}

export async function partnerContacts(db: Db, tenantId: number, query: ReportQuery & { accountId: number; status?: ContactFilter; search?: string; offset?: number; limit?: number }, /** v445: Lieferanten-Filter */ supplierLeadIds: ReadonlySet<number> | null = null) {
  const range = reportFilter(query); const loaded = await loadReportRows(db, tenantId); const rows = { ...loaded, deliveries: onlyLeads(loaded.deliveries, supplierLeadIds), transactions: onlyLeads(loaded.transactions, supplierLeadIds) };
  const leadIds = Array.from(new Set(rows.deliveries.filter((row) => row.accountId === query.accountId).map((row) => row.leadId)));
  const leadRows: ReportLead[] = [];
  for (let index = 0; index < leadIds.length; index += 800) {
    const part = await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, city: leads.city, categoryId: leads.categoryId }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds.slice(index, index + 800))));
    leadRows.push(...part.map((lead) => ({ id: lead.id, publicId: lead.publicId, name: leadDisplayName(lead) || lead.company || "", city: lead.city, categoryId: lead.categoryId })));
  }
  const categories = await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)); const categoryName = new Map(categories.map((row) => [row.id, row.name]));
  const list = listPartnerContacts({ accountId: query.accountId, ...rows, leads: leadRows, filter: range.filter, status: query.status, search: query.search, offset: query.offset, limit: query.limit });
  return { total: list.total, rows: list.rows.map((row) => ({ ...row, categoryName: row.categoryId ? categoryName.get(row.categoryId) ?? null : null })) };
}

/**
 * v481: Stornos der Plattformen für das Menü „Reklamationen“ – jede stornierte Transaktion mit Lead, ihr Konto (Plattform) und dessen Käufer.
 * Nur lesen: Hier wird nichts entschieden und nichts geändert.
 */
export async function platformCancellations(db: Db, tenantId: number) {
  const rows = await db.select({ id: partnerTransactions.id, accountId: partnerTransactions.accountId, leadId: partnerTransactions.leadId, reason: partnerTransactions.cancelReason, processedAt: partnerTransactions.processedAt, transactionAt: partnerTransactions.transactionAt, createdAt: partnerTransactions.createdAt, provider: partnerAccounts.provider, label: partnerAccounts.label, buyerUserId: partnerAccounts.buyerUserId, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, city: leads.city, categoryId: leads.categoryId })
    .from(partnerTransactions).innerJoin(partnerAccounts, eq(partnerAccounts.id, partnerTransactions.accountId)).innerJoin(leads, eq(leads.id, partnerTransactions.leadId))
    .where(and(eq(partnerTransactions.tenantId, tenantId), eq(partnerTransactions.status, "cancelled"), eq(leads.tenantId, tenantId)));
  const buyerIds = Array.from(new Set(rows.map((row) => row.buyerUserId).filter((id): id is number => typeof id === "number")));
  const buyers = buyerIds.length ? await db.select({ id: users.id, name: users.name, company: users.company }).from(users).where(inArray(users.id, buyerIds)) : [];
  const buyerName = new Map(buyers.map((row) => [row.id, row.company ?? row.name ?? null]));
  return buildPlatformCancellations(rows.map((row) => ({ id: row.id, accountId: row.accountId, leadId: row.leadId!, provider: row.provider, label: row.label, buyerName: row.buyerUserId ? buyerName.get(row.buyerUserId) ?? null : null, publicId: row.publicId, name: leadDisplayName(row) || row.company || row.publicId, city: row.city, categoryId: row.categoryId, processedAt: row.processedAt, transactionAt: row.transactionAt ?? row.createdAt, reason: row.reason })));
}

/* ------------------------------------------------------------------ Transaktionen speichern */

export type IncomingTransaction = {
  externalId: string; reference?: string | null; leadId: number | null; status: "open" | "confirmed" | "cancelled";
  transactionAt?: Date | null; processedAt?: Date | null; paidAt?: Date | null; commission?: number | null;
  /** v402: ausgezahlt, aber ohne Datum vom Partner – gilt nur, wenn die Transaktion noch kein Auszahlungsdatum hat (ein wiederholter Aufruf verschiebt es nicht) */ paidSince?: Date | null;
  /** v403: Der Zeitpunkt der Transaktion gilt vom ersten Aufruf an und wird nicht mehr verschoben (WattFox schickt ihn bei jeder Änderung mit). */ keepTransactionAt?: boolean;
  campaignId?: string | null; campaignName?: string | null; partnerCategory?: string | null; subId?: string | null; cancelReason?: string | null; raw?: unknown;
};
const clip = (value: string | null | undefined, max: number) => { const text = String(value ?? "").trim(); return text ? text.slice(0, max) : null; };
/**
 * Transaktion anlegen oder aktualisieren (Konto + Partner-Nummer). Ein Statuswechsel setzt den Bearbeitungszeitpunkt, falls der Partner keinen nennt;
 * vorhandene Angaben werden nicht mit „leer“ überschrieben. Meldet, ob die Transaktion neu ist und ob sie gerade storniert wurde.
 */
export async function upsertPartnerTransaction(db: Db, tenantId: number, accountId: number, tx: IncomingTransaction, now = new Date()): Promise<{ created: boolean; changed: boolean; newlyCancelled: boolean }> {
  const externalId = clip(tx.externalId, 160); if (!externalId) return { created: false, changed: false, newlyCancelled: false };
  const known = (await db.select().from(partnerTransactions).where(and(eq(partnerTransactions.accountId, accountId), eq(partnerTransactions.externalId, externalId))).limit(1))[0];
  const decided = tx.status !== "open";
  if (!known) {
    await db.insert(partnerTransactions).values({ tenantId, accountId, externalId, reference: clip(tx.reference, 160), leadId: tx.leadId, status: tx.status, transactionAt: tx.transactionAt ?? now, processedAt: decided ? tx.processedAt ?? tx.paidAt ?? now : null, paidAt: tx.status === "confirmed" ? tx.paidAt ?? tx.paidSince ?? null : null, commission: String(Math.max(0, Number(tx.commission) || 0).toFixed(2)), campaignId: clip(tx.campaignId, 120), campaignName: clip(tx.campaignName, 240), partnerCategory: clip(tx.partnerCategory, 160), subId: clip(tx.subId, 120), cancelReason: tx.status === "cancelled" ? clip(tx.cancelReason, 255) : null, raw: (tx.raw ?? null) as never });
    return { created: true, changed: true, newlyCancelled: tx.status === "cancelled" };
  }
  const patch: Partial<typeof partnerTransactions.$inferInsert> = {};
  if (tx.leadId && known.leadId !== tx.leadId) patch.leadId = tx.leadId;
  if (known.status !== tx.status) { patch.status = tx.status; patch.processedAt = decided ? tx.processedAt ?? tx.paidAt ?? now : null; }
  else if (decided && tx.processedAt && (!known.processedAt || known.processedAt.getTime() !== tx.processedAt.getTime())) patch.processedAt = tx.processedAt;
  if (tx.status === "confirmed" && tx.paidAt && (!known.paidAt || known.paidAt.getTime() !== tx.paidAt.getTime())) patch.paidAt = tx.paidAt;
  else if (tx.status === "confirmed" && !tx.paidAt && tx.paidSince && !known.paidAt) patch.paidAt = tx.paidSince;
  if (tx.status !== "confirmed" && known.paidAt) patch.paidAt = null;
  if (tx.transactionAt && (!known.transactionAt || known.transactionAt.getTime() !== tx.transactionAt.getTime()) && !(tx.keepTransactionAt && known.transactionAt)) patch.transactionAt = tx.transactionAt;
  if (tx.commission !== undefined && tx.commission !== null && Number(known.commission) !== Number(tx.commission)) patch.commission = String(Math.max(0, Number(tx.commission) || 0).toFixed(2));
  for (const [key, max] of [["reference", 160], ["campaignId", 120], ["campaignName", 240], ["partnerCategory", 160], ["subId", 120]] as const) { const value = clip(tx[key], max); if (value && known[key] !== value) patch[key] = value; }
  if (tx.status === "cancelled") { const reason = clip(tx.cancelReason, 255); if (reason && known.cancelReason !== reason) patch.cancelReason = reason; }
  if (!Object.keys(patch).length) return { created: false, changed: false, newlyCancelled: false };
  if (tx.raw !== undefined) patch.raw = tx.raw as never;
  await db.update(partnerTransactions).set(patch).where(eq(partnerTransactions.id, known.id));
  return { created: false, changed: true, newlyCancelled: tx.status === "cancelled" && known.status !== "cancelled" };
}
