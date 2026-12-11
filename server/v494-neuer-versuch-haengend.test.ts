import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WORK_DAYS_DEFAULT, insideWorkHours, isWorkDay, nextWorkStart, readWorkHours, retryStamp, workHoursText } from "../shared/work-hours";
import { TECH_RETRY_DAYS, TECH_RETRY_MINUTES, capacityRetryNote, capacityRetryOf, retryInfoOf, techRetryOf, techRetryUntil } from "../shared/delivery-retry";
import { HOLD_EXPLAINED, holdReasonOf } from "../shared/lead-hold";
import { leadJourney } from "../shared/lead-journey";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 494 (Wünsche vom 11.12.2026). Alle Namen und Zahlen sind erfunden.
 *  - „Keine Verbindung zum Empfänger“ (ohne Nein des Käufers): alle 2½ Stunden noch einmal, höchstens 2 Tage – dann „Hängend“. Nichts rückwirkend.
 *  - „Gerade kein Platz“ außerhalb der Arbeitszeit des Kunden: einmal am nächsten Arbeitstag zu Beginn der Arbeitszeit (je Auslieferung einstellbar).
 *  - „Was heißt hier dieses ‚Hängend‘?“: der Grund unter dem Status, im Weg des Leads und über der Liste; unter dem Käufer „abgelehnt · Zeit“.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v494.“), die Oberfläche im Vorschau-Test v494.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const berlin = (iso: string) => new Date(iso); // Zeitpunkte unten als UTC – im Dezember ist Berlin UTC+1

describe("v494 – Arbeitszeit des Kunden", () => {
  it("ohne Angabe Mo–Fr 08:00–18:00; Eigenes wird gelesen, Unbrauchbares fällt auf den Standard zurück", () => {
    expect(readWorkHours(null)).toEqual({ days: WORK_DAYS_DEFAULT, from: "08:00", to: "18:00", custom: false });
    expect(readWorkHours({ minAgeDays: 3 })).toMatchObject({ days: WORK_DAYS_DEFAULT, custom: false });
    expect(readWorkHours({ workDays: ["Samstag", "Montag", "Quatsch"], workFrom: "09:00", workTo: "17:00" })).toEqual({ days: ["Montag", "Samstag"], from: "09:00", to: "17:00", custom: true });
    expect(readWorkHours({ workFrom: "19:00", workTo: "08:00" })).toMatchObject({ from: "08:00", to: "18:00" }); // Ende vor Beginn
    expect(readWorkHours({ workFrom: "8 Uhr", workTo: "25:00" })).toMatchObject({ from: "08:00", to: "18:00" });
    expect(isWorkDay("Mittwoch")).toBe(true); expect(isWorkDay("Mi")).toBe(false);
  });
  it("in der Arbeitszeit oder nicht (deutsche Zeit); der nächste Beginn liegt genau auf der Anfangszeit", () => {
    const standard = readWorkHours(null);
    expect(insideWorkHours(berlin("2026-12-11T21:30:00Z"), standard)).toBe(false); // Freitag 22:30
    expect(insideWorkHours(berlin("2026-12-14T08:00:00Z"), standard)).toBe(true); // Montag 09:00
    expect(insideWorkHours(berlin("2026-12-14T17:00:00Z"), standard)).toBe(false); // Montag 18:00 – Feierabend
    expect(insideWorkHours(berlin("2026-12-12T09:00:00Z"), standard)).toBe(false); // Samstag 10:00
    expect(nextWorkStart(berlin("2026-12-11T21:30:00Z"), standard).toISOString()).toBe("2026-12-14T07:00:00.000Z"); // Fr 22:30 → Mo 08:00
    expect(nextWorkStart(berlin("2026-12-11T21:37:00Z"), standard).toISOString()).toBe("2026-12-14T07:00:00.000Z"); // nicht 08:07
    expect(nextWorkStart(berlin("2026-12-15T05:10:00Z"), standard).toISOString()).toBe("2026-12-15T07:00:00.000Z"); // Di 06:10 → Di 08:00
    const saturday = readWorkHours({ workDays: ["Samstag"], workFrom: "09:00", workTo: "12:00" });
    expect(nextWorkStart(berlin("2026-12-11T21:30:00Z"), saturday).toISOString()).toBe("2026-12-12T08:00:00.000Z"); // Sa 09:00
    const inside = berlin("2026-12-14T08:00:00Z"); expect(nextWorkStart(inside, standard)).toBe(inside);
  });
  it("in Worten: „Mo–Fr 08:00–18:00“, „Mo, Mi, Fr 09:00–17:00“ und „Mo, 14.12., 08:00“", () => {
    expect(workHoursText(readWorkHours(null))).toBe("Mo–Fr 08:00–18:00");
    expect(workHoursText({ days: ["Freitag", "Montag", "Mittwoch"], from: "09:00", to: "17:00" })).toBe("Mo, Mi, Fr 09:00–17:00");
    expect(workHoursText({ days: ["Samstag", "Sonntag"], from: "10:00", to: "14:00" })).toBe("Sa, So 10:00–14:00");
    expect(retryStamp("2026-12-14T07:00:00Z")).toBe("Mo, 14.12., 08:00");
  });
});

