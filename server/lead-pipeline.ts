/**
 * Lead-Pipeline: verbindet Automatisierung, Bestellkonfiguration, Lieferketten und Partner-Schnittstellen.
 *
 *  - runAutomationsForLead: Regel-Engine (aus runLeadAutomation herausgelöst), wird bei Lead-Anlage,
 *    Statuswechsel und über die REST-API automatisch aufgerufen.
 *  - deliverLeadNow: Auslieferung, die Bestellzuordnung, Bestellkonfiguration (aktiv, Zeitraum, Liefertage,
 *    Pausen, Menge, Lieferantensperre, PLZ-/Preisfilter) beachtet und den Lead anschließend an die
 *    API-Integration des Käufers übergibt (Bestellung → Käufer-Nutzer → Mitgliedschaft → Integration).
 *  - exportLeadToIntegration: HTTPS-Export mit entschlüsselten Zugangsdaten und Provider-Mapping, protokolliert.
 */
import { and, desc, eq, gte, inArray, isNotNull, ne, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { automationExecutionLogs, automationRules, claimEvents, claims, deliveryChains, deliveryStopReasons, deliveryStops, emailEvents, integrationEvents, leadCategories, leadDeliveries, leadStatusEvents, leadTagAssignments, leads, memberOperationalSettings, memberships, orderOperationalConfigs, orders, partnerIntegrations, reclamationReasons, tags, tenantSettings, users } from "../drizzle/schema";
import { callQaCampaigns, callRecords } from "../drizzle/schema";
import { campaignDeliverySkip, leadCampaignCall, type LeadCampaignRules } from "../shared/dialer-campaign";
import { GERMAN_STATES } from "../shared/german-states";
import { NO_BUYER_REASON, deliversForOrder, orderBuyersFor, orderCategoryIds, orderChainName, orderGate, orderHasBuyer, planHasWork, planOrderChains, viaOrderReason } from "../shared/order-chain";
import { QUANTITY_COUNTED_RESULTS, categoryAmount, countByCategory, countTowardsQuantity, readCategoryQuantities, readQuantityPeriod } from "../shared/order-quantity";
import type { getDb } from "./db";
import { decryptIntegrationSecret } from "./integration-secrets";
import { dispatchLeadExport, type ExportableLead, type IntegrationExportConfig } from "./lead-integration-export";
import { evaluateOrderEligibility, orderBlocks } from "./order-eligibility";
import { conditionsMatch, selectNextChain, type FieldCondition } from "./routing";
import { buyerEndpointGap, conversationKeysOf, extractPartnerReference, handOverToBuyerEndpoints, notifySupplierReturn } from "./outbound-endpoints";
import { suppliers } from "../drizzle/schema";
import { logActivity } from "./activity";
import { NOT_POSSIBLE_PREFIX, STREET_MISSING_REFUSAL, combineRefusals, isDataRejection, leadStreetMissing, refusalCause, refusalStatus } from "../shared/api-errors";
import { insideWorkHours, nextDayWorkStart, nextWorkStart, readWorkHours, workHoursText } from "../shared/work-hours"; // v494, v510
import { QUICK_RETRY_MINUTES, QUICK_RETRY_TRIES, TECH_RETRY_DAYS, capacityPlanOf, capacityRetryNote, quickRetryNote, quickRetryOf, techRetryOf } from "../shared/delivery-retry"; // v494, v510, v515
import { LEAD_STATUSES } from "../shared/lead-status";
import { normalizePostcode } from "../shared/postcode";
import { restoredLeadStatus } from "../shared/claim-view";
import { isPartnerDuplicate } from "../shared/partner-duplicate";
import { memberLabel } from "../shared/member-label";
import { blockRefusal, isBlockRefusal } from "../shared/lead-contact-blocks"; // v474: Sperrliste
import { catchBlockedLead, findLeadBlock } from "./lead-contact-blocks";
import { clearQuotaWait, markQuotaWait, quotaGates, type QuotaBlocked } from "./quota-gate"; // v550: Kontingent im Dashboard

export type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type LeadRow = typeof leads.$inferSelect;
export type TriggerType = (typeof automationRules.$inferSelect)["triggerType"];
type IntegrationRow = typeof partnerIntegrations.$inferSelect;
type OrderConfigRow = typeof orderOperationalConfigs.$inferSelect;

export function metadataOf(lead: { metadata: unknown }): Record<string, unknown> {
  return lead.metadata && typeof lead.metadata === "object" && !Array.isArray(lead.metadata) ? (lead.metadata as Record<string, unknown>) : {};
}

export { evaluateOrderEligibility, type OrderEligibilityConfig } from "./order-eligibility";

/* ------------------------------------------------------------------ Export an Integrationen */

function integrationConfig(integration: Pick<IntegrationRow, "config">): IntegrationExportConfig {
  return integration.config && typeof integration.config === "object" && !Array.isArray(integration.config) ? (integration.config as IntegrationExportConfig) : {};
}

export type ExportOutcome = { eventType: "geliefert" | "abgelehnt"; externalReference: string; responseStatus: number | undefined; responseBody: string | null };

export type DeliverySettings = { outgoingDuplicateProtection: boolean; duplicateFields: string[]; duplicateWindowHours: number; skipEmptyApiFields: boolean; incomingPrePing: boolean; distributionOrder: "fifo" | "lifo" };

/** Mandanteneinstellungen für Übergabe und Verteilung (Einstellungen → System). */
export async function loadDeliverySettings(db: Db, tenantId: number): Promise<DeliverySettings> {
  const row = (await db.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0];
  const fields = Array.isArray(row?.duplicateFields) ? (row!.duplicateFields as unknown[]).map(String).filter((field) => field === "email" || field === "phone") : ["email", "phone"];
  return { outgoingDuplicateProtection: row?.outgoingDuplicateProtection ?? true, duplicateFields: fields.length ? fields : ["email", "phone"], duplicateWindowHours: row?.duplicateWindowHours ?? 0, skipEmptyApiFields: row?.skipEmptyApiFields ?? false, incomingPrePing: row?.incomingPrePing ?? false, distributionOrder: row?.distributionOrder ?? "fifo" };
}

/** HTTPS-Export eines Leads an eine aktive Integration inkl. Zugangsdaten und Provider-Mapping; schreibt immer ein integrationEvent. */
export async function exportLeadToIntegration(db: Db, input: { tenantId: number; integration: IntegrationRow; lead: ExportableLead & { id?: number }; externalReference?: string; settings?: DeliverySettings }): Promise<ExportOutcome> {
  const { integration, lead } = input;
  const config = integrationConfig(integration);
  const authMethod = config.authMethod ?? "ohne";
  let result: ExportOutcome;
  try {
    if (integration.status !== "aktiv") throw new Error("Die Integration ist nicht aktiv.");
    if (!integration.callbackUrl) throw new Error("Für diese aktive Partnerintegration ist keine Exportadresse hinterlegt.");
    if (authMethod !== "ohne" && !integration.credentialsEncrypted) throw new Error("Für diese Integration fehlt ein Zugangsschlüssel.");
    const settings = input.settings ?? await loadDeliverySettings(db, input.tenantId);
    result = await dispatchLeadExport({ callbackUrl: integration.callbackUrl, lead: { ...lead, conversationKeys: await conversationKeysOf(db, lead.categoryId) }, externalReference: input.externalReference, authMethod, credential: integration.credentialsEncrypted ? decryptIntegrationSecret(integration.credentialsEncrypted) : undefined, provider: integration.provider, publisherId: integration.publisherId, config, skipEmptyFields: settings.skipEmptyApiFields });
  } catch (error) {
    result = { eventType: "abgelehnt", externalReference: input.externalReference ?? lead.publicId, responseStatus: undefined, responseBody: error instanceof Error ? error.message.slice(0, 5000) : "Unbekannter Exportfehler" };
  }
  await db.insert(integrationEvents).values({ tenantId: input.tenantId, integrationId: integration.id, leadId: lead.id, categoryId: lead.categoryId, eventType: result.eventType, externalReference: result.externalReference, responseStatus: result.responseStatus, responseBody: result.responseBody });
  return result;
}

/** Bestellung → Käufer-Nutzer → Mitgliedschaft → aktive Integration des Käufers. */
export async function resolveBuyerIntegration(db: Db, tenantId: number, config: Pick<OrderConfigRow, "buyerUserId"> | undefined): Promise<IntegrationRow | undefined> {
  if (!config?.buyerUserId) return undefined;
  const membership = (await db.select({ integrationId: memberships.integrationId }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, config.buyerUserId), eq(memberships.status, "aktiv"))).limit(1))[0];
  if (!membership?.integrationId) return undefined;
  return (await db.select().from(partnerIntegrations).where(and(eq(partnerIntegrations.tenantId, tenantId), eq(partnerIntegrations.id, membership.integrationId), eq(partnerIntegrations.status, "aktiv"))).limit(1))[0];
}

/* ------------------------------------------------------------------ Auslieferung */

export type DeliveryAttempt = { chainId: number; chainName: string; stopId: number; buyerName: string; orderId: number | null; outcome: "angeboten" | "angenommen" | "abgelehnt" | "übersprungen"; responseStatus: number | undefined; reason?: string };
export type DeliveryResult = { chainId: number; stopId: number; buyerName: string; unitPrice: string; orderId: number | null; result: "angeboten" | "angenommen" | "abgelehnt"; export: { integrationId: number; integrationName: string; eventType: "geliefert" | "abgelehnt"; responseStatus: number | undefined } | null; attempts: DeliveryAttempt[]; claimId?: number; /** v550: niemand nahm ihn, und mindestens ein Käufer nur wegen seines Kontingents im Dashboard nicht – dann wartet der Lead darauf */ quotaWait?: QuotaBlocked | null };

type StopRow = typeof deliveryStops.$inferSelect;
type Candidate = { chain: typeof deliveryChains.$inferSelect; stops: StopRow[]; config: OrderConfigRow | undefined; order: typeof orders.$inferSelect | undefined; eligibility: { eligible: boolean; reason?: string; /** v424: Kette ohne Bestellung, ihre Käufer bekommen die Leads über ihre Bestellung */ viaOrder?: boolean }; /** Station 1 der Bestellung (null: keine Bestell-Kette oder ältere Kette ohne) */ stationId: number | null; /** warum Station 1 den Lead gerade nicht nimmt – die übrigen Stationen bekommen ihn */ stationSkip: string | null };
const numberList = (value: unknown) => Array.isArray(value) ? (value as unknown[]).map(Number).filter((id) => Number.isInteger(id) && id > 0) : [];
const stringList = (value: unknown) => Array.isArray(value) ? (value as unknown[]).map(String).map((item) => item.trim()).filter(Boolean) : [];

/** Prüft, ob ein Stop den Lead nehmen darf; liefert den Skip-Grund (übersprungen = keine Lieferung, keine Belastung). */
export function stopSkipReason(stop: StopRow, lead: LeadRow, context: { now: Date; suppliersDelivered: Set<number>; conflictBuyerIds: Set<number>; stopDeliveries: number }): string | null {
  if (stop.maxLeads && context.stopDeliveries >= stop.maxLeads) return "Maximale Leads für diesen Käufer erreicht";
  if (stop.geoCountry && lead.country !== stop.geoCountry) return `Geo-Targeting: nur ${stop.geoCountry}`;
  const postcode = (lead.postcode ?? "").replace(/\s/g, "");
  if (stop.geoMode === "plz") { const prefixes = stringList(stop.geoValues); if (prefixes.length && !prefixes.some((prefix) => postcode.startsWith(prefix))) return "Geo-Targeting: PLZ passt nicht"; }
  if (stop.geoMode === "bundesland") { const states = stringList(stop.geoValues); const prefixes = states.flatMap((state) => GERMAN_STATES[state] ?? []); if (states.length && !prefixes.some((prefix) => postcode.startsWith(prefix))) return "Geo-Targeting: Bundesland passt nicht"; }
  const filters = Array.isArray(stop.fieldFilters) ? (stop.fieldFilters as Array<{ field: string; op: string; value?: string }>) : [];
  if (filters.length) { const metadata = metadataOf(lead); const data: Record<string, unknown> = { ...metadata, first_name: lead.firstName, last_name: lead.lastName, email: lead.email, phone: lead.phone, postal_code: lead.postcode, city: lead.city, country_code: lead.country }; for (const filter of filters) { const raw = data[filter.field]; const value = raw === undefined || raw === null ? "" : String(raw).toLowerCase(); const wanted = (filter.value ?? "").toLowerCase(); const ok = filter.op === "gleich" ? value === wanted : filter.op === "ungleich" ? value !== wanted : filter.op === "enthaelt" ? value.includes(wanted) : filter.op === "gesetzt" ? value.length > 0 : filter.op === "leer" ? value.length === 0 : filter.op === "groesser" ? Number(value) > Number(wanted) : filter.op === "kleiner" ? Number(value) < Number(wanted) : true; if (!ok) return `Feld-Filter: ${filter.field}`; } }
  if (lead.supplierId && numberList(stop.excludedSupplierIds).includes(lead.supplierId)) return "Lieferant für diesen Stop ausgeschlossen";
  const conflicts = numberList(stop.excludedBuyerUserIds); if (conflicts.length && conflicts.some((id) => context.conflictBuyerIds.has(id))) return "Konflikt-Käufer: Kontakt liegt bereits bei einem ausgeschlossenen Käufer";
  const metadata = metadataOf(lead);
  if (stop.excludeAutomationDuplicates && (metadata.duplicatedFromLeadId || metadata.automationDuplicate || metadata.duplicateOf)) return "Automation-Duplikat ausgeschlossen";
  const phoneStatus = String(metadata.phone_status ?? metadata.phoneStatus ?? metadata.hlr_status ?? "").toLowerCase();
  if (stop.phoneFilter === "exclude_invalid" && (phoneStatus === "invalid" || phoneStatus === "ungültig" || metadata.phone_valid === false)) return "Telefonfilter: Nummer ungültig";
  if (stop.phoneFilter === "only_valid" && !(phoneStatus === "valid" || phoneStatus === "gültig" || metadata.phone_valid === true)) return "Telefonfilter: Nummer nicht bestätigt gültig";
  if (stop.maxLeadAgeMinutes && context.now.getTime() - lead.createdAt.getTime() > stop.maxLeadAgeMinutes * 60_000) return "Lead zu alt für diesen Stop";
  void context.suppliersDelivered;
  return null;
}

