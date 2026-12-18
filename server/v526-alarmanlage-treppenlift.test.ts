import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_TEMPLATE, aroundhomeCategoryProduct, aroundhomePayload, aroundhomeProduct, aroundhomeTemplateOptions, aroundhomeTemplateWith } from "../shared/aroundhome";
import { AROUNDHOME_AT_MIRROR, AROUNDHOME_AT_PRESET, AROUNDHOME_EW_PRESET, AROUNDHOME_PRESET, CALL_QA_PRESETS, carriedFollowUp, dataOriginFollowUpOf, presetByKey, presetForCampaign, presetMatchingName } from "../shared/call-qa-presets";
import { QUESTION_SCOPES, SCOPE_LABEL, answerQuestionsHeuristically, applyQuestionScope, decideByQuestions, isDecideSentenceQuestion, isPhoneHandoverQuestion, isTimeframeQuestion, normalizeQuestions, questionTopic, scopeApplies, transcriptCovers, type QualificationAnswer } from "../shared/call-qualification";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 526 – Wunsch vom 18.12.: „Bei Aroundhome habe ich dir ja auch Energieberatung gegeben. Dann habe ich dir noch Wintergarten gegeben,
 * Alarmanlage, Treppenlifts. Diese Leads will ich jetzt auch ausliefern über die Software … Die kommen auch von OnDialer.“
 * Energieberatung und Wintergarten hatten seit Version 467 eine Vorlage – für Alarmanlage und Treppenlift fehlte sie. Neu:
 * 1. Vorlage „Aroundhome – Alarmanlage & Treppenlift“ für eine eigene Kampagne (die anderen Kampagnen bleiben, wie sie sind).
 * 2. „Gilt für“ kennt Alarmanlage und Treppenlift.
 * 3. Eigentümer ist hier „Prüfen“ statt K.-o. – laut Aroundhome geht ein Treppenlift auch zur Miete (mit Zustimmung des Vermieters) und eine
 *    Alarmanlage auch in einer Wohnung. Ein Nein geht zu einem Menschen.
 * Alle Namen und Nummern sind erfunden. Den ganzen Ablauf mit Datenbank prüft der Ablauf-Test „v526.“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const AT = AROUNDHOME_AT_PRESET;
const question = (key: string) => AT.questions.find((item) => item.key === key)!;

/** Ein gutes Gespräch über einen Treppenlift (erfunden). */
const LIFT = [
  "Mitarbeiter: Guten Tag, hier ist Maya Becker von HausKompass. Sie hatten sich für einen Treppenlift interessiert – besteht noch Interesse?",
  "Kunde: Ja, gerne.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, ich bin Eigentümer.",
  "Mitarbeiter: Für wen soll der Lift sein, und ist die Treppe gerade oder kurvig?",
  "Kunde: Für meine Mutter, die Treppe ist kurvig und geht ins Obergeschoss.",
  "Mitarbeiter: Wann möchten Sie umsetzen?",
  "Kunde: In zwei Monaten.",
  "Mitarbeiter: Passt ein Termin bei Ihnen vor Ort?",
  "Kunde: Ja, gerne, nächste Woche.",
  "Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.",
  "Kunde: Passt.",
  "Mitarbeiter: Liegt Ihnen noch etwas am Herzen?",
  "Kunde: Nein, alles gut.",
].join("\n");
/** Ein gutes Gespräch über eine Alarmanlage (erfunden). */
const ALARM = LIFT
  .replace("Sie hatten sich für einen Treppenlift interessiert – besteht noch Interesse?", "Sie hatten sich für eine Alarmanlage interessiert – besteht noch Interesse?")
  .replace("Mitarbeiter: Für wen soll der Lift sein, und ist die Treppe gerade oder kurvig?", "Mitarbeiter: Wo soll die Anlage hin?")
  .replace("Kunde: Für meine Mutter, die Treppe ist kurvig und geht ins Obergeschoss.", "Kunde: Ins Einfamilienhaus, am liebsten per Funk und mit Kamera.");
/** Mieter, der Vermieter ist einverstanden (erfunden). */
const TENANT = LIFT.replace("Mitarbeiter: Sind Sie Eigentümer des Hauses?\nKunde: Ja, ich bin Eigentümer.", "Mitarbeiter: Sind Sie Eigentümer des Hauses?\nKunde: Nein, wir wohnen zur Miete. Der Vermieter ist aber einverstanden.");

