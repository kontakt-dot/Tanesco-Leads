/**
 * v564 – Alarm, wenn etwas stockt. Wunsch vom 26.12., 16:30: „Ja, erstmal nur das dazu: 1. Alarm aufs Handy oder per E-Mail, wenn etwas stockt …“
 * (aus den Vorschlägen von 16:28). Gemeinsam für Server (server/alarm.ts) und Vorschau (client/src/demo/alarm.ts).
 *
 *  - Dialer: An Callcenter-Tagen innerhalb der Zeiten (voreingestellt Mo–Fr, 9–19 Uhr) seit X Minuten (voreingestellt 30) kein Gespräch vom Dialer – auch, wenn
 *    bis X Minuten nach Beginn heute noch gar keins kam. Nur, wenn der Dialer in den letzten 7 Tagen Gespräche geschickt hat.
 *  - Schnittstelle: Ein Käufer lehnt in einer Stunde mindestens 5 Leads ab und nimmt keinen an (Dubletten zählen nicht). Entwarnung, sobald er wieder einen annimmt.
 *  - KI: Die KI kann nicht bewerten (Guthaben leer oder Schlüssel ungültig sofort, Störung nach 30 Minuten) – oder die Tagesgrenze ist erreicht und Gespräche warten.
 *  - Ein Alarm geht einmal raus, nach 2 Stunden eine Erinnerung, und eine Entwarnung, sobald es wieder läuft. Endet nur die Prüfung (Feierabend im Callcenter,
 *    ausgeschaltet, neuer Tag bei der Tagesgrenze), wird der Alarm ohne E-Mail beendet – es wäre keine echte Entwarnung.
 *  - In der E-Mail stehen keine Lead-Daten (keine Namen, Nummern, Antworten der Käufer) – nur Zahlen, Uhrzeiten, Käufer und was zu tun ist.
 *  - Der Alarm schaut nur. Er ändert nichts an Leads, Gesprächen oder Auslieferungen.
 * Gespeichert in tenantSettings: alarm (Einstellungen), alarmState (offene Alarme und Verlauf), alarmCheckedAt (letzte Prüfung).
 */
import { berlinDayKey, berlinStartOf } from "./berlin-time";
import { OUTAGE_TODO, outageShort, type ServiceOutage } from "./call-outage";
import { isDuplicateDelivery } from "./partner-report";
import { weekdayOf } from "./refill";

export type AlarmKind = "dialer" | "schnittstelle" | "ki";
export type AlarmDialer = { on: boolean; minutes: number; days: number[]; from: string; to: string };
export type AlarmSettings = { on: boolean; recipients: string[]; dialer: AlarmDialer; interfaces: { on: boolean }; ki: { on: boolean } };
export type AlarmProblem = {
  key: string; kind: AlarmKind; title: string; /** Satz für die Entwarnung */ okTitle: string; detail: string; todo: string; /** Seite in der Software */ path: string;
  /** Käufer (bei Schnittstellen) */ buyer?: string; /** diesmal keine Erinnerung (z. B. nichts Neues abgelehnt) */ noReminder?: boolean;
  /** endet ohne Entwarnung – mit diesem Vermerk (z. B. Tagesgrenze: am nächsten Tag geht es von selbst weiter) */ quietClear?: string;
};
export type AlarmOpen = AlarmProblem & { since: string; sentAt: string; remindedAt: string | null };
export type AlarmEvent = "alarm" | "erinnerung" | "entwarnung" | "beendet" | "test";
export type AlarmLogEntry = { at: string; key: string; kind: AlarmKind | "test"; event: AlarmEvent; title: string; mailed: boolean; note: string | null };
export type AlarmState = { open: AlarmOpen[]; log: AlarmLogEntry[] };
export type AlarmView = { settings: AlarmSettings; targets: string[]; ownerEmail: string | null; mail: { ready: boolean; note: string | null }; lastDialerCallAt: string | null; checkedAt: string | null; open: AlarmOpen[]; log: AlarmLogEntry[] };

