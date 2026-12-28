import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeDistance, brandSoundSpots, soundCode, wordsCode } from "../shared/brand-sound";
import {
  answerQuestionsHeuristically, applyAroundhomeSound, applyBuiltInRules, applyContactRule, applyDataOriginRule, applyHausKompassSound, applyThatchRule, applyTimeframeRule,
  aroundhomeMentions, BUILT_IN_KEYS, CONTACT_KEY, decideByQuestions, hausKompassMentions, MOOD_KEY, questionIssue, questionTopic, THATCH_KEY, timeframeFacts, withDataOriginCheck,
  type QualificationAnswer, type QualificationQuestion,
} from "../shared/call-qualification";
import { AROUNDHOME_EW_PRESET, AROUNDHOME_PRESET, CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET } from "../shared/call-qa-presets";
import { FEEDBACK_COLUMNS, FEEDBACK_REASONS, feedbackTable, reasonForQuestion, stornoCompare, stornoText } from "../shared/call-ai-feedback";
import { AROUNDHOME_SOUND_RULE, CONSENT_RULE, crossCheckAnswers, joinCallParts, earlierPartNote, SEASON_RULE, SPLIT_GAP_MS } from "./call-qa";

/**
 * v484 – KI-Gespräche optimiert (Go des Nutzers am 10.12.: „Ansonsten passen die Änderungen. Macht die ganzen Änderungen und zusätzlich müsst ihr noch darauf
 * achten, dass das beim Wort HausKompass genau das gleiche war. Also baut es so um, dass es anhand des Wortklangs erkannt wird.“ – dann „ok optimier die KI-Gespräche“).
 * Die 14 Schreibweisen von „Aroundhome“ stammen aus der Liste des Nutzers (Abschrift der Spracherkennung). Alle Namen und Sätze in den Tests sind erfunden.
 */
