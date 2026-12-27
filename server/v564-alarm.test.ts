import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALARM_DEFAULT, ALARM_TEST_PROBLEM, alarmBadRecipients, alarmCheck, alarmDaysText, alarmDialerText, alarmLogAdd, alarmLogEntry, alarmMail, alarmRecipients, alarmSettingsProblem, alarmStep,
  alarmTargets, berlinMinuteOfDay, dialerCheck, interfaceCheck, kiCheck, readAlarmSettings, readAlarmState, type AlarmDeliveryRow, type AlarmOpen, type AlarmProblem, type AlarmSettings,
} from "../shared/alarm";
import { ACTIVITY_KINDS, ACTIVITY_LABEL } from "../shared/activity";
import { SETTING_GROUPS, SETTING_INFO, settingFromAddress } from "../shared/settings-view";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 564 – Alarm, wenn etwas stockt (Wunsch vom 26.12., 16:30: „Alarm aufs Handy oder per E-Mail, wenn etwas stockt“, Ok vom 27.12., 12:08).
 * Zeiten in deutscher Zeit (Winter, UTC+1). Montag, 28.12.2026. Käufer und Adressen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (local: string) => new Date(`${local}+01:00`); // Winterzeit
const MONDAY = (time: string) => at(`2026-12-28T${time}:00`);
const settings = (patch: Partial<AlarmSettings> = {}): AlarmSettings => ({ ...readAlarmSettings(null), ...patch });
const refused = (minutesAgo: number, now: Date, buyerName = "Probe Solar GmbH", extra: Partial<AlarmDeliveryRow> = {}): AlarmDeliveryRow => ({ buyerName, result: "abgelehnt", skipReason: null, occurredAt: new Date(now.getTime() - minutesAgo * 60_000), ...extra });
const accepted = (minutesAgo: number, now: Date, buyerName = "Probe Solar GmbH"): AlarmDeliveryRow => ({ buyerName, result: "angenommen", skipReason: null, occurredAt: new Date(now.getTime() - minutesAgo * 60_000) });
const opened = (problem: AlarmProblem, since: Date, extra: Partial<AlarmOpen> = {}): AlarmOpen => ({ ...problem, since: since.toISOString(), sentAt: since.toISOString(), remindedAt: null, ...extra });

describe("Version 564 – Alarm: Einstellungen", () => {
  it("Standard: an, an den Inhaber, Dialer Mo–Fr 9–19 Uhr nach 30 Minuten, Schnittstellen und KI an", () => {
    expect(readAlarmSettings(null)).toEqual(ALARM_DEFAULT);
    expect(ALARM_DEFAULT).toEqual({ on: true, recipients: [], dialer: { on: true, minutes: 30, days: [1, 2, 3, 4, 5], from: "09:00", to: "19:00" }, interfaces: { on: true }, ki: { on: true } });
    expect(alarmDialerText(ALARM_DEFAULT.dialer)).toBe("Mo–Fr, 09:00–19:00 Uhr: Alarm nach 30 Minuten ohne Gespräch vom Dialer.");
    expect(alarmDaysText([1, 2, 3, 4, 5, 6])).toBe("Mo–Sa"); expect(alarmDaysText([1, 3, 5])).toBe("Mo, Mi, Fr"); expect(alarmDaysText([1, 2, 4, 5, 6])).toBe("Mo, Di, Do–Sa"); expect(alarmDaysText([])).toBe("keine Tage");
    expect(alarmTargets(ALARM_DEFAULT, "Chef@Beispiel.de")).toEqual(["chef@beispiel.de"]); expect(alarmTargets(ALARM_DEFAULT, null)).toEqual([]);
    expect(alarmTargets({ ...ALARM_DEFAULT, recipients: ["alarm@beispiel.de"] }, "chef@beispiel.de")).toEqual(["alarm@beispiel.de"]);
  });
  it("Gespeicherte Werte werden geprüft: Unsinn fällt auf den Standard zurück, Adressen nur gültig, einmal und höchstens 5", () => {
    const parsed = readAlarmSettings({ on: false, recipients: ["A@beispiel.de", "a@beispiel.de", "kaputt"], dialer: { on: true, minutes: 5, days: [0, 2, 2, 9, 6], from: "25:00", to: "18:30" }, interfaces: { on: "ja" }, ki: { on: false } });
    expect(parsed).toEqual({ on: false, recipients: ["a@beispiel.de"], dialer: { on: true, minutes: 30, days: [2, 6], from: "09:00", to: "18:30" }, interfaces: { on: true }, ki: { on: false } });
    expect(alarmRecipients("eins@beispiel.de, zwei@beispiel.de; drei@beispiel.de\nvier@beispiel.de fuenf@beispiel.de sechs@beispiel.de")).toHaveLength(5);
    expect(alarmBadRecipients("gut@beispiel.de, schlecht, auch@schlecht")).toEqual(["schlecht", "auch@schlecht"]);
    expect(alarmSettingsProblem(ALARM_DEFAULT)).toBeNull();
    expect(alarmSettingsProblem({ ...ALARM_DEFAULT, dialer: { ...ALARM_DEFAULT.dialer, days: [] } })).toContain("mindestens einen Tag");
    expect(alarmSettingsProblem({ ...ALARM_DEFAULT, dialer: { ...ALARM_DEFAULT.dialer, from: "19:00", to: "09:00" } })).toContain("„bis“ muss nach „von“");
    expect(alarmSettingsProblem({ ...ALARM_DEFAULT, dialer: { ...ALARM_DEFAULT.dialer, from: "09:00", to: "09:20" } })).toContain("kürzer als 30 Minuten");
    expect(alarmSettingsProblem({ ...ALARM_DEFAULT, dialer: { ...ALARM_DEFAULT.dialer, on: false, days: [] } })).toBeNull(); // Dialer aus → egal
    expect(readAlarmState({ open: [{ key: "x" }], log: "kaputt" })).toEqual({ open: [], log: [] });
  });
});