/** Erschöpft-Regel der Kette für diesen Lead (Standard oder Abweichung je Lieferant). */
export function exhaustedActionFor(chain: typeof deliveryChains.$inferSelect, lead: LeadRow): "return" | "release" {
  const overrides = Array.isArray(chain.exhaustedOverrides) ? (chain.exhaustedOverrides as Array<{ supplierId: number; action: "return" | "release" }>) : [];
  const override = lead.supplierId ? overrides.find((item) => Number(item.supplierId) === lead.supplierId) : undefined;
  return override?.action ?? chain.exhaustedAction ?? "release";
}

const QUALIFIED_REJECTION = (status: number | undefined) => typeof status === "number" && status >= 400 && status < 500 && ![401, 403, 407, 429].includes(status);
/** So beginnt der Vermerk einer automatischen Reklamation nach einer Ablehnung (PrePing). */
export const AUTO_REFUSAL_CLAIM_NOTE = "Automatische Reklamation nach qualifizierter Partnerablehnung (PrePing).";
/**
 * v414: Geht ein Lead nach einer Ablehnung doch noch raus (von Hand „Erneut ausliefern“ oder „Jetzt ausliefern“), ist die automatische
 * Reklamation von damals erledigt: Sie wird abgelehnt (keine Erstattung), mit Vermerk. Nur offene, automatisch angelegte – eine Reklamation
 * aus demselben Durchlauf (`keepClaimId`) und alles, was jemand von Hand angelegt hat, bleiben.
 */
/**
 * v418: Liegt ein Lead nach einer Absage oder einem Storno bei keinem Käufer, ist eine Zuordnung aus „Käufer zuordnen“ weg. Sonst stünde der
 * Käufer weiter am Lead (Spalte „Käufer“, Filter „Alle Käufer“), obwohl er ihn nicht hat – so stand am 01.12. bei zwei Dubletten der Name der
 * Person hinter dem Wattfox-Konto. Die Zuständigkeit eines Teammitglieds bleibt. Gibt den Namen des Käufers zurück, wenn die Zuordnung weg ist.
 */
export async function releaseBuyerAssignment(db: Db, tenantId: number, leadId: number): Promise<string | null> {
  const row = (await db.select({ assignedUserId: leads.assignedUserId }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.id, leadId))).limit(1))[0];
  if (!row?.assignedUserId) return null;
  const member = (await db.select({ partnerType: memberships.partnerType, name: users.name, email: users.email, company: users.company }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, row.assignedUserId))).limit(1))[0];
  if (member?.partnerType !== "käufer") return null;
  await db.update(leads).set({ assignedUserId: null, assignedAt: null }).where(eq(leads.id, leadId));
  return memberLabel({ id: row.assignedUserId, ...member });
}

export async function closeAutomaticRefusalClaims(db: Db, input: { tenantId: number; leadId: number; actorUserId: number | null; keepClaimId?: number | null; buyerName?: string | null }): Promise<number> {
  const open = await db.select({ id: claims.id }).from(claims).where(and(eq(claims.tenantId, input.tenantId), eq(claims.leadId, input.leadId), eq(claims.reason, "Partnerablehnung"), eq(claims.status, "offen")));
  let closed = 0;
  for (const claim of open) {
    if (input.keepClaimId && claim.id === input.keepClaimId) continue;
    const automatic = (await db.select({ id: claimEvents.id }).from(claimEvents).where(and(eq(claimEvents.claimId, claim.id), eq(claimEvents.eventType, "erstellt"), eq(claimEvents.note, AUTO_REFUSAL_CLAIM_NOTE))).limit(1))[0];
    if (!automatic) continue;
    const now = new Date();
    await db.update(claims).set({ status: "abgelehnt", resolvedAt: now }).where(eq(claims.id, claim.id));
    await db.insert(claimEvents).values({ tenantId: input.tenantId, claimId: claim.id, eventType: "entschieden", previousStatus: "offen", nextStatus: "abgelehnt", actorUserId: input.actorUserId, note: `Erledigt: Der Lead ist doch angekommen${input.buyerName ? ` (bei ${input.buyerName})` : ""} – die automatische Reklamation nach der Ablehnung entfällt.`.slice(0, 500) });
    closed += 1;
  }
  return closed;
}

/** Kontakte (E-Mail/Telefon), die bereits an Käufer geliefert wurden – für den ausgehenden Dublettenschutz. */
async function duplicateTargets(db: Db, tenantId: number, lead: LeadRow, settings: DeliverySettings, now: Date) {
  const orderIds = new Set<number>(); const buyerNames = new Set<string>();
  if (!settings.outgoingDuplicateProtection) return { orderIds, buyerNames };
  const clauses = [] as ReturnType<typeof eq>[];
  if (settings.duplicateFields.includes("email") && lead.email) clauses.push(eq(leads.email, lead.email));
  if (settings.duplicateFields.includes("phone") && lead.phone) clauses.push(eq(leads.phone, lead.phone));
  if (!clauses.length) return { orderIds, buyerNames };
  const twins = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), ne(leads.id, lead.id), or(...clauses)));
  const contactIds = [lead.id, ...twins.map((row) => row.id)]; // der Lead selbst zählt mit (erneute Auslieferung desselben Kontakts)
  const conditions = [eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.leadId, contactIds), inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"])];
  if (settings.duplicateWindowHours > 0) conditions.push(gte(leadDeliveries.occurredAt, new Date(now.getTime() - settings.duplicateWindowHours * 3_600_000)));
  for (const row of await db.select({ orderId: leadDeliveries.orderId, buyerName: leadDeliveries.buyerName }).from(leadDeliveries).where(and(...conditions))) { if (row.orderId) orderIds.add(row.orderId); buyerNames.add(row.buyerName.toLowerCase()); }
  return { orderIds, buyerNames };
}

/** Operative Einstellungen des Käufer-Mitglieds (Benutzer → Käufer-Einstellungen) je Bestellkonfiguration. */
async function buyerMemberBlocks(db: Db, tenantId: number, configs: OrderConfigRow[], categoryId: number) {
  const blocks = new Map<number, string>();
  const buyerIds = Array.from(new Set(configs.map((config) => config.buyerUserId).filter((id): id is number => typeof id === "number")));
  if (!buyerIds.length) return blocks;
  const rows = await db.select({ userId: memberships.userId, status: memberships.status, deliveryPaused: memberOperationalSettings.deliveryPaused, paymentMode: memberOperationalSettings.paymentMode, disabledCategoryIds: memberOperationalSettings.disabledCategoryIds }).from(memberships).leftJoin(memberOperationalSettings, eq(memberOperationalSettings.membershipId, memberships.id)).where(and(eq(memberships.tenantId, tenantId), inArray(memberships.userId, buyerIds)));
  for (const row of rows) {
    if (row.status !== "aktiv") blocks.set(row.userId, "Käufer-Zugang ist nicht aktiv");
    else if (row.deliveryPaused) blocks.set(row.userId, "Auslieferung für diesen Käufer pausiert");
    else if (row.paymentMode === "gesperrt") blocks.set(row.userId, "Käufer ist gesperrt (Zahlungsmodus)");
    else if (Array.isArray(row.disabledCategoryIds) && (row.disabledCategoryIds as unknown[]).map(Number).includes(categoryId)) blocks.set(row.userId, "Lead-Kategorie für diesen Käufer deaktiviert");
  }
  return blocks;
}

/**
 * Lieferkette aus der Bestellung (v376): je Kategorie der Bestellung eine Kette, deren Station 1 die Bestellung selbst ist – ihr Käufer zu ihrem Preis,
 * mit den Lieferanten der Bestellung. Darunter lassen sich weitere Stationen anbauen. Was zu tun ist, rechnet shared/order-chain.ts aus (planOrderChains).
 *
 * Zwei Arten, sie aufzurufen:
 *  - `mode: "explicit"` (Standard) – jemand hat die Bestellung gespeichert oder „aus der Bestellung übernehmen“ gewählt: Die Ketten folgen der Bestellung ganz.
 *    Station 1 steht vorn (eine leere Kette bekommt sie, eine vorhandene Station des Käufers wird dazu), Käufer, Preis und Lieferanten kommen aus der Bestellung,
 *    Ketten einer abgewählten Kategorie gehen aus.
 *  - `mode: "background"` – beim Start des Servers, beim Ein-/Ausschalten und beim Ausliefern: Es entstehen nur Ketten für Kategorien, die noch gar keine haben
 *    (so kann eine Bestellung ausliefern, ohne dass jemand von Hand eine Kette baut – bis v375 nur für die Hauptkategorie). An vorhandenen Ketten ändert sich
 *    nichts: Wer welchen Lead zu welchem Preis bekommt, wechselt nie von selbst.
 */
export async function syncOrderChains(db: Db, tenantId: number, orderId: number, options: { mode?: "explicit" | "background"; /** Kategorien, die beim Speichern der Bestellung neu dazugekommen sind */ addedCategoryIds?: number[] } = {}) {
  const order = (await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.tenantId, tenantId))).limit(1))[0];
  if (!order) return { created: 0, changed: false, missingStation: [] as number[] };
  const config = (await db.select().from(orderOperationalConfigs).where(eq(orderOperationalConfigs.orderId, order.id)).limit(1))[0];
  const chains = await db.select().from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, order.id)));
  const stops = chains.length ? await db.select().from(deliveryStops).where(inArray(deliveryStops.chainId, chains.map((chain) => chain.id))) : [];
  // An welche Stationen sind schon Leads gegangen? Wechselt die Bestellung den Käufer, wird eine solche Station nicht umgeschrieben, sondern ersetzt.
  const deliveredStopIds = stops.length ? Array.from(new Set((await db.select({ stopId: leadDeliveries.stopId }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.stopId, stops.map((stop) => stop.id)), inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"])))).map((row) => row.stopId).filter((id): id is number => typeof id === "number"))) : [];
  const plan = planOrderChains(order, config, chains, stops, { ...options, deliveredStopIds });
  const station = { buyerName: plan.station.buyerName, buyerUserId: plan.station.buyerUserId, unitPrice: plan.station.unitPrice };
  /** Station 1 steht vorn: alle anderen Stationen der Kette rücken dahinter (zwei Schritte wegen der eindeutigen Position je Kette) */
  const stationFirst = async (chainId: number, stationId: number) => {
    const own = (await db.select({ id: deliveryStops.id, position: deliveryStops.position }).from(deliveryStops).where(eq(deliveryStops.chainId, chainId))).sort((a, b) => a.position - b.position);
    const ordered = [stationId, ...own.map((stop) => stop.id).filter((id) => id !== stationId)]; if (own.every((stop, index) => stop.id === ordered[index] && stop.position === index + 1)) return;
    await db.transaction(async (tx) => { for (let index = 0; index < ordered.length; index += 1) await tx.update(deliveryStops).set({ position: 1000 + index }).where(eq(deliveryStops.id, ordered[index])); for (let index = 0; index < ordered.length; index += 1) await tx.update(deliveryStops).set({ position: index + 1 }).where(eq(deliveryStops.id, ordered[index])); });
  };
  for (const categoryId of plan.createChains) {
    const inserted = await db.insert(deliveryChains).values({ tenantId, orderId: order.id, categoryId, name: orderChainName(order.orderNumber), priority: plan.priority, sellTarget: 1, status: "aktiv", supplierFilterMode: plan.supplier.mode, supplierIds: plan.supplier.ids });
    const chainId = Number(inserted[0]?.insertId) || 0;
    if (chainId) await db.insert(deliveryStops).values({ chainId, ...station, position: 1, active: true, orderStop: true });
  }
  for (const chainId of plan.setSuppliers) await db.update(deliveryChains).set({ supplierFilterMode: plan.supplier.mode, supplierIds: plan.supplier.ids }).where(eq(deliveryChains.id, chainId));
  // Anderer Käufer, und die alte Station hat schon Leads bekommen: Sie bleibt für die Historie (aus, keine Station 1 mehr)
  for (const stopId of plan.retireStation) await db.update(deliveryStops).set({ orderStop: false, active: false }).where(eq(deliveryStops.id, stopId));
  for (const chainId of plan.insertStation) {
    const last = (await db.select({ position: deliveryStops.position }).from(deliveryStops).where(eq(deliveryStops.chainId, chainId))).reduce((highest, row) => Math.max(highest, row.position), 0);
    const inserted = await db.insert(deliveryStops).values({ chainId, ...station, position: last + 1, active: true, orderStop: true }); const newId = Number(inserted[0]?.insertId) || 0;
    if (newId) await stationFirst(chainId, newId);
  }
  for (const stopId of plan.markStation) { await db.update(deliveryStops).set({ orderStop: true }).where(eq(deliveryStops.id, stopId)); const stop = stops.find((row) => row.id === stopId); if (stop) await stationFirst(stop.chainId, stopId); }
  for (const stopId of plan.updateStation) await db.update(deliveryStops).set(station).where(eq(deliveryStops.id, stopId));
  if (plan.deactivate.length) await db.update(deliveryChains).set({ status: "inaktiv" }).where(inArray(deliveryChains.id, plan.deactivate));
  if (plan.activate.length) await db.update(deliveryChains).set({ status: "aktiv" }).where(inArray(deliveryChains.id, plan.activate));
  return { created: plan.createChains.length, changed: planHasWork(plan), missingStation: plan.missingStation };
}
/** Beim Ausliefern: Fehlt einer offenen Bestellung für eine ihrer Kategorien die Kette, entsteht sie – sonst ändert sich nichts. */
export const ensureOrderChains = (db: Db, tenantId: number, orderId: number) => syncOrderChains(db, tenantId, orderId, { mode: "background" });

/**
 * Einmal nach dem Start: Jede offene oder aktive Bestellung bekommt für jede ihrer Kategorien eine Kette (Station 1 = die Bestellung). Vorhandene Ketten
 * bleiben, wie sie sind – sie folgen der Bestellung erst, wenn jemand die Bestellung speichert oder „aus der Bestellung übernehmen“ wählt.
 */
export async function syncAllOrderChains(db: Db, options: { tenantId?: number } = {}): Promise<{ orders: number; changed: number; created: number }> {
  const rows = await db.select({ id: orders.id, tenantId: orders.tenantId }).from(orders).innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(or(eq(orders.status, "offen"), eq(orders.status, "aktiv")), ...(options.tenantId ? [eq(orders.tenantId, options.tenantId)] : [])));
  let changed = 0; let created = 0;
  for (const row of rows) { const result = await syncOrderChains(db, row.tenantId, row.id, { mode: "background" }); if (result.changed) changed += 1; created += result.created; }
  return { orders: rows.length, changed, created };
}

/** Letzte erfolgreiche Lieferung eines Leads als reklamiert markieren (Reklamationsfenster/Aktivität der Kette). */
export async function markDeliveryReclaimed(db: Db, tenantId: number, leadId: number, claimId: number) {
  const delivery = (await db.select().from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, leadId), inArray(leadDeliveries.result, ["angeboten", "angenommen"]))).orderBy(desc(leadDeliveries.occurredAt)).limit(1))[0];
  if (delivery) await db.update(leadDeliveries).set({ result: "reklamiert", claimId }).where(eq(leadDeliveries.id, delivery.id));
  return delivery;
}

