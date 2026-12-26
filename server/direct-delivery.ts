/**
 * Direkt an einen Käufer senden (v384): Leads → anhaken → „Ausliefern“ → Käufer wählen.
 * Der Lead geht ohne Bestellung und ohne Lieferkette über die Schnittstelle des Käufers (Kunden → Käufer → Reiter „Integration“).
 * Gedacht für einzelne Leads, zum Beispiel den ersten echten Lead an einen neuen Käufer – ohne dass eine Bestellung eingeschaltet sein muss.
 * Schutz bleibt: kein Lead doppelt (außer ausdrücklich „erneut“), Kampagne mit eigenem Käufer, Pflichtangaben der Schnittstelle, seit v545 Straße und Hausnummer.
 */
import { and, desc, eq } from "drizzle-orm";
import { leadCategories, leadDeliveries, leadStatusEvents, leads, memberships, orderOperationalConfigs, orders, users } from "../drizzle/schema";
import { campaignDeliverySkip } from "../shared/dialer-campaign";
import { STREET_MISSING_REFUSAL, leadStreetMissing, refusalStatus } from "../shared/api-errors";
import { LEAD_STATUS_LABEL, isLeadStatus } from "../shared/lead-status";
import { isPartnerDuplicate } from "../shared/partner-duplicate";
import { logActivity } from "./activity";
import { closeAutomaticRefusalClaims, leadCampaignRules, noteDeliveryFailure, type Db, type LeadRow } from "./lead-pipeline";
import { handOverToBuyerEndpoints } from "./outbound-endpoints";
import { blockRefusal } from "../shared/lead-contact-blocks"; // v474: Sperrliste
import { catchBlockedLead, findLeadBlock } from "./lead-contact-blocks";
import { clearQuotaWait, loadGateData } from "./quota-gate"; // v550: Kontingent im Dashboard
import { fullBlock } from "../shared/quota-gate";

export type DirectDeliveryResult = { publicId: string; ok: boolean; buyerName: string; message: string; partnerReference: string | null; unitPrice: string };
/** Status, in denen ein Lead direkt an einen Käufer gehen darf (v416: auch nach einer Absage – „Dublette“, „PrePing abgelehnt“) */
const SENDABLE = new Set<string>(["neu", "genehmigt", "hängend", "dublette", "vorab_abgelehnt"]);

const numberList = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number).filter((item) => Number.isInteger(item) && item > 0) : []);

/** Preis je Lead: aus der neuesten Bestellung dieses Käufers mit der Kategorie des Leads – sonst 0,00 €. */
export async function directDeliveryPrice(db: Db, tenantId: number, buyerUserId: number, categoryId: number): Promise<{ unitPrice: string; orderNumber: string | null }> {
  const rows = await db.select({ orderNumber: orders.orderNumber, unitPrice: orders.unitPrice, categoryId: orders.categoryId, categoryIds: orderOperationalConfigs.categoryIds }).from(orders).innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), eq(orderOperationalConfigs.buyerUserId, buyerUserId))).orderBy(desc(orders.id));
  const match = rows.find((row) => row.categoryId === categoryId || numberList(row.categoryIds).includes(categoryId));
  return match ? { unitPrice: String(match.unitPrice ?? "0.00"), orderNumber: match.orderNumber } : { unitPrice: "0.00", orderNumber: null };
}