describe("Version 564 – Alarm: Dialer", () => {
  const dialer = ALARM_DEFAULT.dialer;
  it("Montag 10:40, letztes Gespräch 10:05 → „Seit 35 Minuten kein Gespräch vom Dialer“; 10:20 → nichts", () => {
    expect(berlinMinuteOfDay(MONDAY("10:40"))).toBe(640);
    const result = dialerCheck(dialer, { now: MONDAY("10:40"), lastCallAt: MONDAY("10:05") });
    expect(result.pause).toBeNull();
    expect(result.problem).toMatchObject({ key: "dialer", kind: "dialer", title: "Seit 35 Minuten kein Gespräch vom Dialer", detail: "Das letzte Gespräch kam um 10:05 Uhr.", okTitle: "Gespräche vom Dialer kommen wieder an", path: "/?page=Gespräche" });
    expect(dialerCheck(dialer, { now: MONDAY("10:40"), lastCallAt: MONDAY("10:20") })).toEqual({ problem: null, pause: null });
    expect(dialerCheck(dialer, { now: MONDAY("12:50"), lastCallAt: MONDAY("10:05") }).problem?.title).toBe("Seit 2 Stunden 45 Minuten kein Gespräch vom Dialer");
  });
  it("Heute noch kein Gespräch: ab 9:30 Alarm, davor nicht – gezählt ab Beginn, nicht ab dem Gespräch vom Freitag", () => {
    const friday = at("2026-12-25T18:10:00");
    expect(dialerCheck(dialer, { now: MONDAY("09:20"), lastCallAt: friday })).toEqual({ problem: null, pause: null });
    const result = dialerCheck(dialer, { now: MONDAY("09:31"), lastCallAt: friday });
    expect(result.problem?.title).toBe("Heute noch kein Gespräch vom Dialer");
    expect(result.problem?.detail).toContain("Seit 09:00 Uhr ist nichts angekommen."); expect(result.problem?.detail).toContain("18:10");
  });
  it("Ruht: außerhalb der Tage und Zeiten, ausgeschaltet, oder der Dialer hat seit 7 Tagen nichts geschickt", () => {
    expect(dialerCheck(dialer, { now: at("2026-12-26T11:00:00"), lastCallAt: at("2026-12-25T18:10:00") }).pause).toContain("Callcenter-Zeit vorbei"); // Samstag
    expect(dialerCheck(dialer, { now: MONDAY("19:05"), lastCallAt: MONDAY("12:00") }).pause).toContain("Callcenter-Zeit vorbei");
    expect(dialerCheck(dialer, { now: MONDAY("08:59"), lastCallAt: at("2026-12-25T18:10:00") }).pause).toContain("Callcenter-Zeit vorbei");
    expect(dialerCheck({ ...dialer, on: false }, { now: MONDAY("12:00"), lastCallAt: MONDAY("10:00") }).pause).toBe("Dialer-Alarm ausgeschaltet.");
    expect(dialerCheck(dialer, { now: MONDAY("12:00"), lastCallAt: at("2026-12-20T12:00:00") }).pause).toContain("seit 7 Tagen");
    expect(dialerCheck(dialer, { now: MONDAY("12:00"), lastCallAt: null }).pause).toContain("seit 7 Tagen");
    expect(dialerCheck({ ...dialer, days: [1, 2, 3, 4, 5, 6] }, { now: at("2026-12-26T11:00:00"), lastCallAt: at("2026-12-25T18:10:00") }).problem?.title).toBe("Heute noch kein Gespräch vom Dialer"); // Samstag eingeschaltet
  });
  it("Sommerzeit: 9:00 Uhr ist auch am Tag der Umstellung 9:00 Uhr", () => {
    const sunday = new Date("2027-03-28T08:31:00Z"); // 10:31 Sommerzeit
    expect(dialerCheck({ ...dialer, days: [7] }, { now: sunday, lastCallAt: new Date("2027-03-27T12:00:00Z") }).problem?.detail).toContain("Seit 09:00 Uhr");
    expect(dialerCheck({ ...dialer, days: [7], minutes: 120 }, { now: sunday, lastCallAt: new Date("2027-03-27T12:00:00Z") }).problem).toBeNull(); // erst 91 Minuten seit 9:00
  });
});

