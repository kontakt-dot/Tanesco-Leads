import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedFields, checkLeadData, leadDataFields, leadDataPatch } from "../shared/call-lead-data";
import { QUALITY_MUTATIONS, QUALITY_QUERIES } from "../shared/quality-role";

/**
 * Version 464 – Wünsche vom 09.12.: „Ich will, dass man die Leads bei den Gesprächen in der Maske verbessern kann – die Infos wie die E-Mail-Adresse
 * sollen manuell verbessert werden, bevor wir sie raussenden. Direkt bearbeiten, ohne viel Scrollen – unter Prüffragen und Kriterien, offen.“
 * und „Da steht ‚5 davon an Aroundhome‘ – ich will, dass man alle Kunden direkt sieht.“ Alle Angaben erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lead = { firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 151 5550100", postcode: "10115", city: "Berlin", extra: { anrede: "Frau", street: "Beispielweg 4", dachart: "Satteldach", recording: "https://aufnahme.example/1.mp3" } };
const category = [{ fieldKey: "dachart", label: "Dachart", options: ["Satteldach", "Flachdach"] }, { fieldKey: "strasse", label: "Straße" }, { fieldKey: "recording", label: "Recording" }];

describe("v464 – Lead-Daten im Gespräch", () => {
  it("Felder: feste Angaben oben, dann die Felder der Kategorie – ohne doppelte und ohne Gesprächsdaten", () => {
    const fields = leadDataFields(lead, category, ["recording"]);
    expect(fields.map((field) => field.key)).toEqual(["salutation", "firstName", "lastName", "email", "phone", "street", "postcode", "city", "dachart"]);
    expect(fields.find((field) => field.key === "salutation")!.value).toBe("Frau"); expect(fields.find((field) => field.key === "street")!.value).toBe("Beispielweg 4");
    expect(fields.find((field) => field.key === "dachart")).toMatchObject({ type: "select", options: ["Satteldach", "Flachdach"], value: "Satteldach" });
  });
  it("prüft E-Mail, Telefon, PLZ und Anrede – leere Felder sind erlaubt", () => {
    expect(checkLeadData({ email: "erika@beispiel" })).toContain("E-Mail-Adresse sieht nicht richtig aus");
    expect(checkLeadData({ email: "erika @beispiel.de" })).toContain("E-Mail");
    expect(checkLeadData({ phone: "abc" })).toContain("Telefonnummer");
    expect(checkLeadData({ postcode: "1011" })).toBeNull(); expect(checkLeadData({ postcode: "101155" })).toContain("PLZ");
    expect(checkLeadData({ salutation: "Divers" })).toContain("Anrede");
    expect(checkLeadData({ email: "", phone: "", postcode: "" })).toBeNull();
    expect(checkLeadData({ email: "Erika.Beispiel@Beispiel.de", phone: "+49 (151) 555-0100", postcode: "10115" })).toBeNull();
  });
  it("nur Geändertes wird gespeichert – Anrede und Straße so, dass die Schnittstellen sie lesen", () => {
    const fields = leadDataFields(lead, category, ["recording"]);
    const values = { ...Object.fromEntries(fields.map((field) => [field.key, field.value])), email: "Erika.Neu@Beispiel.example", salutation: "Herr", street: "Neuer Weg 7", dachart: "Flachdach" };
    const changed = changedFields(fields, values); expect(changed.map((field) => field.label)).toEqual(["Anrede", "E-Mail", "Straße und Hausnummer", "Dachart"]);
    expect(leadDataPatch(changed, values)).toEqual({ columns: { email: "erika.neu@beispiel.example" }, extra: { salutation: "Herr", anrede: "Herr", street: "Neuer Weg 7", strasse: "Neuer Weg 7", dachart: "Flachdach" } });
  });
  it("verdrahtet: Server, Rechte (Qualitätskontrolle ja, Agenten nein), Vorschau und Gesprächsansicht", () => {
    const routers = read("./routers.ts"); const callQa = read("./call-qa.ts"); const view = read("../client/src/components/CallQaWorkspace.tsx"); const demo = read("../client/src/demo/" + "backend.ts");
    expect(routers).toContain('if (agentScopes.get(tenant)) throw new TRPCError({ code: "FORBIDDEN", message: "Agenten können Lead-Daten nicht ändern." });');
    expect(QUALITY_QUERIES.has("callLeadData")).toBe(true); expect(QUALITY_MUTATIONS.has("saveCallLeadData")).toBe(true);
    expect(callQa).toContain("Daten im Gespräch geändert: ${labels.join(\", \")}");
    expect(demo).toContain('"leadops.saveCallLeadData": (input) =>');
    // seit v470 (Wunsch vom 09.12.): unter dem Kasten mit Aufnahme und Entscheidung, über den Prüffragen – von v464 bis v469 unter Prüffragen und Kriterien
    const stage = view.indexOf('<dl className="gq-call-facts">'); const questions = view.indexOf('aria-label="Prüffragen"'); const panel = view.indexOf("<CallLeadDataPanel callId={callId} onSaved={refresh} />"); const optins = view.indexOf('id="gq-optins"');
    expect(stage).toBeGreaterThan(0); expect(panel).toBeGreaterThan(stage); expect(panel).toBeLessThan(questions); expect(questions).toBeLessThan(optins);
    expect(view).toContain("{!agentView && <CallLeadDataPanel");
  });
  it("Dashboard: alle Kunden mit ihrer Zahl statt „5 davon an …“", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).not.toContain("davon an ${rows[0].name}");
    expect(dashboard).toContain('<ul className="db-cust-list" aria-label={label}>'); // v570: alle Kunden mit ihrer Zahl – in ihren Umsatz-Kacheln
  });
});
