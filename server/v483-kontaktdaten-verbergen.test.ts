import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { allowedLeadDataValues, collectContactValues, contactSearchProblem, HIDDEN_ADDRESS, HIDDEN_CONTACT, HIDDEN_EMAIL, HIDDEN_PHONE, HIDE_CONTACTS_FILTER, HIDE_CONTACTS_SEARCH, isContactKey, maskContacts, maskContactText, PRIVACY_FREE_PROCEDURES } from "../shared/contact-privacy";
import { qualityMay } from "../shared/quality-role";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 483 – Qualitätskontrolle „Kontaktdaten verbergen“ (Wunsch vom 10.12.: „Bau eine neue Funktion ein bei der Qualitätskontrolle: Wenn ich einen
 * Mitarbeiter dort anlege, will ich die Option haben, dass er die Kontaktdaten nicht sieht – die sollen zensiert werden, nur der Name soll da sein“).
 * Alle Namen, Nummern und Anschriften sind erfunden.
 */
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const TRANSCRIPT = "Mitarbeiter: Ihre Nummer ist 0170 1234567, und die E-Mail max.muster@beispiel.de, richtig? Kunde: Ja. Ich wohne in der Lindenstraße 12 in 01067 Dresden. "
  + "Meine Mail ist max punkt muster at beispiel punkt de. Rufen Sie unter null eins sieben null eins zwei drei vier fünf an. Termin am 2026-12-10 um 13:30, "
  + "wir verbrauchen 4.500 kWh und zahlen 120 Euro im Monat, 12000 Kilowattstunden im Jahr. PLZ: „1067“ → „01067“.";

describe("v483 – welche Felder Kontaktdaten sind", () => {
  it("Telefon, E-Mail, Straße, Hausnummer, PLZ, Ort, Anschrift – auch in den Namen des Dialers; der Name eines Kontakts nicht", () => {
    for (const key of ["phone", "email", "street", "postcode", "city", "zip", "plz", "PLZ", "Ort", "E-Mail", "E-Mail-Adresse", "pv_email", "wp_email", "E-Posta", "Telefon", "Telefonnummer", "Rufnummer", "mobile", "smsPhone", "phone_number", "houseNumber", "Hausnummer", "Straße und Hausnummer", "address", "billingAddress", "confirmIp"]) expect(isContactKey(key), key).toBe(true);
    for (const key of ["firstName", "lastName", "name", "leadName", "leadLastName", "company", "publicId", "summary", "transcript", "report", "sort", "pipelineStage", "skipReason", "agentName", "campaign", "categoryName", "score"]) expect(isContactKey(key), key).toBe(false);
  });
});

