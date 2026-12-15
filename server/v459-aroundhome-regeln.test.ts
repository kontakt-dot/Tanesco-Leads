import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_MIRROR, AROUNDHOME_PRESET, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET } from "../shared/call-qa-presets";
import {
  ampelText, answerQuestionsHeuristically, applyAsbestosRule, applyTimeframeRule, decideByQuestions, isAsbestosQuestion, isDecideSentenceQuestion, isPhoneHandoverQuestion, isTimeframeQuestion,
  questionAppliesTo, questionFulfilment, questionIssue, questionTopic, QUESTION_SINCE, requirePhoneWord, timeframeFacts, timeframeLimit, withDataOriginCheck, type QualificationAnswer, type QualificationQuestion,
} from "../shared/call-qualification";
import { aroundhomeAccessResult, aroundhomeDeniedText, aroundhomeTestResult } from "../shared/aroundhome";
import { helpAnswer } from "../shared/help-knowledge";
import { crossCheckAnswers } from "./call-qa";

/**
 * v459 – Wünsche und Fragen vom 08.12. (alle Namen und Sätze in den Tests sind erfunden):
 *  „Pass diese Sachen noch an: 1. „Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden“ – auf diesen Satz achten,
 *   mit der Pflichtangabe, das Wort „telefonisch“ zu nennen. 2. Umsetzung: Der Agent muss nach „zeitnah“ fragen – optimalerweise 1–3 Monate, das Maximum
 *   sind 6 Monate; ist der Kunde unsicher, muss der Satz „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“ fallen.
 *   3. Asbest-Dach muss raus. Photovoltaik soll er einfach nur fragen, ob noch Interesse besteht – nicht, ob er eine PV-Anlage hat.“
 *  „Wieso sind manche so rot und manche orange? Das ist verwirrend – mach es direkt einfach verständlich.“ (Liste, zweimal „86 %“) – „Ja, lass die [Prozentzahl] behalten.“
 *  Bild eines Gesprächs: „In sechs Wochen … Mitte Januar“ wurde bei „… innerhalb von höchstens 6 Monaten geplant?“ mit Nein bewertet („über 6 Wochen“).
 *  Testlead: „Aroundhome hat die Projekt-ID nicht angenommen“ – die Meldung sagte nicht, was zu tun ist.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const q = AROUNDHOME_PRESET.questions; const byKey = (key: string) => q.find((question) => question.key === key)!;
const yes = (keys: string[]): Record<string, QualificationAnswer> => Object.fromEntries(keys.map((key) => [key, { answer: "ja" as const }]));
const all = () => yes(q.map((question) => question.key));
const good = "Mitarbeiter: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Mitarbeiter: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Mitarbeiter: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Mitarbeiter: Passt ein Termin vor Ort? Kunde: Ja, gerne. Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Mitarbeiter: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
const december = new Date("2026-12-08T18:00:00Z");

describe("v459: Aroundhome – die Vorlage mit elf Punkten", () => {
  it("Punkte, Regeln und Reihenfolge", () => {
    expect(q.map((question) => [question.key, question.rule])).toEqual([
      ["hauskompass_genannt", "required"], ["eigentuemer", "ko"], ["kein_asbest", "ko"], ["umsetzung_6_monate", "ko"], ["satz_bei_unsicherheit", "review"], ["waermepumpe_gefragt", "info" /* v513, Entscheidung C */],
      ["photovoltaik_gefragt", "info"], ["vor_ort_termin", "required"], ["anruf_aroundhome", "required"], ["herzensfrage", "info"], ["nachhaken", "review"],
    ]);
    expect(byKey("kein_asbest").onlyFor).toBe("photovoltaik");
    expect(AROUNDHOME_MIRROR.map(([question]) => question)).toEqual(q.map((question) => question.key));
    expect(AROUNDHOME_MIRROR.map(([, criterion]) => criterion)).toEqual(AROUNDHOME_PRESET.criteria.map((criterion) => criterion.key));
    expect(AROUNDHOME_PRESET.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(100);
    for (const question of q) { expect(question.label.length).toBeLessThanOrEqual(200); expect((question.hint ?? "").length).toBeLessThanOrEqual(500); }
    for (const criterion of AROUNDHOME_PRESET.criteria) { expect(criterion.key.length).toBeLessThanOrEqual(48); expect(criterion.label.length).toBeLessThanOrEqual(160); expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(AROUNDHOME_PRESET.instructions.length).toBeLessThanOrEqual(4000);
  });
  it("1. der Satz am Ende – Pflicht ist das Wort „telefonisch“ (dieselbe Frage wie bisher, nur strenger)", () => {
    const question = byKey("anruf_aroundhome");
    expect(question.label).toBe("Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?"); // v484: Stelle egal (bis v483 „am Ende“)
    expect(question.hint).toContain("„… und Aroundhome wird sich telefonisch bei Ihnen melden“"); expect(question.hint).toContain("Stelle und Wortlaut egal");
    expect(question.hint).toContain("Es muss klar werden, dass Aroundhome anruft"); expect(question.hint).toContain("Nein, wenn nichts zum Anruf fällt oder der Kunde ablehnt"); // v513 (Entscheidung A): auch „ruft Sie an“, „Anruf“, „per Telefon“
    expect(AROUNDHOME_PRESET.instructions).toContain("Fällt nichts zum Anruf oder lehnt der Kunde ab: nicht verkaufbar.");
    expect(AROUNDHOME_PRESET.criteria.find((criterion) => criterion.key === "anruf_aroundhome")!.description).toContain("Volle Punktzahl nur, wenn klar wird, dass Aroundhome anruft");
    expect(isPhoneHandoverQuestion(question)).toBe(true);
    expect(isPhoneHandoverQuestion({ label: "Ist eine telefonische Kontaktaufnahme erwünscht?" })).toBe(false); // andere Vorlagen bleiben, wie sie sind
    expect(isPhoneHandoverQuestion({ label: "Weiß der Kunde, dass sich Aroundhome bei ihm meldet – und ist er einverstanden?" })).toBe(false); // die Frage aus v452 (eigene Kampagnen)
  });
  it("2. Umsetzung: nach „zeitnah“ fragen, am besten 1 bis 3 Monate, höchstens 6 – und der Satz bei einem unsicheren Kunden", () => {
    const frame = byKey("umsetzung_6_monate");
    expect(frame.label).toBe("Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?"); // unverändert – gleiche Frage, gleicher Schlüssel
    expect(frame.hint).toContain("Unklar, wenn über den Zeitpunkt nicht gesprochen wurde"); expect(frame.hint).toContain("Am besten 1 bis 3 Monate, höchstens 6 (ein halbes Jahr)."); // v513: dazu „je nach Preis“, „hängt von der Förderung ab“ // v473: kürzer gefasst – dazu die Jahreszeiten (höchstens 500 Zeichen)
    expect(frame.hint).toContain("„in sechs Wochen“"); expect(frame.hint).toContain("der Kunde bis zum Schluss unsicher bleibt");
    const sentence = byKey("satz_bei_unsicherheit");
    expect(sentence.label).toBe("Kunde unsicher: Hat der Mitarbeiter gesagt „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“?");
    expect(sentence.rule).toBe("review"); expect(sentence.hint).toContain("oder der Kunde gar nicht unsicher war"); expect(isDecideSentenceQuestion(sentence)).toBe(true);
    expect(AROUNDHOME_PRESET.criteria.find((criterion) => criterion.key === "zeitrahmen")!.label).toBe("Umsetzung: am besten in 1 bis 3 Monaten, höchstens 6");
  });
  it("3. Asbest-Dach ist ein K.-o. – nur bei Photovoltaik", () => {
    const question = byKey("kein_asbest");
    expect(question.label).toBe("Photovoltaik: Ist das Dach frei von Asbest (kein Asbest-Dach)?"); expect(question.rule).toBe("ko"); expect(isAsbestosQuestion(question)).toBe(true);
    expect(question.hint).toContain("Sonst Ja – auch wenn über das Dachmaterial nicht gesprochen wurde."); expect(question.hint).toContain("nur „Eternit“, „Faserzement“ oder „Wellplatten“");
  });
  it("4. Photovoltaik: nur nach dem Interesse fragen – nicht, ob der Kunde schon eine Anlage hat", () => {
    const question = byKey("photovoltaik_gefragt");
    expect(question.label).toBe("Hat der Mitarbeiter gefragt, ob noch Interesse an einer Photovoltaikanlage besteht?"); expect(question.rule).toBe("info");
    expect(question.hint).toContain("Ob der Kunde schon eine Anlage hat, muss der Mitarbeiter nicht fragen");
    expect(JSON.stringify(AROUNDHOME_PRESET)).not.toContain("hat oder eine möchte"); // die alte Fassung ist überall weg
  });
  it("Gewichte: wer die aus v451 oder v452 nie geändert hat, bekommt die neuen", () => {
    expect(AROUNDHOME_PRESET.previousWeights).toEqual([
      { zeitrahmen: 20, anruf_aroundhome: 25, vor_ort_termin: 25, eigentuemer: 20, hauskompass: 10 },
      { hauskompass: 10, eigentuemer: 15, zeitrahmen: 15, waermepumpe_gefragt: 10, photovoltaik_gefragt: 5, vor_ort_termin: 15, anruf_aroundhome: 15, herzensfrage: 5, nachhaken: 10 },
    ]);
    expect(Object.fromEntries(AROUNDHOME_PRESET.criteria.map((criterion) => [criterion.key, criterion.weight]))).toEqual({ hauskompass: 10, eigentuemer: 10, kein_asbest: 5, zeitrahmen: 15, satz_bei_unsicherheit: 5, waermepumpe_gefragt: 10, photovoltaik_gefragt: 5, vor_ort_termin: 15, anruf_aroundhome: 15, herzensfrage: 5, nachhaken: 5 });
  });
  it("die anderen Vorlagen sind unverändert", () => {
    expect(PV_HAUSKOMPASS_PRESET.questions.map((question) => question.key)).toEqual(["hauskompass_genannt", "eigentuemer_entscheider", "interesse", "umsetzung_6_monate", "uebergabe_angebotsvergleich", "bis_zu_3_angebote", "telefonische_kontaktaufnahme", "alle_fragen_gestellt"]);
    expect(WATTFOX_PRESET.questions.map((question) => question.key)).toEqual(["umsetzung_6_monate", "interesse_produkt", "eigentuemer_entscheider", "wp_kein_erdgas", "uebergabe"]);
    for (const preset of [PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET]) expect(preset.questions.some((question) => isPhoneHandoverQuestion(question) || isAsbestosQuestion(question) || isDecideSentenceQuestion(question))).toBe(false);
  });
});

