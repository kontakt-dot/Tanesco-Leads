import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_MIRROR, AROUNDHOME_PRESET, CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, presetByKey, presetForCampaign, presetMatchingName } from "../shared/call-qa-presets";
import { trainingCampaignList, trainingCovers, trainingScopeText } from "../shared/call-training";
import { AROUNDHOME, AROUNDHOME_TEMPLATE, aroundhomeAccessCheckBody, aroundhomeAccessResult, aroundhomePayload, aroundhomeProduct, aroundhomeRejection, aroundhomeTemplateOptions, aroundhomeTemplateWith, isAroundhomeTemplate } from "../shared/aroundhome";
import { keepSavedHeaders, presentHeaders, SAVED_SECRET } from "../shared/credentials";
import { checkConsentText } from "../shared/opt-in";
import { endpointTestKind, endpointTestLabel, endpointTestNote } from "../shared/endpoint-test";
import { helpAnswer } from "../shared/help-knowledge";
import { buildEndpointBody, endpointNeeds, leadTemplateValues } from "./outbound-templates";
import { sendToEndpoint } from "./outbound-endpoints";

/**
 * v451 – Wünsche vom 08.12.: „Bau bei Gespräche eine neue Kampagne bzw. einen neuen Kunden ein – es geht um Aroundhome“, die Punkte dafür
 * (Umsetzung bis 6 Monate, einverstanden mit dem Anruf von Aroundhome, Vor-Ort-Termin, Eigentümer, „Woher haben Sie meine Daten?“, HausKompass genannt),
 * „wir müssen es trennen – bei der Einarbeitung will ich beide Kampagnen auswählen können oder nur eine“ und die Schnittstelle nach der Beschreibung
 * „Inquiry API“ von Aroundhome (Produkte: Solaranlagen 30, Heizung 586 – „Heizung ist Wärmepumpe“). Alle Namen, Nummern und IDs sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v451: Vorlage „Aroundhome“ für die Gespräche", () => {
  it("hat genau die gewünschten Punkte – mit den passenden Regeln", () => {
    // seit v452 neun, seit v459 elf Punkte (Tests v452-pruefen, v459-aroundhome-regeln) – die fünf aus v451 sind weiter dabei, mit denselben Regeln
    const rules = Object.fromEntries(AROUNDHOME_PRESET.questions.map((question) => [question.key, question.rule]));
    expect(rules).toMatchObject({ umsetzung_6_monate: "ko", anruf_aroundhome: "required", vor_ort_termin: "required", eigentuemer: "ko", hauskompass_genannt: "required" });
    const byKey = (key: string) => AROUNDHOME_PRESET.questions.find((question) => question.key === key)!;
    expect(byKey("anruf_aroundhome").label).toMatch(/Aroundhome telefonisch meldet – und ist der Kunde einverstanden/); // v459: mit dem Pflichtwort „telefonisch“
    expect(byKey("vor_ort_termin").label).toMatch(/Vor-Ort-Termin/);
    expect(byKey("eigentuemer").label).toMatch(/Eigentümer/);
    expect(byKey("hauskompass_genannt").hint).toMatch(/Haus Campus/); // ähnlich klingende Schreibweisen zählen wie bei HausKompass
    // „Woher haben Sie meine Daten?“ ist die eingebaute K.-o.-Frage (seit v433) – nicht doppelt in der Vorlage
    expect(AROUNDHOME_PRESET.questions.some((question) => /woher/i.test(question.label))).toBe(false);
    expect(AROUNDHOME_PRESET.questions.some((question) => question.key === "wp_kein_erdgas" || question.key === "interesse_produkt")).toBe(false);
  });
  it("Kriterien und Prüffragen sind dieselben Punkte – Gewichte zusammen 100, Längen passen in die Felder", () => {
    expect(AROUNDHOME_MIRROR.map(([question]) => question)).toEqual(AROUNDHOME_PRESET.questions.map((question) => question.key));
    expect(AROUNDHOME_MIRROR.map(([, criterion]) => criterion)).toEqual(AROUNDHOME_PRESET.criteria.map((criterion) => criterion.key));
    expect(AROUNDHOME_PRESET.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(100);
    for (const question of AROUNDHOME_PRESET.questions) { expect(question.label.length).toBeLessThanOrEqual(200); expect((question.hint ?? "").length).toBeLessThanOrEqual(500); }
    for (const criterion of AROUNDHOME_PRESET.criteria) { expect(criterion.key.length).toBeLessThanOrEqual(48); expect(criterion.label.length).toBeLessThanOrEqual(160); expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(AROUNDHOME_PRESET.instructions.length).toBeLessThanOrEqual(4000);
    expect(AROUNDHOME_PRESET.instructions).toMatch(/Around Home/); // Spracherkennung: getrennte Schreibweise zählt
    expect(new Set(CALL_QA_PRESETS.map((preset) => preset.key)).size).toBe(CALL_QA_PRESETS.length);
    expect(presetByKey("aroundhome-pv-wp")).toBe(AROUNDHOME_PRESET);
  });
  it("findet die Vorlage am Namen der Kampagne – Wattfox und HausKompass wie bisher", () => {
    expect(presetMatchingName("Aroundhome")?.key).toBe("aroundhome-pv-wp");
    expect(presetMatchingName("Around Home PV")?.key).toBe("aroundhome-pv-wp");
    expect(presetMatchingName("Wattfox PV und WP")?.key).toBe("wattfox-pv-wp");
    expect(presetMatchingName("PV Herbst")).toBeNull();
    expect(presetForCampaign("PV Herbst")).toBe(PV_HAUSKOMPASS_PRESET);
    expect(presetForCampaign("wattfox")).toBe(WATTFOX_PRESET);
    expect(AROUNDHOME_PRESET.campaignName).toBe("Aroundhome");
    expect(WATTFOX_PRESET.campaignName).toBeUndefined(); // Wattfox bleibt eine Vorlage für alles (wie bisher)
  });
  it("Oberfläche: „Als Kampagne anlegen“ statt „für alles übernehmen“, neue Kampagne startet mit der Vorlage", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("Als Kampagne anlegen");
    expect(page).toContain("Startet mit der Vorlage „{newPreset.label}“");
    expect(page).toContain("presetForCampaign(campaign)");
  });
  it("„Vorlage für alle Kampagnen übernehmen“ lässt Kampagnen mit eigener Kunden-Vorlage in Ruhe", () => {
    const server = read("./call-qa.ts");
    expect(server).toMatch(/bound\?\.campaignName\) && bound!\.key !== preset\.key/);
  });
});

describe("v451: Einarbeitung für beide Kampagnen oder nur eine", () => {
  it("ohne Auswahl gilt sie für alle – sonst nur für die gewählten Kampagnen", () => {
    expect(trainingCovers({ trainingMode: false, trainingCampaigns: null }, "Aroundhome")).toBe(false);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: null }, "Aroundhome")).toBe(true);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: null }, null)).toBe(true);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: ["Aroundhome"] }, "aroundhome ")).toBe(true);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: ["Aroundhome"] }, "Wattfox PV und WP")).toBe(false);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: ["Aroundhome", "Wattfox PV und WP"] }, "Wattfox PV und WP")).toBe(true);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: ["Aroundhome"] }, null)).toBe(false);
    expect(trainingCovers({ trainingMode: true, trainingCampaigns: [] }, "Irgendwas")).toBe(true); // leere Auswahl = alle
  });
  it("Liste wird aufgeräumt und als Satz gezeigt", () => {
    expect(trainingCampaignList([" Aroundhome ", "aroundhome", "", 7, "Wattfox  PV"])).toEqual(["Aroundhome", "Wattfox PV"]);
    expect(trainingCampaignList("Aroundhome")).toBeNull();
    expect(trainingScopeText(null)).toBe("für alle Kampagnen");
    expect(trainingScopeText(["Aroundhome"])).toBe("nur für „Aroundhome“");
    expect(trainingScopeText(["Aroundhome", "Wattfox PV und WP"])).toBe("für „Aroundhome“ und „Wattfox PV und WP“");
  });
  it("gilt überall, wo die Einarbeitung entscheidet – Bewertung, Prüffrage, Entscheidung, geplante Freigabe, Nachprüfung, Warteschlange", () => {
    const server = read("./call-qa.ts");
    expect(server).toContain('if (trainingCovers(config, call.campaign)) { const stage = await trainingLevelOf(db, call.tenantId, call.campaign);'); // v493: Stufe 2 lässt Grün durch
    expect(server).toContain("trainingCovers(await ensureCallQaConfig(db, tenantId), record.campaign)");
    expect(server).toContain("trainingCovers(config, call.campaign) && differsFromAi(call, input.decision)");
    expect(server).toContain("training: trainingCovers(config, row.call.campaign)");
    expect(server).toContain("(await trainingConfig(db, fresh.tenantId)).covers(fresh.campaign)");
    expect(server).not.toMatch(/config\.trainingMode && differsFromAi/);
    expect(read("./call-release-plan.ts")).toContain('trainingCovers(config, call.campaign) && differsFromAi(call, "freigegeben")');
    expect(read("./call-training.ts")).toMatch(/inArray\(callRecords\.campaign, campaigns\)/);
    expect(read("../drizzle/0144_einarbeitung_je_kampagne.sql")).toContain("ADD `trainingCampaigns` json");
  });
  it("Einstellungen und Karte: „Gilt für“ und „Beide“ bzw. eine Kampagne", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('aria-label="Für welche Kampagnen gilt die Einarbeitung?"');
    expect(page).toContain("Alle Kampagnen");
    const card = read("../client/src/components/CallTraining.tsx");
    expect(card).toContain('aria-label="Welche Kampagne anhören?"');
    expect(card).toContain('"Beide"');
  });
});

const lead = (overrides: Partial<Parameters<typeof leadTemplateValues>[0]> = {}, metadata: Record<string, unknown> = { salutation: "Herr", street: "Lindenweg 4" }) => ({
  id: 4711, publicId: "API-AB12CD34", firstName: "Jonas", lastName: "Beispiel", email: "jonas.beispiel@example.com", phone: "0170 1234567", postcode: "65185", city: "Musterstadt", country: "DE", metadata, createdAt: new Date("2026-12-08T09:00:00Z"), ...overrides,
});
const pv = { name: "Photovoltaik", shortcode: "PV" }; const wp = { name: "Wärmepumpe", shortcode: "WP" }; const both = { name: "Photovoltaik & Wärmepumpe", shortcode: "PV+WP" };
const template = (change: Record<string, string> = {}) => aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "98765", ...change });

describe("v451: Schnittstelle zu Aroundhome (Inquiry API v2)", () => {
  it("Vorlage erkennen und Felder ändern, ohne den Rest zu verlieren", () => {
    expect(isAroundhomeTemplate(AROUNDHOME_TEMPLATE)).toBe(true);
    expect(isAroundhomeTemplate('{"vorlage":"wattfox"}')).toBe(false);
    expect(isAroundhomeTemplate('{"text":"aroundhome"}')).toBe(false);
    const options = aroundhomeTemplateOptions(template({ product_id: "586" }))!;
    expect(options).toMatchObject({ partner_id: "98765", product_id: "586", subid: "{{lead_id}}" });
    const withNote = aroundhomeTemplateWith(JSON.stringify({ vorlage: "aroundhome", partner_id: "1", note: "Hinweis" }), { partner_id: "2" });
    expect(aroundhomeTemplateOptions(withNote)).toMatchObject({ partner_id: "2", note: "Hinweis" });
  });
  it("baut die Anfrage wie beschrieben – Photovoltaik geht als Solaranlagen (30)", () => {
    const built = aroundhomePayload(leadTemplateValues(lead(), pv), aroundhomeTemplateOptions(template())!, new Date("2026-12-08T10:00:00Z"));
    expect(built.missing).toEqual([]);
    const { questions: _questions, texts: _texts, ...inquiry } = built.payload.inquiry as Record<string, unknown>; built.payload = { inquiry }; // seit v455 gehen Angaben des Leads als Fragen mit (Test v455)
    expect(built.payload).toEqual({ inquiry: {
      partner_id: 98765, product: { id: 30 },
      contact: { first_name: "Jonas", last_name: "Beispiel", email: "jonas.beispiel@example.com", mobile: "+491701234567", zip_code: "65185", address: "Lindenweg 4", city: "Musterstadt", gender: true, country_code: "DE" },
      tracking: { subid: "API-AB12CD34", origin_url: "https://hauskompass.org/", cross_selling: false, door_to_door: false }, // seit v455: Ursprungs-URL und Notiz
      note: "Quelle: Meta\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: 08.12.2026",
      language_code: "de",
    } });
  });
  it("Wärmepumpe geht als Heizung (586), beides als Solaranlagen – eigene Produkt-ID geht vor", () => {
    const options = aroundhomeTemplateOptions(template())!;
    expect(aroundhomeProduct(leadTemplateValues(lead(), wp), options)).toBe(AROUNDHOME.products.heating);
    expect(AROUNDHOME.products.heating).toBe(586);
    expect(aroundhomeProduct(leadTemplateValues(lead(), both), options)).toBe(30);
    expect(aroundhomeProduct(leadTemplateValues(lead(), wp), aroundhomeTemplateOptions(template({ product_id: "441" }))!)).toBe(441);
    expect(aroundhomeProduct(leadTemplateValues(lead(), { name: "Sonstiges", shortcode: "SO" }), options)).toBeNull();
  });
  it("Festnetz als „phone“, Frau als false, Österreich mit de-AT – Land außerhalb DE/AT/CH fehlt", () => {
    const built = aroundhomePayload(leadTemplateValues(lead({ phone: "0611 987654" }, { salutation: "Frau" }), pv), aroundhomeTemplateOptions(template())!);
    expect(built.payload.inquiry.contact).toMatchObject({ phone: "+49611987654", gender: false });
    expect((built.payload.inquiry.contact as Record<string, unknown>).mobile).toBeUndefined();
    const austria = aroundhomePayload(leadTemplateValues(lead({ country: "AT", postcode: "1010", phone: "+43 664 1234567" }), pv), aroundhomeTemplateOptions(template())!);
    expect(austria.missing).toEqual([]); expect(austria.payload.inquiry).toMatchObject({ language_code: "de-AT", contact: { zip_code: "1010", country_code: "AT", mobile: "+436641234567" } });
    expect(aroundhomePayload(leadTemplateValues(lead({ country: "FR" }), pv), aroundhomeTemplateOptions(template())!).missing).toContain("Land (nur Deutschland, Österreich, Schweiz)");
  });
  it("Pflichtangaben fehlen → Lead geht nicht raus (Projekt-ID, E-Mail, Telefon, PLZ, Name)", () => {
    const missing = aroundhomePayload(leadTemplateValues(lead({ email: null, phone: null, postcode: null, firstName: null }), pv), aroundhomeTemplateOptions(AROUNDHOME_TEMPLATE)!).missing;
    expect(missing).toEqual(["Projekt-ID (partner_id) in der Vorlage", "Vorname", "E-Mail", "Telefon", "PLZ"]);
  });
  it("nie dabei: Aufnahme, Gespräch, Einwilligung, Agent – auch nicht über eigene Felder", () => {
    const values = leadTemplateValues(lead({}, { salutation: "Herr", recordingUrl: "https://dialer.example/aufnahme.mp3", callScore: 87, agentName: "Mia Test", consent: "ja", optInNumber: "OI-1" }), pv);
    const body = buildEndpointBody({ bodyTemplate: template(), omitAutoFields: true, valueMappings: [] }, values).body;
    expect(body).not.toMatch(/aufnahme|recording|callScore|Mia Test|OI-1|consent/i);
  });
  it("buildEndpointBody und „API-Fehler“ kennen die Vorlage", () => {
    const values = leadTemplateValues(lead({ email: null }), pv);
    const built = buildEndpointBody({ bodyTemplate: template(), omitAutoFields: true, valueMappings: [] }, values);
    expect(built.json).toBe(true); expect(built.missing).toEqual(["E-Mail"]);
    const needs = endpointNeeds({ ...lead({ email: null }), categoryId: 3 }, [{ enabled: true, bodyTemplate: template(), omitAutoFields: true, valueMappings: [], sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], categoryId: 3, buyerName: "Aroundhome" }], pv);
    expect(needs).toEqual([{ buyer: "Aroundhome", missing: ["E-Mail"] }]);
  });
  it("sendet an Aroundhome und merkt sich die Nummer (uuid) – fehlt etwas, geht nichts raus", async () => {
    const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const fetchImpl = (async (url: string, init: { body: string; headers: Record<string, string> }) => { calls.push({ url, body: init.body, headers: init.headers }); return new Response(JSON.stringify({ uuid: "1601007011430134e48764006a72bca7" }), { status: 200 }); }) as unknown as typeof fetch;
    const endpoint = { id: 99451, url: AROUNDHOME.inquiriesUrl, method: "POST", headersEncrypted: null, authEnabled: false, authConfigEncrypted: null, bodyTemplate: template(), omitAutoFields: true, valueMappings: [] } as unknown as Parameters<typeof sendToEndpoint>[0];
    const sent = await sendToEndpoint(endpoint, leadTemplateValues(lead(), wp), { fetchImpl });
    expect(sent.ok).toBe(true); expect(sent.partnerReference).toBe("1601007011430134e48764006a72bca7");
    expect(calls).toHaveLength(1); expect(calls[0].url).toBe("https://coop-partners.aroundhome.de/api/v2/inquiries");
    expect(calls[0].headers["content-type"]).toBe("application/json");
    expect(JSON.parse(calls[0].body)).toMatchObject({ inquiry: { partner_id: 98765, product: { id: 586 } } });
    const held = await sendToEndpoint(endpoint, leadTemplateValues(lead({ email: null }), wp), { fetchImpl });
    expect(held.ok).toBe(false); expect(held.error).toBe("Für Aroundhome fehlt: E-Mail – nicht gesendet"); expect(calls).toHaveLength(1);
  });
  it("Ablehnungen lesbar, „Zugang prüfen“ ohne Kunde", () => {
    expect(aroundhomeRejection('{"code":5,"error":"customer already exists"}')).toBe("Kunde schon bei Aroundhome (Dublette) (Code 5)");
    expect(aroundhomeRejection('{"code":4,"error":"no partner available"}')).toBe("Kein Partner verfügbar (Code 4)");
    expect(aroundhomeRejection("kein json")).toBeNull();
    expect(JSON.parse(aroundhomeAccessCheckBody({ partner_id: "98765" }))).toEqual({ inquiry: { partner_id: 98765 } }); // ohne Produkt und ohne Kunde
    expect(aroundhomeAccessResult(401, "").ok).toBe(false);
    expect(aroundhomeAccessResult(422, '{"code":1}').ok).toBe(true);
    expect(aroundhomeAccessResult(400, "").text).toContain("Es wurde kein Lead gesendet");
    expect(aroundhomeAccessResult(undefined, "").ok).toBe(false);
  });
  it("„Testlead senden“: an Aroundhome nur der Zugang", () => {
    const target = { url: AROUNDHOME.inquiriesUrl, bodyTemplate: template() };
    expect(endpointTestKind(target)).toBe("aroundhome");
    expect(endpointTestNote("aroundhome")).toMatch(/keine Testumgebung/);
    const row = { id: 1, membershipId: 2, buyerName: "Aroundhome", categoryId: 3, categoryName: "Photovoltaik", host: "coop-partners.aroundhome.de", kind: "aroundhome" as const };
    expect(endpointTestLabel(row, [row])).toBe("Aroundhome · Photovoltaik – Aroundhome (nur Zugang prüfen)");
    const server = read("./integration-admin.ts");
    expect(server).toMatch(/const aroundhome = aroundhomeTemplateOptions\(endpoint\.bodyTemplate\);\n  if \(aroundhome\) \{/);
  });
  it("Schlüssel in Kopfzeilen kommen verdeckt zurück und bleiben beim Speichern", () => {
    const shown = presentHeaders([{ name: "Authorization", value: "Bearer geheim-123" }, { name: "Content-Type", value: "application/json" }, { name: "X-Api-Key", value: "abc" }]);
    expect(shown).toEqual([{ name: "Authorization", value: SAVED_SECRET }, { name: "Content-Type", value: "application/json" }, { name: "X-Api-Key", value: SAVED_SECRET }]);
    expect(keepSavedHeaders(shown, [{ name: "authorization", value: "Bearer geheim-123" }, { name: "X-Api-Key", value: "abc" }])).toEqual([{ name: "Authorization", value: "Bearer geheim-123" }, { name: "Content-Type", value: "application/json" }, { name: "X-Api-Key", value: "abc" }]);
    expect(keepSavedHeaders([{ name: "Authorization", value: "Bearer neu" }, { name: "", value: "x" }], [{ name: "Authorization", value: "alt" }])).toEqual([{ name: "Authorization", value: "Bearer neu" }]);
  });
});

describe("v451: Opt-in aus dem Gespräch nennt Aroundhome", () => {
  it("„Around Home“ in der Abschrift zählt für den Käufer „Aroundhome“ – ohne falsche Treffer", () => {
    const transcript = "Sind Sie einverstanden, dass wir Ihre Anfrage an Around Home weitergeben und Sie angerufen werden? Ja.";
    expect(checkConsentText(transcript, { buyerName: "Aroundhome" }).firma).toBe(true);
    expect(checkConsentText(transcript, { buyerName: "Aroundhome GmbH" }).firma).toBe(true);
    expect(checkConsentText("Wir sprechen über Solar ist teuer.", { buyerName: "Solaris" }).firma).toBe(false);
    expect(checkConsentText(transcript, { buyerName: "Sonnenwerk" }).firma).toBe(false);
  });
  it("der Käufer der Kampagne steht beim Opt-in vorn", () => {
    const server = read("./opt-in.ts");
    expect(server).toContain("const fixed = await campaignBuyerFor(db, tenantId, call.campaign);");
  });
});

describe("v451: Hilfe", () => {
  it("findet Kampagne, Schnittstelle und Einarbeitung je Kampagne", () => {
    expect(helpAnswer("Wie lege ich die neue Kampagne für Aroundhome an?")).toContain("Als Kampagne anlegen");
    expect(helpAnswer("Wo trage ich die Projekt-ID für Aroundhome ein?")).toContain("Vorlage Aroundhome");
    expect(helpAnswer("Einarbeitung nur für eine Kampagne?")).toContain("Gilt für");
  });
});
