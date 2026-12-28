import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ampelText, answerQuestionsHeuristically, applyBuiltInRules, applyDataOriginRule, applyHandoverSense, applyInterestRule, applyOwnerRule, applyQuestionScope, applyTimeframeRule,
  brushOffQuote, continuationQuote, continuationReason, DATA_ORIGIN_FOLLOW_UP_QUESTION, DATA_ORIGIN_KEY, DATA_ORIGIN_QUESTION, dataOriginAsks, decideByQuestions, deferralQuote, doubtIn,
  handoverBySense, isHandoverQuestion, ownerQuote, resolveAiContradiction, scopeApplies, systemExcuse, THATCH_KEY, THATCH_QUESTION, timeframeFacts, timeframeScan, transcriptCovers, withDataOriginCheck,
  type QualificationAnswer, type QualificationQuestion,
} from "../shared/call-qualification";
import { CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET } from "../shared/call-qa-presets";
import { CERTAINTY_TEXT, FEEDBACK_COLUMNS, FEEDBACK_REASONS, certaintyOf, feedbackTable, reasonForQuestion, reasonFromAiNote, summarizeFeedback } from "../shared/call-ai-feedback";
import { HELP_TOPICS } from "../shared/help-knowledge";
import { CONSENT_RULE, HANDOVER_RULE, INTEREST_RULE, PV_SCOPE_RULE, SPLIT_GAP_MS, TIMEFRAME_LAST_RULE, crossCheckAnswers } from "./call-qa";

/**
 * v496 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 11.12. (Go des Nutzers am 12.12. für alle 13 Vorschläge).
 * Alle Namen, Sätze und Zahlen in den Tests sind erfunden.
 */
