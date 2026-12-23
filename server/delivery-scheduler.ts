/**
 * Zeitplaner für Leads, die nicht sofort rausgehen konnten, und für Wiederholungen abgelehnter Übergaben.
 *
 *  - Kandidaten: Leads mit Bestellzuordnung (metadata.assignedOrderId), die noch nicht als „zugewiesen“ ausgeliefert sind.
 *  - Seit v391 liefert jede Bestellung in Echtzeit – es gibt kein Tages-, Wochen- oder Monatsfenster mehr. Die Zuordnung liefert den Lead
 *    selbst; was dabei nicht ging (kein Liefertag, Bestellung noch nicht gestartet, Fehler) oder aus der Zeit vor v391 auf ein Fenster
 *    wartet, holt dieser Lauf nach – sobald der Lead NACHHOLEN_NACH_MS lang unberührt ist (so kommt er der Sofort-Lieferung nie zuvor) und
 *    höchstens NACHHOLEN_TAGE alt (ältere bleiben, wie sie sind – kein Schwall alter Leads an einen Käufer).
 *  - Wiederholung, wenn die Übergabe selbst nicht geklappt hat (keine Antwort, Störung, Lead zurückgehalten): Abstand ≥ RETRY_MINUTES, höchstens
 *    MAX_ATTEMPTS Versuche, dann „hängend“. Eine „Dublette“ wird nicht wiederholt.
 *  - v473: Hat der Käufer geantwortet und abgelehnt, fragt der Zeitplaner nicht noch einmal (shared/api-errors.ts, isFinalRefusal) – bis v472 ging
 *    derselbe Lead bis zu dreimal an denselben Käufer und kam dreimal mit derselben Absage zurück. Der Lead bleibt „PrePing abgelehnt“.
 *    Solche Leads lädt der Lauf nur REFUSED_WATCH_DAYS Tage nach ihrer letzten Änderung – sonst würde die Liste mit jedem abgelehnten Lead länger.
 *  - Reihenfolge: FIFO/LIFO nach Mandanteneinstellung, Bestellmenge und Konfiguration werden von deliverLeadNow geprüft.
 *
 * Start im Server: startDeliveryScheduler() – Intervall über DELIVERY_SCHEDULER_INTERVAL_MINUTES (Standard 15, 0 = aus).
 * Manuell: tRPC leadops.runScheduledDeliveries (Administratoren) oder runScheduledDeliveries(db, { tenantId }).
 */
import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { integrationEvents, leadDeliveries, leadStatusEvents, leads, orderOperationalConfigs, orders, tenants } from "../drizzle/schema";
import { REFUSED_WATCH_DAYS, refusedForGood } from "../shared/api-errors";
import { insideWorkHours, readWorkHours } from "../shared/work-hours";
import { QUICK_RETRY_MINUTES, QUICK_RETRY_TRIES, TECH_RETRY_DAYS, TECH_RETRY_MINUTES, capacityRetryOf, quickRetryOf, techRetryOf } from "../shared/delivery-retry";
import { getDb } from "./db";
import { processDueEmails } from "./email-onboarding";
import { syncInsights } from "./meta-ads";
import { processEmailCampaigns, repairWaitingRecipients } from "./sales-outreach";
import { syncBrevoEvents } from "./mail-events";
import { processAutomations } from "./pipeline-extras";
import { syncInbox } from "./inbox";
import { tenantsWithImap } from "./mail-settings";
import { metaConnections } from "../drizzle/schema";
import { deliverLeadNow, loadDeliverySettings, metadataOf, type Db } from "./lead-pipeline";
import { releaseQuotaWaiting } from "./quota-gate"; // v550: Leads, die auf ein Kontingent im Dashboard warten
import { quotaWaitOf } from "../shared/quota-gate";
import { intervalWindowOpen } from "./order-eligibility";
import { prunePlaybackCache, purgeExpiredCalls } from "./call-qa";
import { predictiveTick, releaseWrapUps, reconcileSipgateRecordings, syncSipgateCalls } from "./dialer";

export { intervalWindowOpen };

export const MAX_ATTEMPTS = 3;
export const RETRY_MINUTES = 30;
/**
 * v494 (Wünsche vom 11.12.: „Wenn wir diese Fehlermeldung haben – keine Verbindung zum Empfänger –, will ich, dass das noch mal versucht wird zu senden.
 * So lange, bis es funktioniert. Natürlich mit einem gesunden Abstand … alle 2–3 Stunden.“ – „Bis zu 2 Tage“): Kommt ein Lead nicht an, ohne dass der Käufer
 * Nein gesagt hat (keine Verbindung, keine Antwort, Störung, zu viele Anfragen), versucht es der Zeitplaner alle 2½ Stunden – höchstens 2 Tage, dann „Hängend“.
 * Nichts rückwirkend: nur für Leads mit `metadata.techRetry` (erster Fehlschlag mit dieser Version, siehe shared/delivery-retry) – ältere laufen nach der
 * alten Regel zu Ende (3 Versuche, 30 Minuten Abstand).
 */
export { TECH_RETRY_DAYS, TECH_RETRY_MINUTES } from "../shared/delivery-retry";
/** Nachholen erst, wenn der Lead so lange unberührt ist – die Sofort-Lieferung nach der Zuordnung läuft dann längst (v391). */
export const NACHHOLEN_NACH_MS = 2 * 60_000;
/** Nachgeholt wird nur, was höchstens so alt ist (v391): Wochenende, Feiertage und ein Wochenfenster von vor v391 passen hinein. */
export const NACHHOLEN_TAGE = 14;
const dayStart = (value: Date) => { const copy = new Date(value); copy.setHours(0, 0, 0, 0); return copy; };

export type ScheduledRunSummary = { tenantId: number; checked: number; delivered: number; rejected: number; skipped: number; abandoned: number; /** v473: nach einem Nein des Käufers nicht noch einmal gesendet */ refused: number; details: string[] };