export async function deliverLeadToBuyer(db: Db, input: { tenantId: number; actorUserId: number | null; lead: LeadRow; buyerUserId: number; allowRepeat?: boolean; /** v560: „Jetzt ausliefern“ unter API Controlling → „Kontingent voll“ – bewusst über das volle Kontingent hinaus */ overQuota?: boolean }): Promise<DirectDeliveryResult> {
  const { tenantId, lead } = input; const now = new Date();
  const buyer = (await db.select({ userId: memberships.userId, partnerType: memberships.partnerType, status: memberships.status, name: users.name, company: users.company }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, input.buyerUserId))).limit(1))[0];
  if (!buyer || buyer.partnerType !== "käufer") throw new Error("Der Käufer wurde nicht gefunden.");
  const buyerName = buyer.company ?? buyer.name ?? "Käufer";
  const fail = (message: string): DirectDeliveryResult => ({ publicId: lead.publicId, ok: false, buyerName, message, partnerReference: null, unitPrice: "0.00" });
  if (buyer.status !== "aktiv") return fail(`${buyerName} ist nicht aktiv.`);
  // v474: Sperrliste – ein gesperrter Kontakt geht an keinen Käufer, auch nicht direkt
  const blockedBy = await findLeadBlock(db, tenantId, lead);
  if (blockedBy) { await catchBlockedLead(db, tenantId, lead, blockedBy, input.actorUserId); return fail(blockRefusal(blockedBy)); }
  // v415: „Käufer zuordnen“ setzt seit v414 „Zugewiesen“ (seit v418 „Ausgeliefert“), ohne etwas zu senden – an genau diesen Käufer darf der Lead danach noch raus.
  // Der Schutz vor doppelter Lieferung gleich darunter bleibt: Ging er schon an jemanden, wird er nicht noch einmal gesendet.
  const assignedToThisBuyer = lead.status === "zugewiesen" && lead.assignedUserId === buyer.userId;
  // v416: „Dublette“ und „PrePing abgelehnt“ liegen bei keinem Käufer – sie dürfen an einen anderen
  if (!SENDABLE.has(lead.status) && !assignedToThisBuyer && !input.allowRepeat) return fail(lead.status === "zugewiesen" && lead.assignedUserId ? `Der Lead ist schon einem anderen Käufer zugeordnet („Ausgeliefert“) und wird nicht an ${buyerName} gesendet.` : `Der Lead hat den Status „${isLeadStatus(lead.status) ? LEAD_STATUS_LABEL[lead.status] : lead.status}“ und wird nicht gesendet.`);
  const previous = (await db.select().from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, lead.id)))).find((row) => row.result === "angeboten" || row.result === "angenommen");
  if (previous && !input.allowRepeat) return fail(`Lead wurde bereits an ${previous.buyerName} ausgeliefert (${previous.occurredAt.toLocaleString("de-DE")}).`);
  const campaignSkip = campaignDeliverySkip(await leadCampaignRules(db, tenantId, lead.id), buyer.userId);
  if (campaignSkip) return fail(campaignSkip);
  // v545: ohne Straße und Hausnummer auch nicht direkt – der Lead steht dann unter API Controlling („Angaben fehlen“)
  if (leadStreetMissing(lead.metadata)) { await noteDeliveryFailure(db, tenantId, lead, STREET_MISSING_REFUSAL, input.actorUserId); return fail(STREET_MISSING_REFUSAL); }
  // v550: Ist das Kontingent dieses Käufers im Dashboard für die Kategorie voll, geht auch direkt nichts raus (mehr als eingestellt geht nicht raus).
  // Die Reihenfolge der wartenden Leads zählt hier nicht – wer direkt sendet, entscheidet selbst, welcher Lead den freien Platz bekommt.
  const quotaFull = input.overQuota ? null : fullBlock(await loadGateData(db, tenantId, now), buyer.userId, { id: lead.id, categoryId: lead.categoryId }, now);
  if (quotaFull) return fail(`${quotaFull.text}. Das Kontingent stellt man im Dashboard unter „Plattformen“ bzw. „Firmenkunden“ ein.`);

  const { unitPrice, orderNumber } = await directDeliveryPrice(db, tenantId, buyer.userId, lead.categoryId);
  const handOver = await handOverToBuyerEndpoints(db, { tenantId, buyerUserId: buyer.userId, lead, extraValues: { order_number: orderNumber ?? "", unit_price: unitPrice } });
  if (!handOver.attempted) {
    const category = (await db.select({ name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.id, lead.categoryId)).limit(1))[0];
    return fail(`Bei ${buyerName} ist für „${category?.name ?? "diese Kategorie"}“ keine Schnittstelle eingeschaltet (Kunden → ${buyerName} → Reiter „Integration“).`);
  }
  const detail = handOver.results.map((result) => { try { const parsed = JSON.parse(result.body) as { error?: unknown; message?: unknown }; return String(parsed.error ?? parsed.message ?? ""); } catch { return result.error ?? ""; } }).filter(Boolean).join("; ").slice(0, 300);
  if (!handOver.ok) {
    // v416: Absage → eigener Status: „Dublette“ (kennt den Kontakt schon) oder „PrePing abgelehnt“ (hat den Lead abgelehnt). Hakt nur die
    // Schnittstelle, bleibt der Status. War der Lead diesem Käufer nur zugeordnet („Käufer zuordnen“, v415), ist die Zuordnung weg –
    // nach einer Panne der Schnittstelle steht er wieder auf „Freigegeben“.
    const settle = async (refusal: "dublette" | "vorab_abgelehnt" | null, why: string) => {
      const next = refusal ?? (assignedToThisBuyer ? "genehmigt" : null); if (!next) return;
      const before = (await db.select({ status: leads.status }).from(leads).where(eq(leads.id, lead.id)).limit(1))[0]?.status ?? lead.status;
      if (before === next && !assignedToThisBuyer) return;
      if (!SENDABLE.has(before) && !assignedToThisBuyer) return; // liegt schon bei einem anderen Käufer („erneut senden“) – der Status bleibt
      await db.update(leads).set({ status: next, ...(assignedToThisBuyer ? { assignedUserId: null, assignedAt: null } : {}) }).where(eq(leads.id, lead.id));
      const released = assignedToThisBuyer ? ` Die Zuordnung zu ${buyerName} ist aufgehoben.` : "";
      await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: before, nextStatus: next, actorUserId: input.actorUserId, note: refusal ? `Status jetzt „${LEAD_STATUS_LABEL[refusal]}“ – ${why}.${released}` : `Zuordnung zu ${buyerName} aufgehoben – ${why}. Der Lead steht wieder auf „Freigegeben“.` });
    };
    // v416: dieselbe Erkennung wie auf der Seite „API-Fehler“ („Schon bekannt“) – sonst stünde dort eine Dublette, die hier keine wäre
    const duplicate = handOver.results.some((result) => !result.ok && (isPartnerDuplicate(result.status, `${result.body} ${result.error ?? ""}`) || refusalStatus(result.status, `${result.body} ${result.error ?? ""}`) === "dublette"));
    await db.insert(leadDeliveries).values({ tenantId, leadId: lead.id, orderId: null, buyerName, unitPrice, result: "abgelehnt", skipReason: (duplicate ? `Dublette bei ${buyerName}` : `Direkt gesendet: HTTP ${handOver.status ?? "–"}`).slice(0, 160), occurredAt: now });
    if (duplicate) { await markPartnerDuplicate(db, { tenantId, lead, buyerName, status: handOver.status ?? null, message: detail, actorUserId: input.actorUserId }); await settle("dublette", `${buyerName} kennt den Kontakt schon`); return { ...fail(`Dublette – ${buyerName} kennt den Kontakt schon${detail ? ` (${detail})` : ""}. Der Lead steht jetzt unter „Dubletten“.`), unitPrice }; }
    const message = `${buyerName} hat abgelehnt (HTTP ${handOver.status ?? "–"}${detail ? `: ${detail}` : ""})`;
    await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId: input.actorUserId, note: `Direkt an ${buyerName} gesendet (ohne Auslieferung): abgelehnt – ${handOver.summary}${detail ? ` – ${detail}` : ""}`.slice(0, 900) });
    const refusal = handOver.results.filter((result) => !result.ok).map((result) => refusalStatus(result.status, `${result.body ?? ""} ${result.error ?? ""}`)).find(Boolean) ?? null;
    await settle(refusal, refusal ? `${buyerName} hat den Lead bei der Übergabe abgelehnt` : "die Übergabe hat nicht geklappt");
    return { ...fail(message), unitPrice };
  }
  await clearQuotaWait(db, lead.id).catch(() => undefined); // v550: er ist raus – er wartet nicht mehr auf ein Kontingent
  await db.transaction(async (tx) => {
    await tx.insert(leadDeliveries).values({ tenantId, leadId: lead.id, orderId: null, buyerName, unitPrice, result: "angenommen", acceptedAt: now, occurredAt: now });
    await tx.update(leads).set({ status: "zugewiesen", assignedAt: now }).where(eq(leads.id, lead.id));
    await tx.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `Direkt an ${buyerName} gesendet (ohne Auslieferung, ${Number(unitPrice).toFixed(2).replace(".", ",")} €${orderNumber ? ` wie Auslieferung ${orderNumber}` : ""}): geliefert – ${handOver.summary}${handOver.partnerReference ? ` · Nummer beim Käufer: ${handOver.partnerReference}` : ""}`.slice(0, 900) });
  });
  // v414: Eine automatische Reklamation nach einer früheren Ablehnung ist erledigt – der Lead ist jetzt angekommen
  await closeAutomaticRefusalClaims(db, { tenantId, leadId: lead.id, actorUserId: input.actorUserId, buyerName }).catch(() => 0);
  await logActivity(db, tenantId, { kind: "lead_verkauft", title: `Lead ${lead.publicId} direkt an ${buyerName} gesendet`, detail: `${Number(unitPrice).toFixed(2).replace(".", ",")} € · ohne Auslieferung`, leadId: lead.id, actorUserId: input.actorUserId ?? null }).catch(() => undefined);
  return { publicId: lead.publicId, ok: true, buyerName, message: `an ${buyerName} gesendet${handOver.partnerReference ? ` (Nummer ${handOver.partnerReference})` : ""}`, partnerReference: handOver.partnerReference, unitPrice };
}

