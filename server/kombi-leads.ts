/**
 * v538 – Kombi-Leads (PV + Wärmepumpe) am Server. Regeln und Texte: shared/kombi-leads.ts. Wunsch vom 22.12., 09:00 (siehe dort).
 *
 *  - setupKombi: legt die Kategorie „Kombi-Leads“ an (mit den Feldern von Photovoltaik und Wärmepumpe) und schaltet die Kombi-Leads ab jetzt ein.
 *  - runKombiLeads (Zeitplaner, alle 15 Minuten):
 *      1. Neue Kombi-Leads: freigegebene PV-Leads seit dem Einrichten (die letzten KOMBI_LOOK_DAYS Tage), deren Kunde auch eine Wärmepumpe will →
 *         eine Kopie in „Kombi-Leads“ (Status „Freigegeben“), mit Vermerk an beiden Leads und im Lead-Log. Jeder PV-Lead höchstens einmal.
 *      2. Fällige Kombi-Leads (PV-Lead + Wartezeit): gehen über die Auslieferung für Kombi-Leads raus – wie ein freigegebener Lead
 *         (deliverAfterApproval: Bestellung/Lieferkette der Kategorie, bei einer Störung neuer Versuch durch den Zeitplaner).
 *         Gibt es (noch) keine aktive Auslieferung für Kombi-Leads, warten sie – höchstens KOMBI_LATE_DAYS Tage, danach nur noch von Hand.
 *         Ist der PV-Lead inzwischen „Fehlerhaft“ oder „Deaktiviert“ (oder gelöscht), geht der Kombi-Lead nicht raus und wird „Deaktiviert“.
 *  - Der PV-Lead selbst bleibt, wie er ist. An der Bewertung der Gespräche, am Opt-in und an der Freigabe ändert sich nichts.
 *  - v552 – Verteilung nach Wochentagen (aus, bis man sie einschaltet): Die Kombi-Leads einer Woche gehen in der Woche darauf raus – an den Tagen
 *    der Verteilung, je ab 8 Uhr, der älteste zuerst, höchstens so viele am Tag wie eingestellt (releaseByPlan). Ist sie aus, läuft alles wie bisher.
 *  - v562 – „Kombi-Leads mitliefern“ (Haken im Kasten „Nachliefern“ einer Auslieferung): Dann gilt der Plan dieser Auslieferung (Tage und Mengen) für die
 *    Kombi-Leads – vor der Verteilung der Karte. Die Auslieferung nimmt die Kategorie „Kombi-Leads“ (beim Speichern dazu). Ohne Haken: wie bisher.
 */
import { and, asc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { callQaConfigs, callRecords, categoryFields, deliveryChains, deliveryStops, leadCategories, leadStatusEvents, leads, orderOperationalConfigs, orders, tenantSettings } from "../drizzle/schema";
import { categoryProducts, extractDialerContact } from "../shared/dialer-contact";
import { categoryTier } from "../shared/category-order";
import { LEAD_STATUS_LABEL, type LeadStatus } from "../shared/lead-status";
import {
  EMPTY_KOMBI, KOMBI_CATEGORY, KOMBI_LATE_DAYS, KOMBI_LOOK_DAYS, KOMBI_MAX_WAIT_DAYS, KOMBI_ORIGIN_GONE, KOMBI_SOURCE_STATUSES, KOMBI_STOP_STATUSES, isKombiCategory, isKombiCopy,
  kombiCopyMetadata, kombiCopyNote, kombiCounts, kombiCreatedNote, kombiLateReason, kombiLinkOf, kombiMarkOf, kombiOriginStopReason, kombiReason, kombiReleaseAt, kombiReleaseNote,
  kombiSourceCategories, kombiStopNote, kombiWaiting, readKombiSettings, type KombiMark, type KombiSettings,
  kombiDueAt, kombiFirstSlot, kombiNextSlot, kombiOfAt, kombiPlanCopyNote, kombiPlanCreatedNote, kombiPlanReleaseNote, kombiPlanToday, kombiSameDay, readKombiPlan, type KombiPlanDay,
} from "../shared/kombi-leads";
import type { Db } from "./lead-pipeline";
import { REFILL_KOMBI_NOT_READY, readRefill, refillKombi, refillKombiReleaseNote, type RefillPlan } from "../shared/refill"; // v562

const plain = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {});

