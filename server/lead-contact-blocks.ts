/**
 * v474 – Sperrliste für Leads (Wunsch vom 09.12.: „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei
 * Gespräche“). Gesperrt wird der Kontakt: seine Rufnummer und seine E-Mail-Adresse (Regeln: shared/lead-contact-blocks.ts).
 *  - Ein gesperrter Kontakt geht an keinen Käufer – geprüft an den beiden Stellen, an denen ein Lead rausgeht (deliverLeadNow, deliverLeadToBuyer).
 *  - Beim Sperren werden alle Leads dieses Kontakts „Deaktiviert“, die bei keinem Käufer liegen; ausgelieferte Leads bleiben, wie sie sind.
 *  - Kommt der Kontakt später noch einmal als Lead herein, bleibt er beim ersten Versuch, ihn auszuliefern, an der Sperrliste hängen.
 *  - „Sperre aufheben“ gibt den Leads, die wegen der Sperre deaktiviert wurden, ihren Status von vorher zurück.
 * Die Sperrliste der E-Mail-Kampagnen (blockLeads, Vertriebspipeline) ist etwas anderes und bleibt, wie sie ist.
 */
import { and, asc, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { callRecords, leadContactBlocks, leadStatusEvents, leads, users } from "../drizzle/schema";
import { BLOCK_DEACTIVATES, BLOCK_NOTE_PREFIX, UNBLOCK_NOTE, blockCaughtNote, blockEmail, blockLogNote, blockPhone, blockReasonText, blockSince, type BlockReason } from "../shared/lead-contact-blocks";
import type { Db } from "./lead-pipeline";

export type ContactBlockRow = typeof leadContactBlocks.$inferSelect;
type Contact = { phone?: string | null; email?: string | null; country?: string | null };
type LeadStatus = (typeof leads.$inferSelect)["status"];

const byValues = (tenantId: number, phone: string | null, email: string | null): SQL | undefined => {
  const match = phone && email ? or(eq(leadContactBlocks.phone, phone), eq(leadContactBlocks.email, email)) : phone ? eq(leadContactBlocks.phone, phone) : email ? eq(leadContactBlocks.email, email) : undefined;
  return match ? and(eq(leadContactBlocks.tenantId, tenantId), match) : undefined;
};

/** Steht dieser Kontakt auf der Sperrliste? Es genügt, dass Rufnummer ODER E-Mail-Adresse übereinstimmt – der älteste Eintrag wird genannt. */
export async function findLeadBlock(db: Db, tenantId: number, contact: Contact): Promise<ContactBlockRow | null> {
  const where = byValues(tenantId, blockPhone(contact.phone, contact.country), blockEmail(contact.email));
  if (!where) return null;
  return (await db.select().from(leadContactBlocks).where(where).orderBy(asc(leadContactBlocks.id)).limit(1))[0] ?? null;
}

/**
 * Ein Lead soll raus, sein Kontakt ist aber gesperrt: Liegt er bei keinem Käufer, wird er „Deaktiviert“ – mit Vermerk im Lead-Log.
 * Sonst nur der Vermerk (einmal). So bleibt auch ein Lead hängen, der erst nach dem Sperren hereinkam.
 */
export async function catchBlockedLead(db: Db, tenantId: number, lead: { id: number; status: string }, entry: ContactBlockRow, actorUserId: number | null): Promise<void> {
  const note = blockCaughtNote(entry);
  const current = (await db.select({ status: leads.status }).from(leads).where(eq(leads.id, lead.id)).limit(1))[0]?.status ?? (lead.status as LeadStatus);
  if (BLOCK_DEACTIVATES.has(current)) {
    await db.update(leads).set({ status: "deaktiviert" }).where(eq(leads.id, lead.id));
    await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: current, nextStatus: "deaktiviert", actorUserId, note });
    return;
  }
  const last = (await db.select({ note: leadStatusEvents.note }).from(leadStatusEvents).where(eq(leadStatusEvents.leadId, lead.id)).orderBy(desc(leadStatusEvents.id)).limit(1))[0];
  if (last?.note !== note) await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: current, nextStatus: current, actorUserId, note });
}

/** Verkaufs-Leads mit dieser Rufnummer oder E-Mail-Adresse – grob in der Datenbank gesucht, genau hier verglichen (einheitliche Schreibweise). */
async function leadsOfContact(db: Db, tenantId: number, phone: string | null, email: string | null) {
  const conditions: SQL[] = [];
  if (email) conditions.push(sql`LOWER(TRIM(${leads.email})) = ${email}`);
  const tail = phone ? phone.replace(/\D/g, "").slice(-7) : "";
  if (tail.length >= 6) conditions.push(sql`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${leads.phone}, ' ', ''), '-', ''), '/', ''), '(', ''), ')', ''), '.', '') LIKE ${`%${tail}`}`);
  if (!conditions.length) return [];
  const rows = await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status, phone: leads.phone, email: leads.email, country: leads.country }).from(leads)
    .where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), conditions.length === 1 ? conditions[0] : or(...conditions)));
  return rows.filter((row) => (phone && blockPhone(row.phone, row.country) === phone) || (email && blockEmail(row.email) === email));
}

