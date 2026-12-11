import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { CORE_LEAD_FIELDS, isImportantLeadField, leadDataFields, missingLeadData, missingLeadDataText } from "../shared/call-lead-data";

/**
 * Version 470 (09.12.) – Wunsch: „Bau ‚Lead-Daten prüfen‘ unterhalb von ‚Aufnahme anhören‘ und oberhalb der Prüffragen ein – und direkt eine
 * Meldung, wenn z. B. die E-Mail-Adresse oder eine wichtige Info fehlt, außer Anrede.“
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const full = { firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 30 1234567", postcode: "10115", city: "Berlin", extra: { street: "Musterweg 1", salutation: "Frau", dachform: "Satteldach" } };
const categoryFields = [{ fieldKey: "dachform", label: "Dachform", required: true }, { fieldKey: "verbrauch", label: "Stromverbrauch", required: false }, { fieldKey: "baujahr", label: "Baujahr", required: true, visible: false }];

describe("Version 470 – Lead-Daten prüfen: Meldung, wenn eine wichtige Angabe fehlt", () => {
  it("wichtig ist jede feste Angabe außer der Anrede – dazu die Pflichtfelder der Lead-Kategorie", () => {
    expect(CORE_LEAD_FIELDS.filter((field) => isImportantLeadField({ ...field, kind: "core" })).map((field) => field.label)).toEqual(["Vorname", "Nachname", "E-Mail", "Telefon", "Straße und Hausnummer", "PLZ", "Ort"]);
    expect(isImportantLeadField({ key: "salutation", kind: "core" })).toBe(false);
    expect(isImportantLeadField({ key: "dachform", kind: "field", required: true })).toBe(true); expect(isImportantLeadField({ key: "verbrauch", kind: "field" })).toBe(false);
  });

  it("vollständig: keine Meldung – fehlt die Anrede oder ein freiwilliges Feld, auch nicht", () => {
    const fields = leadDataFields(full, categoryFields); expect(missingLeadData(fields)).toEqual([]); expect(missingLeadDataText(missingLeadData(fields))).toBeNull();
    const withoutSalutation = leadDataFields({ ...full, extra: { street: "Musterweg 1", dachform: "Satteldach" } }, categoryFields);
    expect(withoutSalutation.find((field) => field.key === "salutation")!.value).toBe(""); expect(withoutSalutation.find((field) => field.key === "verbrauch")!.value).toBe(""); expect(missingLeadData(withoutSalutation)).toEqual([]);
  });

  it("fehlt die E-Mail-Adresse (oder steht dort nur ein Leerzeichen), sagt die Meldung es – mehrere Angaben in einem Satz", () => {
    const noMail = leadDataFields({ ...full, email: " " }, categoryFields); expect(missingLeadData(noMail).map((field) => field.key)).toEqual(["email"]); expect(missingLeadDataText(missingLeadData(noMail))).toBe("Es fehlt: E-Mail.");
    const three = leadDataFields({ ...full, email: null, postcode: "", extra: { salutation: "Frau", dachform: "Satteldach" } }, categoryFields);
    expect(missingLeadData(three).map((field) => field.label)).toEqual(["E-Mail", "Straße und Hausnummer", "PLZ"]); expect(missingLeadDataText(missingLeadData(three))).toBe("Es fehlen: E-Mail, Straße und Hausnummer und PLZ.");
    const required = leadDataFields({ ...full, extra: { street: "Musterweg 1" } }, categoryFields); expect(missingLeadData(required).map((field) => field.label)).toEqual(["Dachform"]); // Pflichtfeld der Kategorie; ausgeblendete Felder zählen nicht
    const empty = leadDataFields({ extra: {} }, []); expect(missingLeadData(empty).map((field) => field.key)).toEqual(["firstName", "lastName", "email", "phone", "street", "postcode", "city"]);
  });

  it("es zählt, was gerade in der Maske steht: eingetragen – die Meldung ist weg; geleert – sie kommt", () => {
    const fields = leadDataFields({ ...full, email: "" }, categoryFields);
    expect(missingLeadData(fields, { email: "erika@beispiel.example" })).toEqual([]); expect(missingLeadData(fields, { email: "   " }).map((field) => field.key)).toEqual(["email"]);
    expect(missingLeadData(fields, { email: "erika@beispiel.example", phone: "" }).map((field) => field.key)).toEqual(["phone"]); expect(missingLeadData(fields, {}).map((field) => field.key)).toEqual(["email"]); expect(missingLeadData(fields, null).map((field) => field.key)).toEqual(["email"]);
  });

  it("der Kasten steht unter „Aufnahme anhören“ und über den Prüffragen; die Meldung und die markierten Felder", () => {
    const view = read("../client/src/components/CallQaWorkspace.tsx"); const panel = read("../client/src/components/CallLeadData.tsx"); const css = read("../client/src/gespraeche.css");
    const player = view.indexOf("<b>Aufnahme anhören</b>"); const facts = view.indexOf('<dl className="gq-call-facts">'); const place = view.indexOf("{!agentView && <CallLeadDataPanel callId={callId} onSaved={refresh} />}"); const questions = view.indexOf('<section className="surface-panel operations-panel gq-panel" aria-label="Prüffragen">'); const criteria = view.indexOf('aria-label="Kriterien"');
    expect(player).toBeGreaterThan(0); expect(facts).toBeGreaterThan(player); expect(place).toBeGreaterThan(facts); expect(questions).toBeGreaterThan(place); expect(criteria).toBeGreaterThan(questions);
    expect((view.match(/<CallLeadDataPanel /g) ?? []).length).toBe(1); // nur einmal – nicht mehr unter den Kriterien
    expect(view.slice(place, questions)).toContain('<div className="gq-detail-grid">');
    expect(panel).toContain("const missing = missingLeadData(data?.fields ?? [], shownValues); const missingKeys = new Set(missing.map((field) => field.key)); const missingText = missingLeadDataText(missing);"); /* v486: ein leeres „Neu eintragen“ fehlt nicht */
    expect(panel).toContain("{missingText ? <p className=\"gq-ld-missing\" role=\"alert\"><TriangleAlert aria-hidden=\"true\" /><span><b>{missingText}</b>");
    expect(panel).toContain("<span>{field.label}{lacking ? <em className=\"gq-ld-lack\"> · fehlt</em> : changed ? <em> · geändert</em> : null}</span>");
    expect(panel.indexOf("gq-ld-missing")).toBeLessThan(panel.indexOf('<form className="gq-ld-form"')); // die Meldung steht über den Feldern
    expect(css).toContain(".gq-ld-missing{display:flex;align-items:flex-start;gap:10px;"); expect(css).toContain(".gq-ld-field .is-missing,html.dark .gq-ld-field input.is-missing,html.dark .gq-ld-field select.is-missing{border:1.5px dashed var(--gp-orange,#c2610c)}"); // auch im dunklen Design sichtbar
    // v471: und im hellen Design – dort färbt eine allgemeine Regel jeden Feldrand hellgrau, die Warnfarbe braucht eine genauere Regel
    expect(css).toContain('html:not(.dark) .gq-ld-field input.is-missing:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="color"]),html:not(.dark) .gq-ld-field select.is-missing{border-color:var(--gp-orange,#a64208)!important}');
    expect(read("../client/src/theme-light.css")).toContain('html:not(.dark) input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="color"]), html:not(.dark) select, html:not(.dark) textarea { border-color: #e5e7eb !important;'); // die Regel, gegen die sie gewinnen muss
  });

  it("die Hilfe kennt den neuen Platz und die Meldung", () => {
    expect(helpAnswer("Wo finde ich Lead-Daten prüfen im Gespräch?")).toContain("unter „Aufnahme anhören“ und über den Prüffragen");
    expect(helpAnswer("Was bedeutet die Meldung Es fehlt E-Mail bei den Lead-Daten?")).toContain("Die Anrede zählt nicht");
  });
});