export async function readTenantKombi(db: Db, tenantId: number): Promise<KombiSettings> {
  const row = (await db.select({ kombiLeads: tenantSettings.kombiLeads }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0];
  return readKombiSettings(row?.kombiLeads);
}
async function writeTenantKombi(db: Db, tenantId: number, settings: KombiSettings): Promise<void> {
  const existing = (await db.select({ id: tenantSettings.id }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0];
  if (existing) await db.update(tenantSettings).set({ kombiLeads: settings }).where(eq(tenantSettings.id, existing.id));
  else await db.insert(tenantSettings).values({ tenantId, kombiLeads: settings });
}

/** Wohin Kombi-Leads gehen können: aktive Auslieferungen (Bestellungen) und Lieferketten der Kategorie. */
export async function kombiOutlets(db: Db, tenantId: number, categoryId: number): Promise<{ orders: Array<{ orderNumber: string; buyerName: string }>; chains: number }> {
  const [orderRows, chainRows] = await Promise.all([
    db.select({ orderNumber: orders.orderNumber, buyerName: orders.buyerName, categoryId: orders.categoryId, categoryIds: orderOperationalConfigs.categoryIds, active: orderOperationalConfigs.active }).from(orders).leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ["offen", "aktiv"]))),
    db.selectDistinct({ id: deliveryChains.id }).from(deliveryChains).innerJoin(deliveryStops, eq(deliveryStops.chainId, deliveryChains.id)).where(and(eq(deliveryChains.tenantId, tenantId), eq(deliveryChains.categoryId, categoryId), eq(deliveryChains.status, "aktiv"), eq(deliveryStops.active, true))),
  ]);
  const fits = orderRows.filter((row) => row.active !== false && (row.categoryId === categoryId || (Array.isArray(row.categoryIds) ? (row.categoryIds as unknown[]).map(Number) : []).includes(categoryId)));
  return { orders: fits.map((row) => ({ orderNumber: row.orderNumber, buyerName: row.buyerName })), chains: chainRows.length };
}

/** v562: Auslieferungen, die Kombi-Leads mitliefern (Haken im Kasten „Nachliefern“) – laufend und eingeschaltet, die älteste zuerst */
export type KombiWithOrder = { orderId: number; orderNumber: string; name: string | null; buyerName: string; plan: RefillPlan };
export async function kombiWithOrders(db: Db, tenantId: number): Promise<KombiWithOrder[]> {
  const rows = await db.select({ id: orders.id, orderNumber: orders.orderNumber, name: orders.name, buyerName: orders.buyerName, active: orderOperationalConfigs.active, advancedFilters: orderOperationalConfigs.advancedFilters }).from(orders).innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id)).where(and(eq(orders.tenantId, tenantId), inArray(orders.status, ["offen", "aktiv"]))).orderBy(asc(orders.id));
  return rows.filter((row) => row.active !== false && refillKombi(readRefill(row.advancedFilters))).map((row) => ({ orderId: row.id, orderNumber: row.orderNumber, name: row.name, buyerName: row.buyerName, plan: readRefill(row.advancedFilters) }));
}
/** v562: Name einer Auslieferung für Texte */
export const kombiOrderLabel = (order: Pick<KombiWithOrder, "name" | "orderNumber">): string => order.name?.trim() || order.orderNumber;
/**
 * v562: Welche Verteilung gilt? Liefert eine Auslieferung Kombi-Leads mit, ihr Plan „Nachliefern“ (Tage und Mengen; ist er aus: die Wartezeit) – sonst die
 * Verteilung der Karte (v552) bzw. die Wartezeit. Mehrere solche Auslieferungen: die älteste bestimmt die Tage (ausgeliefert wird über alle wie sonst auch).
 */
export async function effectiveKombi(db: Db, tenantId: number, settings: KombiSettings): Promise<{ settings: KombiSettings; withOrder: KombiWithOrder | null }> {
  const withOrder = (await kombiWithOrders(db, tenantId))[0] ?? null; if (!withOrder) return { settings, withOrder: null };
  const plan = withOrder.plan.on ? { enabled: true, days: withOrder.plan.days.map((day) => ({ weekday: day.day, amount: day.amount })) } : { ...settings.plan, enabled: false };
  return { settings: { ...settings, plan }, withOrder };
}
/** v562: Nach dem Speichern einer Auslieferung mit (oder bis eben mit) „Kombi-Leads mitliefern“: die wartenden Kombi-Leads bekommen ihren Tag neu */
export async function replanKombiWaiting(db: Db, tenantId: number, now: Date = new Date()): Promise<void> {
  const settings = await readTenantKombi(db, tenantId); if (!settings.categoryId) return;
  const { settings: effective } = await effectiveKombi(db, tenantId, settings);
  await planWaiting(db, tenantId, effective, now, true);
}

/**
 * v562 – „Kombi-Leads mitliefern“ (Haken im Kasten „Nachliefern“, shared/refill.ts): Beim Speichern kommt die Kategorie „Kombi-Leads“ zur Auslieferung dazu;
 * wird der Haken entfernt, fällt sie wieder heraus (nur dann – eine Auslieferung, die schon vorher Kombi-Leads nahm, behält sie). `touched`: der Haken ist oder war gesetzt.
 */