describe("v483 – verbergen im Text", () => {
  it("bekannte Werte des Kontakts, E-Mail-Adressen (auch gesprochen), Rufnummern (auch Ziffern als Wörter), Straße mit Hausnummer, PLZ mit Ort", () => {
    const known = collectContactValues({ phone: "+49 170 1234567", email: "max.muster@beispiel.de", postcode: "01067", city: "Dresden", extra: { street: "Lindenstraße 12" } });
    expect(known).toEqual({ emails: ["max.muster@beispiel.de"], phones: ["+49 170 1234567"], postcodes: ["01067"], places: ["Dresden", "Lindenstraße 12", "Lindenstraße"] });
    const out = maskContactText(TRANSCRIPT, known);
    for (const secret of ["1234567", "max.muster", "beispiel", "Lindenstraße", "01067", "1067", "Dresden", "null eins sieben"]) expect(out, secret).not.toContain(secret);
    expect(out).toContain(`Ihre Nummer ist ${HIDDEN_PHONE}, und die E-Mail ${HIDDEN_EMAIL}, richtig?`);
    expect(out).toContain(`Meine Mail ist ${HIDDEN_EMAIL}.`); expect(out).toContain(`Rufen Sie unter ${HIDDEN_PHONE} an.`);
    // was keine Kontaktdaten sind, bleibt: Datum, Uhrzeit, Verbrauch, Beträge, Namen
    expect(out).toContain("Termin am 2026-12-10 um 13:30, wir verbrauchen 4.500 kWh und zahlen 120 Euro im Monat, 12000 Kilowattstunden im Jahr.");
    expect(out.startsWith("Mitarbeiter: Ihre Nummer ist")).toBe(true);
  });
  it("ohne bekannte Werte greifen die Muster: E-Mail, Rufnummer, Straße, „01067 Dresden“, „PLZ 1067“", () => {
    const out = maskContactText(TRANSCRIPT);
    for (const secret of ["1234567", "max.muster@beispiel.de", "Lindenstraße 12", "01067 Dresden", "„1067“"]) expect(out, secret).not.toContain(secret);
    expect(out).toContain(`in der ${HIDDEN_ADDRESS} in ${HIDDEN_ADDRESS}.`); expect(out).toContain(`PLZ: „${HIDDEN_ADDRESS}“`);
    expect(maskContactText("Ruf mich an: +49 (0)30 555-4110 oder 030/5554110")).toBe(`Ruf mich an: ${HIDDEN_PHONE} oder ${HIDDEN_PHONE}`);
    expect(maskContactText("45000 Euro und 12000 Kilowattstunden, 2026-12-10, Version 481 (App 481)")).toBe("45000 Euro und 12000 Kilowattstunden, 2026-12-10, Version 481 (App 481)");
  });
});

describe("v483 – verbergen in einer Antwort des Servers", () => {
  it("Felder, Rohdaten des Dialers, Formularfelder (mit „hidden“), Belege der KI – Name, Datum, Zahlen, Kennungen und die Adresse der Aufnahme bleiben", () => {
    const startedAt = new Date("2026-12-10T10:00:00Z");
    const call = { id: 7, externalCallId: "998877665", phone: "+49 170 1234567", recordingUrl: "https://nutzer:geheim@aufnahmen.beispiel.de/a.mp3", startedAt, leadName: "Max", leadLastName: "Muster", transcript: TRANSCRIPT,
      payload: { pv_email: "max@beispiel.de", "E-Mail-Adresse": "max@beispiel.de", Telefonnummer: "030 5554110", PLZ: "10115", Ort: "Berlin", Hausnummer: "5", name: "Max Muster" },
      fields: [{ key: "email", label: "E-Mail", value: "max@beispiel.de" }, { key: "firstName", label: "Vorname", value: "Max" }, { key: "phone", label: "Telefon", value: "" }, { key: "stromverbrauch", label: "Stromverbrauch", value: "4000" }],
      qualificationAnswers: { q1: { answer: "ja", evidence: "Kunde sagt: schicken Sie es an max.muster@beispiel.de" } }, score: 87, segments: [{ start: 0, end: 4.5, speaker: "Kunde", text: "Meine Nummer ist 0170 1234567." }] };
    const masked = maskContacts(call);
    expect(masked).toMatchObject({ id: 7, externalCallId: "998877665", phone: HIDDEN_CONTACT, recordingUrl: "https://nutzer:geheim@aufnahmen.beispiel.de/a.mp3", leadName: "Max", leadLastName: "Muster", score: 87 });
    expect(masked.startedAt).toBe(startedAt); // ein Datum bleibt ein Datum
    expect(masked.payload).toEqual({ pv_email: HIDDEN_CONTACT, "E-Mail-Adresse": HIDDEN_CONTACT, Telefonnummer: HIDDEN_CONTACT, PLZ: HIDDEN_CONTACT, Ort: HIDDEN_CONTACT, Hausnummer: HIDDEN_CONTACT, name: "Max Muster" });
    expect(masked.fields).toEqual([{ key: "email", label: "E-Mail", value: HIDDEN_CONTACT, hidden: true }, { key: "firstName", label: "Vorname", value: "Max" }, { key: "phone", label: "Telefon", value: "", hidden: true }, { key: "stromverbrauch", label: "Stromverbrauch", value: "4000" }]);
    expect(masked.qualificationAnswers.q1.evidence).toBe(`Kunde sagt: schicken Sie es an ${HIDDEN_EMAIL}`);
    expect(masked.segments[0]).toEqual({ start: 0, end: 4.5, speaker: "Kunde", text: `Meine Nummer ist ${HIDDEN_PHONE}.` });
    const json = JSON.stringify({ ...masked, recordingUrl: "" }); for (const secret of ["1234567", "5554110", "10115", "Berlin", "max@beispiel", "max.muster@", "Lindenstraße", "Dresden"]) expect(json, secret).not.toContain(secret);
    expect(call.phone).toBe("+49 170 1234567"); // das Original bleibt unverändert (es wird kopiert)
  });
  it("lange Listen (viele Leads) gehen schnell – nur Felder und Muster", () => {
    const rows = Array.from({ length: 3000 }, (_, index) => ({ id: index, publicId: `L${index}`, firstName: "Max", lastName: `Muster ${index}`, email: `kunde${index}@beispiel.de`, phone: `0170 ${1000000 + index}`, postcode: "01067", city: "Dresden", status: "freigegeben", createdAt: new Date(), metadata: { street: `Lindenstraße ${index % 90}`, stromverbrauch: "4000" } }));
    const started = Date.now(); const masked = maskContacts({ rows, total: rows.length });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(masked.rows[5]).toMatchObject({ email: HIDDEN_CONTACT, phone: HIDDEN_CONTACT, postcode: HIDDEN_CONTACT, city: HIDDEN_CONTACT, lastName: "Muster 5", metadata: { street: HIDDEN_CONTACT, stromverbrauch: "4000" } });
  });
});

