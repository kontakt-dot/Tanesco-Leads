/**
 * v542 – „API Controlling“, Reiter „Nicht ausgeliefert“ (Regeln und Texte: shared/not-delivered.ts). Nur lesen: welche freigegebenen Leads bei keinem
 * Käufer sind (wie die Kachel unter „Leads“, ohne Kombi-Leads, die geplant warten) – und je Lead, warum.
 */
import { quotaWaitOf } from "../shared/quota-gate"; // v550
import { and, desc, eq, inArray, isNull, like, ne, or, sql } from "drizzle-orm";
import { callQaConfigs, deliveryChains, deliveryStops, leadCategories, leadStatusEvents, leads, orderOperationalConfigs, orders, suppliers } from "../drizzle/schema";
import { NO_RETRY_NOTE, type ApiProblem } from "../shared/api-errors";
import { retryInfoOf } from "../shared/delivery-retry";
import { leadDisplayName } from "../shared/lead-fields";
import { approvedAtOf, daysBetween, notDeliveredOverview, notDeliveredReason, type NotDeliveredOverview, type NotDeliveredRow } from "../shared/not-delivered";
import type { Db } from "./lead-pipeline";

/** So viele freigegebene Leads werden höchstens erklärt (die ältesten) – mehr liegen in der Praxis nicht herum. */
const MAX_LEADS = 5000;
const numberList = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number).filter((item) => Number.isInteger(item) && item > 0) : []);