const USER_VARIANTS = ["Auer und Horn'", "allah und tom", "ahrantun", "ahrenthorn", "ajote home", "ahornthon", "auerthome", "ahrentholm", "eurem Home", "Abathon", "Rautum", "EuremTown'", "oranthon", "Euronorm"];
const DEC = new Date("2026-12-10T10:00:00Z");
const PHONE_Q: QualificationQuestion = { key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?", rule: "required" };
const HK_Q: QualificationQuestion = { key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required" };
const TIME_Q: QualificationQuestion = { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko" };
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v484 – Aroundhome und HausKompass nach dem Klang", () => {
  it("Kölner Phonetik: gleich klingende Wörter haben denselben Code", () => {
    expect(soundCode("Aroundhome")).toBe("07626"); expect(soundCode("Meier")).toBe(soundCode("Mayer"));
    expect(wordsCode(["Haus", "Kompass"])).toBe(wordsCode(["Haus", "Campus"])); // „C“ am Wortanfang klingt wie „K“
    expect(codeDistance("07626", "076276")).toBe(1); expect(codeDistance("abc", "abc")).toBe(0);
  });
  it("alle 14 Schreibweisen aus der Liste des Nutzers gelten im Satz mit „telefonisch“ als Aroundhome – die KI-Antwort wird Ja", () => {
    for (const variant of USER_VARIANTS) {
      const transcript = `Agent: Wir tragen Ihre Anfrage im System ein und ${variant} wird sich telefonisch bei Ihnen melden. Ist das in Ordnung? Kunde: Ja, okay.`;
      expect(aroundhomeMentions(transcript).length, variant).toBeGreaterThan(0);
      const out = applyAroundhomeSound([PHONE_Q], { anruf_aroundhome: { answer: "nein", note: "Der Name Aroundhome wurde nicht genannt." } }, transcript);
      expect(out.anruf_aroundhome.answer, variant).toBe("ja"); expect(out.anruf_aroundhome.note).toContain("klingt nach Aroundhome");
    }
  });
  it("kein Treffer bei normalen Wörtern an derselben Stelle, bei Personen („Herr Arendt“) und ohne „telefonisch“ bleibt die Pflicht", () => {
    expect(aroundhomeMentions("Agent: Dann wird sich jemand telefonisch bei Ihnen melden. Kunde: Gut.")).toEqual([]);
    expect(aroundhomeMentions("Agent: Unser Partner meldet sich trotzdem telefonisch bei Ihnen. Kunde: Ja.")).toEqual([]);
    expect(aroundhomeMentions("Agent: Guten Tag Herr Arendt, Sie werden telefonisch kontaktiert. Kunde: Okay.")).toEqual([]);
    expect(brandSoundSpots("Agent: Ein Fachbetrieb wird sich telefonisch melden.", "aroundhome")).toEqual([]);
    // der Name ohne ein Wort zum Anruf in der Nähe: beim Satz am Ende bleibt es (seit v513 zählen „ruft Sie an“, „Anruf“, „per Telefon“ wie „telefonisch“)
    const out = applyAroundhomeSound([PHONE_Q], { anruf_aroundhome: { answer: "nein", note: "Aroundhome wurde nicht genannt." } }, "Agent: Oranthon meldet sich bei Ihnen. Kunde: Ja.");
    expect(out.anruf_aroundhome.answer).toBe("nein");
    expect(applyAroundhomeSound([PHONE_Q], { anruf_aroundhome: { answer: "nein", note: "Aroundhome wurde nicht genannt." } }, "Agent: Oranthon ruft Sie dann an. Kunde: Ja.").anruf_aroundhome.answer).toBe("ja"); // v513 (Entscheidung A)
  });
  it("HausKompass: „Haus Campus“, „House Compass“, „Auskompass“ in der Vorstellung – fehlt der Name laut KI, gilt Ja; ein anderer Grund bleibt", () => {
    for (const said of ["Haus Campus", "House Compass", "Auskompass", "Hauskompas"]) {
      const transcript = `Agent: Guten Tag, hier ist Lena Berg von ${said}, Sie hatten sich für Photovoltaik informiert. Kunde: Ja, genau.`;
      expect(hausKompassMentions(transcript).length, said).toBeGreaterThan(0);
      const out = applyHausKompassSound([HK_Q], { hauskompass_genannt: { answer: "nein", note: "Der Mitarbeiter nennt den Firmennamen HausKompass nicht." } }, transcript);
      expect(out.hauskompass_genannt.answer, said).toBe("ja");
    }
    const other = applyHausKompassSound([HK_Q], { hauskompass_genannt: { answer: "unklar", note: "Die Aufnahme bricht nach zwei Sekunden ab." } }, "Agent: Hallo, hier ist Tom von Haus Campus.");
    expect(other.hauskompass_genannt.answer).toBe("unklar");
    expect(hausKompassMentions("Kunde: Wir bauen gerade unser Haus um, die Auskunft war gut.")).toEqual([]);
  });
  it("die Gegenprüfung nach der KI kennt den Klang (crossCheckAnswers) – und der Auftrag an die KI nennt die Beispiele des Nutzers", () => {
    const transcript = "Agent: Guten Tag, hier ist Lena von House Compass. Kunde: Hallo. Agent: Wir tragen Sie ein und Ahornthon wird sich telefonisch melden. Kunde: Mhm, okay.";
    const out = crossCheckAnswers([HK_Q, PHONE_Q], { hauskompass_genannt: { answer: "nein", note: "HausKompass wurde nicht genannt." }, anruf_aroundhome: { answer: "nein", note: "Aroundhome nicht genannt." } }, transcript, { callDate: DEC });
    expect(out.hauskompass_genannt.answer).toBe("ja"); expect(out.anruf_aroundhome.answer).toBe("ja");
    for (const said of ["Auer und Horn", "Oranthon", "Euronorm", "KLANG", "House Compass"]) expect(AROUNDHOME_SOUND_RULE).toContain(said);
  });
});

describe("v484 – „Woher haben Sie meine Daten?“: Wattfox streng, Aroundhome lockerer", () => {
  // v496 (Punkt 7, Go vom 12.12.): erkannt werden die Sätze weiter – einmal gefragt und freundlich weiter ist aber „unklar“ (Zur Prüfung), erst eine Beschwerde danach ist Nein
  // v573 (A5): wird es erklärt und macht der Kunde weiter mit (Ja der KI), ist es Ja – noch einmal gefragt oder eine Beschwerde danach bleibt Nein
  // v573 (A5, Auswertung vom 28.12., Go 15:39): erklärt und der Kunde macht weiter → Ja; ohne klares Ja der KI weiter „Zur Prüfung“
  it("streng (ohne Nachhaken, z. B. Wattfox): auch „Woher kennen Sie mich?“, „Wie kommen Sie auf mich?“ und „Ich habe mich nirgends eingetragen“ zählen – seit v573 erklärt und weiter = Ja", () => {
    for (const said of ["Woher kennen Sie mich eigentlich?", "Wie kommen Sie denn auf mich?", "Ich habe mich nirgends eingetragen.", "Woher haben Sie meinen Namen?", "Ich habe keine Anfrage gestellt."]) {
      const out = applyDataOriginRule({ _datenherkunft: { answer: "ja", note: "Der Kunde erinnert sich." } }, `Kunde: ${said} Agent: Sie hatten sich informiert. Kunde: Ach so, stimmt.`);
      expect(out._datenherkunft.answer, said).toBe("ja");
      expect(applyDataOriginRule({ _datenherkunft: { answer: "unklar" } }, `Kunde: ${said} Agent: Sie hatten sich informiert. Kunde: Ach so, stimmt.`)._datenherkunft.answer, said).toBe("unklar");
      expect(applyDataOriginRule({ _datenherkunft: { answer: "ja" } }, `Kunde: ${said} Agent: Sie hatten sich informiert. Kunde: Das ist trotzdem unseriös.`)._datenherkunft.answer, said).toBe("nein");
    }
  });
  it("streng: deutet etwas darauf hin und die KI meint trotzdem Ja, hört ein Mensch rein – „Woher rufen Sie an?“ ist keine Frage nach den Daten", () => {
    expect(applyDataOriginRule({ _datenherkunft: { answer: "ja", note: "ok" } }, "Kunde: Woher genau haben Sie das mit den Daten?")._datenherkunft.answer).toBe("unklar");
    expect(applyDataOriginRule({ _datenherkunft: { answer: "ja" } }, "Kunde: Woher rufen Sie mich denn an?")._datenherkunft.answer).toBe("ja");
  });
  it("Aroundhome (nachhaken erlaubt): macht der Kunde nach der Erklärung einfach weiter, zählt das Urteil der KI – der Hinweis an die KI sagt das", () => {
    const out = applyDataOriginRule({ _datenherkunft: { answer: "ja", note: "Der Kunde macht mit Interesse weiter." } }, "Kunde: Woher kennen Sie mich? Agent: Sie hatten sich informiert. Kunde: Ach so, ja, erzählen Sie mal.", { followUp: true });
    expect(out._datenherkunft.answer).toBe("ja");
    const lenient = withDataOriginCheck([], undefined, { followUp: true }).find((question) => question.key === "_datenherkunft")!;
    expect(lenient.hint).toContain("einfach mit Interesse weitermacht"); expect(lenient.hint).not.toContain("EINMAL");
    const strict = withDataOriginCheck([], undefined, {}).find((question) => question.key === "_datenherkunft")!;
    expect(strict.hint).toContain("„Woher kennen Sie mich?“"); expect(strict.hint).toContain("und macht der Kunde danach weiter mit (beantwortet Fragen, stimmt einem Termin oder Anruf zu), ist die Antwort Ja"); expect(strict.hint).toContain("Fragt er nur einmal, ohne dass es erklärt wird, und macht freundlich weiter, antworte unklar"); // v496, seit v573 (A5)
  });
});

describe("v484 – neue eingebaute Fragen: Kontakt (K.-o.), Reetdach (K.-o., nur Photovoltaik), Stimmung (nur Hinweis)", () => {
  it("ein neues Gespräch bekommt alle vier eingebauten Fragen – ein schon bewertetes nur die, die es hat (nichts rückwirkend)", () => {
    expect(withDataOriginCheck([], undefined).map((question) => question.key)).toEqual(["_datenherkunft", CONTACT_KEY, THATCH_KEY, MOOD_KEY]);
    expect(withDataOriginCheck([], { _datenherkunft: { answer: "ja" } }).map((question) => question.key)).toEqual(["_datenherkunft"]);
    expect(withDataOriginCheck([], null).map((question) => question.key)).toEqual([]);
    expect(Array.from(BUILT_IN_KEYS)).toEqual(["_datenherkunft", CONTACT_KEY, THATCH_KEY, MOOD_KEY]);
  });
  it("Kontakt: verlangte Löschung = Nein; „Rufen Sie mich nicht mehr an“ = Nein – meint die KI Ja, zur Prüfung; ein Nein ohne Satz geht zur Prüfung", () => {
    expect(applyContactRule({ _kontakt: { answer: "ja" } }, "Kunde: Löschen Sie bitte sofort meine Daten.")._kontakt).toMatchObject({ answer: "nein" });
    expect(applyContactRule({ _kontakt: { answer: "unklar" } }, "Kunde: Rufen Sie mich nicht mehr an, bitte nur per E-Mail.")._kontakt.answer).toBe("nein");
    expect(applyContactRule({ _kontakt: { answer: "ja", note: "Der Kunde ist offen." } }, "Kunde: Rufen Sie mich nicht mehr an. Agent: Darf ich kurz erklären? Kunde: Na gut.")._kontakt.answer).toBe("unklar");
    expect(applyContactRule({ _kontakt: { answer: "ja", note: "später einverstanden" } }, "Kunde: Rufen Sie mich nicht mehr an. Agent: Darf ich kurz erklären? Kunde: Na gut.")._kontakt.answer).toBe("ja"); // v513 (Punkt 9): es zählt die letzte Aussage
    expect(applyContactRule({ _kontakt: { answer: "nein", note: "?" } }, "Kunde: Ja, gerne, schicken Sie das Angebot.")._kontakt.answer).toBe("unklar");
    expect(applyContactRule({}, "Kunde: Schicken Sie mir die Infos bitte per E-Mail, und rufen Sie gern an.")._kontakt.answer).toBe("ja");
  });
  it("Reetdach: ohne Reet oder Stroh gilt Ja; nennt der Kunde ein Reetdach und die KI meint Ja, zur Prüfung; „kein Reetdach“ zählt nicht", () => {
    expect(applyThatchRule({ _reetdach: { answer: "unklar" } }, "Kunde: Ein Satteldach mit Ziegeln.")._reetdach.answer).toBe("ja");
    expect(applyThatchRule({ _reetdach: { answer: "ja" } }, "Kunde: Wir haben ein Reetdach, geht das?")._reetdach.answer).toBe("unklar");
    expect(applyThatchRule({ _reetdach: { answer: "ja" } }, "Kunde: Nein, wir haben kein Reetdach.")._reetdach.answer).toBe("ja");
    expect(applyThatchRule({ _reetdach: { answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Photovoltaik." } }, "Kunde: Reetdach.")._reetdach.answer).toBe("ja");
  });
  it("die K.-o.-Fragen entscheiden (auch ohne eigene entscheidende Fragen der Kampagne) – die Stimmung entscheidet nie", () => {
    const questions = withDataOriginCheck([], undefined);
    const base: Record<string, QualificationAnswer> = { _datenherkunft: { answer: "ja" }, _kontakt: { answer: "ja" }, _reetdach: { answer: "ja" }, _genervt: { answer: "nein", note: "„Ich habe keine Zeit für so was“" } };
    expect(decideByQuestions(questions, base)).toBeNull();
    expect(decideByQuestions(questions, { ...base, _kontakt: { answer: "nein" } })).toMatchObject({ decision: "zurueckgewiesen", reason: "K.-o.: „Ist der Kunde mit weiterem Kontakt einverstanden?“ = Nein" });
    const own: QualificationQuestion[] = [{ key: "interesse", label: "Hat der Kunde Interesse?", rule: "ko" }, ...questions];
    expect(decideByQuestions(own, { ...base, interesse: { answer: "ja" }, _reetdach: { answer: "nein" } })).toMatchObject({ decision: "zurueckgewiesen" });
    expect(decideByQuestions(own, { ...base, interesse: { answer: "ja" } })).toMatchObject({ decision: "freigegeben" });
    expect(questionTopic("Wirkt der Kunde entspannt (nicht genervt)?")).toBe("Stimmung des Kunden"); expect(questionIssue("Wirkt der Kunde entspannt (nicht genervt)?", "nein")).toBe("Kunde wirkt genervt");
    expect(questionIssue("Ist der Kunde mit weiterem Kontakt einverstanden?", "nein")).toBe("Kunde will keine Anrufe oder gelöscht werden");
  });
  it("ohne KI (Stichworte, auch in der Vorschau): Kontakt, Reetdach und Stimmung werden erkannt; alles läuft über applyBuiltInRules", () => {
    const questions = withDataOriginCheck([], undefined);
    const heuristic = answerQuestionsHeuristically(questions, "Kunde: Das ist schon der dritte Anruf heute, ich habe keine Zeit für so was. Wir haben ein Reetdach auf dem Haus, Photovoltaik wäre toll. Bitte nur per E-Mail.");
    expect(heuristic._kontakt.answer).toBe("nein"); expect(heuristic._reetdach.answer).toBe("nein"); expect(heuristic._genervt.answer).toBe("nein"); expect(heuristic._genervt.note).toContain("schon der dritte Anruf");
    const final = applyBuiltInRules(questions, heuristic, "Kunde: Das ist schon der dritte Anruf heute. Bitte nur per E-Mail.");
    expect(final._kontakt.answer).toBe("nein"); expect(final._datenherkunft.answer).toBe("ja");
  });
});

describe("v484 – Zeitrahmen, Eigentümer, Vor-Ort-Termin, Schlusssatz", () => {
  it("„nach der Heizperiode“ = April, „Mitte nächsten Jahres“ = Juni, Spannen ohne „in“ zählen mit dem Ende – gesagt im Dezember: innerhalb von 6 Monaten", () => {
    for (const said of ["Das machen wir nach der Heizperiode.", "Mitte nächsten Jahres wäre gut.", "So 4 bis 6 Monate.", "Zwischen vier und sechs Monaten."]) expect(timeframeFacts(`Kunde: ${said}`, 6, DEC).within.length, said).toBe(1);
    expect(timeframeFacts("Kunde: So 6 bis 9 Monate.", 6, DEC).within).toEqual([]);
    expect(timeframeFacts("Kunde: Nach der Heizperiode.", 6, new Date("2026-05-10T10:00:00Z")).within).toEqual([]); // im Mai ist der nächste April fern
  });
  it("„kommt auf das Angebot an“ ohne späteren Zeitpunkt: aus „unklar“ der KI wird Ja – mit einem späteren Zeitpunkt nicht", () => {
    const yes = applyTimeframeRule([TIME_Q], { umsetzung_6_monate: { answer: "unklar", note: "Der Kunde sagt, es komme auf das Angebot an." } }, "Kunde: Das kommt auf das Angebot an, wenn der Preis passt.", { callDate: DEC });
    expect(yes.umsetzung_6_monate).toMatchObject({ answer: "ja" }); expect(yes.umsetzung_6_monate.note).toContain("kommt auf das Angebot an");
    const later = applyTimeframeRule([TIME_Q], { umsetzung_6_monate: { answer: "unklar" } }, "Kunde: Kommt auf das Angebot an, aber erst in zwei Jahren.", { callDate: DEC });
    expect(later.umsetzung_6_monate.answer).toBe("unklar");
  });
  it("die Aufträge an die KI: Ehepartner und Kinder, die mitentscheiden; ein späterer Termin ist eine Zustimmung; ein kurzes „ja“ reicht; Heizperiode und Spannen", () => {
    expect(CONSENT_RULE).toContain("Ehepartner, Lebenspartner, den Eltern oder Kindern"); expect(CONSENT_RULE).toContain("„ja, aber erst nach Weihnachten“"); expect(CONSENT_RULE).toContain("„mhm“");
    expect(SEASON_RULE).toContain("„nach der Heizperiode“ ist April"); expect(SEASON_RULE).toContain("„Mitte nächsten Jahres“ ist Juni"); expect(SEASON_RULE).toContain("zählt das Ende der Spanne");
    const source = read("./call-qa.ts"); expect(source.match(/\$\{CONSENT_RULE\}/g)?.length).toBe(2); // in beiden Aufträgen
  });
  it("Vorlagen: Aroundhome-Satz – Stelle und Wortlaut egal, Pflichtwort „telefonisch“ bleibt; Eigentümer mit Familie; Wattfox-Schlusssatz nach dem Sinn; Grenzen der Texte", () => {
    const phone = AROUNDHOME_PRESET.questions.find((question) => question.key === "anruf_aroundhome")!;
    expect(phone.label).toBe("Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?");
    expect(phone.hint).toContain("Stelle und Wortlaut egal"); expect(phone.hint).toContain("„telefonisch“, „ruft Sie an“, „Anruf“ und „per Telefon“ zählen gleich"); /* v513 (Entscheidung A) */ expect(phone.hint).toContain("„mhm“");
    expect(AROUNDHOME_EW_PRESET.questions.find((question) => question.key === "anruf_aroundhome")!.label).toBe(phone.label); // derselbe Kunde
    expect(AROUNDHOME_EW_PRESET.instructions).toContain("9) Aroundhome meldet sich telefonisch: Der Mitarbeiter sagt – Stelle und Wortlaut egal –");
    expect(AROUNDHOME_PRESET.questions.find((question) => question.key === "eigentuemer")!.hint).toContain("den Eltern oder Kindern gehört und der Kunde mitentscheidet");
    expect(AROUNDHOME_PRESET.questions.find((question) => question.key === "vor_ort_termin")!.hint).toContain("„ja, aber erst nach Weihnachten“");
    expect(WATTFOX_PRESET.questions.find((question) => question.key === "eigentuemer_entscheider")!.hint).not.toContain("„muss ich erst fragen“");
    expect(WATTFOX_PRESET.questions.find((question) => question.key === "uebergabe")!.hint).toContain("Wortlaut und Stelle im Gespräch sind egal");
    expect(PV_HAUSKOMPASS_PRESET.questions.find((question) => question.key === "uebergabe_angebotsvergleich")!.hint).toContain("Der Sinn zählt");
    for (const preset of CALL_QA_PRESETS) {
      expect(preset.instructions.length, preset.key).toBeLessThanOrEqual(4000);
      for (const question of preset.questions) { expect((question.hint ?? "").length, question.key).toBeLessThanOrEqual(500); expect(question.label.length, question.key).toBeLessThanOrEqual(200); }
    }
  });
});

describe("v484 – geteilte Gespräche, KI-Abweichungen (Begründung, feste Gründe, Storno-Quote)", () => {
  it("geteilte Gespräche: ein Gespräch mit derselben Nummer, das höchstens 10 Minuten vorher endete, ist Teil 1 – die KI bekommt beide Teile", () => {
    expect(SPLIT_GAP_MS).toBe(3_600_000); // v496: 60 statt 10 Minuten
    const part = { id: 7, transcript: "Agent: Hallo, hier ist Lena von Haus Campus.", startedAt: new Date("2026-12-10T09:31:00Z") };
    const joined = joinCallParts(part, "Kunde: Da bin ich wieder.");
    expect(joined).toBe("[Teil 1 – das Gespräch kurz davor mit derselben Nummer, ab 10:31 Uhr]\nAgent: Hallo, hier ist Lena von Haus Campus.\n\n[Teil 2 – dieses Gespräch]\nKunde: Da bin ich wieder.");
    expect(earlierPartNote(part)).toBe("Zusammen mit dem Teil davor bewertet (Gespräch um 10:31 Uhr, derselbe Kunde).");
    const source = read("./call-qa.ts");
    expect(source).toContain("const judged = earlier ? joinCallParts(earlier, transcript) : transcript;");
    expect(source).toContain("const answered = await answerQualification(questions, judged, { callDate: call.startedAt ?? call.createdAt, product });"); // v496: dazu das Produkt des Leads
    expect(source).toContain("const qualificationAnswers = applyBuiltInRules(questions, answered, judged, { followUp });");
  });
  it("feste Gründe statt „Sonstiges“ – eine geänderte Prüffrage bekommt ihren Grund von selbst", () => {
    expect(FEEDBACK_REASONS.map((item) => item.key)).toEqual(["name", "telefonisch", "zustimmung", "schlusssatz", "zeitrahmen", "interesse", "eigentuemer", "vor_ort", "waermepumpe", "einwilligung", "woher", "kontakt", "geteilt", "prueffrage", "daten", "entscheider", "aufnahme", "sonstiges"] /* v513: dazu „telefonisch“, Zustimmung, Wärmepumpe */);
    expect(reasonForQuestion({ key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?" })).toBe("zustimmung"); // seit v513: beim Aroundhome-Satz entscheidet der Beleg der KI – ohne Beleg „Zustimmung“
    expect(reasonForQuestion({ key: "anruf_aroundhome", label: "Hat der Mitarbeiter gesagt, dass sich Aroundhome telefonisch meldet – und ist der Kunde einverstanden?" }, "Aroundhome wird nicht genannt.")).toBe("name");
    expect(reasonForQuestion({ key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?" })).toBe("name");
    expect(reasonForQuestion({ key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?" })).toBe("zeitrahmen");
    expect(reasonForQuestion({ key: "eigentuemer", label: "Ist der Kunde Eigentümer der Immobilie?" })).toBe("eigentuemer");
    expect(reasonForQuestion({ key: "vor_ort_termin", label: "Ist der Kunde mit einem Vor-Ort-Termin einverstanden?" })).toBe("vor_ort");
    expect(reasonForQuestion({ key: "_datenherkunft", label: "Weiß der Kunde, woher wir seine Daten haben?" })).toBe("woher");
    expect(reasonForQuestion({ key: "_kontakt", label: "Ist der Kunde mit weiterem Kontakt einverstanden?" })).toBe("kontakt");
    expect(reasonForQuestion({ key: "x", label: "Wurden alle Fragen gestellt?" })).toBe("prueffrage");
  });
  it("Excel: Spalte „Begründung der KI“ – bei einer Prüffrage ihr Beleg, bei einer Entscheidung ihr Grund", () => {
    expect(FEEDBACK_COLUMNS).toEqual(["Datum", "Gespräch", "Art", "Prüffrage", "KI", "Mensch", "Richtung", "KI unsicher oder falsch" /* v496 */, "Begründung der KI", "Grund der KI stimmt?" /* v513 */, "Grund", "Notiz", "Agent", "Kampagne", "Kategorie", "Von", "Status"]);
    const [row] = feedbackTable([{ createdAt: "2026-12-10T09:00:00Z", callId: 3, kind: "prueffrage", questionLabel: "Ist der Kunde Eigentümer der Immobilie?", aiValue: "nein", humanValue: "ja", reason: "eigentuemer", note: "Das Haus gehört der Ehefrau, er entscheidet mit.", aiNote: "Der Kunde sagt, das Haus gehöre seiner Frau.", status: "offen" }]);
    expect(row[8]).toBe("Der Kunde sagt, das Haus gehöre seiner Frau."); expect(row[9]).toBe(""); expect(row[10]).toBe("Eigentümer oder Entscheider falsch erkannt"); // v496: eine Spalte weiter, v513: noch eine („Grund der KI stimmt?“)
  });
  it("Storno-Quote: gegen die KI freigegeben im Vergleich zu mit der KI – je Lead einmal", () => {
    const compare = stornoCompare([{ ai: "zurueckgewiesen", decision: "freigegeben", leadId: 1 }, { ai: "pruefen", decision: "freigegeben", leadId: 2 }, { ai: "freigegeben", decision: "freigegeben", leadId: 3 }, { ai: "freigegeben", decision: "freigegeben", leadId: 3 }, { ai: null, decision: "zurueckgewiesen", leadId: 4 }], new Set([2, 3]));
    expect(compare).toEqual({ againstAi: { released: 2, cancelled: 1 }, withAi: { released: 1, cancelled: 1 } });
    expect(stornoText(compare.againstAi)).toBe("1 von 2 storniert (50 %)"); expect(stornoText({ released: 0, cancelled: 0 })).toBe("noch keine");
  });
  it("Server: die Begründung der KI wird beim ersten Eintrag gemerkt (Spalte „aiNote“, Migration 0149) – die Übersicht zeigt die Storno-Quote", () => {
    const feedback = read("./call-ai-feedback.ts");
    expect(feedback).toContain("{ reason: reasonForQuestion(question, aiNote) /* v513: beim Aroundhome-Satz entscheidet der Beleg der KI */, aiNote: aiNote?.trim().slice(0, 1000) || null }");
    expect(feedback).toContain("{ aiNote: aiReasonOf(call) }"); expect(feedback).toContain("const storno = stornoCompare(released, new Set(");
    expect(read("../drizzle/0149_ki_begruendung.sql")).toContain("ALTER TABLE `callAiFeedback` ADD `aiNote` text;");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0149_ki_begruendung"');
    expect(read("../drizzle/schema.ts")).toContain('aiNote: text("aiNote")');
  });
  it("Regeln für die Prüferin: Warnung beim Freigeben ohne Aroundhome-Satz, Hinweis „auch die Prüffrage korrigieren“", () => {
    const box = read("../client/src/components/CallAiFeedback.tsx"); const call = read("../client/src/components/CallQaWorkspace.tsx");
    expect(box).toContain('{warning ? <p className="ka-warn" role="alert">'); expect(box).toContain("Lag die KI bei einer Prüffrage falsch? Dann korrigier bitte auch die Prüffrage");
    expect(call).toContain("Ohne Zustimmung zum Anruf bitte nicht freigeben und den Agenten schulen."); expect(call).toContain("warning={releaseWarning(pending)} questions={kiDoubts}");
  });
});
