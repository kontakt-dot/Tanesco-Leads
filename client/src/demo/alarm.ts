/**
 * v564 – Alarm in der Vorschau: Spiegel von server/alarm.ts mit dem Demo-Speicher. Regeln, Texte und E-Mail-Inhalt kommen aus shared/alarm.ts.
 * In der Vorschau geht keine E-Mail raus – „Testalarm senden“ und „Jetzt prüfen“ schreiben nur den Verlauf und die Glocke. Damit man sieht, wie ein Alarm
 * aussieht, steht beim ersten Öffnen ein erfundenes Beispiel im Verlauf (gestern: Dialer still, dann Entwarnung).
 */
import {
  ALARM_DIALER_ACTIVE_DAYS, ALARM_INTERFACE_IDLE_HOURS, ALARM_INTERFACE_WINDOW_MINUTES, ALARM_MAX_RECIPIENTS, ALARM_NOT_DIALER, ALARM_TEST_PROBLEM,
  alarmBadRecipients, alarmCheck, alarmLogAdd, alarmLogEntry, alarmRecipients, alarmSettingsProblem, alarmStamp, alarmStep, alarmTargets, readAlarmSettings, readAlarmState,
  type AlarmDeliveryRow, type AlarmKiInput, type AlarmLogEntry, type AlarmState, type AlarmView,
} from "../../../shared/alarm";
import { berlinDayKey, berlinStartOf } from "../../../shared/berlin-time";
import { insert, update, type Row, type Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { procedures: Record<string, Handler>; store: () => Store };
export const DEMO_ALARM_NOTE = "Vorschau: Es wurde keine echte E-Mail verschickt.";
const time = (value: unknown) => new Date(value as string | number | Date).getTime();
/** Der Demo-Speicher macht aus Zeitangaben beim Laden Date-Objekte – der Alarm rechnet mit Text (ISO) wie am Server */
const iso = (value: unknown): unknown => (value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.map(iso) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, iso(item)])) : value);
const plain = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** Erfundenes Beispiel: gestern 10:00–10:31 kein Gespräch vom Dialer, um 10:52 Entwarnung */
function exampleState(now: Date): AlarmState {
  const yesterday = berlinDayKey(new Date(now.getTime() - 86_400_000)); const at = (minute: number) => new Date(berlinStartOf(yesterday).getTime() + minute * 60_000);
  const item = { key: "dialer", kind: "dialer" as const, title: "Seit 31 Minuten kein Gespräch vom Dialer", okTitle: "Gespräche vom Dialer kommen wieder an" };
  return { open: [], log: alarmLogAdd([], [alarmLogEntry("alarm", item, at(10 * 60 + 31), { mailed: true, note: DEMO_ALARM_NOTE }), alarmLogEntry("entwarnung", item, at(10 * 60 + 52), { mailed: true, note: DEMO_ALARM_NOTE })]) };
}