/** Abgelehnte Reklamation: Lieferung gilt wieder als angenommen. */
export async function restoreDeliveryAfterRejectedClaim(db: Db, tenantId: number, claimId: number) {
  await db.update(leadDeliveries).set({ result: "angenommen", claimId: null }).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.claimId, claimId)));
}

/**
 * Abgelehnte Reklamation: Der Lead ist nicht mehr „reklamiert“. Er bekommt den Status von vor der Reklamation zurück (steht im Lead-Log),
 * sonst „zugewiesen“, wenn eine Lieferung gilt. Hängt noch eine offene oder genehmigte Reklamation am Lead, bleibt er reklamiert.
 */
export async function restoreLeadAfterRejectedClaim(db: Db, tenantId: number, leadId: number, claimId: number, actorUserId: number | null): Promise<string | null> {
  const lead = (await db.select({ id: leads.id, status: leads.status }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.id, leadId))).limit(1))[0];
  if (!lead || lead.status !== "reklamiert") return null;
  const others = await db.select({ id: claims.id, status: claims.status }).from(claims).where(and(eq(claims.tenantId, tenantId), eq(claims.leadId, leadId)));
  if (others.some((row) => row.id !== claimId && row.status !== "abgelehnt")) return null;
  const before = (await db.select({ previousStatus: leadStatusEvents.previousStatus }).from(leadStatusEvents).where(and(eq(leadStatusEvents.tenantId, tenantId), eq(leadStatusEvents.leadId, leadId), eq(leadStatusEvents.nextStatus, "reklamiert"), ne(leadStatusEvents.previousStatus, "reklamiert"))).orderBy(desc(leadStatusEvents.occurredAt), desc(leadStatusEvents.id)).limit(1))[0];
  const delivered = (await db.select({ id: leadDeliveries.id }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, leadId), inArray(leadDeliveries.result, ["angeboten", "angenommen"]))).limit(1))[0];
  const next = restoredLeadStatus(before?.previousStatus ?? null, Boolean(delivered)); if (!next) return null;
  await db.update(leads).set({ status: next }).where(eq(leads.id, leadId));
  await db.insert(leadStatusEvents).values({ tenantId, leadId, previousStatus: "reklamiert", nextStatus: next, actorUserId, note: "Reklamation abgelehnt – der Lead gilt wieder wie vor der Reklamation." });
  return next;
}

/** Weitergeben nach Reklamation: Regel des Stops für diesen Grund, sonst die Einstellung des Grundes. */
export async function passOnAfterClaim(db: Db, tenantId: number, stopId: number | null | undefined, reasonName: string) {
  const reason = (await db.select({ id: reclamationReasons.id, forwardToNextStop: reclamationReasons.forwardToNextStop }).from(reclamationReasons).where(and(eq(reclamationReasons.tenantId, tenantId), eq(reclamationReasons.name, reasonName))).limit(1))[0];
  if (stopId && reason) { const rule = (await db.select().from(deliveryStopReasons).where(and(eq(deliveryStopReasons.stopId, stopId), eq(deliveryStopReasons.reasonId, reason.id))).limit(1))[0]; if (rule) return rule.passOn; }
  return reason?.forwardToNextStop ?? false;
}

export type DeliverLeadInput = { tenantId: number; actorUserId: number | null; lead: LeadRow; preferChainId?: number | null; preferOrderId?: number | null; allowRepeat?: boolean; now?: Date; settings?: DeliverySettings; excludeChainIds?: number[]; ignoreAssignment?: boolean; passedOn?: boolean; /** v550: der Zeitplaner schiebt einen wartenden Lead nach (er darf vor die anderen Wartenden – die Reihenfolge hält der Zeitplaner) */ quotaRelease?: boolean };

/**
 * Lead ausliefern. Geht es gar nicht los (keine aktive Lieferkette, die zugeordnete Kette nimmt ihn nicht an …), steht der Grund
 * im Lead-Log – so taucht der Lead unter „API-Fehler“ auf, egal wer die Auslieferung angestoßen hat (Knopf, Regel, Zeitplan, Schnittstelle).
 */
/**
 * Kommt der Lead aus einem Gespräch? Dann zählt die Kampagne dieses Gesprächs (Gespräche → Kampagne → „Leads aus dieser Kampagne gehen an“):
 * Hat sie einen eigenen Käufer, bekommt nur er den Lead. Käufer, die an andere Kampagnen gebunden sind, bekommen ihn nicht.
 * null = keine Einschränkung (kein Gespräch oder keine Kampagne mit eigenem Käufer).
 */
export async function leadCampaignRules(db: Db, tenantId: number, leadId: number): Promise<LeadCampaignRules | null> {
  return (await leadCampaignRulesFor(db, tenantId, [leadId])).get(leadId) ?? null;
}
/** Dasselbe für viele Leads auf einmal (Seite „API-Fehler“: Welche Leads können überhaupt an welchen Käufer gehen?). Leads ohne Einschränkung fehlen in der Antwort. */
export async function leadCampaignRulesFor(db: Db, tenantId: number, leadIds: number[]): Promise<Map<number, LeadCampaignRules>> {
  const out = new Map<number, LeadCampaignRules>(); const ids = Array.from(new Set(leadIds)); if (!ids.length) return out;
  const bound = await db.select({ name: callQaCampaigns.name, buyerUserId: callQaCampaigns.buyerUserId }).from(callQaCampaigns).where(and(eq(callQaCampaigns.tenantId, tenantId), isNotNull(callQaCampaigns.buyerUserId)));
  if (!bound.length) return out;
  const buyerIds = Array.from(new Set(bound.map((row) => row.buyerUserId!)));
  const buyers = await db.select({ id: users.id, name: users.name, company: users.company, email: users.email }).from(users).where(inArray(users.id, buyerIds));
  const nameOf = (id: number) => { const buyer = buyers.find((row) => row.id === id); return buyer?.company || buyer?.name || buyer?.email || `Käufer ${id}`; };
  const bindings = bound.map((row) => ({ campaign: row.name, buyerUserId: row.buyerUserId!, buyerName: nameOf(row.buyerUserId!) }));
  const byLead = new Map<number, Array<{ id: number; campaign: string | null; decision: string | null }>>();
  for (let index = 0; index < ids.length; index += 800) {
    const calls = await db.select({ id: callRecords.id, leadId: callRecords.leadId, campaign: callRecords.campaign, decision: callRecords.decision }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), inArray(callRecords.leadId, ids.slice(index, index + 800)), isNotNull(callRecords.campaign))).orderBy(desc(callRecords.id));
    for (const call of calls) { if (!call.leadId) continue; const list = byLead.get(call.leadId) ?? []; if (list.length < 20) list.push({ id: call.id, campaign: call.campaign, decision: call.decision }); byLead.set(call.leadId, list); } // je Lead die 20 neuesten Gespräche
  }
  for (const [leadId, calls] of Array.from(byLead)) { const call = leadCampaignCall(calls); if (call?.campaign) out.set(leadId, { campaign: call.campaign, bindings }); }
  return out;
}

/**
 * v494: Hat ein Käufer einer Auslieferung „gerade kein Platz“ gesagt (Kontingent voll, kein Fachbetrieb frei) und war das außerhalb seiner Arbeitszeit
 * (Einstellung der Auslieferung, ohne Angabe Mo–Fr 08:00–18:00), merkt sich der Lead einen neuen Versuch: am nächsten Arbeitstag zu Beginn der Arbeitszeit,
 * einmal. Der Zeitplaner (alle 15 Minuten) führt ihn aus.
 * v510 (Wunsch vom 14.12., 15:56: „immer an den selben Kunden nochmal versuchen“): auch nach einem „kein Platz“ in der Arbeitszeit – dann am nächsten
 * Arbeitstag zu Beginn der Arbeitszeit, bei derselben Auslieferung (also demselben Kunden), einmal. Kam die Absage gerade auf diesen neuen Versuch, gibt es
 * keinen weiteren. Nichts rückwirkend: nur für Absagen ab dem Update.
 */
async function planCapacityRetry(db: Db, tenantId: number, leadId: number, attempts: DeliveryResult["attempts"], now: Date, actorUserId: number | null) {
  const capacity = [...attempts].reverse().find((attempt) => attempt.outcome === "abgelehnt" && attempt.orderId && refusalCause({ status: attempt.responseStatus ?? null, body: attempt.reason ?? "" }) === "kein_partner");
  if (!capacity?.orderId) return;
  const config = (await db.select({ advancedFilters: orderOperationalConfigs.advancedFilters }).from(orderOperationalConfigs).where(and(eq(orderOperationalConfigs.tenantId, tenantId), eq(orderOperationalConfigs.orderId, capacity.orderId))).limit(1))[0];
  const hours = readWorkHours(config?.advancedFilters);
  const current = (await db.select().from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!current || current.status !== "vorab_abgelehnt") return;
  // v510: Kam die Absage auf den geplanten neuen Versuch selbst (gerade erst ausgeführt), bleibt es beim Nein – einmal heißt einmal
  const previous = capacityPlanOf(current.metadata);
  if (previous && previous.orderId === capacity.orderId && previous.done && now.getTime() - new Date(previous.done).getTime() < 30 * 60_000) return;
  const daytime = insideWorkHours(now, hours); // v510: in der Arbeitszeit – nächster Arbeitstag (bis v509: kein neuer Versuch)
  const plan = { kind: "platz" as const, orderId: capacity.orderId, at: (daytime ? nextDayWorkStart(now, hours) : nextWorkStart(now, hours)).toISOString(), refusedAt: now.toISOString(), buyerName: capacity.buyerName, hours: workHoursText(hours), done: null, ...(daytime ? { daytime: true } : {}) };
  const order = (await db.select({ orderNumber: orders.orderNumber }).from(orders).where(eq(orders.id, capacity.orderId)).limit(1))[0];
  await db.update(leads).set({ metadata: { ...metadataOf(current), deliveryRetry: plan, assignedOrderId: capacity.orderId, ...(order ? { assignedOrderNumber: order.orderNumber } : {}) } }).where(eq(leads.id, leadId));
  await db.insert(leadStatusEvents).values({ tenantId, leadId, previousStatus: current.status, nextStatus: current.status, actorUserId, note: capacityRetryNote(plan) });
}

