/**
 * v520 – Gehört der Lead eines Gesprächs schon einem anderen Käufer? (Regeln: shared/call-lead-owner.ts) Hier werden die Angaben geladen:
 * Kampagnen mit festem Käufer, Lieferungen der Leads und die Kampagne, aus der ein Lead kommt (sein ältestes Gespräch mit Kampagne).
 * Dieses Modul lädt nur – es liefert nichts aus und importiert call-qa nicht (sonst liefen die Module im Kreis).
 */
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { callQaCampaigns, callRecords, deliveryStops, leadDeliveries, leads, leadStatusEvents, optIns, orderOperationalConfigs, users } from "../drizzle/schema";
import { callLeadOutcome, leadBoundElsewhere, leadOfOtherBuyer, summarizeOutcomes, type CallLeadOutcome, type LeadOwnerFacts, type OwnerDelivery } from "../shared/call-lead-owner";
import { campaignKey } from "../shared/dialer-campaign";
import { ARRIVED_RESULTS, buyerIdentity, deliveryToBuyer, type BuyerIdentity } from "../shared/lead-list-filter";
import { normalizeRawPhone } from "./raw-data";
import type { Db } from "./lead-pipeline";

export type CampaignBuyer = { campaign: string; buyerUserId: number; buyerName: string; identity: BuyerIdentity };
type LeadRow = { id: number; publicId: string; status: string; assignedUserId: number | null; phone?: string | null; metadata?: unknown };
/** v522: Gespräche, für die „Erledigt“ gedrückt wurde – am Lead vermerkt (der Lead bleibt beim anderen Käufer). */
export const doneCallIds = (metadata: unknown): number[] => { const value = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>).otherCampaignCallsDone : null; return Array.isArray(value) ? value.map(Number).filter((id) => Number.isInteger(id) && id > 0) : []; };

/** Kampagnen mit festem Käufer („Leads aus dieser Kampagne gehen an“) – Schlüssel: campaignKey(Name). */
export async function campaignBuyers(db: Db, tenantId: number): Promise<Map<string, CampaignBuyer>> {
  const out = new Map<string, CampaignBuyer>();
  const bound = await db.select({ name: callQaCampaigns.name, buyerUserId: callQaCampaigns.buyerUserId }).from(callQaCampaigns).where(and(eq(callQaCampaigns.tenantId, tenantId), isNotNull(callQaCampaigns.buyerUserId)));
  if (!bound.length) return out;
  const ids = Array.from(new Set(bound.map((row) => Number(row.buyerUserId)).filter((id) => id > 0)));
  const accounts = ids.length ? await db.select({ id: users.id, name: users.name, company: users.company }).from(users).where(inArray(users.id, ids)) : [];
  // Weitere Konten und Namen desselben Kunden (wie im Dashboard) – fehlt die Liste, zählen Konto, Firma und Name
  let known: Array<{ userIds: number[]; aliases?: string[] }> = [];
  try { const { customerContext } = await import("./customer-scope"); known = (await customerContext(db, tenantId)).options as Array<{ userIds: number[]; aliases?: string[] }>; } catch { known = []; }
  for (const row of bound) {
    const buyerUserId = Number(row.buyerUserId); if (!(buyerUserId > 0)) continue;
    const account = accounts.find((item) => item.id === buyerUserId);
    const buyerName = account?.company?.trim() || account?.name?.trim() || `Käufer ${buyerUserId}`;
    out.set(campaignKey(row.name), { campaign: row.name, buyerUserId, buyerName, identity: buyerIdentity(buyerUserId, [account?.company, account?.name], known.find((option) => option.userIds.includes(buyerUserId)) ?? null) });
  }
  return out;
}
export const buyerOfCampaign = (buyers: ReadonlyMap<string, CampaignBuyer>, campaign: string | null | undefined): CampaignBuyer | null => (campaign ? buyers.get(campaignKey(campaign)) ?? null : null);
/** Kampagne ohne festen Käufer: alle Käufer, die an andere Kampagnen gebunden sind – sie bekommen Leads dieser Kampagne nicht. null = keine. */
export function boundElsewhereOf(buyers: ReadonlyMap<string, CampaignBuyer>, campaign: string | null | undefined): BuyerIdentity | null {
  if (!campaign || !buyers.size || buyerOfCampaign(buyers, campaign)) return null;
  const key = campaignKey(campaign); const others = Array.from(buyers.entries()).filter(([name]) => name !== key).map(([, buyer]) => buyer.identity);
  return others.length ? { userIds: Array.from(new Set(others.flatMap((item) => item.userIds))), names: Array.from(new Set(others.flatMap((item) => item.names))) } : null;
}