describe("v459: Entscheidung nach den neuen Regeln", () => {
  it("alles erfüllt → freigegeben; fehlt „telefonisch“ → zurückgewiesen; Asbest-Dach → K.-o.", () => {
    expect(decideByQuestions(q, all())).toEqual({ decision: "freigegeben", reason: "Alle 6 entscheidenden Fragen erfüllt" }); // seit v513 ist „Nach der Wärmepumpe gefragt“ nur ein Hinweis
    expect(decideByQuestions(q, { ...all(), anruf_aroundhome: { answer: "nein" } })).toEqual({ decision: "zurueckgewiesen", reason: "Pflichtfrage „Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?“ = Nein" });
    expect(decideByQuestions(q, { ...all(), kein_asbest: { answer: "nein" } })).toEqual({ decision: "zurueckgewiesen", reason: "K.-o.: „Photovoltaik: Ist das Dach frei von Asbest (kein Asbest-Dach)?“ = Nein" });
    expect(decideByQuestions(q, { ...all(), anruf_aroundhome: { answer: "unklar" } })?.decision).toBe("pruefen");
  });
  it("unsicherer Kunde ohne den Satz → zur Prüfung, nie zurückgewiesen; die Frage nach Photovoltaik entscheidet nichts", () => {
    expect(decideByQuestions(q, { ...all(), satz_bei_unsicherheit: { answer: "nein" } })).toEqual({ decision: "pruefen", reason: "Prüffrage „Kunde unsicher: Hat der Mitarbeiter gesagt „Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht“?“ = Nein – bitte reinhören" });
    expect(decideByQuestions(q, { ...all(), satz_bei_unsicherheit: { answer: "unklar" }, photovoltaik_gefragt: { answer: "nein" }, herzensfrage: { answer: "nein" } })?.decision).toBe("freigegeben");
  });
});