export async function kombiCategoryChange(db: Db, tenantId: number, refill: { kombi?: boolean } | undefined, previous: unknown, categoryIds: number[], mainCategoryId: number): Promise<{ categoryIds: number[]; touched: boolean }> {
  const now = refill === undefined ? refillKombi(readRefill(previous)) : refill.kombi === true; const before = refillKombi(readRefill(previous));
  if (!now && !before) return { categoryIds, touched: false };
  const kombi = await readTenantKombi(db, tenantId);
  if (!kombi.categoryId) { if (now) throw new Error(REFILL_KOMBI_NOT_READY); return { categoryIds, touched: false }; }
  if (now) return { categoryIds: categoryIds.includes(kombi.categoryId) ? categoryIds : [...categoryIds, kombi.categoryId], touched: true };
  const without = categoryIds.filter((id) => id !== kombi.categoryId);
  return { categoryIds: without.length && mainCategoryId !== kombi.categoryId ? without : categoryIds, touched: true };
}

/** Einmal einrichten: Kategorie „Kombi-Leads“ (falls es sie noch nicht gibt) und ab jetzt einschalten. Schon eingeschaltet: nichts ändert sich. */
export async function setupKombi(db: Db, tenantId: number, now: Date = new Date()): Promise<{ categoryId: number; created: boolean; settings: KombiSettings }> {
  const current = await readTenantKombi(db, tenantId);
  const categories = await db.select().from(leadCategories).where(eq(leadCategories.tenantId, tenantId));
  let category = (current.categoryId ? categories.find((row) => row.id === current.categoryId) : undefined)
    ?? categories.find((row) => row.shortcode.toUpperCase() === KOMBI_CATEGORY.shortcode) ?? categories.find((row) => !row.isTemplate && isKombiCategory(row));
  let created = false;
  if (!category) {
    await db.insert(leadCategories).values({ tenantId, shortcode: KOMBI_CATEGORY.shortcode, name: KOMBI_CATEGORY.name, color: KOMBI_CATEGORY.color, emoji: KOMBI_CATEGORY.emoji, multisaleMax: 1, defaultLeadPrice: null, geocodingRequired: true, marketplaceEnabled: false, pipelineType: "Sales-Pipeline", offerDescription: KOMBI_CATEGORY.offerDescription, isTemplate: false, status: "aktiv" });
    category = (await db.select().from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), eq(leadCategories.shortcode, KOMBI_CATEGORY.shortcode))).limit(1))[0];
    if (!category) throw new Error("Die Kategorie „Kombi-Leads“ ließ sich nicht anlegen.");
    created = true;
    // Felder: erst die von Photovoltaik, dann die von Wärmepumpe (jedes Feld einmal) – so stehen alle Angaben des Kunden beim Kombi-Lead
    const usable = categories.filter((row) => !row.isTemplate && !isKombiCategory(row));
    const sources = [usable.find((row) => categoryTier(row) === 0), usable.find((row) => categoryTier(row) === 1)].filter((row): row is NonNullable<typeof row> => Boolean(row));
    if (sources.length) {
      const rows = await db.select().from(categoryFields).where(and(eq(categoryFields.tenantId, tenantId), inArray(categoryFields.categoryId, sources.map((row) => row.id)))).orderBy(asc(categoryFields.sortOrder));
      const seen = new Set<string>(); const values: Array<typeof categoryFields.$inferInsert> = [];
      for (const source of sources) for (const field of rows.filter((row) => row.categoryId === source.id)) {
        if (seen.has(field.fieldKey)) continue; seen.add(field.fieldKey);
        values.push({ tenantId, categoryId: category.id, label: field.label, fieldKey: field.fieldKey, fieldType: field.fieldType, options: field.options, required: false, visible: field.visible, sortOrder: values.length });
      }
      for (let index = 0; index < values.length; index += 100) await db.insert(categoryFields).values(values.slice(index, index + 100));
    }
    try { const { forgetRemovedCategory } = await import("./vertrieb-category"); await forgetRemovedCategory(db, tenantId, KOMBI_CATEGORY.name); } catch { /* nur ein Merker */ }
  }
  const settings: KombiSettings = { enabled: true, categoryId: category.id, waitDays: current.waitDays, since: current.enabled && current.since && current.categoryId === category.id ? current.since : now.toISOString(), plan: current.plan };
  await writeTenantKombi(db, tenantId, settings);
  return { categoryId: category.id, created, settings };
}

