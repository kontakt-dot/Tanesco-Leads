/**
 * v519 – Vorlage „GoHighLevel“ (Wunsch vom 16.12., 18:35: „ich will jetzt Hyper Energie verknüpfen“; Plan vom 14.12.).
 * Je Lead: Kontakt suchen (Dublette?) → Kontakt anlegen → Karte in der Pipeline → Notiz. „Verbindung prüfen“ lädt Pipelines und Felder.
 * Rückweg: /api/reclaim erkennt den Testlead („TEST-…“). Alle Namen, Nummern und Schlüssel hier sind erfunden.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { buildEndpointBody, leadTemplateValues } from "./outbound-templates";
import { buyerPushItem } from "../shared/buyer-pull";
import { GHL, GHL_DEFAULT, GHL_TEMPLATE, ghlAnswerLookup, ghlConfigOf, ghlContactBody, ghlLeadNumberField, ghlMissing, ghlNoteText, ghlOpportunityBody, ghlReclaimBlock, ghlStatusText, ghlSuggestField, ghlTemplateWith, isGhlTemplate } from "../shared/gohighlevel";
import { checkGhlConnection, ghlBase, sendToGhl } from "./gohighlevel";
import { encryptJson, sendToEndpoint } from "./outbound-endpoints";
import { isPartnerDuplicate } from "../shared/partner-duplicate";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const category = { name: "Photovoltaik", shortcode: "PV" };
const lead = (metadata: Record<string, unknown>, id = 812, publicId = "HY7Q2M") => ({ id, publicId, firstName: "Jonas", lastName: "Beispiel", email: "jonas@beispiel.invalid", phone: "0171 2345678", postcode: "64283", city: "Darmstadt", country: "DE", metadata, createdAt: new Date("2026-12-16T08:00:00Z") });
const values = (extra: Record<string, unknown> = {}) => leadTemplateValues(lead({ salutation: "Herr", street: "Rheinstraße 12a", pv_stromverbrauch: "4500", dachart: "Satteldach", hausart: "Einfamilienhaus", recording: "https://aufnahme.invalid/1.mp3", agent: "Agent Beta", optInToken: "geheim-opt", ...extra }), category, { unit_price: "45.00", order_number: "ORD-TEST" });
const config = (patch: Record<string, unknown> = {}) => ghlConfigOf(ghlTemplateWith(null, { location_id: "loc_hyper_test", pipeline_id: "pl_1", stage_id: "st_neu", lead_number_field: "cf_nr", fields: { stromverbrauch: "cf_strom", dachart: "cf_dach" }, ...patch }))!;
const template = (patch: Record<string, unknown> = {}) => ghlTemplateWith(null, { location_id: "loc_hyper_test", pipeline_id: "pl_1", stage_id: "st_neu", lead_number_field: "cf_nr", fields: { stromverbrauch: "cf_strom" }, ...patch });

type Call = { method: string; url: string; headers: Record<string, string>; body: any };
/** nachgestelltes GoHighLevel: Antworten je Pfad, jeder Aufruf wird gemerkt */
function fakeGhl(answers: Partial<Record<"search" | "contact" | "card" | "note" | "location" | "pipelines" | "fields", { status: number; body: unknown }>>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const url = String(input); const method = init.method ?? "GET";
    calls.push({ method, url, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
    const key = url.includes("/contacts/search/duplicate") ? "search" : /\/contacts\/[^/]+\/notes$/.test(url) ? "note" : url.endsWith("/contacts/") ? "contact" : url.endsWith("/opportunities/") ? "card" : url.includes("/opportunities/pipelines") ? "pipelines" : url.includes("/customFields") ? "fields" : "location";
    const answer = answers[key] ?? { status: 200, body: {} };
    return new Response(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const headers = { "content-type": "application/json", accept: "application/json", authorization: "Bearer pit-test-0000" };
const endpoint = (patch: Record<string, unknown> = {}) => ({ url: GHL.base, bodyTemplate: template(), ...patch });

describe("v519 Vorlage GoHighLevel – Einstellungen und was rausgeht", () => {
  it("Einstellungen stehen als JSON in der Vorlage – nichts davon ist geheim; andere Vorlagen sind keine GoHighLevel-Vorlage", () => {
    expect(ghlConfigOf(GHL_TEMPLATE)).toEqual(GHL_DEFAULT);
    expect(GHL_DEFAULT).toMatchObject({ tags: ["Tanesco"], dublette_pruefen: true, notiz: true });
    expect(isGhlTemplate(GHL_TEMPLATE)).toBe(true);
    for (const other of ["", null, "{{lead_wie_beim_abholen}}", '{"first_name":"{{first_name}}"}', '{"vorlage":"aroundhome"}', "{gohighlevel"]) expect(isGhlTemplate(other as string | null), String(other)).toBe(false);
    const changed = ghlTemplateWith(GHL_TEMPLATE, { location_id: "loc_1", tags: ["Tanesco", "PV"] });
    expect(ghlConfigOf(changed)).toMatchObject({ vorlage: "gohighlevel", location_id: "loc_1", tags: ["Tanesco", "PV"] });
    expect(ghlMissing(GHL_DEFAULT, false)).toEqual(["Location-ID", "Schlüssel", "Pipeline und Phase"]);
    expect(ghlMissing(config(), true)).toEqual([]);
    expect(GHL.scopes).toEqual(["contacts.readonly", "contacts.write", "opportunities.readonly", "opportunities.write", "locations.readonly", "locations/customFields.readonly"]);
  });

  it("Kontakt: Name, Telefon international, E-Mail, Anschrift, Quelle, Tags, Lead-Nummer und zugeordnete Angaben – nie Aufnahme, Agent, Einwilligung", () => {
    const item = buildEndpointBody({ bodyTemplate: template(), omitAutoFields: true, valueMappings: [] }, values()).payload as ReturnType<typeof buyerPushItem>;
    const body = ghlContactBody(item, config());
    expect(body).toMatchObject({ locationId: "loc_hyper_test", firstName: "Jonas", lastName: "Beispiel", name: "Jonas Beispiel", email: "jonas@beispiel.invalid", phone: "+491712345678", address1: "Rheinstraße 12a", postalCode: "64283", city: "Darmstadt", country: "DE", source: "Tanesco Leads", tags: ["Tanesco", "Photovoltaik"] });
    // „pv_stromverbrauch“ vom Dialer passt zur Zuordnung „stromverbrauch“
    expect(body.customFields).toEqual([{ id: "cf_nr", fieldValue: "812" }, { id: "cf_strom", fieldValue: "4500" }, { id: "cf_dach", fieldValue: "Satteldach" }]);
    expect(JSON.stringify(body)).not.toMatch(/aufnahme\.invalid|Agent Beta|geheim-opt|recording/);
    // leere Angaben gehen gar nicht erst raus; ohne zugeordnete Felder kein „customFields“
    const bare = ghlContactBody({ ...item, email: "", answers: {} }, config({ lead_number_field: "", fields: {} }));
    expect(bare).not.toHaveProperty("email"); expect(bare).not.toHaveProperty("customFields");
  });

  it("Testlead: Tag „Test“, Lead-Nummer „TEST-…“; Karte mit Titel, Phase und Preis; Notiz mit allen Angaben", () => {
    const test = buyerPushItem(leadTemplateValues(lead({ test: true, dachart: "Flachdach" }, 0, "TEST-AB12CD"), category, { test: true, unit_price: "0.00" }));
    const body = ghlContactBody(test, config());
    expect(body.tags).toEqual(["Tanesco", "Photovoltaik", "Test"]);
    expect(body.customFields).toEqual([{ id: "cf_nr", fieldValue: "TEST-AB12CD" }, { id: "cf_dach", fieldValue: "Flachdach" }]);
    expect(ghlOpportunityBody("c_1", test, config())).toEqual({ pipelineId: "pl_1", locationId: "loc_hyper_test", name: "TEST – Jonas Beispiel – Photovoltaik", pipelineStageId: "st_neu", status: "open", contactId: "c_1" });
    const real = buyerPushItem(values());
    expect(ghlOpportunityBody("c_2", real, config())).toMatchObject({ name: "Jonas Beispiel – Photovoltaik", monetaryValue: 45 });
    const note = ghlNoteText(real);
    expect(note).toContain("Tanesco Lead-Nummer: 812"); expect(note).toContain("Kategorie: Photovoltaik"); expect(note).toContain("dachart: Satteldach");
    expect(note).not.toMatch(/aufnahme\.invalid|Agent Beta|geheim-opt/);
    expect(ghlNoteText(test)).toMatch(/^TESTLEAD – bitte nicht bearbeiten/);
  });

  it("Vorschläge: Felder mit gleichem Namen, das Feld „Tanesco Lead Nummer“; Angaben mit Vorsilbe der Sparte", () => {
    const fields = [{ id: "a", name: "Strom-Verbrauch", fieldKey: "contact.strom_verbrauch" }, { id: "b", name: "Dachart", fieldKey: "contact.dachart" }, { id: "c", name: "Tanesco Lead Nummer", fieldKey: "contact.tanesco_lead_nummer" }, { id: "d", name: "Größe der Fläche", fieldKey: "contact.flaeche" }];
    expect(ghlSuggestField("Stromverbrauch", fields)?.id).toBe("a"); // „Strom-Verbrauch“ = „Stromverbrauch“
    expect(ghlSuggestField("pv_strom_verbrauch", fields)?.id).toBe("a");
    expect(ghlSuggestField("Hausart", fields)).toBeNull();
    expect(ghlSuggestField("PV Dachart", fields)?.id).toBe("b");
    expect(ghlSuggestField("groesse der flaeche", fields)?.id).toBe("d");
    expect(ghlLeadNumberField(fields)?.id).toBe("c");
    expect(ghlLeadNumberField(fields.slice(0, 2))).toBeNull();
    // so bei Hyper angelegt (16.12.): „T Lead Nummer“, Key „t_lead_nummer“ – ein Feld „Lead Nummer“ (z. B. von Leadfy) wird nie vorgeschlagen
    const hyper = [{ id: "x", name: "Lead Nummer", fieldKey: "contact.lead_nummer" }, { id: "y", name: "Leadfy Lead ID", fieldKey: "contact.leadfy_lead_id" }, { id: "t", name: "T Lead Nummer", fieldKey: "contact.t_lead_nummer" }];
    expect(ghlLeadNumberField(hyper)?.id).toBe("t");
    expect(ghlLeadNumberField(hyper.slice(0, 2))).toBeNull();
    expect(ghlLeadNumberField([{ id: "k", name: "Nummer bei uns", fieldKey: "contact.t_lead_nummer" }])?.id).toBe("k");
    expect(JSON.parse(ghlReclaimBlock("https://x.example", "contact.t_lead_nummer").body).lead_number).toBe("{{contact.t_lead_nummer}}");
    const lookup = ghlAnswerLookup({ pv_stromverbrauch: "4500", "Dach-Art": "Walmdach", leer: "" });
    expect(lookup("stromverbrauch")).toBe("4500"); expect(lookup("dachart")).toBe("Walmdach"); expect(lookup("leer")).toBe(""); expect(lookup("fehlt")).toBe("");
  });

  it("Block für den Rückweg: unsere Adresse, Kopfzeilen ohne echten Schlüssel, Lead-Nummer aus dem Feld am Kontakt", () => {
    const block = ghlReclaimBlock("https://tanesco.example/", "contact.tanesco_lead_nummer");
    expect(block.url).toBe("https://tanesco.example/api/reclaim");
    expect(block.headers).toEqual(["Content-Type: application/json", "Authorization: Bearer <Token aus „Abholen per Schnittstelle“, beginnt mit fxb_>"]);
    expect(JSON.parse(block.body)).toEqual({ reason: "duplikat", lead_number: "{{contact.tanesco_lead_nummer}}", comment: "Dublette laut Käufer" });
    expect(JSON.parse(ghlReclaimBlock("https://x.example", "eigenes_feld").body).lead_number).toBe("{{contact.eigenes_feld}}");
    expect(JSON.parse(ghlReclaimBlock("https://x.example", null).body).lead_number).toBe("{{contact.tanesco_lead_nummer}}");
  });

  it("Fehlertexte in Worten – und keiner sieht aus wie eine Dublette (sonst wäre jede Absage kostenlos)", () => {
    expect(ghlStatusText(401, "kontakt")).toContain("Schlüssel"); expect(ghlStatusText(403, "suche")).toContain("Rechte");
    expect(ghlStatusText(404, "location")).toContain("Location-ID"); expect(ghlStatusText(429, "kontakt")).toContain("zu viele Anfragen");
    expect(ghlStatusText(503, "karte")).toContain("Störung"); expect(ghlStatusText(422, "karte")).toContain("Pipeline und Phase");
    for (const status of [400, 401, 403, 404, 422, 429, 500]) for (const step of ["zugang", "location", "pipelines", "felder", "suche", "kontakt", "karte", "notiz"] as const) expect(isPartnerDuplicate(status, ghlStatusText(status, step)), `${status} ${step}`).toBe(false);
  });
});

describe("v519 Senden an GoHighLevel", () => {
  beforeAll(() => { process.env.JWT_SECRET = process.env.JWT_SECRET || "ghl-test-secret"; });
  it("neuer Kontakt: suchen → anlegen → Karte → Notiz; Schlüssel und Version in den Kopfzeilen; Nummer des Kontakts als Nummer beim Käufer", async () => {
    const ghl = fakeGhl({ search: { status: 200, body: { contact: null } }, contact: { status: 201, body: { contact: { id: "c_neu" } } }, card: { status: 201, body: { opportunity: { id: "o_1" } } }, note: { status: 201, body: { note: { id: "n_1" } } } });
    const result = await sendToGhl(endpoint(), buyerPushItem(values()), headers, ghl.fetchImpl);
    expect(result).toMatchObject({ ok: true, status: 201, partnerReference: "c_neu" });
    expect(result.notice).toBeUndefined();
    expect(ghl.calls.map((call) => `${call.method} ${call.url.replace(GHL.base, "")}`)).toEqual([
      "GET /contacts/search/duplicate?locationId=loc_hyper_test&email=jonas%40beispiel.invalid&number=%2B491712345678",
      "POST /contacts/", "POST /opportunities/", "POST /contacts/c_neu/notes",
    ]);
    for (const call of ghl.calls) expect(call.headers).toMatchObject({ authorization: "Bearer pit-test-0000", version: "2021-07-28", accept: "application/json", "content-type": "application/json" });
    expect(ghl.calls[2].body).toMatchObject({ pipelineId: "pl_1", pipelineStageId: "st_neu", contactId: "c_neu", status: "open" });
    expect(JSON.parse(result.body)).toEqual({ contact: { id: "c_neu" }, steps: [{ step: "suche", status: 200, ok: true }, { step: "kontakt", status: 201, ok: true }, { step: "karte", status: 201, ok: true }, { step: "notiz", status: 201, ok: true }] });
    expect(JSON.parse(result.requestBody)).toMatchObject({ firstName: "Jonas", phone: "+491712345678" });
    expect(JSON.stringify(ghl.calls)).not.toMatch(/aufnahme\.invalid|Agent Beta|geheim-opt/);
  });

  it("Kontakt gibt es schon → 409 und nichts angelegt (Dublette, kostenlos); ohne Suche geht es gleich ans Anlegen", async () => {
    const ghl = fakeGhl({ search: { status: 200, body: { contact: { id: "c_alt" }, matchingField: "email" } } });
    const result = await sendToGhl(endpoint(), buyerPushItem(values()), headers, ghl.fetchImpl);
    expect(result).toMatchObject({ ok: false, status: 409, partnerReference: null });
    expect(isPartnerDuplicate(result.status, result.body)).toBe(true);
    expect(JSON.parse(result.body)).toMatchObject({ duplicate: true, contactId: "c_alt" });
    expect(ghl.calls).toHaveLength(1);
    const without = fakeGhl({ contact: { status: 201, body: { contact: { id: "c_2" } } } });
    const sent = await sendToGhl(endpoint({ bodyTemplate: template({ dublette_pruefen: false, notiz: false }) }), buyerPushItem(values()), headers, without.fetchImpl);
    expect(sent.ok).toBe(true); expect(without.calls.map((call) => call.method + " " + call.url.replace(GHL.base, ""))).toEqual(["POST /contacts/", "POST /opportunities/"]);
  });

  it("Karte klappt nicht → Lead trotzdem geliefert, mit Hinweis fürs Lead-Log; Fehler beim Anlegen → Status von GoHighLevel", async () => {
    const card = fakeGhl({ search: { status: 200, body: { contact: null } }, contact: { status: 201, body: { contact: { id: "c_3" } } }, card: { status: 422, body: { message: "pipelineStageId invalid" } }, note: { status: 201, body: {} } });
    const result = await sendToGhl(endpoint(), buyerPushItem(values()), headers, card.fetchImpl);
    expect(result.ok).toBe(true); expect(result.notice).toContain("Karte in der Pipeline fehlt (HTTP 422)"); expect(result.notice).toContain("von Hand");
    expect(isPartnerDuplicate(200, result.notice)).toBe(false);
    const refused = fakeGhl({ search: { status: 200, body: { contact: null } }, contact: { status: 422, body: { message: "phone must be valid" } } });
    const failed = await sendToGhl(endpoint(), buyerPushItem(values()), headers, refused.fetchImpl);
    expect(failed).toMatchObject({ ok: false, status: 422 }); expect(JSON.parse(failed.body).error).toBe("GoHighLevel hat mit HTTP 422 geantwortet.");
    expect(isPartnerDuplicate(failed.status, failed.body)).toBe(false);
    // GoHighLevel lehnt einen doppelten Kontakt selbst ab → das ist eine Dublette
    const own = fakeGhl({ search: { status: 200, body: { contact: null } }, contact: { status: 400, body: { message: "This location does not allow duplicated contacts.", meta: { contactId: "c_x" } } } });
    const twice = await sendToGhl(endpoint(), buyerPushItem(values()), headers, own.fetchImpl);
    expect(isPartnerDuplicate(twice.status, twice.body)).toBe(true);
  });

  it("falscher Schlüssel → 401 vor dem Anlegen; fehlende Einstellungen → 422 und nichts gesendet", async () => {
    const denied = fakeGhl({ search: { status: 401, body: { message: "Invalid JWT" } } });
    const result = await sendToGhl(endpoint(), buyerPushItem(values()), headers, denied.fetchImpl);
    expect(result).toMatchObject({ ok: false, status: 401 }); expect(JSON.parse(result.body).error).toContain("Schlüssel"); expect(denied.calls).toHaveLength(1);
    const none = fakeGhl({});
    const missing = await sendToGhl(endpoint({ bodyTemplate: GHL_TEMPLATE }), buyerPushItem(values()), { ...headers, authorization: "" }, none.fetchImpl);
    expect(missing).toMatchObject({ ok: false, status: 422, error: "Für GoHighLevel fehlt: Location-ID, Schlüssel, Pipeline und Phase – nicht gesendet" }); expect(none.calls).toHaveLength(0);
  });

  it("über sendToEndpoint: die gespeicherte Kopfzeile „Authorization“ geht mit; Adresse ohne „/contacts/“", async () => {
    expect(ghlBase("https://services.leadconnectorhq.com/contacts/")).toBe(GHL.base); expect(ghlBase("")).toBe(GHL.base); expect(ghlBase("https://ghl-stub.example/")).toBe("https://ghl-stub.example");
    const ghl = fakeGhl({ search: { status: 200, body: { contact: null } }, contact: { status: 201, body: { contact: { id: "c_ep" } } }, card: { status: 201, body: {} }, note: { status: 201, body: {} } });
    const row = { id: 99519, url: "https://services.leadconnectorhq.com/contacts/", method: "POST", headersEncrypted: encryptJson([{ name: "Authorization", value: "Bearer pit-test-0000" }]), authEnabled: false, authConfigEncrypted: null, bodyTemplate: template(), omitAutoFields: true, valueMappings: [{ field: "dachart", ourValue: "Satteldach", customerCode: "Sattel" }] } as unknown as Parameters<typeof sendToEndpoint>[0];
    const result = await sendToEndpoint(row, values(), { fetchImpl: ghl.fetchImpl });
    expect(result).toMatchObject({ ok: true, status: 201, partnerReference: "c_ep", endpointId: 99519 });
    expect(ghl.calls[0].headers.authorization).toBe("Bearer pit-test-0000");
    expect(ghl.calls[0].url.startsWith(`${GHL.base}/contacts/search/duplicate?`)).toBe(true);
    expect(ghl.calls[1].body.customFields).toEqual([{ id: "cf_nr", fieldValue: "812" }, { id: "cf_strom", fieldValue: "4500" }]);
    expect(ghl.calls[3].body.body).toContain("dachart: Sattel"); // Werte-Mapping gilt auch hier
  });
});

describe("v519 Verbindung prüfen", () => {
  it("lädt Name des Sub-Accounts, Pipelines mit Phasen und die Felder am Kontakt – es wird nichts angelegt", async () => {
    const ghl = fakeGhl({ location: { status: 200, body: { location: { id: "loc_hyper_test", name: "Hyper Test" } } }, pipelines: { status: 200, body: { pipelines: [{ id: "pl_1", name: "Lead Eingang", stages: [{ id: "st_neu", name: "Neu" }, { id: "st_dub", name: "Dublette" }] }, { id: "", name: "kaputt" }] } }, fields: { status: 200, body: { customFields: [{ id: "cf_nr", name: "Tanesco Lead Nummer", fieldKey: "contact.tanesco_lead_nummer", dataType: "TEXT", model: "contact" }, { id: "cf_opp", name: "Nur Karte", fieldKey: "opportunity.x", model: "opportunity" }] } } });
    const result = await checkGhlConnection(endpoint(), headers, ghl.fetchImpl);
    expect(result).toEqual({ ok: true, status: 200, problem: null, location: { id: "loc_hyper_test", name: "Hyper Test" }, pipelines: [{ id: "pl_1", name: "Lead Eingang", stages: [{ id: "st_neu", name: "Neu" }, { id: "st_dub", name: "Dublette" }] }], fields: [{ id: "cf_nr", name: "Tanesco Lead Nummer", fieldKey: "contact.tanesco_lead_nummer", dataType: "TEXT" }] });
    expect(ghl.calls.every((call) => call.method === "GET")).toBe(true);
    expect(ghl.calls.map((call) => call.url.replace(GHL.base, ""))).toEqual(["/locations/loc_hyper_test", "/opportunities/pipelines?locationId=loc_hyper_test", "/locations/loc_hyper_test/customFields?model=contact"]);
  });

  it("sagt in Worten, was fehlt oder nicht passt", async () => {
    expect((await checkGhlConnection(endpoint({ bodyTemplate: GHL_TEMPLATE }), headers, fakeGhl({}).fetchImpl)).problem).toContain("Location-ID fehlt");
    expect((await checkGhlConnection(endpoint(), { ...headers, authorization: "" }, fakeGhl({}).fetchImpl)).problem).toContain("Schlüssel fehlt");
    expect((await checkGhlConnection(endpoint(), headers, fakeGhl({ location: { status: 401, body: {} } }).fetchImpl))).toMatchObject({ ok: false, status: 401 });
    expect((await checkGhlConnection(endpoint(), headers, fakeGhl({ location: { status: 400, body: {} } }).fetchImpl)).problem).toContain("Location-ID passt nicht");
    expect((await checkGhlConnection(endpoint(), headers, fakeGhl({ location: { status: 200, body: { location: { name: "X" } } }, pipelines: { status: 403, body: {} } }).fetchImpl)).problem).toContain("Rechte");
    expect((await checkGhlConnection(endpoint({ bodyTemplate: "{}" }), headers, fakeGhl({}).fetchImpl)).problem).toContain("keine Schnittstelle mit der Vorlage GoHighLevel");
    const broken = (async () => { throw new Error("getaddrinfo ENOTFOUND"); }) as unknown as typeof fetch;
    expect((await checkGhlConnection(endpoint(), headers, broken)).problem).toContain("nicht erreichbar");
  });
});

describe("v519 Anbindung im Programm", () => {
  it("Server: Testlead und „Verbindung prüfen“ mit dem gespeicherten Stand; Rückweg erkennt den Testlead", () => {
    const routers = read("./routers.ts"); expect(routers).toContain("checkGhlEndpoint: leadopsProcedure.input(z.object({ membershipId: z.number().int().positive(), id: z.number().int().positive() }))");
    const admin = read("./integration-admin.ts");
    expect(admin).toContain('partner: ghl ? ("gohighlevel" as const) : null');
    expect(admin).toContain("export async function checkGhlEndpoint(");
    expect(admin).toContain('await assertNoOwnPassword(db, actorUserIds, headerSecrets(pairs, endpoint.bodyTemplate), "senden");');
    const outbound = read("./outbound-endpoints.ts");
    expect(outbound).toContain("if (isGhlTemplate(endpoint.bodyTemplate)) {");
    expect(outbound).toContain("if (result.ok && result.notice) await db.insert(leadStatusEvents)");
    const api = read("./publicApi.ts");
    expect(api).toContain("Testlead erkannt – der Rückweg klappt. Es wurde nichts gespeichert und nichts berechnet.");
  });

  it("Oberfläche: Knopf „Vorlage GoHighLevel“, eigener Kasten, Testlead mit Rückfrage", () => {
    const tab = read("../client/src/components/IntegrationTab.tsx");
    expect(tab).toContain('onClick={applyGhl}>Vorlage GoHighLevel</Button>');
    expect(tab).toContain("{ghl && <GhlEndpoint ");
    expect(tab).toContain('savedGhl ? (test.isPending ? "Sendet den Testlead …" : "Testlead senden")');
    const panel = read("../client/src/components/GhlEndpoint.tsx");
    expect(panel).toContain("trpc.leadops.checkGhlEndpoint.useMutation");
    expect(panel).toContain("Nie dabei: Aufnahme, Gespräch, Agent und Einwilligung.");
    expect(panel).toContain("Rückweg für Dubletten");
    // Wunsch vom 16.12., 19:00 (Hyper: nur Dubletten, innerhalb eines Tages) – der Kasten zeigt Frist und erlaubte Gründe des Käufers
    expect(panel).toContain("trpc.leadops.getMemberDetail.useQuery({ membershipId }, { retry: false })");
    expect(panel).toContain("Später gemeldete oder andere Gründe lehnt die Software ab.");
    // „Rückmeldung des Käufers“: bei GoHighLevel kein Vorschlag, sondern ein Hinweis; nach dem Speichern einer Schnittstelle neu geladen
    const feedback = read("../client/src/components/BuyerFeedback.tsx");
    expect(feedback).toContain('const ghlBuyer = data.suggested === "gohighlevel";');
    expect(feedback).toContain("Hier musst du dafür nichts einrichten.");
    expect(tab).toContain("utils.leadops.getBuyerFeedback.invalidate({ membershipId })");
  });

  it("Hilfe erklärt das Anbinden von GoHighLevel", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "gohighlevel-519")!;
    expect(topic.answer).toContain("seit Version 519"); expect(topic.answer).toContain("Vorlage GoHighLevel"); expect(topic.answer).toContain("Nie dabei: Aufnahme, Gespräch, Agent, Einwilligung");
    for (const said of ["Ich will jetzt Hyper Energie verknüpfen, was genau tun?", "Wo finde ich die Location-ID?", "Wie richte ich die Private Integration ein?", "GoHighLevel Custom Webhook für Dubletten"]) expect(topic.keys.test(said), said).toBe(true);
    expect(helpAnswer("Wie binden wir Hyper über GoHighLevel an?")).toContain("seit Version 519");
    expect(topic.answer).not.toMatch(/pit-[a-z0-9]{6,}|fxb_[a-z0-9]{6,}/i);
  });
});
