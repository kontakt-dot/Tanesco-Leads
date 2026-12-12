import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { answerQuestionsHeuristically, applyBuiltInRules, applyDataOriginRule, CONTACT_KEY, DATA_ORIGIN_KEY, MOOD_KEY, THATCH_KEY, DATA_ORIGIN_QUESTION, dataOriginQuote, decideByQuestions, questionFulfilment, withDataOriginCheck, type QualificationQuestion } from "../shared/call-qualification";

/**
 * v433 (Wunsch vom 03.12.): „Eine Kontrolle: Wenn jemand den Satz nennt ‚Woher haben Sie meine Daten?‘ oder ‚Ich weiß nicht, woher Sie das haben,
 * meine Daten‘, dann soll es auch als K.-o.-Kriterium markiert werden.“ Eingebaut für jedes neue Gespräch – nie rückwirkend.
 */
describe("v433 – K.-o.: Kunde fragt, woher wir seine Daten haben", () => {
  it("erkennt die Sätze des Kunden – auch ohne Satzzeichen und mit Füllwörtern", () => {
    for (const said of [
      "Agent: Guten Tag, hier ist Lisa. Kunde: Woher haben Sie meine Daten?",
      "kunde ja hallo woher haben sie denn eigentlich meine telefonnummer",
      "ich weiß nicht woher sie das haben meine daten",
      "Ich weiß gar nicht, woher Sie meine Nummer haben.",
      "Moment mal, wo haben Sie meine Nummer her?",
      "Wie kommen Sie an meine Daten?",
      "Woher hat die Firma meine Adresse?",
      "Woher haben Sie die Daten?",
      "ich weiss nicht woher sie das haben mit meiner nummer",
      "Kunde: Von wem haben Sie meine Nummer?",
      "Kunde: Moment, wer hat Ihnen meine Telefonnummer gegeben?",
      "Sprecher 1: Guten Tag, Solarberatung Nord. Sprecher 2: Woher haben Sie meine Daten?", // ohne klare Rollen zählt alles
    ]) expect(dataOriginQuote(said), said).not.toBeNull();
    expect(dataOriginQuote("Kunde: Woher haben Sie meine Daten? Agent: Sie hatten angefragt.")).toBe("Woher haben Sie meine Daten");
    expect(dataOriginQuote("ich weiß nicht woher sie das haben meine daten")).toBe("ich weiß nicht woher sie das haben meine daten");
  });

  it("der Mitarbeiter erklärt die Herkunft – oder es geht um etwas anderes: kein K.-o.", () => {
    for (const said of [
      "Agent: Sie fragen sich vielleicht, woher wir Ihre Daten haben: Sie hatten auf unserer Seite eine Anfrage gestellt. Kunde: Ach ja, stimmt.",
      "Kunde: Ich weiß nicht, woher Sie das haben mit der Förderung, das ist doch ausgelaufen.",
      "Kunde: Woher haben Sie die Information über die Förderung?",
      "Agent: Die Daten haben wir aus Ihrer Anfrage. Kunde: Gut.",
      "Kunde: Ja, ich bin Eigentümer und habe Interesse an einer Wärmepumpe.",
      "Agent: Woher haben Sie die Daten zum Stromverbrauch – von der Jahresabrechnung? Kunde: Ja, genau.", // fragt der Mitarbeiter, zählt es nicht
      "Woher haben Sie die Daten zum Verbrauch? Aus der Abrechnung.", // andere Daten
      "Mitarbeiterin: Falls Sie sich fragen, woher haben Sie meine Daten: Sie haben bei uns angefragt. Kunde: Ach so, ja.",
    ]) expect(dataOriginQuote(said), said).toBeNull();
  });

  it("Antwort: ausdrücklicher Satz = Nein mit Beleg; die KI darf es sinngemäß erkennen; ohne Hinweis gilt Ja statt „unklar“", () => {
    const said = applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja" } }, "Kunde: Woher haben Sie meine Daten?");
    // v496 (Punkt 7, Go vom 12.12.): einmal gefragt – ohne Beschwerde und ohne zweite Frage – ist nicht mehr sofort K.-o., ein Mensch hört rein
    expect(said[DATA_ORIGIN_KEY]).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („Woher haben Sie meine Daten“) – bitte reinhören." });
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja" } }, "Kunde: Woher haben Sie meine Daten? Das ist doch unseriös.")[DATA_ORIGIN_KEY].answer).toBe("nein"); // beschwert sich danach
    const meant = applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "nein", note: "Er fragt, wie man auf ihn gekommen ist." } }, "Kunde: Wie sind Sie denn auf mich gekommen?");
    expect(meant[DATA_ORIGIN_KEY].answer).toBe("unklar"); // v496: einmal gefragt = Zur Prüfung (vorher Nein)
    // ein „Nein“ der KI ohne passenden Satz des Kunden: nicht zurückweisen, sondern reinhören
    const guessed = applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "nein", note: "Es wird nicht erklärt, woher die Daten stammen." } }, "Agent: Guten Tag. Kunde: Ja, gerne, ich bin Eigentümer.");
    expect(guessed[DATA_ORIGIN_KEY]).toEqual({ answer: "unklar", note: "Die KI meint Nein („Es wird nicht erklärt, woher die Daten stammen.“), ein passender Satz des Kunden fehlt aber – bitte reinhören." });
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "unklar" } }, "Kunde: Ja, gerne.")[DATA_ORIGIN_KEY]).toEqual({ answer: "ja", note: "Der Kunde hat nicht gefragt, woher wir seine Daten haben." });
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "unklar" } }, "Kunde: Und woher kommt das mit meiner Nummer?")[DATA_ORIGIN_KEY].answer).toBe("unklar"); // Hinweis da: bitte reinhören
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "unklar" } }, "Kunde: Woher kennen Sie mich eigentlich?")[DATA_ORIGIN_KEY].answer).toBe("unklar"); // v484: ein klarer Satz – seit v496 einmal gefragt = unklar (Zur Prüfung)
    expect(applyDataOriginRule({}, "Kunde: Ja, gerne.")[DATA_ORIGIN_KEY].answer).toBe("ja");
    expect(applyDataOriginRule({ andere: { answer: "nein" } }, "Kunde: Ja.").andere).toEqual({ answer: "nein" }); // andere Antworten bleiben
  });

  it("als K.-o.-Kriterium: Nein weist das Gespräch zurück und steht bei den Fragen mit Nein", () => {
    const campaign: QualificationQuestion[] = [{ key: "interesse", label: "Hat der Kunde Interesse?", rule: "ko" }];
    const questions = withDataOriginCheck(campaign); expect(questions.map((question) => question.key)).toEqual(["interesse", DATA_ORIGIN_KEY, CONTACT_KEY, THATCH_KEY, MOOD_KEY]); // v484: dazu Kontakt, Reetdach, Stimmung
    expect(DATA_ORIGIN_QUESTION.rule).toBe("ko");
    const answers = applyDataOriginRule({ interesse: { answer: "ja" } }, "Kunde: Woher haben Sie meine Daten? Das ist doch unseriös. Ja, Interesse habe ich trotzdem."); // v496: mit Beschwerde danach bleibt es Nein
    expect(decideByQuestions(questions, answers)).toEqual({ decision: "zurueckgewiesen", reason: "K.-o.: „Weiß der Kunde, woher wir seine Daten haben?“ = Nein" });
    expect(questionFulfilment(questions, answers)?.failed).toEqual(["Weiß der Kunde, woher wir seine Daten haben?"]);
    expect(decideByQuestions(questions, applyBuiltInRules(questions, { interesse: { answer: "ja" } }, "Kunde: Ja, Interesse habe ich."))?.decision).toBe("freigegeben"); // v484: alle eingebauten Regeln
    expect(decideByQuestions(questions, { interesse: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "unklar" } })).toEqual({ decision: "pruefen", reason: "„Weiß der Kunde, woher wir seine Daten haben?“ ist unklar – bitte reinhören" });
  });

  it("nur strenger, nie lockerer: Hat die Kampagne keine entscheidenden Fragen, entscheidet weiter die Bewertung – die eingebaute Frage kann dann nur zurückweisen", () => {
    const info: QualificationQuestion[] = [{ key: "notiz", label: "Wann ist der Kunde erreichbar?", rule: "info" }];
    const questions = withDataOriginCheck(info);
    expect(decideByQuestions(questions, { notiz: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "ja" } })).toBeNull(); // gibt nicht allein frei
    expect(decideByQuestions(questions, { notiz: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "unklar" } })).toBeNull(); // macht eine Zurückweisung nicht zur Prüfung
    expect(decideByQuestions(questions, { notiz: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "nein" } })).toEqual({ decision: "zurueckgewiesen", reason: "K.-o.: „Weiß der Kunde, woher wir seine Daten haben?“ = Nein" });
    expect(decideByQuestions(withDataOriginCheck([]), { [DATA_ORIGIN_KEY]: { answer: "ja" } })).toBeNull();
    // die Erfüllung zählt dann alle Fragen – mit Hinweis auf das Nein
    expect(questionFulfilment(questions, { notiz: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "nein" }, [CONTACT_KEY]: { answer: "ja" }, [THATCH_KEY]: { answer: "ja" }, [MOOD_KEY]: { answer: "ja" } })).toMatchObject({ yes: 4, no: 1, total: 5, percent: 80, failed: ["Weiß der Kunde, woher wir seine Daten haben?"] }); // v484: mit Kontakt, Reetdach, Stimmung
    // Stichwort-Regel „Alle Fragen gestellt?“ zählt die eingebaute Frage nicht mit
    const campaign: QualificationQuestion[] = [{ key: "eigentuemer", label: "Ist der Kunde Eigentümer?", rule: "ko" }, { key: "termin", label: "Termin vor Ort vereinbart?", rule: "required" }, { key: "budget", label: "Ist ein Budget vorhanden?", rule: "info" }, { key: "alle", label: "Wurden alle Fragen gestellt?", rule: "info" }];
    const transcript = "Kunde: Ja gerne, ich bin Eigentümer. Agent: Passt ein Termin vor Ort nächste Woche? Kunde: Ja gerne.";
    expect(answerQuestionsHeuristically(campaign, transcript).alle).toEqual({ answer: "ja", note: "2 von 3 Fragen belegt" });
    expect(answerQuestionsHeuristically(withDataOriginCheck(campaign), transcript).alle).toEqual({ answer: "ja", note: "2 von 3 Fragen belegt" });
  });

  it("Hilfe: die Frage des Nutzers und Varianten führen zur Erklärung", () => {
    for (const question of ["Was passiert wenn der Kunde fragt woher haben Sie meine Daten?", "kunde sagt ich weiß nicht woher sie das haben meine daten – was macht die ki?", "Wo stelle ich die Kontrolle zur Datenherkunft ein?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("K.-o.-Kontrolle „Woher haben Sie meine Daten?“"); expect(answer, question).toContain("Nie rückwirkend");
    }
    expect(helpAnswer("Gilt eine neue Prüffrage auch für ältere Gespräche?")).toContain("Ausnahme: Die eingebaute K.-o.-Frage");
  });

  it("nie rückwirkend: ältere Gespräche ohne diese Antwort zeigen die Frage nicht, und die Nachprüfung holt sie nicht nach", () => {
    const campaign: QualificationQuestion[] = [{ key: "interesse", label: "Hat der Kunde Interesse?", rule: "ko" }];
    expect(withDataOriginCheck(campaign, { interesse: { answer: "ja" } })).toEqual(campaign); // älteres Gespräch
    expect(withDataOriginCheck(campaign, null)).toEqual(campaign);
    expect(withDataOriginCheck(campaign, { interesse: { answer: "ja" }, [DATA_ORIGIN_KEY]: { answer: "ja" } }).map((question) => question.key)).toEqual(["interesse", DATA_ORIGIN_KEY]);
    expect(withDataOriginCheck([...campaign, DATA_ORIGIN_QUESTION]).filter((question) => question.key === DATA_ORIGIN_KEY)).toHaveLength(1); // nie doppelt
    const qa = readFileSync(new URL("./call-qa.ts", import.meta.url), "utf8");
    const missing = qa.slice(qa.indexOf("export async function callsMissingAnswers"), qa.indexOf("async function recheckCall"));
    expect(missing.length).toBeGreaterThan(200); expect(missing).not.toContain("withDataOriginCheck"); // die Nachprüfung kennt die eingebaute Frage nicht
    // neue Gespräche bekommen die Frage; ein schon bewertetes Gespräch ohne sie bleibt auch beim „Neu bewerten“ ohne
    expect(qa).toContain("const questions = withDataOriginCheck(await questionsForCampaign(db, call.tenantId, call.campaign), storedAnswers(call.qualificationAnswers), { followUp, createdAt: call.createdAt });"); // seit v454 mit der Einstellung der Kampagne, seit v459 mit dem Alter des Gesprächs
    expect(qa).toContain("const qualificationAnswers = applyBuiltInRules(questions, answered, judged, { followUp }); // v484: Herkunft der Daten, Kontakt, Reetdach"); // nur die Fragen, die das Gespräch hat
    // die Fragen einer Kampagne (zum Bearbeiten) enthalten sie nicht – sonst würde sie gespeichert und für ältere Gespräche nachgeholt
    const summary = qa.slice(qa.indexOf("export async function campaignSummary"), qa.indexOf("export async function setQualificationAnswer")); expect(summary).not.toContain("withDataOriginCheck");
  });
});
