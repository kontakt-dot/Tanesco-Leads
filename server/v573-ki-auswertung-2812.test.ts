import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aiConcern, applyAroundhomeSound, applyBrandRule, applyDataOriginRule, applyInterestRule, applyOwnerRule, applyTimeframeRule, aroundhomeMentions, DATA_ORIGIN_KEY, DATA_ORIGIN_QUESTION, originExplainedAfter, relativeOwnerQuote, resolveAiContradiction, soonQuote, type QualificationQuestion } from "../shared/call-qualification";
import { DEEPGRAM_KEYWORDS, TRANSCRIPTION_PROMPT, deepgramKeywordParams, hasNameList, withoutNameList } from "../shared/transcription-words";
import { REVIEW_2812_RULE, transcribeAudio } from "./call-qa";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 573 – KI-Verbesserung nach der Auswertung der KI-Abweichungen vom 28.12. (Go des Nutzers: „passt alles“; E1: beim Zeitrahmen bleibt „unsicher“, wie es ist).
 * Alle Sätze sind erfunden – nach dem Muster der Auswertung, ohne Namen von Kunden, Agenten oder Prüferinnen.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const q = (key: string, label: string, rule: QualificationQuestion["rule"] = "required"): QualificationQuestion => ({ key, label, rule });

describe("Version 573 – A1: Die Abschrift kennt die Firmennamen", () => {
  it("Whisper bekommt den Satz mit den Namen, Deepgram die Wörter – eine bloße Namensliste in der Abschrift fällt weg", async () => {
    expect(TRANSCRIPTION_PROMPT).toBe("Telefonat auf Deutsch. Firmennamen: HausKompass, Aroundhome, Wärmekraft, WattFox, Photovoltaik Angebotsvergleich.");
    expect(DEEPGRAM_KEYWORDS.map(([word]) => word)).toEqual(["HausKompass", "Aroundhome", "Wärmekraft", "WattFox", "Photovoltaik", "Angebotsvergleich"]);
    expect(deepgramKeywordParams()).toBe("&keywords=HausKompass%3A1.5&keywords=Aroundhome%3A1.5&keywords=W%C3%A4rmekraft%3A1.5&keywords=WattFox%3A1.5&keywords=Photovoltaik%3A1&keywords=Angebotsvergleich%3A1");
    // OpenAI: prompt im Formular; die Liste, die Whisper in eine stille Stelle schreibt, fällt aus Text und Abschnitten
    let form: FormData | null = null;
    const openai = (async (_url: string, init?: RequestInit) => { form = init?.body as FormData; return new Response(JSON.stringify({ text: "Guten Tag, hier ist Lisa vom HausKompass. HausKompass, Aroundhome, Wärmekraft, WattFox, Photovoltaik Angebotsvergleich.", duration: 12, segments: [{ start: 0, end: 4, text: "Guten Tag, hier ist Lisa vom HausKompass." }, { start: 9, end: 12, text: "HausKompass, Aroundhome, Wärmekraft, WattFox, Photovoltaik Angebotsvergleich." }] }), { status: 200 }); }) as unknown as typeof fetch;
    const heard = await transcribeAudio({ transcriptionLanguage: "de" } as never, new Uint8Array([1, 2, 3]), "audio/mpeg", openai, "openai");
    expect(form!.get("prompt")).toBe(TRANSCRIPTION_PROMPT);
    expect(heard.text).toBe("Guten Tag, hier ist Lisa vom HausKompass.");
    expect(heard.segments.map((segment) => segment.t)).toEqual(["Guten Tag, hier ist Lisa vom HausKompass."]);
    // Deepgram: die Wörter in der Adresse
    let url = "";
    const deepgram = (async (target: string) => { url = target; return new Response(JSON.stringify({ metadata: { duration: 5 }, results: { utterances: [{ start: 0, end: 5, speaker: 0, transcript: "Aroundhome wird sich telefonisch bei Ihnen melden." }] } }), { status: 200 }); }) as unknown as typeof fetch;
    const dg = await transcribeAudio({ transcriptionLanguage: "de" } as never, new Uint8Array([1]), "audio/mpeg", deepgram, "deepgram");
    expect(url).toContain("model=nova-2"); expect(url).toContain(deepgramKeywordParams()); expect(dg.text).toBe("Sprecher 1: Aroundhome wird sich telefonisch bei Ihnen melden.");
    // ein Name im Satz bleibt – nur Listen aus drei oder mehr Namen fallen weg
    expect(withoutNameList("Ich rufe an im Auftrag von HausKompass, Aroundhome meldet sich dann.")).toBe("Ich rufe an im Auftrag von HausKompass, Aroundhome meldet sich dann.");
    expect(hasNameList("HausKompass Aroundhome Wärmekraft")).toBe(true); expect(hasNameList("Photovoltaik Angebotsvergleich meldet sich")).toBe(false);
  });
});

