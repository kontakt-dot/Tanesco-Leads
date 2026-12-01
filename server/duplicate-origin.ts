import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { deliveryEndpoints, integrationEvents, leads } from "../drizzle/schema";
import { duplicateOriginNotes, needsDuplicateOrigin, type OriginEvent, type OriginLead, type OriginNote, type OriginStatusNote } from "../shared/duplicate-origin";
import { normalizePhone } from "../shared/pipeline-extras";
import type { Db } from "./lead-pipeline";

/**
 * v417: „Woher kennt Wattfox den Kunden?“ fürs Lead-Log (Regeln in shared/duplicate-origin.ts).
 * Nur wenn der Lead eine Dubletten-Antwort hat, lädt die Software die Schnittstellen, die Leads mit derselben E-Mail oder Telefonnummer
 * und deren Übergaben. Es wird nichts gespeichert.
 */
export async function duplicateOriginForLead(db: Db, tenantId: number, lead: OriginLead, ownEvents: OriginEvent[], notes: OriginStatusNote[]): Promise<OriginNote[]> {
  if (!needsDuplicateOrigin(ownEvents, notes)) return [];
  const email = lead.email?.trim().toLowerCase() || null; const phone = normalizePhone(lead.phone);
  const [endpoints, contacts] = await Promise.all([
    db.select({ id: deliveryEndpoints.id, url: deliveryEndpoints.url, bodyTemplate: deliveryEndpoints.bodyTemplate }).from(deliveryEndpoints).where(eq(deliveryEndpoints.tenantId, tenantId)),
    // Telefonnummern stehen in vielen Schreibweisen in der Datenbank – deshalb alle Kontakte des Mandanten, verglichen wird in shared/duplicate-origin.ts
    email || phone ? db.select({ id: leads.id, publicId: leads.publicId, email: leads.email, phone: leads.phone }).from(leads).where(eq(leads.tenantId, tenantId)) : Promise.resolve([] as OriginLead[]),
  ]);
  const same = contacts.filter((item) => item.id === lead.id || (email && item.email?.trim().toLowerCase() === email) || (phone && normalizePhone(item.phone) === phone));
  const ids = Array.from(new Set([lead.id, ...same.map((item) => item.id)]));
  const events = await db.select({ id: integrationEvents.id, leadId: integrationEvents.leadId, endpointId: integrationEvents.endpointId, eventType: integrationEvents.eventType, responseStatus: integrationEvents.responseStatus, responseBody: integrationEvents.responseBody, occurredAt: integrationEvents.occurredAt })
    .from(integrationEvents).where(and(eq(integrationEvents.tenantId, tenantId), inArray(integrationEvents.leadId, ids), isNotNull(integrationEvents.endpointId)));
  return duplicateOriginNotes({ lead, leads: same, endpoints, events, notes });
}
