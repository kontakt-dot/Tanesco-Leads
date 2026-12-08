import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME, AROUNDHOME_TEMPLATE, AROUNDHOME_TEST_EMAIL, AROUNDHOME_TEST_NOTE, aroundhomeTemplateOptions, aroundhomeTemplateWith, aroundhomeTestMessage, aroundhomeTestMissing, aroundhomeTestResult, aroundhomeTestTemplate } from "../shared/aroundhome";
import { endpointTestNote } from "../shared/endpoint-test";
import { helpAnswer } from "../shared/help-knowledge";
import { leadTemplateValues } from "./outbound-templates";
import { sendToEndpoint } from "./outbound-endpoints";

/**
 * v453 – Frage vom 08.12.: „Wie können wir Aroundhome einen Testlead senden?“ Aroundhome hat keine Testumgebung – ein Testlead landet dort echt.
 * Deshalb: nur von Hand, mit dem Haken „mit Aroundhome abgesprochen“, mit Kontaktdaten von Hand und markiert (Sub-ID „TEST-…“, Notiz).
 * Alle Namen, Nummern und IDs sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const contact = (change: Record<string, string> = {}) => ({ salutation: "Frau", firstName: "Erika", lastName: "Beispiel", phone: "0171 2345678", postcode: "10115", city: "Berlin", street: "Musterweg 4", ...change }); // seit v454 ohne E-Mail – die ist immer test@aroundhome.de

describe("v453: Testlead an Aroundhome – Vorlage, Pflichtangaben, Antwort", () => {
  it("nimmt die gespeicherte Vorlage und markiert den Testlead: Sub-ID = Nummer des Testleads, Notiz", () => {
    const saved = aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", product_id: "586", subid: "eigene-{{lead_id}}" });
    const test = aroundhomeTestTemplate(saved);
    expect(aroundhomeTemplateOptions(test)).toMatchObject({ partner_id: "98765", product_id: "586", subid: "{{lead_id}}", note: AROUNDHOME_TEST_NOTE });
    expect(AROUNDHOME_TEST_NOTE).toBe("TESTLEAD – bitte nicht an Fachbetriebe weitergeben (mit Aroundhome abgesprochen).");
    // Test-Projekt-ID (falls Aroundhome eine gibt) geht vor – nur Ziffern
    expect(aroundhomeTemplateOptions(aroundhomeTestTemplate(saved, " 55-555 "))?.partner_id).toBe("55555");
    expect(aroundhomeTemplateOptions(aroundhomeTestTemplate(saved, ""))?.partner_id).toBe("98765");
    // die gespeicherte Vorlage selbst bleibt, wie sie ist
    expect(aroundhomeTemplateOptions(saved)).toMatchObject({ subid: "eigene-{{lead_id}}", note: "" });
  });
  it("Pflichtangaben wie bei Aroundhome: Vor- und Nachname, Telefon, PLZ – die E-Mail ist seit v454 immer test@aroundhome.de", () => {
    expect(AROUNDHOME_TEST_EMAIL).toBe("test@aroundhome.de");
    expect(aroundhomeTestMissing(contact())).toEqual([]);
    expect(aroundhomeTestMissing(contact({ firstName: " ", lastName: "", phone: "0171", postcode: "651" }))).toEqual(["Vorname", "Nachname", "Telefon", "PLZ"]);
    expect(aroundhomeTestMissing(contact({ postcode: "1010", city: "", street: "" }))).toEqual([]); // Österreich/Schweiz: 4 Ziffern; Ort und Straße freiwillig
  });
  it("Antwort lesbar: Nummer bei Aroundhome – Ablehnung mit Code heißt trotzdem: Verbindung klappt", () => {
    expect(aroundhomeTestResult(200, '{"uuid":"8e1f0c3a9b7d4e2f8a6c5b4d3e2f1a0b"}')).toEqual({ ok: true, connected: true, reference: "8e1f0c3a9b7d4e2f8a6c5b4d3e2f1a0b", text: "Angekommen: Aroundhome hat die Anfrage angelegt – Nummer 8e1f0c3a9b7d4e2f8a6c5b4d3e2f1a0b." });
    expect(aroundhomeTestResult(201, "")).toMatchObject({ ok: true, reference: null, text: "Angekommen: Aroundhome hat den Testlead angenommen." });
    const known = aroundhomeTestResult(422, '{"code":5,"error":"customer already exists"}');
    expect(known).toMatchObject({ ok: false, connected: true, reference: null });
    expect(known.text).toBe("Aroundhome hat den Testlead abgelehnt: Kunde schon bei Aroundhome (Dublette) (Code 5). Die Verbindung klappt – Aroundhome hat die Anfrage gelesen.");
    expect(aroundhomeTestResult(401, '{"error":"unauthorized"}')).toMatchObject({ ok: false, connected: false });
    expect(aroundhomeTestResult(401, "").text).toContain("Projekt-ID nicht angenommen");
    expect(aroundhomeTestResult(400, "kaputt")).toMatchObject({ ok: false, connected: true, text: "Aroundhome hat die Anfrage gelesen, aber nicht angenommen (HTTP 400): kaputt." });
    expect(aroundhomeTestResult(undefined, "getaddrinfo ENOTFOUND")).toMatchObject({ ok: false, connected: false, text: "Aroundhome war nicht erreichbar: getaddrinfo ENOTFOUND." });
    expect(aroundhomeTestResult(500, "")).toMatchObject({ ok: false, connected: false, text: "Unerwartete Antwort von Aroundhome (HTTP 500)." });
  });
  it("Text für Slack: Nummer und Sub-ID, damit Aroundhome den Testlead herausnimmt", () => {
    expect(aroundhomeTestMessage("8e1f0c3a", "TEST-AB12CD")).toBe("Unser Testlead ist raus – Nummer bei euch: 8e1f0c3a, Sub-ID TEST-AB12CD, E-Mail test@aroundhome.de. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!");
    expect(aroundhomeTestMessage(null, "TEST-AB12CD")).toBe("Unser Testlead ist raus, Sub-ID TEST-AB12CD, E-Mail test@aroundhome.de. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!");
  });
});

describe("v453: Testlead geht denselben Weg wie ein echter Lead", () => {
  const endpoint = (template: string) => ({ id: 99453, url: AROUNDHOME.inquiriesUrl, method: "POST", headersEncrypted: null, authEnabled: false, authConfigEncrypted: null, bodyTemplate: template, omitAutoFields: true, valueMappings: [] }) as unknown as Parameters<typeof sendToEndpoint>[0];
  const values = (change: Record<string, string> = {}) => { const c = contact(change); return leadTemplateValues({ id: 0, publicId: "TEST-AB12CD", firstName: c.firstName, lastName: c.lastName, email: AROUNDHOME_TEST_EMAIL /* wie am Server */, phone: c.phone, postcode: c.postcode, city: c.city, country: "DE", metadata: { salutation: c.salutation, street: c.street, test: true }, createdAt: new Date() }, { name: "Wärmepumpe", shortcode: "WP" }, { test: true }); };
  it("sendet markiert: Sub-ID TEST-…, Notiz, eigene Kontaktdaten, Produkt aus der Kategorie, Test-Projekt-ID", async () => {
    const calls: Array<{ url: string; body: string }> = [];
    const fetchImpl = (async (url: string, init: { body: string }) => { calls.push({ url, body: init.body }); return new Response(JSON.stringify({ uuid: "8e1f0c3a9b7d4e2f8a6c5b4d3e2f1a0b" }), { status: 200 }); }) as unknown as typeof fetch;
    const saved = aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765" });
    const sent = await sendToEndpoint(endpoint(aroundhomeTestTemplate(saved, "55555")), values(), { fetchImpl });
    expect(sent.ok).toBe(true); expect(sent.partnerReference).toBe("8e1f0c3a9b7d4e2f8a6c5b4d3e2f1a0b");
    expect(calls).toHaveLength(1); expect(calls[0].url).toBe("https://coop-partners.aroundhome.de/api/v2/inquiries");
    const sentBody = JSON.parse(calls[0].body) as { inquiry: { note: string } }; expect(sentBody.inquiry.note).toMatch(/^TESTLEAD – bitte nicht an Fachbetriebe weitergeben \(mit Aroundhome abgesprochen\)\.\nQuelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: \d{2}\.\d{2}\.\d{4}$/); // seit v455 mit Quelle und Datum
    expect({ inquiry: { ...sentBody.inquiry, note: AROUNDHOME_TEST_NOTE } }).toEqual({ inquiry: { partner_id: 55555, product: { id: 586 }, contact: { first_name: "Erika", last_name: "Beispiel", email: "test@aroundhome.de", mobile: "+491712345678", zip_code: "10115", address: "Musterweg 4", city: "Berlin", gender: false, country_code: "DE" }, tracking: { subid: "TEST-AB12CD", origin_url: "https://hauskompass.org/", cross_selling: false, door_to_door: false }, note: AROUNDHOME_TEST_NOTE, language_code: "de", questions: { "b700de9006f9013567cb3ca82a146178": ["e6cf7950b32c013598023ca82a146178"] } /* seit v455: künftige Heizung „Wärmepumpe“ aus der Lead-Kategorie */ } });
  });
  it("fehlt die Projekt-ID, geht nichts raus", async () => {
    let called = 0;
    const fetchImpl = (async () => { called += 1; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const held = await sendToEndpoint(endpoint(aroundhomeTestTemplate(AROUNDHOME_TEMPLATE)), values(), { fetchImpl });
    expect(held.ok).toBe(false); expect(held.error).toBe("Für Aroundhome fehlt: Projekt-ID (partner_id) in der Vorlage – nicht gesendet"); expect(called).toBe(0);
  });
});