describe("v459: Gegenprüfungen nach der KI", () => {
  it("„telefonisch“: Ein Ja der KI zählt nur, wenn das Wort im Gesprächstext steht – sonst unklar (Zur Prüfung)", () => {
    const without = good.replace("telefonisch ", "");
    expect(requirePhoneWord(q, all(), good).anruf_aroundhome).toEqual({ answer: "ja" });
    expect(requirePhoneWord(q, { ...all(), anruf_aroundhome: { answer: "ja", note: "Aroundhome meldet sich, der Kunde sagt „Passt“." } }, without).anruf_aroundhome).toEqual({ answer: "unklar", note: "Dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“), steht nicht im Gesprächstext – bitte reinhören. Einschätzung der KI: Aroundhome meldet sich, der Kunde sagt „Passt“." });
    expect(requirePhoneWord(q, { ...all(), anruf_aroundhome: { answer: "nein" } }, without).anruf_aroundhome).toEqual({ answer: "nein" }); // ein Nein bleibt
    for (const variant of ["telefonisch", "Telefonisch", "telephonisch", "telefonische Rückmeldung"]) expect(requirePhoneWord(q, all(), `Agent: Aroundhome meldet sich ${variant}.`).anruf_aroundhome.answer).toBe("ja");
    // andere Fragen mit „telefonisch“ (HausKompass) laufen nicht durch diese Regel
    const other: QualificationQuestion[] = [{ key: "telefon", label: "Ist eine telefonische Kontaktaufnahme erwünscht?", rule: "required" }];
    expect(requirePhoneWord(other, { telefon: { answer: "ja" } }, "Kunde: Rufen Sie gerne an.").telefon.answer).toBe("ja");
  });
  it("Asbest: Nein braucht einen Anhalt im Gespräch – ohne ein Wort darüber gilt Ja", () => {
    expect(applyAsbestosRule(q, { ...all(), kein_asbest: { answer: "unklar" } }, good).kein_asbest).toEqual({ answer: "ja", note: "Im Gespräch ist von Asbest keine Rede." });
    expect(applyAsbestosRule(q, { ...all(), kein_asbest: { answer: "nein", note: "Dach ungeeignet" } }, good).kein_asbest).toEqual({ answer: "unklar", note: "Die KI meint Nein („Dach ungeeignet“), im Gesprächstext ist von Asbest aber keine Rede – bitte reinhören." });
    const asbestos = good.replace("das Dach hat Ziegel.", "das Dach ist aus Asbest.");
    expect(applyAsbestosRule(q, { ...all(), kein_asbest: { answer: "nein" } }, asbestos).kein_asbest).toEqual({ answer: "nein" });
    expect(applyAsbestosRule(q, { ...all(), kein_asbest: { answer: "unklar" } }, good.replace("das Dach hat Ziegel.", "das Dach hat Eternit-Platten.")).kein_asbest).toEqual({ answer: "unklar" }); // Eternit: bleibt offen
  });
  it("Zeitrahmen (Bild vom 08.12.): „In sechs Wochen … Mitte Januar“ ist kein „später als 6 Monate“", () => {
    const weeks = good.replace("In zwei Monaten.", "In sechs Wochen nach der Absprache ist das okay. Wenn dann irgendwie Mitte Januar.");
    expect(timeframeFacts(weeks, 6, december)).toEqual({ within: ["In sechs Wochen", "Mitte Januar"], beyond: [], later: [] });
    const fixed = applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Die Umsetzung ist nach über 6 Wochen geplant." } }, weeks, { callDate: december }).umsetzung_6_monate;
    // v473 („6 Monate müssen immer erkannt werden“): Die KI nennt in ihrem Beleg selbst nur „6 Wochen“ – ein Rechenfehler; nachgerechnet ist es Ja (bis v472: unklar)
    expect(fixed).toEqual({ answer: "ja", note: "Der Kunde nennt „In sechs Wochen“ – vom Tag des Gesprächs (08.12.2026) aus gerechnet liegt das innerhalb von 6 Monaten. Die KI hatte Nein gesagt – nachgerechnet ist es Ja. Einschätzung der KI: Die Umsetzung ist nach über 6 Wochen geplant." });
    expect(decideByQuestions(q, { ...all(), umsetzung_6_monate: fixed })?.decision).toBe("freigegeben"); // nicht mehr zurückgewiesen
    // ohne Beleg der KI bleibt es bei „unklar“ – ein Mensch hört rein
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein" } }, weeks, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "unklar", note: "Die KI meint Nein, der Kunde nennt aber „In sechs Wochen“ – das liegt innerhalb von 6 Monaten. Bitte reinhören." });
    // ein echtes „später“ bleibt Nein – und ein Ja zu „in zwei Jahren“ geht zur Prüfung
    const later = good.replace("In zwei Monaten.", "Frühestens in zwei Jahren.");
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein" } }, later, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "nein" });
    expect(applyTimeframeRule(q, all(), later, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "unklar", note: "Die KI meint Ja, der Kunde nennt aber „in zwei Jahren“ – das liegt nicht innerhalb von 6 Monaten. Bitte reinhören." });
    expect(applyTimeframeRule(q, all(), good, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "ja" }); // passt: bleibt
    // vage Worte reichen nicht, um ein Ja der KI anzuzweifeln („irgendwann“ ist oft nur ein Füllwort, ein ferner Monat kann Vergangenes meinen) …
    for (const vague of ["Wir wollten das irgendwann mal machen, jetzt passt es.", "Im August hatten wir schon ein Angebot, jetzt wollen wir es angehen."]) expect(applyTimeframeRule(q, all(), good.replace("In zwei Monaten.", vague), { callDate: december }).umsetzung_6_monate).toEqual({ answer: "ja" });
    // … sie lassen aber ein Nein der KI stehen – auch wenn daneben „bald“ fällt
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein" } }, good.replace("In zwei Monaten.", "Irgendwann mal, vielleicht bald."), { callDate: december }).umsetzung_6_monate).toEqual({ answer: "nein" });
  });
  it("Fristen des Kunden: Wochen, Monate, Jahre, Monatsnamen – ohne Fragesätze, ohne den Mitarbeiter, ohne Verneinungen", () => {
    const facts = (text: string, day: Date | null = december) => timeframeFacts(text, 6, day);
    expect(facts("Kunde: In 14 Tagen.").within).toEqual(["In 14 Tagen"]);
    expect(facts("Kunde: so in drei bis vier Monaten.").within).toEqual(["in drei bis vier Monaten"]);
    expect(facts("Kunde: In 6 bis 8 Monaten.")).toEqual({ within: [], beyond: [], later: [] }); // weder noch – die KI entscheidet
    expect(facts("Kunde: In einem halben Jahr.").within).toEqual(["In einem halben Jahr"]);
    expect(facts("Kunde: In 9 Monaten.").beyond).toEqual(["In 9 Monaten"]);
    expect(facts("Kunde: Nicht in sechs Wochen, eher in 9 Monaten.")).toEqual({ within: [], beyond: ["in 9 Monaten"], later: [] });
    expect(facts("Kunde: So schnell wie möglich.").within).toEqual(["So schnell wie möglich"]); expect(facts("Kunde: Demnächst, eher kurzfristig.").within).toEqual(["Demnächst", "kurzfristig"]);
    expect(facts("Kunde: Im August.")).toEqual({ within: [], beyond: [], later: ["Im August"] }); expect(facts("Kunde: Im August.", new Date("2026-06-10T10:00:00Z")).within).toEqual(["Im August"]);
    expect(facts("Kunde: Im August.", null)).toEqual({ within: [], beyond: [], later: [] }); // ohne den Tag des Gesprächs zählen Monatsnamen nicht
    expect(facts("Kunde: Nächstes Jahr.")).toEqual({ within: [], beyond: [], later: [] }); // im Dezember kann das der Januar sein
    expect(facts("Kunde: Nächstes Jahr.", new Date("2026-03-10T10:00:00Z")).later).toEqual(["Nächstes Jahr"]);
    expect(facts("Kunde: Irgendwann mal.")).toEqual({ within: [], beyond: [], later: ["Irgendwann"] });
    expect(facts("Kunde: Danke, bis bald.")).toEqual({ within: [], beyond: [], later: [] }); // ein Abschied ist keine Frist
    expect(facts("Mitarbeiter: Planen Sie das zeitnah, in den nächsten drei Monaten? Kunde: Ja.")).toEqual({ within: [], beyond: [], later: [] }); // der Mitarbeiter zählt nicht
    expect(facts("Planen Sie das in den nächsten drei Monaten? Ja, in 14 Tagen.").within).toEqual(["in 14 Tagen"]); // ohne Sprecher: Fragesätze fallen weg
    expect(isTimeframeQuestion(byKey("umsetzung_6_monate"))).toBe(true); expect(timeframeLimit(byKey("umsetzung_6_monate").label)).toBe(6);
    expect(isTimeframeQuestion({ label: "Stimmt der Kunde einem Vor-Ort-Termin innerhalb eines Monats zu?" })).toBe(false);
  });
  it("alle Gegenprüfungen in einem Zug – und im Auftrag an die KI steht, wie gerechnet wird", () => {
    const messy = { ...all(), anruf_aroundhome: { answer: "ja" as const }, kein_asbest: { answer: "unklar" as const }, umsetzung_6_monate: { answer: "nein" as const } };
    const checked = crossCheckAnswers(q, messy, good.replace("telefonisch ", "").replace("In zwei Monaten.", "In sechs Wochen."), { callDate: december });
    expect([checked.anruf_aroundhome.answer, checked.kein_asbest.answer, checked.umsetzung_6_monate.answer]).toEqual(["unklar", "ja", "unklar"]);
    const source = read("./call-qa.ts");
    expect(source).toContain("Rechne Fristen genau um – Wochen sind keine Monate: 6 Monate sind ein halbes Jahr, also rund 26 Wochen.");
    expect(source).toContain("Das Gespräch fand am ${callDayText(options.callDate)} statt.");
    expect(source).toContain('invokeLLM({ model: "fast", maxTokens, temperature: 0'); // dieselbe Abschrift – dieselbe Antwort
    expect(source).toContain("return crossCheckAnswers(questions, out, transcript, { callDate: options.callDate, product: options.product });"); // v496: dazu das Produkt des Leads
  });
});

