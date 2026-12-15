import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  answerQuestionsHeuristically, applyAroundhomeSound, applyContactRule, applyHeatPumpAskedRule, applyOwnerRule, applyTimeframeRule, aroundhomeMentions, CONTACT_KEY, decideByQuestions,
  isHeatPumpAskedQuestion, minorFlag, requirePhoneWord, resolveAiContradiction, saysPhoneSense, sellableDespiteVerdict,
  type QualificationAnswer, type QualificationQuestion,
} from "../shared/call-qualification";
import { AROUNDHOME_EW_PRESET, AROUNDHOME_PRESET, CALL_QA_PRESETS } from "../shared/call-qa-presets";
import { PAST_PRESET_QUESTIONS, isPastPresetQuestion, upgradeUntouchedQuestions } from "../shared/call-qa-preset-history";
import {
  AI_CHECK_TEXT, FEEDBACK_COLUMNS, FEEDBACK_REASONS, agreeButtonText, againstRuleProblem, aiReasonText, feedbackTable, isAgainstRule, isAiCheck, reasonForQuestion, reasonFromAiNote, summarizeFeedback,
} from "../shared/call-ai-feedback";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { REVIEW_1412_RULE, VERDICT_1412_RULE, crossCheckAnswers } from "./call-qa";

/**
 * v513 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 14.12. (Go des Nutzers um 21:16 für die Punkte 1–11 und die Empfehlungen zu A–D).
 * Alle Namen, Sätze und Zahlen in den Tests sind erfunden.
 */
const DEC = new Date("2026-12-14T10:00:00Z");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const byKey = (preset: { questions: QualificationQuestion[] }, key: string) => preset.questions.find((question) => question.key === key)!;
const PHONE_Q = byKey(AROUNDHOME_PRESET, "anruf_aroundhome");
const OWNER_Q = byKey(AROUNDHOME_PRESET, "eigentuemer");
const TIME_Q = byKey(AROUNDHOME_PRESET, "umsetzung_6_monate");
const HEAT_Q = byKey(AROUNDHOME_PRESET, "waermepumpe_gefragt");
const answer = (value: QualificationAnswer["answer"], note?: string): QualificationAnswer => (note ? { answer: value, note } : { answer: value });

describe("v513 Entscheidung A – „ruft Sie an“, „Anruf“, „per Telefon“ zählen wie „telefonisch“", () => {
  it("der Sinn zählt: Aroundhome ruft an", () => {
    for (const said of ["Aroundhome wird sich telefonisch melden.", "Aroundhome ruft Sie dann an.", "Die Kollegen von Aroundhome rufen Sie morgen an.", "Sie bekommen einen Anruf von Aroundhome.", "Aroundhome meldet sich per Telefon.", "Sie werden von Aroundhome angerufen."]) expect(saysPhoneSense(said), said).toBe(true);
    for (const said of ["Aroundhome meldet sich bei Ihnen.", "Aroundhome schickt Ihnen eine E-Mail.", "Wir haben telefoniert."]) expect(saysPhoneSense(said), said).toBe(false);
  });
  it("ein Ja der KI bleibt, wenn „ruft Sie an“ fällt – ohne jedes Wort zum Anruf wird es unklar", () => {
    const yes = { anruf_aroundhome: answer("ja", "Der Kunde ist einverstanden.") };
    expect(requirePhoneWord([PHONE_Q], yes, "Agent: Aroundhome ruft Sie dann an. Kunde: Okay.").anruf_aroundhome.answer).toBe("ja");
    const out = requirePhoneWord([PHONE_Q], yes, "Agent: Aroundhome meldet sich bei Ihnen. Kunde: Okay.").anruf_aroundhome;
    expect(out.answer).toBe("unklar"); expect(out.note).toContain("„ruft Sie an“"); expect(out.note).toContain("Einschätzung der KI: Der Kunde ist einverstanden.");
  });
  it("ohne KI (Vorschau, Ausfall): „ruft Sie an“ ist ein Ja – „meldet sich“ allein bleibt Nein", () => {
    const yes = answerQuestionsHeuristically([PHONE_Q], "Agent: Wir tragen das ein, und Aroundhome ruft Sie in den nächsten Tagen an. Kunde: Ja, passt.", { callDate: DEC }).anruf_aroundhome;
    expect(yes.answer).toBe("ja"); expect(yes.note).toContain("Aroundhome ruft an");
    const no = answerQuestionsHeuristically([PHONE_Q], "Agent: Wir tragen das ein, und Aroundhome meldet sich bei Ihnen. Kunde: Ja, passt.", { callDate: DEC }).anruf_aroundhome;
    expect(no.answer).toBe("nein"); expect(no.note).toContain("„ruft Sie an“");
  });
  it("Gegenprüfung nach dem Klang: vermisst die KI „telefonisch“, im Text steht aber „Anruf“ bei Aroundhome → Ja", () => {
    const out = applyAroundhomeSound([PHONE_Q], { anruf_aroundhome: answer("nein", "Das Wort telefonisch fehlt im Satz am Ende.") }, "Agent: Sie bekommen dann einen Anruf von Around Home. Kunde: Gut.");
    expect(out.anruf_aroundhome.answer).toBe("ja"); expect(out.anruf_aroundhome.note).toContain("dass Aroundhome anruft");
    // lehnt der Kunde ab, bleibt es
    expect(applyAroundhomeSound([PHONE_Q], { anruf_aroundhome: answer("nein", "Der Kunde lehnt den Anruf ab.") }, "Agent: Sie bekommen einen Anruf von Around Home. Kunde: Nein, keine Anrufe.").anruf_aroundhome.answer).toBe("nein");
  });
});