export const ALARM_DEFAULT: AlarmSettings = { on: true, recipients: [], dialer: { on: true, minutes: 30, days: [1, 2, 3, 4, 5], from: "09:00", to: "19:00" }, interfaces: { on: true }, ki: { on: true } };
export const ALARM_MINUTES = [15, 30, 45, 60, 90, 120] as const;
export const ALARM_DAY_NAMES = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] as const;
export const ALARM_INTERFACE_MIN = 5;
export const ALARM_INTERFACE_WINDOW_MINUTES = 60;
/** Kommt so lange nichts mehr beim Käufer an, endet sein offener Alarm ohne Entwarnung */
export const ALARM_INTERFACE_IDLE_HOURS = 24;
/** Störung oder zu viele Anfragen beim KI-Dienst: erst ab so vielen Minuten (das geht meist von selbst vorbei) */
export const ALARM_KI_GRACE_MINUTES = 30;
export const ALARM_REMIND_HOURS = 2;
export const ALARM_LOG_MAX = 30;
export const ALARM_MAX_RECIPIENTS = 5;
export const ALARM_DIALER_ACTIVE_DAYS = 7;
export const ALARM_TICK_MINUTES = 5;
/** Gespräche, die nicht vom Dialer kommen (hochgeladene Datei, Testgespräch, Link) – zählen beim Dialer-Alarm nicht */
export const ALARM_NOT_DIALER = ["datei", "test", "link"] as const;
const INTERFACE = "schnittstelle:";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const minutesOf = (value: string) => { const match = TIME.exec(value); return match ? Number(match[1]) * 60 + Number(match[2]) : null; };
/** Minute des Tages in deutscher Zeit (0–1439) */
export function berlinMinuteOfDay(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(at);
  return Number(parts.find((part) => part.type === "hour")?.value ?? 0) * 60 + Number(parts.find((part) => part.type === "minute")?.value ?? 0);
}
/** Zeitpunkt einer Uhrzeit (Minute des Tages) an einem Tag deutscher Zeit (JJJJ-MM-TT) – auch am Tag der Zeitumstellung richtig */
export function berlinAt(day: string, minute: number): Date {
  const guess = new Date(berlinStartOf(day).getTime() + minute * 60_000);
  return new Date(guess.getTime() - (berlinMinuteOfDay(guess) - minute) * 60_000);
}
export const alarmClock = (at: Date | string) => new Date(at).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
/** „Mo., 28.12., 10:42“ */
export const alarmStamp = (at: Date | string) => new Date(at).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const span = (minutes: number) => (minutes < 120 ? `${minutes} Minuten` : `${Math.floor(minutes / 60)} Stunden${minutes % 60 ? ` ${minutes % 60} Minuten` : ""}`);
const calls = (count: number) => `${count} ${count === 1 ? "Gespräch wartet" : "Gespräche warten"}`;