export async function runScheduledDeliveries(db: Db, options: { tenantId?: number; now?: Date } = {}): Promise<ScheduledRunSummary[]> {
  const now = options.now ?? new Date();
  const tenantIds = options.tenantId ? [options.tenantId] : (await db.select({ id: tenants.id }).from(tenants)).map((row) => row.id);
  const summaries: ScheduledRunSummary[] = [];
  for (const tenantId of tenantIds) {
    const summary: ScheduledRunSummary = { tenantId, checked: 0, delivered: 0, rejected: 0, skipped: 0, abandoned: 0, refused: 0, details: [] };
    const settings = await loadDeliverySettings(db, tenantId);
    // v550: zuerst die Leads, die auf ein Kontingent im Dashboard warten – sobald es Platz hat, ab 8 Uhr morgens, der älteste zuerst (server/quota-gate.ts)
    try {
      const quota = await releaseQuotaWaiting(db, tenantId, now, (lead) => deliverLeadNow(db, { tenantId, actorUserId: null, lead, now, settings, quotaRelease: true }));
      summary.delivered += quota.released; summary.abandoned += quota.expired; summary.details.push(...quota.details);
    } catch (error) { summary.details.push(`Kontingent: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); }
    // v416: Nach einer Absage steht der Lead auf „PrePing abgelehnt“; eine Dublette wird nicht wiederholt. v473: Wiederholt wird nur noch, was nichts über
    // den Lead sagt (Störung, keine Antwort, zurückgehalten) – nach einem Nein des Käufers nicht mehr (siehe refusedForGood)
    const refusedSince = new Date(now.getTime() - REFUSED_WATCH_DAYS * 86_400_000);
    const pending = await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), or(inArray(leads.status, ["neu", "genehmigt"]), and(eq(leads.status, "vorab_abgelehnt"), gte(leads.updatedAt, refusedSince))), sql`JSON_EXTRACT(${leads.metadata}, '$.assignedOrderId') IS NOT NULL`)).orderBy(settings.distributionOrder === "lifo" ? desc(leads.createdAt) : asc(leads.createdAt));
    summary.checked = pending.length;
    if (!pending.length) { summaries.push(summary); continue; }
    const orderIds = Array.from(new Set(pending.map((lead) => Number(metadataOf(lead).assignedOrderId)).filter((id) => Number.isInteger(id) && id > 0)));
    const configs = orderIds.length ? await db.select().from(orderOperationalConfigs).where(and(eq(orderOperationalConfigs.tenantId, tenantId), inArray(orderOperationalConfigs.orderId, orderIds))) : [];
    const orderRows = orderIds.length ? await db.select().from(orders).where(and(eq(orders.tenantId, tenantId), inArray(orders.id, orderIds))) : [];
    const deliveries = orderIds.length ? await db.select().from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.orderId, orderIds))) : [];
    // v473: Antworten der Käufer auf diese Leads – nach einem Nein wird nicht noch einmal gefragt (Rückgaben an den Lieferanten zählen nicht dazu)
    const refusedIds = pending.filter((lead) => lead.status === "vorab_abgelehnt").map((lead) => lead.id);
    const answers = refusedIds.length ? (await db.select({ leadId: integrationEvents.leadId, responseStatus: integrationEvents.responseStatus, responseBody: integrationEvents.responseBody, externalReference: integrationEvents.externalReference, occurredAt: integrationEvents.occurredAt }).from(integrationEvents).where(and(eq(integrationEvents.tenantId, tenantId), inArray(integrationEvents.leadId, refusedIds), eq(integrationEvents.eventType, "abgelehnt")))).filter((row) => !String(row.externalReference ?? "").startsWith("Rückgabe/")) : [];
    for (const lead of pending) {
      if (quotaWaitOf(lead.metadata)) { summary.skipped += 1; continue; } // v550: wartet auf ein Kontingent – oben nachgeschoben, nicht hier
      const orderId = Number(metadataOf(lead).assignedOrderId); const config = configs.find((row) => row.orderId === orderId); const order = orderRows.find((row) => row.id === orderId);
      if (!order || !config) { summary.skipped += 1; continue; }
      const attempts = deliveries.filter((row) => row.leadId === lead.id && row.orderId === orderId && row.result === "abgelehnt");
      // v473: Ein Käufer dieser Auslieferung hat geantwortet und abgelehnt – es bleibt dabei, bis ein Mensch etwas ändert (kein neuer Versuch, kein „aufgegeben“)
      // v494: Nach „gerade kein Platz“ außerhalb der Arbeitszeit des Kunden steht am Lead ein Plan – einmal am nächsten Arbeitstag zu Beginn der Arbeitszeit noch einmal
      const plan = capacityRetryOf(lead, orderId);
      if (plan && lead.status === "vorab_abgelehnt") {
        if (now.getTime() < new Date(plan.at).getTime() || !insideWorkHours(now, readWorkHours(config.advancedFilters))) { summary.skipped += 1; continue; }
        await db.update(leads).set({ metadata: { ...metadataOf(lead), deliveryRetry: { ...plan, done: now.toISOString() } } }).where(eq(leads.id, lead.id));
        await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId: null, note: `Neuer Versuch bei ${plan.buyerName || "dem Käufer"} in seiner Arbeitszeit (gestern bzw. zuletzt: gerade kein Platz) – einmal.` });
        try {
          const freshLead = (await db.select().from(leads).where(eq(leads.id, lead.id)).limit(1))[0] ?? lead;
          const result = await deliverLeadNow(db, { tenantId, actorUserId: null, lead: freshLead, preferOrderId: orderId, now, settings });
          if (result.result === "abgelehnt") { summary.rejected += 1; summary.details.push(`${lead.publicId}: neuer Versuch abgelehnt`); } else { summary.delivered += 1; summary.details.push(`${lead.publicId}: neuer Versuch ${result.result} → ${result.buyerName}`); }
        } catch (error) { summary.skipped += 1; summary.details.push(`${lead.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); }
        continue;
      }
      // v515: Läuft die Regel „3 Versuche im Abstand von 5 Minuten“ einer Schnittstelle, versucht es der Lauf jede Minute (runQuickRetries) – hier nicht
      if (lead.status !== "vorab_abgelehnt" && quickRetryOf(lead.metadata, orderId)?.next) { summary.skipped += 1; continue; }
      if (attempts.length && lead.status === "vorab_abgelehnt" && refusedForGood(attempts, answers.filter((row) => row.leadId === lead.id))) { summary.skipped += 1; summary.refused += 1; continue; }
      // v494: neue Regel für Fehlschläge ohne Nein des Käufers – alle 2½ Stunden, höchstens 2 Tage (siehe TECH_RETRY_*), nur mit Vermerk am Lead (nichts rückwirkend)
      const tech = techRetryOf(lead.metadata, orderId);
      if (attempts.length && tech && lead.status !== "vorab_abgelehnt") {
        const since = new Date(tech.since);
        const lastFailure = attempts.reduce<Date>((latest, row) => (row.occurredAt > latest ? row.occurredAt : latest), attempts[0].occurredAt);
        if (now.getTime() - since.getTime() >= TECH_RETRY_DAYS * 86_400_000) {
          await db.update(leads).set({ status: "hängend" }).where(eq(leads.id, lead.id));
          await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "hängend", actorUserId: null, note: `Auslieferung ${order.orderNumber}: seit ${TECH_RETRY_DAYS} Tagen nicht angekommen (${attempts.filter((row) => row.occurredAt >= since).length || attempts.length} Versuche) – bitte manuell prüfen.` });
          summary.abandoned += 1; summary.details.push(`${lead.publicId}: aufgegeben nach ${TECH_RETRY_DAYS} Tagen`); continue;
        }
        if (now.getTime() - lastFailure.getTime() < TECH_RETRY_MINUTES * 60_000) { summary.skipped += 1; continue; }
        try {
          const result = await deliverLeadNow(db, { tenantId, actorUserId: null, lead, preferOrderId: orderId, now, settings });
          if (result.result === "abgelehnt") { summary.rejected += 1; summary.details.push(`${lead.publicId}: abgelehnt (${result.attempts.map((attempt) => attempt.reason ?? attempt.buyerName).join("; ")})`); }
          else { summary.delivered += 1; summary.details.push(`${lead.publicId}: ${result.result} → ${result.buyerName}`); }
        } catch (error) { summary.skipped += 1; summary.details.push(`${lead.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`); }
        continue;
      }
      if (attempts.length >= MAX_ATTEMPTS) {
        await db.update(leads).set({ status: "hängend" }).where(eq(leads.id, lead.id));
        await db.insert(leadStatusEvents).values({ tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: "hängend", actorUserId: null, note: `Auslieferung ${order.orderNumber} nach ${attempts.length} Versuchen aufgegeben – bitte manuell prüfen.` });
        summary.abandoned += 1; summary.details.push(`${lead.publicId}: aufgegeben nach ${attempts.length} Versuchen`); continue;
      }
      const lastAttempt = attempts.reduce<Date | undefined>((latest, row) => !latest || latest < row.occurredAt ? row.occurredAt : latest, undefined);
      if (lastAttempt && now.getTime() - lastAttempt.getTime() < RETRY_MINUTES * 60_000) { summary.skipped += 1; continue; }
      if (!attempts.length) {
        // Nachholen (v391): nur, was noch nicht rausging und gerade niemand anfasst – nicht für beendete, ausgeschaltete oder noch nicht gestartete Bestellungen
        if (deliveries.some((row) => row.leadId === lead.id && row.orderId === orderId && (row.result === "angeboten" || row.result === "angenommen"))) { summary.skipped += 1; continue; }
        if (now.getTime() - new Date(lead.updatedAt ?? lead.createdAt).getTime() < NACHHOLEN_NACH_MS) { summary.skipped += 1; continue; }
        if (now.getTime() - new Date(lead.createdAt).getTime() > NACHHOLEN_TAGE * 86_400_000) { summary.skipped += 1; continue; }
        if (!["offen", "aktiv"].includes(String(order.status)) || config.active === false || (config.startsAt && now < dayStart(config.startsAt))) { summary.skipped += 1; continue; }
      }
      try {
        const result = await deliverLeadNow(db, { tenantId, actorUserId: null, lead, preferOrderId: orderId, now, settings });
        if (result.result === "abgelehnt") { summary.rejected += 1; summary.details.push(`${lead.publicId}: abgelehnt (${result.attempts.map((attempt) => attempt.reason ?? attempt.buyerName).join("; ")})`); }
        else { summary.delivered += 1; summary.details.push(`${lead.publicId}: ${result.result} → ${result.buyerName}`); }
      } catch (error) {
        summary.skipped += 1; summary.details.push(`${lead.publicId}: ${error instanceof Error ? error.message : "unbekannter Fehler"}`);
      }
    }
    summaries.push(summary);
  }
  return summaries;
}

