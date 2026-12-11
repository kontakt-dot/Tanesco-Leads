import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allowedLeadDataValues, HIDDEN_ADDRESS, HIDDEN_CONTACT, HIDDEN_EMAIL, HIDDEN_PHONE, isHiddenPlaceholder } from "../shared/contact-privacy";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 486 – Wunsch vom 11.12.: „Ich will, dass die Kontaktdaten bei der QC verborgen bleiben, aber die sollen die Möglichkeit haben, eine neue E-Mail
 * oder Nummer oder generell neue Daten reinzuschreiben – aber die bestehenden bleiben verborgen.“ Alle Angaben sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const current = [{ key: "email", value: "alt@beispiel.example" }, { key: "phone", value: "0170 1111111" }, { key: "street", value: "Alte Straße 1" }, { key: "postcode", value: "" }, { key: "lastName", value: "Muster" }, { key: "dachart", value: "" }];

describe("v486 – Qualitätskontrolle mit verborgenen Kontaktdaten trägt neue Angaben ein", () => {
  it("eine neue Angabe ersetzt die bisherige; eine fehlende wird nachgetragen; Name und Angaben zur Anfrage wie bisher", () => {
    expect(allowedLeadDataValues({ email: "neu@beispiel.example", phone: "0171 2222222", street: "Neue Straße 2", postcode: "60311", lastName: "Muster-Neu", dachart: "Satteldach" }, current))
      .toEqual({ email: "neu@beispiel.example", phone: "0171 2222222", street: "Neue Straße 2", postcode: "60311", lastName: "Muster-Neu", dachart: "Satteldach" });
  });

  it("leer gelassen löscht nichts, und ein Platzhalter („verborgen“, „[E-Mail verborgen]“ …) überschreibt nie den echten Wert – auch nicht bei einer fehlenden Angabe", () => {
    expect(allowedLeadDataValues({ email: "", phone: "   ", street: HIDDEN_CONTACT, lastName: "" }, current)).toEqual({ lastName: "" });
    expect(allowedLeadDataValues({ email: HIDDEN_EMAIL, phone: HIDDEN_PHONE, street: HIDDEN_ADDRESS, postcode: HIDDEN_CONTACT }, current)).toEqual({});
    for (const value of [HIDDEN_CONTACT, " Verborgen ", HIDDEN_EMAIL, HIDDEN_PHONE, HIDDEN_ADDRESS]) expect(isHiddenPlaceholder(value), value).toBe(true);
    for (const value of ["neu@beispiel.example", "0171 2222222", "Verbogene Gasse 3", ""]) expect(isHiddenPlaceholder(value), value).toBe(false);
  });

  it("Oberfläche: „Neu eintragen“ neben „verborgen“, leeres Feld mit „Abbrechen“; ein leeres „Neu eintragen“ ändert nichts und fehlt nicht; danach wieder „verborgen“", () => {
    const panel = read("client/src/components/CallLeadData.tsx");
    for (const must of [
      '<span className="gq-ld-hidden" aria-label={`${field.label}: verborgen`}>', 'className="gq-ld-replace"', ">Neu eintragen</button>", 'className="gq-ld-replace-cancel"',
      "const isDirty = (key: string) => hiddenKeys.has(key) ? replacing.has(key) && filled(key)", "placeholder={`Neue Angabe für ${field.label}`}",
      "Nennt der Kunde eine neue, klick beim Feld auf „Neu eintragen“ – die bisherige bleibt verborgen und wird beim Speichern ersetzt.",
      " Die neue Angabe ist ab jetzt auch für dich verborgen.", "if (replaced) { setReplacing(new Set());",
    ]) expect(panel).toContain(must);
    expect(panel).not.toContain("value={original[field.key]");
  });

  it("Gestaltung: Rand und Schrift in der Farbe des Designs (hell rot, dunkel lila) – keine Hintergrundfläche", () => {
    const css = read("client/src/gespraeche.css"); const block = css.slice(css.indexOf("/* v486:"));
    expect(block).toContain("html:not(.dark) .gq-ld-replace{color:#c8102e}");
    expect(block).toContain("html.dark .gq-ld-replace{color:#b9adff}");
    expect(block).toContain("background:transparent");
    const rules = block.split("}").filter((rule) => /gq-ld-replace/.test(rule));
    for (const rule of rules) expect(rule.replace("background:transparent", ""), rule).not.toMatch(/background/);
    for (const rule of rules.filter((item) => /html\.dark/.test(item))) expect(rule, rule).not.toMatch(/#c8102e/i);
    for (const rule of rules.filter((item) => /html:not\(\.dark\)/.test(item))) expect(rule, rule).not.toMatch(/#8b7cf6|#b9adff/i);
  });

  it("Server: dieselbe Regel für alle Wege (Schnittstelle und Vorschau); Hilfe nennt „Neu eintragen“", () => {
    expect(read("server/routers.ts")).toContain("const values = hidden ? allowedLeadDataValues(input.values, (await callQa.callLeadData(db, tenant.id, input.callId)).fields) : input.values;");
    expect(helpAnswer("Kann die Qualitätskontrolle eine neue E-Mail eintragen, wenn die Kontaktdaten verborgen sind?")).toContain("„Neu eintragen“");
  });
});