/* ------------------------------------------------------------------ Einstellungen */
/** E-Mail-Adressen aus einem Feld (Komma, Semikolon, Leerzeichen, Zeilen) – nur gültige, jede einmal, höchstens 5 */
export function alarmRecipients(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(/[\s,;]+/);
  return Array.from(new Set(list.map((value) => value.trim().toLowerCase()).filter((value) => EMAIL.test(value)))).slice(0, ALARM_MAX_RECIPIENTS);
}
/** Ungültige Einträge aus dem Feld – für den Hinweis beim Speichern */
export const alarmBadRecipients = (raw: string): string[] => raw.split(/[\s,;]+/).map((value) => value.trim()).filter((value) => value && !EMAIL.test(value));
/** Einstellungen lesen – fehlt etwas, gilt der Standard */
export function readAlarmSettings(raw: unknown): AlarmSettings {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const dialer = row.dialer && typeof row.dialer === "object" ? row.dialer as Record<string, unknown> : {};
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  const days = Array.isArray(dialer.days) ? Array.from(new Set(dialer.days.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))).sort((a, b) => a - b) : [...ALARM_DEFAULT.dialer.days];
  const minutes = Number(dialer.minutes);
  return {
    on: flag(row.on, ALARM_DEFAULT.on), recipients: alarmRecipients(row.recipients ?? []),
    dialer: {
      on: flag(dialer.on, ALARM_DEFAULT.dialer.on), minutes: Number.isInteger(minutes) && minutes >= 10 && minutes <= 240 ? minutes : ALARM_DEFAULT.dialer.minutes, days,
      from: typeof dialer.from === "string" && TIME.test(dialer.from) ? dialer.from : ALARM_DEFAULT.dialer.from, to: typeof dialer.to === "string" && TIME.test(dialer.to) ? dialer.to : ALARM_DEFAULT.dialer.to,
    },
    interfaces: { on: flag((row.interfaces as Record<string, unknown> | undefined)?.on, true) }, ki: { on: flag((row.ki as Record<string, unknown> | undefined)?.on, true) },
  };
}
/** Was beim Speichern nicht stimmt – sonst null */
export function alarmSettingsProblem(settings: AlarmSettings): string | null {
  if (!settings.dialer.on) return null;
  if (!settings.dialer.days.length) return "Bitte mindestens einen Tag wählen, an dem das Callcenter arbeitet.";
  const from = minutesOf(settings.dialer.from); const to = minutesOf(settings.dialer.to);
  if (from === null || to === null || to <= from) return "„bis“ muss nach „von“ liegen (z. B. 09:00 bis 19:00).";
  if (to - from < settings.dialer.minutes) return `Die Callcenter-Zeit ist kürzer als ${settings.dialer.minutes} Minuten – so käme nie ein Alarm.`;
  return null;
}
export function readAlarmState(raw: unknown): AlarmState {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const open = Array.isArray(row.open) ? (row.open as AlarmOpen[]).filter((item) => item && typeof item.key === "string" && typeof item.since === "string" && typeof item.title === "string") : [];
  const log = Array.isArray(row.log) ? (row.log as AlarmLogEntry[]).filter((item) => item && typeof item.at === "string" && typeof item.title === "string").slice(0, ALARM_LOG_MAX) : [];
  return { open, log };
}
/** Empfänger: eingetragene Adressen, sonst die des Inhabers */
export const alarmTargets = (settings: AlarmSettings, ownerEmail: string | null | undefined): string[] => (settings.recipients.length ? settings.recipients : alarmRecipients(ownerEmail ? [ownerEmail] : []));
export function alarmDaysText(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b); if (!sorted.length) return "keine Tage";
  const runs: number[][] = []; for (const day of sorted) { const last = runs[runs.length - 1]; if (last && day === last[last.length - 1] + 1) last.push(day); else runs.push([day]); }
  return runs.map((run) => (run.length >= 3 ? `${ALARM_DAY_NAMES[run[0] - 1]}–${ALARM_DAY_NAMES[run[run.length - 1] - 1]}` : run.map((day) => ALARM_DAY_NAMES[day - 1]).join(", "))).join(", ");
}
/** „Mo–Fr, 09:00–19:00 Uhr: Alarm nach 30 Minuten ohne Gespräch vom Dialer.“ */
export const alarmDialerText = (dialer: AlarmDialer): string => `${alarmDaysText(dialer.days)}, ${dialer.from}–${dialer.to} Uhr: Alarm nach ${dialer.minutes} Minuten ohne Gespräch vom Dialer.`;
export const ALARM_DIALER_NOTE = `Nur, wenn der Dialer in den letzten ${ALARM_DIALER_ACTIVE_DAYS} Tagen Gespräche geschickt hat. Hochgeladene Dateien und Testgespräche zählen nicht.`;
export const ALARM_INTERFACE_TEXT = `Alarm, wenn ein Käufer in einer Stunde mindestens ${ALARM_INTERFACE_MIN} Leads ablehnt und keinen annimmt. Dubletten zählen nicht. Entwarnung, sobald er wieder einen annimmt.`;
export const ALARM_KI_TEXT = `Alarm, wenn die KI keine Gespräche bewerten kann – Guthaben leer oder Schlüssel ungültig sofort, eine Störung nach ${ALARM_KI_GRACE_MINUTES} Minuten. Und wenn die Tagesgrenze erreicht ist und Gespräche warten (einmal am Tag).`;
export const ALARM_HOW_TEXT = `Ein Alarm kommt einmal, nach ${ALARM_REMIND_HOURS} Stunden eine Erinnerung, und eine Entwarnung, sobald es wieder läuft. Geprüft wird alle ${ALARM_TICK_MINUTES} Minuten. In der E-Mail stehen keine Lead-Daten.`;
export const ALARM_PHONE_TEXT = "Aufs Handy kommt der Alarm über dein E-Mail-Programm: dort die Mitteilungen für diese Adresse einschalten.";
export const ALARM_NO_MAIL = "Der E-Mail-Versand ist nicht eingerichtet (Einstellungen → E-Mail-Versand). Bis dahin steht der Alarm nur in der Glocke.";
export const ALARM_NO_RECIPIENT = "Keine Empfänger: Bitte eine E-Mail-Adresse eintragen – bis dahin steht der Alarm nur in der Glocke.";
export const alarmWhereText = (targets: string[]) => (targets.length ? `Der Alarm geht per E-Mail an ${targets.join(", ")} und steht in der Glocke.` : ALARM_NO_RECIPIENT);