/** Lead als „Dublette bei <Käufer>“ markieren – Status bleibt (der Lead darf an andere Käufer), im Lead-Log steht die Antwort. */
export async function markPartnerDuplicate(db: Db, input: { tenantId: number; lead: LeadRow; buyerName: string; status: number | null; message: string; actorUserId: number | null }) {
  const fresh = (await db.select({ metadata: leads.metadata, status: leads.status }).from(leads).where(eq(leads.id, input.lead.id)).limit(1))[0];
  const meta = fresh?.metadata && typeof fresh.metadata === "object" && !Array.isArray(fresh.metadata) ? fresh.metadata as Record<string, unknown> : {};
  await db.update(leads).set({ metadata: { ...meta, partnerDuplicate: { buyerName: input.buyerName, at: new Date().toISOString(), status: input.status, message: input.message.slice(0, 300) } } }).where(eq(leads.id, input.lead.id));
  const status = fresh?.status ?? input.lead.status;
  await db.insert(leadStatusEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, previousStatus: status, nextStatus: status, actorUserId: input.actorUserId, note: `Dublette bei ${input.buyerName}: kennt den Kontakt schon (HTTP ${input.status ?? "–"}${input.message ? ` – ${input.message.slice(0, 200)}` : ""}). Der Lead bleibt frei für andere Käufer.`.slice(0, 900) });
}