describe("Version 573 – A2/A3: Aroundhome-Satz", () => {
  const satz = q("satz", "Wurde gesagt, dass Aroundhome sich telefonisch meldet, und ist der Kunde einverstanden?");
  it("A2: „Firma A&O“ / „R&V“ zählen nur bei der Ankündigung des Anrufs – nicht „das A und O“, nicht die Versicherung", () => {
    expect(aroundhomeMentions("Agent: Die Firma A&O wird sich dann telefonisch bei Ihnen melden.").map((item) => item.said)).toEqual(["A&O"]);
    expect(aroundhomeMentions("Agent: Unser Partner R und V ruft Sie dann an.").map((item) => item.said)).toEqual(["R und V"]);
    expect(aroundhomeMentions("Kunde: Ich bin bei der R&V versichert.")).toEqual([]);
    expect(aroundhomeMentions("Agent: Das A und O ist, dass Sie telefonisch erreichbar sind.")).toEqual([]);
  });
  it("A3: Die KI zweifelt am Einverständnis – „Ja, gerne“, eine Uhrzeit oder die Erreichbarkeit danach ist einverstanden; „nein“, „erst ab …“ bleibt", () => {
    const doubt = { satz: { answer: "unklar" as const, note: "Die Zustimmung des Kunden zum Anruf ist unklar." } };
    const run = (text: string, answers: Record<string, { answer: "ja" | "nein" | "unklar"; note?: string }> = doubt) => applyAroundhomeSound([satz], answers, text).satz;
    expect(run("Sprecher 1: Die Firma Aroundhome wird sich dann telefonisch bei Ihnen melden, ist das okay?\nSprecher 2: Ja, gerne.\nSprecher 1: Super.")).toMatchObject({ answer: "ja" });
    expect(run("Sprecher 1: Die Firma Aroundhome wird sich dann telefonisch bei Ihnen melden, ist das okay?\nSprecher 2: Ja, gerne.").note).toMatch(/^Im Gesprächstext steht „Aroundhome“, und es wird gesagt, dass Aroundhome anruft\. Danach sagt der Kunde „Ja, gerne“ – das zählt als Einverständnis\./);
    expect(run("Sprecher 1: Aroundhome ruft Sie dann an, wann sind Sie am besten erreichbar?\nSprecher 2: Am besten nachmittags ab 15 Uhr.")).toMatchObject({ answer: "ja" });
    expect(run("Die Firma A&O wird sich telefonisch bei Ihnen melden, ist das in Ordnung? Ja, passt. Dann noch zur Adresse.")).toMatchObject({ answer: "ja" });
    expect(run("Sprecher 1: Aroundhome wird sich telefonisch bei Ihnen melden.\nSprecher 2: Nein, lieber nicht, ich melde mich selbst.")).toMatchObject({ answer: "unklar" });
    expect(run("Sprecher 1: Aroundhome wird sich telefonisch melden.\nSprecher 2: Ja, aber erst ab Januar bitte.")).toMatchObject({ answer: "unklar" });
    // lehnt der Kunde laut KI ab, bleibt es – auch bei einem „ja“ danach
    expect(run("Sprecher 1: Aroundhome wird sich telefonisch melden.\nSprecher 2: Ja.", { satz: { answer: "nein", note: "Der Kunde lehnt den Anruf ab." } })).toMatchObject({ answer: "nein" });
  });
});