/**
 * v494: Kam der Lead nicht an, ohne dass der Käufer Nein gesagt hat (keine Verbindung, keine Antwort, Störung – der Lead bleibt „Genehmigt“), merkt er sich
 * den Beginn der neuen Regel: Der Zeitplaner versucht es alle 2½ Stunden noch einmal, höchstens 2 Tage (shared/delivery-retry). Nichts rückwirkend: nur beim
 * ersten Fehlschlag für diese Auslieferung – kam er schon vorher (mit der alten Version) nicht an, läuft die alte Regel zu Ende. Schickt ein Mensch ihn
 * noch einmal los, nachdem die 2 Tage um sind (oder vorher ohne die neue Regel), beginnen die 2 Tage neu.
 */
async function noteTechRetry(db: Db, tenantId: number, leadId: number, attempts: DeliveryResult["attempts"], now: Date, human: boolean) {
  // zurückgehalten (eine Pflichtangabe fehlte, nichts gesendet) ist keine Übertragung – dafür bleibt es bei 3 Versuchen im Abstand von 30 Minuten
  const failed = attempts.filter((attempt) => attempt.outcome === "abgelehnt" && attempt.orderId && refusalCause({ status: attempt.responseStatus ?? null, body: attempt.reason ?? "" }) !== "nicht_gesendet");
  const orderId = failed[failed.length - 1]?.orderId; if (!orderId) return;
  const current = (await db.select().from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!current) return;
  const meta = metadataOf(current);
  if (Number(meta.assignedOrderId) !== orderId) return; // nachgeliefert wird nur, was an dieser Auslieferung hängt
  const running = techRetryOf(current.metadata, orderId);
  if (running && !(human && now.getTime() - new Date(running.since).getTime() >= TECH_RETRY_DAYS * 86_400_000)) return; // die 2 Tage laufen schon
  if (!running && !human) {
    const rows = await db.select({ id: leadDeliveries.id }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, leadId), eq(leadDeliveries.orderId, orderId), eq(leadDeliveries.result, "abgelehnt")));
    if (rows.length > failed.filter((attempt) => attempt.orderId === orderId).length) return; // kam schon vorher nicht an → alte Regel
  }
  const since = new Date(Math.floor(now.getTime() / 1000) * 1000); // auf die Sekunde – so genau speichert die Datenbank die Versuche
  await db.update(leads).set({ metadata: { ...meta, techRetry: { orderId, since: since.toISOString() } } }).where(eq(leads.id, leadId));
}

/**
 * v515 (ergoflix: „höchstens 3 Versuche im Abstand von 5 Minuten“, auch bei einer Antwort 400 bis 599): Kam der Lead an einer Schnittstelle mit der Regel
 * „kurz“ nicht an, merkt er sich den nächsten Versuch in 5 Minuten (`metadata.quickRetry`). Der Lauf jede Minute (runQuickRetries) schickt ihn dann noch einmal
 * zu derselben Auslieferung. Nach dem 3. Fehlschlag steht er auf „Hängend“ (und unter „API-Fehler“). Schickt ein Mensch ihn los, beginnt die Zählung neu.
 */
async function noteQuickRetry(db: Db, tenantId: number, leadId: number, failure: { orderId: number | null; buyerName: string }, now: Date, human: boolean) {
  if (!failure.orderId) return; // ohne Auslieferung (Station 2 einer Kette …) kein Zeitplan – wie bei der Regel für Störungen
  const current = (await db.select().from(leads).where(eq(leads.id, leadId)).limit(1))[0]; if (!current) return;
  const meta = metadataOf(current);
  const running = quickRetryOf(current.metadata, failure.orderId);
  const fresh = human || !running || !running.next || now.getTime() - new Date(running.since).getTime() > 60 * 60_000;
  const tries = fresh ? 1 : running.tries + 1;
  const done = tries >= QUICK_RETRY_TRIES;
  const stamp = { orderId: failure.orderId, since: fresh ? now.toISOString() : running.since, tries, next: done ? null : new Date(now.getTime() + QUICK_RETRY_MINUTES * 60_000).toISOString(), buyerName: failure.buyerName };
  const { techRetry: _techRetry, ...rest } = meta; // die Regel für Störungen (alle 2½ Stunden) gilt hier nicht
  await db.update(leads).set({ metadata: { ...rest, quickRetry: stamp }, ...(done ? { status: "hängend" as const } : {}) }).where(eq(leads.id, leadId));
  await db.insert(leadStatusEvents).values({ tenantId, leadId, previousStatus: current.status, nextStatus: done ? "hängend" : current.status, actorUserId: null, note: quickRetryNote(stamp) });
}

export async function deliverLeadNow(db: Db, input: DeliverLeadInput): Promise<DeliveryResult> {
  let result: DeliveryResult;
  try { result = await deliverLeadCore(db, input); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    // „Bereits ausgeliefert“ ist ein Schutz vor doppelter Auslieferung, kein Problem des Leads
    // v474: Auch die Sperrliste ist kein Problem der Auslieferung – der Vermerk dazu steht schon am Lead (catchBlockedLead), unter „API-Fehler“ erscheint nichts
    if (message && !message.startsWith("Lead wurde bereits") && !isBlockRefusal(message)) await noteDeliveryFailure(db, input.tenantId, input.lead, message, input.actorUserId).catch(() => undefined);
    // v550: Ging er nur wegen eines vollen Kontingents nicht raus, wartet er darauf (Vermerk danach – er steht im Lead-Log zuletzt)
    const waits = (error as { quotaWait?: QuotaBlocked | null } | null)?.quotaWait;
    if (waits) await markQuotaWait(db, input.tenantId, input.lead.id, waits, input.now ?? new Date(), input.actorUserId).catch((failure) => console.error("[Auslieferung] Warten auf das Kontingent nicht vermerkt:", failure instanceof Error ? failure.message : failure));
    else await clearQuotaWait(db, input.lead.id).catch(() => undefined); // ein anderer Grund – dann wartet er nicht (mehr) auf das Kontingent und hält niemanden auf
    throw error;
  }
  // v550: wartet auf ein Kontingent (niemand nahm ihn, ein Käufer nur wegen seines Kontingents nicht) – oder ist raus: dann wartet er nicht mehr
  if (result.result === "abgelehnt" && result.quotaWait) await markQuotaWait(db, input.tenantId, input.lead.id, result.quotaWait, input.now ?? new Date(), input.actorUserId).catch((failure) => console.error("[Auslieferung] Warten auf das Kontingent nicht vermerkt:", failure instanceof Error ? failure.message : failure));
  else await clearQuotaWait(db, input.lead.id).catch(() => undefined); // raus – oder aus einem anderen Grund nicht: dann wartet er nicht (mehr) auf das Kontingent
  return result;
}

/** Vermerk „Auslieferung nicht möglich: …“ am Lead – so steht der Grund unter API Controlling. Derselbe Grund steht höchstens alle 6 Stunden einmal da. */
export async function noteDeliveryFailure(db: Db, tenantId: number, lead: LeadRow, message: string, actorUserId: number | null) {
  const note = `${NOT_POSSIBLE_PREFIX}${message}`.slice(0, 900);
  const last = (await db.select({ note: leadStatusEvents.note, occurredAt: leadStatusEvents.occurredAt }).from(leadStatusEvents).where(eq(leadStatusEvents.leadId, lead.id)).orderBy(desc(leadStatusEvents.id)).limit(1))[0];
  if (last?.note === note && Date.now() - last.occurredAt.getTime() < 6 * 3_600_000) return; // derselbe Grund steht schon da (der Zeitplan versucht es regelmäßig wieder)
  await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId, note });
}