/** Lieferungen je Lead – mit dem Konto der Station bzw. der Auslieferung. */
async function deliveriesByLead(db: Db, tenantId: number, leadIds: number[]): Promise<Map<number, OwnerDelivery[]>> {
  const out = new Map<number, OwnerDelivery[]>(); const ids = Array.from(new Set(leadIds));
  for (let index = 0; index < ids.length; index += 800) {
    const rows = await db.select({ leadId: leadDeliveries.leadId, buyerName: leadDeliveries.buyerName, result: leadDeliveries.result, occurredAt: leadDeliveries.occurredAt, stopBuyerUserId: deliveryStops.buyerUserId, orderBuyerUserId: orderOperationalConfigs.buyerUserId })
      .from(leadDeliveries).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId))
      .where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.leadId, ids.slice(index, index + 800))));
    for (const row of rows) { const list = out.get(row.leadId) ?? []; list.push({ buyerName: row.buyerName, buyerUserId: row.stopBuyerUserId ?? row.orderBuyerUserId ?? null, result: row.result, occurredAt: row.occurredAt }); out.set(row.leadId, list); }
  }
  return out;
}

/** Kampagne, aus der ein Lead kommt: die seines ältesten Gesprächs mit Kampagne. */
async function originCampaigns(db: Db, tenantId: number, leadIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>(); const ids = Array.from(new Set(leadIds));
  for (let index = 0; index < ids.length; index += 800) {
    const rows = await db.select({ leadId: callRecords.leadId, campaign: callRecords.campaign }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), inArray(callRecords.leadId, ids.slice(index, index + 800)), isNotNull(callRecords.campaign))).orderBy(asc(callRecords.id));
    for (const row of rows) if (row.leadId && row.campaign && !out.has(row.leadId)) out.set(row.leadId, row.campaign);
  }
  return out;
}

/** Die Angaben je Lead, nach denen entschieden wird, wem er gehört. */
export async function ownerFacts(db: Db, tenantId: number, rows: readonly LeadRow[], buyers: ReadonlyMap<string, CampaignBuyer>): Promise<Map<number, LeadOwnerFacts>> {
  const out = new Map<number, LeadOwnerFacts>(); if (!rows.length) return out;
  const ids = rows.map((row) => row.id);
  const [deliveries, origins] = await Promise.all([deliveriesByLead(db, tenantId, ids), buyers.size ? originCampaigns(db, tenantId, ids) : Promise.resolve(new Map<number, string>())]);
  for (const row of rows) out.set(row.id, { status: row.status, assignedUserId: row.assignedUserId ?? null, deliveries: deliveries.get(row.id) ?? [], campaignBuyerUserId: buyerOfCampaign(buyers, origins.get(row.id))?.buyerUserId ?? null });
  return out;
}

/**
 * Rufnummer-Suche wie beim Eingang vom Dialer (findDialerTarget): ohne Trennzeichen, in jeder gängigen Form.
 * Für viele Nummern auf einmal – Antwort: Schlüssel (ohne Trennzeichen) → Leads.
 */
export function phoneForms(phone: string | null | undefined): string[] {
  const e164 = phone ? normalizeRawPhone(phone) : null; if (!e164) return [];
  return Array.from(new Set([e164, e164.replace(/^\+/, "00"), e164.replace(/^\+49/, "0"), e164.replace(/^\+/, "")]));
}
const bareLeadPhone = sql`REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${leads.phone}, ' ', ''), '-', ''), '/', ''), '(', ''), ')', ''), '.', '')`;
async function leadsByPhones(db: Db, tenantId: number, phones: string[]): Promise<Array<LeadRow & { phoneKey: string | null }>> {
  const forms = Array.from(new Set(phones.flatMap(phoneForms))); if (!forms.length) return [];
  const out: Array<LeadRow & { phoneKey: string | null }> = [];
  for (let index = 0; index < forms.length; index += 600) {
    const rows = await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status, assignedUserId: leads.assignedUserId, phone: leads.phone }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), inArray(bareLeadPhone, forms.slice(index, index + 600))));
    for (const row of rows) out.push({ ...row, phoneKey: row.phone ? normalizeRawPhone(row.phone) : null });
  }
  return out;
}