describe("v513 Punkt 6 – neue Hörfehler für „Aroundhome“", () => {
  it("„Alarm.com“ und „Fachpartner von AOL“ gelten als Stelle des Namens – „Alarmanlage“ und ein AOL-Postfach nicht", () => {
    expect(aroundhomeMentions("Agent: Sie hören dann von Alarm.com, die rufen Sie an.").map((spot) => spot.said)).toContain("Alarm.com");
    expect(aroundhomeMentions("Agent: Das macht unser Fachpartner von AOL, der meldet sich telefonisch.").map((spot) => spot.said)).toContain("AOL");
    expect(aroundhomeMentions("Kunde: Wir haben schon eine Alarmanlage.")).toEqual([]);
    expect(aroundhomeMentions("Kunde: Meine E-Mail ist bei AOL.")).toEqual([]);
  });
  it("in der Anweisung an die KI stehen die neuen Hörfehler", () => {
    const qa = read("./call-qa.ts");
    for (const heard of ["Raumturm", "Aarons", "AWATOM", "Norm und Tom", "Alarm.com", "Fachpartner von AOL"]) expect(qa, heard).toContain(heard);
  });
});

describe("v513 Punkt 3 – Zeitrahmen: mehr Sätze zählen wie „kommt auf das Angebot an“ (Entscheidung D: nicht besprochen bleibt zur Prüfung)", () => {
  const unclear = { umsetzung_6_monate: answer("unklar", "Der Kunde legt sich nicht fest.") };
  it("„was es kostet“, „je nach Förderung“, „hängt von der Förderung ab“, „erst mal Angebote vergleichen“ → Ja", () => {
    for (const said of ["Kunde: Das kommt drauf an, was es kostet.", "Kunde: Je nach Förderung.", "Kunde: Das hängt von der Förderung ab.", "Kunde: Das hängt von der Finanzierung ab.", "Kunde: Ich will erst mal Angebote vergleichen.", "Kunde: Je nach Preis."]) {
      expect(applyTimeframeRule([TIME_Q], unclear, `Agent: Wann möchten Sie umsetzen? ${said}`, { callDate: DEC }).umsetzung_6_monate.answer, said).toBe("ja");
    }
  });
  it("sagt der Kunde etwas Späteres, bleibt es – und ohne jedes Wort zum Zeitpunkt auch", () => {
    expect(applyTimeframeRule([TIME_Q], unclear, "Agent: Wann? Kunde: Kommt drauf an, was es kostet. Eher nächstes Jahr im Herbst.", { callDate: DEC }).umsetzung_6_monate.answer).toBe("unklar");
    expect(applyTimeframeRule([TIME_Q], unclear, "Agent: Haben Sie Interesse? Kunde: Ja, gerne.", { callDate: DEC }).umsetzung_6_monate.answer).toBe("unklar");
  });
  it("die Anweisung an die KI nennt die Sätze, der Hinweis der Frage auch", () => {
    for (const said of ["„kommt drauf an, was es kostet“", "„je nach Preis“", "„hängt von der Förderung (oder Finanzierung) ab“", "„erst mal Angebote vergleichen“"]) expect(REVIEW_1412_RULE).toContain(said);
    expect(TIME_Q.hint).toContain("„hängt von der Förderung ab“"); expect(TIME_Q.hint).toContain("Unklar, wenn über den Zeitpunkt nicht gesprochen wurde");
  });
});

