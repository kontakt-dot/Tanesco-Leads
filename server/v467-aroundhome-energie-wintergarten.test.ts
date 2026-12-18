import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_TEMPLATE, aroundhomeCategoryProduct, aroundhomePayload, aroundhomeProduct, aroundhomeTemplateOptions, aroundhomeTemplateWith } from "../shared/aroundhome";
import { AROUNDHOME_EW_MIRROR, AROUNDHOME_EW_PRESET, AROUNDHOME_MIRROR, AROUNDHOME_PRESET, CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, carriedFollowUp, customerPresetMatchingName, dataOriginFollowUpOf, presetByKey, presetForCampaign, presetMatchingName } from "../shared/call-qa-presets";
import { QUESTION_SCOPES, SCOPE_LABEL, answerQuestionsHeuristically, applyQuestionScope, decideByQuestions, isDecideSentenceQuestion, isPhoneHandoverQuestion, isTimeframeQuestion, normalizeQuestions, requirePhoneWord, transcriptCovers, type QualificationAnswer } from "../shared/call-qualification";

/**
 * Version 467 – Frage vom 09.12.: „Wenn ich jetzt beispielsweise noch Energieberatung, Wintergarten für Aroundhome einfügen möchte – wie mache ich das?“
 * und danach: „Ja, von Golden Leads kommen die – bereite das extra vor.“
 * 1. Eine eigene Vorlage „Aroundhome – Energieberatung & Wintergarten“ (Prüffragen und Kriterien je Produkt). An den laufenden Kampagnen ändert sich
 *    nichts, bis jemand die Vorlage übernimmt.
 * 2. „Gilt nur bei“ kennt Energieberatung und Wintergarten.
 * 3. „Produkt bei Aroundhome: aus der Lead-Kategorie“ erkennt die zwei Produkte (und die anderen der Liste) am Namen der Kategorie.
 * Alle Namen und Nummern erfunden. Den ganzen Ablauf mit Datenbank prüft der Ablauf-Test „v467.“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const EW = AROUNDHOME_EW_PRESET;
const question = (key: string) => EW.questions.find((item) => item.key === key)!;

/** Ein gutes Gespräch über einen Wintergarten (erfunden). */
const WINTER = [
  "Mitarbeiter: Guten Tag, hier ist Maya Becker von HausKompass. Sie hatten sich für einen Wintergarten interessiert – besteht noch Interesse?",
  "Kunde: Ja, gerne.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, ich bin Eigentümer.",
  "Mitarbeiter: Was planen Sie – einen Warmwintergarten oder einen Kaltwintergarten?",
  "Kunde: Einen Warmwintergarten, etwa zwanzig Quadratmeter.",
  "Mitarbeiter: Wann möchten Sie umsetzen?",
  "Kunde: In zwei Monaten.",
  "Mitarbeiter: Passt ein Termin bei Ihnen vor Ort?",
  "Kunde: Ja, gerne, nächste Woche.",
  "Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.",
  "Kunde: Passt.",
  "Mitarbeiter: Liegt Ihnen noch etwas am Herzen?",
  "Kunde: Nein, alles gut.",
].join("\n");
/** Ein gutes Gespräch über eine Energieberatung (erfunden). */
const ENERGY = WINTER
  .replace("Sie hatten sich für einen Wintergarten interessiert – besteht noch Interesse?", "Sie hatten sich für eine Energieberatung interessiert – besteht noch Interesse?")
  .replace("Mitarbeiter: Was planen Sie – einen Warmwintergarten oder einen Kaltwintergarten?", "Mitarbeiter: Worum geht es Ihnen dabei?")
  .replace("Kunde: Einen Warmwintergarten, etwa zwanzig Quadratmeter.", "Kunde: Wir wollen das Haus sanieren und brauchen dafür Fördermittel.");