/**
 * v515 (ergoflix: „höchstens 3 Versuche im Abstand von 5 Minuten“): Leads, die an einer Schnittstelle mit dieser Regel nicht ankamen und deren nächster
 * Versuch fällig ist, noch einmal zu derselben Auslieferung schicken. Läuft jede Minute (im Takt von startRecordingRetry). Nach dem 3. Fehlschlag steht der
 * Lead auf „Hängend“ (das macht die Auslieferung selbst, siehe lead-pipeline noteQuickRetry). Geht ein Versuch gar nicht (Auslieferung beendet,
 * ausgeschaltet …), hört die Regel für diesen Lead auf – mit einem Vermerk im Lead-Log.
 */
export async function runQuickRetries(db: Db, options: { tenantId?: number; now?: Date } = {}): Promise<{ retried: number; delivered: number; stopped: number }> {
  const now = options.now ?? new Date();
  const rows = await db.select().from(leads).where(and(...(options.tenantId ? [eq(leads.tenantId, options.tenantId)] : []), eq(leads.kind, "verkauf"), inArray(leads.status, ["neu", "genehmigt"]), sql`JSON_EXTRACT(${leads.metadata}, '$.quickRetry') IS NOT NULL`));
  const settingsOf = new Map<number, Awaited<ReturnType<typeof loadDeliverySettings>>>();
  const out = { retried: 0, delivered: 0, stopped: 0 };
  for (const lead of rows) {
    const stamp = quickRetryOf(lead.metadata); if (!stamp?.next || new Date(stamp.next).getTime() > now.getTime()) continue;
    const settings = settingsOf.get(lead.tenantId) ?? await loadDeliverySettings(db, lead.tenantId); settingsOf.set(lead.tenantId, settings);
    out.retried += 1;
    let problem: string | null = null;
    try { const result = await deliverLeadNow(db, { tenantId: lead.tenantId, actorUserId: null, lead, preferOrderId: stamp.orderId, now, settings }); if (result.result !== "abgelehnt") out.delivered += 1; }
    catch (error) { problem = error instanceof Error ? error.message : "unbekannter Fehler"; }
    // Hat der Versuch nichts am Plan geändert (nicht gesendet, Auslieferung nimmt den Lead gerade nicht), hört die Regel hier auf – sonst ginge es jede Minute weiter
    const after = (await db.select({ metadata: leads.metadata, status: leads.status }).from(leads).where(eq(leads.id, lead.id)).limit(1))[0];
    const again = after ? quickRetryOf(after.metadata) : null;
    if (after && again?.next && again.next === stamp.next && again.tries === stamp.tries) {
      await db.update(leads).set({ metadata: { ...metadataOf(after), quickRetry: { ...again, next: null } } }).where(eq(leads.id, lead.id));
      await db.insert(leadStatusEvents).values({ tenantId: lead.tenantId, leadId: lead.id, previousStatus: after.status, nextStatus: after.status, actorUserId: null, note: `Neuer Versuch bei ${stamp.buyerName || "dem Käufer"} nicht möglich${problem ? `: ${problem}` : " – der Lead ging bei dieser Auslieferung nicht raus"}. Die Regel „${QUICK_RETRY_TRIES} Versuche im Abstand von ${QUICK_RETRY_MINUTES} Minuten“ endet hier – bitte unter „API-Fehler“ prüfen.`.slice(0, 900) });
      out.stopped += 1;
    }
  }
  return out;
}

let timer: ReturnType<typeof setInterval> | undefined;
let lastInsightsSync = 0;
let lastInboxSync = 0;

/** Startet den periodischen Lauf im Serverprozess (idempotent). */
let dialerTimer: ReturnType<typeof setInterval> | undefined;