/**
 * Gehört dieser Lead schon einem anderen Käufer als dem der Kampagne? (für den Eingang vom Dialer und die Freigabe)
 * Ohne festen Käufer der Kampagne: nie – dann bleibt es wie bis v519.
 */
export async function leadOfOtherBuyerFor(db: Db, tenantId: number, lead: LeadRow, campaign: string | null | undefined, buyers?: ReadonlyMap<string, CampaignBuyer>): Promise<{ other: boolean; buyer: CampaignBuyer | null }> {
  if (!campaign) return { other: false, buyer: null };
  const map = buyers ?? await campaignBuyers(db, tenantId); const buyer = buyerOfCampaign(map, campaign);
  const elsewhere = buyer ? null : boundElsewhereOf(map, campaign); if (!buyer && !elsewhere) return { other: false, buyer: null };
  const facts = (await ownerFacts(db, tenantId, [lead], map)).get(lead.id); if (!facts) return { other: false, buyer };
  return { other: buyer ? leadOfOtherBuyer(facts, buyer.identity) : leadBoundElsewhere(facts, elsewhere!), buyer };
}

/** Wann ein Gespräch war – kurz für Notizen im Lead-Log. */
const callMoment = (at: Date | null | undefined) => (at ? new Date(at).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "ohne Zeit");

/**
 * Freigabe (von Hand, geplant oder per Knopf „nachsenden“): Hängt das Gespräch an einem Lead, der schon einem anderen Käufer gehört, wird es von
 * diesem Lead gelöst – es bekommt danach einen eigenen Lead (leadFromApprovedCall). Der andere Lead bleibt, wie er ist: Was die Freigabe des
 * Gesprächs an ihm vermerkt hatte (Bewertung, Gesprächsnummer), zeigt wieder auf sein eigenes Gespräch. Gibt zurück, ob gelöst wurde.
 */
export async function detachFromOtherBuyerLead(db: Db, tenantId: number, call: { id: number; leadId: number | null; campaign: string | null; startedAt?: Date | null }, actorUserId: number | null, buyers?: ReadonlyMap<string, CampaignBuyer>): Promise<{ fromLeadId: number; buyerName: string } | null> {
  if (!call.leadId || !call.campaign) return null;
  const lead = (await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status, assignedUserId: leads.assignedUserId, metadata: leads.metadata }).from(leads).where(and(eq(leads.id, call.leadId), eq(leads.tenantId, tenantId))).limit(1))[0];
  if (!lead) return null;
  const check = await leadOfOtherBuyerFor(db, tenantId, lead, call.campaign, buyers); if (!check.other) return null;
  const target = check.buyer?.buyerName ?? `den Käufer der Kampagne „${call.campaign}“`;
  await db.update(callRecords).set({ leadId: null, rawContactId: null }).where(eq(callRecords.id, call.id));
  const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? { ...(lead.metadata as Record<string, unknown>) } : {};
  if (Number(meta.callRecordId) === call.id) {
    const own = (await db.select({ id: callRecords.id, score: callRecords.score, verdict: callRecords.verdict, decision: callRecords.decision }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.leadId, lead.id))).orderBy(asc(callRecords.id)));
    const back = [...own].reverse().find((row) => row.decision === "freigegeben") ?? own.at(-1);
    if (back) Object.assign(meta, { callRecordId: back.id, callScore: back.score, callVerdict: back.verdict, callDecision: back.decision });
    else for (const key of ["callRecordId", "callScore", "callVerdict", "callDecision"]) delete meta[key];
    await db.update(leads).set({ metadata: meta }).where(eq(leads.id, lead.id));
  }
  await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status as typeof leads.$inferSelect.status, nextStatus: lead.status as typeof leads.$inferSelect.status, actorUserId, note: `Gespräch vom ${callMoment(call.startedAt)} (Kampagne „${call.campaign}“) gehört nicht zu diesem Lead: Der Lead liegt schon bei einem anderen Käufer. Das Gespräch bekommt einen eigenen Lead für ${target} (v520).`.slice(0, 900) });
  return { fromLeadId: lead.id, buyerName: target };
}