describe("v467 – Vorlage „Aroundhome – Energieberatung & Wintergarten“", () => {
  it("steht als vierte Vorlage bereit – die drei bisherigen bleiben an ihrem Platz", () => {
    expect(CALL_QA_PRESETS.map((preset) => preset.key).slice(0, 4)).toEqual(["pv-hauskompass", "wattfox-pv-wp", "aroundhome-pv-wp", "aroundhome-energie-wintergarten"]); // v485: dahinter „Wärmekraft – Wärmepumpe“
    expect(CALL_QA_PRESETS.slice(0, 3)).toEqual([PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET, AROUNDHOME_PRESET]);
    expect(presetByKey("aroundhome-energie-wintergarten")).toBe(EW);
    expect(EW).toMatchObject({ label: "Aroundhome – Energieberatung & Wintergarten", campaignName: "Aroundhome Energieberatung und Wintergarten", dataOriginFollowUp: true, productOf: "aroundhome-pv-wp" });
    expect(EW.matchWords).toBeUndefined(); // kein Kunden-Wort: Am Namen „Aroundhome“ allein hängt weiter die Vorlage für Photovoltaik & Wärmepumpe
    expect(EW.description.startsWith("Für eine eigene Kampagne – die Leads gehen an Aroundhome. ")).toBe(true);
    expect(EW.description.split(" · ")).toHaveLength(EW.questions.length); // ein Punkt je Prüffrage – so steht es auf der Karte unter „Vorlagen“
  });

  it("Kriterien und Prüffragen sind dieselben elf Punkte in derselben Reihenfolge – zusammen 100 Punkte", () => {
    expect(EW.questions).toHaveLength(11); expect(EW.criteria).toHaveLength(11);
    expect(AROUNDHOME_EW_MIRROR.map(([key]) => key)).toEqual(EW.questions.map((item) => item.key));
    expect(AROUNDHOME_EW_MIRROR.map(([, key]) => key)).toEqual(EW.criteria.map((item) => item.key));
    expect(EW.criteria.reduce((sum, item) => sum + item.weight, 0)).toBe(100);
    expect(Object.fromEntries(EW.criteria.map((item) => [item.key, item.weight]))).toEqual({ hauskompass: 10, eigentuemer: 15, interesse: 15, bedarf_energieberatung: 5, bedarf_wintergarten: 5, zeitrahmen: 15, satz_bei_unsicherheit: 5, vor_ort_termin: 10, anruf_aroundhome: 10, herzensfrage: 5, nachhaken: 5 });
    expect(new Set(EW.questions.map((item) => item.key)).size).toBe(11); expect(new Set(EW.criteria.map((item) => item.key)).size).toBe(11);
  });

  it("Regeln: Eigentümer, Interesse und Umsetzung sind K.-o.; je Produkt eine Frage nur zur Auswertung", () => {
    expect(Object.fromEntries(EW.questions.map((item) => [item.key, item.rule]))).toEqual({ hauskompass_genannt: "required", eigentuemer: "ko", interesse_produkt: "ko", bedarf_energieberatung: "info", bedarf_wintergarten: "info", umsetzung_6_monate: "ko", satz_bei_unsicherheit: "review", vor_ort_termin: "required", anruf_aroundhome: "required", herzensfrage: "info", nachhaken: "review" });
    expect(Object.fromEntries(EW.questions.filter((item) => item.onlyFor).map((item) => [item.key, item.onlyFor]))).toEqual({ bedarf_energieberatung: "energieberatung", bedarf_wintergarten: "wintergarten" });
    // EINE K.-o.-Frage für beide Produkte: ein Nein zum nebenbei angebotenen zweiten Produkt darf kein K.-o. sein
    expect(question("interesse_produkt").label).toBe("Hat der Kunde Interesse am Produkt (Energieberatung bzw. Wintergarten)?"); expect(question("interesse_produkt").onlyFor).toBeUndefined();
    expect(question("interesse_produkt").hint).toContain("eines von beiden reicht für Ja");
    // nichts von Photovoltaik oder Wärmepumpe
    for (const key of ["kein_asbest", "waermepumpe_gefragt", "photovoltaik_gefragt"]) { expect(EW.questions.some((item) => item.key === key), key).toBe(false); expect(EW.criteria.some((item) => item.key === key), key).toBe(false); }
    expect(EW.questions.map((item) => `${item.label} ${item.hint ?? ""}`).join(" ")).not.toMatch(/PV-Anlage|Photovoltaik|Wärmepumpe|Asbest/);
    expect(EW.criteria.map((item) => `${item.label} ${item.description}`).join(" ")).not.toMatch(/PV-Anlage|Photovoltaik|Wärmepumpe|Asbest/);
  });

  it("die allgemeinen Punkte kommen wörtlich aus „Aroundhome – Photovoltaik & Wärmepumpe“ (derselbe Kunde, dieselben Vorgaben)", () => {
    for (const key of ["hauskompass_genannt", "eigentuemer", "umsetzung_6_monate", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]) expect(question(key), key).toEqual(AROUNDHOME_PRESET.questions.find((item) => item.key === key));
    for (const key of ["hauskompass", "eigentuemer", "zeitrahmen", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]) {
      const own = EW.criteria.find((item) => item.key === key)!; const base = AROUNDHOME_PRESET.criteria.find((item) => item.key === key)!;
      expect({ label: own.label, description: own.description }, key).toEqual({ label: base.label, description: base.description });
    }
    // die Vorlage für Photovoltaik & Wärmepumpe selbst ist unverändert: elf Punkte, dieselben Schlüssel
    expect(AROUNDHOME_MIRROR.map(([key]) => key)).toEqual(["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]);
    expect(AROUNDHOME_PRESET.questions.find((item) => item.key === "satz_bei_unsicherheit")!.label).toContain("ob Sie eine PV-Anlage besitzen wollen oder nicht");
  });

  it("Anweisung an die KI: nummeriert von 1 bis 11, keine leere Zeile, die übernommenen Zeilen sind dabei", () => {
    const lines = EW.instructions.split("\n");
    expect(lines).toHaveLength(17); for (const line of lines) expect(line.trim().length, line.slice(0, 40)).toBeGreaterThan(20);
    expect(lines.filter((line) => /^\d+\) /.test(line)).map((line) => Number(line.split(")")[0]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (const line of lines.filter((item) => /^\d+\) /.test(item))) expect(line.replace(/^\d+\) /, "").length, line.slice(0, 40)).toBeGreaterThan(40); // keine Nummer ohne Text
    const base = AROUNDHOME_PRESET.instructions.split("\n").map((line) => line.replace(/^\d+\) /, ""));
    for (const start of ["HausKompass genannt:", "Eigentümer:", "Umsetzung:", "Termin vor Ort:", "Aroundhome meldet sich telefonisch:" /* v484: Stelle egal */, "Am Ende fragt der Mitarbeiter", "Der Mitarbeiter darf sagen", "Der Service ist", "Schreibe die Belege"]) {
      const wanted = base.find((line) => line.startsWith(start)); expect(wanted, start).toBeTruthy(); expect(EW.instructions, start).toContain(wanted!);
    }
    expect(lines[0]).toContain("Energieberatung, Wintergarten oder beides"); expect(EW.instructions).toContain("Klar werden muss, dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“)"); /* v513 (Entscheidung A) */
    expect(EW.instructions).toContain("Photovoltaik, Wärmepumpe, Dachfläche, Asbest, die Zahl der Angebote oder „alle Fragen gestellt“ werden in dieser Kampagne NICHT geprüft");
    expect(EW.instructions).not.toContain("undefined");
  });

  it("alles passt in die Eingabemaske – bei jeder Vorlage (sonst ließe sich eine Kampagne danach nicht mehr speichern)", () => {
    for (const preset of CALL_QA_PRESETS) {
      expect(preset.instructions.length, preset.key).toBeLessThanOrEqual(4000);
      for (const item of preset.questions) { expect(item.label.length, item.key).toBeLessThanOrEqual(200); expect((item.hint ?? "").length, item.key).toBeLessThanOrEqual(500); expect(item.key.length, item.key).toBeLessThanOrEqual(48); }
      for (const item of preset.criteria) { expect(item.label.length, item.key).toBeLessThanOrEqual(160); expect(item.description.length, item.key).toBeLessThanOrEqual(2000); expect(item.key.length, item.key).toBeLessThanOrEqual(48); }
    }
    expect(normalizeQuestions(EW.questions)).toEqual(EW.questions); // Speichern lässt die Fragen, wie sie sind
  });

  it("die festen Regeln hängen am Wortlaut – sie gelten damit auch hier: „telefonisch“, der Satz bei Unsicherheit, die Frist in Monaten", () => {
    expect(isPhoneHandoverQuestion(question("anruf_aroundhome"))).toBe(true);
    expect(isDecideSentenceQuestion(question("satz_bei_unsicherheit"))).toBe(true);
    expect(isTimeframeQuestion(question("umsetzung_6_monate"))).toBe(true);
    // „Ja“ der KI ohne das Wort „telefonisch“ im Gesprächstext → unklar (bitte reinhören)
    const yes: Record<string, QualificationAnswer> = { anruf_aroundhome: { answer: "ja", note: "Der Kunde ist einverstanden." } };
    expect(requirePhoneWord(EW.questions, yes, "Mitarbeiter: Aroundhome meldet sich bei Ihnen. Kunde: Ja.").anruf_aroundhome.answer).toBe("unklar");
    expect(requirePhoneWord(EW.questions, yes, WINTER).anruf_aroundhome.answer).toBe("ja");
  });
});

describe("v467 – „gilt nur bei“ kennt Energieberatung und Wintergarten", () => {
  it("vier Produkte, in fester Reihenfolge", () => {
    expect(QUESTION_SCOPES).toEqual(["photovoltaik", "waermepumpe", "energieberatung", "wintergarten", "alarmanlage", "treppenlift" /* v526 */]);
    expect(SCOPE_LABEL).toEqual({ photovoltaik: "Photovoltaik", waermepumpe: "Wärmepumpe", energieberatung: "Energieberatung", wintergarten: "Wintergarten", alarmanlage: "Alarmanlage", treppenlift: "Treppenlift" /* v526 */ });
  });

  it("die Software erkennt am Gesprächstext, um welches Produkt es geht", () => {
    expect(transcriptCovers(WINTER, "wintergarten")).toBe(true); expect(transcriptCovers(WINTER, "energieberatung")).toBe(false);
    expect(transcriptCovers(ENERGY, "energieberatung")).toBe(true); expect(transcriptCovers(ENERGY, "wintergarten")).toBe(false);
    for (const text of ["Es geht um unsere Wintergärten.", "ein WINTERGARTEN"]) expect(transcriptCovers(text, "wintergarten"), text).toBe(true);
    for (const text of ["Der Energieberater kommt vorbei.", "Sie brauchen einen Sanierungsfahrplan.", "wegen dem Energieausweis"]) expect(transcriptCovers(text, "energieberatung"), text).toBe(true);
    expect(transcriptCovers("Wir beraten Sie zur Photovoltaik.", "energieberatung")).toBe(false);
    // die zwei bisherigen bleiben, wie sie waren
    expect(transcriptCovers("eine PV-Anlage", "photovoltaik")).toBe(true); expect(transcriptCovers(WINTER, "photovoltaik")).toBe(false); expect(transcriptCovers("eine Wärmepumpe", "waermepumpe")).toBe(true);
  });

  it("die Frage zum anderen Produkt entfällt – sie zählt als erfüllt", () => {
    const open: Record<string, QualificationAnswer> = { bedarf_energieberatung: { answer: "nein" }, bedarf_wintergarten: { answer: "nein" } };
    const winter = applyQuestionScope(EW.questions, open, WINTER);
    expect(winter.bedarf_energieberatung).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Energieberatung." }); expect(winter.bedarf_wintergarten).toEqual({ answer: "nein" });
    const energy = applyQuestionScope(EW.questions, open, ENERGY);
    expect(energy.bedarf_wintergarten).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Wintergarten." }); expect(energy.bedarf_energieberatung).toEqual({ answer: "nein" });
  });

  it("Speichern behält die neuen Werte und verwirft Unbekanntes", () => {
    const saved = normalizeQuestions([{ label: "Frage A", onlyFor: "energieberatung" }, { label: "Frage B", onlyFor: "wintergarten" }, { label: "Frage C", onlyFor: "photovoltaik" }, { label: "Frage D", onlyFor: "klimaanlage" as never /* v526: Treppenlift gibt es seit Version 526 */ }, { label: "Frage E", onlyFor: null }]);
    expect(saved.map((item) => item.onlyFor ?? null)).toEqual(["energieberatung", "wintergarten", "photovoltaik", null, null]);
  });

  it("Auswertung nach Stichwörtern (Vorschau, ohne KI): ein gutes Gespräch je Produkt wird grün", () => {
    for (const [name, text, scoped, dropped] of [["Wintergarten", WINTER, "bedarf_wintergarten", "bedarf_energieberatung"], ["Energieberatung", ENERGY, "bedarf_energieberatung", "bedarf_wintergarten"]] as const) {
      const answers = answerQuestionsHeuristically(EW.questions, text);
      expect(Object.fromEntries(EW.questions.map((item) => [item.key, answers[item.key]?.answer])), name).toEqual(Object.fromEntries(EW.questions.map((item) => [item.key, "ja"])));
      expect(answers[dropped].note, name).toMatch(/^Entfällt – im Gespräch geht es nicht um /); expect(answers[scoped].note ?? "", name).not.toMatch(/^Entfällt/);
      expect(decideByQuestions(EW.questions, answers)?.decision, name).toBe("freigegeben");
    }
    expect(answerQuestionsHeuristically(EW.questions, ENERGY).bedarf_energieberatung.note).toBe("Der Anlass für die Energieberatung wurde besprochen");
    // kein Eigentümer → K.-o.; kein Wort „telefonisch“ → zurückgewiesen (Pflicht); Kunde will erst in zwei Jahren → K.-o.
    expect(decideByQuestions(EW.questions, answerQuestionsHeuristically(EW.questions, WINTER.replace("Kunde: Ja, ich bin Eigentümer.", "Kunde: Nein, ich bin Mieter.")))).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Ist der Kunde Eigentümer der Immobilie?“ = Nein" });
    expect(decideByQuestions(EW.questions, answerQuestionsHeuristically(EW.questions, WINTER.replace("wird sich telefonisch bei Ihnen melden", "wird sich bei Ihnen melden")))?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(EW.questions, answerQuestionsHeuristically(EW.questions, WINTER.replace("Kunde: In zwei Monaten.", "Kunde: In zwei Jahren.")))?.decision).toBe("zurueckgewiesen");
    // die Frage nur zur Auswertung entscheidet nichts: Anlass nicht geklärt → trotzdem grün
    const vague = answerQuestionsHeuristically(EW.questions, ENERGY.replace("Kunde: Wir wollen das Haus sanieren und brauchen dafür Fördermittel.", "Kunde: Das erzähle ich dann dem Berater."));
    expect(vague.bedarf_energieberatung.answer).toBe("nein"); expect(decideByQuestions(EW.questions, vague)?.decision).toBe("freigegeben");
  });
});

describe("v467 – welche Vorlage passt zum Namen einer Kampagne?", () => {
  it("ein Produkt-Wort ist genauer als der Kunde – ein anderer Kunde im Namen behält seine Vorlage", () => {
    for (const name of ["Aroundhome Energieberatung und Wintergarten", "Aroundhome Wintergarten", "Golden Leads Energieberatung", "golden leads winter-garten", "Energieberater Kampagne", "AROUNDHOME ENERGIEBERATUNG"]) expect(presetMatchingName(name)?.key, name).toBe("aroundhome-energie-wintergarten");
    for (const name of ["Aroundhome", "Aroundhome PV", "Around Home Wärmepumpe"]) expect(presetMatchingName(name)?.key, name).toBe("aroundhome-pv-wp");
    for (const name of ["Wattfox PV und WP", "Wattfox Wintergarten", "Wattfox Energieberatung"]) expect(presetMatchingName(name)?.key, name).toBe("wattfox-pv-wp");
    for (const name of ["Golden Leads", "Klimaanlage" /* v526: „Treppenlift“ hat seit Version 526 eine eigene Vorlage */, ""]) expect(presetMatchingName(name), name).toBeNull();
    expect(presetForCampaign("Golden Leads Wintergarten")).toBe(EW); expect(presetForCampaign("Golden Leads")).toBe(PV_HAUSKOMPASS_PRESET);
  });

  it("nur der Kunde im Namen (wie bis Version 466) – daran hängt „einmal nachhaken“", () => {
    expect(customerPresetMatchingName("Aroundhome Wintergarten")?.key).toBe("aroundhome-pv-wp"); expect(customerPresetMatchingName("Golden Leads Wintergarten")).toBeNull(); expect(customerPresetMatchingName("Wattfox Wintergarten")?.key).toBe("wattfox-pv-wp");
    // nichts stellt sich still um: Eine Kampagne, die nur „Wintergarten“ im Namen trägt, bekommt „einmal nachhaken“ nicht über den Namen
    expect(dataOriginFollowUpOf(null, "Golden Leads Wintergarten")).toBe(false); expect(dataOriginFollowUpOf({ presetKey: "pv-hauskompass" }, "Wintergarten Leads")).toBe(false);
    expect(dataOriginFollowUpOf({ presetKey: "wattfox-pv-wp" }, "Wattfox Wintergarten")).toBe(false);
    // mit der neuen Vorlage: ja (wie bei Aroundhome) – und es bleibt, wenn die Kampagne später eigene Fragen bekommt
    expect(dataOriginFollowUpOf({ presetKey: "aroundhome-energie-wintergarten" }, "Golden Leads Wintergarten")).toBe(true);
    expect(carriedFollowUp({ name: "Golden Leads Wintergarten", presetKey: "aroundhome-energie-wintergarten" }, { name: "Golden Leads Wintergarten", presetKey: null })).toEqual({ dataOriginFollowUp: true });
    expect(dataOriginFollowUpOf({ presetKey: "aroundhome-energie-wintergarten", dataOriginFollowUp: false }, "Aroundhome Wintergarten")).toBe(false); // die eigene Einstellung geht vor
    // die bisherigen Fälle unverändert
    expect(dataOriginFollowUpOf(null, "Aroundhome")).toBe(true); expect(dataOriginFollowUpOf({ presetKey: "aroundhome-pv-wp" }, "Golden Leads")).toBe(true); expect(dataOriginFollowUpOf(null, "Wattfox PV und WP")).toBe(false);
  });
});

describe("v467 – Produkt bei Aroundhome aus der Lead-Kategorie", () => {
  it("Energieberatung → 817, Wintergarten → 538 – am Namen der Kategorie, auch in der Mehrzahl", () => {
    expect(aroundhomeCategoryProduct("Energieberatung")).toBe(817); expect(aroundhomeCategoryProduct("Energieberater")).toBe(817);
    expect(aroundhomeCategoryProduct("Wintergarten")).toBe(538); expect(aroundhomeCategoryProduct("Wintergärten")).toBe(538); expect(aroundhomeCategoryProduct("WINTERGARTEN WG")).toBe(538);
    expect(aroundhomeCategoryProduct("Alarmanlagen")).toBe(450); expect(aroundhomeCategoryProduct("Treppenlifte")).toBe(441); expect(aroundhomeCategoryProduct("Klimaanlage")).toBe(498); expect(aroundhomeCategoryProduct("Dachdecker")).toBe(511); expect(aroundhomeCategoryProduct("Immobilienverkauf")).toBe(566);
    for (const name of ["", null, undefined, "Fenster", "Badsanierung", "Dachsanierung", "Heizung"]) expect(aroundhomeCategoryProduct(name), String(name)).toBeNull(); // nichts erraten
  });

  it("was in der Vorlage steht, geht vor; Photovoltaik und Wärmepumpe bleiben, wie sie waren", () => {
    const auto = { product_id: "" };
    expect(aroundhomeProduct({ lead_type: "Energieberatung", lead_type_shortcode: "EB" }, auto)).toBe(817);
    expect(aroundhomeProduct({ lead_type: "Wintergarten", lead_type_shortcode: "" }, auto)).toBe(538);
    expect(aroundhomeProduct({ lead_type: "Photovoltaik", lead_type_shortcode: "PV" }, auto)).toBe(30); expect(aroundhomeProduct({ lead_type: "Wärmepumpe", lead_type_shortcode: "WP" }, auto)).toBe(586); expect(aroundhomeProduct({ lead_type: "Photovoltaik & Wärmepumpe", lead_type_shortcode: "PVWP" }, auto)).toBe(30);
    expect(aroundhomeProduct({ lead_type: "Photovoltaik & Energieberatung", lead_type_shortcode: "" }, auto)).toBe(30); // Photovoltaik geht vor
    expect(aroundhomeProduct({ lead_type: "Fenster", lead_type_shortcode: "FE" }, auto)).toBeNull();
    expect(aroundhomeProduct({ lead_type: "Energieberatung", lead_type_shortcode: "" }, { product_id: "538" })).toBe(538); // fest eingestellt
  });

  it("die Anfrage an Aroundhome trägt das Produkt – Kontaktdaten, Herkunft und Notiz gehen mit, ein Fragebogen nicht", () => {
    const options = aroundhomeTemplateOptions(aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "12345" }))!;
    const values = { lead_id: "AB12", lead_type: "Energieberatung", lead_type_shortcode: "EB", first_name: "Erika", last_name: "Beispiel", email: "erika@beispiel.example", phone: "+49 30 5550467", postal_code: "10115", city: "Berlin", street: "Beispielweg 4", country_code: "DE", salutation: "Frau" };
    const energy = aroundhomePayload(values, options, new Date("2026-12-09T12:00:00Z"));
    expect(energy.missing).toEqual([]); expect(energy.product).toBe(817);
    expect(energy.payload.inquiry).toMatchObject({ partner_id: 12345, product: { id: 817 }, contact: { first_name: "Erika", last_name: "Beispiel", zip_code: "10115", gender: false }, tracking: { subid: "AB12", origin_url: "https://hauskompass.org/" } });
    expect(energy.payload.inquiry).not.toHaveProperty("questions"); expect(String(energy.payload.inquiry.note)).toContain("Telefonische Vorqualifizierung: Ja");
    expect(aroundhomePayload({ ...values, lead_type: "Wintergärten", lead_type_shortcode: "" }, options).product).toBe(538);
    // eine Kategorie ohne passendes Produkt geht weiter nicht raus – mit Grund
    expect(aroundhomePayload({ ...values, lead_type: "Fenster", lead_type_shortcode: "" }, options).missing).toEqual(["Produkt (in der Vorlage eintragen)"]);
  });
});