/** Predictive-Dialer und Nachbereitung im Sekundentakt (DIALER_TICK_SECONDS, Standard 5, 0 = aus). */
let recordingRetryTimer: ReturnType<typeof setInterval> | undefined;
/** Gespräche vom Dialer-Webhook, deren Aufnahme noch nicht abrufbar war, im Minutentakt noch einmal holen und bewerten (call-qa.retryWaitingRecordings). */
export function startRecordingRetry(intervalSeconds = Number(process.env.RECORDING_RETRY_TICK_SECONDS ?? 60)) {
  if (recordingRetryTimer || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return undefined;
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try { const db = await getDb(); if (!db) return; const { retryWaitingRecordings, resumeCappedCalls, cappedCallTenants } = await import("./call-qa"); const result = await retryWaitingRecordings(db); if (result.retried) console.log(`[Gespräche] Aufnahme nachgeholt: ${result.retried} Versuche, ${result.done} bewertet`);
      // Gespräche, die wegen der Tagesgrenze der KI gewartet haben: weiter, sobald wieder Budget frei ist
      const resumed = await resumeCappedCalls(db).catch(() => ({ resumed: 0, done: 0 })); if (resumed.resumed) console.log(`[Gespräche] Nach der Tagesgrenze nachgeholt: ${resumed.resumed}, ${resumed.done} bewertet`);
      // v507: Gespräche, die auf den KI-Dienst warten (Guthaben leer, Störung …): weiter, sobald er wieder antwortet – höchstens alle 10 Minuten eine Nachfrage
      const afterOutage = await import("./call-qa").then(({ resumeOutageCalls }) => resumeOutageCalls(db)).catch(() => ({ resumed: 0, done: 0, waiting: false })); if (afterOutage.resumed) console.log(`[Gespräche] Nach dem Ausfall des KI-Dienstes nachgeholt: ${afterOutage.resumed}, ${afterOutage.done} bewertet`);
      // v515: Schnittstellen mit „3 Versuche im Abstand von 5 Minuten“ (ergoflix) – fällige Versuche jede Minute
      const quick = await runQuickRetries(db).catch((error) => { console.error("[Auslieferung] Kurze neue Versuche:", error instanceof Error ? error.message : error); return { retried: 0, delivered: 0, stopped: 0 }; }); if (quick.retried) console.log(`[Auslieferung] Kurze neue Versuche: ${quick.retried}, angekommen ${quick.delivered}${quick.stopped ? `, beendet ${quick.stopped}` : ""}`);
      // v441: geplante Freigaben, deren Zeit gekommen ist (jede Minute)
      const planned = await import("./call-release-plan").then(({ runPlannedReleases }) => runPlannedReleases(db)).catch((error) => { console.error("[Gespräche] Geplante Freigaben:", error instanceof Error ? error.message : error); return { released: 0, failed: 0 }; }); if (planned.released || planned.failed) console.log(`[Gespräche] Geplante Freigaben: ${planned.released} freigegeben${planned.failed ? `, ${planned.failed} nicht möglich` : ""}`);
      // Neue Prüffragen bei älteren Gesprächen nachholen – ein paar je Minute (nicht abwarten: ein langsamer KI-Aufruf hält den Takt nicht auf)
      void import("./call-qa").then(({ recheckCallAnswers }) => recheckCallAnswers(db)).then((result) => { if (result.checked) console.log(`[Gespräche] Prüffragen nachgeholt: ${result.checked}, ${result.changed} Entscheidungen geändert`); }).catch((error) => console.error("[Gespräche] Prüffragen nachholen:", error instanceof Error ? error.message : error));
      const capped = await cappedCallTenants(db).catch(() => new Set<number>());
      // Nebenher (ohne den Takt aufzuhalten): Gespräche ohne Kriterien-Punkte nachbewerten und unsichere Agenten-Namen von der KI prüfen lassen
      const { rescoreUnscoredCalls, verifyAgentsWithAi } = await import("./call-qa");
      void rescoreUnscoredCalls(db).then((done) => { if (done.tried) console.log(`[Gespräche] Kriterien nachbewertet: ${done.rescored} von ${done.tried}`); }).catch((error) => console.error("[Gespräche] Kriterien nachbewerten:", error instanceof Error ? error.message : error));
      void import("./agent-alias").then(({ syncAgentAliases }) => syncAgentAliases(db)).then((done) => { if (done.renamed) console.log(`[Gespräche] Alias-Namen: ${done.renamed} Gespräche dem echten Namen zugeordnet.`); }).catch((error) => console.error("[Gespräche] Alias-Namen:", error instanceof Error ? error.message : error));
      void verifyAgentsWithAi(db).then((done) => { if (done.checked) console.log(`[Gespräche] Agenten per KI geprüft: ${done.checked}, geändert ${done.changed}`); }).catch((error) => console.error("[Gespräche] Agenten prüfen:", error instanceof Error ? error.message : error));
      // Leads aus freigegebenen Gesprächen: Felder der Kategorie und fehlende Kontaktangaben aus dem Gespräch nachtragen (ein paar je Takt)
      if (!capped.size) void import("./lead-from-call").then(({ fillLeadsFromCalls }) => fillLeadsFromCalls(db, { max: 12 })).then((done) => { if (done.filled) console.log(`[Leads] Aus Gesprächen ergänzt: ${done.filled} Leads, ${done.fields} Felder.`); }).catch((error) => console.error("[Leads] Felder aus Gesprächen:", error instanceof Error ? error.message : error)); }
    catch (error) { console.error("[Gespräche] Aufnahme nachholen:", error instanceof Error ? error.message : error); } finally { running = false; }
  };
  recordingRetryTimer = setInterval(tick, intervalSeconds * 1000); recordingRetryTimer.unref?.();
  return recordingRetryTimer;
}
export function startDialerScheduler(intervalSeconds = Number(process.env.DIALER_TICK_SECONDS ?? 5)) {
  if (dialerTimer || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return undefined;
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try { const db = await getDb(); if (!db) return; const appUrl = process.env.APP_URL ?? ""; const tenantIds = (await db.select({ id: tenants.id }).from(tenants)).map((row) => row.id); for (const tenantId of tenantIds) { await releaseWrapUps(db, tenantId); await predictiveTick(db, tenantId, appUrl); await syncSipgateCalls(db, tenantId).catch((error) => console.error("[sipgate] Abgleich:", error instanceof Error ? error.message : error)); await reconcileSipgateRecordings(db, tenantId, appUrl).catch((error) => console.error("[sipgate] Aufzeichnungen:", error instanceof Error ? error.message : error)); } }
    catch (error) { console.error("[Dialer] Takt fehlgeschlagen:", error); } finally { running = false; }
  };
  dialerTimer = setInterval(tick, intervalSeconds * 1000); dialerTimer.unref?.();
  return dialerTimer;
}