describe("Version 573 – A4: Zeitrahmen „so schnell wie möglich“, „sofort“, „zeitnah“", () => {
  const zeit = q("zeit", "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?");
  const run = (text: string) => applyTimeframeRule([zeit], { zeit: { answer: "unklar", note: "Kein konkreter Zeitraum genannt." } }, text, { callDate: "2026-06-10T10:00:00Z" }).zeit;
  it("zur Umsetzung = Ja", () => {
    expect(run("Agent: Wann möchten Sie die Anlage umsetzen?\nKunde: So schnell wie möglich, ehrlich gesagt.")).toMatchObject({ answer: "ja" });
    expect(run("Agent: Wann möchten Sie die Anlage umsetzen?\nKunde: So schnell wie möglich, ehrlich gesagt.").note).toMatch(/^Der Kunde sagt „So schnell wie möglich“ – zur Umsetzung zählt das als Ja \(innerhalb von 6 Monaten\)\./);
    expect(run("Sprecher 1: Wann soll das Ganze denn umgesetzt werden?\nSprecher 2: Sofort.\nSprecher 1: Gut.")).toMatchObject({ answer: "ja" });
    expect(run("Agent: Und wann soll es losgehen?\nKunde: Sobald es passt, wir wollen das dieses Jahr noch machen.")).toMatchObject({ answer: "ja" });
  });
  it("nicht bei Rückruf oder Termin, nicht beim Versprechen des Mitarbeiters, nicht wenn unsicher (E1) oder später", () => {
    expect(soonQuote("Sprecher 1: Wir melden uns so schnell wie möglich bei Ihnen.\nSprecher 2: Okay.")).toBeNull();
    expect(soonQuote("Kunde: Ich hätte gern zeitnah einen Rückruf.")).toBeNull();
    expect(soonQuote("Sprecher 1: Wann kann ich Sie zurückrufen?\nSprecher 2: Sofort.")).toBeNull();
    expect(run("Agent: Wann soll es losgehen?\nKunde: Weiß ich nicht, so schnell wie möglich vielleicht, mal sehen.")).toMatchObject({ answer: "unklar" });
    expect(run("Agent: Wann möchten Sie umsetzen?\nKunde: Zeitnah, aber erst in zwei Jahren.")).toMatchObject({ answer: "unklar" });
  });
});

describe("Version 573 – A5: „Woher haben Sie meine Daten?“", () => {
  it("einmal gefragt, erklärt (laut KI) und weiter mitgemacht = Ja; mit „steht so im System“ oder ohne Erklärung bleibt „unklar“; zweimal gefragt = Nein", () => {
    expect(DATA_ORIGIN_QUESTION.hint).toContain("Erklärt der Mitarbeiter, woher die Daten kommen (z. B. wo der Kunde sich für ein Angebot interessiert hat), und macht der Kunde danach weiter mit (beantwortet Fragen, stimmt einem Termin oder Anruf zu), ist die Antwort Ja.");
    const text = "Kunde: Woher haben Sie meine Daten?\nAgent: Sie hatten sich im Internet für ein Angebot zu Photovoltaik interessiert.\nKunde: Ach so, ja. Das Dach ist nach Süden ausgerichtet und wir sind zu viert.";
    const explained = applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja", note: "Erklärt, der Kunde macht weiter." } }, text)[DATA_ORIGIN_KEY];
    expect(explained.answer).toBe("ja"); expect(explained.note).toMatch(/^Der Kunde fragt einmal, woher wir seine Daten haben \(„Woher haben Sie meine Daten“\); es wird erklärt, und er macht danach weiter mit – das zählt als Ja\./);
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "unklar" } }, text)[DATA_ORIGIN_KEY].answer).toBe("unklar");
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja" } }, "Kunde: Woher haben Sie meine Daten?\nAgent: Das steht so im System.\nKunde: Na gut, das Dach ist neu und wir heizen mit Gas.")[DATA_ORIGIN_KEY].answer).toBe("unklar");
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja" } }, `${text}\nAgent: Gut.\nKunde: Und noch mal: Woher haben Sie meine Daten?`)[DATA_ORIGIN_KEY].answer).toBe("nein");
    // ohne erkennbare Erklärung nach der Frage bleibt es „bitte reinhören“ – auch wenn die KI Ja meint (eine Erklärung VOR der Frage zählt nicht)
    const unexplained = "Agent: Es geht um Ihre Photovoltaik-Anfrage aus dem Internet.\nKunde: Moment – woher haben Sie meine Daten? Ja gerne, ich bin Eigentümer und einverstanden.";
    expect(applyDataOriginRule({ [DATA_ORIGIN_KEY]: { answer: "ja" } }, unexplained)[DATA_ORIGIN_KEY].answer).toBe("unklar");
    expect(originExplainedAfter(unexplained, "woher haben Sie meine Daten")).toBe(false);
    expect(originExplainedAfter(text, "Woher haben Sie meine Daten")).toBe(true);
    expect(originExplainedAfter("Kunde: Woher haben Sie meine Daten?\nAgent: Sie hatten auf einem Vergleichsportal Ihre Nummer hinterlassen.", "Woher haben Sie meine Daten")).toBe(true);
    expect(originExplainedAfter("Kunde: Woher haben Sie meine Daten?\nAgent: Dann melden sich bis zu drei Fachpartner.", "Woher haben Sie meine Daten")).toBe(false);
    expect(originExplainedAfter("Kunde: Woher haben Sie meine Daten? Ja gerne.\nAgent: Wir tragen Ihre Anfrage im System ein und Aroundhome meldet sich telefonisch.", "Woher haben Sie meine Daten")).toBe(false); // der Schlusssatz ist keine Erklärung
    expect(originExplainedAfter("Kunde: Woher haben Sie meine Daten?\nAgent: Sie hatten eine Anfrage über unsere Seite gestellt.", "Woher haben Sie meine Daten")).toBe(true);
  });
});