describe("v467 – Schnittstelle und Oberfläche", () => {
  it("beide Stellen, an denen Prüffragen gespeichert werden, nehmen die neuen Werte an", () => {
    const routers = read("./routers.ts");
    expect(routers.split('onlyFor: z.enum(["photovoltaik", "waermepumpe", "energieberatung", "wintergarten", "alarmanlage", "treppenlift"])').length - 1).toBe(2); // v526: dazu Alarmanlage und Treppenlift
    expect(routers).not.toContain('onlyFor: z.enum(["photovoltaik", "waermepumpe"])');
  });

  it("„Gilt für“ zeigt alle vier Produkte; die Karte unter „Vorlagen“ und die Auswahl je Kampagne kommen aus derselben Liste", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('<option value="">gilt immer</option>{QUESTION_SCOPES.map((scope) => <option key={scope} value={scope}>nur {SCOPE_LABEL[scope]}</option>)}</select>');
    expect(page).toContain("type Scope = QuestionScope;");
    expect(page).toContain('<ul className="gs-presets">{CALL_QA_PRESETS.map((preset) =>'); expect(page).toContain("{CALL_QA_PRESETS.map((preset) => <option key={preset.key} value={preset.key}>{preset.label}</option>)}");
    expect(page).toContain("{question.onlyFor && <span className=\"gq-rule\">nur {SCOPE_LABEL[question.onlyFor]}</span>}");
  });

  it("Hilfe: Der Weg steht unter „Energieberatung“ und „Wintergarten“ – und bei der Schnittstelle zu Aroundhome", async () => {
    const { HELP_TOPICS, helpAnswer } = await import("../shared/help-knowledge");
    for (const ask of ["Wie richte ich Energieberatung für Aroundhome ein?", "wintergarten vorlage", "Welche Prüffragen gelten bei Wintergärten?"]) expect(helpAnswer(ask), ask).toContain("Energieberatung und Wintergarten für Aroundhome (seit Version 467)");
    const text = HELP_TOPICS.find((topic) => topic.id === "vorlage-energieberatung-wintergarten")!.answer;
    for (const part of ["„Vorlagen“ → „Aroundhome – Energieberatung & Wintergarten“ → „Als Kampagne anlegen“", "Energieberatung (817)", "Wintergarten (538)", "„nur Energieberatung“ und „nur Wintergarten“", "bleiben, wie sie sind", "„Endpoint hinzufügen“ → im Body „Vorlage Aroundhome“", "„Kopieren“ legt die Kopie in derselben Kategorie an"]) expect(text, part).toContain(part);
    expect(HELP_TOPICS.filter((topic) => topic.id === "vorlage-energieberatung-wintergarten")).toHaveLength(1);
    const api = HELP_TOPICS.find((topic) => topic.id === "schnittstelle-aroundhome")!.answer;
    expect(api).toContain("Photovoltaik geht als Solaranlagen (30), Wärmepumpe als Heizung (586). Seit Version 467 erkennt die Software am Namen der Kategorie auch Energieberatung (817), Wintergarten (538) und die anderen Produkte von Aroundhome.");
  });
});
