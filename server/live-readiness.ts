import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { callQaCampaigns, callRecords, deliveryEndpoints, integrationEvents, leadCategories, leadDeliveries, leads, memberships, orderOperationalConfigs, orders, rawContacts, users } from "../drizzle/schema";
import { berlinDay } from "../shared/agent-ranking";
import { berlinDayStart } from "../shared/call-period";
import { campaignKey } from "../shared/dialer-campaign";
import { liveReadiness, type LiveReadiness, type ReadinessInput } from "../shared/live-readiness";
import { memberLabel } from "../shared/member-label";
import { isWattfoxTemplate } from "../shared/wattfox";
import { ensureCallQaConfig } from "./call-qa";
import type { Db } from "./lead-pipeline";
import { decryptAuth } from "./outbound-endpoints";

/** So weit zurück zählen Gespräche und Leads je Kampagne. */
export const READINESS_DAYS = 14;

/** Kurzer Grund einer abgelehnten Übergabe – aus „{"error":"4032: …"}“ wird „HTTP 400: 4032: …“. Nie Zugangsdaten. */
export function refusalText(status: number | null, body: string | null): string {
  let text = String(body ?? "").trim();
  try { const parsed: unknown = JSON.parse(text); if (parsed && typeof parsed === "object") { const value = parsed as Record<string, unknown>; const message = value.error ?? value.message ?? value.detail; if (typeof message === "string" && message.trim()) text = message.trim(); } } catch { /* schon Text */ }
  return `${status ? `HTTP ${status}` : "keine Antwort"}${text ? `: ${text.replace(/\s+/g, " ").slice(0, 120)}` : ""}`;
}

/** Hat die Schnittstelle, was sie zum Anmelden braucht? Wattfox: Anmelde-Adresse, Benutzername und Passwort. Andere: was eingetragen ist, reicht. Es wird nur ja/nein weitergegeben – nie ein Wert. */
export function hasCredentials(endpoint: { bodyTemplate: string | null; authEnabled: boolean | null; authConfigEncrypted: string | null }): boolean {
  if (!isWattfoxTemplate(endpoint.bodyTemplate)) return true;
  if (!endpoint.authEnabled) return false;
  const auth = decryptAuth(endpoint.authConfigEncrypted);
  const credentials = Array.isArray(auth?.credentials) ? auth.credentials as Array<{ name?: string; value?: string }> : [];
  return Boolean(auth?.loginUrl && credentials.length && credentials.every((item) => String(item.value ?? "").trim()));
}

/**
 * v419: Daten für „Startklar?“ (Gespräche → Dialer & Bewertung → Anbindung) laden – die Rechnung steht in shared/live-readiness.ts.
 * Nur lesen: Es wird nichts gesendet und nichts geändert.
 */