describe("v494 – neuer Versuch", () => {
  const plan = { kind: "platz", orderId: 7, at: "2026-12-14T07:00:00.000Z", refusedAt: "2026-12-11T21:30:00.000Z", buyerName: "Beispielkäufer GmbH", hours: "Mo–Fr 08:00–18:00", done: null };
  it("„gerade kein Platz“ außerhalb der Arbeitszeit: der Plan gilt einmal, nur für seine Auslieferung und solange der Lead „PrePing abgelehnt“ ist", () => {
    expect(capacityRetryOf({ metadata: { deliveryRetry: plan } }, 7)).toMatchObject({ orderId: 7, at: plan.at });
    expect(capacityRetryOf({ metadata: { deliveryRetry: plan } }, 8)).toBeNull();
    expect(capacityRetryOf({ metadata: { deliveryRetry: { ...plan, done: "2026-12-14T07:00:00.000Z" } } }, 7)).toBeNull();
    expect(capacityRetryOf({ metadata: { deliveryRetry: { ...plan, at: "kein Datum" } } }, 7)).toBeNull();
    expect(capacityRetryOf({ metadata: null }, 7)).toBeNull();
    expect(retryInfoOf({ assignedOrderId: 7, deliveryRetry: plan }, "vorab_abgelehnt")).toEqual({ kind: "platz", short: "neuer Versuch Mo, 14.12., 08:00", long: "Beispielkäufer GmbH hatte gerade keinen Platz – außerhalb seiner Arbeitszeit (Mo–Fr 08:00–18:00). Die Software versucht es Mo, 14.12., 08:00 Uhr noch einmal, einmal." });
    expect(retryInfoOf({ assignedOrderId: 7, deliveryRetry: plan }, "zugewiesen")).toBeNull(); // schon von Hand ausgeliefert
    expect(capacityRetryNote({ at: plan.at, buyerName: "", hours: "Mo–Fr 08:00–18:00" })).toMatch(/^Der Käufer hatte gerade keinen Platz/);
  });
  it("ohne Nein des Käufers: alle 2½ Stunden, höchstens 2 Tage – nur mit Vermerk am Lead (nichts rückwirkend)", () => {
    expect(TECH_RETRY_MINUTES).toBe(150); expect(TECH_RETRY_DAYS).toBe(2);
    const stamp = { orderId: 7, since: "2026-12-12T10:00:00.000Z" };
    expect(techRetryOf({ techRetry: stamp }, 7)).toEqual(stamp); expect(techRetryOf({ techRetry: stamp }, null)).toEqual(stamp);
    expect(techRetryOf({ techRetry: stamp }, 8)).toBeNull(); expect(techRetryOf({ techRetry: { orderId: 7, since: "gestern" } }, 7)).toBeNull(); expect(techRetryOf({}, 7)).toBeNull();
    expect(techRetryUntil(stamp).toISOString()).toBe("2026-12-14T10:00:00.000Z");
    const info = retryInfoOf({ assignedOrderId: 7, techRetry: stamp }, "genehmigt")!;
    expect(info).toMatchObject({ kind: "technik", short: "neuer Versuch alle 2½ Std." });
    expect(info.long).toContain("bis Mo, 14.12., 11:00 Uhr"); expect(info.long).toContain("der Käufer hat nicht Nein gesagt");
    expect(retryInfoOf({ assignedOrderId: 7, techRetry: stamp }, "hängend")).toBeNull();
    expect(retryInfoOf({ assignedOrderId: 7, techRetry: stamp }, "zugewiesen")).toBeNull();
    expect(retryInfoOf({ techRetry: stamp }, "genehmigt")).toBeNull(); // hängt an keiner Auslieferung mehr
    expect(retryInfoOf({ assignedOrderId: 9, techRetry: stamp }, "genehmigt")).toBeNull(); // andere Auslieferung
    // gespeicherte Zeitpunkte können als Datum ankommen (die Vorschau liest sie so ein) – es bleibt derselbe Plan
    expect(retryInfoOf({ assignedOrderId: 7, techRetry: { orderId: 7, since: new Date(stamp.since) } }, "genehmigt")).toMatchObject({ kind: "technik" });
    expect(techRetryOf({ techRetry: { orderId: 7, since: new Date(stamp.since) } }, 7)).toEqual(stamp);
    expect(capacityRetryOf({ metadata: { deliveryRetry: { kind: "platz", orderId: 7, at: new Date("2026-12-14T07:00:00.000Z"), done: null } } }, 7)).toMatchObject({ at: "2026-12-14T07:00:00.000Z", done: null });
    expect(capacityRetryOf({ metadata: { deliveryRetry: { kind: "platz", orderId: 7, at: new Date("2026-12-14T07:00:00.000Z"), done: new Date("2026-12-14T07:01:00.000Z") } } }, 7)).toBeNull();
  });
  it("Zeitplaner und Auslieferung: der Vermerk entsteht nur beim ersten Fehlschlag; alte Leads laufen nach der alten Regel zu Ende", () => {
    const scheduler = read("./delivery-scheduler.ts"); const pipeline = read("./lead-pipeline.ts");
    expect(scheduler).toContain("const tech = techRetryOf(lead.metadata, orderId);");
    expect(scheduler).toContain("if (now.getTime() - lastFailure.getTime() < TECH_RETRY_MINUTES * 60_000)");
    expect(scheduler).toContain("seit ${TECH_RETRY_DAYS} Tagen nicht angekommen");
    expect(scheduler).toContain("if (attempts.length >= MAX_ATTEMPTS)"); // die alte Regel bleibt für ältere Leads
    expect(scheduler).not.toContain("TECH_RETRY_FROM");
    expect(scheduler).toContain("!insideWorkHours(now, readWorkHours(config.advancedFilters))");
    expect(pipeline).toContain("kam schon vorher nicht an → alte Regel");
    expect(pipeline).toMatch(/else if \(!untouched && \(restoredStatus === "genehmigt" \|\| restoredStatus === "neu"\)\) await noteTechRetry\(/);
    expect(pipeline).toContain('if (restoredStatus === "vorab_abgelehnt") await planCapacityRetry(');
    expect(pipeline).toContain('=== "kein_partner"');
  });
});

describe("v494 – „Hängend“ mit Grund", () => {
  it("der Grund aus dem Vermerk – kurz für die Liste, lang zum Drüberfahren", () => {
    expect(holdReasonOf("Auslieferung B-1001 nach 3 Versuchen aufgegeben – bitte manuell prüfen.")).toMatchObject({ kind: "auslieferung", short: "3× nicht angekommen" });
    const days = holdReasonOf("Auslieferung B-1001: seit 2 Tagen nicht angekommen (19 Versuche) – bitte manuell prüfen.");
    expect(days).toMatchObject({ kind: "auslieferung", short: "2 Tage nicht angekommen" }); expect(days.long).toContain("(19-mal)");
    expect(holdReasonOf("Automatisierung: Nur Eigentümer")).toMatchObject({ kind: "regel", short: "Regel: prüfen" });
    expect(holdReasonOf("Auslieferung ohne Abnehmer: Beispielkäufer GmbH: Kontingent voll")).toMatchObject({ kind: "kein_kaeufer", short: "kein Käufer nahm ihn" });
    expect(holdReasonOf("Gespräch zur Prüfung – bitte anhören")).toMatchObject({ kind: "gespraech", short: "Gespräch prüfen" });
    expect(holdReasonOf(null)).toMatchObject({ kind: "sonst", short: "bitte ansehen" });
    expect(HOLD_EXPLAINED).toMatch(/^„Hängend“ heißt: Der Lead kommt allein nicht weiter/);
  });
  it("Weg des Leads: „Hängend“ vor der letzten Absage, ein neuer Versuch steht dabei, „Nicht angekommen“ statt „Abgelehnt“ ohne Nein", () => {
    const base = { createdAt: "2026-12-12T08:00:00Z", supplierName: "Beispiel-Lieferant", call: null, claims: [] };
    const refused = { buyerName: "Beispielkäufer GmbH", result: "abgelehnt", unitPrice: "0.00", occurredAt: "2026-12-12T09:00:00Z", skipReason: null };
    const step = (input: Parameters<typeof leadJourney>[0]) => leadJourney(input, new Date("2026-12-12T12:00:00Z")).find((item) => item.key === "auslieferung")!;
    expect(step({ ...base, status: "hängend", deliveries: [refused], hold: { short: "3× nicht angekommen", long: "…" } })).toMatchObject({ title: "Hängend", detail: "3× nicht angekommen · zuletzt Beispielkäufer GmbH – bitte selbst entscheiden", state: "warn" });
    expect(step({ ...base, status: "hängend", deliveries: [], hold: null })).toMatchObject({ title: "Hängend", detail: "kommt allein nicht weiter – bitte selbst entscheiden" });
    expect(step({ ...base, status: "genehmigt", deliveries: [refused], retry: { kind: "technik", short: "neuer Versuch alle 2½ Std." } })).toMatchObject({ title: "Nicht angekommen", detail: "Beispielkäufer GmbH · neuer Versuch alle 2½ Std.", state: "current" });
    expect(step({ ...base, status: "vorab_abgelehnt", deliveries: [{ ...refused, skipReason: "Kontingent voll" }], retry: { kind: "platz", short: "neuer Versuch Mo, 14.12., 08:00" } })).toMatchObject({ title: "PrePing abgelehnt", detail: "Beispielkäufer GmbH: Kontingent voll · neuer Versuch Mo, 14.12., 08:00", state: "current" });
    expect(step({ ...base, status: "vorab_abgelehnt", deliveries: [refused] })).toMatchObject({ title: "PrePing abgelehnt", state: "fail" });
  });
  it("Oberfläche: Grund unter dem Status, Hinweis über dem Reiter „Hängend“, „abgelehnt · Zeit“ unter dem Käufer, Arbeitszeit in der Auslieferung", () => {
    const table = read("../client/src/components/LeadTable.tsx"); const leads = read("../client/src/components/LiveLeads.tsx");
    const order = read("../client/src/components/OrderWorkspace.tsx"); const errors = read("../client/src/components/ApiErrorsWorkspace.tsx"); const routers = read("./routers.ts");
    expect(table).toContain('<small className="lt-status-why" title={lead.holdReason.long}>{lead.holdReason.short}</small>');
    expect(table).toContain('<small className="lt-status-why is-retry" title={lead.retry.long}>{lead.retry.short}</small>');
    expect(table).toContain("const NOT_ARRIVED");
    expect(leads).toContain("lt-hold-note"); expect(leads).toContain("HOLD_EXPLAINED");
    expect(order).toContain('aria-label="Arbeitstage des Kunden"'); expect(order).toContain("Arbeitszeit des Kunden");
    expect(order).toContain("workDays: form.workDays.filter(isWorkDay), workFrom: form.workFrom, workTo: form.workTo");
    expect(errors).toContain('className="af-retry"');
    expect(routers.match(/retry: retryInfoOf\(lead\.metadata, lead\.status\)/g)).toHaveLength(2);
    expect(routers).toContain('workDays: z.array(z.enum(["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"])).min(1).max(7).optional()');
    const css = read("../client/src/bausteine.css");
    for (const name of [".lt-status-why", ".lt-hold-note", ".of-work", ".af .af-retry"]) expect(css, name).toContain(name);
    expect(css).toContain("html:not(.dark) .lt-two small.lt-missed.is-nein{color:#b91c1c}"); expect(css).toContain("html.dark .lt-two small.lt-missed.is-nein{color:#c4b5fd}");
    expect(read("./call-qa.ts")).toContain("alle 2½ Stunden, höchstens 2 Tage lang (v494)");
  });
  it("Hilfe: „Hängend“, neuer Versuch und Arbeitszeit", () => {
    expect(helpAnswer("Was heißt Hängend bei den Leads?")).toContain("„Hängend“ heißt: Der Lead kommt allein nicht weiter");
    expect(helpAnswer("Warum hängt der Lead fest?")).toContain("„3× nicht angekommen“");
    expect(helpAnswer("Wird bei keine Verbindung zum Empfänger automatisch noch mal gesendet?")).toContain("alle 2½ Stunden noch einmal an dieselbe Auslieferung, höchstens 2 Tage lang");
    expect(helpAnswer("Wo stelle ich die Arbeitszeit des Kunden ein?")).toContain("„Arbeitszeit des Kunden“ (Tage und von–bis)");
    expect(helpAnswer("Schickt die Software nach einem Nein noch einmal von selbst?")).toContain("Nach einem Nein nicht noch einmal (seit Version 473)");
  });
});