const DEC = new Date("2026-12-10T10:00:00Z");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const byKey = (preset: { questions: QualificationQuestion[] }, key: string) => preset.questions.find((question) => question.key === key)!;
const HANDOVER = byKey(WATTFOX_PRESET, "uebergabe");
const TIME_Q: QualificationQuestion = { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko" };
const OWNER_Q = byKey(WATTFOX_PRESET, "eigentuemer_entscheider");
const INTEREST_Q = byKey(WATTFOX_PRESET, "interesse_produkt");

describe("v496 Punkt 1 – Wattfox-Schlusssatz nach Klang und Sinn", () => {
  const CLOSING = "Agent: Wir tragen das ein. Photovoltaik-Angebote gleich meldet sich dann bei Ihnen, und Sie bekommen bis zu drei Angebote von Fachpartnern aus Ihrer Region. Kunde: Okay, gut.";
  it("„… meldet sich“ und „bis zu drei Angebote“ reichen – der Name darf verzerrt sein, die Stelle ist egal", () => {
    expect(handoverBySense(CLOSING)).toContain("meldet sich"); expect(handoverBySense(CLOSING)).toContain("bis zu drei Angebote");
    const out = crossCheckAnswers([HANDOVER], { uebergabe: { answer: "nein", note: "Der Name Photovoltaik Angebotsvergleich fällt nicht." } }, CLOSING);
    expect(out.uebergabe.answer).toBe("ja"); expect(out.uebergabe.note).toContain("Sinngemäß gesagt"); expect(out.uebergabe.note).toContain("Einschätzung der KI: Der Name Photovoltaik Angebotsvergleich fällt nicht.");
    // mitten im Gespräch statt am Ende – gilt genauso
    expect(applyHandoverSense([HANDOVER], { uebergabe: { answer: "unklar" } }, `Agent: Vorab: Fotovoltec Angebotsvergleich wird sich telefonisch bei Ihnen melden, bis zu 3 Angebote. Kunde: Gut. Agent: Wann möchten Sie umsetzen? Kunde: Im Frühjahr.`).uebergabe.answer).toBe("ja");
  });
  it("fehlt einer der beiden Teile, bleibt die Antwort der KI – und der Aroundhome-Satz ist eine andere Frage", () => {
    expect(handoverBySense("Agent: Photovoltaik Angebotsvergleich meldet sich bei Ihnen. Kunde: Gut.")).toBeNull();
    expect(handoverBySense("Agent: Sie bekommen bis zu drei Angebote. Kunde: Schön.")).toBeNull();
    expect(applyHandoverSense([HANDOVER], { uebergabe: { answer: "nein" } }, "Agent: Sie bekommen bis zu drei Angebote. Kunde: Schön.").uebergabe.answer).toBe("nein");
    const phone: QualificationQuestion = { key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?", rule: "required" };
    expect(isHandoverQuestion(phone)).toBe(false); expect(isHandoverQuestion(HANDOVER)).toBe(true);
    expect(isHandoverQuestion(byKey(PV_HAUSKOMPASS_PRESET, "uebergabe_angebotsvergleich"))).toBe(true); expect(isHandoverQuestion(byKey(PV_HAUSKOMPASS_PRESET, "bis_zu_3_angebote"))).toBe(true);
  });
  it("ohne KI (Stichworte, auch in der Vorschau): die verzerrte Übergabe ist Ja – der Auftrag an die KI sagt es ebenfalls", () => {
    expect(answerQuestionsHeuristically([HANDOVER], CLOSING).uebergabe.answer).toBe("ja");
    expect(HANDOVER_RULE).toContain("Photovoltaik-Angebote gleich"); expect(HANDOVER_RULE).toContain("Wortlaut und Stelle im Gespräch sind egal");
    const source = read("./call-qa.ts"); expect(source.match(/\$\{HANDOVER_RULE\}/g)?.length).toBe(2); // in beiden Aufträgen
  });
});

describe("v496 Punkt 2 – geteilte Gespräche: 60 Minuten; fehlt der erste Teil, kein K.-o.", () => {
  it("60 statt 10 Minuten – die Datenbank sucht gleich nach derselben Nummer (in 60 Minuten liegen bei vielen Agenten Hunderte Gespräche)", () => { expect(SPLIT_GAP_MS).toBe(60 * 60_000); expect(read("./call-qa.ts")).toContain("LIKE ${`%${phone}`}"); });
  it("klingt der Anfang wie eine Fortsetzung („Die Leitung war weg“), steht das in der Begründung – am Smiley „Erster Teil fehlt“", () => {
    for (const said of ["Agent: Hallo, ich bin es wieder, die Leitung war eben weg. Kunde: Ja, hallo.", "Agent: Wir wurden gerade unterbrochen. Kunde: Ja.", "Kunde: So, da bin ich wieder."]) expect(continuationQuote(said), said).not.toBeNull();
    expect(continuationQuote("Agent: Guten Tag, hier ist Lena von HausKompass. Kunde: Hallo.")).toBeNull();
    expect(continuationQuote(`${"Agent: Bla bla. ".repeat(80)}Kunde: Die Leitung war weg.`)).toBeNull(); // nur am Anfang des Gesprächs
    const reason = continuationReason("die Leitung war eben weg");
    expect(reason).toBe("Fortsetzung: Das Gespräch klingt wie die Fortsetzung eines anderen („die Leitung war eben weg“), der erste Teil fehlt – bitte reinhören");
    const info = { yes: 3, no: 1, unclear: 0, total: 4, percent: 75, failed: ["Ist der Kunde Eigentümer bzw. Entscheider?"], open: [], allYes: 3, allTotal: 4 };
    expect(ampelText({ mood: "gelb", fulfilment: info, nextStep: reason })).toEqual({ head: "Erster Teil fehlt", sub: "bitte reinhören" });
    const source = read("./call-qa.ts");
    expect(source).toContain('const continued = !earlier && decision === "zurueckgewiesen" ? continuationQuote(transcript) : null; if (continued) decision = "pruefen";');
  });
});

describe("v496 Punkt 3 – Zeitrahmen: die letzte Aussage zählt, Preis und Angebote, Beschluss bald", () => {
  const all = (answer: QualificationAnswer["answer"], note?: string): Record<string, QualificationAnswer> => ({ umsetzung_6_monate: { answer, ...(note ? { note } : {}) } });
  it("timeframeScan kennt die Reihenfolge – timeframeFacts bleibt, wie es war", () => {
    const text = "Kunde: Erst in zwei Jahren. Agent: Wirklich? Kunde: Na gut, dann in drei Monaten.";
    const scan = timeframeScan(text, 6, DEC);
    expect(scan.order.map((item) => [item.kind, item.said])).toEqual([["beyond", "in zwei Jahren"], ["within", "in drei Monaten"]]);
    expect(timeframeFacts(text, 6, DEC)).toEqual({ within: ["in drei Monaten"], beyond: ["in zwei Jahren"], later: [] });
    expect(scan.order[1].short).toBe(false); expect(timeframeScan("Kunde: Ja, nächste Woche.", 6, DEC).order[0].short).toBe(true); // ein Termin, nicht die Umsetzung
  });
  it("erst später, dann doch früher: Nein der KI → Zur Prüfung; umgekehrt Ja der KI → Zur Prüfung; „nächste Woche“ (Termin) zählt nicht als letzte Aussage", () => {
    const corrected = "Kunde: Erst in zwei Jahren. Agent: Wirklich? Kunde: Na gut, dann in drei Monaten.";
    expect(applyTimeframeRule([TIME_Q], all("nein"), corrected, { callDate: DEC }).umsetzung_6_monate).toMatchObject({ answer: "unklar" });
    expect(applyTimeframeRule([TIME_Q], all("nein"), corrected, { callDate: DEC }).umsetzung_6_monate.note).toContain("es zählt die letzte Aussage");
    const later = "Kunde: In drei Monaten vielleicht. Agent: Sicher? Kunde: Nein, eher in zwei Jahren.";
    expect(applyTimeframeRule([TIME_Q], all("ja"), later, { callDate: DEC }).umsetzung_6_monate).toMatchObject({ answer: "unklar" });
    const appointment = "Kunde: In zwei Jahren. Agent: Passt ein Termin? Kunde: Ja, gerne, nächste Woche.";
    expect(applyTimeframeRule([TIME_Q], all("nein"), appointment, { callDate: DEC }).umsetzung_6_monate).toEqual({ answer: "nein" }); // das Nein der KI bleibt
    expect(answerQuestionsHeuristically([TIME_Q], appointment, { callDate: DEC }).umsetzung_6_monate.answer).toBe("nein");
    expect(answerQuestionsHeuristically([TIME_Q], corrected, { callDate: DEC }).umsetzung_6_monate.answer).toBe("ja");
    // „vielleicht bald“ ist keine sichere letzte Aussage
    expect(applyTimeframeRule([TIME_Q], all("nein"), "Kunde: Irgendwann mal, vielleicht bald.", { callDate: DEC }).umsetzung_6_monate).toEqual({ answer: "nein" });
  });
  it("„kommt auf den Preis an“: Ja, wenn der Kunde Angebote möchte – auch aus einem Nein der KI; ohne Wunsch nach Angeboten Zur Prüfung", () => {
    const wants = "Kunde: Das kommt auf den Preis an. Agent: Dann schicken wir Ihnen Angebote. Kunde: Ja, gerne, die Angebote schaue ich mir an.";
    expect(applyTimeframeRule([TIME_Q], all("nein", "Der Kunde legt sich nicht fest."), wants, { callDate: DEC }).umsetzung_6_monate).toMatchObject({ answer: "ja" });
    expect(applyTimeframeRule([TIME_Q], all("nein"), "Kunde: Das kommt auf den Preis an.", { callDate: DEC }).umsetzung_6_monate).toMatchObject({ answer: "unklar" });
    expect(applyTimeframeRule([TIME_Q], all("unklar"), "Kunde: Das kommt auf den Preis an.", { callDate: DEC }).umsetzung_6_monate).toMatchObject({ answer: "ja" }); // wie seit v484
    // nennt der Beleg der KI einen späteren Zeitpunkt, bleibt ihr Nein
    expect(applyTimeframeRule([TIME_Q], all("nein", "Der Kunde will erst in zwei Jahren umsetzen."), wants, { callDate: DEC }).umsetzung_6_monate.answer).toBe("nein");
  });
  it("bald ein Beschluss oder Termin und vorher Angebote = Ja; „nur Preise per Post, keine Beratung“ bleibt Nein", () => {
    const meeting = "Kunde: Im Januar ist unsere Eigentümerversammlung, vorher hätte ich gern die Angebote.";
    const out = applyTimeframeRule([TIME_Q], all("nein", "Die Umsetzung hängt von der Versammlung ab."), meeting, { callDate: DEC }).umsetzung_6_monate;
    expect(out.answer).toBe("ja"); expect(out.note).toContain("Eigentümerversammlung");
    const brushed = "Kunde: Das kommt auf den Preis an, schicken Sie mir nur die Preise per Post, ich brauche keine Beratung.";
    expect(applyTimeframeRule([TIME_Q], all("nein"), brushed, { callDate: DEC }).umsetzung_6_monate).toEqual({ answer: "nein" });
    expect(TIMEFRAME_LAST_RULE).toContain("zählt die letzte Aussage"); expect(TIMEFRAME_LAST_RULE).toContain("Eigentümerversammlung im Januar"); expect(TIMEFRAME_LAST_RULE).toContain("nur Preise per Post oder E-Mail");
    expect(read("./call-qa.ts").match(/\$\{TIMEFRAME_LAST_RULE\}/g)?.length).toBe(2);
  });
});

describe("v496 Punkt 4 – Eigentümer", () => {
  it("„Ich bin Eigentümer“ ist Ja – wer die Entscheidung abschiebt oder Mieter ist, bleibt Nein", () => {
    expect(ownerQuote("Agent: Gehört Ihnen das Haus? Kunde: Ja, ich bin der Eigentümer.")).toBe("ich bin der Eigentümer");
    expect(ownerQuote("Kunde: Bin ich der Eigentümer? Keine Ahnung.")).toBeNull(); // eine Frage ist keine Aussage
    const out = applyOwnerRule([OWNER_Q], { eigentuemer_entscheider: { answer: "nein", note: "Unklar, wer entscheidet." } }, "Kunde: Ja, ich bin der Eigentümer.");
    expect(out.eigentuemer_entscheider.answer).toBe("ja"); expect(out.eigentuemer_entscheider.note).toContain("„ich bin der Eigentümer“");
    expect(deferralQuote("Kunde: Ich bin der Eigentümer, aber das entscheidet meine Tochter.")).not.toBeNull();
    expect(applyOwnerRule([OWNER_Q], { eigentuemer_entscheider: { answer: "nein" } }, "Kunde: Ich bin der Eigentümer, aber das entscheidet meine Tochter.").eigentuemer_entscheider.answer).toBe("nein");
    expect(deferralQuote("Kunde: Das entscheiden meine Frau und ich zusammen.")).toBeNull(); // gemeinsam = mitentscheiden
    expect(applyOwnerRule([OWNER_Q], { eigentuemer_entscheider: { answer: "nein", note: "Der Kunde ist Mieter." } }, "Kunde: Ich bin der Eigentümer der Wohnung unten.").eigentuemer_entscheider.answer).toBe("nein");
  });
  it("der Auftrag an die KI und die Vorlagen nennen Freundin, Freund und „dabei oder einverstanden“", () => {
    expect(CONSENT_RULE).toContain("ausdrücklich auch der Freundin, dem Freund"); expect(CONSENT_RULE).toContain("beim Gespräch oder beim Termin dabei oder einverstanden"); expect(CONSENT_RULE).toContain("die Entscheidung abschiebt");
    expect(CONSENT_RULE).toContain("Ehepartner, Lebenspartner, den Eltern oder Kindern"); // wie seit v484
    for (const preset of CALL_QA_PRESETS) for (const question of preset.questions) if (/eigentümer/i.test(question.label) && question.hint) expect(question.hint, `${preset.key}/${question.key}`).toContain("Freundin oder Freund");
  });
});

describe("v496 Punkt 5 – Interesse strenger", () => {
  it("„Schicken Sie mir was zu“, „nur Preise“, „keine Beratung“ → aus Ja wird unklar (Zur Prüfung); Angebote zuschicken ist Interesse", () => {
    for (const said of ["Kunde: Schicken Sie mir einfach was zu.", "Kunde: Ich will erst mal nur die Preise wissen.", "Kunde: Ich brauche keine Beratung."]) {
      expect(brushOffQuote(said), said).not.toBeNull();
      expect(applyInterestRule([INTEREST_Q], { interesse_produkt: { answer: "ja" } }, said).interesse_produkt.answer, said).toBe("unklar");
    }
    expect(brushOffQuote("Kunde: Schicken Sie mir die Angebote gerne zu.")).toBeNull();
    expect(applyInterestRule([INTEREST_Q], { interesse_produkt: { answer: "ja" } }, "Kunde: Ja, gerne, schicken Sie mir die Angebote.").interesse_produkt.answer).toBe("ja");
    expect(answerQuestionsHeuristically([INTEREST_Q], "Kunde: Ja, schicken Sie mir mal Infos per Mail.").interesse_produkt.answer).toBe("unklar");
    expect(INTEREST_RULE).toContain("„Schicken Sie mir was zu“"); expect(read("./call-qa.ts").match(/\$\{INTEREST_RULE\}/g)?.length).toBe(2);
    expect(INTEREST_Q.hint).toContain("unklar, nicht Ja");
  });
});

describe("v496 Punkt 6 – Widersprüche der KI → Zur Prüfung", () => {
  const questions = withDataOriginCheck([TIME_Q, INTEREST_Q], undefined);
  const base: Record<string, QualificationAnswer> = { umsetzung_6_monate: { answer: "ja" }, interesse_produkt: { answer: "ja" }, _datenherkunft: { answer: "ja" }, _kontakt: { answer: "ja" }, _reetdach: { answer: "ja" }, _genervt: { answer: "ja" } };
  it("K.-o. der Kampagne, aber die KI hält den Lead für verkaufbar → Zur Prüfung (am Smiley „Widerspruch der KI“); ein Satz des Kunden (eingebaute Frage) bleibt K.-o.", () => {
    const answers = { ...base, umsetzung_6_monate: { answer: "nein" as const } };
    const out = resolveAiContradiction(questions, answers, decideByQuestions(questions, answers), { verdict: "verkaufbar" });
    expect(out).toEqual({ decision: "pruefen", reason: "Widerspruch: Die KI hält den Lead für verkaufbar, aber „Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?“ = Nein – bitte reinhören" });
    expect(resolveAiContradiction(questions, answers, decideByQuestions(questions, answers), { verdict: "nachfassen", nextStep: "Lead ist verkaufbar, an Wattfox geben." })?.decision).toBe("pruefen"); // so stand es in der Begründung
    expect(resolveAiContradiction(questions, answers, decideByQuestions(questions, answers), { verdict: "nicht_verkaufbar", nextStep: "Nicht verkaufbar." })?.decision).toBe("zurueckgewiesen");
    expect(resolveAiContradiction(questions, answers, decideByQuestions(questions, answers), { verdict: "verkaufbar", unscored: true })?.decision).toBe("zurueckgewiesen"); // ohne Kriterien kein Urteil
    // fehlt eine Pflicht (z. B. HausKompass), bleibt es beim Zurückweisen – egal wie verkaufbar
    const withDuty = [{ key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required" as const }, ...questions]; const duty = { ...base, hauskompass_genannt: { answer: "nein" as const } };
    expect(resolveAiContradiction(withDuty, duty, decideByQuestions(withDuty, duty), { verdict: "verkaufbar" })?.decision).toBe("zurueckgewiesen");
    const builtIn = { ...answers, _datenherkunft: { answer: "nein" as const } };
    expect(resolveAiContradiction(questions, builtIn, decideByQuestions(questions, builtIn), { verdict: "verkaufbar" })?.decision).toBe("zurueckgewiesen");
    const info = { yes: 5, no: 1, unclear: 0, total: 6, percent: 83, failed: [TIME_Q.label], open: [], allYes: 5, allTotal: 6 };
    expect(ampelText({ mood: "gelb", fulfilment: info, nextStep: out!.reason })).toEqual({ head: "Widerspruch der KI", sub: "Umsetzung in 6 Monaten: Nein" });
  });
  it("alles erfüllt, aber „nicht verkaufbar“ oder „unklar“ – oder Zweifel im Beleg einer Ja-Antwort → Zur Prüfung; „nachfassen“ allein nicht", () => {
    const decided = decideByQuestions(questions, base); expect(decided?.decision).toBe("freigegeben");
    expect(resolveAiContradiction(questions, base, decided, { verdict: "nicht_verkaufbar" })).toEqual({ decision: "pruefen", reason: "Widerspruch: Alle entscheidenden Fragen sind erfüllt, aber die KI meint „nicht verkaufbar“ – bitte reinhören" });
    expect(resolveAiContradiction(questions, base, decided, { verdict: "unklar" })?.decision).toBe("pruefen");
    expect(resolveAiContradiction(questions, base, decided, { verdict: "nachfassen" })?.decision).toBe("freigegeben");
    expect(resolveAiContradiction(questions, base, decided, { verdict: "verkaufbar" })?.decision).toBe("freigegeben");
    const doubt = { ...base, interesse_produkt: { answer: "ja" as const, note: "Der Kunde bleibt skeptisch und will nur Preise vergleichen." } };
    expect(resolveAiContradiction(questions, doubt, decideByQuestions(questions, doubt), { verdict: "verkaufbar" })?.reason).toContain("die KI notiert Zweifel („Der Kunde bleibt skeptisch und will nur Preise vergleichen“)");
    for (const note of ["Anfangs skeptisch, dann aber überzeugt.", "Der Kunde hat keine Zweifel.", "Er war unsicher, hat dann aber klar zugestimmt."]) expect(doubtIn(note), note).toBeNull();
    expect(doubtIn("Es ist nicht ganz klar, ob er Interesse hat.")).toBe("Es ist nicht ganz klar, ob er Interesse hat");
  });
  it("am Server und in der Vorschau dieselbe Regel", () => {
    expect(read("./call-qa.ts")).toContain("const byQuestions = resolveAiContradiction(questions, qualificationAnswers, decideByQuestions(questions, qualificationAnswers), evaluation);");
    const demoPath = ["..", "client", "src", "demo", "back" + "end.ts"].join("/");
    expect(read(demoPath)).toContain("resolveAiContradiction(questions, qualificationAnswers, decideByQuestions(questions, qualificationAnswers), { verdict, nextStep: evaluation.nextStep })");
  });
});

describe("v496 Punkt 7 – „Woher haben Sie meine Daten?“ (ohne Nachhaken, z. B. Wattfox)", () => {
  const ai = (answer: QualificationAnswer["answer"], note = "Der Kunde ist danach einverstanden."): Record<string, QualificationAnswer> => ({ [DATA_ORIGIN_KEY]: { answer, note } });
  const ONCE = "Kunde: Woher haben Sie meine Daten? Agent: Sie hatten sich im Internet informiert. Kunde: Ach so. Ja, dann erzählen Sie mal.";
  // v573 (A5, Auswertung vom 28.12.): wird es erklärt und macht der Kunde weiter mit (Ja der KI), ist es Ja – ohne klares Ja der KI bleibt es „Zur Prüfung“
  it("einmal gefragt und freundlich weiter → unklar (Zur Prüfung) statt K.-o. – seit v573 mit Ja der KI (erklärt) → Ja", () => {
    expect(applyDataOriginRule(ai("unklar"), ONCE)[DATA_ORIGIN_KEY]).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („Woher haben Sie meine Daten“), und macht danach weiter – bitte reinhören." });
    expect(applyDataOriginRule(ai("ja"), ONCE)[DATA_ORIGIN_KEY]).toEqual({ answer: "ja", note: "Der Kunde fragt einmal, woher wir seine Daten haben („Woher haben Sie meine Daten“); es wird erklärt, und er macht danach weiter mit – das zählt als Ja. Einschätzung der KI: Der Kunde ist danach einverstanden." });
    expect(applyDataOriginRule(ai("nein", "Der Kunde fragt nach der Herkunft."), ONCE)[DATA_ORIGIN_KEY].answer).toBe("unklar");
  });
  it("fragt er am Ende noch einmal, beschwert sich oder sieht die KI eine Beschwerde → Nein", () => {
    const twice = `${ONCE} Agent: Und das Dach? Kunde: Süden. Agent: Prima, dann melden sich bis zu drei Fachpartner. Kunde: Aber woher haben Sie denn meine Nummer?`;
    expect(dataOriginAsks(twice)).toHaveLength(2); expect(applyDataOriginRule(ai("ja"), twice)[DATA_ORIGIN_KEY].answer).toBe("nein");
    expect(dataOriginAsks("Kunde: Woher haben Sie meine Daten? Woher kennen Sie mich überhaupt?")).toHaveLength(1); // im selben Atemzug = einmal
    expect(applyDataOriginRule(ai("ja"), "Kunde: Woher haben Sie meine Daten? Agent: Aus dem Internet. Kunde: Das ist Datenmissbrauch, ich gehe zur Verbraucherzentrale.")[DATA_ORIGIN_KEY].answer).toBe("nein");
    expect(applyDataOriginRule(ai("nein", "Der Kunde beschwert sich über den Anruf."), ONCE)[DATA_ORIGIN_KEY].answer).toBe("nein");
  });
  it("„Das steht so im System“ ist keine Erklärung – beim Nachhaken (Aroundhome) und als Hinweis", () => {
    const excuse = "Kunde: Woher haben Sie meine Daten? Agent: Das steht so bei uns im System. Kunde: Na gut.";
    expect(systemExcuse(excuse)).toBe("steht so bei uns im System"); expect(systemExcuse("Agent: Wir tragen Ihre Anfrage im System ein. Kunde: Gut.")).toBeNull();
    expect(applyDataOriginRule(ai("ja"), excuse, { followUp: true })[DATA_ORIGIN_KEY]).toMatchObject({ answer: "unklar" });
    expect(applyDataOriginRule(ai("ja"), "Kunde: Woher kommt das? Agent: Das steht so im System. Kunde: Okay.")[DATA_ORIGIN_KEY].answer).toBe("unklar"); // ohne klaren Satz: ein Hinweis
    expect(DATA_ORIGIN_QUESTION.hint).toContain("„Das steht so im System“ ist keine Erklärung"); expect(DATA_ORIGIN_FOLLOW_UP_QUESTION.hint).toContain("„Das steht so im System“ ist keine Erklärung");
  });
});

describe("v496 Punkt 8 – Photovoltaik-Fragen nur bei Photovoltaik-Leads; Schiefer ist kein Reet", () => {
  const WP_CALL = "Agent: Es geht um Ihre Wärmepumpe. Kunde: Ja. Agent: Photovoltaik Angebotsvergleich meldet sich bei Ihnen. Kunde: Gut, wir haben ein Schieferdach.";
  it("der Firmenname „Photovoltaik Angebotsvergleich“ allein macht kein Photovoltaik-Gespräch – das Produkt des Leads entscheidet mit", () => {
    expect(transcriptCovers(WP_CALL, "photovoltaik")).toBe(false); expect(transcriptCovers("Kunde: Wir wollen eine Photovoltaikanlage.", "photovoltaik")).toBe(true);
    expect(scopeApplies("photovoltaik", "Kunde: Photovoltaik haben wir schon.", "Wärmepumpe")).toBe(false);
    expect(scopeApplies("photovoltaik", "Kunde: Photovoltaik haben wir schon.", "Photovoltaik & Wärmepumpe")).toBe(true);
    expect(scopeApplies("photovoltaik", "Kunde: Photovoltaik haben wir schon.", null)).toBe(true);
    expect(scopeApplies("waermepumpe", "Kunde: Eine Wärmepumpe wäre gut.", "Photovoltaik")).toBe(true); // nur Photovoltaik-Fragen entfallen
    const thatch = applyQuestionScope([THATCH_QUESTION], { [THATCH_KEY]: { answer: "nein" } }, "Kunde: Photovoltaik haben wir schon, das Dach ist reetgedeckt.", "Wärmepumpe");
    expect(thatch[THATCH_KEY]).toEqual({ answer: "ja", note: "Entfällt – der Lead gehört zu „Wärmepumpe“, nicht zu Photovoltaik." });
    expect(crossCheckAnswers([THATCH_QUESTION], { [THATCH_KEY]: { answer: "nein" } }, WP_CALL)[THATCH_KEY].note).toMatch(/^Entfällt/);
  });
  it("Schiefer, Ziegel, Blech sind kein Reet – aus einem Nein der KI wird Ja", () => {
    const questions = withDataOriginCheck([], undefined);
    const out = applyBuiltInRules(questions, { [THATCH_KEY]: { answer: "nein", note: "Das Dach ist ungeeignet." } }, "Kunde: Wir haben ein Schieferdach und wollen Photovoltaik.");
    expect(out[THATCH_KEY]).toEqual({ answer: "ja", note: "Im Gespräch geht es um ein Dach mit „Schieferdach“ – das ist kein Reet. Einschätzung der KI: Das Dach ist ungeeignet." });
    expect(THATCH_QUESTION.hint).toContain("Schiefer, Ziegel, Blech, Bitumen oder Eternit sind kein Reet"); expect(PV_SCOPE_RULE).toContain("Schiefer, Ziegel, Blech");
  });
});

describe("v496 Punkte 9 bis 13 – Prüferin und KI-Abweichungen", () => {
  it("Punkt 11: neuer Grund „Schlusssatz oder Übergabe nicht erkannt“ – und der Grund aus der Begründung der KI", () => {
    expect(FEEDBACK_REASONS.map((item) => item.key).slice(0, 4)).toEqual(["name", "telefonisch", "zustimmung", "schlusssatz"]); // v513: zwei neue Gründe davor
    expect(FEEDBACK_REASONS.find((item) => item.key === "schlusssatz")?.label).toBe("Schlusssatz oder Übergabe nicht erkannt");
    expect(reasonForQuestion(HANDOVER)).toBe("schlusssatz"); expect(reasonForQuestion({ key: "uebergabe_fachbetrieb", label: "Wurde angekündigt, dass sich ein Fachbetrieb meldet?" })).toBe("schlusssatz");
    expect(reasonForQuestion({ key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?" }, "Der Name Aroundhome wird nicht genannt.")).toBe("name"); // seit v513 nach dem Beleg der KI
    expect(reasonFromAiNote("K.-o.: „Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?“ = Nein · Kunde will erst 2028.")).toBe("zeitrahmen");
    expect(reasonFromAiNote("Pflichtfrage „Hat der Mitarbeiter HausKompass genannt?“ = Nein")).toBe("name");
    expect(reasonFromAiNote("„Ist der Kunde Eigentümer bzw. Entscheider?“ ist unklar – bitte reinhören")).toBe("eigentuemer");
    expect(reasonFromAiNote("K.-o.: „Weiß der Kunde, woher wir seine Daten haben?“ = Nein")).toBe("woher");
    expect(reasonFromAiNote(continuationReason("die Leitung war weg"))).toBe("geteilt");
    expect(reasonFromAiNote("Widerspruch: „Hat der Kunde Interesse am Produkt (Photovoltaik bzw. Wärmepumpe)?“ = Ja, aber die KI notiert Zweifel („skeptisch“) – bitte reinhören")).toBe("interesse");
    expect(reasonFromAiNote("Alle 5 entscheidenden Fragen erfüllt · Übergeben")).toBeNull(); expect(reasonFromAiNote(null)).toBeNull();
  });
  it("Punkt 13: KI unsicher (Zur Prüfung → entschieden) getrennt von KI falsch (Freigeben ↔ Zurückweisen) – Zahlen, Liste und Excel", () => {
    expect(certaintyOf("pruefen", "freigegeben")).toBe("unsicher"); expect(certaintyOf("pruefen", "zurueckgewiesen")).toBe("unsicher");
    expect(certaintyOf("zurueckgewiesen", "freigegeben")).toBe("falsch"); expect(certaintyOf("freigegeben", "zurueckgewiesen")).toBe("falsch");
    expect(certaintyOf("freigegeben", "pruefen")).toBeNull(); expect(certaintyOf("pruefen", "pruefen")).toBeNull();
    // wie am 11.12.: 9× Zur Prüfung → Freigeben, 2× Zur Prüfung → Zurückweisen, 8× Zurückweisen → Freigeben, 2× Freigeben → Zurückweisen
    const row = (aiValue: string, humanValue: string) => ({ kind: "entscheidung", aiValue, humanValue, reason: null, note: null, status: "offen" });
    const rows = [...Array(9).fill(row("pruefen", "freigegeben")), ...Array(2).fill(row("pruefen", "zurueckgewiesen")), ...Array(8).fill(row("zurueckgewiesen", "freigegeben")), ...Array(2).fill(row("freigegeben", "zurueckgewiesen"))];
    expect(summarizeFeedback(rows).certainty).toEqual({ unsicher: 11, falsch: 10 });
    expect(FEEDBACK_COLUMNS[7]).toBe("KI unsicher oder falsch");
    const [line] = feedbackTable([{ createdAt: "2026-12-11T09:00:00Z", callId: 7, kind: "entscheidung", aiValue: "pruefen", humanValue: "freigegeben", reason: "schlusssatz", note: "Satz war da.", status: "offen" }]);
    expect(line[7]).toBe(CERTAINTY_TEXT.unsicher); expect(line[10]).toBe("Schlusssatz oder Übergabe nicht erkannt"); // seit v513 steht davor „Grund der KI stimmt?“
  });
  it("Punkte 9, 10 und 12: Kasten mit Warnung beim Freigeben ohne HausKompass, Vorschlag im Kasten, Hinweis bei „Sonstiges“, Kachel „Unsicher oder falsch“", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx"); const box = read("../client/src/components/CallAiFeedback.tsx");
    expect(page).toContain("Laut KI wurde HausKompass nicht genannt. Ohne HausKompass bitte nicht freigeben und den Agenten schulen.");
    expect(page).toContain('(decision === "freigegeben" && (phoneMissing || hausKompassMissing))'); expect(page).toContain("suggested={suggestedReason}");
    expect(box).toContain('<i className="ka-suggest-tag">Vorschlag</i>'); expect(box).toContain("„Sonstiges“ bitte nur, wenn wirklich kein anderer Grund passt");
    expect(box).toContain("reason: suggested && isFeedbackReason(suggested) ? suggested : null"); expect(box).toContain("<dt>Unsicher oder falsch</dt>");
    expect(read("./call-ai-feedback.ts")).toContain("reason: isFeedbackReason(input?.reason) ? input!.reason : reasonFromAiNote(aiReasonOf(call))"); // ohne gewählten Grund von selbst
  });
});

describe("v496 – Hilfe, Vorlagen, nichts rückwirkend", () => {
  it("die Hilfe erklärt alle Punkte – die Vorlagen bleiben in ihren Grenzen", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "ki-gespraeche-496")!;
    expect(topic.answer).toContain("seit Version 496"); expect(topic.answer).toContain("Unsicher oder falsch"); expect(topic.answer).toContain("Nichts wirkt rückwirkend");
    for (const said of ["Was ist ein Widerspruch der KI?", "Wieso zählt die letzte Aussage?", "steht so im System", "KI unsicher oder falsch"]) expect(topic.keys.test(said), said).toBe(true);
    for (const preset of CALL_QA_PRESETS) for (const question of preset.questions) expect((question.hint ?? "").length, question.key).toBeLessThanOrEqual(500);
  });
});