export async function loadLiveReadiness(db: Db, tenantId: number, now = new Date()): Promise<LiveReadiness> {
  const config = await ensureCallQaConfig(db, tenantId);
  const since = new Date(now.getTime() - READINESS_DAYS * 86_400_000);
  const [lastCall, todayRows, callRows, campaignRows, memberRows, categoryRows, orderRows, deliveredRows, endpointRows] = await Promise.all([
    db.select({ createdAt: callRecords.createdAt }).from(callRecords).where(eq(callRecords.tenantId, tenantId)).orderBy(desc(callRecords.id)).limit(1),
    db.select({ n: sql<number>`count(*)` }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), gte(callRecords.createdAt, berlinDayStart(berlinDay(now))))),
    db.select({ campaign: callRecords.campaign, leadId: callRecords.leadId, rawContactId: callRecords.rawContactId }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), gte(callRecords.createdAt, since))),
    db.select({ name: callQaCampaigns.name, buyerUserId: callQaCampaigns.buyerUserId }).from(callQaCampaigns).where(eq(callQaCampaigns.tenantId, tenantId)),
    db.select({ userId: memberships.userId, membershipId: memberships.id, partnerType: memberships.partnerType, role: memberships.role, status: memberships.status, name: users.name, email: users.email, company: users.company }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.tenantId, tenantId)),
    db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
    db.select({ id: orders.id, number: orders.orderNumber, name: orders.name, status: orders.status, categoryId: orders.categoryId, quantity: orders.quantity, buyerUserId: orderOperationalConfigs.buyerUserId, categoryIds: orderOperationalConfigs.categoryIds, active: orderOperationalConfigs.active, startsAt: orderOperationalConfigs.startsAt, endsAt: orderOperationalConfigs.endsAt, ongoing: orderOperationalConfigs.ongoing, deliveryDays: orderOperationalConfigs.deliveryDays }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(eq(orders.tenantId, tenantId)),
    db.select({ orderId: leadDeliveries.orderId, n: sql<number>`count(*)` }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.result, ["angeboten", "angenommen"]), isNotNull(leadDeliveries.orderId))).groupBy(leadDeliveries.orderId),
    db.select().from(deliveryEndpoints).where(eq(deliveryEndpoints.tenantId, tenantId)),
  ]);
  // Lead-Kategorien je Kampagne: aus den Leads der Gespräche, sonst aus den Kontakten des Dialers
  const leadIds = Array.from(new Set(callRows.map((row) => row.leadId).filter((id): id is number => typeof id === "number")));
  const rawIds = Array.from(new Set(callRows.map((row) => row.rawContactId).filter((id): id is number => typeof id === "number")));
  const [leadRows, rawRows] = await Promise.all([
    leadIds.length ? db.select({ id: leads.id, categoryId: leads.categoryId, kind: leads.kind }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds))) : Promise.resolve([] as Array<{ id: number; categoryId: number; kind: string }>),
    rawIds.length ? db.select({ id: rawContacts.id, categoryId: rawContacts.categoryId }).from(rawContacts).where(and(eq(rawContacts.tenantId, tenantId), inArray(rawContacts.id, rawIds))) : Promise.resolve([] as Array<{ id: number; categoryId: number | null }>),
  ]);
  const leadCategory = new Map(leadRows.map((row) => [row.id, row.categoryId])); const rawCategory = new Map(rawRows.map((row) => [row.id, row.categoryId]));
  // v420: Gespräche des eigenen Vertriebs (Kaltakquise – Leads „vertrieb“) gehen an keinen Käufer – sie gehören nicht in „Startklar?“
  const ownSales = new Set(leadRows.filter((row) => row.kind === "vertrieb").map((row) => row.id));
  const byCampaign = new Map<string, { name: string; calls: number; categories: Map<number, number> }>();
  for (const row of callRows) {
    if (row.leadId && ownSales.has(row.leadId)) continue;
    const name = String(row.campaign ?? "").trim() || "ohne Kampagne"; const key = campaignKey(name);
    const entry = byCampaign.get(key) ?? { name, calls: 0, categories: new Map<number, number>() }; entry.calls += 1;
    const categoryId = (row.leadId ? leadCategory.get(row.leadId) : undefined) ?? (row.rawContactId ? rawCategory.get(row.rawContactId) ?? undefined : undefined);
    if (categoryId) entry.categories.set(categoryId, (entry.categories.get(categoryId) ?? 0) + (row.leadId ? 1 : 0));
    byCampaign.set(key, entry);
  }
  const buyers = memberRows.filter((row) => row.partnerType === "käufer").map((row) => ({ userId: row.userId, membershipId: row.membershipId, label: memberLabel({ id: row.userId, name: row.name, email: row.email, company: row.company, partnerType: row.partnerType }), active: row.status === "aktiv" }));
  const delivered = new Map(deliveredRows.map((row) => [row.orderId, Number(row.n)]));
  const orderList: ReadinessInput["orders"] = orderRows.map((row) => ({
    id: row.id, number: row.number, name: row.name ?? "", status: row.status, buyerUserId: row.buyerUserId ?? null,
    categoryIds: Array.from(new Set([row.categoryId, ...(Array.isArray(row.categoryIds) ? (row.categoryIds as unknown[]).map(Number) : [])].filter((id): id is number => typeof id === "number" && Number.isFinite(id)))),
    active: row.active !== false, startsAt: row.startsAt ?? null, endsAt: row.endsAt ?? null, deliveryDays: Array.isArray(row.deliveryDays) ? (row.deliveryDays as unknown[]).map(String) : null,
    quantity: row.quantity ?? null, ongoing: Boolean(row.ongoing), delivered: delivered.get(row.id) ?? 0,
  }));
  // v420: Kampagnen mit festem Käufer auch ohne Gespräch – fehlt sie bei den Gesprächen, heißt sie im Dialer vielleicht anders
  for (const row of campaignRows) if (row.buyerUserId && !byCampaign.has(campaignKey(row.name))) byCampaign.set(campaignKey(row.name), { name: row.name, calls: 0, categories: new Map<number, number>() });
  const campaigns: ReadinessInput["campaigns"] = Array.from(byCampaign.values()).sort((a, b) => b.calls - a.calls).map((entry) => {
    const binding = campaignRows.find((row) => campaignKey(row.name) === campaignKey(entry.name));
    const buyerUserId = binding?.buyerUserId ?? null;
    let categories = Array.from(entry.categories, ([categoryId, count]) => ({ categoryId, leads: count }));
    // Noch kein Lead aus der Kampagne (in der Einarbeitung entsteht er erst bei der Freigabe): die Kategorien der Bestellungen des Käufers
    if (!categories.length && buyerUserId) categories = Array.from(new Set(orderList.filter((order) => order.buyerUserId === buyerUserId && ["offen", "aktiv"].includes(order.status)).flatMap((order) => order.categoryIds))).map((categoryId) => ({ categoryId, leads: 0 }));
    return { name: entry.name, calls: entry.calls, buyerUserId, categories: categories.sort((a, b) => b.leads - a.leads || a.categoryId - b.categoryId) };
  });
  const endpointIds = endpointRows.map((row) => row.id);
  const events = endpointIds.length ? await db.select({ endpointId: integrationEvents.endpointId, eventType: integrationEvents.eventType, responseStatus: integrationEvents.responseStatus, responseBody: integrationEvents.responseBody, occurredAt: integrationEvents.occurredAt }).from(integrationEvents)
    .where(and(eq(integrationEvents.tenantId, tenantId), inArray(integrationEvents.endpointId, endpointIds), isNotNull(integrationEvents.leadId))).orderBy(desc(integrationEvents.id)).limit(500) : [];
  const lastEvents: ReadinessInput["lastEvents"] = [];
  for (const event of events) if (event.endpointId && !lastEvents.some((item) => item.endpointId === event.endpointId)) {
    const ok = event.eventType === "geliefert" || event.eventType === "angenommen";
    lastEvents.push({ endpointId: event.endpointId, ok, at: event.occurredAt, text: ok ? "angenommen" : refusalText(event.responseStatus ?? null, event.responseBody ?? null) });
  }
  const transcriptionReady = config.transcriptionProvider === "payload" || (config.transcriptionProvider === "openai" ? Boolean(process.env.OPENAI_API_KEY) : config.transcriptionProvider === "deepgram" ? Boolean(process.env.DEEPGRAM_API_KEY) : Boolean(process.env.OPENAI_API_KEY || process.env.DEEPGRAM_API_KEY));
  return liveReadiness({
    now, config: { enabled: config.enabled, autoDeliver: config.autoDeliver, trainingMode: Boolean(config.trainingMode), trainingSince: config.trainingSince ?? null, transcriptionReady },
    lastCallAt: lastCall[0]?.createdAt ?? null, callsToday: Number(todayRows[0]?.n ?? 0),
    qualityMembers: memberRows.filter((row) => row.role === "qualitaet" && row.status === "aktiv").map((row) => row.name?.trim() || row.email || `#${row.userId}`),
    campaigns, buyers, categories: categoryRows, orders: orderList,
    endpoints: endpointRows.map((row) => ({ id: row.id, membershipId: row.membershipId, categoryId: row.categoryId, enabled: row.enabled !== false, url: row.url, bodyTemplate: row.bodyTemplate ?? null, credentials: hasCredentials({ bodyTemplate: row.bodyTemplate ?? null, authEnabled: row.authEnabled ?? null, authConfigEncrypted: row.authConfigEncrypted ?? null }) })),
    lastEvents,
  });
}