describe("Version 564 – Alarm: Schnittstellen", () => {
  const now = MONDAY("11:00");
  it("5 Ablehnungen in der Stunde, keine Annahme → Alarm; 4 → nichts; mit einer Annahme → nichts; Dubletten zählen nicht", () => {
    const five = [1, 10, 20, 30, 50].map((minutes) => refused(minutes, now));
    const result = interfaceCheck(five, [], now);
    expect(result.problems).toEqual([expect.objectContaining({ key: "schnittstelle:probe solar gmbh", kind: "schnittstelle", buyer: "Probe Solar GmbH", title: "Probe Solar GmbH lehnt alle Leads ab", okTitle: "Probe Solar GmbH nimmt wieder Leads an", detail: "In der letzten Stunde 5 Leads abgelehnt, keiner angenommen.", path: "/?page=API-Fehler" })]);
    expect(interfaceCheck(five.slice(0, 4), [], now).problems).toEqual([]);
    expect(interfaceCheck([...five, accepted(40, now)], [], now).problems).toEqual([]);
    expect(interfaceCheck([...five.slice(0, 4), refused(70, now)], [], now).problems).toEqual([]); // eine ist älter als eine Stunde
    const duplicates = [...five.slice(0, 3), refused(2, now, "Probe Solar GmbH", { skipReason: "Dublette: Kontakt liegt bereits bei diesem Käufer" }), refused(3, now, "Probe Solar GmbH", { duplicateBuyer: "probe solar gmbh" })];
    expect(interfaceCheck(duplicates, [], now).problems).toEqual([]);
    expect(interfaceCheck([...five.map((row) => ({ ...row, buyerName: "Zweiter Käufer" })), ...five], [], now).problems.map((problem) => problem.buyer)).toEqual(["Probe Solar GmbH", "Zweiter Käufer"]);
  });
  it("Offener Alarm: Annahme seit dem Alarm → weg (Entwarnung); nichts mehr seit einem Tag → ruht; neue Ablehnungen → Erinnerung möglich", () => {
    const since = MONDAY("09:00"); const problem = interfaceCheck([1, 2, 3, 4, 5].map((minutes) => refused(minutes, since)), [], since).problems[0];
    const open = [opened(problem, since)];
    const back = interfaceCheck([refused(100, now), accepted(30, now)], open, now);
    expect(back.problems).toEqual([]); expect(back.paused.size).toBe(0);
    const idle = interfaceCheck([], open, at("2026-12-29T10:00:00"));
    expect(idle.problems).toEqual([]); expect(idle.paused.get(problem.key)).toContain("Seit einem Tag nichts mehr");
    const still = interfaceCheck([refused(100, now), refused(10, now)], open, now);
    expect(still.problems[0]).toMatchObject({ key: problem.key, detail: expect.stringContaining("2 Leads abgelehnt, keiner angenommen."), noReminder: false });
    expect(interfaceCheck([refused(100, now)], [opened(problem, since, { remindedAt: MONDAY("10:00").toISOString() })], now).problems[0].noReminder).toBe(true); // nichts Neues seit der letzten E-Mail
  });
});