describe("v513 Punkt 4 – Eigentümer: Familie holt Angebote ein, Hauskauf, „unser Haus“", () => {
  const no = { eigentuemer: answer("nein", "Der Kunde sagt nicht, dass er Eigentümer ist.") };
  const unsure = { eigentuemer: answer("unklar", "Nicht ausdrücklich gefragt.") };
  it("Ehepartner oder Kind holt die Angebote ein → Ja", () => {
    const out = applyOwnerRule([OWNER_Q], no, "Agent: Sind Sie Eigentümer? Kunde: Mein Mann kümmert sich darum, das Haus gehört ihm.").eigentuemer;
    expect(out.answer).toBe("ja"); expect(out.note).toContain("Mein Mann kümmert sich"); expect(out.note).toContain("Einschätzung der KI");
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Ich hole die Angebote für meine Mutter ein, sie wohnt dort.").eigentuemer.answer).toBe("ja");
  });
  it("das Haus wird gerade gekauft (Notartermin) → Ja", () => {
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Wir haben nächste Woche den Notartermin, dann gehört es uns.").eigentuemer.answer).toBe("ja");
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Wir kaufen gerade das Haus von meinen Eltern.").eigentuemer.answer).toBe("ja");
  });
  it("„unser Haus“ macht nur aus „unklar“ ein Ja – nie aus einem Nein", () => {
    expect(applyOwnerRule([OWNER_Q], unsure, "Kunde: Unser Dach zeigt nach Süden.").eigentuemer.answer).toBe("ja");
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Unser Dach zeigt nach Süden.").eigentuemer.answer).toBe("nein");
  });
  it("Mieter und wer die Entscheidung abschiebt, bleiben Nein", () => {
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Wir wohnen zur Miete, mein Mann kümmert sich darum.").eigentuemer.answer).toBe("nein");
    expect(applyOwnerRule([OWNER_Q], no, "Kunde: Das entscheidet mein Sohn, nicht ich. Mein Mann kümmert sich darum.").eigentuemer.answer).toBe("nein");
  });
});