describe("Version 573 – A6: Interesse – am Anfang gezögert, dann die Angebote gewollt", () => {
  const interesse = q("int", "Hat der Kunde Interesse an einer Wärmepumpe?");
  const text = "Agent: Hätten Sie Interesse an einer Wärmepumpe?\nKunde: Im Moment eigentlich nicht.\nAgent: Darf ich trotzdem fragen, wie alt Ihre Heizung ist?\nKunde: 25 Jahre.\nAgent: Und wie groß ist das Haus?\nKunde: 140 Quadratmeter.\nAgent: Sollen wir Ihnen die Angebote zukommen lassen?\nKunde: Ja, die Angebote würde ich mir gerne anschauen.";
  it("unklar → Ja; Nein → Ja nur, wenn die KI selbst das Zögern am Anfang notiert; nur Unterlagen bleibt", () => {
    expect(applyInterestRule([interesse], { int: { answer: "unklar", note: "Interesse unklar." } }, text).int).toMatchObject({ answer: "ja" });
    expect(applyInterestRule([interesse], { int: { answer: "nein", note: "Der Kunde zögert anfangs, im Moment kein Interesse." } }, text).int.note).toMatch(/^Der Kunde zögert vielleicht am Anfang, sagt später aber „Ja, die Angebote würde ich mir gerne anschauen“ – er beantwortet die Fragen und will die Angebote\. Das zählt als Interesse\./);
    expect(applyInterestRule([interesse], { int: { answer: "nein", note: "Der Kunde hat kein Interesse." } }, text).int.answer).toBe("nein");
    expect(applyInterestRule([interesse], { int: { answer: "unklar" } }, "Agent: Interesse?\nKunde: Ja vielleicht.\nAgent: Angebote?\nKunde: Schicken Sie mir was zu per Post.").int.answer).toBe("unklar");
  });
});