describe("Version 564 – Alarm: KI", () => {
  const now = MONDAY("11:00");
  it("Guthaben leer oder Schlüssel ungültig → sofort; Störung erst nach 30 Minuten; Tagesgrenze → einmal, ohne Erinnerung, endet ohne Entwarnung", () => {
    const credit = kiCheck({ outage: { kind: "guthaben", service: "OpenAI", waiting: 4, since: MONDAY("10:55") }, reached: false, waiting: 0 }, [], now);
    expect(credit).toEqual([expect.objectContaining({ key: "ki", title: "Die KI kann keine Gespräche bewerten: Guthaben bei OpenAI leer", okTitle: "Die KI bewertet wieder Gespräche", detail: expect.stringContaining("4 Gespräche warten seit"), todo: expect.stringContaining("Guthaben aufladen") })]);
    expect(kiCheck({ outage: { kind: "stoerung", service: "Anthropic", waiting: 2, since: MONDAY("10:40") }, reached: false, waiting: 0 }, [], now)).toEqual([]);
    expect(kiCheck({ outage: { kind: "stoerung", service: "Anthropic", waiting: 2, since: MONDAY("10:20") }, reached: false, waiting: 0 }, [], now)[0].title).toBe("Die KI kann keine Gespräche bewerten: Störung bei Anthropic");
    const cap = kiCheck({ outage: null, reached: true, waiting: 7 }, [], now);
    expect(cap).toEqual([expect.objectContaining({ key: "ki-grenze", title: "Tagesgrenze der KI erreicht", noReminder: true, quietClear: expect.stringContaining("wieder bewertet") })]);
    expect(kiCheck({ outage: null, reached: true, waiting: 0 }, [], now)).toEqual([]);
  });
});