describe("v459: Stichwort-Regeln (ohne KI)", () => {
  it("gutes Gespräch: alles erfüllt", () => {
    const answers = answerQuestionsHeuristically(q, good);
    expect(Object.fromEntries(q.map((question) => [question.key, answers[question.key]?.answer]))).toEqual({ hauskompass_genannt: "ja", eigentuemer: "ja", kein_asbest: "ja", umsetzung_6_monate: "ja", satz_bei_unsicherheit: "ja", waermepumpe_gefragt: "ja", photovoltaik_gefragt: "ja", vor_ort_termin: "ja", anruf_aroundhome: "ja", herzensfrage: "ja", nachhaken: "ja" }); // seit v462: ohne wiederholtes Nachhaken Ja (Stichwort-Regel)
    expect(answers.umsetzung_6_monate.note).toBe("Kunde nennt „In zwei Monaten“ – das liegt innerhalb der Frist (ein genauer Termin ist nicht nötig)");
    expect(answers.anruf_aroundhome.note).toBe("Angekündigt: Aroundhome meldet sich telefonisch");
  });
  it("Asbest, fehlendes „telefonisch“, unsicherer Kunde", () => {
    const bad = answerQuestionsHeuristically(q, good.replace("das Dach hat Ziegel.", "das Dach ist aus Asbest.").replace("telefonisch ", "").replace("In zwei Monaten.", "Weiß ich noch nicht, mal sehen."));
    expect(bad.kein_asbest).toEqual({ answer: "nein", note: "Der Kunde nennt ein Dach mit Asbest: „Ich bin Eigentümer, das Dach ist aus Asbest“" });
    expect(bad.anruf_aroundhome).toEqual({ answer: "nein", note: "Aroundhome wurde angekündigt, aber nicht, dass Aroundhome anruft („telefonisch“, „ruft Sie an“, „Anruf“)" });
    expect(bad.satz_bei_unsicherheit).toEqual({ answer: "nein", note: "Der Kunde wirkt unsicher, der Satz „Im Endeffekt entscheiden Sie …“ fehlt" });
    expect(bad.umsetzung_6_monate.answer).toBe("unklar");
    const said = answerQuestionsHeuristically(q, good.replace("In zwei Monaten.", "Weiß ich noch nicht. Mitarbeiter: Im Endeffekt entscheiden Sie, ob Sie eine PV-Anlage besitzen wollen oder nicht. Kunde: Dann in drei Monaten."));
    expect(said.satz_bei_unsicherheit).toEqual({ answer: "ja", note: "Der Satz ist gefallen" }); expect(said.umsetzung_6_monate.answer).toBe("ja");
  });
  it("Asbest: Verneinung, Nachfrage des Mitarbeiters, Unsicherheit und Eternit", () => {
    const only = [byKey("kein_asbest")]; const ask = (text: string) => answerQuestionsHeuristically(only, `Agent: Es geht um Photovoltaik. ${text}`).kein_asbest.answer;
    expect(ask("Kunde: Nein, kein Asbest, das sind Ziegel.")).toBe("ja");
    expect(ask("Kunde: Asbest haben wir nicht.")).toBe("ja");
    expect(ask("Agent: Ist Ihr Dach mit Asbest gedeckt? Kunde: Ja, leider.")).toBe("unklar"); // nur der Mitarbeiter sagt das Wort → reinhören
    expect(ask("Kunde: Ich weiß nicht, ob das Asbest ist.")).toBe("unklar");
    expect(ask("Kunde: Das sind alte Eternit-Platten.")).toBe("unklar");
    expect(ask("Kunde: Wir haben ein altes Asbestdach.")).toBe("nein");
    expect(answerQuestionsHeuristically(only, "Agent: Es geht um Ihre Wärmepumpe. Kunde: Wir haben ein Asbestdach.").kein_asbest).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Photovoltaik." }); // nur bei Photovoltaik
  });
  it("„telefonisch“: anderes Wort → unklar; Kunde lehnt ab → Nein; Aroundhome nicht angesprochen → unklar", () => {
    const only = [byKey("anruf_aroundhome")]; const ask = (text: string) => answerQuestionsHeuristically(only, text).anruf_aroundhome;
    expect(ask("Agent: Aroundhome ruft Sie dann an. Kunde: Gut.")).toEqual({ answer: "ja", note: "Angekündigt: Aroundhome ruft an" }); // v513 (Entscheidung A): bis v512 unklar
    expect(ask("Agent: Aroundhome meldet sich bei Ihnen. Kunde: Gut.").answer).toBe("nein");
    expect(ask("Agent: Around Home wird sich telefonisch bei Ihnen melden. Kunde: Ich möchte bitte nicht angerufen werden, keine Anrufe.").answer).toBe("nein");
    expect(ask("Agent: Wir melden uns. Kunde: Gut.")).toEqual({ answer: "unklar", note: "Aroundhome wurde nicht angesprochen" });
    expect(ask("Agent: Arround Home meldet sich telephonisch. Kunde: Passt.").answer).toBe("ja");
  });
});