/** Ein- oder ausschalten (eingeschaltet: ab jetzt – nichts rückwirkend) und Wartezeit ändern (gilt für neue Kombi-Leads). v552: auch die Verteilung nach Wochentagen. */
export async function saveKombi(db: Db, tenantId: number, input: { enabled?: boolean; waitDays?: number; plan?: { enabled?: boolean; days?: KombiPlanDay[] } }, now: Date = new Date()): Promise<KombiSettings> {
  const current = await readTenantKombi(db, tenantId);
  if (!current.categoryId) throw new Error("Kombi-Leads sind noch nicht eingerichtet.");
  const enabled = input.enabled ?? current.enabled;
  const waitDays = input.waitDays === undefined ? current.waitDays : Math.max(1, Math.min(KOMBI_MAX_WAIT_DAYS, Math.round(input.waitDays)));
  const plan = input.plan ? readKombiPlan({ enabled: input.plan.enabled ?? current.plan.enabled, days: input.plan.days ?? current.plan.days }) : current.plan;
  if (input.plan?.days && !plan.days.length) throw new Error("Die Verteilung braucht mindestens einen Tag.");
  const next: KombiSettings = { ...current, enabled, waitDays, since: enabled && !current.enabled ? now.toISOString() : current.since, plan };
  await writeTenantKombi(db, tenantId, next);
  // v552: Verteilung an/aus oder andere Tage – die wartenden Kombi-Leads bekommen gleich ihren Tag (oder wieder ihre Wartezeit)
  if (input.plan && JSON.stringify(plan) !== JSON.stringify(current.plan)) await planWaiting(db, tenantId, (await effectiveKombi(db, tenantId, next)).settings /* v562: liefert eine Auslieferung mit, gilt ihr Plan */, now, true);
  return next;
}

/**
 * v552: Die wartenden Kombi-Leads bekommen ihren Tag der Verteilung (metadata.kombi.plannedAt) – oder, ist die Verteilung aus, wieder ihre Wartezeit (plannedAt leer).
 * `reset`: nach dem Ändern des Plans alle neu (sonst nur die ohne Tag).
 */
async function planWaiting(db: Db, tenantId: number, settings: KombiSettings, now: Date, reset: boolean): Promise<void> {
  const rows = await db.select({ id: leads.id, status: leads.status, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.status, "genehmigt"), sql`JSON_EXTRACT(${leads.metadata}, '$.kombi') IS NOT NULL`));
  for (const row of rows) {
    const mark = kombiWaiting(row.metadata, row.status); if (!mark) continue;
    const plannedAt = settings.plan.enabled ? (!reset && mark.plannedAt ? mark.plannedAt : kombiFirstSlot(settings.plan, kombiOfAt(mark)).toISOString()) : null;
    if (plannedAt === mark.plannedAt) continue;
    await db.update(leads).set({ metadata: { ...plain(row.metadata), kombi: { ...mark, plannedAt } } }).where(eq(leads.id, row.id));
  }
  void now;
}

/** Für die Karte unter Lead-Kategorien. */
export async function kombiOverview(db: Db, tenantId: number, now: Date = new Date()) {
  const settings = await readTenantKombi(db, tenantId);
  const categories = await db.select({ id: leadCategories.id, name: leadCategories.name, shortcode: leadCategories.shortcode, emoji: leadCategories.emoji, color: leadCategories.color, isTemplate: leadCategories.isTemplate }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId));
  const category = settings.categoryId ? categories.find((row) => row.id === settings.categoryId) ?? null : null;
  const sources = kombiSourceCategories(categories, category?.id ?? null).map((row) => ({ id: row.id, name: row.name }));
  if (!category) return { settings: { ...settings, enabled: false }, category: null, sources, counts: kombiCounts([], now), outlets: { orders: [] as Array<{ orderNumber: string; buyerName: string }>, chains: 0 }, withOrders: [] as Array<{ orderId: number; orderNumber: string; name: string; buyerName: string; plan: RefillPlan }> };
  const [rows, outlets, withOrders] = await Promise.all([
    db.select({ status: leads.status, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.categoryId, category.id))),
    kombiOutlets(db, tenantId, category.id),
    kombiWithOrders(db, tenantId), // v562: Auslieferungen, die Kombi-Leads mitliefern – ihr Plan gilt
  ]);
  return { settings, category: { id: category.id, name: category.name, shortcode: category.shortcode, emoji: category.emoji, color: category.color }, sources, counts: kombiCounts(rows, now), outlets, withOrders: withOrders.map((order) => ({ orderId: order.orderId, orderNumber: order.orderNumber, name: kombiOrderLabel(order), buyerName: order.buyerName, plan: order.plan })) };
}