describe("v513 Punkt 5 und Entscheidung C – „Nach der Wärmepumpe gefragt“: bessere Erkennung, nur noch ein Hinweis", () => {
  it("die Frage ist bei Aroundhome nur noch „info“ – ein Nein hält den Lead nicht mehr an", () => {
    expect(HEAT_Q.rule).toBe("info"); expect(HEAT_Q.hint).toContain("Nur ein Hinweis für die Schulung"); expect(isHeatPumpAskedQuestion(HEAT_Q)).toBe(true);
    const all = Object.fromEntries(AROUNDHOME_PRESET.questions.map((question) => [question.key, answer("ja")]));
    expect(decideByQuestions(AROUNDHOME_PRESET.questions, { ...all, waermepumpe_gefragt: answer("nein") }).decision).toBe("freigegeben");
    expect(AROUNDHOME_PRESET.description).toContain("Nach der Wärmepumpe gefragt (Hinweis für die Schulung)");
  });
  it("„Wie heizen Sie?“ oder eine Frage nach der Wärmepumpe zählt als gefragt – das Wort allein macht aus Nein „unklar“", () => {
    const no = { waermepumpe_gefragt: answer("nein", "Nicht gefragt.") };
    const asked = applyHeatPumpAskedRule([HEAT_Q], no, "Agent: Wie heizen Sie aktuell? Kunde: Mit Gas.").waermepumpe_gefragt;
    expect(asked.answer).toBe("ja"); expect(asked.note).toContain("Wie heizen Sie aktuell?");
    expect(applyHeatPumpAskedRule([HEAT_Q], no, "Agent: Wäre eine WP auch interessant? Kunde: Vielleicht.").waermepumpe_gefragt.answer).toBe("ja");
    expect(applyHeatPumpAskedRule([HEAT_Q], no, "Kunde: Eine Wärmepumpe haben wir schon.").waermepumpe_gefragt.answer).toBe("unklar");
    expect(applyHeatPumpAskedRule([HEAT_Q], no, "Agent: Wann möchten Sie umsetzen? Kunde: Im Frühjahr.").waermepumpe_gefragt.answer).toBe("nein");
  });
  it("läuft in der Gegenprüfung nach der KI mit", () => {
    expect(crossCheckAnswers([HEAT_Q], { waermepumpe_gefragt: answer("nein", "Keine Frage nach der Wärmepumpe.") }, "Agent: Haben Sie auch Interesse an einer neuen Heizung? Kunde: Nein, danke.", { callDate: DEC }).waermepumpe_gefragt.answer).toBe("ja");
  });
});

describe("v513 Punkt 9 – Kontakt: es zählt die letzte Aussage", () => {
  const refusal = "Kunde: Rufen Sie mich bitte nicht mehr an. Agent: Darf ich Ihnen kurz das kostenlose Angebot erklären? Kunde: Na gut, dann schicken Sie es.";
  it("schreibt die KI, der Kunde sei nach dem Nachhaken doch einverstanden, bleibt ihr Ja", () => {
    const out = applyContactRule({ [CONTACT_KEY]: answer("ja", "Nach dem Nachhaken doch einverstanden.") }, refusal)[CONTACT_KEY];
    expect(out.answer).toBe("ja"); expect(out.note).toContain("es zählt die letzte Aussage");
  });
  it("ohne diesen Beleg hört ein Mensch rein – eine verlangte Löschung bleibt Nein", () => {
    expect(applyContactRule({ [CONTACT_KEY]: answer("ja", "Der Kunde ist offen.") }, refusal)[CONTACT_KEY].answer).toBe("unklar");
    expect(applyContactRule({ [CONTACT_KEY]: answer("ja", "Nach dem Nachhaken doch einverstanden.") }, "Kunde: Löschen Sie meine Daten. Kunde: Na gut.")[CONTACT_KEY].answer).toBe("nein");
  });
});