/** v385, nach dem Start: Ablehnungen der letzten 30 Tage, die eine Dublette melden, markieren den Lead nachträglich (einmal je Lead). */
export async function markPastPartnerDuplicates(db: Db): Promise<number> {
  const { integrationEvents, deliveryEndpoints } = await import("../drizzle/schema");
  const { gte, inArray } = await import("drizzle-orm");
  const since = new Date(Date.now() - 30 * 86_400_000);
  const events = await db.select({ leadId: integrationEvents.leadId, tenantId: integrationEvents.tenantId, endpointId: integrationEvents.endpointId, status: integrationEvents.responseStatus, body: integrationEvents.responseBody }).from(integrationEvents).where(and(eq(integrationEvents.eventType, "abgelehnt"), gte(integrationEvents.occurredAt, since))).orderBy(desc(integrationEvents.id));
  const hits = events.filter((event) => event.leadId && isPartnerDuplicate(event.status, event.body));
  if (!hits.length) return 0;
  const endpointIds = Array.from(new Set(hits.map((event) => event.endpointId).filter((id): id is number => typeof id === "number")));
  const endpoints = endpointIds.length ? await db.select({ id: deliveryEndpoints.id, membershipId: deliveryEndpoints.membershipId }).from(deliveryEndpoints).where(inArray(deliveryEndpoints.id, endpointIds)) : [];
  const membershipIds = Array.from(new Set(endpoints.map((row) => row.membershipId).filter((id): id is number => typeof id === "number")));
  const names = membershipIds.length ? await db.select({ id: memberships.id, name: users.name, company: users.company }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(inArray(memberships.id, membershipIds)) : [];
  const buyerOf = (endpointId: number | null) => { const membershipId = endpoints.find((row) => row.id === endpointId)?.membershipId; const row = names.find((item) => item.id === membershipId); return row?.company ?? row?.name ?? "Käufer"; };
  let marked = 0; const done = new Set<number>();
  for (const event of hits) {
    if (done.has(event.leadId!)) continue; done.add(event.leadId!);
    const lead = (await db.select().from(leads).where(eq(leads.id, event.leadId!)).limit(1))[0]; if (!lead) continue;
    const meta = lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? lead.metadata as Record<string, unknown> : {};
    if (meta.partnerDuplicate) continue;
    await markPartnerDuplicate(db, { tenantId: lead.tenantId, lead, buyerName: buyerOf(event.endpointId), status: event.status ?? null, message: (event.body ?? "").slice(0, 300), actorUserId: null });
    marked += 1;
  }
  return marked;
}

/** Vermerk der einmaligen Umstellung (v416) – steht er am Lead, wird der Lead nicht noch einmal umgestellt (auch wenn jemand den Status später ändert). */
export const SETTLED_MARK = "seit Version 416 ein eigener Status";
/**
 * v416, nach dem Start: Bestehende Leads bekommen einmal den neuen Status. Es wird nichts gesendet, Reklamationen bleiben, wie sie sind.
 *  1. Dubletten-Vermerk eines Käufers und bei keinem Käufer (Neu, Freigegeben, Hängend) → „Dublette“
 *  2. „Reklamiert“ nur wegen automatischer Reklamationen nach einer Absage (PrePing), die noch offen sind → „Dublette“ (Vermerk oder
 *     Dubletten-Antwort) bzw. „PrePing abgelehnt“
 *  3. „Freigegeben“, nie ausgeliefert, und die letzte Übergabe der letzten 30 Tage hat der Käufer abgelehnt → „PrePing abgelehnt“
 *     (bzw. „Dublette“). Hakte nur die Schnittstelle (Zugang, Störung …), bleibt der Status.
 * Jeder Lead höchstens einmal (Vermerk SETTLED_MARK im Lead-Log).
 */
export async function settleRefusedStatuses(db: Db, now = new Date()): Promise<{ dublette: number; abgelehnt: number }> {
  const { claims, claimEvents, integrationEvents } = await import("../drizzle/schema");
  const { gte, inArray, like } = await import("drizzle-orm");
  const { AUTO_REFUSAL_CLAIM_NOTE } = await import("./lead-pipeline");
  const { partnerDuplicateOf } = await import("../shared/partner-duplicate");
  const result = { dublette: 0, abgelehnt: 0 };
  const rows = await db.select({ id: leads.id, tenantId: leads.tenantId, status: leads.status, metadata: leads.metadata }).from(leads).where(inArray(leads.status, ["neu", "genehmigt", "hängend", "reklamiert"]));
  if (!rows.length) return result;
  const ids = rows.map((row) => row.id);
  const settled = new Set((await db.select({ leadId: leadStatusEvents.leadId }).from(leadStatusEvents).where(and(inArray(leadStatusEvents.leadId, ids), like(leadStatusEvents.note, `%${SETTLED_MARK}%`)))).map((row) => row.leadId));
  const settle = async (lead: { id: number; tenantId: number; status: string }, next: "dublette" | "vorab_abgelehnt", why: string) => {
    settled.add(lead.id);
    await db.update(leads).set({ status: next }).where(eq(leads.id, lead.id));
    await db.insert(leadStatusEvents).values({ tenantId: lead.tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: next, actorUserId: null, note: `Status jetzt „${LEAD_STATUS_LABEL[next]}“ – ${why} (${SETTLED_MARK}; es wurde nichts gesendet).`.slice(0, 900) });
    if (next === "dublette") result.dublette += 1; else result.abgelehnt += 1;
  };
  // 1. Dubletten-Vermerk, bei keinem Käufer
  for (const lead of rows) {
    if (settled.has(lead.id) || lead.status === "reklamiert") continue;
    const mark = partnerDuplicateOf(lead.metadata); if (mark) await settle(lead, "dublette", `${mark.buyerName} kennt den Kontakt schon`);
  }
  // 2. „Reklamiert“ nur wegen offener automatischer Reklamationen nach einer Absage
  const claimed = rows.filter((row) => row.status === "reklamiert" && !settled.has(row.id));
  if (claimed.length) {
    const claimRows = await db.select({ id: claims.id, leadId: claims.leadId, status: claims.status, details: claims.details }).from(claims).where(inArray(claims.leadId, claimed.map((row) => row.id)));
    const created = claimRows.length ? await db.select({ claimId: claimEvents.claimId, note: claimEvents.note }).from(claimEvents).where(and(inArray(claimEvents.claimId, claimRows.map((row) => row.id)), eq(claimEvents.eventType, "erstellt"))) : [];
    const automatic = new Set(created.filter((row) => row.note === AUTO_REFUSAL_CLAIM_NOTE).map((row) => row.claimId));
    for (const lead of claimed) {
      const own = claimRows.filter((row) => row.leadId === lead.id);
      if (!own.length || !own.every((row) => automatic.has(row.id) && (row.status === "offen" || row.status === "in_prüfung"))) continue;
      const details = own.map((row) => row.details ?? "").join(" ");
      const duplicate = Boolean(partnerDuplicateOf(lead.metadata)) || isPartnerDuplicate(/HTTP 409\b/.test(details) ? 409 : null, details) || refusalStatus(null, details) === "dublette";
      await settle(lead, duplicate ? "dublette" : "vorab_abgelehnt", duplicate ? "der Käufer kennt den Kontakt schon; die automatische Reklamation bleibt offen" : "der Käufer hat den Lead bei der Übergabe abgelehnt; die automatische Reklamation bleibt offen");
    }
  }
  // 3. „Freigegeben“, nie ausgeliefert, letzte Übergabe abgelehnt
  const ready = rows.filter((row) => row.status === "genehmigt" && !settled.has(row.id));
  if (ready.length) {
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const events = await db.select({ leadId: integrationEvents.leadId, eventType: integrationEvents.eventType, status: integrationEvents.responseStatus, body: integrationEvents.responseBody, reference: integrationEvents.externalReference }).from(integrationEvents).where(and(inArray(integrationEvents.leadId, ready.map((row) => row.id)), gte(integrationEvents.occurredAt, since))).orderBy(desc(integrationEvents.id));
    const latest = new Map<number, typeof events[number]>();
    for (const event of events) { const reference = String(event.reference ?? ""); if (!event.leadId || reference === "healthcheck" || reference.startsWith("Rückgabe/") || latest.has(event.leadId)) continue; latest.set(event.leadId, event); }
    const deliveredIds = new Set((await db.select({ leadId: leadDeliveries.leadId }).from(leadDeliveries).where(and(inArray(leadDeliveries.leadId, ready.map((row) => row.id)), inArray(leadDeliveries.result, ["angeboten", "angenommen"])))).map((row) => row.leadId));
    for (const lead of ready) {
      const event = latest.get(lead.id); if (!event || event.eventType !== "abgelehnt" || deliveredIds.has(lead.id)) continue;
      const refusal = refusalStatus(event.status, event.body); if (!refusal) continue;
      await settle(lead, refusal, refusal === "dublette" ? "der Käufer kennt den Kontakt schon" : "der Käufer hat den Lead bei der Übergabe abgelehnt");
    }
  }
  return result;
}
