/**
 * v571 – Listen zum Herunterladen unter „API Controlling“ (Wünsche vom 28.12., 16:54 und 16:59) und die fehlgeschlagenen Gespräche als Leads.
 * Nur lesen: es wird nichts geändert und nichts gesendet. Die Rechnung der Tabelle steht in shared/controlling-export.ts (dieselbe für die Vorschau).
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { categoryFields, leadCategories, leadDeliveries, leads, suppliers } from "../drizzle/schema";
import { FAILURE_LABEL, failureKindOf } from "../shared/call-failure";
import { CONTROLLING_EXPORT_LIMIT, FAILED_LEADS_SHOWN, controllingExportTable, exportStamp, type ControllingExportArea, type ControllingExportItem, type FailedCallLeads } from "../shared/controlling-export";
import type { ExportLead, LeadTable } from "../shared/lead-export";
import { leadDisplayName } from "../shared/lead-fields";
import { notDeliveredLabel } from "../shared/not-delivered";
import { failedCallsForLeads } from "./call-qa";
import type { Db } from "./lead-pipeline";
import { notDeliveredLeads } from "./not-delivered";

type CallFilter = Parameters<typeof failedCallsForLeads>[2];
export type ControllingExportOptions = { area: ControllingExportArea; /** nur diese Leads (die angezeigten oder ausgewählten) */ publicIds?: string[] | null; /** nur diese Gespräche */ callIds?: number[] | null; /** Auswahl der Gespräche (Zeitraum, Kampagnen) */ calls?: CallFilter;
  /** v576: Zeitraum des Trackings (Zeitpunkt der Auslieferung) */ tracking?: { from: Date | null; to: Date | null } };

/** die Leads mit Lieferant und letzter Auslieferung – wie bei „Leads exportieren“ */
async function exportLeads(db: Db, tenantId: number, leadIds: number[]): Promise<Map<number, ExportLead & { id: number }>> {
  const ids = Array.from(new Set(leadIds.filter((id) => Number.isInteger(id) && id > 0))); const out = new Map<number, ExportLead & { id: number }>(); if (!ids.length) return out;
  const supplierRows = await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.tenantId, tenantId)); const supplierName = new Map(supplierRows.map((row) => [row.id, row.name]));
  for (let index = 0; index < ids.length; index += 800) {
    const part = ids.slice(index, index + 800);
    const [rows, deliveries] = await Promise.all([
      db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, part))),
      db.select({ leadId: leadDeliveries.leadId, buyerName: leadDeliveries.buyerName, occurredAt: leadDeliveries.occurredAt }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.leadId, part), inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"]))).orderBy(desc(leadDeliveries.occurredAt)),
    ]);
    const latest = new Map<number, (typeof deliveries)[number]>(); for (const row of deliveries) if (!latest.has(row.leadId)) latest.set(row.leadId, row);
    for (const lead of rows) out.set(lead.id, { ...lead, supplierName: lead.supplierName ?? (lead.supplierId ? supplierName.get(lead.supplierId) ?? null : null), buyerName: latest.get(lead.id)?.buyerName ?? null, deliveredAt: latest.get(lead.id)?.occurredAt ?? null });
  }
  return out;
}
async function categoriesAndFields(db: Db, tenantId: number) {
  return Promise.all([
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)).orderBy(asc(leadCategories.name)),
    db.select({ categoryId: categoryFields.categoryId, fieldKey: categoryFields.fieldKey, label: categoryFields.label }).from(categoryFields).where(eq(categoryFields.tenantId, tenantId)).orderBy(asc(categoryFields.categoryId), asc(categoryFields.sortOrder), asc(categoryFields.id)),
  ]);
}