describe("v513 Punkte 6 und 8 – Hinweise für die Schulung sind kein Warnsignal und kein Widerspruch", () => {
  it("Herzensfrage, Formulierungen, „verbindlich“ statt „unverbindlich“ sind kleine Hinweise – Druck, Widerruf, Minderjährige nicht", () => {
    for (const flag of ["Die Herzensfrage wurde nicht gestellt", "Mitarbeiter sagt „kostenlos und verbindlich“", "Irreführend: „kostenlos und verbindlich“ versprochen", "Formulierung beim Abschluss verbessern", "Adresse bitte korrigieren"]) expect(minorFlag(flag), flag).toBe(true);
    for (const flag of ["Kunde ist minderjährig", "Kunde wurde unter Druck gesetzt", "Kunde widerruft die Einwilligung", "„verbindlich“ gesagt, und der Kunde will keine Anrufe mehr"]) expect(minorFlag(flag), flag).toBe(false);
  });
  it("sagt die KI selbst „weitergeben“, ist ihr „nicht verkaufbar“ kein Widerspruch – mit ernstem Warnsignal schon", () => {
    expect(sellableDespiteVerdict({ nextStep: "Lead kann an Aroundhome weitergegeben werden. Herzensfrage üben.", redFlags: [] })).toBe(true);
    expect(sellableDespiteVerdict({ nextStep: "Lead an Aroundhome übergeben.", redFlags: ["Kunde widerruft die Einwilligung"] })).toBe(false);
    expect(sellableDespiteVerdict({ nextStep: "Lead nicht weitergeben.", redFlags: [] })).toBe(false);
    const questions = AROUNDHOME_PRESET.questions; const all = Object.fromEntries(questions.map((question) => [question.key, answer("ja")]));
    const decided = decideByQuestions(questions, all); expect(decided?.decision).toBe("freigegeben");
    expect(resolveAiContradiction(questions, all, decided, { verdict: "nicht_verkaufbar", nextStep: "Lead kann an Aroundhome weitergegeben werden. Herzensfrage üben.", redFlags: [] })?.decision).toBe("freigegeben");
    expect(resolveAiContradiction(questions, all, decided, { verdict: "nicht_verkaufbar", nextStep: "Agent schulen.", redFlags: [] })?.reason).toMatch(/^Widerspruch/);
  });
  it("die Anweisungen an die KI: beide mit den Regeln vom 14.12., das Urteil nur nach den entscheidenden Punkten", () => {
    const qa = read("./call-qa.ts");
    expect(qa.split("${REVIEW_1412_RULE}").length - 1).toBe(2); expect(qa.split("${VERDICT_1412_RULE}").length - 1).toBe(1);
    expect(REVIEW_1412_RULE).toContain("auch dann, wenn der Hinweis zu einer einzelnen Frage etwas anderes sagt");
    expect(VERDICT_1412_RULE).toContain("weder „nicht_verkaufbar“ noch „unklar“");
    expect(qa).toContain(".filter((flag) => !minorFlag(flag))");
  });
});

describe("v513 – Vorlagen und Kampagnen mit eigenen Fragen", () => {
  it("Hinweise höchstens 500 Zeichen, Anweisungen höchstens 4000 – „telefonisch“ und die Synonyme in Aroundhome und Energieberatung", () => {
    for (const preset of CALL_QA_PRESETS) {
      for (const question of preset.questions) expect((question.hint ?? "").length, `${preset.key}/${question.key}`).toBeLessThanOrEqual(500);
      expect(preset.instructions.length, preset.key).toBeLessThanOrEqual(4000);
    }
    for (const preset of [AROUNDHOME_PRESET, AROUNDHOME_EW_PRESET]) { expect(preset.description).toContain("(„telefonisch“, „ruft Sie an“ oder „Anruf“, Stelle egal)"); expect(byKey(preset, "anruf_aroundhome").rule).toBe("required"); }
    expect(PHONE_Q.hint).toContain("„telefonisch“, „ruft Sie an“, „Anruf“ und „per Telefon“ zählen gleich");
  });
  it("eine nie geänderte frühere Fassung bekommt den Stand der Vorlage – selbst geänderte Fragen bleiben", () => {
    const old = PAST_PRESET_QUESTIONS.find((item) => item.preset === "aroundhome-pv-wp" && item.label.startsWith("Hat der Mitarbeiter am Ende gesagt"))!;
    expect(old).toBeTruthy(); const { preset: _preset, ...oldQuestion } = old;
    expect(isPastPresetQuestion(AROUNDHOME_PRESET, oldQuestion)).toBe(true);
    const own: QualificationQuestion = { key: "eigentuemer", label: "Ist der Kunde Eigentümer? (bei uns)", rule: "ko" };
    const questions = AROUNDHOME_PRESET.questions.map((question) => (question.key === "anruf_aroundhome" ? oldQuestion : question.key === "eigentuemer" ? own : question));
    const upgrade = upgradeUntouchedQuestions("Aroundhome", questions)!;
    expect(upgrade.upgraded).toEqual(["anruf_aroundhome"]);
    expect(upgrade.questions.find((question) => question.key === "anruf_aroundhome")).toEqual(PHONE_Q);
    expect(upgrade.questions.find((question) => question.key === "eigentuemer")).toEqual(own);
    expect(upgradeUntouchedQuestions("Aroundhome", AROUNDHOME_PRESET.questions)).toBeNull(); // schon aktuell
    expect(upgradeUntouchedQuestions("Meine Testkampagne", questions)).toBeNull(); // keine passende Vorlage
  });
  it("die Liste der früheren Fassungen enthält keine heutige Fassung", () => {
    for (const past of PAST_PRESET_QUESTIONS) {
      const preset = CALL_QA_PRESETS.find((item) => item.key === past.preset)!; expect(preset, past.preset).toBeTruthy();
      const now = preset.questions.find((question) => question.key === past.key);
      if (now) expect(JSON.stringify({ label: now.label, rule: now.rule, hint: now.hint }), past.key).not.toBe(JSON.stringify({ label: past.label, rule: past.rule, hint: past.hint }));
    }
  });
  it("beim Start: Kampagnen ohne Vorlage bekommen nur unberührte Fragen neu", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("if (!preset) { const upgrade = upgradeUntouchedQuestions(campaign.name, qs);");
  });
});