describe("v526 – Vorlage „Aroundhome – Alarmanlage & Treppenlift“", () => {
  it("steht bei den anderen Aroundhome-Vorlagen – die bisherigen bleiben in ihrer Reihenfolge", () => {
    expect(CALL_QA_PRESETS.map((preset) => preset.key)).toEqual(["pv-hauskompass", "wattfox-pv-wp", "aroundhome-pv-wp", "aroundhome-energie-wintergarten", "aroundhome-alarmanlage-treppenlift", "waermekraft-wp", "hyper-energie-pv"]);
    expect(presetByKey("aroundhome-alarmanlage-treppenlift")).toBe(AT);
    expect(AT).toMatchObject({ label: "Aroundhome – Alarmanlage & Treppenlift", campaignName: "Aroundhome Alarmanlage und Treppenlift", dataOriginFollowUp: true, productOf: "aroundhome-pv-wp" });
    expect(AT.matchWords).toBeUndefined(); // kein Kunden-Wort: Am Namen „Aroundhome“ allein hängt weiter die Vorlage für Photovoltaik & Wärmepumpe
    expect(AT.description.startsWith("Für eine eigene Kampagne – die Leads gehen an Aroundhome. ")).toBe(true);
    expect(AT.description.split(" · ")).toHaveLength(AT.questions.length); // ein Punkt je Prüffrage – so steht es auf der Karte unter „Vorlagen“
  });

  it("Kriterien und Prüffragen sind dieselben elf Punkte in derselben Reihenfolge – zusammen 100 Punkte", () => {
    expect(AT.questions).toHaveLength(11); expect(AT.criteria).toHaveLength(11);
    expect(AROUNDHOME_AT_MIRROR.map(([key]) => key)).toEqual(AT.questions.map((item) => item.key));
    expect(AROUNDHOME_AT_MIRROR.map(([, key]) => key)).toEqual(AT.criteria.map((item) => item.key));
    expect(Object.fromEntries(AT.criteria.map((item) => [item.key, item.weight]))).toEqual({ hauskompass: 10, eigentuemer: 15, interesse: 15, bedarf_alarmanlage: 5, bedarf_treppenlift: 5, zeitrahmen: 15, satz_bei_unsicherheit: 5, vor_ort_termin: 10, anruf_aroundhome: 10, herzensfrage: 5, nachhaken: 5 });
    expect(AT.criteria.reduce((sum, item) => sum + item.weight, 0)).toBe(100);
  });

  it("Regeln: Interesse und Umsetzung sind K.-o., Eigentümer „Prüfen“ (Miete geht hier) – je Produkt eine Frage nur zur Auswertung", () => {
    expect(Object.fromEntries(AT.questions.map((item) => [item.key, item.rule]))).toEqual({ hauskompass_genannt: "required", eigentuemer: "review", interesse_produkt: "ko", bedarf_alarmanlage: "info", bedarf_treppenlift: "info", umsetzung_6_monate: "ko", satz_bei_unsicherheit: "review", vor_ort_termin: "required", anruf_aroundhome: "required", herzensfrage: "info", nachhaken: "review" });
    expect(Object.fromEntries(AT.questions.filter((item) => item.onlyFor).map((item) => [item.key, item.onlyFor]))).toEqual({ bedarf_alarmanlage: "alarmanlage", bedarf_treppenlift: "treppenlift" });
    expect(question("interesse_produkt").onlyFor).toBeUndefined(); // EINE K.-o.-Frage für beide Produkte
    expect(question("interesse_produkt").hint).toContain("eines reicht für Ja");
    expect(question("eigentuemer").label).toMatch(/Eigentümer/); // die festen Regeln zum Eigentümer greifen am Wortlaut
    for (const part of ["zur Miete", "Vermieter", "Eigentümergemeinschaft", "kein K.-o."]) expect(question("eigentuemer").hint, part).toContain(part);
    // nichts von Photovoltaik oder Wärmepumpe
    for (const key of ["kein_asbest", "waermepumpe_gefragt", "photovoltaik_gefragt"]) expect(AT.questions.some((item) => item.key === key), key).toBe(false);
    expect(AT.questions.map((item) => `${item.label} ${item.hint ?? ""}`).join(" ")).not.toMatch(/PV-Anlage|Photovoltaik|Wärmepumpe|Asbest/);
  });

  it("die allgemeinen Punkte kommen wörtlich aus „Aroundhome – Photovoltaik & Wärmepumpe“ (derselbe Kunde, dieselben Vorgaben)", () => {
    for (const key of ["hauskompass_genannt", "umsetzung_6_monate", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]) expect(question(key), key).toEqual(AROUNDHOME_PRESET.questions.find((item) => item.key === key));
    for (const key of ["hauskompass", "zeitrahmen", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]) {
      const own = AT.criteria.find((item) => item.key === key)!; const base = AROUNDHOME_PRESET.criteria.find((item) => item.key === key)!;
      expect({ label: own.label, description: own.description }, key).toEqual({ label: base.label, description: base.description });
    }
    // die zwei anderen Aroundhome-Vorlagen sind unverändert
    expect(AROUNDHOME_PRESET.questions.find((item) => item.key === "eigentuemer")!.rule).toBe("ko"); expect(AROUNDHOME_EW_PRESET.questions.find((item) => item.key === "eigentuemer")!.rule).toBe("ko");
  });

  it("Anweisung an die KI: nummeriert von 1 bis 11, keine leere Zeile, unter 4000 Zeichen", () => {
    const lines = AT.instructions.split("\n");
    expect(lines).toHaveLength(17); for (const line of lines) expect(line.trim().length, line.slice(0, 40)).toBeGreaterThan(20);
    expect(lines.filter((line) => /^\d+\) /.test(line)).map((line) => Number(line.split(")")[0]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(lines[0]).toContain("Alarmanlage, Treppenlift oder beides");
    expect(AT.instructions).toContain("Bei Treppenlift und Alarmanlage geht es auch zur Miete"); expect(AT.instructions).toContain("Klar werden muss, dass Aroundhome anruft");
    expect(AT.instructions.length).toBeLessThanOrEqual(4000); expect(AT.instructions).not.toContain("undefined");
    for (const item of AT.questions) { expect(item.label.length, item.key).toBeLessThanOrEqual(200); expect((item.hint ?? "").length, item.key).toBeLessThanOrEqual(500); }
    expect(normalizeQuestions(AT.questions)).toEqual(AT.questions); // Speichern lässt die Fragen, wie sie sind
  });

  it("die festen Regeln hängen am Wortlaut – sie gelten auch hier: „telefonisch“, der Satz bei Unsicherheit, die Frist in Monaten", () => {
    expect(isPhoneHandoverQuestion(question("anruf_aroundhome"))).toBe(true);
    expect(isDecideSentenceQuestion(question("satz_bei_unsicherheit"))).toBe(true);
    expect(isTimeframeQuestion(question("umsetzung_6_monate"))).toBe(true);
    expect(questionTopic(question("bedarf_alarmanlage").label)).toBe("Alarmanlage: Vorhaben"); expect(questionTopic(question("bedarf_treppenlift").label)).toBe("Treppenlift: Bedarf");
    expect(questionTopic(question("interesse_produkt").label)).toBe("Interesse");
  });
});

describe("v526 – „Gilt für“ kennt Alarmanlage und Treppenlift", () => {
  it("sechs Produkte, in fester Reihenfolge – die vier bisherigen vorn", () => {
    expect(QUESTION_SCOPES).toEqual(["photovoltaik", "waermepumpe", "energieberatung", "wintergarten", "alarmanlage", "treppenlift"]);
    expect(SCOPE_LABEL.alarmanlage).toBe("Alarmanlage"); expect(SCOPE_LABEL.treppenlift).toBe("Treppenlift");
  });

  it("die Software erkennt am Gesprächstext, um welches Produkt es geht", () => {
    expect(transcriptCovers(LIFT, "treppenlift")).toBe(true); expect(transcriptCovers(LIFT, "alarmanlage")).toBe(false);
    expect(transcriptCovers(ALARM, "alarmanlage")).toBe(true); expect(transcriptCovers(ALARM, "treppenlift")).toBe(false);
    for (const text of ["Es geht um einen Sitzlift.", "ein PLATTFORMLIFT für den Rollstuhl", "Treppenlifte", "ein Hublift draußen"]) expect(transcriptCovers(text, "treppenlift"), text).toBe(true);
    for (const text of ["Alarmanlagen", "wegen dem Einbruchschutz", "eine Einbruchmeldeanlage", "ein Alarmsystem"]) expect(transcriptCovers(text, "alarmanlage"), text).toBe(true);
    expect(transcriptCovers("Wir bauen einen Aufzug ein.", "treppenlift")).toBe(false); expect(transcriptCovers("Der Lift im Hotel.", "treppenlift")).toBe(false);
    // die bisherigen bleiben, wie sie waren
    expect(transcriptCovers(LIFT, "photovoltaik")).toBe(false); expect(transcriptCovers(LIFT, "wintergarten")).toBe(false); expect(transcriptCovers("eine PV-Anlage", "photovoltaik")).toBe(true);
  });

  it("die Frage zum anderen Produkt entfällt – sie zählt als erfüllt; Photovoltaik-Fragen entfallen beim Lead „Treppenlift“", () => {
    const open: Record<string, QualificationAnswer> = { bedarf_alarmanlage: { answer: "nein" }, bedarf_treppenlift: { answer: "nein" } };
    const lift = applyQuestionScope(AT.questions, open, LIFT);
    expect(lift.bedarf_alarmanlage).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Alarmanlage." }); expect(lift.bedarf_treppenlift).toEqual({ answer: "nein" });
    const alarm = applyQuestionScope(AT.questions, open, ALARM);
    expect(alarm.bedarf_treppenlift).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Treppenlift." }); expect(alarm.bedarf_alarmanlage).toEqual({ answer: "nein" });
    expect(scopeApplies("photovoltaik", "Wir haben auch eine Photovoltaikanlage auf dem Dach.", "Treppenlift")).toBe(false); // wie bei Wärmepumpe (v496)
    expect(scopeApplies("photovoltaik", "Wir haben auch eine Photovoltaikanlage auf dem Dach.", "Photovoltaik")).toBe(true);
  });

  it("Speichern behält die neuen Werte und verwirft Unbekanntes", () => {
    const saved = normalizeQuestions([{ label: "Frage A", onlyFor: "alarmanlage" }, { label: "Frage B", onlyFor: "treppenlift" }, { label: "Frage C", onlyFor: "klimaanlage" as never }]);
    expect(saved.map((item) => item.onlyFor ?? null)).toEqual(["alarmanlage", "treppenlift", null]);
  });

  it("beide Stellen, an denen Prüffragen gespeichert werden, nehmen die neuen Werte an", () => {
    const routers = read("./routers.ts");
    expect(routers.split('onlyFor: z.enum(["photovoltaik", "waermepumpe", "energieberatung", "wintergarten", "alarmanlage", "treppenlift"])').length - 1).toBe(2);
  });
});

describe("v526 – Auswertung nach Stichwörtern (Vorschau, ohne KI)", () => {
  it("ein gutes Gespräch je Produkt wird grün – die Frage zum anderen Produkt entfällt", () => {
    for (const [name, text, scoped, dropped] of [["Treppenlift", LIFT, "bedarf_treppenlift", "bedarf_alarmanlage"], ["Alarmanlage", ALARM, "bedarf_alarmanlage", "bedarf_treppenlift"]] as const) {
      const answers = answerQuestionsHeuristically(AT.questions, text);
      expect(Object.fromEntries(AT.questions.map((item) => [item.key, answers[item.key]?.answer])), name).toEqual(Object.fromEntries(AT.questions.map((item) => [item.key, "ja"])));
      expect(answers[dropped].note, name).toMatch(/^Entfällt – im Gespräch geht es nicht um /); expect(answers[scoped].note ?? "", name).not.toMatch(/^Entfällt/);
      expect(decideByQuestions(AT.questions, answers)?.decision, name).toBe("freigegeben");
    }
    expect(answerQuestionsHeuristically(AT.questions, LIFT).bedarf_treppenlift.note).toBe("Der Bedarf für den Treppenlift wurde besprochen");
    expect(answerQuestionsHeuristically(AT.questions, ALARM).bedarf_alarmanlage.note).toBe("Das Vorhaben für die Alarmanlage wurde besprochen");
  });

  it("Mieter: kein K.-o. – ein Mensch hört rein; kein Interesse oder erst in zwei Jahren: zurückgewiesen; ohne „telefonisch“: zurückgewiesen", () => {
    const tenant = answerQuestionsHeuristically(AT.questions, TENANT);
    expect(tenant.eigentuemer.answer).not.toBe("ja");
    expect(decideByQuestions(AT.questions, { ...tenant, eigentuemer: { answer: "nein", note: "Der Kunde wohnt zur Miete." } })).toMatchObject({ decision: "pruefen", reason: "Prüffrage „Ist der Kunde Eigentümer der Immobilie (oder ist der Eigentümer einverstanden)?“ = Nein – bitte reinhören" });
    expect(decideByQuestions(AT.questions, answerQuestionsHeuristically(AT.questions, LIFT.replace("Kunde: Ja, gerne.\n", "Kunde: Nein, kein Interesse.\n")))?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(AT.questions, answerQuestionsHeuristically(AT.questions, LIFT.replace("Kunde: In zwei Monaten.", "Kunde: In zwei Jahren.")))?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(AT.questions, answerQuestionsHeuristically(AT.questions, LIFT.replace("wird sich telefonisch bei Ihnen melden", "wird sich bei Ihnen melden")))?.decision).toBe("zurueckgewiesen");
    // die Frage nur zur Auswertung entscheidet nichts: Bedarf nicht geklärt → trotzdem grün
    const vague = answerQuestionsHeuristically(AT.questions, LIFT.replace("Mitarbeiter: Für wen soll der Lift sein, und ist die Treppe gerade oder kurvig?\nKunde: Für meine Mutter, die Treppe ist kurvig und geht ins Obergeschoss.\n", ""));
    expect(vague.bedarf_treppenlift.answer).toBe("nein"); expect(decideByQuestions(AT.questions, vague)?.decision).toBe("freigegeben");
  });
});

describe("v526 – welche Vorlage passt zum Namen einer Kampagne?", () => {
  it("ein Produkt-Wort ist genauer als der Kunde – ein anderer Kunde im Namen behält seine Vorlage", () => {
    for (const name of ["Aroundhome Alarmanlage und Treppenlift", "Aroundhome Treppenlift", "Golden Leads Alarmanlagen", "Treppenlifte Süd", "AROUNDHOME ALARMANLAGE"]) expect(presetMatchingName(name)?.key, name).toBe("aroundhome-alarmanlage-treppenlift");
    for (const name of ["Aroundhome Wintergarten", "Golden Leads Energieberatung"]) expect(presetMatchingName(name)?.key, name).toBe("aroundhome-energie-wintergarten");
    for (const name of ["Aroundhome", "Aroundhome PV"]) expect(presetMatchingName(name)?.key, name).toBe("aroundhome-pv-wp");
    for (const name of ["Wattfox Alarmanlage", "Wattfox Treppenlift"]) expect(presetMatchingName(name)?.key, name).toBe("wattfox-pv-wp");
    expect(presetForCampaign("Golden Leads Treppenlift")).toBe(AT);
  });

  it("„einmal nachhaken“ bei „Woher haben Sie meine Daten?“ wie bei Aroundhome – die eigene Einstellung geht vor", () => {
    expect(dataOriginFollowUpOf({ presetKey: "aroundhome-alarmanlage-treppenlift" }, "Golden Leads Treppenlift")).toBe(true);
    expect(dataOriginFollowUpOf({ presetKey: "aroundhome-alarmanlage-treppenlift", dataOriginFollowUp: false }, "Aroundhome Treppenlift")).toBe(false);
    expect(dataOriginFollowUpOf(null, "Golden Leads Treppenlift")).toBe(false); // am Namen zählt nur der Kunde – ein Produkt-Wort stellt nichts still um
    expect(carriedFollowUp({ name: "Golden Leads Treppenlift", presetKey: "aroundhome-alarmanlage-treppenlift" }, { name: "Golden Leads Treppenlift", presetKey: null })).toEqual({ dataOriginFollowUp: true });
  });
});

describe("v526 – Auslieferung an Aroundhome: Produkt aus der Lead-Kategorie", () => {
  it("Alarmanlage → 450, Treppenlift → 441 – am Namen der Kategorie, auch in der Mehrzahl", () => {
    for (const name of ["Alarmanlage", "Alarmanlagen", "ALARMANLAGE AA"]) expect(aroundhomeCategoryProduct(name), name).toBe(450);
    for (const name of ["Treppenlift", "Treppenlifte", "treppenlift TL"]) expect(aroundhomeCategoryProduct(name), name).toBe(441);
    expect(aroundhomeProduct({ lead_type: "Treppenlift", lead_type_shortcode: "TL" }, { product_id: "" })).toBe(441);
    expect(aroundhomeProduct({ lead_type: "Alarmanlage", lead_type_shortcode: "AA" }, { product_id: "" })).toBe(450);
  });

  it("die Anfrage trägt das Produkt – Kontaktdaten, Herkunft und Notiz gehen mit, ein Fragebogen nicht", () => {
    const options = aroundhomeTemplateOptions(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "12345" }))!;
    const values = { lead_id: "TL26", lead_type: "Treppenlift", lead_type_shortcode: "TL", first_name: "Erika", last_name: "Beispiel", email: "erika@beispiel.example", phone: "+49 30 5550526", postal_code: "10115", city: "Berlin", street: "Beispielweg 4", country_code: "DE", salutation: "Frau" };
    const lift = aroundhomePayload(values, options, new Date("2026-12-18T12:00:00Z"));
    expect(lift.missing).toEqual([]); expect(lift.product).toBe(441);
    expect(lift.payload.inquiry).toMatchObject({ partner_id: 12345, product: { id: 441 }, contact: { first_name: "Erika", last_name: "Beispiel", zip_code: "10115" }, tracking: { subid: "TL26", origin_url: "https://hauskompass.org/" } });
    expect(lift.payload.inquiry).not.toHaveProperty("questions"); expect(String(lift.payload.inquiry.note)).toContain("Telefonische Vorqualifizierung: Ja");
    const alarm = aroundhomePayload({ ...values, lead_type: "Alarmanlage", lead_type_shortcode: "AA" }, options, new Date("2026-12-18T12:00:00Z"));
    expect(alarm.missing).toEqual([]); expect(alarm.product).toBe(450); expect(alarm.payload.inquiry).not.toHaveProperty("questions");
  });
});

