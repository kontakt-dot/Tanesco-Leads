import { and, eq } from "drizzle-orm";
import { callRecords, leads, memberOperationalSettings, rawContacts } from "../drizzle/schema";
import { collectContactValues, emptyKnown, type KnownContact } from "../shared/contact-privacy";
export { allowedLeadDataValues } from "../shared/contact-privacy";
import type { Db } from "./lead-pipeline";

/**
 * v483 – Qualitätskontrolle „Kontaktdaten verbergen“ (Wunsch vom 10.12.: „… dass er die Kontaktdaten nicht sieht – die sollen zensiert werden,
 * nur der Name soll da sein“). Hier: die Schalter des Teammitglieds lesen und die Kontaktangaben des Kontakts holen, um den es in einer Abfrage geht –
 * damit sie auch im Gesprächstext, in Belegen und im Lead-Log verborgen werden (das Verbergen selbst steht in shared/contact-privacy.ts).
 */

/** Die beiden Schalter der Qualitätskontrolle in einem Zug: „Leads“ (v444) und „Kontaktdaten verbergen“ (v483). Standard: beide aus. */
export async function qualityFlags(db: Db, membershipId: number): Promise<{ leads: boolean; hideContacts: boolean }> {
  const row = (await db.select({ leads: memberOperationalSettings.qualityLeads, hideContacts: memberOperationalSettings.qualityHideContacts }).from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, membershipId)).limit(1))[0];
  return { leads: Boolean(row?.leads), hideContacts: Boolean(row?.hideContacts) };
}

/** Kontaktangaben des Gesprächs (callId) bzw. Leads (publicId) aus der Eingabe einer Abfrage – Rufnummer, E-Mail, PLZ, Ort, Straße. */
export async function knownContactValues(db: Db, tenantId: number, input: unknown): Promise<KnownContact> {
  const known = emptyKnown(); if (!input || typeof input !== "object") return known;
  const raw = input as { callId?: unknown; publicId?: unknown };
  const callId = Number(raw.callId); const publicId = typeof raw.publicId === "string" ? raw.publicId.trim() : "";
  let leadId: number | null = null; let rawContactId: number | null = null;
  if (Number.isInteger(callId) && callId > 0) {
    const call = (await db.select({ phone: callRecords.phone, leadId: callRecords.leadId, rawContactId: callRecords.rawContactId }).from(callRecords).where(and(eq(callRecords.id, callId), eq(callRecords.tenantId, tenantId))).limit(1))[0];
    if (call) { collectContactValues({ phone: call.phone }, known); leadId = call.leadId; rawContactId = call.rawContactId; }
  }
  const leadColumns = { email: leads.email, phone: leads.phone, postcode: leads.postcode, city: leads.city, metadata: leads.metadata };
  const lead = leadId ? (await db.select(leadColumns).from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))).limit(1))[0]
    : publicId ? (await db.select(leadColumns).from(leads).where(and(eq(leads.publicId, publicId), eq(leads.tenantId, tenantId))).limit(1))[0] : undefined;
  if (lead) collectContactValues({ email: lead.email, phone: lead.phone, postcode: lead.postcode, city: lead.city, extra: lead.metadata }, known);
  if (rawContactId) {
    const contact = (await db.select({ email: rawContacts.email, phone: rawContacts.phone, postcode: rawContacts.postcode, city: rawContacts.city, data: rawContacts.data }).from(rawContacts).where(and(eq(rawContacts.id, rawContactId), eq(rawContacts.tenantId, tenantId))).limit(1))[0];
    if (contact) collectContactValues({ email: contact.email, phone: contact.phone, postcode: contact.postcode, city: contact.city, extra: contact.data }, known);
  }
  return known;
}
