/**
 * v564 – Alarm, wenn etwas stockt (Wunsch vom 26.12., 16:30: „Alarm aufs Handy oder per E-Mail, wenn etwas stockt“).
 * Alle 5 Minuten je Mandant: Dialer (kein Gespräch), Schnittstellen (ein Käufer lehnt alles ab), KI (kann nicht bewerten). Die Regeln stehen in shared/alarm.ts.
 * Der Alarm schaut nur – er ändert nichts an Leads, Gesprächen, Bewertungen oder Auslieferungen. In E-Mail und Glocke stehen keine Lead-Daten.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { callQaConfigs, callRecords, leadDeliveries, leads, memberships, tenantSettings, tenants, users } from "../drizzle/schema";
import {
  ALARM_DIALER_ACTIVE_DAYS, ALARM_INTERFACE_IDLE_HOURS, ALARM_INTERFACE_WINDOW_MINUTES, ALARM_MAX_RECIPIENTS, ALARM_NO_MAIL, ALARM_NOT_DIALER, ALARM_TEST_PROBLEM, ALARM_TICK_MINUTES,
  alarmBadRecipients, alarmCheck, alarmLogAdd, alarmLogEntry, alarmMail, alarmRecipients, alarmSettingsProblem, alarmStamp, alarmStep, alarmTargets, readAlarmSettings, readAlarmState,
  type AlarmDeliveryRow, type AlarmKiInput, type AlarmLogEntry, type AlarmSettings, type AlarmState, type AlarmView,
} from "../shared/alarm";
import { logActivity } from "./activity";
import type { Db } from "./lead-pipeline";

type SettingsRow = { id: number; alarm: unknown; alarmState: unknown; alarmCheckedAt: Date | null };
const settingsRow = async (db: Db, tenantId: number): Promise<SettingsRow | undefined> =>
  (await db.select({ id: tenantSettings.id, alarm: tenantSettings.alarm, alarmState: tenantSettings.alarmState, alarmCheckedAt: tenantSettings.alarmCheckedAt }).from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0];
const writeState = (db: Db, tenantId: number, state: AlarmState) => db.update(tenantSettings).set({ alarmState: state }).where(eq(tenantSettings.tenantId, tenantId));

/** E-Mail-Adresse des Inhabers (Standard-Empfänger, wenn keine eingetragen ist) */
async function ownerEmail(db: Db, tenantId: number): Promise<string | null> {
  const owner = (await db.select({ email: users.email }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.role, "inhaber"), eq(memberships.status, "aktiv"))).orderBy(asc(memberships.id)).limit(1))[0];
  return owner?.email?.trim() || null;
}
/** Neuestes Gespräch vom Dialer (ohne hochgeladene Dateien, Testgespräche, Links) */
async function lastDialerCallAt(db: Db, tenantId: number): Promise<Date | null> {
  const row = (await db.select({ createdAt: callRecords.createdAt }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), notInArray(callRecords.provider, [...ALARM_NOT_DIALER]))).orderBy(desc(callRecords.createdAt)).limit(1))[0];
  return row?.createdAt ? new Date(row.createdAt) : null;
}
/** Angenommene und abgelehnte Lieferungen seit `since` – mit dem Käufer, der den Kontakt laut Rückmeldung schon hatte (Dublette) */
async function deliveriesSince(db: Db, tenantId: number, since: Date): Promise<AlarmDeliveryRow[]> {
  return db.select({ buyerName: leadDeliveries.buyerName, result: leadDeliveries.result, skipReason: leadDeliveries.skipReason, duplicateBuyer: sql<string | null>`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.partnerDuplicate.buyerName'))`, occurredAt: leadDeliveries.occurredAt })
    .from(leadDeliveries).leftJoin(leads, eq(leads.id, leadDeliveries.leadId))
    .where(and(eq(leadDeliveries.tenantId, tenantId), gte(leadDeliveries.occurredAt, since), inArray(leadDeliveries.result, ["angenommen", "abgelehnt", "reklamiert"]))).limit(20_000);
}
/** KI: nur, wenn die Gesprächsbewertung eingeschaltet ist und in den letzten 7 Tagen Gespräche ankamen (sonst null) */
async function kiInput(db: Db, tenantId: number, now: Date): Promise<AlarmKiInput | null> {
  const config = (await db.select({ id: callQaConfigs.id }).from(callQaConfigs).where(and(eq(callQaConfigs.tenantId, tenantId), eq(callQaConfigs.enabled, true))).limit(1))[0];
  if (!config) return null;
  const recent = (await db.select({ id: callRecords.id }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), gte(callRecords.createdAt, new Date(now.getTime() - ALARM_DIALER_ACTIVE_DAYS * 86_400_000)))).limit(1))[0];
  if (!recent) return null;
  const { callAiToday } = await import("./call-qa");
  const today = await callAiToday(db, tenantId);
  return { outage: today.outage ? { kind: today.outage.kind, service: today.outage.service, waiting: Number(today.outage.waiting) || 0, since: today.outage.since ?? null } : null, reached: Boolean(today.reached), waiting: Number(today.waiting) || 0 };
}
/**
 * Eine E-Mail je Empfänger. Ohne eingerichteten Versand geht nichts raus (das steht dann im Verlauf).
 * v565 (Bild vom 28.12., 15:31: „kommatrennung geht nicht fix das“): Bis v564 ging EINE E-Mail an „a, b“ – der Versand über Brevo kennt nur eine
 * Adresse je E-Mail und meldete „Keine gültige Empfängeradresse“. Jetzt bekommt jede Adresse ihre eigene E-Mail (die Adressen sehen einander nicht).
 */