/** Die Datei eines Bereichs: „Nicht ausgeliefert“, „Kontingent voll“ oder die Leads der fehlgeschlagenen Gespräche. */
export async function controllingExport(db: Db, tenantId: number, options: ControllingExportOptions): Promise<LeadTable & { count: number }> {
  const wanted = options.publicIds?.length ? new Set(options.publicIds) : null; let items: ControllingExportItem[] = [];
  if (options.area === "nicht_ausgeliefert") {
    const overview = await notDeliveredLeads(db, tenantId); const rows = overview.rows.filter((row) => !wanted || wanted.has(row.publicId)).slice(0, CONTROLLING_EXPORT_LIMIT);
    const found = await exportLeads(db, tenantId, rows.map((row) => row.leadId));
    items = rows.map((row) => ({ lead: found.get(row.leadId) ?? null, categoryId: row.categoryId, extra: [notDeliveredLabel(row.reason.kind), row.reason.title, row.reason.todo, exportStamp(row.approvedAt)] }));
  } else if (options.area === "tracking") { // v576: die Zeilen des Trackings im Zeitraum – wann raus, an wen, Art, wie, seit wann gewartet
    const { deliveryTracking } = await import("./delivery-tracking"); const { trackKindsText, waitedText } = await import("../shared/delivery-tracking");
    const tracking = await deliveryTracking(db, tenantId, options.tracking ?? { from: null, to: null }); const rows = tracking.rows.filter((row) => !wanted || wanted.has(row.publicId)).slice(0, CONTROLLING_EXPORT_LIMIT);
    const found = await exportLeads(db, tenantId, rows.map((row) => row.leadId));
    items = rows.map((row) => ({ lead: found.get(row.leadId) ?? null, extra: [exportStamp(row.deliveredAt), row.orderName ? `${row.buyerName} (Auslieferung „${row.orderName}“)` : row.buyerName, trackKindsText(row.kinds), row.how, exportStamp(row.waitedSince), waitedText(row.waitedHours)] }));
  } else if (options.area === "kontingent") {
    const { quotaFullOverview } = await import("./quota-gate"); const overview = await quotaFullOverview(db, tenantId);
    const rows = overview.groups.flatMap((group) => group.leads.map((lead) => ({ who: group.who, lead }))).filter((row) => !wanted || wanted.has(row.lead.publicId)).slice(0, CONTROLLING_EXPORT_LIMIT);
    const found = await exportLeads(db, tenantId, rows.map((row) => row.lead.leadId));
    items = rows.map((row) => ({ lead: found.get(row.lead.leadId) ?? null, categoryId: row.lead.categoryId, extra: [row.who, exportStamp(row.lead.since), row.lead.stopped ? "nicht mehr von selbst – nur von Hand" : row.lead.when] }));
  } else {
    const onlyCalls = options.callIds?.length ? new Set(options.callIds) : null;
    const calls = (await failedCallsForLeads(db, tenantId, options.calls ?? {}, CONTROLLING_EXPORT_LIMIT)).filter((call) => !onlyCalls || onlyCalls.has(call.id));
    const found = await exportLeads(db, tenantId, calls.map((call) => call.leadId ?? 0));
    items = calls.filter((call) => !wanted || (call.leadId !== null && wanted.has(found.get(call.leadId)?.publicId ?? ""))).map((call) => ({ lead: call.leadId ? found.get(call.leadId) ?? null : null, phone: call.phone, categoryId: call.leadCategoryId, extra: [exportStamp(call.startedAt ?? call.createdAt), call.campaign ?? "", FAILURE_LABEL[failureKindOf(call.error)]] }));
  }
  const [categories, fields] = await categoriesAndFields(db, tenantId);
  const table = controllingExportTable(options.area, items, categories, fields);
  return { ...table, count: table.rows.length };
}

/** v571: die offenen fehlgeschlagenen Gespräche als Leads – Name, Telefon, Kategorie, Kampagne, Zeit und Grund; neueste zuerst. */
export async function failedCallLeads(db: Db, tenantId: number, filter: CallFilter = {}): Promise<FailedCallLeads> {
  const calls = await failedCallsForLeads(db, tenantId, filter, CONTROLLING_EXPORT_LIMIT); const shown = calls.slice(0, FAILED_LEADS_SHOWN);
  const leadIds = Array.from(new Set(shown.map((call) => call.leadId).filter((id): id is number => typeof id === "number")));
  const leadRows = leadIds.length ? await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, phone: leads.phone, categoryId: leads.categoryId, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds))) : [];
  const byId = new Map(leadRows.map((row) => [row.id, row]));
  const categories = await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)); const categoryName = new Map(categories.map((row) => [row.id, row.name]));
  const iso = (value: Date | string | null | undefined) => { if (!value) return null; const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date.toISOString(); };
  return { total: calls.length, rows: shown.map((call) => { const lead = call.leadId ? byId.get(call.leadId) : undefined; return { callId: call.id, at: iso(call.startedAt ?? call.createdAt), campaign: call.campaign, reason: FAILURE_LABEL[failureKindOf(call.error)], lead: lead ? { publicId: lead.publicId, name: leadDisplayName(lead) } : null, phone: (lead?.phone ?? call.phone ?? "").trim(), categoryName: categoryName.get(lead?.categoryId ?? call.leadCategoryId ?? 0) ?? "" }; }) };
}