describe("Version 573 – A7: Wattfox-Schlusssatz mit Hörfehlern", () => {
  const brand = q("uebergabe_angebotsvergleich", "Weiß der Kunde am Ende, dass sich „Photovoltaik Angebotsvergleich“ bei ihm meldet?");
  it("„Fotovoltaik-Angebots vergleiche … bei Ihnen melden“ = Ja; ohne „meldet sich“ bleibt „bitte reinhören“", () => {
    const ok = applyBrandRule([brand], { [brand.key]: { answer: "nein", note: "Name nicht genannt." } }, "Agent: Dann wird sich der Fotovoltaik-Angebots vergleiche bei Ihnen melden, okay? Kunde: Ja.")[brand.key];
    expect(ok.answer).toBe("ja"); expect(ok.note).toMatch(/^Im Gesprächstext steht „Fotovoltaik-Angebots vergleiche“ – das ist „Photovoltaik Angebotsvergleich“, von der Abschrift verzerrt, und es wird gesagt, dass er sich beim Kunden meldet\. Das zählt\./);
    expect(applyBrandRule([brand], { [brand.key]: { answer: "nein" } }, "Agent: Wir machen Fotovoltaik Angebote. Kunde: Aha.")[brand.key].answer).toBe("unklar");
    expect(applyBrandRule([brand], { [brand.key]: { answer: "nein" } }, "Agent: Aroundhome wird sich mit Ihrem Photovoltaik Angebot bei Ihnen melden.")[brand.key].answer).toBe("unklar"); // Aroundhome ist eine andere Firma
  });
});

describe("Version 573 – E2: Eigentümer – Haus der Angehörigen, Kunde entscheidet mit", () => {
  const owner = q("eig", "Ist der Kunde Eigentümer der Immobilie?", "ko");
  it("Ja; Mieter und wer die Entscheidung abschiebt bleiben Nein", () => {
    expect(relativeOwnerQuote("Kunde: Das Haus gehört meinen Eltern, aber ich darf die Angebote einholen.")).toBe("Das Haus gehört meinen Eltern“ und „ich darf die Angebote einholen");
    expect(applyOwnerRule([owner], { eig: { answer: "nein", note: "Nicht Eigentümer." } }, "Agent: Sind Sie Eigentümer?\nKunde: Das Haus gehört meiner Frau. Wir entscheiden das zusammen.").eig.answer).toBe("ja");
    expect(applyOwnerRule([owner], { eig: { answer: "nein" } }, "Agent: Sind Sie Eigentümer?\nKunde: Nein, wir wohnen zur Miete. Das Haus gehört meinem Vermieter.").eig.answer).toBe("nein");
    expect(applyOwnerRule([owner], { eig: { answer: "nein" } }, "Agent: Sind Sie Eigentümer?\nKunde: Das Haus gehört meinem Sohn, das entscheidet mein Sohn.").eig.answer).toBe("nein");
  });
});

describe("Version 573 – A8: nie von selbst freigeben, wenn die KI selbst Bedenken notiert", () => {
  const decided = { decision: "freigegeben" as const, reason: "Alle 3 entscheidenden Fragen erfüllt" };
  it("später anrufen, nur Schriftliches, kein Vor-Ort-Termin, kein Interesse, verärgert → Zur Prüfung; „anfangs …, dann überzeugt“ und Verneinungen nicht", () => {
    expect(aiConcern({ summary: "Der Kunde möchte erst ab Januar wieder angerufen werden." })).toMatchObject({ what: "später angerufen werden will" });
    expect(aiConcern({ summary: "Kunde möchte nur etwas Schriftliches per E-Mail." })).toMatchObject({ what: "nur etwas Schriftliches will" });
    expect(aiConcern({ redFlags: ["Der Kunde möchte keinen Vor-Ort-Termin."] })).toMatchObject({ what: "keinen Vor-Ort-Termin will" });
    expect(aiConcern({ summary: "Kunde war verärgert über die vielen Anrufe, stimmt aber zu." })).toMatchObject({ what: "über Anrufe oder die Weitergabe seiner Daten verärgert ist" });
    expect(aiConcern({ summary: "Anfangs kein Interesse, dann aber überzeugt und möchte Angebote." })).toBeNull();
    expect(aiConcern({ summary: "Kunde ist nicht verärgert und möchte Angebote. Kein Hinweis auf Beschwerde." })).toBeNull();
    expect(resolveAiContradiction([], {}, decided, { verdict: "verkaufbar", summary: "Kunde möchte nur etwas Schriftliches." })).toEqual({ decision: "pruefen", reason: "Widerspruch: Alle entscheidenden Fragen sind erfüllt, aber die KI notiert, dass der Kunde nur etwas Schriftliches will („Kunde möchte nur etwas Schriftliches“) – bitte reinhören" });
    expect(resolveAiContradiction([], {}, decided, { verdict: "verkaufbar", summary: "Kunde freut sich auf den Anruf." })).toEqual(decided);
  });
});