describe("v526 – Oberfläche und Hilfe", () => {
  it("die Karte unter „Vorlagen“, die Auswahl je Kampagne und „Gilt für“ kommen aus denselben Listen", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('<ul className="gs-presets">{CALL_QA_PRESETS.map((preset) =>');
    expect(page).toContain('{QUESTION_SCOPES.map((scope) => <option key={scope} value={scope}>nur {SCOPE_LABEL[scope]}</option>)}');
  });

  it("Hilfe: der Weg vom Anlegen der Kampagne bis zur Schnittstelle", () => {
    for (const ask of ["Wie richte ich Treppenlift für Aroundhome ein?", "alarmanlage vorlage", "Welche Prüffragen gelten bei Treppenliften?"]) expect(helpAnswer(ask), ask).toContain("Alarmanlage und Treppenlift für Aroundhome (seit Version 526)");
    const text = HELP_TOPICS.find((topic) => topic.id === "vorlage-alarmanlage-treppenlift-526")!.answer;
    for (const part of ["„Vorlagen“ → „Aroundhome – Alarmanlage & Treppenlift“ → „Als Kampagne anlegen“", "Alarmanlage (450)", "Treppenlift (441)", "„nur Alarmanlage“ und „nur Treppenlift“", "kein K.-o., sondern „Prüfen“", "„Endpoint hinzufügen“ → im Body „Vorlage Aroundhome“", "einen Fragebogen gibt es bei Aroundhome dafür nicht"]) expect(text, part).toContain(part);
    expect(HELP_TOPICS.filter((topic) => topic.id === "vorlage-alarmanlage-treppenlift-526")).toHaveLength(1);
    // die Hilfe zu Energieberatung & Wintergarten bleibt, wo sie war
    expect(helpAnswer("Wie richte ich Energieberatung für Aroundhome ein?")).toContain("Energieberatung und Wintergarten für Aroundhome (seit Version 467)");
  });
});