export function startDeliveryScheduler(intervalMinutes = Number(process.env.DELIVERY_SCHEDULER_INTERVAL_MINUTES ?? 15)) {
  if (timer || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return undefined;
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try {
      const db = await getDb(); if (!db) return;
      const summaries = await runScheduledDeliveries(db);
      // v538: Kombi-Leads (PV + Wärmepumpe) – neue anlegen, fällige (eine Woche nach dem PV-Lead) über die Auslieferung für Kombi-Leads ausliefern
      await import("./kombi-leads").then((mod) => mod.runKombiLeads(db)).then((runs) => { for (const run of runs) if (run.created || run.released || run.stopped) console.log(`[Kombi-Leads] Mandant ${run.tenantId}: ${run.created} angelegt, ${run.released} fällig und ausgeliefert, ${run.stopped} gehen nicht raus`); }).catch((error) => console.error("[Kombi-Leads] Lauf:", error instanceof Error ? error.message : error));
      const purged = await purgeExpiredCalls(db).catch(() => ({ purged: 0 })); if (purged.purged) console.log(`[Aufbewahrung] ${purged.purged} Gesprächsaufzeichnungen/-transkripte entfernt`);
      await prunePlaybackCache().catch(() => 0); // Kopien von Aufnahmen zum Anhören: nach einem Tag wieder weg (prüft höchstens einmal je Stunde)
      // Statistik „Integrationen“: Transaktionen der Partner im Takt abgleichen (Aroundhome wird abgerufen; WattFox meldet selbst)
      await import("./partner-accounts").then((mod) => mod.syncAllAroundhomeAccounts(db)).then((done) => { if (done.accounts) console.log(`[Partner] ${done.accounts} Aroundhome-Konten abgeglichen${done.failed ? `, ${done.failed} fehlgeschlagen` : ""}`); }).catch((error) => console.error("[Partner] Abgleich:", error instanceof Error ? error.message : error));
      // v386: offene Leads ohne Anrede (Wattfox braucht sie bei Photovoltaik) – Gespräch, Kurzfassung, Vorname; höchstens 300 je Lauf
      await import("./lead-from-call").then((mod) => mod.salutationsFromFirstNames(db, { max: 300 })).then((done) => { if (done.filled) console.log(`[Leads] Anrede bei ${done.filled} von ${done.checked} Leads ergänzt`); }).catch((error) => console.error("[Leads] Anrede ergänzen:", error instanceof Error ? error.message : error));
      const mails = await processDueEmails(db).catch((error) => { console.error("[E-Mail] Versand fehlgeschlagen:", error); return null; });
      const weekly = await import("./mail-health").then((mod) => mod.runWeeklyReports(db)).catch(() => 0); if (weekly) console.log(`[Wochenbericht] ${weekly} Bericht${weekly === 1 ? "" : "e"} verschickt`); // montags ab 8 Uhr, einmal je Woche
      for (const tenantId of (await db.select({ id: tenants.id }).from(tenants).catch(() => [] as Array<{ id: number }>)).map((row) => row.id)) await processAutomations(db, tenantId, { appUrl: process.env.APP_URL ?? "" }).catch((error) => console.error(`[Pipeline] Automatik Mandant ${tenantId}:`, error instanceof Error ? error.message : error));
      if (Date.now() - lastInboxSync > 5 * 60_000) { lastInboxSync = Date.now(); for (const tenantId of await tenantsWithImap(db).catch(() => [] as number[])) await syncInbox(db, tenantId).catch((error) => console.error(`[Posteingang] Mandant ${tenantId}:`, error instanceof Error ? error.message : error)); }
      if (Date.now() - lastInsightsSync > 60 * 60_000) { lastInsightsSync = Date.now(); const connected = await db.select({ tenantId: metaConnections.tenantId }).from(metaConnections).where(eq(metaConnections.status, "verbunden")).catch(() => []); for (const row of connected) await syncInsights(db, row.tenantId, { days: 7 }).catch((error) => console.error(`[Meta] Kennzahlen Mandant ${row.tenantId}:`, error instanceof Error ? error.message : error)); } if (mails && (mails.sent || mails.skipped || mails.failed)) console.log(`[E-Mail] ${mails.sent} gesendet, ${mails.skipped} übersprungen (angemeldet), ${mails.failed} fehlgeschlagen`);
      for (const summary of summaries) if (summary.delivered || summary.rejected || summary.abandoned) console.log(`[Zeitplaner] Mandant ${summary.tenantId}: ${summary.delivered} geliefert, ${summary.rejected} abgelehnt, ${summary.abandoned} aufgegeben, ${summary.skipped} übersprungen`);
    } catch (error) { console.error("[Zeitplaner] Lauf fehlgeschlagen:", error); } finally { running = false; }
  };
  timer = setInterval(tick, intervalMinutes * 60_000); timer.unref?.();
  return timer;
}