export async function mailTo(db: Db, tenantId: number, targets: string[], mail: { subject: string; text: string; html: string }): Promise<{ mailed: boolean; note: string | null; missed: string[] }> {
  if (!targets.length) return { mailed: false, note: "Keine Empfänger – nur in der Glocke.", missed: [] };
  const { deliverMail } = await import("./email-onboarding");
  let sent = 0; let simulated = 0; const missed: string[] = []; const reasons: string[] = [];
  for (const to of targets) {
    const result = await deliverMail({ to, subject: mail.subject, html: mail.html, text: mail.text }, { db, tenantId }).catch((error: unknown) => ({ ok: false as const, status: "fehlgeschlagen", note: error instanceof Error ? error.message.slice(0, 200) : "Versand fehlgeschlagen" }));
    const outcome = result as { ok: boolean; status?: string; note?: string; notConfigured?: boolean };
    if (!outcome.ok && outcome.notConfigured) return { mailed: false, note: ALARM_NO_MAIL, missed: [...targets] };
    if (!outcome.ok) { missed.push(to); const reason = (outcome.note ?? "Versand fehlgeschlagen").slice(0, 160); if (!reasons.includes(reason)) reasons.push(reason); continue; }
    sent += 1; if (outcome.status === "simuliert") simulated += 1;
  }
  if (!sent) return { mailed: false, note: reasons.join(" · ").slice(0, 200) || "Versand fehlgeschlagen", missed };
  if (missed.length) return { mailed: true, note: `Nicht zugestellt an ${missed.join(", ")}: ${reasons.join(" · ")}`.slice(0, 200), missed };
  return { mailed: true, note: simulated === sent ? "Versand nur simuliert (kein E-Mail-Versand eingerichtet)." : null, missed };
}

/** Was die Einstellungen zeigen: Einstellungen, Empfänger, offene Alarme, Verlauf */
export async function alarmView(db: Db, tenantId: number): Promise<AlarmView> {
  const row = await settingsRow(db, tenantId); const settings = readAlarmSettings(row?.alarm); const state = readAlarmState(row?.alarmState);
  const owner = await ownerEmail(db, tenantId).catch(() => null);
  const { mailReadyFor } = await import("./mail-settings"); const mail = await mailReadyFor(db, tenantId).catch(() => ({ ready: false, simulated: false }));
  const lastDialer = await lastDialerCallAt(db, tenantId).catch(() => null);
  return { settings, targets: alarmTargets(settings, owner), ownerEmail: owner, mail: { ready: mail.ready, note: mail.ready ? null : ALARM_NO_MAIL }, lastDialerCallAt: lastDialer ? lastDialer.toISOString() : null, checkedAt: row?.alarmCheckedAt ? new Date(row.alarmCheckedAt).toISOString() : null, open: state.open, log: state.log };
}
export type AlarmSaveInput = { on: boolean; recipients: string; dialer: { on: boolean; minutes: number; days: number[]; from: string; to: string }; interfaces: { on: boolean }; ki: { on: boolean } };
export async function saveAlarm(db: Db, tenantId: number, input: AlarmSaveInput): Promise<AlarmView> {
  const bad = alarmBadRecipients(input.recipients);
  if (bad.length) throw new Error(`Das ist keine gültige E-Mail-Adresse: ${bad.slice(0, 3).join(", ")}`);
  const recipients = alarmRecipients(input.recipients);
  if (input.recipients.split(/[\s,;]+/).filter(Boolean).length > ALARM_MAX_RECIPIENTS && recipients.length >= ALARM_MAX_RECIPIENTS) throw new Error(`Höchstens ${ALARM_MAX_RECIPIENTS} E-Mail-Adressen.`);
  const settings: AlarmSettings = readAlarmSettings({ ...input, recipients });
  const problem = alarmSettingsProblem(settings); if (problem) throw new Error(problem);
  const row = await settingsRow(db, tenantId);
  if (row) await db.update(tenantSettings).set({ alarm: settings }).where(eq(tenantSettings.id, row.id));
  else await db.insert(tenantSettings).values({ tenantId, alarm: settings });
  return alarmView(db, tenantId);
}

