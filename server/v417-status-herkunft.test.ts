import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { duplicateOriginNotes, duplicateOriginText, isDuplicateSignal, mayHaveArrived, needsDuplicateOrigin, recipientName, SWITCHED_NOTE, type OriginEndpoint, type OriginEvent, type OriginLead } from "../shared/duplicate-origin";
import { helpAnswer } from "../shared/help-knowledge";
import { WATTFOX, WATTFOX_TEMPLATE } from "../shared/wattfox";
import { buildLeadAuditLog } from "./lead-audit-assembly";

/**
 * Version 417 (Wünsche vom 01.12.):
 *  1. „Bei <Käufer> kann weg – und entfern es auch bei PrePing abgelehnt“: In der Leads-Tabelle steht unter dem Status nichts mehr
 *     (bis v416 „bei <Käufer>“ unter „Dublette“ und „Dublette · <Käufer>“ unter anderen Status) – nur noch das Etikett.
 *  2. „Nein, daran lag es nicht“ (die andere Software liefert nicht von selbst an Wattfox): Woher kennt Wattfox den Kunden dann?
 *     Im Lead-Log steht jetzt bei jeder Dubletten-Antwort, ob wir den Kunden vorher selbst an denselben Empfänger geschickt haben –
 *     dieser Lead oder ein anderer mit derselben E-Mail oder Telefonnummer. Sonst kennt der Empfänger ihn von woanders.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v417.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v417.test.tsx).
 * Alle Namen, Nummern und Adressen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const DUP = '{"status":"error","error":"4032: Sorry, we already know this lead"}';
const wattfoxWp: OriginEndpoint = { id: 1, url: WATTFOX.leadsUrl, bodyTemplate: WATTFOX_TEMPLATE };
const wattfoxPv: OriginEndpoint = { id: 2, url: WATTFOX.leadsUrl, bodyTemplate: WATTFOX_TEMPLATE };
const crm: OriginEndpoint = { id: 3, url: "https://api.crm-beispiel.de/leads", bodyTemplate: null };
const endpoints = [wattfoxWp, wattfoxPv, crm];
const lead: OriginLead = { id: 10, publicId: "L-NEU1", email: "erika.muster@beispiel.de", phone: "0761 1234567" };
const twin: OriginLead = { id: 11, publicId: "L-ALT1", email: "andere.adresse@beispiel.de", phone: "+49 (0)761 123 45 67" }; // dieselbe Nummer, andere Schreibweise
const mailTwin: OriginLead = { id: 12, publicId: "L-ALT2", email: " Erika.Muster@Beispiel.de ", phone: null };
const stranger: OriginLead = { id: 13, publicId: "L-FREMD", email: "jemand@beispiel.de", phone: "0761 7654321" };
const at = (iso: string) => new Date(iso);
const event = (values: Partial<OriginEvent>): OriginEvent => ({ leadId: lead.id, endpointId: wattfoxWp.id, eventType: "abgelehnt", responseStatus: 400, responseBody: DUP, occurredAt: at("2026-12-01T17:58:00Z"), ...values });
const notesFor = (events: OriginEvent[], notes: Array<{ occurredAt: Date; note: string | null }> = [], leads: OriginLead[] = [lead, twin, mailTwin, stranger]) => duplicateOriginNotes({ lead, leads, endpoints, events, notes });

describe("Version 417 – unter dem Status steht nichts mehr", () => {
  it("nur das Etikett – auch bei „PrePing abgelehnt“ und anderen Status", () => {
    const table = read("../client/src/components/LeadTable.tsx");
    expect(table).toContain('const status = statusStyle(lead.status); const pill = <span className="lt-pill-status" style={tint(status.color)}><i aria-hidden="true" />{status.label}</span>;');
    expect(table).toContain("return note ? <span className=\"lt-status-two\">{pill}{note}</span> : pill;"); // v494: nur der Grund bei „Hängend“ oder ein neuer Versuch – kein Käufername
    expect(table).not.toContain("partnerDuplicateOf"); expect(table).not.toContain("shortBuyerName"); expect(table).not.toContain("lt-dup");
    const css = read("../client/src/bausteine.css"); expect(css).not.toContain(".lt-dup"); expect(css).not.toContain(".lt-status-stack");
    const shared = read("../shared/partner-duplicate.ts"); expect(shared).not.toContain("export function shortBuyerName"); expect(shared).not.toContain("export function partnerDuplicateTitle");
    // die Breite der Spalte bleibt (das Etikett „PrePing abgelehnt“ braucht sie)
    expect(read("../client/src/lib/leadColumns.ts")).toContain('track: "minmax(138px,.8fr)"');
  });
});

describe("Version 417 – Woher kennt der Empfänger den Kunden?", () => {
  it("von uns nie gesendet → „von woanders“", () => {
    const notes = notesFor([event({})]);
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe("Woher Wattfox den Kunden kennt");
    expect(notes[0].detail).toBe("Von uns hat Wattfox diesen Kunden vorher nicht bekommen – auch nicht über einen anderen Lead mit derselben E-Mail oder Telefonnummer. Wattfox kennt ihn also von woanders, zum Beispiel von einem anderen Anbieter oder aus einer eigenen Anfrage des Kunden.");
    expect(notes[0].at.getTime()).toBe(at("2026-12-01T17:58:00Z").getTime() + 1); // steht im Lead-Log gleich über der Antwort
  });

  it("ein anderer Lead mit derselben Telefonnummer (andere Schreibweise) ging vorher an Wattfox – auch über die andere Kategorie", () => {
    const earlier = event({ leadId: twin.id, endpointId: wattfoxPv.id, eventType: "geliefert", responseStatus: 200, responseBody: '{"wf_leadid":4711}', occurredAt: at("2026-11-20T09:05:00Z") });
    const [note] = notesFor([earlier, event({})]);
    expect(note.detail).toBe("Von uns ging dieser Kunde schon vorher an Wattfox: am 20.11.2026 um 10:05 mit Lead L-ALT1 (gleiche Telefonnummer, angenommen). Daher kennt Wattfox ihn.");
  });

  it("dieselbe E-Mail (Groß-/Kleinschreibung egal), dieser Lead selbst, ohne klare Antwort", () => {
    const viaMail = event({ leadId: mailTwin.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: at("2026-12-01T08:00:00Z") });
    expect(notesFor([viaMail, event({})])[0].detail).toContain("mit Lead L-ALT2 (gleiche E-Mail, angenommen)");
    const silent = event({ eventType: "abgelehnt", responseStatus: null, responseBody: "fetch failed", occurredAt: at("2026-12-01T17:50:00Z") });
    expect(notesFor([silent, event({})])[0].detail).toBe("Von uns ging dieser Kunde schon vorher an Wattfox: am 01.12.2026 um 18:50 mit diesem Lead (ohne klare Antwort – kann trotzdem angekommen sein). Wahrscheinlich kam er dabei schon an – daher kennt Wattfox ihn.");
    const outage = event({ responseStatus: 503, responseBody: "Service unavailable", occurredAt: at("2026-12-01T17:40:00Z") });
    expect(notesFor([outage, event({})])[0].detail).toContain("mit diesem Lead (ohne klare Antwort");
  });

  it("zählt nicht: abgelehnte Versuche, andere Empfänger, fremde Kunden, spätere Sendungen", () => {
    const refused = event({ responseStatus: 400, responseBody: '{"status":"error","error":"4013: Invalid option \\"Ja\\" for field hz_gasanschluss"}', occurredAt: at("2026-12-01T17:57:00Z") });
    const notSent = event({ responseStatus: 422, responseBody: '{"error":"Für Wattfox fehlt: E-Mail – nicht gesendet"}', occurredAt: at("2026-12-01T17:56:00Z") });
    const otherBuyer = event({ endpointId: crm.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: at("2026-12-01T10:00:00Z") });
    const otherCustomer = event({ leadId: stranger.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: at("2026-12-01T10:00:00Z") });
    const later = event({ leadId: twin.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: at("2026-12-01T18:30:00Z") });
    const [note] = notesFor([refused, notSent, otherBuyer, otherCustomer, later, event({})]);
    expect(note.detail.startsWith("Von uns hat Wattfox diesen Kunden vorher nicht bekommen")).toBe(true);
    expect(mayHaveArrived({ eventType: "abgelehnt", responseStatus: 400 })).toBe(false); expect(mayHaveArrived({ eventType: "geliefert", responseStatus: 200 })).toBe(true); expect(mayHaveArrived({ eventType: "abgelehnt", responseStatus: null })).toBe(true);
  });

  it("zwei Übergaben in derselben Sekunde: die Nummer der Übergabe entscheidet, was vorher war", () => {
    const sameSecond = at("2026-12-01T17:58:00Z");
    const first = event({ id: 501, leadId: twin.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: sameSecond });
    const refusal = event({ id: 502, occurredAt: sameSecond });
    expect(notesFor([refusal, first])[0].detail).toContain("mit Lead L-ALT1 (gleiche Telefonnummer, angenommen)");
    const afterwards = event({ id: 503, leadId: twin.id, eventType: "geliefert", responseStatus: 200, responseBody: "{}", occurredAt: sameSecond });
    expect(notesFor([refusal, afterwards])[0].detail.startsWith("Von uns hat Wattfox diesen Kunden vorher nicht bekommen")).toBe(true);
    expect(read("./duplicate-origin.ts")).toContain("db.select({ id: integrationEvents.id, leadId: integrationEvents.leadId,");
  });

  it("Wattfox kannte den Kunden nur für Photovoltaik – der Lead ging als Heizung raus: auch dann steht da, woher", () => {
    const swapped = event({ eventType: "geliefert", responseStatus: 200, responseBody: '{"wf_leadid":4712}', occurredAt: at("2026-12-01T17:58:00Z") });
    const note = { occurredAt: at("2026-12-01T17:58:01Z"), note: `${SWITCHED_NOTE}Photovoltaik – noch einmal als Heizung (Wärmepumpe) mit Photovoltaik als Zusatzinteresse gesendet: angenommen.` };
    expect(isDuplicateSignal(swapped, [note])).toBe(true);
    expect(notesFor([swapped], [note])).toHaveLength(1);
    expect(isDuplicateSignal(swapped, [{ ...note, occurredAt: at("2026-12-01T19:00:00Z") }])).toBe(false); // ein Vermerk zu einer anderen Übergabe
  });

  it("keine Dublette → kein Hinweis; dieselbe Antwort mehrmals → einmal; andere Empfänger heißen nach ihrer Adresse", () => {
    expect(notesFor([event({ eventType: "geliefert", responseStatus: 200, responseBody: "{}" })])).toEqual([]);
    expect(needsDuplicateOrigin([event({ responseBody: '{"error":"Postleitzahl außerhalb des Liefergebiets"}' })], [])).toBe(false);
    expect(notesFor([event({ occurredAt: at("2026-12-01T17:00:00Z") }), event({ occurredAt: at("2026-12-01T17:10:00Z") }), event({})])).toHaveLength(1);
    expect(recipientName(crm)).toBe("api.crm-beispiel.de"); expect(recipientName(wattfoxWp)).toBe("Wattfox");
    expect(notesFor([event({ endpointId: crm.id, responseStatus: 409, responseBody: "Lead existiert bereits" })])[0].title).toBe("Woher api.crm-beispiel.de den Kunden kennt");
  });

  it("mehr als drei frühere Sendungen: die drei neuesten, dann „und … weitere Male“; ohne E-Mail und Telefon nur dieser Lead", () => {
    const many = [1, 2, 3, 4, 5].map((day) => ({ at: new Date(Date.UTC(2026, 10, day, 9)), sameLead: false, publicId: `L-${day}`, match: "Telefonnummer" as const, ok: true }));
    expect(duplicateOriginText("Wattfox", many)).toContain("und 2 weitere Male. Daher kennt Wattfox ihn.");
    expect(duplicateOriginText("Wattfox", [], false)).toBe("Von uns hat Wattfox diesen Lead vorher nicht bekommen. Wattfox kennt ihn also von woanders, zum Beispiel von einem anderen Anbieter oder aus einer eigenen Anfrage des Kunden.");
  });

  it("steht im Lead-Log gleich über der Dubletten-Antwort", () => {
    const log = buildLeadAuditLog({ lead: { id: 10, categoryId: 1, status: "dublette", createdAt: at("2026-12-01T17:00:00Z") }, deliveries: [], claimRows: [], claimEventRows: [], statusRows: [], automationRows: [],
      integrationRows: [{ occurredAt: at("2026-12-01T17:58:00Z"), eventType: "abgelehnt", integrationName: null, externalReference: "L-NEU1", responseStatus: 400, responseBody: DUP }],
      originNotes: notesFor([event({})]).map((note) => ({ ...note })) });
    expect(log.map((item) => item.title)).toEqual(["Woher Wattfox den Kunden kennt", "API-Übergabe abgelehnt", "Lead im System erfasst"]);
  });

  it("Server und Vorschau: nur Anzeige, nur intern", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("const originNotes = partnerScopeOf(tenant) ? [] : await duplicateOriginForLead(db, tenant.id, lead, integrationRows.map((row) => ({ ...row, leadId: lead.id })), statusRows)");
    expect(routers).toContain("endpointId: integrationEvents.endpointId }).from(integrationEvents).leftJoin(partnerIntegrations");
    const server = read("./duplicate-origin.ts"); expect(server).toContain("if (!needsDuplicateOrigin(ownEvents, notes)) return [];"); expect(server).not.toMatch(/\.insert\(|\.update\(/);
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("const originNotes = needsDuplicateOrigin(ownOrigin, leadNotes) ? duplicateOriginNotes(");
  });

  it("die Hilfe erklärt es", () => {
    const answer = helpAnswer("Woher kennt Wattfox den Kunden bei einer Dublette?");
    expect(answer).toContain("Woher kennt Wattfox den Kunden? (seit Version 417)"); expect(answer).toContain("Von uns hat Wattfox diesen Kunden vorher nicht bekommen");
    expect(helpAnswer("Was bedeutet der Lead-Status PrePing abgelehnt in der Leads-Liste?")).toContain("seit Version 417 steht unter dem Status nichts mehr");
  });
});