export async function notDeliveredLeads(db: Db, tenantId: number, now = new Date()): Promise<NotDeliveredOverview> {
  const { heldKombiLeads } = await import("./kombi-leads");
  const held = await heldKombiLeads(db, tenantId, now).catch(() => [] as Array<{ id: number }>); const heldIds = held.map((row) => row.id);
  const notHeld = heldIds.length ? sql`${leads.id} NOT IN (${sql.join(heldIds.map((id) => sql`${id}`), sql`, `)})` : undefined;
  const leadRows = await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, categoryId: leads.categoryId, supplierId: leads.supplierId, supplierName: leads.supplierName, status: leads.status, metadata: leads.metadata, createdAt: leads.createdAt })
    .from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), eq(leads.status, "genehmigt"), notHeld, sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NULL`)).orderBy(leads.createdAt).limit(MAX_LEADS);
  // v571 (Wunsch vom 28.12., 18:33: „hier überschneidet es sich auch“): Leads, die auf ein volles Kontingent warten, stehen nur unter „Kontingent voll“ – hier nur ihre Zahl
  const quotaWaiting = Number((await db.select({ n: sql<number>`count(*)` }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), eq(leads.status, "genehmigt"), notHeld, sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`)))[0]?.n ?? 0);
  if (!leadRows.length) return notDeliveredOverview([], heldIds.length, quotaWaiting);
  const ids = leadRows.map((row) => row.id);
  // Lead-Log: die Wechsel nach „Freigegeben“ und die Vermerke der Auslieferung – die neuesten zuerst
  const events: Array<{ leadId: number; previousStatus: string | null; nextStatus: string | null; note: string | null; occurredAt: Date }> = [];
  for (let index = 0; index < ids.length; index += 800) {
    events.push(...await db.select({ leadId: leadStatusEvents.leadId, previousStatus: leadStatusEvents.previousStatus, nextStatus: leadStatusEvents.nextStatus, note: leadStatusEvents.note, occurredAt: leadStatusEvents.occurredAt }).from(leadStatusEvents)
      .where(and(eq(leadStatusEvents.tenantId, tenantId), inArray(leadStatusEvents.leadId, ids.slice(index, index + 800)), or(and(eq(leadStatusEvents.nextStatus, "genehmigt"), or(isNull(leadStatusEvents.previousStatus), ne(leadStatusEvents.previousStatus, "genehmigt"))), like(leadStatusEvents.note, "Wartet auf Auslieferung %"), like(leadStatusEvents.note, `${NO_RETRY_NOTE}%`), like(leadStatusEvents.note, "Auslieferung %"))))
      .orderBy(desc(leadStatusEvents.occurredAt), desc(leadStatusEvents.id)));
  }
  const byLead = new Map<number, typeof events>(); for (const event of events) { const list = byLead.get(event.leadId) ?? []; list.push(event); byLead.set(event.leadId, list); }
  // Offene API-Fehler – dieselben wie auf der Seite „API-Fehler“ (letzte 30 Tage)
  const { apiErrorOverview } = await import("./api-errors");
  const problems = new Map<number, ApiProblem>(); for (const problem of (await apiErrorOverview(db, tenantId, { now }).catch(() => null))?.problems ?? []) if (!problems.has(problem.leadId)) problems.set(problem.leadId, problem);
  // Welche Kategorien eine eingeschaltete Auslieferung haben: offene/aktive Auslieferungen (nicht ausgeschaltet) und aktive Ketten mit eingeschaltetem Kunden
  const [orderRows, chainRows, categories, qa, supplierRows] = await Promise.all([
    db.select({ categoryId: orders.categoryId, categoryIds: orderOperationalConfigs.categoryIds, active: orderOperationalConfigs.active }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ["offen", "aktiv"]))),
    db.select({ id: deliveryChains.id, categoryId: deliveryChains.categoryId }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.status, "aktiv"))),
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
    db.select({ autoDeliver: callQaConfigs.autoDeliver }).from(callQaConfigs).where(eq(callQaConfigs.tenantId, tenantId)).limit(1),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.tenantId, tenantId)),
  ]);
  const covered = new Set<number>();
  for (const row of orderRows) if (row.active !== false) { if (row.categoryId) covered.add(row.categoryId); for (const id of numberList(row.categoryIds)) covered.add(id); }
  const chainIds = chainRows.map((row) => row.id);
  const liveChains = new Set(chainIds.length ? (await db.select({ chainId: deliveryStops.chainId }).from(deliveryStops).where(and(inArray(deliveryStops.chainId, chainIds), eq(deliveryStops.active, true)))).map((row) => row.chainId) : []);
  for (const chain of chainRows) if (liveChains.has(chain.id) && chain.categoryId) covered.add(chain.categoryId);
  const categoryName = new Map(categories.map((row) => [row.id, row.name])); const supplierName = new Map(supplierRows.map((row) => [row.id, row.name]));
  const autoDeliver = qa[0]?.autoDeliver ?? true;
  const rows: NotDeliveredRow[] = leadRows.map((lead) => {
    const list = byLead.get(lead.id) ?? []; const approvedAt = approvedAtOf(list.map((event) => ({ previousStatus: event.previousStatus, nextStatus: event.nextStatus, at: event.occurredAt })), lead.createdAt);
    // nur Vermerke seit der (letzten) Freigabe – ältere gehören zu einem früheren Weg des Leads
    const notes = list.filter((event) => event.note && event.occurredAt.getTime() >= approvedAt.getTime() - 60_000).map((event) => ({ note: String(event.note) }));
    const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? lead.metadata as Record<string, unknown> : {};
    const problem = problems.get(lead.id) ?? null; const category = categoryName.get(lead.categoryId) ?? "ohne Kategorie";
    const reason = notDeliveredReason({ quotaWait: quotaWaitOf(lead.metadata) /* v550 */, problem: problem ? { kind: problem.kind, title: problem.title, advice: problem.advice, detail: problem.detail, parts: problem.parts } : null, retry: retryInfoOf(lead.metadata, lead.status), notes, categoryName: category, hasActiveDelivery: covered.has(lead.categoryId), autoDeliver, fromCall: Boolean(meta.callRecordId) });
    return { leadId: lead.id, publicId: lead.publicId, name: leadDisplayName(lead) || lead.company || lead.publicId, categoryId: lead.categoryId, categoryName: category, supplierName: lead.supplierName ?? (lead.supplierId ? supplierName.get(lead.supplierId) ?? null : null), createdAt: lead.createdAt.toISOString(), approvedAt: approvedAt.toISOString(), days: daysBetween(approvedAt, now), reason };
  });
  return notDeliveredOverview(rows, heldIds.length, quotaWaiting);
}