/** Kombi-Leads, die geplant warten (noch nicht fällig) – zählen nicht als „bereit zum Ausliefern“, sonst stünde dort ein Lead, der absichtlich wartet. */
export async function heldKombiLeads(db: Db, tenantId: number, now: Date = new Date()): Promise<Array<{ id: number; createdAt: Date }>> {
  const rows = await db.select({ id: leads.id, createdAt: leads.createdAt, status: leads.status, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.status, "genehmigt"), sql`JSON_EXTRACT(${leads.metadata}, '$.kombi') IS NOT NULL`));
  return rows.filter((row) => { const mark = kombiWaiting(row.metadata, row.status); return Boolean(mark && new Date(kombiDueAt(mark) /* v552: bei der Verteilung ihr Tag */).getTime() > now.getTime()); }).map((row) => ({ id: row.id, createdAt: row.createdAt }));
}

/**
 * v585 (Bild vom 31.12., 15:32: „… dass die Kombi-Leads eine extra Sparte bekommen, die später rausgehen … differenziert zwischen freigegeben und Kombi-Leads“):
 * die Kombi-Leads, die geplant warten (ihr Tag ist noch nicht da) – genau die, die auch nicht als „bereit zum Ausliefern“ zählen (heldKombiLeads). Ist ihr Tag da
 * und sie gehen trotzdem nicht raus (z. B. ohne aktive Auslieferung), stehen sie wieder unter „Freigegeben“ und in der Kachel „Nicht ausgeliefert“ – zum Prüfen.
 */
export async function waitingKombiLeadIds(db: Db, tenantId: number, now: Date = new Date()): Promise<Set<number>> {
  return new Set((await heldKombiLeads(db, tenantId, now)).map((row) => row.id));
}

export type KombiRun = { tenantId: number; created: number; released: number; stopped: number; waitingForOutlet: number; /** v552: auf den nächsten Tag der Verteilung gerückt */ moved?: number };

/** Leadsparte laut Dialer je Lead – nur „beides“ (PV+WP) zählt hier. */
async function dialerBoth(db: Db, tenantId: number, leadIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>(); if (!leadIds.length) return out;
  const { DEFAULT_MAPPING } = await import("./call-qa");
  const config = (await db.select({ fieldMapping: callQaConfigs.fieldMapping }).from(callQaConfigs).where(eq(callQaConfigs.tenantId, tenantId)).limit(1))[0];
  const mapping = { ...DEFAULT_MAPPING, ...((config?.fieldMapping ?? {}) as Record<string, string>) };
  for (let index = 0; index < leadIds.length; index += 300) {
    const calls = await db.select({ leadId: callRecords.leadId, payload: callRecords.payload }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), eq(callRecords.decision, "freigegeben"), inArray(callRecords.leadId, leadIds.slice(index, index + 300))));
    for (const call of calls) {
      if (!call.leadId || out.has(call.leadId)) continue;
      const category = extractDialerContact(call.payload, mapping).category; if (!category) continue;
      const both = categoryProducts(category); if (both.pv && both.wp) out.set(call.leadId, category);
    }
  }
  return out;
}