async function deliverLeadCore(db: Db, input: DeliverLeadInput): Promise<DeliveryResult> {
  const { tenantId, lead } = input; const now = input.now ?? new Date();
  // v474: Sperrliste – ein gesperrter Kontakt geht an keinen Käufer, weder von selbst noch von Hand. Der Lead wird dabei „Deaktiviert“ (wenn er bei keinem Käufer liegt).
  const blockedBy = await findLeadBlock(db, tenantId, lead);
  if (blockedBy) { await catchBlockedLead(db, tenantId, lead, blockedBy, input.actorUserId); throw new Error(blockRefusal(blockedBy)); }
  // v545 (Wunsch vom 22.12.: „Ohne Straße und Hausnummer muss der auch bei API Controlling landen als Fehlermeldung“): ohne Anschrift an keinen Käufer –
  // weder von selbst noch von Hand. Der Vermerk („Auslieferung nicht möglich: Straße und Hausnummer fehlen …“) schreibt deliverLeadNow; unter API Controlling
  // steht der Lead dann als „Angaben fehlen“ – nachtragen und noch einmal ausliefern. Kein Käufer wird gefragt, nichts wird gezählt.
  if (leadStreetMissing(lead.metadata)) throw new Error(STREET_MISSING_REFUSAL);
  const settings = input.settings ?? await loadDeliverySettings(db, tenantId);
  const metadata = metadataOf(lead);
  const preferChainId = input.ignoreAssignment ? null : input.preferChainId ?? (Number(metadata.assignedDeliveryChainId) || null);
  const preferOrderId = input.ignoreAssignment ? null : input.preferOrderId ?? (Number(metadata.assignedOrderId) || null);

  // Schutz vor Doppelauslieferung desselben Leads
  const previousDeliveries = await db.select().from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, lead.id)));
  const alreadyDelivered = previousDeliveries.find((row) => row.result === "angeboten" || row.result === "angenommen");
  if (alreadyDelivered && !input.allowRepeat) throw new Error(`Lead wurde bereits an ${alreadyDelivered.buyerName} ausgeliefert (${alreadyDelivered.occurredAt.toLocaleString("de-DE")}). Erneute Auslieferung nur ausdrücklich mit „erneut ausliefern“.`);

  const excluded = new Set(input.excludeChainIds ?? []);
  // Bestellungen ohne eigene Lieferkette bekommen bei Bedarf eine Standard-Kette (ein Stop = Käufer der Bestellung)
  if (preferOrderId) {
    const forOrder = await db.select({ id: deliveryChains.id }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.orderId, preferOrderId), eq(deliveryChains.categoryId, lead.categoryId))); if (!forOrder.length) await ensureOrderChains(db, tenantId, preferOrderId);
    // v441: Nimmt die zugeordnete Auslieferung (Regel „Auslieferung zuordnen“ oder von Hand) Leads dieser Kategorie gar nicht, geht der Lead nicht
    // stillschweigend an eine andere Auslieferung (bis v440: an irgendeine passende – die Regel „griff nicht“), sondern bleibt mit klarem Grund stehen.
    if (!forOrder.length && !input.passedOn) {
      const assigned = (await db.select({ order: orders, config: orderOperationalConfigs }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), eq(orders.id, preferOrderId))).limit(1))[0];
      if (assigned && ["offen", "aktiv"].includes(assigned.order.status) && !orderCategoryIds(assigned.order, assigned.config ?? null).includes(lead.categoryId)) {
        const categoryName = (await db.select({ name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.id, lead.categoryId)).limit(1))[0]?.name ?? "dieses Leads";
        throw new Error(`Die zugeordnete Auslieferung ${assigned.order.orderNumber} nimmt keine Leads der Kategorie „${categoryName}“ – bitte in der Auslieferung die Kategorie ergänzen oder die Zuordnung (Regel) ändern.`);
      }
    }
  }
  else if (!preferChainId) {
    // Offene Bestellungen, zu denen die Kategorie des Leads gehört (Hauptkategorie ODER eine der weiteren – bis v375 zählte hier nur die Hauptkategorie,
    // ein Lead der zweiten Kategorie fand dann keine Kette): Fehlt für diese Kategorie die Kette, wird sie aus der Bestellung angelegt.
    const openRows = await db.select({ id: orders.id, categoryId: orders.categoryId, categoryIds: orderOperationalConfigs.categoryIds }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), or(eq(orders.status, "offen"), eq(orders.status, "aktiv"))));
    const openOrders = openRows.filter((row) => row.categoryId === lead.categoryId || numberList(row.categoryIds).includes(lead.categoryId));
    if (openOrders.length) { const withChain = new Set((await db.select({ orderId: deliveryChains.orderId }).from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.categoryId, lead.categoryId), inArray(deliveryChains.orderId, openOrders.map((order) => order.id))))).map((row) => row.orderId)); for (const order of openOrders) if (!withChain.has(order.id)) await ensureOrderChains(db, tenantId, order.id); }
  }
  const chains = (await db.select().from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.categoryId, lead.categoryId), eq(deliveryChains.status, "aktiv")))).filter((chain) => !excluded.has(chain.id));
  const orderIds = Array.from(new Set(chains.map((chain) => chain.orderId).filter((id): id is number => typeof id === "number")));
  const configs = orderIds.length ? await db.select().from(orderOperationalConfigs).where(and(eq(orderOperationalConfigs.tenantId, tenantId), inArray(orderOperationalConfigs.orderId, orderIds))) : [];
  const orderRows = orderIds.length ? await db.select().from(orders).where(and(eq(orders.tenantId, tenantId), inArray(orders.id, orderIds))) : [];
  const deliveredRows = orderIds.length ? await db.select({ orderId: leadDeliveries.orderId, occurredAt: leadDeliveries.occurredAt, categoryId: leads.categoryId }).from(leadDeliveries).innerJoin(leads, eq(leads.id, leadDeliveries.leadId)).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.orderId, orderIds), inArray(leadDeliveries.result, [...QUANTITY_COUNTED_RESULTS]))) : [];
  // v426: Was auf die Leadmenge zählt – insgesamt (einmalig) bzw. am laufenden Tag (v428) / in der laufenden Woche / im laufenden Monat (shared/order-quantity.ts)
  const deliveredCount = new Map<number, number>(); for (const orderId of orderIds) deliveredCount.set(orderId, countTowardsQuantity(deliveredRows.filter((row) => row.orderId === orderId), configs.find((row) => row.orderId === orderId)?.quantityPeriod, now));
  // v428: dasselbe je Kategorie des Leads – für Mengen je Kategorie („Wärmepumpe 100 am Tag, Photovoltaik 30 am Tag“)
  const deliveredByCategory = new Map<number, Map<number, number>>(); for (const orderId of orderIds) deliveredByCategory.set(orderId, countByCategory(deliveredRows.filter((row) => row.orderId === orderId), configs.find((row) => row.orderId === orderId)?.quantityPeriod, now));
  const categoryLabel = configs.some((row) => categoryAmount(row.categoryQuantities, lead.categoryId) !== null) ? (await db.select({ name: leadCategories.name }).from(leadCategories).where(eq(leadCategories.id, lead.categoryId)).limit(1))[0]?.name ?? null : null;
  const duplicates = await duplicateTargets(db, tenantId, lead, settings, now);
  const campaignRules = await leadCampaignRules(db, tenantId, lead.id); // Kampagne mit eigenem Käufer: nur an ihn – Käufer anderer Kampagnen: nicht
  // Kappen je Kette (Tag / gesamt) und je Stop (max. Leads)
  const chainIds = chains.map((chain) => chain.id);
  const chainDeliveries = chainIds.length ? await db.select({ chainId: leadDeliveries.chainId, stopId: leadDeliveries.stopId, occurredAt: leadDeliveries.occurredAt }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.chainId, chainIds), inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"]))) : [];
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  const chainTotal = new Map<number, number>(); const chainToday = new Map<number, number>(); const stopTotal = new Map<number, number>();
  for (const row of chainDeliveries) { if (row.chainId) { chainTotal.set(row.chainId, (chainTotal.get(row.chainId) ?? 0) + 1); if (row.occurredAt >= dayStart) chainToday.set(row.chainId, (chainToday.get(row.chainId) ?? 0) + 1); } if (row.stopId) stopTotal.set(row.stopId, (stopTotal.get(row.stopId) ?? 0) + 1); }
  // Konflikt-Käufer: bei welchen Käufer-Konten liegt dieser Kontakt bereits?
  const conflictBuyerIds = new Set<number>();
  if (duplicates.buyerNames.size) { const stopRows = await db.select({ buyerName: deliveryStops.buyerName, buyerUserId: deliveryStops.buyerUserId }).from(deliveryStops).innerJoin(deliveryChains, eq(deliveryChains.id, deliveryStops.chainId)).where(eq(deliveryChains.tenantId, tenantId)); for (const row of stopRows) if (row.buyerUserId && duplicates.buyerNames.has(row.buyerName.toLowerCase())) conflictBuyerIds.add(row.buyerUserId); for (const config of configs) if (config.buyerUserId && duplicates.orderIds.has(config.orderId)) conflictBuyerIds.add(config.buyerUserId); }
  const stopBuyerIds = new Set<number>();
  // v424: Käufer mit eigener Bestellung für diese Sparte bekommen deren Leads nur über die Bestellung – nie über eine Kette ohne Bestellung (shared/order-chain.ts)
  const orderBuyers = orderBuyersFor(await db.select({ categoryId: orders.categoryId, categoryIds: orderOperationalConfigs.categoryIds, buyerUserId: orderOperationalConfigs.buyerUserId, buyerName: orders.buyerName, company: users.company }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).leftJoin(users, eq(users.id, orderOperationalConfigs.buyerUserId)).where(eq(orders.tenantId, tenantId)), lead.categoryId);
  const loaded = await Promise.all(chains.map(async (chain) => {
    const allStops = await db.select().from(deliveryStops).where(eq(deliveryStops.chainId, chain.id)).orderBy(deliveryStops.position);
    const activeStops = allStops.filter((stop) => stop.active);
    const viaOrder = chain.orderId ? [] : activeStops.filter((stop) => orderBuyers.has(stop));
    const stops = viaOrder.length ? activeStops.filter((stop) => !orderBuyers.has(stop)) : activeStops;
    for (const stop of stops) if (stop.buyerUserId) stopBuyerIds.add(stop.buyerUserId);
    // Station 1 der Bestellung (v376) – auch wenn sie ausgeschaltet ist: Dann liefert keine der übrigen Stationen „für die Bestellung“
    const stationId = chain.orderId ? allStops.find((stop) => stop.orderStop)?.id ?? null : null;
    return { chain, stops, viaOrder, stationId, config: chain.orderId ? configs.find((row) => row.orderId === chain.orderId) : undefined, order: chain.orderId ? orderRows.find((row) => row.id === chain.orderId) : undefined };
  }));
  const memberBlocks = await buyerMemberBlocks(db, tenantId, [...configs, ...Array.from(stopBuyerIds).map((buyerUserId) => ({ buyerUserId } as OrderConfigRow))], lead.categoryId);
  // v550 (Wunsch vom 23.12.: „Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle …“): Kontingent im Dashboard je Käufer – ist es voll (oder warten
  // schon Leads darauf), nimmt dieser Käufer den Lead jetzt nicht; wie eine Sperre des Käufers: Station 1 wird übersprungen, weitere Stationen bekommen ihn.
  // Für Kategorien mit Kontingent zählt die Leadmenge der Auslieferung nicht mehr (orderBlocks) – die Menge kommt aus dem Dashboard.
  const gateBuyers = Array.from(new Set([...configs.map((config) => config.buyerUserId), ...Array.from(stopBuyerIds)].filter((id): id is number => typeof id === "number" && id > 0)));
  const gates = await quotaGates(db, tenantId, gateBuyers, { id: lead.id, categoryId: lead.categoryId }, now, input.quotaRelease === true);
  for (const [buyerUserId, gate] of Array.from(gates.entries())) if (gate.block && !memberBlocks.has(buyerUserId)) memberBlocks.set(buyerUserId, gate.block);
  const candidates: Candidate[] = loaded.map(({ chain, stops, viaOrder, stationId, config, order }) => {
    let eligibility: Candidate["eligibility"]; let stationSkip: string | null = null;
    const supplierIds = numberList(chain.supplierIds);
    // Was die Bestellung selbst betrifft (ausgeschaltet, noch nicht gestartet, beendet, Menge erreicht, Lieferant nicht zugelassen) – und was nur ihren Käufer
    const blocks = orderBlocks(config, lead, chain.orderId ? deliveredCount.get(chain.orderId) ?? 0 : 0, now, chain.orderId ? deliveredByCategory.get(chain.orderId)?.get(lead.categoryId) ?? 0 : 0, categoryLabel, Boolean(config?.buyerUserId && gates.get(config.buyerUserId)?.covered) /* v550: Menge aus dem Dashboard */);
    /** Käufer-Konto einer Station: ihr eigenes – das der Bestellung nur bei Station 1 (bis v375 bei jeder Station ohne Konto: Eine weitere Station „nur mit Namen“ wäre so über das Konto des Bestell-Käufers geliefert worden) */
    const buyerOf = (stop: StopRow) => stop.buyerUserId ?? (deliversForOrder(stop.id, stationId) ? config?.buyerUserId ?? null : null);
    if (!stops.length) eligibility = viaOrder.length ? { eligible: false, reason: viaOrderReason(viaOrder.map((stop) => stop.buyerName)), viaOrder: true } : { eligible: false, reason: "Lieferkette hat keinen aktiven Stop" };
    else if (order && !["offen", "aktiv"].includes(order.status)) eligibility = { eligible: false, reason: `Auslieferung ${order.orderNumber} ist ${order.status}` };
    else if (order && !orderHasBuyer(order, config)) eligibility = { eligible: false, reason: NO_BUYER_REASON }; // „Bestellung anlegen“ ohne gewählten Käufer: nahm bis v375 Leads als „angeboten an Noch nicht gewählt“ an
    else if (blocks.chain) eligibility = { eligible: false, reason: blocks.chain }; // zuerst die Bestellung: Dort wird es auch geändert (die Lieferanten der Kette kommen von ihr)
    else if (chain.country && lead.country !== chain.country) eligibility = { eligible: false, reason: `Kette nur für Land ${chain.country}` };
    else if (chain.supplierFilterMode === "include" && (!lead.supplierId || !supplierIds.includes(lead.supplierId))) eligibility = { eligible: false, reason: "Lieferant nicht in dieser Kette freigegeben" };
    else if (chain.supplierFilterMode === "exclude" && lead.supplierId && supplierIds.includes(lead.supplierId)) eligibility = { eligible: false, reason: "Lieferant für diese Kette ausgeschlossen" };
    else if (chain.totalCap && (chainTotal.get(chain.id) ?? 0) >= chain.totalCap) eligibility = { eligible: false, reason: "Maximale Leads insgesamt erreicht" };
    else if (chain.dailyCap && (chainToday.get(chain.id) ?? 0) >= chain.dailyCap) eligibility = { eligible: false, reason: "Tageshöchstgrenze erreicht" };
    else if (stops.every((stop) => duplicates.buyerNames.has(stop.buyerName.toLowerCase()))) eligibility = { eligible: false, reason: "Dublettenschutz: Kontakt wurde bereits an diesen Käufer geliefert" };
    else {
      // Die Bestellung: Läuft sie selbst nicht, geht über die Kette nichts raus. Kann nur ihr Käufer nicht (Gebiet, Liefertag, Pause, Dublette, Zugang),
      // hält das allein Station 1 auf – weitere Stationen bekommen den Lead (shared/order-chain.ts, orderGate).
      const gate = orderGate({ blocks, duplicate: Boolean(chain.orderId && duplicates.orderIds.has(chain.orderId)), buyerBlock: config?.buyerUserId ? memberBlocks.get(config.buyerUserId) ?? null : null, stationId, activeStopIds: stops.map((stop) => stop.id) });
      eligibility = gate.eligible ? { eligible: true } : { eligible: false, reason: gate.reason }; stationSkip = gate.stationSkip;
    }
    if (eligibility.eligible && campaignRules && stops.length && stops.every((stop) => campaignDeliverySkip(campaignRules, buyerOf(stop)))) eligibility = { eligible: false, reason: campaignDeliverySkip(campaignRules, buyerOf(stops[0]))! };
    return { chain, stops, config, order, eligibility, stationId, stationSkip };
  });
  if (!candidates.length) throw new Error("Keine aktive Lieferkette mit Stop für diese Lead-Kategorie verfügbar.");

  const explain = (items: Candidate[]) => items.map((item) => `${item.chain.name}: ${item.eligibility.reason ?? "nicht verfügbar"}`).join("; ");
  // v550: der erste Käufer (in der Reihenfolge der Ketten und Stationen), den nur sein Kontingent aufhält – auf ihn wartet der Lead, wenn ihn niemand nimmt
  const quotaBlocked: QuotaBlocked | null = (() => { for (const item of candidates) for (const buyerUserId of [item.config?.buyerUserId ?? null, ...item.stops.map((stop) => stop.buyerUserId ?? null)]) { const gate = buyerUserId ? gates.get(buyerUserId) : undefined; if (buyerUserId && gate?.block && memberBlocks.get(buyerUserId) === gate.block) return { buyerUserId, accountId: gate.accountId, who: gate.who, block: gate.block, categoryId: lead.categoryId }; } return null; })();
  const failWith = (message: string): never => { const error = new Error(message) as Error & { quotaWait?: QuotaBlocked | null }; error.quotaWait = quotaBlocked; throw error; };
  let pool = candidates.filter((item) => item.eligibility.eligible);
  if (preferChainId) {
    const preferred = candidates.filter((item) => item.chain.id === preferChainId);
    // v424: Eine (alte) Kette ohne Bestellung, deren Käufer eine Bestellung hat, gibt den Lead an die Bestellung ab – statt den Lead aufzuhalten
    if (preferred.length && !preferred[0].eligibility.eligible && !input.passedOn && !preferred[0].eligibility.viaOrder) failWith(`Die zugeordnete Lieferkette kann den Lead gerade nicht annehmen (${explain(preferred)}).`);
    if (preferred.length && preferred[0].eligibility.eligible) pool = preferred; // beim Weitergeben nach Reklamation: Kette nicht mehr zuständig → alle passenden Ketten
  } else if (preferOrderId) {
    const preferred = candidates.filter((item) => item.chain.orderId === preferOrderId);
    if (preferred.length && !preferred.some((item) => item.eligibility.eligible)) failWith(`Die zugeordnete Auslieferung kann den Lead gerade nicht annehmen (${explain(preferred)}).`);
    if (preferred.length) pool = preferred.filter((item) => item.eligibility.eligible);
  }
  if (!pool.length) failWith(`Keine aktive Lieferkette mit Stop für diese Lead-Kategorie verfügbar (${explain(candidates)}).`);

  const attempts: DeliveryAttempt[] = []; const tried = new Set<number>(); let claimId: number | undefined;
  const toCandidate = (item: Candidate) => ({ id: item.chain.id, priority: item.chain.priority, status: item.chain.status, stopCount: item.stops.length, hasOrder: Boolean(item.chain.orderId) });
  let lastResult: DeliveryResult | null = null; let stopOnExhausted = false; let passedOn = input.passedOn ?? false;
  // v416: Absagen der Käufer in diesem Durchlauf – daraus wird der Status, wenn niemand den Lead nimmt („Dublette“ / „PrePing abgelehnt“)
  let refusal: "dublette" | "vorab_abgelehnt" | null = null; let mappedClaim = false;
  /** v515: zuletzt an einer Schnittstelle mit „3 Versuche im Abstand von 5 Minuten“ gescheitert – dann gilt diese Regel statt der für Störungen */
  let quickFailure: { orderId: number | null; buyerName: string } | null = null;
  const suppliersDelivered = new Set<number>();
  /** v426: „Ausgeliefert“ steht in diesem Durchlauf schon im Lead-Log (nur einmal – auch wenn mehrere Käufer annehmen) */
  let deliveredNoted = false;
  outer: while (!stopOnExhausted) {
    // Feste Reihenfolge der Ketten (kleinste Zahl zuerst, bei gleicher Zahl die ältere) – es wird nicht abgewechselt
    const selected = selectNextChain(pool.filter((item) => !tried.has(item.chain.id)).map(toCandidate));
    if (!selected) break;
    const target = pool.find((item) => item.chain.id === selected.id)!; tried.add(target.chain.id);
    let sold = 0;
    // Wasserfall: Stops von oben nach unten
    for (const stop of target.stops) {
      const currentLead = (await db.select().from(leads).where(eq(leads.id, lead.id)).limit(1))[0] ?? lead;
      // Nur Station 1 liefert „für die Bestellung“ (zählt zu ihrer Menge, läuft über das Konto ihres Käufers, gehört zu ihren Lieferungen).
      // Weitere Stationen sind eigene Abnehmer – in älteren Ketten ohne gekennzeichnete Station 1 bleibt es, wie es war.
      const forOrder = deliversForOrder(stop.id, target.stationId); const ownOrder = forOrder ? target.order : undefined; const rowOrderId = forOrder ? target.chain.orderId ?? null : null;
      const buyerUserId = stop.buyerUserId ?? (forOrder ? target.config?.buyerUserId ?? null : null);
      let skip: string | null = null;
      if (target.stationSkip && stop.id === target.stationId) skip = target.stationSkip;
      else if (duplicates.buyerNames.has(stop.buyerName.toLowerCase())) skip = "Dublette: Kontakt liegt bereits bei diesem Käufer";
      else if (buyerUserId && memberBlocks.has(buyerUserId)) skip = memberBlocks.get(buyerUserId) ?? "Käufer nicht verfügbar";
      else if (campaignDeliverySkip(campaignRules, buyerUserId)) skip = campaignDeliverySkip(campaignRules, buyerUserId);
      else skip = stopSkipReason(stop, currentLead, { now, suppliersDelivered, conflictBuyerIds, stopDeliveries: stopTotal.get(stop.id) ?? 0 });
      // v460: Der Käufer hat eine Schnittstelle, für diesen Lead ist aber keine eingeschaltet oder keine passt (Sparte ohne Endpoint, Endpoint aus, Filter).
      // Bis v459 galt der Lead dann als „angeboten“ („Ausgeliefert“), ohne dass der Käufer ihn je bekam – jetzt wird die Station mit dem Grund übersprungen.
      if (!skip && buyerUserId) skip = await buyerEndpointGap(db, { tenantId, buyerUserId, lead: currentLead, buyerName: stop.buyerName, extraValues: { order_number: target.order?.orderNumber ?? "", unit_price: stop.unitPrice } });
      if (skip) {
        await db.insert(leadDeliveries).values({ tenantId, leadId: lead.id, chainId: target.chain.id, stopId: stop.id, orderId: rowOrderId, buyerName: stop.buyerName, unitPrice: stop.unitPrice, result: "übersprungen", skipReason: skip.slice(0, 160), occurredAt: now });
        attempts.push({ chainId: target.chain.id, chainName: target.chain.name, stopId: stop.id, buyerName: stop.buyerName, orderId: rowOrderId, outcome: "übersprungen", responseStatus: undefined, reason: skip });
        continue;
      }
      const windowEndsAt = new Date(now.getTime() + (stop.reclamationWindowHours ?? 0) * 3_600_000);
      let deliveryId = 0;
      await db.transaction(async (tx) => {
        const inserted = await tx.insert(leadDeliveries).values({ tenantId, leadId: lead.id, chainId: target.chain.id, stopId: stop.id, orderId: rowOrderId, buyerName: stop.buyerName, unitPrice: stop.unitPrice, result: "angeboten", windowEndsAt, acceptedAt: stop.reclamationWindowHours ? null : now, occurredAt: now });
        deliveryId = Number(inserted[0]?.insertId) || 0;
        await tx.update(leads).set({ status: "zugewiesen", assignedAt: now }).where(eq(leads.id, lead.id));
        // v426: Der Vermerk „Auslieferung an …“ (im Lead-Log „Lead-Status: Ausgeliefert“) kommt erst, wenn der Käufer den Lead hat – noteDelivered
        // „erfüllt“ nur bei einer einmaligen Menge – eine Tages-, Wochen- oder Monatsmenge läuft im nächsten Zeitraum weiter (v426).
        // v428: Mit Mengen je Kategorie erst, wenn jede Kategorie der Bestellung ihre Menge hat (eine Kategorie ohne Menge: nie).
        if (ownOrder) {
          const delivered = ownOrder.deliveredCount + 1; const once = readQuantityPeriod(target.config?.quantityPeriod) === "einmalig"; const split = readCategoryQuantities(target.config?.categoryQuantities);
          const counts = deliveredByCategory.get(ownOrder.id) ?? new Map<number, number>(); const ids = orderCategoryIds(ownOrder, target.config ?? null);
          const fromDashboard = Boolean(target.config?.buyerUserId && gates.get(target.config.buyerUserId)?.covered); // v550: Menge aus dem Dashboard – die Auslieferung ist damit nie „erfüllt“
          const full = !once || fromDashboard ? false : split.length ? ids.length > 0 && ids.every((id) => { const cap = split.find((item) => item.categoryId === id)?.amount; return cap !== undefined && (counts.get(id) ?? 0) + (id === lead.categoryId ? 1 : 0) >= cap; }) : Boolean(ownOrder.quantity && delivered >= ownOrder.quantity);
          await tx.update(orders).set({ deliveredCount: delivered, status: full ? "erfüllt" : ownOrder.status }).where(eq(orders.id, ownOrder.id));
        }
      });
      stopTotal.set(stop.id, (stopTotal.get(stop.id) ?? 0) + 1);
      // Opt-in: jede Zustellung ist eine „Verwendung“ der Einwilligung (Frist von 5 Jahren beginnt neu); fehlt für diesen Käufer eine Einwilligung, geht auf Wunsch die SMS-Bestätigung raus
      try { const { recordOptInUsage } = await import("./opt-in"); await recordOptInUsage(db, tenantId, lead.id, { kind: "zustellung", buyerName: stop.buyerName, buyerUserId: stop.buyerUserId ?? null, orderId: rowOrderId }, process.env.APP_URL ?? null); } catch (error) { console.error("[Opt-in] Verwendung nicht protokolliert:", error instanceof Error ? error.message : error); }
      // v426 (Frage vom 02.12.: „Wieso wiederholt sich hier der Lead-Log?“): „Ausgeliefert“ im Lead-Log und „verkauft“ in der Glocke erst, wenn der Käufer
      // den Lead hat – angenommen oder (ohne Schnittstelle) angeboten. Bis v425 standen beide schon vor seiner Antwort da, auch wenn er dann ablehnte;
      // nahm erst der zweite Käufer an, nannte der Vermerk den ersten. Status vorher = der vor diesem Durchlauf (nicht das „zugewiesen“ eines abgelehnten Versuchs).
      const noteDelivered = async () => {
        if (!deliveredNoted && lead.status !== "zugewiesen") await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `Auslieferung an ${stop.buyerName} (${target.chain.name}, Stop ${stop.position})` });
        deliveredNoted = true;
        await logActivity(db, tenantId, { kind: "lead_verkauft", title: `Lead ${lead.publicId} an ${stop.buyerName} verkauft`, detail: `${Number(stop.unitPrice ?? 0).toFixed(2).replace(".", ",")} € · ${target.chain.name}${ownOrder ? ` · Auslieferung ${ownOrder.orderNumber}` : ""}`, leadId: lead.id, actorUserId: input.actorUserId ?? null, refType: "leadDelivery", refId: deliveryId || null });
      };

      // Übergabe: API-Calls des Käufer-Kontos des Stops (Benutzer → Integration), sonst dessen Partnerintegration, sonst „angeboten“ (manuell)
      let integration: IntegrationRow | undefined; let outcome: ExportOutcome | undefined; let handOverName = ""; let matchedRule: Awaited<ReturnType<typeof handOverToBuyerEndpoints>>["matchedRule"] = null; let quickHere = false;
      // v424 (Wunsch vom 02.12.: „Die Opt-in-Infos dürfen wie die Gespräche niemals an Kunden gehen“): Der Käufer bekommt keine Angaben zur Einwilligung –
      // weder Nummer, Art, Status noch den Link zum Nachweis. Bis v423 gingen sie als opt_in_number, opt_in_status, opt_in_proof_url und als Zusatzfelder mit.
      if (buyerUserId) {
        const handOver = await handOverToBuyerEndpoints(db, { tenantId, buyerUserId, lead: currentLead, extraValues: { order_number: target.order?.orderNumber ?? "", unit_price: stop.unitPrice }, skipEmptyFields: settings.skipEmptyApiFields });
        // v414: Bei einer Ablehnung zählt die Antwort des Empfängers (z. B. „4032: Sorry, we already know this lead“) – daran wird eine Dublette erkannt, und sie steht als Grund im Lead-Log
        if (handOver.attempted) { outcome = { eventType: handOver.ok ? "geliefert" : "abgelehnt", externalReference: handOver.partnerReference ?? lead.publicId, responseStatus: handOver.status, responseBody: handOver.ok ? handOver.summary : handOver.failureText || handOver.summary }; handOverName = `API-Call${handOver.results.length > 1 ? "s" : ""} (${handOver.summary})`; matchedRule = handOver.matchedRule; quickHere = Boolean(handOver.quickRetry && !handOver.ok); }
      }
      if (!outcome) {
        integration = await resolveBuyerIntegration(db, tenantId, buyerUserId ? { buyerUserId } : undefined);
        if (!integration) {
          await noteDelivered(); // ohne Schnittstelle: angeboten – der Käufer hat den Lead
          attempts.push({ chainId: target.chain.id, chainName: target.chain.name, stopId: stop.id, buyerName: stop.buyerName, orderId: rowOrderId, outcome: "angeboten", responseStatus: undefined });
          return { chainId: target.chain.id, stopId: stop.id, buyerName: stop.buyerName, unitPrice: stop.unitPrice, orderId: rowOrderId, result: "angeboten", export: null, attempts };
        }
        outcome = await exportLeadToIntegration(db, { tenantId, integration, lead: { ...currentLead, metadata: { ...metadataOf(currentLead), deliveredOrderNumber: target.order?.orderNumber ?? null, deliveredUnitPrice: stop.unitPrice } }, externalReference: `${target.order?.orderNumber ?? target.chain.name}/${lead.publicId}`, settings });
        handOverName = integration.name;
      }
      const exported = { integrationId: integration?.id ?? 0, integrationName: integration?.name ?? "API-Call", eventType: outcome.eventType, responseStatus: outcome.responseStatus };
      if (outcome.eventType === "geliefert") {
        await noteDelivered(); // v426: erst jetzt „Ausgeliefert“
        if (deliveryId) await db.update(leadDeliveries).set({ result: "angenommen" }).where(eq(leadDeliveries.id, deliveryId));
        await closeAutomaticRefusalClaims(db, { tenantId, leadId: lead.id, actorUserId: input.actorUserId, keepClaimId: claimId ?? null, buyerName: stop.buyerName }); // v414
        if (integration) { const partnerReference = extractPartnerReference(outcome.responseBody ?? ""); if (partnerReference) await db.update(leads).set({ metadata: { ...metadataOf(currentLead), partnerReference, partnerReferenceAt: now.toISOString() } }).where(eq(leads.id, lead.id)); }
        await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: "zugewiesen", nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `API-Übergabe an ${handOverName}: geliefert (HTTP ${outcome.responseStatus ?? "–"})${stop.reclamationWindowHours ? ` · reklamierbar bis ${windowEndsAt.toLocaleString("de-DE")}` : " · sofort angenommen"}` });
        attempts.push({ chainId: target.chain.id, chainName: target.chain.name, stopId: stop.id, buyerName: stop.buyerName, orderId: rowOrderId, outcome: "angenommen", responseStatus: outcome.responseStatus });
        duplicates.buyerNames.add(stop.buyerName.toLowerCase()); if (buyerUserId) conflictBuyerIds.add(buyerUserId);
        sold += 1; lastResult = { chainId: target.chain.id, stopId: stop.id, buyerName: stop.buyerName, unitPrice: stop.unitPrice, orderId: rowOrderId, result: "angenommen", export: exported, attempts, claimId };
        if (sold >= Math.max(1, target.chain.sellTarget)) return lastResult;
        continue; // Verkaufsziel > 1: weitere Käufer in der Kette
      }
      // Ablehnung: Lieferung als abgelehnt markieren, Bestellzähler zurücknehmen, nächster Stop
      const reason = `${handOverName} hat abgelehnt (HTTP ${outcome.responseStatus ?? "–"}${outcome.responseBody ? `: ${outcome.responseBody.slice(0, 160)}` : ""})`;
      if (deliveryId) await db.update(leadDeliveries).set({ result: "abgelehnt" }).where(eq(leadDeliveries.id, deliveryId));
      if (ownOrder) await db.update(orders).set({ deliveredCount: ownOrder.deliveredCount, status: ownOrder.status }).where(eq(orders.id, ownOrder.id));
      await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: "zugewiesen", nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `API-Übergabe an ${handOverName}: abgelehnt (HTTP ${outcome.responseStatus ?? "–"})` });
      // v515: An einer Schnittstelle mit „3 Versuche im Abstand von 5 Minuten“ ist jede Fehlerantwort eine Störung, kein Nein des Käufers (ergoflix prüft den Inhalt erst später)
      // v516: Sagt der Käufer ausdrücklich „Dublette“ (409 oder „duplicate“ in der Antwort), ist das auch bei „3 Versuche“ eine Dublette – kein neuer Versuch
      const duplicateAnswer = isPartnerDuplicate(outcome.responseStatus ?? null, outcome.responseBody ?? "");
      const refusedAs = quickHere && !duplicateAnswer ? null : duplicateAnswer ? "dublette" : refusalStatus(outcome.responseStatus ?? null, outcome.responseBody ?? ""); refusal = combineRefusals(refusal, refusedAs);
      if (quickHere && !duplicateAnswer) quickFailure = { orderId: rowOrderId, buyerName: stop.buyerName };
      if (refusedAs === "dublette") { const { markPartnerDuplicate } = await import("./direct-delivery"); await markPartnerDuplicate(db, { tenantId, lead, buyerName: stop.buyerName, status: outcome.responseStatus ?? null, message: (outcome.responseBody ?? "").slice(0, 300), actorUserId: input.actorUserId }).catch(() => undefined); }
      attempts.push({ chainId: target.chain.id, chainName: target.chain.name, stopId: stop.id, buyerName: stop.buyerName, orderId: rowOrderId, outcome: "abgelehnt", responseStatus: outcome.responseStatus, reason: matchedRule ? `${reason} → ${matchedRule.reasonName}` : reason });
      if (matchedRule) {
        // Partner-Response-Mapping: Treffer → Reklamation mit dem zugeordneten Grund (sofort genehmigt); weitergeben laut Stop-Regel, sonst laut Grund
        const insertedClaim = await db.insert(claims).values({ tenantId, leadId: lead.id, reason: matchedRule.reasonName, details: `Partner-Antwort: ${reason}`, status: "genehmigt", refundAmount: stop.unitPrice, dueAt: now, resolvedAt: now });
        claimId = Number(insertedClaim[0]?.insertId) || claimId; mappedClaim = true;
        if (claimId) { await db.insert(claimEvents).values([{ tenantId, claimId, eventType: "erstellt", nextStatus: "genehmigt", actorUserId: input.actorUserId, note: `Response-Mapping: ${matchedRule.label ?? matchedRule.value} → ${matchedRule.reasonName}` }, { tenantId, claimId, eventType: "entschieden", previousStatus: "offen", nextStatus: "genehmigt", actorUserId: input.actorUserId, note: "Automatisch genehmigt und erstattet (Partner-Response-Mapping)." }]); if (deliveryId) await db.update(leadDeliveries).set({ result: "reklamiert", claimId }).where(eq(leadDeliveries.id, deliveryId)); }
        const stopRule = (await db.select().from(deliveryStopReasons).where(and(eq(deliveryStopReasons.stopId, stop.id), eq(deliveryStopReasons.reasonId, matchedRule.reasonId))).limit(1))[0];
        const passOn = stopRule ? stopRule.passOn : matchedRule.forwardToNextStop;
        if (!passOn) { stopOnExhausted = true; break outer; }
        passedOn = true; continue;
      }
      // v414: Lehnt der Empfänger nur eine Angabe ab (falscher Wert, Pflichtangabe fehlt), ist das kein Urteil über den Lead – keine automatische Reklamation
      // v416: nur bei einer echten Absage (nicht, wenn die Adresse der Schnittstelle falsch ist – das ist kein Urteil über den Lead)
      if (settings.incomingPrePing && QUALIFIED_REJECTION(outcome.responseStatus) && refusedAs && !isDataRejection(outcome.responseStatus ?? null, outcome.responseBody ?? "") && !claimId) {
        const dueAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const insertedClaim = await db.insert(claims).values({ tenantId, leadId: lead.id, reason: "Partnerablehnung", details: reason, status: "offen", dueAt });
        claimId = Number(insertedClaim[0]?.insertId) || undefined;
        if (claimId) await db.insert(claimEvents).values([{ tenantId, claimId, eventType: "erstellt", nextStatus: "offen", actorUserId: input.actorUserId, note: AUTO_REFUSAL_CLAIM_NOTE }, { tenantId, claimId, eventType: "frist_gesetzt", note: `Prüfungsfrist: ${dueAt.toLocaleDateString("de-DE")}`, actorUserId: input.actorUserId }]);
      }
    }
    if (lastResult) return lastResult;
    // Kette erschöpft: Regel „Lead ohne Abnehmer“
    const action = exhaustedActionFor(target.chain, lead);
    await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: "zugewiesen", nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `Kette „${target.chain.name}“ erschöpft – ${action === "return" ? "zurück an die Quelle" : "freigegeben für weitere Ketten/Auslieferungen"}` });
    if (action === "return") { stopOnExhausted = true; break; }
    // freigegeben: alle passenden Ketten (nach Priorität), danach Bestellungen – bei fester Zuordnung nur nach einer Reklamation mit „weitergeben“
    if (!(preferChainId || preferOrderId) || passedOn) pool = candidates.filter((item) => item.eligibility.eligible);
  }

  // Kein Abnehmer: Lead wieder freigeben (bzw. an die Quelle zurück), Lieferant benachrichtigen
  const last = attempts[attempts.length - 1] ?? { chainId: 0, chainName: "", stopId: 0, buyerName: "", orderId: null, outcome: "abgelehnt" as const, responseStatus: undefined, reason: "Kein passender Stop" };
  if (lead.supplierId) {
    const supplier = (await db.select({ userId: suppliers.userId }).from(suppliers).where(eq(suppliers.id, lead.supplierId)).limit(1))[0];
    if (supplier?.userId) { const returned = await notifySupplierReturn(db, { tenantId, supplierUserId: supplier.userId, lead, reason: last.reason ?? "Zustellung fehlgeschlagen (API)" }); if (returned) await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: "zugewiesen", nextStatus: "zugewiesen", actorUserId: input.actorUserId, note: `Rückgabe-Webhook an Lieferant: ${returned.ok ? "gemeldet" : "fehlgeschlagen"} (HTTP ${returned.status || "–"})` }); }
  }
  const untouched = attempts.every((attempt) => attempt.outcome === "übersprungen");
  // v416: Hat ein Käufer abgesagt, zeigt der Status das – „Dublette“ (kannte den Kontakt schon) vor „PrePing abgelehnt“. Eine automatische
  // Reklamation (PrePing) macht den Lead nicht mehr „reklamiert“; ein Lead nach einer genehmigten Reklamation (weitergegeben) bleibt „reklamiert“.
  const fromRefusal = lead.status === "reklamiert" ? null : refusal === "dublette" ? "dublette" : mappedClaim ? null : refusal;
  const restoredStatus = untouched ? lead.status : fromRefusal ?? (claimId ? "reklamiert" : stopOnExhausted ? "hängend" : lead.status === "zugewiesen" ? "genehmigt" : lead.status);
  if (!untouched) await db.update(leads).set({ status: restoredStatus, assignedAt: null }).where(eq(leads.id, lead.id));
  await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: untouched ? lead.status : "zugewiesen", nextStatus: restoredStatus, actorUserId: input.actorUserId, note: `Auslieferung ohne Abnehmer: ${attempts.map((attempt) => `${attempt.buyerName}: ${attempt.reason ?? attempt.outcome}`).join("; ") || "kein passender Stop"}` });
  // v418: Hatte „Käufer zuordnen“ den Lead einem Käufer gegeben, ist die Zuordnung jetzt weg – er liegt bei keinem Käufer (wie beim direkten Senden seit v415)
  if (!untouched && restoredStatus !== "zugewiesen") { const released = await releaseBuyerAssignment(db, tenantId, lead.id); if (released) await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: restoredStatus, nextStatus: restoredStatus, actorUserId: input.actorUserId, note: `Zuordnung zu ${released} aufgehoben – der Lead liegt bei keinem Käufer.` }); }
  // v494: „gerade kein Platz“ außerhalb der Arbeitszeit des Kunden → einmal am nächsten Arbeitstag zu Beginn seiner Arbeitszeit noch einmal (für jeden Kunden)
  if (restoredStatus === "vorab_abgelehnt") await planCapacityRetry(db, tenantId, lead.id, attempts, now, input.actorUserId).catch((error) => console.error("[Auslieferung] Neuer Versuch nicht geplant:", error instanceof Error ? error.message : error));
  // v494: nicht angekommen ohne Nein (keine Verbindung, Störung …) → alle 2½ Stunden noch einmal, höchstens 2 Tage
  // v515: an einer Schnittstelle mit „3 Versuche im Abstand von 5 Minuten“ gescheitert → in 5 Minuten noch einmal (höchstens 3 Versuche), sonst die Regel für Störungen
  else if (!untouched && quickFailure && (restoredStatus === "genehmigt" || restoredStatus === "neu")) await noteQuickRetry(db, tenantId, lead.id, quickFailure, now, input.actorUserId != null).catch((error) => console.error("[Auslieferung] Kurzer neuer Versuch nicht vermerkt:", error instanceof Error ? error.message : error));
  else if (!untouched && (restoredStatus === "genehmigt" || restoredStatus === "neu")) await noteTechRetry(db, tenantId, lead.id, attempts, now, input.actorUserId != null).catch((error) => console.error("[Auslieferung] Neuer Versuch nicht vermerkt:", error instanceof Error ? error.message : error));
  const lastCandidate = pool.find((item) => item.chain.id === last.chainId);
  return { chainId: last.chainId, stopId: last.stopId, buyerName: last.buyerName, unitPrice: lastCandidate?.stops.find((stop) => stop.id === last.stopId)?.unitPrice ?? "0.00", orderId: last.orderId, result: "abgelehnt", export: null, attempts, claimId, quotaWait: quotaBlocked };
}