/** Nur ein laufender Server prüft: wer alarmCheckedAt setzen darf (zuletzt vor mehr als 4 Minuten), prüft */
async function claim(db: Db, tenantId: number, row: SettingsRow | undefined, now: Date, force: boolean): Promise<boolean> {
  if (!row) { try { await db.insert(tenantSettings).values({ tenantId, alarmCheckedAt: now }); return true; } catch { return false; } }
  if (force) { await db.update(tenantSettings).set({ alarmCheckedAt: now }).where(eq(tenantSettings.id, row.id)); return true; }
  const result = await db.update(tenantSettings).set({ alarmCheckedAt: now }).where(and(eq(tenantSettings.id, row.id), or(isNull(tenantSettings.alarmCheckedAt), lt(tenantSettings.alarmCheckedAt, new Date(now.getTime() - (ALARM_TICK_MINUTES - 1) * 60_000)))));
  return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) > 0;
}
const busy = new Set<number>();
export type AlarmRun = { ran: boolean; sent: number; cleared: number; closed: number; open: number };
/** Ein Mandant: prüfen, E-Mails und Glocke, Stand speichern. force = „Jetzt prüfen“ (ohne die 4-Minuten-Sperre). */
export async function runAlarmForTenant(db: Db, tenantId: number, options: { now?: Date; force?: boolean; appUrl?: string } = {}): Promise<AlarmRun> {
  const now = options.now ?? new Date(); const none: AlarmRun = { ran: false, sent: 0, cleared: 0, closed: 0, open: 0 };
  if (busy.has(tenantId)) return none;
  busy.add(tenantId);
  try {
    const row = await settingsRow(db, tenantId); const settings = readAlarmSettings(row?.alarm); const state = readAlarmState(row?.alarmState);
    if (!settings.on) {
      if (state.open.length) await writeState(db, tenantId, { open: [], log: alarmLogAdd(state.log, state.open.map((item) => alarmLogEntry("beendet", item, now, { mailed: false, note: "Alarm ausgeschaltet." }))) });
      return none;
    }
    if (!(await claim(db, tenantId, row, now, Boolean(options.force)))) return none;
    const openSince = state.open.filter((item) => item.kind === "schnittstelle").reduce((min, item) => Math.min(min, new Date(item.since).getTime()), Number.POSITIVE_INFINITY);
    const windowStart = Math.min(now.getTime() - ALARM_INTERFACE_WINDOW_MINUTES * 60_000, Math.max(now.getTime() - ALARM_INTERFACE_IDLE_HOURS * 3_600_000, openSince - ALARM_INTERFACE_WINDOW_MINUTES * 60_000));
    const lastDialer = await lastDialerCallAt(db, tenantId).catch((error) => { console.error(`[Alarm] Mandant ${tenantId} Dialer:`, error instanceof Error ? error.message : error); return undefined; });
    const deliveries = settings.interfaces.on ? await deliveriesSince(db, tenantId, new Date(windowStart)).catch((error) => { console.error(`[Alarm] Mandant ${tenantId} Lieferungen:`, error instanceof Error ? error.message : error); return undefined; }) : [];
    const ki = settings.ki.on ? await kiInput(db, tenantId, now).catch((error) => { console.error(`[Alarm] Mandant ${tenantId} KI:`, error instanceof Error ? error.message : error); return undefined; }) : null;
    const step = alarmStep(state.open, alarmCheck(settings, state.open, { now, lastDialerCallAt: lastDialer, deliveries, ki }), now);
    const targets = step.send.length || step.clear.length ? alarmTargets(settings, await ownerEmail(db, tenantId).catch(() => null)) : [];
    const appUrl = options.appUrl ?? process.env.APP_URL ?? ""; const entries: AlarmLogEntry[] = [];
    for (const { event, item } of step.send) {
      entries.push(alarmLogEntry(event, item, now, await mailTo(db, tenantId, targets, alarmMail(event, item, { appUrl, now }))));
      if (event === "alarm") await logActivity(db, tenantId, { kind: "alarm", title: `Alarm: ${item.title}`, detail: item.detail, refType: "alarm" });
    }
    for (const item of step.clear) {
      entries.push(alarmLogEntry("entwarnung", item, now, await mailTo(db, tenantId, targets, alarmMail("entwarnung", item, { appUrl, now }))));
      await logActivity(db, tenantId, { kind: "alarm", title: `Entwarnung: ${item.okTitle}`, detail: `„${item.title}“ – seit ${alarmStamp(item.since)} Uhr.`, refType: "alarm" });
    }
    for (const { item, note } of step.closed) entries.push(alarmLogEntry("beendet", item, now, { mailed: false, note }));
    await writeState(db, tenantId, { open: step.open, log: alarmLogAdd(state.log, entries) });
    return { ran: true, sent: step.send.length, cleared: step.clear.length, closed: step.closed.length, open: step.open.length };
  } finally { busy.delete(tenantId); }
}
/** Alle Mandanten (Zeitplaner) */
export async function runAlarms(db: Db, now = new Date()): Promise<AlarmRun[]> {
  const runs: AlarmRun[] = [];
  for (const { id } of await db.select({ id: tenants.id }).from(tenants)) runs.push(await runAlarmForTenant(db, id, { now }).catch((error) => { console.error(`[Alarm] Mandant ${id}:`, error instanceof Error ? error.message : error); return { ran: false, sent: 0, cleared: 0, closed: 0, open: 0 }; }));
  return runs;
}
/** „Testalarm senden“: eine E-Mail an die Empfänger und ein Eintrag in der Glocke – ändert keine offenen Alarme */
export async function sendTestAlarm(db: Db, tenantId: number, options: { now?: Date; appUrl?: string } = {}) {
  const now = options.now ?? new Date(); const row = await settingsRow(db, tenantId); const settings = readAlarmSettings(row?.alarm);
  const targets = alarmTargets(settings, await ownerEmail(db, tenantId).catch(() => null));
  const result = await mailTo(db, tenantId, targets, alarmMail("test", ALARM_TEST_PROBLEM, { appUrl: options.appUrl ?? process.env.APP_URL ?? "", now }));
  await logActivity(db, tenantId, { kind: "alarm", title: "Testalarm", detail: result.mailed ? (result.missed.length ? `E-Mail an ${targets.length - result.missed.length} von ${targets.length} Empfängern.` : `E-Mail an ${targets.length} Empfänger.`) : (result.note ?? "Keine E-Mail."), refType: "alarm" });
  const fresh = readAlarmState((await settingsRow(db, tenantId))?.alarmState);
  if (row) await writeState(db, tenantId, { open: fresh.open, log: alarmLogAdd(fresh.log, [alarmLogEntry("test", ALARM_TEST_PROBLEM, now, result)]) });
  else await db.insert(tenantSettings).values({ tenantId, alarmState: { open: [], log: [alarmLogEntry("test", ALARM_TEST_PROBLEM, now, result)] } });
  return { mailed: result.mailed, note: result.note, to: targets, /** v565: Adressen, an die nichts ging */ missed: result.missed };
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Alle 5 Minuten (ALARM_TICK_MINUTES, 0 = aus). Der erste Lauf eine Minute nach dem Start. */
export function startAlarmScheduler(intervalMinutes = Number(process.env.ALARM_TICK_MINUTES ?? ALARM_TICK_MINUTES)) {
  if (timer || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return undefined;
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try {
      const { getDb } = await import("./db"); const db = await getDb(); if (!db) return;
      for (const run of await runAlarms(db)) if (run.sent || run.cleared) console.log(`[Alarm] ${run.sent} Alarm/Erinnerung, ${run.cleared} Entwarnung, ${run.open} offen`);
    } catch (error) { console.error("[Alarm] Lauf fehlgeschlagen:", error instanceof Error ? error.message : error); } finally { running = false; }
  };
  timer = setInterval(tick, intervalMinutes * 60_000); timer.unref?.();
  setTimeout(() => { void tick(); }, 60_000).unref?.();
  return timer;
}