export function registerAlarm(env: Env): void {
  const T = () => env.store().tables as unknown as Record<string, Row[]>;
  const tenantId = async (): Promise<number> => {
    const info = plain(await Promise.resolve(env.procedures["leadops.getTenantSettings"]?.(undefined)).catch(() => null));
    return Number(plain(info.tenant).id) || Number(T().tenants?.[0]?.id) || 1;
  };
  const row = (id: number): Row => T().tenantSettings.find((item) => item.tenantId === id) ?? insert(env.store(), "tenantSettings", { tenantId: id }) as Row;
  const stateOf = (id: number): AlarmState => {
    const current = row(id);
    if (current.alarmState === undefined || current.alarmState === null) { const example = exampleState(new Date()); update(env.store(), "tenantSettings", (item) => item.id === current.id, { alarmState: example }); return example; }
    return readAlarmState(iso(current.alarmState));
  };
  const writeState = (id: number, state: AlarmState, checkedAt?: Date) => { const current = row(id); update(env.store(), "tenantSettings", (item) => item.id === current.id, { alarmState: state, ...(checkedAt ? { alarmCheckedAt: checkedAt } : {}) }); };
  const ownerEmail = (id: number): string | null => {
    const owner = T().memberships.filter((item) => item.tenantId === id && item.role === "inhaber" && (item.status ?? "aktiv") === "aktiv").sort((a, b) => a.id - b.id)[0];
    const email = owner ? T().users.find((user) => user.id === owner.userId)?.email : null;
    return typeof email === "string" && email.trim() ? email.trim() : null;
  };
  const lastDialerCallAt = (id: number): Date | null => {
    const newest = T().callRecords.filter((call) => call.tenantId === id && !(ALARM_NOT_DIALER as readonly string[]).includes(String(call.provider ?? "ondialer"))).reduce((max, call) => Math.max(max, time(call.createdAt)), 0);
    return newest ? new Date(newest) : null;
  };
  const deliveries = (id: number, since: number): AlarmDeliveryRow[] => {
    const leads = new Map(T().leads.map((lead) => [lead.id, lead]));
    return T().leadDeliveries.filter((delivery) => delivery.tenantId === id && time(delivery.occurredAt ?? delivery.createdAt) >= since && ["angenommen", "abgelehnt", "reklamiert"].includes(delivery.result))
      .map((delivery) => ({ buyerName: delivery.buyerName ?? null, result: delivery.result, skipReason: delivery.skipReason ?? null, duplicateBuyer: String(plain(plain(leads.get(delivery.leadId)?.metadata).partnerDuplicate).buyerName ?? "") || null, occurredAt: delivery.occurredAt ?? delivery.createdAt }));
  };
  const kiInput = async (id: number, now: Date): Promise<AlarmKiInput | null> => {
    if (!T().callQaConfigs.some((config) => config.tenantId === id && config.enabled)) return null;
    if (!T().callRecords.some((call) => call.tenantId === id && now.getTime() - time(call.createdAt) <= ALARM_DIALER_ACTIVE_DAYS * 86_400_000)) return null;
    const today = plain(await Promise.resolve(env.procedures["leadops.callAiToday"]?.(undefined)).catch(() => null));
    const outage = plain(today.outage);
    return { outage: outage.kind ? { kind: outage.kind as NonNullable<AlarmKiInput["outage"]>["kind"], service: String(outage.service ?? "dem KI-Dienst"), waiting: Number(outage.waiting) || 0, since: (outage.since as string | Date | null) ?? null } : null, reached: Boolean(today.reached), waiting: Number(today.waiting) || 0 };
  };
  const bell = (id: number, title: string, detail: string | null) => insert(env.store(), "activityLog", { tenantId: id, kind: "alarm", title: title.slice(0, 200), detail: detail ? detail.slice(0, 400) : null, count: 1, leadId: null, actorUserId: null, refType: "alarm", refId: null });
  const view = async (): Promise<AlarmView> => {
    const id = await tenantId(); const current = row(id); const settings = readAlarmSettings(current.alarm); const state = stateOf(id); const owner = ownerEmail(id); const last = lastDialerCallAt(id);
    return { settings, targets: alarmTargets(settings, owner), ownerEmail: owner, mail: { ready: true, note: null }, lastDialerCallAt: last ? last.toISOString() : null, checkedAt: current.alarmCheckedAt ? new Date(current.alarmCheckedAt).toISOString() : null, open: state.open, log: state.log };
  };

  env.procedures["leadops.alarmSettings"] = () => view();
  env.procedures["leadops.saveAlarmSettings"] = async (input: { on: boolean; recipients: string; dialer: Record<string, unknown>; interfaces: { on: boolean }; ki: { on: boolean } }) => {
    const bad = alarmBadRecipients(String(input?.recipients ?? ""));
    if (bad.length) throw new Error(`Das ist keine gültige E-Mail-Adresse: ${bad.slice(0, 3).join(", ")}`);
    const recipients = alarmRecipients(String(input?.recipients ?? ""));
    if (String(input?.recipients ?? "").split(/[\s,;]+/).filter(Boolean).length > ALARM_MAX_RECIPIENTS && recipients.length >= ALARM_MAX_RECIPIENTS) throw new Error(`Höchstens ${ALARM_MAX_RECIPIENTS} E-Mail-Adressen.`);
    const settings = readAlarmSettings({ ...input, recipients }); const problem = alarmSettingsProblem(settings); if (problem) throw new Error(problem);
    const id = await tenantId(); const current = row(id); update(env.store(), "tenantSettings", (item) => item.id === current.id, { alarm: settings });
    return view();
  };
  env.procedures["leadops.sendTestAlarm"] = async () => {
    const id = await tenantId(); const settings = readAlarmSettings(row(id).alarm); const targets = alarmTargets(settings, ownerEmail(id)); const now = new Date();
    const result = targets.length ? { mailed: true, note: DEMO_ALARM_NOTE } : { mailed: false, note: "Keine Empfänger – nur in der Glocke." };
    bell(id, "Testalarm", result.mailed ? `E-Mail an ${targets.length} Empfänger (in der Vorschau nicht verschickt).` : result.note);
    const state = stateOf(id); writeState(id, { open: state.open, log: alarmLogAdd(state.log, [alarmLogEntry("test", ALARM_TEST_PROBLEM, now, result)]) });
    return { mailed: result.mailed, note: result.note, to: targets };
  };
  env.procedures["leadops.runAlarmCheck"] = async () => {
    const id = await tenantId(); const settings = readAlarmSettings(row(id).alarm); const state = stateOf(id); const now = new Date();
    if (!settings.on) {
      if (state.open.length) writeState(id, { open: [], log: alarmLogAdd(state.log, state.open.map((item) => alarmLogEntry("beendet", item, now, { mailed: false, note: "Alarm ausgeschaltet." }))) });
      return { run: { ran: false, sent: 0, cleared: 0, closed: 0, open: 0 }, view: await view() };
    }
    const openSince = state.open.filter((item) => item.kind === "schnittstelle").reduce((min, item) => Math.min(min, time(item.since)), Number.POSITIVE_INFINITY);
    const windowStart = Math.min(now.getTime() - ALARM_INTERFACE_WINDOW_MINUTES * 60_000, Math.max(now.getTime() - ALARM_INTERFACE_IDLE_HOURS * 3_600_000, openSince - ALARM_INTERFACE_WINDOW_MINUTES * 60_000));
    const ki = settings.ki.on ? await kiInput(id, now) : null;
    const step = alarmStep(state.open, alarmCheck(settings, state.open, { now, lastDialerCallAt: lastDialerCallAt(id), deliveries: settings.interfaces.on ? deliveries(id, windowStart) : [], ki }), now);
    const targets = alarmTargets(settings, ownerEmail(id)); const mail = targets.length ? { mailed: true, note: DEMO_ALARM_NOTE } : { mailed: false, note: "Keine Empfänger – nur in der Glocke." };
    const entries: AlarmLogEntry[] = [];
    for (const { event, item } of step.send) { entries.push(alarmLogEntry(event, item, now, mail)); if (event === "alarm") bell(id, `Alarm: ${item.title}`, item.detail); }
    for (const item of step.clear) { entries.push(alarmLogEntry("entwarnung", item, now, mail)); bell(id, `Entwarnung: ${item.okTitle}`, `„${item.title}“ – seit ${alarmStamp(item.since)} Uhr.`); }
    for (const { item, note } of step.closed) entries.push(alarmLogEntry("beendet", item, now, { mailed: false, note }));
    writeState(id, { open: step.open, log: alarmLogAdd(state.log, entries) }, now);
    return { run: { ran: true, sent: step.send.length, cleared: step.clear.length, closed: step.closed.length, open: step.open.length }, view: await view() };
  };
}