/** Alle Leads des Kontakts, die bei keinem Käufer liegen, werden „Deaktiviert“; an ausgelieferten steht nur der Vermerk. Gibt zurück, wie viele deaktiviert wurden. */
async function deactivateLeadsOfContact(db: Db, tenantId: number, contact: { phone: string | null; email: string | null }, entry: Pick<ContactBlockRow, "reason" | "note">, source: string | null, actorUserId: number | null): Promise<number> {
  let count = 0; const note = blockLogNote(entry, source);
  for (const lead of await leadsOfContact(db, tenantId, contact.phone, contact.email)) {
    if (lead.status === "deaktiviert") continue;
    if (BLOCK_DEACTIVATES.has(lead.status)) {
      await db.update(leads).set({ status: "deaktiviert" }).where(eq(leads.id, lead.id));
      await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "deaktiviert", actorUserId, note });
      count += 1;
    } else {
      await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note: `${note} Dieser Lead ist schon ausgeliefert und bleibt, wie er ist.`.slice(0, 900) });
    }
  }
  return count;
}

export type BlockContactsInput = { leadIds?: number[]; callId?: number | null; reason: BlockReason; note?: string | null; source?: string | null };
export type BlockContactsResult = { /** neu gesperrte Kontakte */ blocked: number; /** standen schon auf der Liste */ already: number; /** ohne Rufnummer und ohne E-Mail-Adresse */ skipped: number; /** Leads, die dadurch „Deaktiviert“ wurden */ deactivated: number; names: string[] };

/**
 * Kontakte sperren – über Leads (Leads, API-Fehler) oder über ein Gespräch (dessen Rufnummer und der Lead dazu).
 * Auf die Liste kommt nur, was dort noch nicht steht (je Rufnummer und je E-Mail-Adresse); die Leads des Kontakts werden in jedem Fall deaktiviert.
 */
export async function blockContacts(db: Db, tenantId: number, actorUserId: number | null, input: BlockContactsInput): Promise<BlockContactsResult> {
  type Target = { phone: string | null; email: string | null; leadId: number | null; callId: number | null; name: string | null };
  const targets: Target[] = []; const nameOf = (lead: { firstName: string | null; lastName: string | null; publicId: string }) => [lead.firstName, lead.lastName].filter(Boolean).join(" ").trim() || lead.publicId;
  const leadIds = Array.from(new Set(input.leadIds ?? []));
  if (leadIds.length) {
    const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)));
    for (const lead of rows) { if (lead.kind !== "verkauf") continue; targets.push({ phone: blockPhone(lead.phone, lead.country), email: blockEmail(lead.email), leadId: lead.id, callId: null, name: nameOf(lead) }); }
  }
  if (input.callId) {
    const call = (await db.select({ id: callRecords.id, phone: callRecords.phone, leadId: callRecords.leadId }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.id, input.callId))).limit(1))[0];
    if (!call) throw new Error("Das Gespräch wurde nicht gefunden.");
    const lead = call.leadId ? (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.id, call.leadId))).limit(1))[0] : undefined;
    const callPhone = blockPhone(call.phone, lead?.country); const leadPhone = lead && lead.kind === "verkauf" ? blockPhone(lead.phone, lead.country) : null;
    if (lead && lead.kind === "verkauf") targets.push({ phone: leadPhone ?? callPhone, email: blockEmail(lead.email), leadId: lead.id, callId: call.id, name: nameOf(lead) });
    if (callPhone && (!lead || lead.kind !== "verkauf" || (leadPhone && leadPhone !== callPhone))) targets.push({ phone: callPhone, email: null, leadId: null, callId: call.id, name: lead ? nameOf(lead) : null }); // die Nummer des Gesprächs selbst
  }
  const result: BlockContactsResult = { blocked: 0, already: 0, skipped: 0, deactivated: 0, names: [] };
  const note = input.note?.trim().slice(0, 300) || null; const source = input.source?.trim().slice(0, 40) || null;
  for (const target of targets) {
    if (!target.phone && !target.email) { result.skipped += 1; continue; }
    const phoneOpen = target.phone ? !(await db.select({ id: leadContactBlocks.id }).from(leadContactBlocks).where(and(eq(leadContactBlocks.tenantId, tenantId), eq(leadContactBlocks.phone, target.phone))).limit(1))[0] : false;
    const emailOpen = target.email ? !(await db.select({ id: leadContactBlocks.id }).from(leadContactBlocks).where(and(eq(leadContactBlocks.tenantId, tenantId), eq(leadContactBlocks.email, target.email))).limit(1))[0] : false;
    if (phoneOpen || emailOpen) {
      await db.insert(leadContactBlocks).values({ tenantId, phone: phoneOpen ? target.phone : null, email: emailOpen ? target.email : null, reason: input.reason, note, source, leadId: target.leadId, callId: target.callId, name: target.name?.slice(0, 200) ?? null, createdByUserId: actorUserId });
      result.blocked += 1; if (target.name && !result.names.includes(target.name)) result.names.push(target.name);
    } else result.already += 1;
    result.deactivated += await deactivateLeadsOfContact(db, tenantId, target, { reason: input.reason, note }, source, actorUserId);
  }
  result.names = result.names.slice(0, 5);
  return result;
}

