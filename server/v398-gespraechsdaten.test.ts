import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { conversationFieldKeys, isConversationKey, isConversationValue, outboundMeta, withoutConversation } from "../shared/lead-fields";
import { leadExportTable } from "../shared/lead-export";
import { wattfoxPayload, wattfoxTestLeads } from "../shared/wattfox";
import { buildOptInPdf, type ProofOptIn } from "../shared/opt-in-pdf";
import { buildEndpointBody, leadFilterValues, leadTemplateValues, renderTemplate, selectEndpoints } from "./outbound-templates";
import { buildLeadExportPayload, buildProviderPayload } from "./lead-integration-export";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 397 → 398 – Wunsch vom 29.11.2026: Kunden bekommen nichts aus den Gesprächen – keinen Link zur Aufnahme und nichts aus der
 * Gesprächsauswertung, weder Wattfox noch Aroundhome noch Käufer aus dem Shop, nirgendwo.
 */
const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const conversation = {
  recording: "https://leadshome.ondialer.com/rec/abc123", pv_record_file: "https://download.voicefile.de/f/xyz.wav", wp_sprachaufzeichung: "https://example.org/x", datei_link: "https://cdn.example.org/files/call-77.mp3",
  callScore: 87, callVerdict: "verkaufbar", callDecision: "freigegeben", callRecordId: 991, callExtractedAt: "2026-11-28T10:00:00Z", dialerNote: "Will Angebot bis Freitag", dialerResult: "Termin", dialerCallbackAt: "2026-11-30T09:00:00Z", dialerContactId: "C-1",
  agent: "Agent Alpha", agent_name: "Agent Alpha", Agent: "Agent Alpha", "Gesprächsnotiz": "Kunde wirkt interessiert", gespraech_zusammenfassung: "Kurz", transcript: "Agent: Hallo …", Transkript: "…", summary: "…", Kurzfassung: "…", Bewertung: "gut", call_id: "77", "Call Score": "87", disposition: "verkauft", Telefonist: "Alpha",
};
const customer = { dachneigung: "30°", erreichbarkeit: "abends", stromverbrauch: "4.000 - 6.000 kWh", anrede: "Herr", street: "Musterweg 1", utm_campaign: "Hauskompass, Meta vorqualifiziert", invoice_email: "rechnung@beispiel.de", callback_wunsch: "abends", optInNumber: "OPT-2026-000001", optInProofUrl: "https://leads.example/api/opt-in/nachweis/tok123.pdf", apiErrorsDismissedAt: "2026-11-01" };
const lead = { id: 5, publicId: "AB12CD34", createdAt: new Date("2026-11-28T10:00:00Z"), categoryId: 1, supplierId: null, firstName: "Gerda", lastName: "Gespräch", email: "gerda@beispiel.de", phone: "+49 151 2345678", postcode: "60311", city: "Frankfurt am Main", country: "DE", metadata: { ...customer, ...conversation } };
const leakWords = ["ondialer", "voicefile", "call-77.mp3", "verkaufbar", "Agent Alpha", "Angebot bis Freitag", "interessiert", "callScore", "callDecision", "dialerNote", "Transkript", "transcript", "Kurzfassung"];
const leaks = (value: unknown) => { const text = JSON.stringify(value); return leakWords.filter((word) => text.includes(word)); };