describe("v453: nur nach Absprache – Server, Zugriff, Oberfläche, Hilfe", () => {
  it("Server: Haken Pflicht, nur Aroundhome-Vorlage, Pflichtangaben vor dem Senden, kein Lead bei uns", () => {
    const server = read("./integration-admin.ts");
    const body = server.slice(server.indexOf("export async function sendAroundhomeTestLead"), server.indexOf("export async function listEndpointTestTargets"));
    expect(body).toContain('if (input.agreed !== true) throw new Error("Erst mit Aroundhome absprechen und den Haken setzen');
    expect(body.indexOf("input.agreed !== true")).toBeLessThan(body.indexOf("sendToEndpoint("));
    expect(body.indexOf("aroundhomeTestMissing(input.contact)")).toBeLessThan(body.indexOf("sendToEndpoint("));
    expect(body).toContain("if (!aroundhomeTemplateOptions(endpoint.bodyTemplate)) throw new Error");
    expect(body).toContain("const template = aroundhomeTestTemplate(endpoint.bodyTemplate, input.testPartnerId);"); expect(body).toContain("sendToEndpoint({ ...endpoint, bodyTemplate: template }, values,"); // seit v457 in zwei Schritten (Produkt für die Beispiel-Angaben)
    expect(body).toContain("email: AROUNDHOME_TEST_EMAIL"); // v454: so mit Aroundhome abgesprochen
    expect(body).not.toMatch(/insert\(leads\)|integrationEvents|deliveries/); // bei uns entsteht kein Lead, keine Zustellung
  });
  it("Router: Haken muss wahr sein, nur Inhaber und Admins", () => {
    const routers = read("./routers.ts");
    expect(routers).toMatch(/sendAroundhomeTestLead: leadopsProcedure\.input\(z\.object\(\{ membershipId: z\.number\(\)\.int\(\)\.positive\(\), id: z\.number\(\)\.int\(\)\.positive\(\), agreed: z\.literal\(true\)/);
    expect(routers).toMatch(/const ADMIN_ONLY_MUTATIONS = new Set\(\[[^\]]*"sendAroundhomeTestLead"/);
  });
  it("Oberfläche: Knopf nur bei gespeicherter Aroundhome-Vorlage, Haken nach dem Senden wieder aus", () => {
    const tab = read("../client/src/components/IntegrationTab.tsx");
    expect(tab).toContain('{savedAroundhome && <Button variant="outline" size="sm" className="ig-ah-open"');
    expect(tab).toContain("{savedAroundhome && aroundhomeTest && <AroundhomeTestLead");
    const panel = read("../client/src/components/AroundhomeTestLead.tsx");
    expect(panel).toContain("onSuccess: (data) => { setResult(data); setAgreed(false);");
    expect(panel).toContain("const blocked = unsaved || noPartner || missing.length > 0 || !agreed || send.isPending;");
    expect(panel).toContain("Mit Aroundhome abgesprochen – sie nehmen den Testlead heraus.");
  });
  it("Hilfe und „Testlead senden“ unter Leads zeigen den Weg", () => {
    const answer = helpAnswer("Wie können wir Aroundhome einen Testlead senden?");
    expect(answer.startsWith("Testlead an Aroundhome (seit Version 453)")).toBe(true);
    expect(answer).toContain("Mit Aroundhome abgesprochen");
    expect(helpAnswer("Hat Aroundhome eine Test-Projekt-ID?")).toContain("Test-Projekt-ID");
    expect(endpointTestNote("aroundhome")).toContain("„Testlead an Aroundhome“");
    expect(helpAnswer("Wo trage ich die Projekt-ID für Aroundhome ein?")).toContain("Vorlage Aroundhome"); // wie bisher
  });
});