/**
 * Sperre aufheben: Der Eintrag verschwindet. Leads, die wegen der Sperrliste deaktiviert wurden, bekommen ihren Status von vorher zurück –
 * außer ein anderer Eintrag sperrt sie weiter oder jemand hat sie von Hand deaktiviert.
 */
export async function unblockContact(db: Db, tenantId: number, actorUserId: number | null, id: number): Promise<{ restored: number }> {
  const entry = (await db.select().from(leadContactBlocks).where(and(eq(leadContactBlocks.tenantId, tenantId), eq(leadContactBlocks.id, id))).limit(1))[0];
  if (!entry) throw new Error("Der Eintrag steht nicht mehr auf der Sperrliste.");
  await db.delete(leadContactBlocks).where(eq(leadContactBlocks.id, entry.id));
  let restored = 0;
  for (const lead of await leadsOfContact(db, tenantId, entry.phone, entry.email)) {
    if (lead.status !== "deaktiviert") continue;
    if (await findLeadBlock(db, tenantId, lead)) continue; // ein anderer Eintrag sperrt den Kontakt weiter
    // der Schritt, mit dem der Lead „Deaktiviert“ wurde (spätere Vermerke an einem schon deaktivierten Lead zählen nicht)
    const event = (await db.select({ previousStatus: leadStatusEvents.previousStatus, note: leadStatusEvents.note }).from(leadStatusEvents).where(and(eq(leadStatusEvents.leadId, lead.id), eq(leadStatusEvents.nextStatus, "deaktiviert"), ne(leadStatusEvents.previousStatus, "deaktiviert"))).orderBy(desc(leadStatusEvents.id)).limit(1))[0];
    if (!event || !String(event.note ?? "").startsWith(BLOCK_NOTE_PREFIX)) continue; // von Hand deaktiviert – das bleibt
    const back = (event.previousStatus && BLOCK_DEACTIVATES.has(event.previousStatus) ? event.previousStatus : "neu") as LeadStatus;
    await db.update(leads).set({ status: back }).where(eq(leads.id, lead.id));
    await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: "deaktiviert", nextStatus: back, actorUserId, note: UNBLOCK_NOTE });
    restored += 1;
  }
  return { restored };
}

/** Die Sperrliste – neueste zuerst, mit dem, der gesperrt hat, und dem Lead dazu (höchstens 500 Einträge). Nur für interne Zugänge. */
export async function listBlocks(db: Db, tenantId: number) {
  const rows = await db.select({ block: leadContactBlocks, by: users.name, leadPublicId: leads.publicId }).from(leadContactBlocks)
    .leftJoin(users, eq(users.id, leadContactBlocks.createdByUserId)).leftJoin(leads, eq(leads.id, leadContactBlocks.leadId))
    .where(eq(leadContactBlocks.tenantId, tenantId)).orderBy(desc(leadContactBlocks.id)).limit(500);
  return rows.map(({ block, by, leadPublicId }) => ({ id: block.id, phone: block.phone, email: block.email, reason: block.reason, reasonText: blockReasonText(block), note: block.note, source: block.source, name: block.name, leadPublicId: leadPublicId ?? null, callId: block.callId, createdAt: block.createdAt, createdBy: by ?? null }));
}

/** Für die Knöpfe „Kontakt sperren“: Ist der Kontakt dieser Leads bzw. dieses Gesprächs gesperrt – und seit wann, warum? */
export async function blockState(db: Db, tenantId: number, input: { leadIds?: number[]; callId?: number | null }): Promise<{ blocked: boolean; total: number; entries: Array<{ id: number; text: string; name: string | null }> }> {
  const contacts: Contact[] = [];
  const leadIds = Array.from(new Set(input.leadIds ?? []));
  if (leadIds.length) contacts.push(...await db.select({ phone: leads.phone, email: leads.email, country: leads.country }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds))));
  if (input.callId) {
    const call = (await db.select({ phone: callRecords.phone, leadId: callRecords.leadId }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.id, input.callId))).limit(1))[0];
    if (call) { contacts.push({ phone: call.phone }); if (call.leadId) contacts.push(...await db.select({ phone: leads.phone, email: leads.email, country: leads.country }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.id, call.leadId)))); }
  }
  const found = new Map<number, ContactBlockRow>();
  for (const contact of contacts) { const entry = await findLeadBlock(db, tenantId, contact); if (entry) found.set(entry.id, entry); }
  const entries = Array.from(found.values()).map((entry) => ({ id: entry.id, text: blockSince(entry), name: entry.name }));
  return { blocked: entries.length > 0, total: contacts.length, entries };
}