describe("Version 398 – Gesprächsdaten gehen nie nach außen", () => {
  it("erkennt Gesprächsfelder am Namen und Aufnahme-Links am Wert – Angaben des Kunden bleiben", () => {
    for (const key of Object.keys(conversation)) expect(isConversationKey(key) || isConversationValue((conversation as Record<string, unknown>)[key]), key).toBe(true);
    for (const key of ["dachneigung", "erreichbarkeit", "stromverbrauch", "anrede", "street", "utm_campaign", "invoice_email", "callback_wunsch", "optInNumber", "optInProofUrl", "kundenalter", "personen_im_haushalt", "umsetzungszeitraum"]) expect(isConversationKey(key), key).toBe(false);
    expect(isConversationValue("https://leadshome.ondialer.com/x")).toBe(true); expect(isConversationValue("https://example.org/a/b.WAV?sig=1")).toBe(true); expect(isConversationValue(["https://x.example/rec.m4a"])).toBe(true);
    expect(isConversationValue("https://leads.example/api/opt-in/nachweis/tok.pdf")).toBe(true); /* seit v435 zählt auch Text mit „Opt-in“ – der Link ging ohnehin nie mit (isOptInValue) */ expect(isConversationValue("abends")).toBe(false); expect(isConversationValue(87)).toBe(false);
    // v424 („Die Opt-in-Infos dürfen wie die Gespräche niemals an Kunden gehen“): Nummer und Link der Einwilligung gehen ebenfalls nie mit
    const customerOnly = Object.keys(customer).filter((key) => !key.startsWith("optIn"));
    expect(Object.keys(withoutConversation(lead.metadata)).sort()).toEqual(customerOnly.sort());
    expect(Object.keys(outboundMeta(lead.metadata)).sort()).toEqual(customerOnly.filter((key) => key !== "apiErrorsDismissedAt").sort());
  });

  it("Auslieferung an Schnittstellen: Standard-Body ohne Gesprächsdaten, Platzhalter für Gesprächsfelder bleiben leer – Feldfilter sehen alles", () => {
    const values = leadTemplateValues(lead, { name: "Photovoltaik", shortcode: "PV" }, { order_number: "ORD-1", unit_price: "40.00" });
    const plain = buildEndpointBody({ bodyTemplate: "", omitAutoFields: false, valueMappings: [] }, values);
    expect(leaks(plain.body)).toEqual([]); expect(plain.payload).toMatchObject({ lead_id: "AB12CD34", custom_data: { dachneigung: "30°", erreichbarkeit: "abends" } });
    const template = JSON.stringify({ aufnahme: "{{custom_data.recording}}", datei: "{{custom_data.pv_record_file}}", link: "{{custom_data.datei_link}}", punkte: "{{custom_data.callScore}}", agent: "{{custom_data.agent}}", notiz: "{{custom_data.dialerNote}}", dach: "{{custom_data.dachneigung}}", wer: "{{first_name}}", unbekannt: "{{custom_data.gibts_nicht}}" });
    expect(JSON.parse(renderTemplate(template, values))).toEqual({ aufnahme: "", datei: "", link: "", punkte: "", agent: "", notiz: "", dach: "30°", wer: "Gerda", unbekannt: "" }); // v515: ein Feld der Kategorie ohne Wert geht leer raus (bis v514 blieb der Platzhalter stehen)
    // Filter dürfen nach Gesprächsfeldern fragen („nur freigegebene Gespräche“), gesendet wird trotzdem nichts davon
    const filterValues = leadFilterValues(lead, null);
    expect(filterValues["custom_data.callDecision"]).toBe("freigegeben"); expect(values["custom_data.callDecision"]).toBeUndefined();
    const endpoints = [{ id: 1, enabled: true, url: "https://a.example", sourceFilterMode: "alle" as const, sourceSupplierIds: [], fieldFilters: [{ field: "custom_data.callDecision", op: "gleich" as const, value: "freigegeben" }], rotate: false, sentCount: 0, position: 0, bodyTemplate: "" }];
    expect(selectEndpoints(endpoints, null, filterValues)).toHaveLength(1); expect(selectEndpoints(endpoints, null, values)).toHaveLength(0);
  });

  it("Wattfox: kein Gesprächsfeld im Freitext, und „laut Kunde“ statt „laut Gespräch“", () => {
    const pv = wattfoxTestLeads({ all: true }).find((item) => item.label === "PV 1")!.values;
    const values = { ...pv, ...Object.fromEntries(Object.entries(conversation).map(([key, value]) => [`custom_data.${key}`, value])) };
    const sent = wattfoxPayload(values).payload; expect(leaks(sent)).toEqual([]); expect(String(sent.notes)).not.toContain("Gespräch"); expect(String(sent.notes).split("\n")).toEqual(["TESTLEAD – bitte nicht bearbeiten", "Erreichbarkeit: nachmittags", "Eigentümer: Ja", "Dachmaterial: Unbefestigte Dachziegel / Dachpfannen"]); // seit v475 nur diese Zeilen (von v471 bis v474 auch „laut Kunde“ – nie „laut Gespräch“)
    expect(read("../shared/wattfox.ts")).not.toContain("laut Gespräch");
  });

  it("Exporte, Webhooks und Integrationen (z. B. GoHighLevel) bekommen die Zusatzfelder ohne Gesprächsdaten", () => {
    expect(leaks(buildLeadExportPayload(lead))).toEqual([]);
    const ghl = buildProviderPayload(lead, { firstName: "firstName", customFields: "metadata", recording: "recording", score: "callScore" }, "loc-1", "gohighlevel");
    expect(leaks(ghl)).toEqual([]); expect(ghl.recording).toBeUndefined(); expect(ghl.score).toBeUndefined(); expect((ghl.customFields as Array<{ key: string }>).map((item) => item.key)).toContain("dachneigung");
  });

  it("Einwilligungsnachweis hinter dem Link für Käufer: ohne zitierte Stelle, ohne Agent und ohne Namen anderer Käufer – intern bleibt alles", () => {
    const optIn: ProofOptIn = { number: "OPT-2026-000001", kind: "sprache", status: "gueltig", grantedTo: "kaeufer", buyerName: "Dachwerk Beispiel GmbH", companyName: "Beispiel GbR", consentText: "Ich bin einverstanden, dass mich die Dachwerk Beispiel GmbH anruft.", channels: "Telefon", givenAt: new Date("2026-11-28T10:00:00Z"), collectedBy: "Agent Alpha", source: { via: "dialer" }, recordingUrl: "https://leadshome.ondialer.com/rec/abc123", recordingStartSec: 63, recordingEndSec: 95, quote: "Ja, ich bin einverstanden QUOTEMARK", checks: { name: true, firma: true, kanal: true, widerruf: true, datum: true, ja: true, by: "ki" }, warning: "Abschrift WARNMARK", attest: { aufnahme: true, ja: true, note: "NOTEMARK" }, usages: [{ at: new Date("2026-11-28T11:00:00Z"), kind: "zustellung", buyerName: "Anderer Kaeufer AG" }], lastUsedAt: new Date("2026-11-28T11:00:00Z"), retainUntil: new Date("2031-11-28T11:00:00Z"), smsPhone: null, smsSentAt: null, confirmedAt: null, confirmIp: null } as unknown as ProofOptIn;
    const proofLead = { name: "Gerda Gespraech", publicId: "AB12CD34", phone: "+49 151 2345678", email: null, street: null, postcode: "60311", city: "Frankfurt", category: "Photovoltaik" };
    const company = { name: "Beispiel GbR", address: "Musterweg 1, 12345 Musterstadt", revokeEmail: "widerruf@beispiel.de", privacyUrl: "https://beispiel.de/datenschutz" };
    const text = (buffer: ArrayBuffer) => Buffer.from(buffer).toString("latin1");
    const internal = text(buildOptInPdf({ optIn, lead: proofLead, company }));
    const buyer = text(buildOptInPdf({ optIn, lead: proofLead, company, audience: "kaeufer" }));
    for (const mark of ["QUOTEMARK", "NOTEMARK", "WARNMARK", "Agent Alpha", "Anderer Kaeufer AG"]) { expect(internal, mark).toContain(mark); expect(buyer, mark).not.toContain(mark); }
    expect(buyer).toContain("OPT-2026-000001"); expect(buyer).toContain("Aufnahme und Abschrift bleiben beim einholenden Unternehmen");
    expect(read("./opt-in.ts")).toContain('audience: ref.proofToken ? "kaeufer" : "intern"');
  });

  it("Käufer- und Lieferanten-Zugänge: nur die Abfragen des Kundenbereichs – und der Kundenbereich braucht keine andere", () => {
    const routers = read("./routers.ts");
    const list = (name: string) => new Set(Array.from((new RegExp(`const ${name} = new Set\\(\\[(.*?)\\]\\)`, "s").exec(routers)?.[1] ?? "").matchAll(/"([a-zA-Z0-9]+)"/g)).map((match) => match[1]));
    const allowed = list("PARTNER_QUERIES");
    expect(Array.from(allowed).sort()).toEqual(["avatarDirectory", "customerAccess", "customerClaims", "customerDashboard", "customerEndpoints", "customerInvoicePdf", "customerInvoices", "customerLeads", "customerOrders", "customerTickets", "listCategories", "listReclamationReasons", "myShopOrders", "shopCatalog", "tenantContext"]);
    expect(routers).toContain('if (type !== "mutation" && (INTERNAL_QUERIES.has(name) || !PARTNER_QUERIES.has(name))) throw new TRPCError({ code: "FORBIDDEN", message: "Diese Ansicht ist internen Zugängen vorbehalten." });');
    const mutations = /const PARTNER_MUTATIONS[^\n]*/.exec(routers)![0]; for (const name of ["exportLeadsTable", "exportSelectedLeadsCsv", "exportLeadsCsv"]) expect(mutations).not.toContain(`"${name}"`);
    // Welche Abfragen nutzt der Kundenbereich (CustomerWorkspace und alles, was er einbindet)? Jede muss erlaubt sein.
    const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../client/src");
    const resolve = (spec: string, from: string) => { const base = spec.startsWith("@/") ? path.join(root, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null; if (!base) return null; for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) if (existsSync(base + ext) && !(base + ext).endsWith("/")) { try { readFileSync(base + ext); return base + ext; } catch { /* Ordner */ } } return null; };
    const seen = new Set<string>(); const stack = [path.join(root, "components/CustomerWorkspace.tsx")]; const used = new Set<string>();
    while (stack.length) { const file = stack.pop()!; if (seen.has(file)) continue; seen.add(file); const source = readFileSync(file, "utf8"); for (const match of Array.from(source.matchAll(/from\s+["']([^"']+)["']/g))) { const next = resolve(match[1], file); if (next && !next.includes("/demo/") && !next.includes("/ui/") && /\.(tsx?|ts)$/.test(next)) stack.push(next); } for (const match of Array.from(source.matchAll(/leadops\.([a-zA-Z0-9]+)\.(useQuery|query|fetch|useSuspenseQuery)\b/g))) used.add(match[1]); }
    expect(seen.size).toBeGreaterThan(5); expect(Array.from(used).filter((name) => !allowed.has(name))).toEqual([]);
    expect(helpAnswer("Bekommt Wattfox den Aufnahme-Link?")).toContain("Gespräche bleiben intern"); expect(helpAnswer("Sehen Kunden die Gesprächsdaten?")).toContain("kein Link zur Aufnahme");
    // die Antwort dazu steht vorn – vor „Integrationen“ oder „Produkte“; andere Fragen bleiben bei ihrem Eintrag
    for (const question of ["Bekommen Kunden wie Wattfox den Aufnahme-Link oder die Bewertung?", "Sieht ein Shop-Käufer die Gesprächsanalyse?", "Bekommt Aroundhome das Transkript?"]) expect(helpAnswer(question, { page: "Dashboard" }), question).toMatch(/^Gespräche bleiben intern/);
    expect(helpAnswer("Wie richte ich Wattfox ein?")).not.toMatch(/^Gespräche bleiben intern/); expect(helpAnswer("Wo höre ich die Aufnahme?")).not.toContain("Gespräche bleiben intern");    expect(read("./publicApi.ts")).toContain('if (context.membership.partnerType === "käufer" || context.membership.partnerType === "lieferant") return res.status(403).send("Kein Zugriff.");');
  });

  it("Feld der Lead-Kategorie mit Gesprächs-Namen geht nie mit – auch bei neutralem Schlüssel; „Kontaktaufnahme“, „Zustimmung“ und „Agentur“ bleiben normale Felder", () => {
    for (const key of ["kontaktaufnahme", "bevorzugte_kontaktaufnahme", "Bevorzugte Kontaktaufnahme", "zustimmung", "datenschutz_zustimmung", "Zustimmung Datenschutz", "uebereinstimmung", "agentur", "Agentur", "d2d_agency", "d2d_sub_id", "abstimmung_partner", "info", "kommentare", "entscheider"]) expect(isConversationKey(key), key).toBe(false);
    for (const label of ["Notiz vom Telefonat", "Link zur Aufnahme", "Bemerkung des Agenten", "Gesprächsnotiz", "Stimmung des Kunden", "Recording", "Record File", "Sprachaufzeichnung", "Call Score"]) expect(isConversationKey(label), label).toBe(true);
    const fields = [{ fieldKey: "notiz2", label: "Notiz vom Telefonat" }, { fieldKey: "info", label: "Info" }, { fieldKey: "recording_1", label: "Recording" }, { fieldKey: "kontaktweg", label: "Bevorzugte Kontaktaufnahme" }, { fieldKey: "zustimmung", label: "Zustimmung" }];
    expect(conversationFieldKeys(fields)).toEqual(["notiz2", "recording_1"]);
    const withNote = { ...lead, metadata: { ...customer, notiz2: "Agent meint: wirkt unsicher", info: "Hat schon zwei Angebote", kontaktweg: "Telefon", zustimmung: "ja" } };
    const values = leadTemplateValues(withNote, { name: "Photovoltaik", shortcode: "PV", conversationKeys: conversationFieldKeys(fields) });
    const body = buildEndpointBody({ bodyTemplate: "", omitAutoFields: false, valueMappings: [] }, values);
    expect(JSON.stringify(body.payload)).not.toContain("wirkt unsicher"); expect(body.payload).toMatchObject({ custom_data: { info: "Hat schon zwei Angebote", kontaktweg: "Telefon", zustimmung: "ja", dachneigung: "30°" } });
    expect(JSON.parse(renderTemplate(JSON.stringify({ n: "{{custom_data.notiz2}}", i: "{{custom_data.info}}" }), values))).toEqual({ n: "", i: "Hat schon zwei Angebote" });
    expect(JSON.stringify(buildLeadExportPayload({ ...withNote, conversationKeys: ["notiz2"] }))).not.toContain("wirkt unsicher");
    const ghl = buildProviderPayload({ ...withNote, conversationKeys: ["notiz2"] }, { customFields: "metadata", n: "notiz2", i: "info" }, null, "gohighlevel");
    expect(JSON.stringify(ghl)).not.toContain("wirkt unsicher"); expect(ghl.i).toBe("Hat schon zwei Angebote"); expect(ghl.n).toBeUndefined();
    // Der Server schaut bei jeder Übergabe in die Felder der Kategorie: Schnittstellen, Rückgaben, Integrationen und Webhooks
    const endpoints = read("./outbound-endpoints.ts"); expect(endpoints.match(/const category = await deliveryCategory\(db, input\.lead\.categoryId\);/g)).toHaveLength(3); // seit v460 auch die Prüfung vor dem Senden (buyerEndpointGap) – mit denselben Feldern
    const pipeline = read("./lead-pipeline.ts"); expect(pipeline).toContain("lead: { ...lead, conversationKeys: await conversationKeysOf(db, lead.categoryId) }"); expect(pipeline).toContain("lead: { ...hookLead, conversationKeys: await conversationKeysOf(db, hookLead.categoryId) }");
    expect(pipeline.match(/dispatchLeadExport\(\{/g)).toHaveLength(2); // mehr Wege gibt es nicht
  });

  it("Lead-Tabelle zum Herunterladen (CSV/Excel): keine Gesprächsfelder – weder als Feld der Kategorie noch als weiteres Feld; ein Aufnahme-Link bleibt leer", () => {
    const table = leadExportTable([{ ...lead, status: "zugewiesen", metadata: { ...customer, ...conversation, notiz2: "Agent meint: wirkt unsicher", link: "https://leadshome.ondialer.com/rec/9", info: "Hat schon zwei Angebote" } }], [{ id: 1, name: "Photovoltaik" }], [{ categoryId: 1, fieldKey: "dachneigung", label: "Dachneigung" }, { categoryId: 1, fieldKey: "recording", label: "Recording" }, { categoryId: 1, fieldKey: "notiz2", label: "Notiz vom Telefonat" }, { categoryId: 1, fieldKey: "link", label: "Link" }, { categoryId: 1, fieldKey: "info", label: "Info" }]);
    expect(table.columns).toEqual(expect.arrayContaining(["Dachneigung", "Info", "Erreichbarkeit"])); for (const hidden of ["Recording", "Notiz vom Telefonat", "Agent", "Call Score", "Transkript", "Kurzfassung", "Bewertung", "Notiz im Dialer"]) expect(table.columns, hidden).not.toContain(hidden);
    expect(leaks(table)).toEqual([]); const text = JSON.stringify(table.rows); expect(text).not.toContain("wirkt unsicher"); expect(text).not.toContain("ondialer"); expect(text).toContain("30°"); expect(text).toContain("Hat schon zwei Angebote");
    expect(table.rows[0][table.columns.indexOf("Link")]).toBe("");
  });

  it("Einwilligungsnachweis: die Prüfung steht in Worten da – seit v430 nur „Fehlt:“ mit den Punkten (die PDF-Schrift kennt ✓ und ✗ nicht)", () => {
    const source = read("../shared/opt-in-pdf.ts"); expect(source).toContain('text("Fehlt:", FONT.body, "bold"'); /* seit v430 nur, was fehlt */ expect(source).not.toMatch(/["'`]✓["'`]|["'`]✗["'`]/);
  });
});