/** Nach dem Lösen: Opt-in-Nachweis, der aus diesem Gespräch entstand, gehört zum neuen Lead des Gesprächs. */
export async function moveCallOptIns(db: Db, tenantId: number, callId: number, toLeadId: number): Promise<void> {
  await db.update(optIns).set({ leadId: toLeadId }).where(and(eq(optIns.tenantId, tenantId), eq(optIns.callRecordId, callId)));
}

/** Am neuen Lead vermerken, dass derselbe Kunde schon als anderer Lead bei einem anderen Käufer liegt (zählt auf „Leads“ nicht als Dublette). */
export async function markSameCustomer(db: Db, leadId: number, fromLeadId: number): Promise<void> {
  const row = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!row) return;
  const other = (await db.select({ publicId: leads.publicId }).from(leads).where(eq(leads.id, fromLeadId)).limit(1))[0];
  const meta = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
  await db.update(leads).set({ metadata: { ...meta, sameCustomerLeadId: fromLeadId, ...(other ? { sameCustomerLeadPublicId: other.publicId } : {}) } }).where(eq(leads.id, leadId));
}

/** Nach dem Lösen und dem neuen Lead: Opt-in des Gesprächs mitnehmen, beim neuen Lead den anderen vermerken. Ein Fehler hält die Freigabe nicht auf. */
export async function adoptDetachedCall(db: Db, tenantId: number, callId: number, leadId: number, fromLeadId: number, created: boolean): Promise<void> {
  try { await moveCallOptIns(db, tenantId, callId, leadId); if (created && leadId !== fromLeadId) await markSameCustomer(db, leadId, fromLeadId); }
  catch (error) { console.error("[Gespräche] Neuer Lead des Gesprächs nicht vollständig vermerkt:", error instanceof Error ? error.message : error); }
}

/**
 * Ergebnis je freigegebenem Gespräch (Liste „Gespräche“ und die Zahlen darüber). Nur Gespräche mit Entscheidung „freigegeben“ bekommen eins.
 * Hatte der Käufer der Kampagne denselben Kunden schon über einen anderen Lead (dieselbe Rufnummer), zählt das als angekommen.
 */
export async function approvedCallOutcomes(db: Db, tenantId: number, calls: ReadonlyArray<{ id: number; decision: string; leadId: number | null; campaign: string | null; phone: string | null }>): Promise<Map<number, CallLeadOutcome>> {
  const out = new Map<number, CallLeadOutcome>();
  const approved = calls.filter((call) => call.decision === "freigegeben"); if (!approved.length) return out;
  const buyers = await campaignBuyers(db, tenantId);
  const leadIds = Array.from(new Set(approved.map((call) => call.leadId).filter((id): id is number => typeof id === "number")));
  const leadRows: LeadRow[] = [];
  for (let index = 0; index < leadIds.length; index += 800) leadRows.push(...await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status, assignedUserId: leads.assignedUserId, phone: leads.phone, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds.slice(index, index + 800)))));
  const facts = await ownerFacts(db, tenantId, leadRows, buyers); const leadById = new Map(leadRows.map((row) => [row.id, row]));
  // Ging der Lead an einen anderen Käufer: Hatte der Käufer der Kampagne denselben Kunden schon über einen anderen Lead?
  const isForeign = (call: (typeof approved)[number]) => { const buyer = buyerOfCampaign(buyers, call.campaign); const fact = call.leadId ? facts.get(call.leadId) : undefined; if (!fact) return false; if (buyer) return leadOfOtherBuyer(fact, buyer.identity); const elsewhere = boundElsewhereOf(buyers, call.campaign); return Boolean(elsewhere && leadBoundElsewhere(fact, elsewhere)); };
  const foreign = approved.filter(isForeign);
  const sameCustomer = new Map<number, { publicId: string; at: Date }>();
  if (foreign.length) {
    const others = await leadsByPhones(db, tenantId, foreign.map((call) => call.phone ?? leadById.get(call.leadId!)?.phone ?? "").filter(Boolean));
    const otherFacts = await ownerFacts(db, tenantId, others, new Map());
    for (const call of foreign) {
      const buyer = buyerOfCampaign(buyers, call.campaign); const elsewhere = buyer ? null : boundElsewhereOf(buyers, call.campaign); const key = normalizeRawPhone(call.phone ?? leadById.get(call.leadId!)?.phone ?? "");
      if (!key) continue;
      const allowed = (delivery: OwnerDelivery) => (buyer ? deliveryToBuyer(delivery, buyer.identity) : Boolean(elsewhere) && !deliveryToBuyer(delivery, elsewhere!));
      for (const row of others) {
        if (row.id === call.leadId || row.phoneKey !== key) continue;
        const hit = (otherFacts.get(row.id)?.deliveries ?? []).filter((delivery) => ARRIVED_RESULTS.includes(delivery.result) && allowed(delivery)).sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0];
        if (hit) { sameCustomer.set(call.id, { publicId: row.publicId, at: new Date(hit.occurredAt) }); break; }
      }
    }
  }
  for (const call of approved) {
    const row = call.leadId ? leadById.get(call.leadId) : undefined; const fact = row ? facts.get(row.id) : undefined; const buyer = buyerOfCampaign(buyers, call.campaign);
    out.set(call.id, callLeadOutcome({ lead: row && fact ? { ...fact, publicId: row.publicId } : null, buyer: buyer ? { identity: buyer.identity, buyerName: buyer.buyerName } : null, sameCustomerAtBuyer: sameCustomer.get(call.id) ?? null, boundElsewhere: buyer ? null : boundElsewhereOf(buyers, call.campaign), done: row ? doneCallIds(row.metadata).includes(call.id) : false }));
  }
  return out;
}
export { summarizeOutcomes };