/* ------------------------------------------------------------------ Was stockt? */
export type AlarmDeliveryRow = { buyerName: string | null; result: string; skipReason: string | null; duplicateBuyer?: string | null; occurredAt: Date | string };
export type AlarmKiInput = { outage: { kind: ServiceOutage; service: string; waiting: number; since: Date | string | null } | null; reached: boolean; waiting: number };
/**
 * Was die Prüfung braucht. `undefined` = konnte gerade nicht gelesen werden (offene Alarme bleiben dann, wie sie sind).
 * lastDialerCallAt null = der Dialer hat noch nie etwas geschickt; ki null = keine Gesprächsbewertung eingerichtet.
 */
export type AlarmInput = { now: Date; lastDialerCallAt: Date | string | null | undefined; deliveries: AlarmDeliveryRow[] | undefined; ki: AlarmKiInput | null | undefined };
export type AlarmCheck = { problems: AlarmProblem[]; /** offene Alarme, deren Prüfung gerade ruht → ohne Entwarnung beenden */ paused: Map<string, string> };
const PATH_CALLS = "/?page=Gespräche";

/** Dialer: Problem – oder warum die Prüfung gerade ruht */
export function dialerCheck(dialer: AlarmDialer, input: { now: Date; lastCallAt: Date | string | null }): { problem: AlarmProblem | null; pause: string | null } {
  if (!dialer.on) return { problem: null, pause: "Dialer-Alarm ausgeschaltet." };
  const last = input.lastCallAt ? new Date(input.lastCallAt) : null;
  if (!last || input.now.getTime() - last.getTime() > ALARM_DIALER_ACTIVE_DAYS * 86_400_000) return { problem: null, pause: `Der Dialer hat seit ${ALARM_DIALER_ACTIVE_DAYS} Tagen keine Gespräche geschickt.` };
  const day = berlinDayKey(input.now); const from = minutesOf(dialer.from); const to = minutesOf(dialer.to); const minute = berlinMinuteOfDay(input.now);
  if (!dialer.days.includes(weekdayOf(day)) || from === null || to === null || to <= from || minute < from || minute >= to) return { problem: null, pause: "Callcenter-Zeit vorbei – ohne Entwarnung beendet." };
  const opened = berlinAt(day, from); const today = last.getTime() >= opened.getTime() ? last : null;
  const quiet = Math.floor((input.now.getTime() - (today ?? opened).getTime()) / 60_000);
  if (quiet < dialer.minutes) return { problem: null, pause: null };
  const base = { key: "dialer", kind: "dialer" as const, okTitle: "Gespräche vom Dialer kommen wieder an", path: PATH_CALLS, todo: "Im Callcenter nachfragen, ob telefoniert wird. Läuft dort alles, bei OnDialer nachfragen, ob die Gespräche noch an Tanesco Leads gehen." };
  return {
    pause: null,
    problem: today
      ? { ...base, title: `Seit ${span(quiet)} kein Gespräch vom Dialer`, detail: `Das letzte Gespräch kam um ${alarmClock(today)} Uhr.` }
      : { ...base, title: "Heute noch kein Gespräch vom Dialer", detail: `Seit ${dialer.from} Uhr ist nichts angekommen. Das letzte Gespräch kam ${alarmStamp(last)} Uhr.` },
  };
}
const ACCEPTED = new Set(["angenommen", "reklamiert"]);
function interfaceProblem(name: string, detail: string): AlarmProblem {
  return { key: `${INTERFACE}${name.trim().toLowerCase()}`, kind: "schnittstelle", buyer: name, title: `${name} lehnt alle Leads ab`, okTitle: `${name} nimmt wieder Leads an`, detail, todo: "Unter „API-Fehler“ nachsehen, was der Käufer zurückmeldet – oft fehlt ein Feld oder seine Schnittstelle ist gestört.", path: "/?page=API-Fehler" };
}
/** Schnittstellen: neue Alarme (letzte Stunde) und der Stand der offenen (seit dem Alarm) */
export function interfaceCheck(rows: AlarmDeliveryRow[], open: AlarmOpen[], now: Date): AlarmCheck {
  const byBuyer = new Map<string, { name: string; rows: Array<{ accepted: boolean; at: number }> }>();
  for (const row of rows) {
    const name = String(row.buyerName ?? "").trim(); const accepted = ACCEPTED.has(row.result); const refused = row.result === "abgelehnt";
    if (!name || (!accepted && !refused)) continue;
    if (refused && isDuplicateDelivery({ result: row.result, buyerName: name, skipReason: row.skipReason, duplicateBuyer: row.duplicateBuyer ?? null })) continue;
    const key = name.toLowerCase(); const entry = byBuyer.get(key) ?? { name, rows: [] }; entry.rows.push({ accepted, at: new Date(row.occurredAt).getTime() }); byBuyer.set(key, entry);
  }
  const problems: AlarmProblem[] = []; const paused = new Map<string, string>(); const openKeys = new Set<string>();
  for (const item of open) {
    if (item.kind !== "schnittstelle") continue; openKeys.add(item.key);
    const entry = byBuyer.get(item.key.slice(INTERFACE.length)); const list = entry?.rows ?? []; const since = new Date(item.since).getTime();
    const after = list.filter((row) => row.at >= since);
    if (after.some((row) => row.accepted)) continue; // nimmt wieder an → Entwarnung
    const lastAt = list.reduce((max, row) => Math.max(max, row.at), 0);
    if (now.getTime() - lastAt > ALARM_INTERFACE_IDLE_HOURS * 3_600_000) { paused.set(item.key, "Seit einem Tag nichts mehr an diesen Käufer geschickt – ohne Entwarnung beendet."); continue; }
    const lastMail = new Date(item.remindedAt ?? item.sentAt).getTime();
    // gezählt ab der Stunde vor dem Alarm – so stehen auch die Ablehnungen dabei, die ihn ausgelöst haben
    const counted = list.filter((row) => !row.accepted && row.at >= since - ALARM_INTERFACE_WINDOW_MINUTES * 60_000); const first = counted.reduce((min, row) => Math.min(min, row.at), since);
    problems.push({ ...interfaceProblem(entry?.name ?? item.buyer ?? item.key.slice(INTERFACE.length), `Seit ${alarmStamp(new Date(first))} Uhr ${counted.length} ${counted.length === 1 ? "Lead" : "Leads"} abgelehnt, keiner angenommen.`), noReminder: !after.some((row) => row.at > lastMail) });
  }
  const hourAgo = now.getTime() - ALARM_INTERFACE_WINDOW_MINUTES * 60_000;
  for (const [key, entry] of Array.from(byBuyer.entries())) {
    if (openKeys.has(`${INTERFACE}${key}`)) continue;
    const hour = entry.rows.filter((row) => row.at >= hourAgo); const refused = hour.filter((row) => !row.accepted).length;
    if (refused < ALARM_INTERFACE_MIN || hour.some((row) => row.accepted)) continue;
    problems.push(interfaceProblem(entry.name, `In der letzten Stunde ${refused} Leads abgelehnt, keiner angenommen.`));
  }
  return { problems: problems.sort((a, b) => a.key.localeCompare(b.key)), paused };
}
/** KI: Ausfall des Dienstes (wie die rote Warnung in der Qualitätskontrolle) oder Tagesgrenze erreicht, während Gespräche warten */
export function kiCheck(ki: AlarmKiInput, open: AlarmOpen[], now: Date): AlarmProblem[] {
  const problems: AlarmProblem[] = [];
  if (ki.outage) {
    const { kind, service, waiting, since } = ki.outage; const started = since ? new Date(since).getTime() : now.getTime();
    const due = kind === "guthaben" || kind === "zugang" || open.some((item) => item.key === "ki") || now.getTime() - started >= ALARM_KI_GRACE_MINUTES * 60_000;
    if (due) problems.push({ key: "ki", kind: "ki", title: `Die KI kann keine Gespräche bewerten: ${outageShort(kind, service)}`, okTitle: "Die KI bewertet wieder Gespräche", detail: waiting ? `${calls(waiting)}${since ? ` seit ${alarmStamp(since)} Uhr` : ""}.` : "Neue Gespräche warten, bis es wieder geht.", todo: OUTAGE_TODO[kind], path: PATH_CALLS });
  }
  if (ki.reached && ki.waiting > 0) problems.push({ key: "ki-grenze", kind: "ki", title: "Tagesgrenze der KI erreicht", okTitle: "Die KI bewertet wieder Gespräche", detail: `${calls(ki.waiting)} – bewertet wird ab morgen früh von selbst.`, todo: "Soll heute noch bewertet werden: in der Qualitätskontrolle bei „KI heute“ die Grenze erhöhen.", path: PATH_CALLS, noReminder: true, quietClear: "Es wird wieder bewertet (neuer Tag oder höhere Grenze)." });
  return problems;
}
/** Alle Prüfungen zusammen – rein rechnerisch, für Server und Vorschau gleich */
export function alarmCheck(settings: AlarmSettings, open: AlarmOpen[], input: AlarmInput): AlarmCheck {
  const problems: AlarmProblem[] = []; const paused = new Map<string, string>();
  const keep = (kind: AlarmKind) => { for (const item of open) if (item.kind === kind) problems.push({ ...item, noReminder: true }); };
  const pause = (kind: AlarmKind, note: string) => { for (const item of open) if (item.kind === kind) paused.set(item.key, note); };
  if (settings.dialer.on && input.lastDialerCallAt === undefined) keep("dialer");
  else { const dialer = dialerCheck(settings.dialer, { now: input.now, lastCallAt: input.lastDialerCallAt ?? null }); if (dialer.problem) problems.push(dialer.problem); else if (dialer.pause) pause("dialer", dialer.pause); }
  if (!settings.interfaces.on) pause("schnittstelle", "Schnittstellen-Alarm ausgeschaltet.");
  else if (input.deliveries === undefined) keep("schnittstelle");
  else { const result = interfaceCheck(input.deliveries, open, input.now); problems.push(...result.problems); result.paused.forEach((note, key) => paused.set(key, note)); }
  if (!settings.ki.on) pause("ki", "KI-Alarm ausgeschaltet.");
  else if (input.ki === undefined) keep("ki");
  else if (input.ki === null) pause("ki", "Keine Gesprächsbewertung eingerichtet.");
  else problems.push(...kiCheck(input.ki, open, input.now));
  return { problems, paused };
}