describe("v483 – Suche, Speichern, Liste der Abfragen", () => {
  it("Suche nach Telefon oder E-Mail und Filter nach Anschrift sind gesperrt – nach dem Namen geht", () => {
    expect(contactSearchProblem({ search: "Muster" })).toBeNull(); expect(contactSearchProblem({ query: "Max Muster", country: "DE" })).toBeNull();
    expect(contactSearchProblem({ search: "0170 12345" })).toBe(HIDE_CONTACTS_SEARCH); expect(contactSearchProblem({ query: "max@" })).toBe(HIDE_CONTACTS_SEARCH);
    for (const filter of [{ email: "a@b.de" }, { phone: "0170" }, { postcode: "01067" }, { postcodePrefixes: ["01"] }, { city: "Dresden" }, { state: "SN" }]) expect(contactSearchProblem(filter), JSON.stringify(filter)).toBe(HIDE_CONTACTS_FILTER);
    expect(contactSearchProblem({ postcodePrefixes: [], city: "" })).toBeNull();
  });
  it("Lead-Daten im Gespräch: eine vorhandene Kontaktangabe bleibt (ein „verborgen“ überschreibt nie den echten Wert), eine fehlende darf sie nachtragen", () => {
    const current = [{ key: "email", value: "max@beispiel.de" }, { key: "phone", value: "" }, { key: "firstName", value: "Max" }, { key: "stromverbrauch", value: "" }];
    expect(allowedLeadDataValues({ email: HIDDEN_CONTACT, phone: "0170 1234567", firstName: "Maximilian", stromverbrauch: "4000" }, current)).toEqual({ phone: "0170 1234567", firstName: "Maximilian", stromverbrauch: "4000" });
  });
  it("die Abfragen ohne Kontaktdaten sind genau die, die nichts von Kontakten zeigen; das Umschalten ist nie Sache der Qualitätskontrolle", () => {
    expect(Array.from(PRIVACY_FREE_PROCEDURES).sort()).toEqual(["avatarDirectory", "callAgentNames", "callCategoryOptions", "customerAccess", "listCallQaCampaigns", "listCategories"]);
    expect(qualityMay("setMemberQualityHideContacts", true)).toBe(false);
  });
  it("Hilfe: die Frage nach verborgenen Kontaktdaten führt zur Antwort", () => {
    for (const question of ["Wie kann ich die Kontaktdaten für die Qualitätskontrolle verbergen?", "Die Mitarbeiterin soll nur den Namen sehen", "Warum steht bei Telefon verborgen?"]) expect(helpAnswer(question), question).toContain("Kontaktdaten verbergen (seit Version 483)");
  });
});