async function createKombiLeads(db: Db, tenantId: number, settings: KombiSettings, now: Date): Promise<number> {
  if (!settings.enabled || !settings.categoryId || !settings.since) return 0;
  const categories = await db.select({ id: leadCategories.id, name: leadCategories.name, shortcode: leadCategories.shortcode, isTemplate: leadCategories.isTemplate }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId));
  const kombi = categories.find((row) => row.id === settings.categoryId); if (!kombi) return 0;
  const sources = kombiSourceCategories(categories, kombi.id); if (!sources.length) return 0;
  const look = new Date(now.getTime() - KOMBI_LOOK_DAYS * 86_400_000);
  const candidates = (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), inArray(leads.categoryId, sources.map((row) => row.id)), inArray(leads.status, [...KOMBI_SOURCE_STATUSES]), gte(leads.createdAt, new Date(Math.floor(new Date(settings.since).getTime() / 1000) * 1000) /* die Datenbank speichert volle Sekunden */), or(gte(leads.createdAt, look), gte(leads.updatedAt, look)))).orderBy(asc(leads.createdAt)).limit(1000))
    .filter((row) => !kombiLinkOf(row.metadata) && !isKombiCopy(row.metadata));
  if (!candidates.length) return 0;
  const fromDialer = await dialerBoth(db, tenantId, candidates.filter((row) => !kombiReason(row.metadata)).map((row) => row.id));
  let created = 0;
  for (const lead of candidates) {
    const why = kombiReason(lead.metadata, fromDialer.get(lead.id) ?? null); if (!why) continue;
    const fresh = (await db.select().from(leads).where(eq(leads.id, lead.id)).limit(1))[0];
    if (!fresh || kombiLinkOf(fresh.metadata) || isKombiCopy(fresh.metadata) || !(KOMBI_SOURCE_STATUSES as readonly string[]).includes(fresh.status)) continue;
    const releaseAt = kombiReleaseAt(fresh.createdAt, settings.waitDays).toISOString();
    const plannedAt = settings.plan.enabled ? kombiFirstSlot(settings.plan, fresh.createdAt).toISOString() : null; // v552: Tag der Verteilung
    const mark: KombiMark = { of: fresh.id, ofPublicId: fresh.publicId, ofCategory: sources.find((row) => row.id === fresh.categoryId)?.name ?? "", why, createdAt: now.toISOString(), releaseAt, waitDays: settings.waitDays, releasedAt: null, stoppedAt: null, stopReason: null, ofAt: new Date(fresh.createdAt).toISOString(), plannedAt };
    const publicId = nanoid(8).toUpperCase();
    await db.insert(leads).values({ tenantId, publicId, categoryId: kombi.id, firstName: fresh.firstName, lastName: fresh.lastName, email: fresh.email, phone: fresh.phone, postcode: fresh.postcode, city: fresh.city, country: fresh.country, supplierId: fresh.supplierId, supplierName: fresh.supplierName, assignedUserId: null, status: "genehmigt", kind: "verkauf", cost: "0.00", metadata: kombiCopyMetadata(fresh.metadata, mark), company: fresh.company, listName: fresh.listName, inPipeline: fresh.inPipeline, createdAt: now });
    const copy = (await db.select({ id: leads.id }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.publicId, publicId))).limit(1))[0]; if (!copy) continue;
    // Vermerk am PV-Lead – frisch gelesen, damit nichts verloren geht, was gerade jemand anderes eingetragen hat (z. B. Angaben aus dem Gespräch)
    const latest = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, fresh.id)).limit(1))[0];
    await db.update(leads).set({ metadata: { ...plain(latest?.metadata ?? fresh.metadata), kombiLead: { leadId: copy.id, publicId, at: now.toISOString(), releaseAt: kombiDueAt(mark) } } }).where(eq(leads.id, fresh.id));
    await db.insert(leadStatusEvents).values([
      { tenantId, leadId: fresh.id, previousStatus: fresh.status, nextStatus: fresh.status, actorUserId: null, note: (plannedAt ? kombiPlanCreatedNote(publicId, mark, settings.plan) : kombiCreatedNote(publicId, mark, settings.waitDays)).slice(0, 900), occurredAt: now },
      { tenantId, leadId: copy.id, previousStatus: null, nextStatus: "genehmigt", actorUserId: null, note: (plannedAt ? kombiPlanCopyNote(mark, settings.plan) : kombiCopyNote(mark)).slice(0, 900), occurredAt: now },
    ]);
    created += 1;
  }
  return created;
}

async function stopKombi(db: Db, tenantId: number, lead: { id: number; status: string; metadata: unknown }, mark: KombiMark, reason: string, deactivate: boolean, now: Date) {
  await db.update(leads).set({ metadata: { ...plain(lead.metadata), kombi: { ...mark, stoppedAt: now.toISOString(), stopReason: reason } }, ...(deactivate ? { status: "deaktiviert" as const } : {}) }).where(eq(leads.id, lead.id));
  await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: deactivate ? "deaktiviert" : lead.status, actorUserId: null, note: kombiStopNote(reason).slice(0, 900), occurredAt: now });
}