describe("Version 573 – A9, E3, Aufträge an die KI, Hilfe", () => {
  it("A9: der erste Grund der KI (aiFirstNextStep) – bei der Bewertung, beim ersten Ändern einer Prüffrage und bei der Nachprüfung; die Excel nimmt ihn", () => {
    expect(read("../drizzle/0163_ki_erster_grund.sql")).toContain("ALTER TABLE `callRecords` ADD `aiFirstNextStep` varchar(320);");
    expect(JSON.parse(read("../drizzle/meta/_journal.json")).entries.at(-1)).toMatchObject({ idx: 163, tag: "0163_ki_erster_grund" });
    const qa = read("./call-qa.ts");
    expect(qa).toContain("aiFirstDecision: aiDecision /* v444: der eigene Vorschlag der KI */, aiFirstNextStep: nextStep || null /* v573 (A9): ihr erster Grund */");
    expect(qa).toContain("{ aiFirstDecision: aiViewOf(record), ...(record.aiFirstNextStep ? {} : { aiFirstNextStep: record.nextStep ?? null }) /* v573 (A9) */ }");
    const fb = read("./call-ai-feedback.ts");
    expect(fb).toContain("const aiReasonOf = (call: Snapshot) => call.aiFirstNextStep?.trim().slice(0, 1000) || call.nextStep?.trim().slice(0, 1000) || null;");
    expect(fb).toContain("nextStep: sql<string | null>`coalesce(${callRecords.aiFirstNextStep}, ${callRecords.nextStep})` /* v573 (A9) */");
  });
  it("E3: gegen die KI immer ein Klick, ob ihr Grund stimmt – im Gespräch und beim Planen; die Massenaktion wird in „KI-Abweichungen“ vermerkt", () => {
    const box = read("../client/src/components/CallAiFeedback.tsx");
    expect(box).toContain("const mustChoose = Boolean(aiReason) && !after && !value.aiCheck;");
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("if (aiView && aiView !== decision && (training || Boolean(aiReason) /* v573 (E3): gegen die KI – ein Klick, ob ihr Grund stimmt */ || (decision === \"freigegeben\" && (phoneMissing || hausKompassMissing)))) { setPending(key); return; }");
    expect(page).toContain("const missing = [...(differs && aiReason && !why.aiCheck /* v573 (E3) */ ? [\"sagen, ob der Grund der KI stimmt\"] : []),");
    expect(read("./call-qa.ts")).toContain("input.disagreement ?? (options.bulk ? { note: \"Massenaktion in der Liste – ohne Klick, ob der Grund der KI stimmt\" } : null)");
    expect(read("./routers.ts")).toContain("{ mayDecideUnheard, bulk: true /* v573: in „KI-Abweichungen“ als Massenaktion vermerkt */ }");
  });
  it("Aufträge an die KI: die Regeln vom 28.12. stehen in beiden Aufträgen; HausKompass und die Ankündigung ohne Firmennamen bleiben", () => {
    expect(REVIEW_2812_RULE).toContain("(1) Aroundhome bei der Ankündigung des Anrufs: Hörfehler wie „Firma A&O“, „R&V“ oder „Around Home“ meinen Aroundhome.");
    expect(REVIEW_2812_RULE).toContain("Sagt der Kunde nur, er wisse es nicht oder sei unsicher, und nennt keinen Zeitpunkt, bleibt es unklar.");
    expect(REVIEW_2812_RULE).toContain("Unverändert: „HausKompass“ muss bei der Vorstellung fallen; eine Ankündigung ohne Firmennamen („unser Fachpartner ruft Sie an“) reicht nicht.");
    const qa = read("./call-qa.ts");
    expect(qa.split("${REVIEW_1412_RULE}${REVIEW_2812_RULE}").length - 1).toBe(2);
  });
  it("Hilfe kennt die KI-Verbesserung vom 28.12.", () => {
    expect(helpAnswer("Was hat sich an der KI am 28.12. geändert?")).toContain("Version 573");
  });
});