describe("Version 564 – Alarm: was rausgeht", () => {
  const dialerProblem = dialerCheck(ALARM_DEFAULT.dialer, { now: MONDAY("10:40"), lastCallAt: MONDAY("10:05") }).problem!;
  it("Neu → Alarm; vor 2 Stunden nichts; ab 2 Stunden Erinnerung; weg → Entwarnung; ruht → ohne E-Mail beendet", () => {
    const first = alarmStep([], { problems: [dialerProblem], paused: new Map() }, MONDAY("10:40"));
    expect(first.send.map((entry) => entry.event)).toEqual(["alarm"]); expect(first.open[0]).toMatchObject({ key: "dialer", since: MONDAY("10:40").toISOString(), remindedAt: null });
    const later = alarmStep(first.open, { problems: [{ ...dialerProblem, title: "Seit 1 Stunden kein Gespräch" }], paused: new Map() }, MONDAY("12:00"));
    expect(later.send).toEqual([]); expect(later.open[0]).toMatchObject({ since: MONDAY("10:40").toISOString(), title: "Seit 1 Stunden kein Gespräch" });
    const reminder = alarmStep(later.open, { problems: [dialerProblem], paused: new Map() }, MONDAY("12:41"));
    expect(reminder.send.map((entry) => entry.event)).toEqual(["erinnerung"]); expect(reminder.open[0].remindedAt).toBe(MONDAY("12:41").toISOString());
    expect(alarmStep(reminder.open, { problems: [dialerProblem], paused: new Map() }, MONDAY("13:30")).send).toEqual([]); // die nächste erst 2 Stunden nach der Erinnerung
    const quiet = alarmStep(later.open, { problems: [{ ...dialerProblem, noReminder: true }], paused: new Map() }, MONDAY("13:00"));
    expect(quiet.send).toEqual([]);
    const clear = alarmStep(reminder.open, { problems: [], paused: new Map() }, MONDAY("13:00"));
    expect(clear.clear.map((item) => item.key)).toEqual(["dialer"]); expect(clear.open).toEqual([]);
    const closed = alarmStep(reminder.open, { problems: [], paused: new Map([["dialer", "Callcenter-Zeit vorbei – ohne Entwarnung beendet."]]) }, MONDAY("19:05"));
    expect(closed.clear).toEqual([]); expect(closed.closed).toEqual([{ item: reminder.open[0], note: "Callcenter-Zeit vorbei – ohne Entwarnung beendet." }]);
    const cap = kiCheck({ outage: null, reached: true, waiting: 3 }, [], MONDAY("15:00"))[0];
    const capOpen = alarmStep([], { problems: [cap], paused: new Map() }, MONDAY("15:00")).open;
    expect(alarmStep(capOpen, { problems: [], paused: new Map() }, at("2026-12-29T00:05:00")).closed[0].note).toContain("wieder bewertet");
  });
  it("Alles zusammen: was nicht gelesen werden konnte, bleibt unverändert; Ausgeschaltetes beendet offene Alarme ohne E-Mail", () => {
    const now = MONDAY("10:40"); const open = [opened(dialerProblem, MONDAY("10:00")), opened({ ...dialerProblem, key: "ki", kind: "ki", title: "KI" }, MONDAY("10:00"))];
    const unknown = alarmCheck(ALARM_DEFAULT, open, { now, lastDialerCallAt: undefined, deliveries: undefined, ki: undefined });
    expect(unknown.problems.map((problem) => [problem.key, problem.noReminder])).toEqual([["dialer", true], ["ki", true]]); expect(unknown.paused.size).toBe(0);
    const off = alarmCheck({ ...ALARM_DEFAULT, dialer: { ...ALARM_DEFAULT.dialer, on: false }, ki: { on: false } }, open, { now, lastDialerCallAt: MONDAY("10:05"), deliveries: [], ki: null });
    expect(off.problems).toEqual([]); expect(Object.fromEntries(off.paused)).toEqual({ dialer: "Dialer-Alarm ausgeschaltet.", ki: "KI-Alarm ausgeschaltet." });
    const noQa = alarmCheck(ALARM_DEFAULT, open, { now, lastDialerCallAt: MONDAY("10:05"), deliveries: [], ki: null });
    expect(noQa.problems.map((problem) => problem.key)).toEqual(["dialer"]); expect(noQa.paused.get("ki")).toBe("Keine Gesprächsbewertung eingerichtet.");
  });
  it("Verlauf: neueste oben, höchstens 30; Entwarnung mit dem Satz für die Entwarnung", () => {
    const entries = Array.from({ length: 35 }, (_, index) => alarmLogEntry("alarm", dialerProblem, new Date(MONDAY("10:00").getTime() + index * 60_000), { mailed: true, note: null }));
    const log = alarmLogAdd([], entries); expect(log).toHaveLength(30); expect(log[0].at).toBe(entries[34].at);
    expect(alarmLogEntry("entwarnung", dialerProblem, MONDAY("11:00"), { mailed: true, note: null }).title).toBe("Gespräche vom Dialer kommen wieder an");
    expect(alarmLogEntry("test", ALARM_TEST_PROBLEM, MONDAY("11:00"), { mailed: false, note: "x" }).kind).toBe("test");
  });
  it("E-Mail: Betreff, was tun, Link in die Software – keine Lead-Daten; Entwarnung mit Dauer; Test", () => {
    const interfaceProblem = interfaceCheck([1, 2, 3, 4, 5].map((minutes) => refused(minutes, MONDAY("11:00"))), [], MONDAY("11:00")).problems[0];
    const mail = alarmMail("alarm", interfaceProblem, { appUrl: "https://app.beispiel.de/", now: MONDAY("11:00") });
    expect(mail.subject).toBe("Alarm: Probe Solar GmbH lehnt alle Leads ab – Tanesco Leads");
    expect(mail.text).toContain("In der letzten Stunde 5 Leads abgelehnt, keiner angenommen."); expect(mail.text).toContain("Was tun: Unter „API-Fehler“ nachsehen");
    expect(mail.text).toContain("Ansehen: https://app.beispiel.de/?page=API-Fehler"); expect(mail.html).toContain('href="https://app.beispiel.de/?page=API-Fehler"');
    expect(mail.text).toContain("Sobald es wieder läuft, kommt eine Entwarnung."); expect(mail.text).toContain("Einstellen unter Einstellungen → Alarm.");
    const calls = alarmMail("alarm", dialerProblem, { appUrl: "https://app.beispiel.de", now: MONDAY("10:40") });
    expect(calls.text).toContain("https://app.beispiel.de/?page=Gespr%C3%A4che"); // Umlaut im Link sicher kodiert
    expect(alarmMail("alarm", dialerProblem, { appUrl: "", now: MONDAY("10:40") }).text).not.toContain("Ansehen:");
    const reminder = alarmMail("erinnerung", { ...dialerProblem, since: MONDAY("10:40").toISOString() }, { appUrl: null, now: MONDAY("12:41") });
    expect(reminder.subject.startsWith("Erinnerung: ")).toBe(true); expect(reminder.text).toContain("Besteht seit Mo., 28.12., 10:40 Uhr."); expect(reminder.text).toContain("Nächste Erinnerung in 2 Stunden");
    const clear = alarmMail("entwarnung", { ...dialerProblem, since: MONDAY("10:40").toISOString() }, { appUrl: null, now: MONDAY("11:12") });
    expect(clear.subject).toBe("Entwarnung: Gespräche vom Dialer kommen wieder an – Tanesco Leads");
    expect(clear.text).toContain("bestand von Mo., 28.12., 10:40 Uhr bis 11:12 Uhr.");
    expect(alarmMail("test", ALARM_TEST_PROBLEM, { appUrl: null, now: MONDAY("11:00") }).subject).toBe("Testalarm: Testalarm – so sieht ein Alarm aus – Tanesco Leads");
    expect(alarmMail("alarm", { ...interfaceProblem, title: "<b>x</b>" }, { appUrl: null, now: MONDAY("11:00") }).html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("Version 564 – Alarm: eingebaut", () => {
  it("Datenbank: drei neue Spalten (leer bei allen Mandanten), Journal 161", () => {
    const migration = read("../drizzle/0161_alarm.sql");
    expect(migration).toContain("ALTER TABLE `tenantSettings` ADD `alarm` json NULL;"); expect(migration).toContain("ADD `alarmState` json NULL;"); expect(migration).toContain("ADD `alarmCheckedAt` timestamp NULL;");
    expect(migration).not.toMatch(/UPDATE|INSERT|DEFAULT/i);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 161)).toMatchObject({ tag: "0161_alarm" });
    expect(read("../drizzle/schema.ts")).toMatch(/alarm: json\("alarm"\), alarmState: json\("alarmState"\), alarmCheckedAt: timestamp\("alarmCheckedAt"\)/);
  });
  it("Zugriff: nur Inhaber und Admins (keine Käufer, Lieferanten, Qualitätskontrolle oder Agenten); Zeitplaner startet mit dem Server", () => {
    const routers = read("./routers.ts");
    const set = (name: string) => routers.split("\n").find((line) => line.startsWith(`const ${name} = new Set([`)) ?? "";
    expect(set("INTERNAL_QUERIES")).toContain('"alarmSettings"'); expect(set("ADMIN_ONLY_QUERIES")).toContain('"alarmSettings"');
    for (const name of ["saveAlarmSettings", "sendTestAlarm", "runAlarmCheck"]) expect(set("ADMIN_ONLY_MUTATIONS")).toContain(`"${name}"`);
    expect(read("../shared/quality-role.ts")).not.toContain("Alarm"); expect(read("../shared/agent-role.ts")).not.toContain("Alarm");
    expect(read("./_core/index.ts")).toContain('import("../alarm").then((module) => module.startAlarmScheduler())');
    const server = read("./alarm.ts");
    expect(server).not.toMatch(/\.(update|insert|delete)\((leads|callRecords|leadDeliveries|orders)\)/); // der Alarm schaut nur
    expect(server).not.toMatch(/phone|firstName|lastName|transcript|recording/i); // keine Lead- oder Gesprächsdaten
  });
  it("Einstellungen → Alarm, Glocke „Alarm“, Hilfe", () => {
    expect(SETTING_GROUPS.find((group) => group.label === "Leads & Auslieferung")?.items).toContain("Alarm");
    expect(SETTING_INFO.Alarm).toBe("Eine E-Mail, wenn etwas stockt: kein Gespräch vom Dialer, ein Käufer lehnt alles ab oder die KI kann nicht bewerten.");
    expect(settingFromAddress("Alarm")).toBe("Alarm");
    expect(ACTIVITY_KINDS).toContain("alarm"); expect(ACTIVITY_LABEL.alarm).toEqual({ one: "Alarm", many: "Alarme" });
    expect(read("../client/src/components/ActivityBell.tsx")).toContain("alarm: Siren");
    expect(helpAnswer("Bekomme ich einen Alarm, wenn der Dialer stockt?")).toContain("Seit Version 564 gibt es einen Alarm");
    expect(helpAnswer("Wie richte ich die Alarmanlage bei Aroundhome ein?")).not.toContain("Version 564");
    expect(helpAnswer("Wo finde ich die Einstellungen?")).toContain("„Alarm“");
  });
  it("Farben: der Block „Version 564“ nutzt nur Farben der Bausteine", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ─────────────────────────── Version 564"));
    expect(block.length).toBeGreaterThan(500); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