/**
 * v522 (Wunsch vom 17.12.: „das mit Wärmekraft passt, ich will auch dass man es als erledigt markieren kann“): Knopf „Erledigt“.
 * Der Lead bleibt beim anderen Käufer, nichts wird gesendet; das Gespräch zählt nicht mehr als „falscher Käufer“. Vermerkt am Lead
 * (Gesprächsnummern in otherCampaignCallsDone) mit Eintrag im Lead-Log; „zurücknehmen“ entfernt den Vermerk wieder. Gibt die Zahl der geänderten Gespräche zurück.
 */
export async function setOtherBuyerCallsDone(db: Db, tenantId: number, actorUserId: number | null, calls: ReadonlyArray<{ id: number; leadId: number | null; campaign: string | null; startedAt?: Date | string | null }>, done: boolean): Promise<number> {
  const byLead = new Map<number, Array<(typeof calls)[number]>>();
  for (const call of calls) if (call.leadId) byLead.set(call.leadId, [...(byLead.get(call.leadId) ?? []), call]);
  let changed = 0;
  for (const [leadId, list] of Array.from(byLead)) {
    const lead = (await db.select({ id: leads.id, status: leads.status, metadata: leads.metadata }).from(leads).where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId))).limit(1))[0]; if (!lead) continue;
    const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? { ...(lead.metadata as Record<string, unknown>) } : {};
    const ids = new Set(doneCallIds(meta)); const before = ids.size;
    for (const call of list) { if (done) ids.add(call.id); else ids.delete(call.id); }
    if (ids.size === before) continue;
    changed += Math.abs(ids.size - before);
    if (ids.size) meta.otherCampaignCallsDone = Array.from(ids).sort((a, b) => a - b); else delete meta.otherCampaignCallsDone;
    await db.update(leads).set({ metadata: meta }).where(eq(leads.id, leadId));
    const moments = list.map((call) => `${callMoment(call.startedAt ? new Date(call.startedAt) : null)}${call.campaign ? ` (Kampagne „${call.campaign}“)` : ""}`).join(", ");
    await db.insert(leadStatusEvents).values({ tenantId, leadId, previousStatus: lead.status as typeof leads.$inferSelect.status, nextStatus: lead.status as typeof leads.$inferSelect.status, actorUserId, note: (done ? `Als erledigt markiert: Gespräch vom ${moments} – der Lead bleibt hier, an den Käufer dieser Kampagne geht nichts (v522).` : `„Erledigt“ zurückgenommen: Gespräch vom ${moments} zählt wieder als „falscher Käufer“ (v522).`).slice(0, 900) });
  }
  return changed;
}