/* ------------------------------------------------------------------ Was geht raus? */
export type AlarmStep = { send: Array<{ event: "alarm" | "erinnerung"; item: AlarmOpen }>; clear: AlarmOpen[]; closed: Array<{ item: AlarmOpen; note: string }>; open: AlarmOpen[] };
/** Neu → Alarm; 2 Stunden nach dem letzten Versand noch da → Erinnerung; weg → Entwarnung (oder ohne E-Mail beendet, wenn nur die Prüfung ruht) */
export function alarmStep(open: AlarmOpen[], check: AlarmCheck, now: Date): AlarmStep {
  const iso = now.toISOString(); const known = new Map(open.map((item) => [item.key, item])); const seen = new Set<string>();
  const step: AlarmStep = { send: [], clear: [], closed: [], open: [] };
  for (const problem of check.problems) {
    if (seen.has(problem.key)) continue; seen.add(problem.key);
    const before = known.get(problem.key);
    if (!before) { const item: AlarmOpen = { ...problem, since: iso, sentAt: iso, remindedAt: null }; step.open.push(item); step.send.push({ event: "alarm", item }); continue; }
    const last = new Date(before.remindedAt ?? before.sentAt ?? before.since).getTime();
    const due = !problem.noReminder && now.getTime() - last >= ALARM_REMIND_HOURS * 3_600_000;
    const item: AlarmOpen = { ...before, ...problem, since: before.since, sentAt: before.sentAt, remindedAt: due ? iso : before.remindedAt };
    step.open.push(item); if (due) step.send.push({ event: "erinnerung", item });
  }
  for (const item of open) {
    if (seen.has(item.key)) continue;
    const note = check.paused.get(item.key) ?? item.quietClear ?? null;
    if (note) step.closed.push({ item, note }); else step.clear.push(item);
  }
  return step;
}
export const ALARM_EVENT_LABEL: Record<AlarmEvent, string> = { alarm: "Alarm", erinnerung: "Erinnerung", entwarnung: "Entwarnung", beendet: "Beendet", test: "Testalarm" };
export const alarmLogEntry = (event: AlarmEvent, item: Pick<AlarmProblem, "key" | "kind" | "title" | "okTitle">, at: Date, mail: { mailed: boolean; note: string | null }): AlarmLogEntry =>
  ({ at: at.toISOString(), key: item.key, kind: event === "test" ? "test" : item.kind, event, title: event === "entwarnung" ? item.okTitle : item.title, mailed: mail.mailed, note: mail.note });