let campaignTimer: ReturnType<typeof setInterval> | undefined;
/** E-Mail-Kampagnen im Minutentakt (EMAIL_CAMPAIGN_TICK_SECONDS, Standard 60, 0 = aus) – fällige Mails gehen spätestens nach einer Minute raus, nicht erst nach 15. */
export function startEmailCampaignScheduler(intervalSeconds = Number(process.env.EMAIL_CAMPAIGN_TICK_SECONDS ?? 60)) {
  if (campaignTimer || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return undefined;
  let running = false; let repaired = false;
  const tick = async () => {
    if (running) return; running = true; // läuft ein Durchgang noch (viele Mails), startet kein zweiter parallel – keine Doppelversände
    try { const db = await getDb(); if (!db) return;
      if (!repaired) { repaired = true;
        // Versand-Protokoll vervollständigen (auch aus dem Papierkorb) und Doppelt-Schutz für alle Kampagnen – VOR dem ersten Versand nach dem Start
        { // Versandzeiten (8–12 / 13–16:30): Wartende einmal nach den aktuellen Zeiten neu einplanen – nichts hängt mehr an alten Fenster-Zeiten
          const { releaseWindowWaits } = await import("./sales-outreach"); const { emailCampaigns: campaignsTable } = await import("../drizzle/schema"); const { inArray: inAny } = await import("drizzle-orm");
          let released = 0; for (const row of await db.select({ id: campaignsTable.id, tenantId: campaignsTable.tenantId }).from(campaignsTable).where(inAny(campaignsTable.status, ["aktiv", "pausiert"]))) released += await releaseWindowWaits(db, row.tenantId, row.id).catch(() => 0);
          if (released) console.log(`[E-Mail-Kampagnen] ${released} Wartende nach den aktuellen Versandzeiten neu eingeplant`); }
        { const { backfillSentApproach } = await import("./send-log"); const filled = await backfillSentApproach(db).catch((error) => { console.error("[Versand-Ansatz] Nachtragen:", error instanceof Error ? error.message : error); return 0; }); if (filled) console.log(`[Versand-Ansatz] Ansatz bei ${filled} schon gesendeten E-Mails nachgetragen`); }
        { const { backfillSendLog, reconcileAllCampaigns } = await import("./send-log"); const logged = await backfillSendLog(db).catch((error) => { console.error("[Versand-Protokoll] Nachtragen:", error instanceof Error ? error.message : error); return { events: 0, trash: 0 }; }); if (logged.events || logged.trash) console.log(`[Versand-Protokoll] ${logged.events} gesendete E-Mails aus dem Verlauf und ${logged.trash} aus dem Papierkorb nachgetragen`);
          const guarded = await reconcileAllCampaigns(db).catch((error) => { console.error("[Doppelt-Schutz]", error instanceof Error ? error.message : error); return { duplicates: 0, restored: 0 }; }); if (guarded.duplicates || guarded.restored) console.log(`[Doppelt-Schutz] ${guarded.restored} Kontakte hatten ihre Kampagne schon bekommen – Verlauf wiederhergestellt; ${guarded.duplicates} doppelte Einträge beendet`); }
        const count = await repairWaitingRecipients(db).catch((error) => { console.error("[E-Mail-Kampagnen] Wartende nachziehen:", error instanceof Error ? error.message : error); return 0; }); if (count) console.log(`[E-Mail-Kampagnen] ${count} wartende Kontakte stehen jetzt am Warten-Schritt`);
        const { alignStoredDrafts } = await import("./campaign-review"); const aligned = await alignStoredDrafts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Entwürfe ausrichten:", error instanceof Error ? error.message : error); return 0; }); if (aligned) console.log(`[E-Mail-Kampagnen] ${aligned} KI-Entwürfe auf den Ansatz ihrer Kampagne umgestellt`);
        const { retireIndividualApproach } = await import("./campaign-review"); const retired = await retireIndividualApproach(db).catch((error) => { console.error("[E-Mail-Kampagnen] Individueller Ansatz:", error instanceof Error ? error.message : error); return null; }); if (retired && (retired.campaigns || retired.switched || retired.cleared)) console.log(`[E-Mail-Kampagnen] Individueller Ansatz entfernt: ${retired.campaigns} Kampagnen stehen jetzt auf „Individueller Vorschlag“, ${retired.switched} Entwürfe umgestellt, ${retired.cleared} verworfen (die KI schreibt sie neu)`);
        const { useSpartePlaceholder } = await import("./sales-outreach"); const placeholders = await useSpartePlaceholder(db).catch((error) => { console.error("[E-Mail-Kampagnen] Vorlagen-Kategorie:", error instanceof Error ? error.message : error); return 0; }); if (placeholders) console.log(`[E-Mail-Kampagnen] ${placeholders} Vorlagen nutzen jetzt die Lead-Kategorie der Kampagne`);
        const { clearWrongSparteDrafts } = await import("./campaign-review"); const wrong = await clearWrongSparteDrafts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Entwürfe falsche Kategorie:", error instanceof Error ? error.message : error); return 0; }); if (wrong) console.log(`[E-Mail-Kampagnen] ${wrong} Entwürfe in der falschen Kategorie verworfen – die KI schreibt sie neu`);
        const { dropPayFitFromDrafts } = await import("./campaign-review"); const fitted = await dropPayFitFromDrafts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Satz „nur passende Leads“:", error instanceof Error ? error.message : error); return 0; }); if (fitted) console.log(`[E-Mail-Kampagnen] Satz „nur passende Leads zahlen“ aus ${fitted} Entwürfen entfernt`);
        const { giftFollowUpDrafts } = await import("./campaign-review"); const gifted = await giftFollowUpDrafts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Follow-ups ohne „lange Bindung“:", error instanceof Error ? error.message : error); return 0; }); if (gifted) console.log(`[E-Mail-Kampagnen] ${gifted} Follow-up-Entwürfe: Test-Leads als Geschenk, ohne „lange Bindung“`);
        const { fixQuestionCounts } = await import("./campaign-review"); const counted = await fixQuestionCounts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Zahl der Fragen:", error instanceof Error ? error.message : error); return { campaigns: 0, drafts: 0 }; }); if (counted.campaigns || counted.drafts) console.log(`[E-Mail-Kampagnen] Zahl der Fragen passend zur Kategorie: ${counted.campaigns} Vorlagen, ${counted.drafts} Entwürfe angepasst`);
        const { fixCampaignLeadCategories } = await import("./inbox"); const recategorized = await fixCampaignLeadCategories(db).catch((error) => { console.error("[Pipeline] Kategorien aus den Kampagnen:", error instanceof Error ? error.message : error); return 0; }); if (recategorized) console.log(`[Pipeline] ${recategorized} Kontakte auf die Lead-Kategorie ihrer Kampagne umgestellt`);
        const { ensureWattfoxCampaign } = await import("./call-qa"); const wattfox = await ensureWattfoxCampaign(db).catch((error) => { console.error("[Gespräche] Kampagne Wattfox:", error instanceof Error ? error.message : error); return 0; }); if (wattfox) console.log(`[Gespräche] Kampagne „Wattfox PV und WP“ mit Vorlagen-Regeln eingerichtet (${wattfox})`);
        { const { inheritDialerCampaignRules } = await import("./call-qa"); const inherited = await inheritDialerCampaignRules(db).catch((error) => { console.error("[Gespräche] Regeln für Kampagnen vom Dialer:", error instanceof Error ? error.message : error); return { campaigns: 0, reverted: 0 }; }); if (inherited.campaigns || inherited.reverted) console.log(`[Gespräche] ${inherited.campaigns} Kampagnen vom Dialer haben die Regeln ihrer bisherigen Kampagne übernommen; ${inherited.reverted} Nachprüfungen mit fremden Fragen zurückgenommen`); }
        { const { leadsFromApprovedCalls } = await import("./call-qa"); void leadsFromApprovedCalls(db, { days: 30, max: 1500 }).then((result) => { if (result.leads) console.log(`[Gespräche] ${result.leads} Leads aus grünen Gesprächen nachgeholt.`); }).catch((error) => { console.error("[Gespräche] Leads nachholen:", error instanceof Error ? error.message : error); })
          // Nachgeholte Leads gehören zum Tag ihres Gesprächs (sonst zählen alle als „heute neu“ und „Geliefert“ stimmt nicht)
          .then(async () => { const { salutationsFromCalls } = await import("./lead-from-call"); const said = await salutationsFromCalls(db); if (said.filled) console.log(`[Leads] Anrede bei ${said.filled} von ${said.checked} Leads aus dem Gespräch nachgetragen.`); }).catch((error) => { console.error("[Leads] Anrede aus Gesprächen:", error instanceof Error ? error.message : error); })
          .then(async () => { const { salutationsFromFirstNames } = await import("./lead-from-call"); const named = await salutationsFromFirstNames(db); if (named.filled) console.log(`[Leads] Anrede bei ${named.filled} von ${named.checked} Leads aus dem Vornamen geschlossen.`); }).catch((error) => { console.error("[Leads] Anrede aus dem Vornamen:", error instanceof Error ? error.message : error); })
          .then(async () => { const { emailsFromLeadFields } = await import("./lead-from-call"); const mails = await emailsFromLeadFields(db); if (mails.moved) console.log(`[Leads] ${mails.moved} Leads: E-Mail-Adresse aus den Angaben des Dialers ins Feld E-Mail übernommen.`); }).catch((error) => { console.error("[Leads] E-Mail aus den Angaben:", error instanceof Error ? error.message : error); })
          .then(async () => { const { alignLeadDatesWithCalls } = await import("./lead-from-call"); const aligned = await alignLeadDatesWithCalls(db); if (aligned.moved) console.log(`[Leads] ${aligned.moved} nachgeholte Leads auf das Datum ihres Gesprächs gesetzt.`); }).catch((error) => { console.error("[Leads] Datum der nachgeholten Leads:", error instanceof Error ? error.message : error); }); }
        // v376: Lieferketten der Bestellungen an ihre Bestellung angleichen (Station 1, alle Kategorien, leere Ketten) und Standard-Gründe für Mandanten ohne Gründe
        { const { syncAllOrderChains } = await import("./lead-pipeline"); const synced = await syncAllOrderChains(db).catch((error) => { console.error("[Lieferkette] Ketten der Auslieferungen:", error instanceof Error ? error.message : error); return { orders: 0, changed: 0, created: 0 }; }); if (synced.changed) console.log(`[Lieferkette] ${synced.changed} von ${synced.orders} Auslieferungen: Kette an die Auslieferung angeglichen (${synced.created} Ketten angelegt)`); }
        { const { ensureDefaultReasons } = await import("./chain-admin"); const seeded = await ensureDefaultReasons(db, { onlyIfEmpty: true }).catch((error) => { console.error("[Lieferkette] Standard-Gründe:", error instanceof Error ? error.message : error); return { tenants: 0, added: 0 }; }); if (seeded.added) console.log(`[Lieferkette] ${seeded.added} Standard-Gründe für ${seeded.tenants} Mandanten angelegt`); }
        { const { markPastPartnerDuplicates } = await import("./direct-delivery"); const dups = await markPastPartnerDuplicates(db).catch((error) => { console.error("[Leads] Dubletten beim Käufer:", error instanceof Error ? error.message : error); return 0; }); if (dups) console.log(`[Leads] ${dups} Leads als Dublette beim Käufer markiert (Antwort der Schnittstelle).`); }
        // v423: Bestellungen und Stationen der Lieferkette, die noch den Namen der Person des Käufer-Kontos tragen, heißen wie der Käufer (Firmenname) – nur der Name
        { const { alignBuyerNames } = await import("./buyer-name"); const named = await alignBuyerNames(db).catch((error) => { console.error("[Lieferkette] Käufernamen:", error instanceof Error ? error.message : error); return { orders: 0, stops: 0 }; }); if (named.orders || named.stops) console.log(`[Lieferkette] Firmenname statt Personenname: ${named.orders} Auslieferungen, ${named.stops} Stationen.`); }
        // v429: Regeln „Lieferkette zuordnen“ ordnen die Auslieferung ihrer Kette zu („Lieferketten gibt es ja nicht mehr“) – nur die Einstellung der Regel
        { const { convertChainRules } = await import("./automation-chain-rules"); const rules = await convertChainRules(db).catch((error) => { console.error("[Automatisierung] Lieferkette → Auslieferung:", error instanceof Error ? error.message : error); return { converted: 0, kept: 0 }; }); if (rules.converted || rules.kept) console.log(`[Automatisierung] ${rules.converted} Regeln ordnen jetzt die Auslieferung zu${rules.kept ? `, ${rules.kept} mit einer Kette ohne Auslieferung unverändert` : ""}.`); }
        // v416: bestehende Absagen einmal auf die neuen Status „Dublette“ und „PrePing abgelehnt“ stellen (es wird nichts gesendet)
        { const { settleRefusedStatuses } = await import("./direct-delivery"); const settled = await settleRefusedStatuses(db).catch((error) => { console.error("[Leads] Status nach Absagen:", error instanceof Error ? error.message : error); return { dublette: 0, abgelehnt: 0 }; }); if (settled.dublette || settled.abgelehnt) console.log(`[Leads] Status nach Absagen: ${settled.dublette} × „Dublette“, ${settled.abgelehnt} × „PrePing abgelehnt“.`); }
        const { ensureReceiveOnly } = await import("./call-qa"); const receiveOnly = await ensureReceiveOnly(db).catch((error) => { console.error("[Gespräche] Nur empfangen:", error instanceof Error ? error.message : error); return 0; }); if (receiveOnly) console.log(`[Gespräche] Auslieferung nach der Freigabe bei ${receiveOnly} Mandanten einmalig ausgeschaltet – Leads werden erst einmal nur empfangen`);
        const { reassignAgentsFromTranscripts } = await import("./call-qa"); const reassigned = await reassignAgentsFromTranscripts(db).catch((error) => { console.error("[Gespräche] Agenten aus Transkripten zuordnen:", error instanceof Error ? error.message : error); return 0; }); if (reassigned) console.log(`[Gespräche] ${reassigned} Gespräche: Agent aus dem Transkript neu zugeordnet`);
        const { mergeSimilarAgentNames } = await import("./call-qa"); const mergedAgents = await mergeSimilarAgentNames(db).catch((error) => { console.error("[Gespräche] Agenten-Namen zusammenführen:", error instanceof Error ? error.message : error); return 0; }); if (mergedAgents) console.log(`[Gespräche] ${mergedAgents} ähnlich klingende Agenten-Namen zusammengeführt`);
        const { refreshPresetConfigs } = await import("./call-qa"); const refreshed = await refreshPresetConfigs(db).catch((error) => { console.error("[Gespräche] Vorlage aktualisieren:", error instanceof Error ? error.message : error); return 0; }); if (refreshed) console.log(`[Gespräche] Vorlage bei ${refreshed} Mandanten auf den neuesten Stand gebracht`);
        const { refillTruncatedCalls } = await import("./call-qa"); const refilled = await refillTruncatedCalls(db).catch((error) => { console.error("[Gespräche] Begründungen nachziehen:", error instanceof Error ? error.message : error); return 0; }); if (refilled) console.log(`[Gespräche] ${refilled} Gespräche mit abgeschnittener Begründung werden neu bewertet`);
        const { undoReplyMovesForNonReplies } = await import("./pipeline-extras"); const undone = await undoReplyMovesForNonReplies(db).catch((error) => { console.error("[Pipeline] Falsche „In Kontakt“-Verschiebungen zurück:", error instanceof Error ? error.message : error); return 0; }); if (undone) console.log(`[Pipeline] ${undone} Karten zurück aus „In Kontakt“ (Antwort war Abmeldung/Beschwerde/Zustellfehler)`);
        const { moveInterestedRepliesToInterestStage } = await import("./pipeline-extras"); const interestMoved = await moveInterestedRepliesToInterestStage(db).catch((error) => { console.error("[Pipeline] Interessenten nach „Hat Interesse“:", error instanceof Error ? error.message : error); return 0; }); if (interestMoved) console.log(`[Pipeline] ${interestMoved} Kontakte mit interessierter Antwort aus „In Kontakt“ nach „Hat Interesse“ geholt`);
        const { splitEnergyCategoriesInEmailPipeline } = await import("./inbox"); const split = await splitEnergyCategoriesInEmailPipeline(db).catch((error) => { console.error("[Pipeline] PV und WP trennen:", error instanceof Error ? error.message : error); return 0; }); if (split) console.log(`[Pipeline] ${split} Karten der Pipeline „E-Mail-Kampagne“ auf die Kategorie ihrer Kampagne gesetzt (Photovoltaik bzw. Wärmepumpe)`);
        const { pickEnergyForEmailCardsAll } = await import("./inbox"); const picked = await pickEnergyForEmailCardsAll(db).catch((error) => { console.error("[Pipeline] PV oder WP je Firma:", error instanceof Error ? error.message : error); return { changed: 0, unclear: 0 }; }); if (picked.changed) console.log(`[Pipeline] ${picked.changed} Karten der Pipeline „E-Mail-Kampagne“ von „Photovoltaik & Wärmepumpe“ auf Photovoltaik bzw. Wärmepumpe gesetzt (${picked.unclear} nicht eindeutig → vorerst Photovoltaik)`);
        const { mergeEnergyCategories } = await import("./vertrieb-category"); const mergedEnergy = await mergeEnergyCategories(db).catch((error) => { console.error("[Pipeline] Photovoltaik & Wärmepumpe zusammenführen:", error instanceof Error ? error.message : error); return 0; }); if (mergedEnergy) console.log(`[Pipeline] ${mergedEnergy} Kontakte von „Photovoltaik“/„Wärmepumpe“ auf „Photovoltaik & Wärmepumpe“ umgestellt`);
        const { clearTemplateFallbackDrafts } = await import("./campaign-review"); const fallbacks = await clearTemplateFallbackDrafts(db).catch((error) => { console.error("[E-Mail-Kampagnen] Ersatz-Entwürfe:", error instanceof Error ? error.message : error); return 0; }); if (fallbacks) console.log(`[E-Mail-Kampagnen] ${fallbacks} Entwürfe aus der Vorlage verworfen – die KI schreibt sie individuell neu`);
        const backfill = await syncBrevoEvents(db, { force: true, days: 7 }).catch((error) => { console.error("[E-Mail-Ereignisse] Nachholen:", error instanceof Error ? error.message : error); return null; }); if (backfill?.applied) console.log(`[E-Mail-Ereignisse] ${backfill.applied} Meldungen der letzten 7 Tage nachgeholt (Zustellung, Öffnungen, Klicks)`); } // einmal nach dem Start: Wartende auf den Warten-Schritt setzen, alte Entwürfe auf den gewählten Ansatz
      await processEmailCampaigns(db, process.env.APP_URL ?? "", { limit: 300 });
      await syncBrevoEvents(db).catch((error) => console.error("[E-Mail-Ereignisse]", error instanceof Error ? error.message : error)); } // Öffnungen/Klicks von Brevo (alle 10 Minuten)
    catch (error) { console.error("[E-Mail-Kampagnen]", error instanceof Error ? error.message : error); } finally { running = false; }
  };
  campaignTimer = setInterval(tick, intervalSeconds * 1000); campaignTimer.unref?.();
  setTimeout(() => void tick(), 15_000).unref?.(); // gleich nach dem Serverstart einmal – z. B. nach einem Update auf Railway
  return campaignTimer;
}
let prewriteTimer: ReturnType<typeof setInterval> | undefined;
/**
 * KI-Entwürfe vorschreiben (EMAIL_PREWRITE_TICK_SECONDS, Standard 60, 0 = aus): Ist eine Kampagne mit „KI mit Freigabe“ gestartet, schreibt die
 * KI im Hintergrund alle fehlenden Entwürfe – auch nachts, am Wochenende und nach dem Tageslimit. Eigener Takt, damit der Versand nie darauf wartet.
 */
export function startDraftPrewriter(intervalSeconds = Number(process.env.EMAIL_PREWRITE_TICK_SECONDS ?? 60)) {
  if (prewriteTimer || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return undefined;
  // Ohne Leerlauf: Gibt es noch offene Entwürfe, geht der nächste Durchgang 3 Sekunden nach dem letzten los (statt bis zu einer Minute zu warten).
  // Ist nichts mehr offen (oder ging alles schief), wird wieder im normalen Takt nachgesehen.
  const tick = async (): Promise<boolean> => {
    try { const db = await getDb(); if (!db) return false; const { prewriteTick } = await import("./campaign-review"); const result = await prewriteTick(db);
      if (result && (result.written || result.failed)) console.log(`[E-Mail-Kampagnen] Entwürfe vorgeschrieben: ${result.written}${result.failed ? ` (${result.failed} nicht geklappt – neuer Versuch in 10 Minuten)` : ""} – noch ${result.open} offen`);
      if (result && result.fitChecked) console.log(`[E-Mail-Kampagnen] Kategorie nachgeprüft: ${result.fitChecked}${result.fitFlagged ? ` (${result.fitFlagged} passen vielleicht nicht – markiert)` : ""} – noch ${result.fitOpen} offen`);
      if (result && (result.abSwitched || result.abRewritten)) console.log(`[E-Mail-Kampagnen] A/B-Ansatz umgestellt: ${result.abSwitched + result.abRewritten}${result.abRewritten ? ` (${result.abRewritten} neu geschrieben)` : ""} – noch ${result.abOpen} offen`);
      return Boolean(result && ((result.written > 0 && result.open > 0) || (result.fitChecked > 0 && result.fitOpen > 0))); } // Ansatz-Umstellung läuft im Minutentakt mit (kein Schnell-Takt – spart KI-Kosten)
    catch (error) { console.error("[E-Mail-Kampagnen] Entwürfe vorschreiben:", error instanceof Error ? error.message : error); return false; }
  };
  const loop = async () => { const more = await tick(); prewriteTimer = setTimeout(() => void loop(), more ? 3000 : intervalSeconds * 1000); prewriteTimer.unref?.(); };
  prewriteTimer = setTimeout(() => void loop(), 40_000); prewriteTimer.unref?.(); // kurz nach dem Serverstart los
  return prewriteTimer;
}
export function stopDeliveryScheduler() { if (timer) clearInterval(timer); timer = undefined; }