async function releaseKombiLeads(db: Db, tenantId: number, now: Date, settings: KombiSettings = EMPTY_KOMBI, /** v562: Auslieferung, die mitliefert */ via: KombiWithOrder | null = null): Promise<{ released: number; stopped: number; waitingForOutlet: number; moved?: number }> {
  if (settings.plan.enabled) return releaseByPlan(db, tenantId, settings, now, via); // v552: Verteilung nach Wochentagen (v562: auch der Plan einer Auslieferung, die mitliefert)
  const out = { released: 0, stopped: 0, waitingForOutlet: 0 };
  await planWaiting(db, tenantId, settings, now, false).catch(() => undefined); // v552: Verteilung aus – kein Tag mehr an wartenden Kombi-Leads
  const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.status, "genehmigt"), sql`JSON_EXTRACT(${leads.metadata}, '$.kombi') IS NOT NULL`));
  const due = rows.map((row) => ({ row, mark: kombiWaiting(row.metadata, row.status) })).filter((item): item is { row: typeof rows[number]; mark: KombiMark } => Boolean(item.mark && new Date(item.mark.releaseAt).getTime() <= now.getTime()));
  if (!due.length) return out;
  const categoryIds = Array.from(new Set(due.map((item) => item.row.categoryId)));
  const outlets = new Map<number, boolean>();
  for (const categoryId of categoryIds) { const found = await kombiOutlets(db, tenantId, categoryId); outlets.set(categoryId, found.orders.length > 0 || found.chains > 0); }
  const origins = new Map((await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, due.map((item) => item.mark.of))))).map((row) => [row.id, row]));
  const { deliverAfterApproval } = await import("./call-qa");
  for (const { row, mark } of due) {
    const origin = origins.get(mark.of);
    if (!origin) { await stopKombi(db, tenantId, row, mark, KOMBI_ORIGIN_GONE, true, now); out.stopped += 1; continue; }
    if ((KOMBI_STOP_STATUSES as readonly string[]).includes(origin.status)) { await stopKombi(db, tenantId, row, mark, kombiOriginStopReason(origin.publicId, LEAD_STATUS_LABEL[origin.status as LeadStatus] ?? origin.status), true, now); out.stopped += 1; continue; }
    if (now.getTime() - new Date(mark.releaseAt).getTime() > KOMBI_LATE_DAYS * 86_400_000) { await stopKombi(db, tenantId, row, mark, kombiLateReason(KOMBI_LATE_DAYS), false, now); out.stopped += 1; continue; }
    if (!outlets.get(row.categoryId)) { out.waitingForOutlet += 1; continue; } // keine Auslieferung für Kombi-Leads – wartet, bis es eine gibt
    await db.update(leads).set({ metadata: { ...plain(row.metadata), kombi: { ...mark, releasedAt: now.toISOString() } } }).where(eq(leads.id, row.id));
    await db.insert(leadStatusEvents).values({ tenantId, leadId: row.id, previousStatus: row.status, nextStatus: row.status, actorUserId: null, note: kombiReleaseNote(mark), occurredAt: now });
    await deliverAfterApproval(db, tenantId, row.id, null, now).catch((error) => console.error("[Kombi-Leads] Auslieferung:", error instanceof Error ? error.message : error));
    out.released += 1;
  }
  return out;
}

/**
 * v552 – Verteilung nach Wochentagen: Die Kombi-Leads einer Woche gehen in der Woche darauf raus – an den Tagen der Verteilung, je ab 8 Uhr,
 * der älteste zuerst (Woche und Alter: der PV-Lead), höchstens so viele am Tag wie eingestellt („der Rest“: alle übrigen).
 *  - Jeder wartende Kombi-Lead hat seinen Tag (plannedAt). Ist ein Tag voll – oder kommt der Zeitplaner außerhalb eines Tages der Verteilung –,
 *    rückt er auf den nächsten Tag der Verteilung (8 Uhr). Gezählt werden die Freigaben des Tages (metadata.kombi.releasedAt).
 *  - Wie bisher: PV-Lead gelöscht, „Fehlerhaft“ oder „Deaktiviert“ → er geht nicht raus. Ohne Auslieferung für Kombi-Leads wartet er (rückt nicht),
 *    nach 14 Tagen nur noch von Hand.
 *  - Ausgeliefert wird wie bisher über deliverAfterApproval – also auch mit dem Kontingent im Dashboard (v550): ist es voll, wartet er dort.
 */