/** Neueste zuerst, höchstens 30 */
export const alarmLogAdd = (log: AlarmLogEntry[], entries: AlarmLogEntry[]): AlarmLogEntry[] => [...entries].reverse().concat(log).slice(0, ALARM_LOG_MAX);

/* ------------------------------------------------------------------ E-Mail */
const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function alarmMail(event: Exclude<AlarmEvent, "beendet">, item: Pick<AlarmProblem, "title" | "okTitle" | "detail" | "todo" | "path"> & { since?: string | null }, options: { appUrl?: string | null; now: Date }): { subject: string; text: string; html: string } {
  const base = (options.appUrl ?? "").trim().replace(/\/+$/, ""); const link = /^https?:\/\//.test(base) ? encodeURI(`${base}${item.path}`) : null;
  const head = event === "entwarnung" ? item.okTitle : item.title;
  const subject = `${ALARM_EVENT_LABEL[event]}: ${head} – Tanesco Leads`.slice(0, 180);
  const lines: string[] = event === "entwarnung"
    ? [item.since ? `Das Problem „${item.title}“ bestand von ${alarmStamp(item.since)} Uhr bis ${alarmClock(options.now)} Uhr.` : `Das Problem „${item.title}“ ist vorbei.`]
    : [item.detail, ...(event === "erinnerung" && item.since ? [`Besteht seit ${alarmStamp(item.since)} Uhr.`] : []), `Was tun: ${item.todo}`,
      event === "test" ? "Wenn wirklich etwas stockt, kommt so eine E-Mail – und eine Entwarnung, sobald es wieder läuft." : event === "erinnerung" ? `Nächste Erinnerung in ${ALARM_REMIND_HOURS} Stunden, Entwarnung, sobald es wieder läuft.` : "Sobald es wieder läuft, kommt eine Entwarnung."];
  const foot = "Einstellen unter Einstellungen → Alarm.";
  const text = [head, "", ...lines, ...(link ? ["", `Ansehen: ${link}`] : []), "", foot].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;max-width:560px">`
    + `<p style="font-size:17px;font-weight:700;margin:0 0 12px">${escape(head)}</p>`
    + lines.map((line) => `<p style="margin:0 0 10px">${escape(line)}</p>`).join("")
    + (link ? `<p style="margin:16px 0"><a href="${escape(link)}" style="color:#b4232c;font-weight:700">In Tanesco Leads ansehen</a></p>` : "")
    + `<p style="color:#6b7280;font-size:12px;margin-top:20px">${escape(foot)}</p></div>`;
  return { subject, text, html };
}
export const ALARM_TEST_PROBLEM: AlarmProblem = { key: "test", kind: "dialer", title: "Testalarm – so sieht ein Alarm aus", okTitle: "Testalarm", detail: "Diese E-Mail kam aus Einstellungen → Alarm.", todo: "Nichts – es ist nur ein Test.", path: "/?page=Einstellungen&setting=Alarm" };
