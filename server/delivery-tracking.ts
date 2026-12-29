/**
 * v576 – API Controlling → „Tracking“ (Wunsch vom 29.12., 14:21): wann die Leads mit „Kontingent voll“ nachgeliefert wurden und wann die Kombi-Leads
 * rausgingen. Nur lesen. Die Rechnung steht in shared/delivery-tracking.ts (dieselbe für die Vorschau).
 */
import { and, eq, gte, inArray, like, or, sql } from "drizzle-orm";
import { leadCategories, leadDeliveries, leadStatusEvents, leads, orders } from "../drizzle/schema";
import { buildDeliveryTracking, TRACKING_LOOKBACK_DAYS, TRACKING_NOTE_PREFIXES, type DeliveryTracking, type TrackDeliveryInput, type TrackLeadInput, type TrackNoteInput } from "../shared/delivery-tracking";
import { QUOTA_FULL_NOW_NOTE } from "../shared/quota-full";
import { QUOTA_WAIT_PREFIX } from "../shared/quota-gate";
import { leadDisplayName } from "../shared/lead-fields";
import type { Db } from "./lead-pipeline";

const SHIPPED = ["angeboten", "angenommen", "reklamiert"] as const;
const CHUNK = 800;

export async function deliveryTracking(db: Db, tenantId: number, range: { from: Date | null; to: Date | null }): Promise<DeliveryTracking> {
  // wo der Beginn des Wartens frühestens liegen kann – ein Lead, der vor dem Zeitraum zu warten begann, kann im Zeitraum nachgeliefert worden sein
  const since = range.from ? new Date(range.from.getTime() - TRACKING_LOOKBACK_DAYS * 86_400_000) : null;
  const [waited, marked] = await Promise.all([
    db.selectDistinct({ leadId: leadStatusEvents.leadId }).from(leadStatusEvents)
      .where(and(eq(leadStatusEvents.tenantId, tenantId), like(leadStatusEvents.note, `${QUOTA_WAIT_PREFIX}%`), since ? gte(leadStatusEvents.occurredAt, since) : undefined)),
    db.select({ id: leads.id }).from(leads)
      .where(and(eq(leads.tenantId, tenantId), or(sql`JSON_EXTRACT(${leads.metadata}, '$.kombi') IS NOT NULL`, sql`JSON_EXTRACT(${leads.metadata}, '$.quotaRefill') IS NOT NULL`, sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`), since ? gte(leads.createdAt, since) : undefined)),
  ]);
  const ids = Array.from(new Set([...waited.map((row) => row.leadId), ...marked.map((row) => row.id)]));
  if (!ids.length) return buildDeliveryTracking({ leads: [], notes: [], deliveries: [] });
  const [categories, orderRows] = await Promise.all([
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
    db.select({ id: orders.id, name: orders.name, orderNumber: orders.orderNumber }).from(orders).where(eq(orders.tenantId, tenantId)),
  ]);
  const categoryName = new Map(categories.map((row) => [row.id, row.name])); const orderName = new Map(orderRows.map((row) => [row.id, row.name || row.orderNumber || null]));
  const leadInputs: TrackLeadInput[] = []; const notes: TrackNoteInput[] = []; const deliveries: TrackDeliveryInput[] = [];
  for (let index = 0; index < ids.length; index += CHUNK) {
    const part = ids.slice(index, index + CHUNK);
    const [leadRows, noteRows, deliveryRows] = await Promise.all([
      db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company, categoryId: leads.categoryId, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, part))),
      db.select({ leadId: leadStatusEvents.leadId, at: leadStatusEvents.occurredAt, note: leadStatusEvents.note }).from(leadStatusEvents)
        .where(and(eq(leadStatusEvents.tenantId, tenantId), inArray(leadStatusEvents.leadId, part), or(...TRACKING_NOTE_PREFIXES.map((prefix) => like(leadStatusEvents.note, `${prefix}%`)), eq(leadStatusEvents.note, QUOTA_FULL_NOW_NOTE)))),
      db.select({ leadId: leadDeliveries.leadId, at: leadDeliveries.occurredAt, buyerName: leadDeliveries.buyerName, orderId: leadDeliveries.orderId }).from(leadDeliveries)
        .where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.leadId, part), inArray(leadDeliveries.result, [...SHIPPED]))),
    ]);
    for (const lead of leadRows) leadInputs.push({ id: lead.id, publicId: lead.publicId, name: leadDisplayName(lead) || lead.publicId, categoryName: categoryName.get(lead.categoryId ?? 0) ?? "", metadata: lead.metadata });
    notes.push(...noteRows); deliveries.push(...deliveryRows.map((row) => ({ leadId: row.leadId, at: row.at, buyerName: row.buyerName, orderName: row.orderId ? orderName.get(row.orderId) ?? null : null })));
  }
  return buildDeliveryTracking({ leads: leadInputs, notes, deliveries, from: range.from, to: range.to });
}