async function releaseByPlan(db: Db, tenantId: number, settings: KombiSettings, now: Date, via: KombiWithOrder | null = null): Promise<{ released: number; stopped: number; waitingForOutlet: number; moved: number }> {
  const out = { released: 0, stopped: 0, waitingForOutlet: 0, moved: 0 }; const plan = settings.plan;
  await planWaiting(db, tenantId, settings, now, false); // neue Kombi-Leads (und ältere ohne Tag) bekommen ihren Tag
  const rows = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.status, "genehmigt"), sql`JSON_EXTRACT(${leads.metadata}, '$.kombi') IS NOT NULL`));
  const due = rows.map((row) => ({ row, mark: kombiWaiting(row.metadata, row.status) })).filter((item): item is { row: typeof rows[number]; mark: KombiMark } => Boolean(item.mark && new Date(kombiDueAt(item.mark)).getTime() <= now.getTime()))
    .sort((a, b) => kombiOfAt(a.mark).localeCompare(kombiOfAt(b.mark)) || a.row.id - b.row.id);
  if (!due.length) return out;
  const today = kombiPlanToday(plan, now);
  // heute schon freigegeben (alle Kombi-Leads, auch schon ausgelieferte) – die Menge des Tages gilt für alle zusammen
  const recent = today.plan ? await db.select({ metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), gte(leads.createdAt, new Date(now.getTime() - 70 * 86_400_000)), sql`JSON_EXTRACT(${leads.metadata}, '$.kombi.releasedAt') IS NOT NULL`)) : [];
  const releasedToday = recent.filter((row) => kombiSameDay(kombiMarkOf(row.metadata)?.releasedAt, today.day)).length;
  let left = today.plan && today.open ? (today.plan.amount === null ? Number.POSITIVE_INFINITY : Math.max(0, today.plan.amount - releasedToday)) : 0;
  const nextSlot = kombiNextSlot(plan, now).toISOString();
  const categoryIds = Array.from(new Set(due.map((item) => item.row.categoryId)));
  const outlets = new Map<number, boolean>();
  for (const categoryId of categoryIds) { const found = await kombiOutlets(db, tenantId, categoryId); outlets.set(categoryId, found.orders.length > 0 || found.chains > 0); }
  const origins = new Map((await db.select({ id: leads.id, publicId: leads.publicId, status: leads.status }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, due.map((item) => item.mark.of))))).map((row) => [row.id, row]));
  const { deliverAfterApproval } = await import("./call-qa");
  for (const { row, mark } of due) {
    const origin = origins.get(mark.of);
    if (!origin) { await stopKombi(db, tenantId, row, mark, KOMBI_ORIGIN_GONE, true, now); out.stopped += 1; continue; }
    if ((KOMBI_STOP_STATUSES as readonly string[]).includes(origin.status)) { await stopKombi(db, tenantId, row, mark, kombiOriginStopReason(origin.publicId, LEAD_STATUS_LABEL[origin.status as LeadStatus] ?? origin.status), true, now); out.stopped += 1; continue; }
    if (!outlets.get(row.categoryId)) { // keine Auslieferung für Kombi-Leads – er wartet (rückt nicht), nach 14 Tagen nur noch von Hand
      if (now.getTime() - new Date(kombiDueAt(mark)).getTime() > KOMBI_LATE_DAYS * 86_400_000) { await stopKombi(db, tenantId, row, mark, kombiLateReason(KOMBI_LATE_DAYS), false, now); out.stopped += 1; }
      else out.waitingForOutlet += 1;
      continue;
    }
    if (left > 0 && today.plan) {
      left -= 1;
      await db.update(leads).set({ metadata: { ...plain(row.metadata), kombi: { ...mark, releasedAt: now.toISOString() } } }).where(eq(leads.id, row.id));
      await db.insert(leadStatusEvents).values({ tenantId, leadId: row.id, previousStatus: row.status, nextStatus: row.status, actorUserId: null, note: via ? refillKombiReleaseNote(mark.ofPublicId, today.plan, kombiOrderLabel(via)) : kombiPlanReleaseNote(mark, today.plan), occurredAt: now });
      await deliverAfterApproval(db, tenantId, row.id, null, now).catch((error) => console.error("[Kombi-Leads] Auslieferung:", error instanceof Error ? error.message : error));
      out.released += 1; continue;
    }
    // heute kein Tag der Verteilung, noch vor 8 Uhr oder der Tag ist voll: auf den nächsten Tag der Verteilung
    if (mark.plannedAt !== nextSlot) { await db.update(leads).set({ metadata: { ...plain(row.metadata), kombi: { ...mark, plannedAt: nextSlot } } }).where(eq(leads.id, row.id)); out.moved += 1; }
  }
  return out;
}

/** Zeitplaner: neue Kombi-Leads anlegen und fällige ausliefern – je Mandant mit eingerichteten Kombi-Leads. */
export async function runKombiLeads(db: Db, options: { tenantId?: number; now?: Date } = {}): Promise<KombiRun[]> {
  const now = options.now ?? new Date();
  const rows = await db.select({ tenantId: tenantSettings.tenantId, kombiLeads: tenantSettings.kombiLeads }).from(tenantSettings).where(options.tenantId ? eq(tenantSettings.tenantId, options.tenantId) : sql`${tenantSettings.kombiLeads} IS NOT NULL`);
  const out: KombiRun[] = [];
  for (const row of rows) {
    const own = readKombiSettings(row.kombiLeads); if (!own.categoryId) continue;
    // v562: Liefert eine Auslieferung Kombi-Leads mit, gilt ihr Plan „Nachliefern“
    const { settings, withOrder } = await effectiveKombi(db, row.tenantId, own).catch(() => ({ settings: own, withOrder: null }));
    const created = await createKombiLeads(db, row.tenantId, settings, now).catch((error) => { console.error("[Kombi-Leads] Anlegen:", error instanceof Error ? error.message : error); return 0; });
    const done = await releaseKombiLeads(db, row.tenantId, now, settings, withOrder).catch((error) => { console.error("[Kombi-Leads] Ausliefern:", error instanceof Error ? error.message : error); return { released: 0, stopped: 0, waitingForOutlet: 0 }; });
    out.push({ tenantId: row.tenantId, created, ...done });
  }
  return out;
}
export { EMPTY_KOMBI, kombiMarkOf };