describe("v459: nichts wirkt rückwirkend – die zwei neuen Fragen gelten nur für Gespräche ab der Umstellung", () => {
  const since = Date.parse(QUESTION_SINCE.kein_asbest); const nine = yes(q.map((question) => question.key).filter((key) => !(key in QUESTION_SINCE)));
  it("welche Fragen ein Datum haben", () => {
    expect(QUESTION_SINCE).toEqual({ kein_asbest: "2026-12-08T23:00:00Z", satz_bei_unsicherheit: "2026-12-08T23:00:00Z" }); // Mitternacht nach der Umstellung
    expect(Number.isFinite(since)).toBe(true);
  });
  it("neu bewertet wird immer mit allen Fragen; ein älteres, schon bewertetes Gespräch bekommt die neuen nie", () => {
    const question = byKey("kein_asbest"); const before = new Date(since - 3_600_000); const after = new Date(since + 60_000);
    expect(questionAppliesTo(question, { createdAt: before, answers: undefined })).toBe(true); // noch nie bewertet
    expect(questionAppliesTo(question, { createdAt: before, answers: nine })).toBe(false); // schon bewertet, vor der Umstellung
    expect(questionAppliesTo(question, { createdAt: before, answers: {} })).toBe(false); // bewertet ohne Antworten (Nachprüfung): ebenfalls nicht
    expect(questionAppliesTo(question, { createdAt: before, answers: { ...nine, kein_asbest: { answer: "ja" } } })).toBe(true); // die Antwort ist schon da
    expect(questionAppliesTo(question, { createdAt: after, answers: nine })).toBe(true); // ab der Umstellung: wie jede Frage
    expect(questionAppliesTo(question, { createdAt: null, answers: nine })).toBe(true); // ohne Datum: wie bisher
    expect(questionAppliesTo(byKey("eigentuemer"), { createdAt: before, answers: {} })).toBe(true); // Fragen ohne Datum sind nicht betroffen
  });
  it("Liste der Fragen eines Gesprächs, Entscheidung und Erfüllung zählen die neuen Fragen bei älteren Gesprächen nicht mit", () => {
    const before = new Date(since - 3_600_000); const after = new Date(since + 60_000);
    const old = withDataOriginCheck(q, nine, { createdAt: before }); const fresh = withDataOriginCheck(q, nine, { createdAt: after });
    expect(old.map((question) => question.key)).toEqual(Object.keys(nine)); expect(fresh.map((question) => question.key)).toEqual(q.map((question) => question.key));
    expect(withDataOriginCheck(q, nine).map((question) => question.key)).toEqual(q.map((question) => question.key)); // ohne Datum: wie bisher
    expect(decideByQuestions(old, nine)?.decision).toBe("freigegeben"); expect(decideByQuestions(fresh, nine)?.decision).toBe("pruefen"); // fehlende K.-o.-Antwort = unklar
    expect(questionFulfilment(old, nine)).toMatchObject({ yes: 5, total: 5, percent: 100 }); expect(questionFulfilment(fresh, nine)).toMatchObject({ yes: 5, unclear: 1, total: 6 }); // seit v513 entscheidet „Nach der Wärmepumpe gefragt“ nicht mehr
    // ein neues Gespräch (noch keine Antworten) bekommt alle elf – und die eingebaute Frage zur Herkunft der Daten
    expect(withDataOriginCheck(q, undefined, { createdAt: before }).map((question) => question.key)).toEqual([...q.map((question) => question.key), "_datenherkunft", "_kontakt", "_reetdach", "_genervt"]); // v484: dazu Kontakt, Reetdach, Stimmung
  });
  it("Server und Vorschau geben das Alter des Gesprächs überall mit; die Nachprüfung lässt ältere Gespräche in Ruhe", () => {
    const server = read("./call-qa.ts");
    expect(server).toContain("const missing = questions.filter((question) => !answers[question.key] && questionAppliesTo(question, { createdAt: row.createdAt, answers }));");
    expect(server.match(/withDataOriginCheck\(/g)).toHaveLength(7); // v493: dazu die roten und orangen Stellen der Stufe 2 (listenNeedFor) – auch mit dem Alter des Gesprächs expect(server.match(/createdAt: (record|call|row\.call)\.createdAt/g)!.length).toBeGreaterThanOrEqual(6);
    expect(read("./lead-from-call.ts")).toContain("{ createdAt: call.createdAt /* v459 */ }");
    const demo = read("../client/src/demo/backend.ts");
    expect(demo.match(/withDataOriginCheck\(/g)).toHaveLength(8); expect(demo.match(/withDataOriginCheck\([^;]*?createdAt: (row|call|record)\.createdAt/g)!.length).toBeGreaterThanOrEqual(8); // v493: + demoListenNeed
    expect(demo).toContain("missing: questions.filter((question) => !answers[question.key] && questionAppliesTo(question, { createdAt: row.createdAt as Date | string | null, answers: answers as never }))");
  });
});

describe("v459: Gesprächsliste – in Worten, woran es liegt", () => {
  const info = (yes: number, failed: string[], open: string[]) => ({ yes, no: failed.length, unclear: open.length, total: yes + failed.length + open.length, percent: Math.round((yes / (yes + failed.length + open.length)) * 100), failed, open });
  it("Grün, Orange, Rot – zweimal 86 %, aber jetzt steht da, warum", () => {
    expect(ampelText({ mood: "gruen", fulfilment: info(7, [], []) })).toEqual({ head: "Alles erfüllt", sub: "7 von 7 erfüllt" });
    expect(ampelText({ mood: "gelb", fulfilment: info(6, [], [byKey("vor_ort_termin").label]) })).toEqual({ head: "Vor-Ort-Termin unklar", sub: "6 von 7 erfüllt" });
    expect(ampelText({ mood: "rot", fulfilment: info(6, [byKey("eigentuemer").label], []) })).toEqual({ head: "Eigentümer: Nein", sub: "6 von 7 erfüllt" });
    expect(ampelText({ mood: "rot", fulfilment: info(4, [byKey("kein_asbest").label, byKey("anruf_aroundhome").label], [byKey("vor_ort_termin").label]) })).toEqual({ head: "Asbest-Dach", sub: "und 2 weitere Punkte" });
    expect(ampelText({ mood: "gelb", fulfilment: info(5, [], [byKey("umsetzung_6_monate").label, byKey("anruf_aroundhome").label]) })).toEqual({ head: "Umsetzung in 6 Monaten unklar", sub: "und 1 weiterer Punkt" });
    expect(ampelText({ mood: "offen", fulfilment: null })).toBeNull();
  });
  it("wenn etwas anderes entscheidet als die Pflichtfragen, steht das da", () => {
    const reviewStep = `Prüffrage „${byKey("satz_bei_unsicherheit").label}“ = Nein – bitte reinhören · Rückruf vereinbaren`;
    expect(ampelText({ mood: "gelb", fulfilment: info(7, [], []), nextStep: reviewStep })).toEqual({ head: "Satz bei unsicherem Kunden fehlt", sub: "bitte reinhören" });
    expect(ampelText({ mood: "gelb", fulfilment: info(7, [], []), nextStep: `Prüffrage „${byKey("nachhaken").label}“ = Nein – bitte reinhören` })).toEqual({ head: "Öfter als zweimal nachgehakt", sub: "bitte reinhören" });
    expect(ampelText({ mood: "gruen", fulfilment: info(6, [byKey("eigentuemer").label], []), decidedBy: "manuell" })).toEqual({ head: "Von Hand freigegeben", sub: "Eigentümer: Nein" });
    expect(ampelText({ mood: "rot", fulfilment: info(7, [], []), decidedBy: "manuell" })).toEqual({ head: "Von Hand zurückgewiesen", sub: "7 von 7 erfüllt" });
    expect(ampelText({ mood: "rot", fulfilment: info(3, [], []), nextStep: "K.-o.: „Weiß der Kunde, woher wir seine Daten haben?“ = Nein" })).toEqual({ head: "Kunde fragt, woher die Daten sind", sub: "3 von 3 erfüllt" });
    expect(ampelText({ mood: "gelb", fulfilment: info(7, [], []) })).toEqual({ head: "Bitte reinhören", sub: "7 von 7 erfüllt" });
  });
  it("kurze Themen für die bekannten Fragen – eigene Fragen im Wortlaut", () => {
    expect(q.map((question) => questionTopic(question.label))).toEqual(["HausKompass genannt", "Eigentümer", "Asbest-Dach", "Umsetzung in 6 Monaten", "Satz bei unsicherem Kunden", "Nach Wärmepumpe gefragt", "Nach Photovoltaik gefragt", "Vor-Ort-Termin", "Aroundhome meldet sich telefonisch", "„Noch etwas am Herzen?“", "Nachhaken"]);
    expect(PV_HAUSKOMPASS_PRESET.questions.map((question) => questionTopic(question.label))).toEqual(["HausKompass genannt", "Eigentümer / Entscheider", "Interesse", "Umsetzung in 6 Monaten", "Angebotsvergleich meldet sich", "Bis zu 3 Angebote", "Anruf erwünscht", "Alle Fragen gestellt"]);
    expect(WATTFOX_PRESET.questions.map((question) => questionTopic(question.label))).toEqual(["Umsetzung in 6 Monaten", "Interesse", "Eigentümer / Entscheider", "Erdgas-Wärmepumpe", "Übergabe am Ende"]);
    expect(questionIssue("Wärmepumpe: Geht es um eine normale Wärmepumpe (keine Erdgas-Wärmepumpe als Hauptinteresse)?", "nein")).toBe("Erdgas-Wärmepumpe");
    expect(questionIssue("Stimmt der Kunde einem Vor-Ort-Termin innerhalb eines Monats zu?", "unklar")).toBe("Vor-Ort-Termin unklar");
    expect(questionIssue("Hat der Kunde ein Haustier?", "nein")).toBe("Hat der Kunde ein Haustier: Nein"); expect(questionIssue("Hat der Kunde ein Haustier?", "unklar")).toBe("Hat der Kunde ein Haustier unklar");
    expect(questionIssue("Weiß der Kunde, woher wir seine Daten haben?", "unklar")).toBe("Herkunft der Daten unklar");
  });
  it("die Liste zeigt Begründung und Prozentzahl – in den Farben der Ergebnis-Schilder", () => {
    const mood = read("../client/src/components/CallMood.tsx");
    expect(mood).toContain('const reason = layout === "row" && percent && info ? ampelText({ mood: key, fulfilment: info, decidedBy: call.decidedBy, nextStep: call.nextStep }) : null;');
    expect(mood).toContain('<b className="cq-reason">{reason.head}</b><small className="cq-fraction">{reason.sub}</small>'); // seit v461 ohne Prozentzahl
    const css = read("../client/src/gespraeche.css");
    expect(css).toContain(".gq-table .cq-mood.is-gruen .cq-reason{color:var(--gp-green)!important}.gq-table .cq-mood.is-gelb .cq-reason{color:var(--gp-orange)!important}.gq-table .cq-mood.is-rot .cq-reason{color:var(--gp-red)!important}");
    expect(css).toContain(".gq-table{--gq-cols:22px 208px 92px minmax(0,1fr) 208px 188px 22px;");
    expect(read("../client/src/components/CallQaWorkspace.tsx")).toContain("Neben dem Smiley steht, um welche Frage es geht.");
  });
});

describe("v459: Aroundhome lehnt den Zugang ab – die Meldung sagt, was zu tun ist", () => {
  it("mit Schlüssel: zuerst ohne ihn prüfen; ohne Schlüssel: die Projekt-ID vergleichen", () => {
    expect(aroundhomeDeniedText({ withKey: true })).toBe("Aroundhome hat die Projekt-ID nicht angenommen (bzw. den Schlüssel). Im Endpoint ist ein Schlüssel eingetragen – bitte zuerst ohne ihn prüfen: oben bei „HEADER“ die Zeile „Authorization“ löschen, speichern und „Zugang prüfen“. Ein Schlüssel gehört nur hinein, wenn Aroundhome ihn für genau diese Schnittstelle vergeben hat. Wird es danach weiter abgelehnt: die Projekt-ID aus dem Partnerbereich vergleichen (die Nummer des Projekts, nicht die Publisher-ID).");
    expect(aroundhomeDeniedText()).toBe("Aroundhome hat die Projekt-ID nicht angenommen (bzw. den Schlüssel). Bitte die Projekt-ID aus dem Partnerbereich Ziffer für Ziffer vergleichen – gemeint ist die Nummer des Projekts, nicht die Publisher-ID. Stimmt sie, muss Aroundhome das Projekt für die Schnittstelle freischalten.");
    expect(aroundhomeTestResult(401, "", { withKey: true })).toMatchObject({ ok: false, connected: false }); expect(aroundhomeTestResult(401, "", { withKey: true }).text).toBe(`${aroundhomeDeniedText({ withKey: true })} Es ist kein Lead bei Aroundhome entstanden.`);
    expect(aroundhomeTestResult(403, "").text).toBe(`${aroundhomeDeniedText()} Es ist kein Lead bei Aroundhome entstanden.`);
    expect(aroundhomeAccessResult(401, "", { withKey: true }).text).toBe(`${aroundhomeDeniedText({ withKey: true })} Es wurde kein Lead gesendet.`);
    expect(aroundhomeAccessResult(422, '{"code":1}', { withKey: true }).ok).toBe(true); // angenommen: wie bisher
    expect(aroundhomeTestResult(200, '{"uuid":"ah-uuid-459"}', { withKey: true }).text).toBe("Angekommen: Aroundhome hat die Anfrage angelegt – Nummer ah-uuid-459.");
  });
  it("der Server gibt mit, ob ein Schlüssel eingetragen ist; die Kennung eines Testleads hat nur Buchstaben und Ziffern", () => {
    const admin = read("./integration-admin.ts");
    expect(admin).toContain("aroundhomeAccessResult(response.status, text, { withKey: Boolean(headers.authorization)");
    expect(admin).toContain('{ withKey: decryptHeaders(endpoint.headersEncrypted).some((pair) => /^authorization$/i.test(pair.name.trim()) && Boolean(pair.value))');
    expect(admin).toContain('const testTag = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);'); expect(admin).not.toContain("nanoid(6)");
    expect(admin.match(/`TEST-\$\{testTag\(\)\}`/g)).toHaveLength(3);
  });
});

describe("v459: Hilfe", () => {
  it("kennt die neuen Punkte, die Farben der Liste, Wochen und Monate und die Schritte bei abgelehntem Zugang", () => {
    expect(helpAnswer("Welche Punkte prüft die Kampagne Aroundhome?")).toContain("kein Asbest-Dach (K.-o., nur bei Photovoltaik)");
    expect(helpAnswer("Welche Punkte prüft die Kampagne Aroundhome?")).toContain("das Wort „telefonisch“ ist Pflicht");
    expect(helpAnswer("Wieso sind manche Gespräche rot und manche orange?")).toContain("Orange = mindestens eine Antwort ist unklar");
    expect(helpAnswer("Wieso sind manche Gespräche rot und manche orange?")).toContain("Darunter steht „10 von 12 erfüllt“");
    expect(helpAnswer("Die KI sagt Nein obwohl der Kunde in 6 Wochen umsetzen will")).toContain("6 Monate sind ein halbes Jahr, rund 26 Wochen.");
    expect(helpAnswer("Aroundhome hat die Projekt-ID nicht angenommen, was tun?")).toContain("zuerst ohne ihn prüfen");
    expect(helpAnswer("Wo finde ich die Projekt-ID im Partnerbereich?")).toContain("nicht die Publisher-ID");
  });
});

/** v461 – Frage vom 08.12.: „Wieso steht bei Aroundhome 7/7, wenn es eigentlich mehr Fragen sind?“ und „Entfern die Prozent-Anzeige wieder“. */
describe("v461 – „x von y erfüllt“ zählt alle Fragen, keine Prozentzahl", () => {
  it("alle Fragen des Gesprächs zählen – die Farbe kommt weiter nur von den entscheidenden", () => {
    const q = withDataOriginCheck(AROUNDHOME_PRESET.questions); const yes = Object.fromEntries(q.map((item) => [item.key, { answer: "ja" as const }]));
    const all = questionFulfilment(q, yes)!; expect(all).toMatchObject({ allYes: 15, allTotal: 15, yes: 9, total: 9 }); // v513: „Nach der Wärmepumpe gefragt“ nur noch ein Hinweis // v484: dazu Kontakt und Reetdach (K.-o.) und die Stimmung (Info)
    expect(ampelText({ mood: "gruen", fulfilment: all })).toEqual({ head: "Alles erfüllt", sub: "15 von 15 erfüllt" });
    const info = questionFulfilment(q, { ...yes, herzensfrage: { answer: "nein" } })!; // Info-Frage mit Nein: bleibt grün, aber nicht „Alles erfüllt“
    expect(decideByQuestions(q, { ...yes, herzensfrage: { answer: "nein" } })?.decision).toBe("freigegeben");
    expect(ampelText({ mood: "gruen", fulfilment: info })).toEqual({ head: "Freigegeben", sub: "14 von 15 erfüllt" });
    const red = questionFulfilment(q, { ...yes, eigentuemer: { answer: "nein" } })!;
    expect(ampelText({ mood: "rot", fulfilment: red })).toEqual({ head: "Eigentümer: Nein", sub: "14 von 15 erfüllt" });
  });
  it("die Liste zeigt keine Prozentzahl mehr", () => {
    const mood = read("../client/src/components/CallMood.tsx");
    expect(mood).not.toContain('<span className="cq-percent is-small">'); expect(mood).not.toContain('<b className="cq-percent"');
  });
});
describe("v461 – Prüffragen und Kriterien: warum links eine mehr steht", () => {
  it("unter den Kriterien steht der Satz zur eingebauten K.-o.-Frage", () => {
    const view = read("../client/src/components/CallQaWorkspace.tsx");
    expect(view).toContain('<p className="gq-c-builtin">Bei den Prüffragen steht eine mehr: „{DATA_ORIGIN_QUESTION.label}“ ist eingebaut und gilt in jeder Kampagne als K.-o.');
    expect(AROUNDHOME_PRESET.questions).toHaveLength(AROUNDHOME_PRESET.criteria.length); // sonst dieselben Punkte (gleich viele)
  });
});