describe("v483 – eingebaut am Server, in der Vorschau und in der Oberfläche", () => {
  it("Server: Schalter in der Datenbank (Migration 0148), im Zugang, nur für Inhaber und Admins; verborgen wird an einer Stelle für alle Abfragen der Qualitätskontrolle", () => {
    expect(read("drizzle/0148_kontaktdaten_verbergen.sql")).toContain("ALTER TABLE `memberOperationalSettings` ADD `qualityHideContacts` boolean DEFAULT false NOT NULL;");
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> }; expect(journal.entries.find((entry) => entry.idx === 148)).toMatchObject({ tag: "0148_kontaktdaten_verbergen" });
    expect(read("drizzle/schema.ts")).toContain('qualityHideContacts: boolean("qualityHideContacts").default(false).notNull()');
    expect(read("server/customer-area.ts")).toContain("qualityHideContacts: Boolean(settings?.qualityHideContacts)");
    const routers = read("server/routers.ts");
    expect(routers).toMatch(/const ADMIN_ONLY_MUTATIONS = new Set\(\[[^\]]*"setMemberQualityHideContacts"/);
    expect(routers).toContain("if (!flags.hideContacts || PRIVACY_FREE_PROCEDURES.has(name)) return next();");
    expect(routers).toContain("const problem = contactSearchProblem(raw); if (problem) throw new TRPCError({ code: \"FORBIDDEN\", message: problem });");
    expect(routers).toContain("return { ...result, data: maskContacts(result.data, known) };");
    expect(routers).toContain('hideContacts: z.boolean().optional()'); expect(routers).toContain('if (hideContacts && input.kind === "qualitaet") { await memberAdmin.updateMemberSettings(db, tenant.id, created.membershipId, { qualityHideContacts: true });');
    expect(routers).toContain("const values = hidden ? allowedLeadDataValues(input.values, (await callQa.callLeadData(db, tenant.id, input.callId)).fields) : input.values;");
  });
  it("Oberfläche: Haken beim Anlegen, Schalter unter „Ansicht“, Hinweis oben, „verborgen“ ohne Link, keine Filter nach Anschrift", () => {
    expect(read("client/src/components/MemberDirectory.tsx")).toContain("<b>Kontaktdaten verbergen – nur der Name ist sichtbar</b>");
    const member = read("client/src/components/MemberDetail.tsx"); expect(member).toContain("trpc.leadops.setMemberQualityHideContacts.useMutation"); expect(member).toContain('aria-label="Kontaktdaten"');
    const quality = read("client/src/components/QualityWorkspace.tsx"); expect(quality).toContain('{contactsHidden && <p className="fx-scope qk-privacy-note" role="note">'); expect(quality).toContain("<LiveLeads readOnly contactsHidden={contactsHidden} />");
    expect(read("client/src/components/CallLeadData.tsx")).toContain('<span className="gq-ld-hidden" aria-label={`${field.label}: verborgen`}>');
    expect(read("client/src/components/LeadTable.tsx")).toContain('if ((key === "email" || key === "phone") && isHiddenContact(lead[key])) return <span className="lt-hidden-value">');
    expect(read("client/src/components/LiveLeads.tsx")).toContain("{!contactsHidden && <>");
    const demo = read("client/src/demo/" + "back" + "end.ts"); expect(demo).toContain('"leadops.setMemberQualityHideContacts"'); expect(demo).toContain("if (hidesContacts) result = maskContacts(result, demoKnownContact(input)); // v483");
  });
});