/* ------------------------------------------------------------------ Automatisierung */

export type AutomationRunResult = { duplicated: number; executed: number; delivered: number };

export async function runAutomationsForLead(db: Db, input: { tenantId: number; actorUserId: number | null; lead: LeadRow; triggerType: TriggerType; depth?: number; /** v414: nur diese Regel – „Automatisierung zuordnen“ (Auslöser egal, Kategorie muss passen) */ ruleId?: number }): Promise<AutomationRunResult> {
  const { tenantId, lead: source } = input; const depth = input.depth ?? 0;
  const rules = await db.select().from(automationRules).where(and(eq(automationRules.tenantId, tenantId), eq(automationRules.status, "aktiv"), input.ruleId ? eq(automationRules.id, input.ruleId) : eq(automationRules.triggerType, input.triggerType), eq(automationRules.sourceCategoryId, source.categoryId)));
  let duplicated = 0; let executed = 0; let delivered = 0;
  const metadata = metadataOf(source);
  const sourceData = { ...metadata, firstName: source.firstName ?? "", lastName: source.lastName ?? "", email: source.email ?? "", phone: source.phone ?? "", postcode: source.postcode ?? "", city: source.city ?? "", status: source.status, supplierName: source.supplierName ?? "" };
  const log = (ruleId: number, result: "ausgeführt" | "übersprungen", summary: string, createdLeadId?: number) => db.insert(automationExecutionLogs).values({ tenantId, ruleId, sourceLeadId: source.id, createdLeadId, result, summary: summary.slice(0, 320) });
  const currentLead = async () => (await db.select().from(leads).where(eq(leads.id, source.id)).limit(1))[0] ?? source;
  /** v474: Sperrliste – auch eine Regel gibt einen gesperrten Kontakt nicht weiter (Schnittstelle oder Webhook). Die Meldung steht dann im Protokoll der Regel. */
  const blockedNow = async () => { const now = await currentLead(); const entry = await findLeadBlock(db, tenantId, now); if (!entry) return null; await catchBlockedLead(db, tenantId, now, entry, input.actorUserId); return blockRefusal(entry); };

  for (const rule of rules) {
    try {
      if (rule.supplierId && rule.supplierId !== source.supplierId) { await log(rule.id, "übersprungen", "Lieferantenfilter nicht erfüllt"); continue; }
      const conditionsFulfilled = conditionsMatch(sourceData, (rule.conditions ?? []) as FieldCondition[], rule.conditionMode); const useNegativeBranch = !conditionsFulfilled;
      if (useNegativeBranch && !rule.falseActionType) { await log(rule.id, "übersprungen", "Bedingungen nicht erfüllt; kein Negativzweig konfiguriert."); continue; }
      const configSource = useNegativeBranch ? rule.falseActionConfig : rule.actionConfig; const config = configSource && typeof configSource === "object" && !Array.isArray(configSource) ? (configSource as Record<string, unknown>) : {};
      const actionType = useNegativeBranch ? rule.falseActionType! : rule.actionType ?? "lead_typ_duplizieren";
      const textConfig = (key: string) => (typeof config[key] === "string" ? (config[key] as string) : ""); const numericConfig = (key: string) => Number(config[key]) || 0;
      let summary = "Automatisierung ausgeführt."; let createdLeadId: number | undefined;

      if (actionType === "lead_typ_duplizieren") {
        const categoryId = numericConfig("categoryId") || rule.targetCategoryId; const publicId = nanoid(8).toUpperCase();
        const values = { tenantId, publicId, categoryId, firstName: source.firstName, lastName: source.lastName, email: source.email, phone: source.phone, postcode: normalizePostcode(source.postcode, source.country), city: source.city, country: source.country, supplierId: source.supplierId, supplierName: source.supplierName, assignedUserId: source.assignedUserId, cost: source.cost, metadata: source.metadata, status: "genehmigt" as const };
        const inserted = await db.insert(leads).values(values);
        createdLeadId = Number(inserted[0]?.insertId) || undefined; duplicated += 1; summary = `Lead ${publicId} in Zielkategorie ${categoryId} dupliziert`;
        const created: LeadRow | undefined = createdLeadId ? { ...source, ...values, id: createdLeadId, assignedAt: null, createdAt: new Date(), updatedAt: new Date() } : undefined;
        if (created && depth < 2) { const nested = await runAutomationsForLead(db, { tenantId, actorUserId: input.actorUserId, lead: created, triggerType: "lead_erstellt", depth: depth + 1 }); executed += nested.executed; duplicated += nested.duplicated; delivered += nested.delivered; }
      } else if (actionType === "lead_freigeben" || actionType === "lead_pruefen" || actionType === "lead_status_aendern") {
        const nextStatus = actionType === "lead_freigeben" ? "genehmigt" : actionType === "lead_pruefen" ? "hängend" : textConfig("status");
        if (!(LEAD_STATUSES as readonly string[]).includes(nextStatus)) { await log(rule.id, "übersprungen", "Ungültiger Zielstatus in der Aktionskonfiguration."); continue; }
        const before = await currentLead();
        await db.update(leads).set({ status: nextStatus as LeadRow["status"] }).where(eq(leads.id, source.id));
        if (before.status !== nextStatus) await db.insert(leadStatusEvents).values({ tenantId, leadId: source.id, previousStatus: before.status, nextStatus, actorUserId: input.actorUserId, note: `Automatisierung: ${rule.name}` });
        summary = `Leadstatus auf ${nextStatus} gesetzt`;
      } else if (actionType === "lead_sparte_aendern") {
        const categoryId = numericConfig("categoryId") || rule.targetCategoryId;
        const category = (await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), eq(leadCategories.id, categoryId))).limit(1))[0];
        if (!category) { await log(rule.id, "übersprungen", "Zielkategorie wurde nicht gefunden."); continue; }
        await db.update(leads).set({ categoryId }).where(eq(leads.id, source.id)); summary = `Lead-Kategorie zu ${category.name} geändert`;
      } else if (actionType === "lead_verantwortung_aendern") {
        const userId = numericConfig("userId");
        const member = userId ? (await db.select({ userId: memberships.userId, name: users.name }).from(memberships).leftJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId), eq(memberships.status, "aktiv"))).limit(1))[0] : undefined;
        if (!member) { await log(rule.id, "übersprungen", "Aktives verantwortliches Mitglied wurde nicht gefunden."); continue; }
        await db.update(leads).set({ assignedUserId: userId, assignedAt: new Date() }).where(eq(leads.id, source.id)); summary = `Verantwortung an ${member.name ?? `Mitglied #${userId}`} übertragen`;
      } else if (actionType === "lead_tags_setzen") {
        const tagId = numericConfig("tagId");
        const tag = tagId ? (await db.select({ id: tags.id, name: tags.name }).from(tags).where(and(eq(tags.tenantId, tenantId), eq(tags.id, tagId))).limit(1))[0] : undefined;
        if (!tag) { await log(rule.id, "übersprungen", "Lead-Tag wurde nicht gefunden."); continue; }
        await db.insert(leadTagAssignments).values({ leadId: source.id, tagId }).onDuplicateKeyUpdate({ set: { tagId } }); summary = `Lead-Tag ${tag.name} gesetzt`;
      } else if (actionType === "lead_ausliefern") {
        // Automatisch ausliefern: die passende Bestellung/Lieferkette nach Priorität und Verteilreihenfolge, ohne feste Zuordnung
        try {
          const delivery = await deliverLeadNow(db, { tenantId, actorUserId: input.actorUserId, lead: await currentLead() });
          summary = delivery.result === "abgelehnt" ? `Auslieferung abgelehnt: ${delivery.attempts.map((attempt) => attempt.reason ?? attempt.buyerName).join("; ")}` : `Automatisch ausgeliefert an ${delivery.buyerName} (${delivery.result})`;
          if (delivery.result !== "abgelehnt") delivered += 1;
        } catch (error) { await log(rule.id, "übersprungen", error instanceof Error ? error.message : "Auslieferung nicht möglich"); continue; }
      } else if (actionType === "lead_lieferkette_zuordnen" || actionType === "lead_bestellung_zuordnen") {
        let chainId: number | null = null; let orderId: number | null = null; let label = "";
        if (actionType === "lead_lieferkette_zuordnen") {
          chainId = numericConfig("chainId") || null;
          const chain = chainId ? (await db.select().from(deliveryChains).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.id, chainId))).limit(1))[0] : undefined;
          if (!chain) { await log(rule.id, "übersprungen", "Lieferkette wurde nicht gefunden."); continue; }
          orderId = chain.orderId ?? null; label = `Lieferkette ${chain.name}`;
          await db.update(leads).set({ metadata: { ...metadataOf(await currentLead()), assignedDeliveryChainId: chain.id, assignedDeliveryChainName: chain.name } }).where(eq(leads.id, source.id));
          await db.insert(leadStatusEvents).values({ tenantId, leadId: source.id, previousStatus: source.status, nextStatus: source.status, actorUserId: input.actorUserId, note: `Automatisierung: Lieferkette zugeordnet (${chain.name})` });
        } else {
          orderId = numericConfig("orderId") || null;
          const order = orderId ? (await db.select().from(orders).where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId), or(eq(orders.status, "offen"), eq(orders.status, "aktiv")))).limit(1))[0] : undefined;
          if (!order) { await log(rule.id, "übersprungen", "Offene Auslieferung wurde nicht gefunden."); continue; }
          label = `Auslieferung ${order.orderNumber}`;
          await db.update(leads).set({ metadata: { ...metadataOf(await currentLead()), assignedOrderId: order.id, assignedOrderNumber: order.orderNumber } }).where(eq(leads.id, source.id));
          await db.insert(leadStatusEvents).values({ tenantId, leadId: source.id, previousStatus: source.status, nextStatus: source.status, actorUserId: input.actorUserId, note: `Automatisierung: Auslieferung zugeordnet (${order.orderNumber})` });
        }
        summary = `${label} zugeordnet`;
        // Immer in Echtzeit (v391): Der Lead geht sofort raus. Kann die Bestellung ihn gerade nicht nehmen (kein Liefertag, noch nicht gestartet),
        // holt der Zeitplaner ihn nach. Bis v390 wartete er bei Bestellungen ohne Echtzeit auf das Tages-, Wochen- oder Monatsfenster.
        {
          try {
            const delivery = await deliverLeadNow(db, { tenantId, actorUserId: input.actorUserId, lead: await currentLead(), preferChainId: chainId, preferOrderId: orderId });
            if (delivery.result === "abgelehnt") summary += `; Auslieferung abgelehnt: ${delivery.attempts.map((attempt) => attempt.reason ?? attempt.buyerName).join("; ")}`;
            else { delivered += 1; summary += `; ausgeliefert an ${delivery.buyerName}${delivery.export ? ` (API ${delivery.export.integrationName}: HTTP ${delivery.export.responseStatus ?? "–"})` : ""}`; }
          } catch (error) { summary += `; Auslieferung offen: ${error instanceof Error ? error.message : "unbekannter Fehler"}`; }
        }
      } else if (actionType === "integration_ausfuehren") {
        const integrationId = numericConfig("integrationId");
        const integration = integrationId ? (await db.select().from(partnerIntegrations).where(and(eq(partnerIntegrations.tenantId, tenantId), eq(partnerIntegrations.id, integrationId), eq(partnerIntegrations.status, "aktiv"))).limit(1))[0] : undefined;
        if (!integration?.callbackUrl) { await log(rule.id, "übersprungen", "Aktive Partnerintegration mit HTTPS-Rückrufadresse fehlt."); continue; }
        { const blocked = await blockedNow(); if (blocked) { await log(rule.id, "übersprungen", blocked); continue; } } // v474: Sperrliste
        const exported = await exportLeadToIntegration(db, { tenantId, integration, lead: await currentLead(), externalReference: source.publicId });
        summary = `Integration ${integration.name}: ${exported.eventType} (HTTP ${exported.responseStatus ?? "–"})`;
      } else if (actionType === "webhook_ausloesen") {
        const url = textConfig("url"); if (!url) { await log(rule.id, "übersprungen", "Webhook-URL fehlt."); continue; }
        { const blocked = await blockedNow(); if (blocked) { await log(rule.id, "übersprungen", blocked); continue; } } // v474: Sperrliste
        const hookLead = await currentLead(); const exported = await dispatchLeadExport({ callbackUrl: url, lead: { ...hookLead, conversationKeys: await conversationKeysOf(db, hookLead.categoryId) }, externalReference: source.publicId, authMethod: (textConfig("authMethod") || "ohne") as "api_key" | "bearer" | "basic" | "ohne", credential: textConfig("credential") || undefined });
        summary = `Webhook ausgelöst: HTTP ${exported.responseStatus}`;
      } else if (actionType === "nachricht_senden") {
        if (!source.email) { await log(rule.id, "übersprungen", "Lead hat keine E-Mail-Adresse für die Nachricht."); continue; }
        await db.insert(emailEvents).values({ tenantId, recipientEmail: source.email, subject: textConfig("subject") || `Tanesco Lead ${source.publicId}`, deliveryStatus: "entwurf" }); summary = "Nachrichtenauftrag als Entwurf erstellt";
      } else {
        const actionKey = actionType === "kreditpruefung" ? "creditCheck" : "smartflow"; const actionValue = actionType === "kreditpruefung" ? "angefordert" : textConfig("flowName") || "ausgeführt";
        await db.update(leads).set({ metadata: { ...metadataOf(await currentLead()), [actionKey]: actionValue, lastAutomationRule: rule.name } }).where(eq(leads.id, source.id));
        summary = actionType === "kreditpruefung" ? "Kreditprüfung angefordert" : `Smartflow ${actionValue} ausgeführt`;
      }
      await log(rule.id, "ausgeführt", useNegativeBranch ? `Trifft nicht zu: ${summary}` : summary, createdLeadId); executed += 1;
    } catch (error) {
      await log(rule.id, "übersprungen", `Fehler: ${error instanceof Error ? error.message : "unbekannt"}`);
    }
  }
  return { duplicated, executed, delivered };
}

/** Bequemer Einstieg für Lead-Anlage/Statuswechsel: lädt den Lead frisch und lässt Fehler nie nach außen. */
export async function triggerLeadAutomations(db: Db, input: { tenantId: number; actorUserId: number | null; leadId: number; triggerType: TriggerType }): Promise<AutomationRunResult> {
  try {
    const lead = (await db.select().from(leads).where(and(eq(leads.tenantId, input.tenantId), eq(leads.kind, "verkauf"), eq(leads.id, input.leadId))).limit(1))[0];
    if (!lead) return { duplicated: 0, executed: 0, delivered: 0 };
    return await runAutomationsForLead(db, { tenantId: input.tenantId, actorUserId: input.actorUserId, lead, triggerType: input.triggerType });
  } catch (error) {
    console.error("[Automatisierung] Ausführung fehlgeschlagen:", error);
    return { duplicated: 0, executed: 0, delivered: 0 };
  }
}