describe("v513 Punkte 10 und 11 – „Stimmt der Grund der KI?“, neue Gründe, Entscheidung B", () => {
  it("neue Gründe: „telefonisch“, Zustimmung, Wärmepumpe – beim Aroundhome-Satz entscheidet die Begründung der KI", () => {
    const keys = FEEDBACK_REASONS.map((item) => item.key);
    for (const key of ["telefonisch", "zustimmung", "waermepumpe"]) expect(keys).toContain(key);
    expect(reasonForQuestion(PHONE_Q, "Das Wort telefonisch fehlt.")).toBe("telefonisch");
    expect(reasonForQuestion(PHONE_Q, "Der Kunde stimmt nicht ausdrücklich zu.")).toBe("zustimmung");
    expect(reasonForQuestion(PHONE_Q, "Aroundhome wurde nicht namentlich genannt.")).toBe("name");
    expect(reasonForQuestion(HEAT_Q)).toBe("waermepumpe");
    expect(reasonFromAiNote(`Pflichtfrage „${PHONE_Q.label}“ = Nein · Kein Anruf angekündigt`)).toBe("telefonisch");
  });
  it("der Grund der KI in Worten und die beiden Knöpfe", () => {
    expect(aiReasonText(`Pflichtfrage „${PHONE_Q.label}“ = Nein · Lead nicht weitergeben`)).toBe(`„${PHONE_Q.label}“ – laut KI: Nein`);
    expect(aiReasonText("„Ist der Kunde Eigentümer der Immobilie?“ ist unklar – bitte reinhören")).toBe("„Ist der Kunde Eigentümer der Immobilie?“ – laut KI: unklar");
    expect(aiReasonText("Alle 9 entscheidenden Fragen erfüllt")).toBeNull();
    expect(AI_CHECK_TEXT.stimmt_nicht).toBe("Stimmt nicht – war im Gespräch"); expect(agreeButtonText("freigegeben")).toBe("Stimmt – trotzdem freigeben"); expect(agreeButtonText("zurueckgewiesen")).toBe("Stimmt – trotzdem zurückweisen");
    expect(isAiCheck("stimmt")).toBe(true); expect(isAiCheck("vielleicht")).toBe(false);
  });
  it("Entscheidung B: gegen die Regel freigeben nur mit kurzem Grund – und es wird extra gezählt", () => {
    expect(againstRuleProblem({ aiCheck: "stimmt", note: "" }, "freigegeben", true)).toMatch(/schreib kurz dazu, warum/);
    expect(againstRuleProblem({ aiCheck: "stimmt", note: "Kunde kennt uns schon." }, "freigegeben", true)).toBeNull();
    expect(againstRuleProblem({ aiCheck: "stimmt_nicht", note: "" }, "freigegeben", true)).toBeNull(); // die KI hat sich geirrt
    expect(againstRuleProblem({ aiCheck: "stimmt", note: "" }, "freigegeben", false)).toBeNull(); // keine Pflicht fehlt
    expect(againstRuleProblem({ aiCheck: "stimmt", note: "" }, "zurueckgewiesen", true)).toBeNull();
    const rows = [
      { kind: "entscheidung", aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "name", note: "Kunde kennt uns schon.", status: "offen", aiCheck: "stimmt" },
      { kind: "entscheidung", aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "telefonisch", note: "War im Gespräch.", status: "offen", aiCheck: "stimmt_nicht" },
      { kind: "entscheidung", aiValue: "pruefen", humanValue: "zurueckgewiesen", reason: "zeitrahmen", note: "Später.", status: "offen", aiCheck: "stimmt" },
      { kind: "prueffrage", aiValue: "nein", humanValue: "ja", reason: "waermepumpe", note: null, status: "offen", aiCheck: null },
    ];
    expect(isAgainstRule(rows[0])).toBe(true); expect(isAgainstRule(rows[2])).toBe(false);
    const stats = summarizeFeedback(rows); expect(stats.againstRule).toBe(1); expect(stats.aiCheck).toEqual({ stimmt: 2, stimmt_nicht: 1 });
  });
  it("Excel: Spalte „Grund der KI stimmt?“ gleich hinter „Begründung der KI“", () => {
    const at = FEEDBACK_COLUMNS.indexOf("Grund der KI stimmt?"); expect(at).toBe(FEEDBACK_COLUMNS.indexOf("Begründung der KI") + 1);
    const [line] = feedbackTable([{ createdAt: "2026-12-14T09:00:00Z", callId: 7, kind: "entscheidung", aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "telefonisch", note: "War im Gespräch.", status: "offen", aiCheck: "stimmt_nicht" }]);
    expect(line[at]).toBe("Stimmt nicht – war im Gespräch"); expect(line).toHaveLength(FEEDBACK_COLUMNS.length);
  });
  it("Server: gespeichert, beim Freigeben und beim Planen geprüft, in der Datenbank eine eigene Spalte", () => {
    const feedback = read("./call-ai-feedback.ts"); const qa = read("./call-qa.ts"); const plan = read("./call-release-plan.ts"); const routers = read("./routers.ts");
    expect(feedback).toContain("aiCheck: isAiCheck(input?.aiCheck) ? input!.aiCheck : null"); expect(feedback).toContain("aiCheck: row.aiCheck ?? null");
    expect(qa).toContain("const problem = await againstRuleCheck(db, tenantId, call, input.decision, input.disagreement)");
    expect(plan).toContain('await againstRuleCheck(db, tenantId, call, "freigegeben", input.disagreement)');
    expect(routers.split('aiCheck: z.enum(["stimmt_nicht", "stimmt"]).nullable().optional()').length - 1).toBeGreaterThanOrEqual(3);
    expect(read("../drizzle/0152_ki_grund_stimmt.sql")).toContain("ALTER TABLE `callAiFeedback` ADD `aiCheck` varchar(16) NULL;");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 152)?.tag).toBe("0152_ki_grund_stimmt");
    expect(read("../drizzle/schema.ts")).toContain('aiCheck: varchar("aiCheck", { length: 16 })');
  });
});

describe("v513 – Hilfe, nichts rückwirkend", () => {
  it("die Hilfe erklärt alle Punkte", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "ki-gespraeche-513")!;
    expect(topic.answer).toContain("seit Version 513"); expect(topic.answer).toContain("Gegen die Regel freigegeben"); expect(topic.answer).toContain("Nichts wirkt rückwirkend");
    for (const said of ["Was heißt „Stimmt – trotzdem freigeben“?", "Was ist mit dem Grund der KI?", "Zählt „ruft Sie an“ auch?", "Was ist ein Hörfehler?", "Wärmepumpe gefragt ist kein Muss mehr?"]) expect(topic.keys.test(said), said).toBe(true);
    expect(helpAnswer("Was bedeutet gegen die Regel freigegeben?")).toContain("seit Version 513");
    expect(helpAnswer("Welche Punkte prüft die Kampagne Aroundhome?")).toContain("nach der Wärmepumpe gefragt (seit Version 513 nur ein Hinweis für die Schulung");
  });
});
