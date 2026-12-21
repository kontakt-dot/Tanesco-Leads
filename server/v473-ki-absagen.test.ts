import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_EW_PRESET, AROUNDHOME_PRESET, CALL_QA_PRESETS, PV_HAUSKOMPASS_PRESET, WATTFOX_PRESET } from "../shared/call-qa-presets";
import {
  answerQuestionsHeuristically, applyAroundhomeSound, applyTimeframeRule, aroundhomeMentions, callCalendarText, citedTimeframe, decideByQuestions, isAroundhomeQuestion, requirePhoneWord,
  soundsLikeAroundhome, timeframeFacts, type QualificationAnswer,
} from "../shared/call-qualification";
import { NO_RETRY_NOTE, REFUSED_WATCH_DAYS, isFinalRefusal, refusedForGood, refusedStillWatched } from "../shared/api-errors";
import { buildRefusalAnalysis, oncePerLead, type RefusalInput } from "../shared/refusal-analysis";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { AROUNDHOME_SOUND_RULE, SEASON_RULE, crossCheckAnswers } from "./call-qa";

/**
 * v473 – Aufträge und Bilder vom 09.12. abends (alle Namen und Sätze in den Tests sind erfunden):
 *  • „Manchmal sagt der Agent Aroundhome mit Akzent – so etwas wie ‚Arend Ome‘ oder ‚Ar Home‘ … es reicht, wenn es sich vermutlich um diese Firma handelt.“
 *  • „Frühjahr sind z. B. auch ab jetzt 6 Monate – 6 Monate müssen immer erkannt werden von der KI.“
 *  • „Mach KI-Abweichungen wieder als Feld bei Dialer und Bewertung rein.“
 *  • Bilder der Seite „API-Fehler“: Derselbe Lead ging im Abstand von 30 Minuten dreimal an denselben Käufer – dreimal dieselbe Absage.
 *  • Zuordnung der Dialer-Kampagnen: Das Umstellen des Feldes „Neue Gespräche vom Dialer landen in“ darf keine Kampagne still verschieben.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const q = AROUNDHOME_PRESET.questions; const byKey = (key: string) => q.find((question) => question.key === key)!;
const all = (): Record<string, QualificationAnswer> => Object.fromEntries(q.map((question) => [question.key, { answer: "ja" as const }]));
const good = "Mitarbeiter: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Mitarbeiter: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Mitarbeiter: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Mitarbeiter: Passt ein Termin vor Ort? Kunde: Ja, gerne. Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Mitarbeiter: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
const december = new Date("2026-12-09T10:00:00Z"); const march = new Date("2026-03-10T10:00:00Z"); const august = new Date("2026-08-10T10:00:00Z"); const january = new Date("2027-01-15T10:00:00Z");
const accent = (name: string) => good.replace("Aroundhome wird sich telefonisch", `${name} wird sich telefonisch`);

describe("v473: „Aroundhome“ mit Akzent – es reicht, wenn vermutlich diese Firma gemeint ist", () => {
  const heard = ["Around Home", "Aroundhome", "Arround Home", "Around-Home", "Araund Home", "Arend Ome", "Ar Home", "Arent Home", "Erand Home", "Eraund Hom", "Arount Hohm", "Aron Home", "A Round Home", "Round Home", "Raund Home", "Ground Home", "Allround Home", "Around Ohm", "Arundhom", "Arendom", "Around Homes", "Arand Houm", "Ärend Home", "Aaron Home", "Arrow Home", "Ar-Home", "Ahrend Home", "Arond Home", "Around", "Araund"];
  const other = ["Aroma", "Arena", "er Home Office", "rund um die Uhr", "daran home", "Iran Home", "Homepage", "im Home Office", "Arne Meier", "aus dem Grund", "Europa", "ar homepage", "Aron Homeoffice", "ein Ohm", "Art Home", "war home", "Jahr Home", "Autonom", "Strom", "warum", "Baron Home", "Ehrenamt", "unser Haus", "Traum home", "Rundgang", "Photovoltaik Angebotsvergleich", "HausKompass", "Wattfox"];
  it("was nach Aroundhome klingt, wird erkannt – was nur ähnlich aussieht, nicht", () => {
    for (const name of heard) expect(soundsLikeAroundhome(`Mitarbeiter: Dann meldet sich ${name} telefonisch bei Ihnen.`), name).toBeTruthy();
    for (const word of other) expect(aroundhomeMentions(`Kunde: Das ist ${word} bei uns, und dann meldet sich jemand.`), word).toEqual([]);
    expect(aroundhomeMentions("Mitarbeiter: Arend Ome meldet sich. Später noch einmal Around Home.").map((spot) => spot.said)).toEqual(["Arend Ome", "Around Home"]);
    expect(isAroundhomeQuestion(byKey("anruf_aroundhome"))).toBe(true); expect(isAroundhomeQuestion(byKey("eigentuemer"))).toBe(false);
  });
  it("die KI vermisst den Namen, in der Abschrift steht „Arend Ome … telefonisch“ → Ja", () => {
    const missed = { ...all(), anruf_aroundhome: { answer: "nein" as const, note: "Der Mitarbeiter sagt nicht, dass sich Aroundhome telefonisch meldet – es fällt nur „Arend Ome“." } };
    for (const name of ["Arend Ome", "Ar Home", "Araund Hom", "Erand Home", "A Round Home"]) {
      const fixed = applyAroundhomeSound(q, missed, accent(name)).anruf_aroundhome;
      expect(fixed.answer, name).toBe("ja"); expect(fixed.note).toContain(`„${name}“ – das klingt nach Aroundhome (mit Akzent gesprochen oder von der Abschrift verzerrt), und es wird gesagt, dass Aroundhome anruft.`); // v513: auch „ruft Sie an“, „Anruf“
      expect(fixed.note).toContain("Es reicht, wenn vermutlich diese Firma gemeint ist."); expect(fixed.note).toContain("Einschätzung der KI: Der Mitarbeiter sagt nicht");
    }
    // auch ein „unklar“ der KI („nicht angesprochen“) wird Ja – und die genaue Schreibweise, wenn die KI sie überlesen hat
    expect(applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "unklar", note: "Aroundhome wurde nicht angesprochen." } }, accent("Arend Ome")).anruf_aroundhome.answer).toBe("ja");
    expect(applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Die Firma Aroundhome wird nicht genannt." } }, good).anruf_aroundhome.note).toContain("Im Gesprächstext steht „Aroundhome“, und es wird gesagt, dass Aroundhome anruft."); // v513
    expect(decideByQuestions(q, applyAroundhomeSound(q, missed, accent("Arend Ome")))?.decision).toBe("freigegeben");
  });
  it("es bleibt bei der Antwort der KI, wenn es am Kunden liegt, „telefonisch“ fehlt oder der Name gar nicht fällt", () => {
    const refused = { ...all(), anruf_aroundhome: { answer: "nein" as const, note: "Der Kunde lehnt den Anruf ab." } };
    expect(applyAroundhomeSound(q, refused, accent("Arend Ome")).anruf_aroundhome).toEqual(refused.anruf_aroundhome);
    const noConsent = { ...all(), anruf_aroundhome: { answer: "unklar" as const, note: "Aroundhome wird genannt, die Zustimmung des Kunden fehlt." } };
    expect(applyAroundhomeSound(q, noConsent, accent("Arend Ome")).anruf_aroundhome).toEqual(noConsent.anruf_aroundhome);
    const stop = accent("Arend Ome").replace("Kunde: Passt.", "Kunde: Bitte nicht anrufen.");
    expect(applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Aroundhome wird nicht genannt." } }, stop).anruf_aroundhome.answer).toBe("nein");
    // ohne „telefonisch“ in der Nähe: das Pflichtwort bleibt Pflicht
    const silent = accent("Arend Ome").replace("telefonisch ", "");
    expect(applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Aroundhome wird nicht genannt." } }, silent).anruf_aroundhome.answer).toBe("nein");
    expect(requirePhoneWord(q, all(), silent).anruf_aroundhome.answer).toBe("unklar");
    // gar kein Name: nichts zu tun
    const nameless = good.replace("Aroundhome wird sich telefonisch", "ein Kollege wird sich telefonisch");
    expect(applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Aroundhome wird nicht genannt." } }, nameless).anruf_aroundhome.answer).toBe("nein");
    // die KI nennt einen anderen Grund → zur Prüfung statt zurückgewiesen; ein Ja bleibt, Antworten anderer Fragen auch
    const odd = applyAroundhomeSound(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Das Gespräch bricht vorher ab." } }, accent("Arend Ome")).anruf_aroundhome;
    expect(odd.answer).toBe("unklar"); expect(odd.note).toContain("die KI meint trotzdem Nein. Bitte reinhören.");
    expect(applyAroundhomeSound(q, all(), accent("Arend Ome"))).toEqual(all());
    expect(applyAroundhomeSound(q, { ...all(), eigentuemer: { answer: "nein", note: "Aroundhome nicht genannt" } }, accent("Arend Ome")).eigentuemer.answer).toBe("nein");
  });
  it("ohne KI (Stichwort-Regeln) und in der ganzen Gegenprüfung", () => {
    expect(answerQuestionsHeuristically(q, accent("Arend Ome")).anruf_aroundhome).toEqual({ answer: "ja", note: "Angekündigt: Aroundhome meldet sich telefonisch (in der Abschrift: „Arend Ome“)" });
    expect(answerQuestionsHeuristically(q, good).anruf_aroundhome).toEqual({ answer: "ja", note: "Angekündigt: Aroundhome meldet sich telefonisch" });
    const checked = crossCheckAnswers(q, { ...all(), anruf_aroundhome: { answer: "nein", note: "Aroundhome wird nicht genannt." } }, accent("Ar Home"), { callDate: december });
    expect(checked.anruf_aroundhome.answer).toBe("ja");
    for (const variant of ["telefonisch", "telephonisch", "telefonish", "telefonnisch"]) expect(requirePhoneWord(q, all(), `Mitarbeiter: Aroundhome meldet sich ${variant}.`).anruf_aroundhome.answer, variant).toBe("ja");
    expect(requirePhoneWord(q, all(), "Mitarbeiter: Aroundhome meldet sich. Wir telefonieren dann.").anruf_aroundhome.answer).toBe("unklar");
  });
  it("im Auftrag an die KI (Prüffragen und Kriterien) und in den Vorlagen", () => {
    const source = read("./call-qa.ts");
    expect(source.split("meinen „drei Fachbetriebe“.${AROUNDHOME_SOUND_RULE}${HAUSKOMPASS_SOUND_RULE} Werte, was der Mitarbeiter sinngemäß gesagt hat").length - 1).toBe(2); // v529: danach die Regel zu verzerrtem „HausKompass“
    for (const example of ["„Arend Ome“", "„Ar Home“", "„Araund Hom“", "„A Round Home“"]) expect(AROUNDHOME_SOUND_RULE).toContain(example);
    expect(AROUNDHOME_SOUND_RULE).toContain("Es reicht, wenn vermutlich diese Firma gemeint ist – dann gilt „Aroundhome“ als genannt");
    expect(source).toContain("applyBrandRule(questions, applyAroundhomeSound(questions, requirePhoneWord(questions, applyTimeframeRule(");
    expect(byKey("anruf_aroundhome").hint).toContain("Den Namen nach dem Klang werten."); /* v513: die Beispiele stehen in AROUNDHOME_SOUND_RULE */ expect(AROUNDHOME_PRESET.instructions).toContain("Den Namen nach dem Klang werten („Around Home“, „Arend Ome“, „Auer und Horn“) – KEIN Mangel."); // v484: nach dem Klang
    // die Grenzen der Eingabefelder bleiben eingehalten (sonst ließe sich „Kampagne einstellen“ nicht mehr speichern)
    for (const preset of CALL_QA_PRESETS) { expect(preset.instructions.length, preset.key).toBeLessThanOrEqual(4000); for (const question of preset.questions) { expect((question.hint ?? "").length, `${preset.key}/${question.key}`).toBeLessThanOrEqual(500); expect(question.label.length).toBeLessThanOrEqual(200); } for (const criterion of preset.criteria) expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(AROUNDHOME_EW_PRESET.questions.find((question) => question.key === "anruf_aroundhome")?.hint).toBe(byKey("anruf_aroundhome").hint);
  });
});

describe("v473: 6 Monate – Jahreszeiten, Feste und Jahreszahlen zählen vom Tag des Gesprächs", () => {
  const facts = (text: string, day: Date | null = december) => timeframeFacts(`Kunde: ${text}`, 6, day);
  it("im Dezember liegt das Frühjahr innerhalb von 6 Monaten – der Herbst nicht", () => {
    for (const text of ["Im Frühjahr.", "Im Frühling wäre gut.", "Nach dem Winter.", "Anfang nächsten Jahres.", "Im neuen Jahr.", "Bis zum Sommer.", "Zu Ostern.", "Nach Weihnachten.", "Im ersten Quartal.", "Nächstes Quartal.", "Anfang 2027.", "Noch dieses Jahr.", "Nächstes Jahr im Frühjahr.", "Im März 2027."]) { const found = facts(text); expect(found.within.length, text).toBe(1); expect(found.beyond.concat(found.later), text).toEqual([]); }
    for (const text of ["Im Herbst.", "Ende des Sommers.", "Nächsten Winter.", "Ab 2028 gilt ja das Gesetz."]) { const found = facts(text); expect(found.within, text).toEqual([]); expect(found.later.length, text).toBe(1); }
    for (const text of ["Erst 2028.", "Ende 2027.", "Im März 2028.", "Frühjahr 2028."]) { const found = facts(text); expect(found.within, text).toEqual([]); expect(found.beyond.length, text).toBe(1); }
    expect(facts("Frühjahr 2028.").beyond).toEqual(["Frühjahr 2028"]); expect(facts("Im März 2028.").beyond).toEqual(["Im März 2028"]);
    // weder noch – die KI entscheidet
    for (const text of ["Nächstes Jahr.", "Dieses Jahr nicht mehr."]) expect(facts(text), text).toEqual({ within: [], beyond: [], later: [] });
    expect(facts("Mitte 2027.")).toEqual({ within: ["Mitte 2027"], beyond: [], later: [] }); // v484: die Mitte des Jahres beginnt im Juni – im Dezember innerhalb von 6 Monaten
  });
  it("gerechnet wird vom Tag des Gesprächs: März, August, Januar", () => {
    expect(facts("Im Frühjahr.", march).within).toEqual(["Im Frühjahr"]); // läuft gerade
    expect(facts("Im Frühjahr.", august).later).toEqual(["Im Frühjahr"]); expect(facts("Im Herbst.", august).within).toEqual(["Im Herbst"]); expect(facts("Anfang nächsten Jahres.", august).within).toEqual(["Anfang nächsten Jahres"]);
    expect(facts("Nächstes Jahr im Mai.", march)).toEqual({ within: [], beyond: [], later: ["im Mai"] }); // nicht dieser Mai (bis v472: „innerhalb“)
    expect(facts("Nächstes Jahr im Sommer.", march).later).toEqual(["im Sommer"]); expect(facts("Nächstes Frühjahr.", march).later).toEqual(["Nächstes Frühjahr"]);
    expect(facts("Im Winter.", january).within).toEqual(["Im Winter"]); expect(facts("Nächsten Winter.", january).later).toEqual(["Nächsten Winter"]);
    expect(facts("Im neuen Jahr.", january).within).toEqual(["Im neuen Jahr"]); expect(facts("Anfang nächsten Jahres.", january).later).toEqual(["Anfang nächsten Jahres"]);
    expect(facts("Im Frühjahr.", null)).toEqual({ within: [], beyond: [], later: [] }); // ohne den Tag des Gesprächs zählen Jahreszeiten nicht
  });
  it("was vorbei ist, verneint wird oder nur so heißt, ist keine Frist", () => {
    for (const text of ["Letzten Sommer hatten wir schon ein Angebot.", "Im Sommer hatten wir schon mal jemanden da.", "Seit dem Frühjahr überlegen wir.", "Nicht im Frühjahr.", "Wir haben einen Wintergarten.", "In den Sommerferien.", "Wir verbrauchen 2028 kWh.", "Das Haus ist Baujahr 2027."]) expect(facts(text), text).toEqual({ within: [], beyond: [], later: [] });
    expect(timeframeFacts("Mitarbeiter: Wollen Sie im Frühjahr umsetzen? Kunde: Mal sehen.", 6, december)).toEqual({ within: [], beyond: [], later: [] }); // der Mitarbeiter zählt nicht
  });
  it("was die KI in ihrem Beleg nennt: ohne die Frist aus der Frage, mit Dauern ohne „in“", () => {
    expect(citedTimeframe("Die Umsetzung ist nach über 6 Wochen geplant.", 6, december)).toEqual({ within: ["6 wochen"], beyond: [], later: [] });
    expect(citedTimeframe("Der Kunde möchte erst im Frühjahr umsetzen, das liegt außerhalb von 6 Monaten.", 6, december)).toEqual({ within: ["im Frühjahr"], beyond: [], later: [] });
    expect(citedTimeframe("Der Kunde nennt „im Frühjahr“ – das sind mehr als 6 Monate.", 6, december).within).toEqual(["im Frühjahr"]);
    expect(citedTimeframe("Der Kunde plant die Umsetzung nicht innerhalb von 6 Monaten.", 6, december)).toEqual({ within: [], beyond: [], later: [] });
    expect(citedTimeframe("Die 6-Monats-Frist wird nicht eingehalten.", 6, december)).toEqual({ within: [], beyond: [], later: [] });
    expect(citedTimeframe("Der Kunde will frühestens in einem Jahr.", 6, december).beyond.length).toBeGreaterThan(0);
    expect(citedTimeframe("Der Kunde will kein Jahr warten, eher 2 bis 3 Monate.", 6, december)).toEqual({ within: ["2 bis 3 Monate"], beyond: [], later: [] }); // v484: Spannen ohne „in“ (einmal, im Wortlaut)
    expect(citedTimeframe("Der Kunde sagt irgendwann.", 6, december).later).toEqual(["irgendwann"]);
  });
  it("Rechenfehler der KI: Nein oder unklar, der Kunde nennt aber eine Frist innerhalb → Ja", () => {
    const spring = good.replace("In zwei Monaten.", "Im Frühjahr.");
    const wrong = applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Der Kunde möchte erst im Frühjahr umsetzen, das liegt außerhalb von 6 Monaten." } }, spring, { callDate: december }).umsetzung_6_monate;
    expect(wrong).toEqual({ answer: "ja", note: "Der Kunde nennt „Im Frühjahr“ – vom Tag des Gesprächs (09.12.2026) aus gerechnet liegt das innerhalb von 6 Monaten. Die KI hatte Nein gesagt – nachgerechnet ist es Ja. Einschätzung der KI: Der Kunde möchte erst im Frühjahr umsetzen, das liegt außerhalb von 6 Monaten." });
    expect(decideByQuestions(q, { ...all(), umsetzung_6_monate: wrong })?.decision).toBe("freigegeben");
    const vague = applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "unklar", note: "Der Kunde nennt nur „im Frühjahr“, kein genaues Datum." } }, spring, { callDate: december }).umsetzung_6_monate;
    expect(vague.answer).toBe("ja"); expect(vague.note).toContain("liegt das innerhalb von 6 Monaten; ein genauer Termin ist nicht nötig.");
    // das Bild vom 08.12.: „In sechs Wochen … Mitte Januar“ – die KI schrieb „nach über 6 Wochen“
    const weeks = good.replace("In zwei Monaten.", "In sechs Wochen nach der Absprache ist das okay. Wenn dann irgendwie Mitte Januar.");
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Die Umsetzung ist nach über 6 Wochen geplant." } }, weeks, { callDate: december }).umsetzung_6_monate.answer).toBe("ja");
    for (const said of ["Nach dem Winter.", "Anfang nächsten Jahres.", "Zu Ostern.", "Im ersten Quartal."]) expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: `Der Kunde sagt „${said.replace(".", "")}“ – das ist später als 6 Monate.` } }, good.replace("In zwei Monaten.", said), { callDate: december }).umsetzung_6_monate.answer, said).toBe("ja");
  });
  it("kein Ja von selbst, wenn etwas dagegen spricht", () => {
    const spring = good.replace("In zwei Monaten.", "Im Frühjahr.");
    // die KI nennt keine Frist → wie bisher zur Prüfung
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein" } }, spring, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "unklar", note: "Die KI meint Nein, der Kunde nennt aber „Im Frühjahr“ – das liegt innerhalb von 6 Monaten. Bitte reinhören." });
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Der Kunde will noch abwarten." } }, spring, { callDate: december }).umsetzung_6_monate.answer).toBe("unklar");
    // unsicherer Kunde: ein „unklar“ bleibt
    const unsure = { answer: "unklar" as const, note: "Der Kunde ist unsicher, vielleicht im Frühjahr." };
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: unsure }, spring, { callDate: december }).umsetzung_6_monate).toEqual(unsure);
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "unklar" } }, spring, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "unklar" });
    // im August ist das Frühjahr zu weit weg; ein späterer Zeitpunkt daneben; die KI nennt selbst etwas Späteres
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Der Kunde möchte erst im Frühjahr." } }, spring, { callDate: august }).umsetzung_6_monate.answer).toBe("nein");
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Der Kunde sagt im Frühjahr." } }, good.replace("In zwei Monaten.", "Im Frühjahr, oder erst 2028."), { callDate: december }).umsetzung_6_monate.answer).toBe("nein");
    expect(applyTimeframeRule(q, { ...all(), umsetzung_6_monate: { answer: "nein", note: "Der Kunde sagt im Frühjahr, eher aber in zwei Jahren." } }, spring, { callDate: december }).umsetzung_6_monate.answer).toBe("unklar");
    // ein Ja der KI zu „Frühjahr 2028“ geht zur Prüfung; ein Ja zu „im Frühjahr“ bleibt
    expect(applyTimeframeRule(q, all(), good.replace("In zwei Monaten.", "Frühjahr 2028."), { callDate: december }).umsetzung_6_monate.answer).toBe("unklar");
    expect(applyTimeframeRule(q, all(), spring, { callDate: december }).umsetzung_6_monate).toEqual({ answer: "ja" });
  });
  it("ohne KI und im Auftrag an die KI: Kalender zum Nachrechnen", () => {
    const spring = good.replace("In zwei Monaten.", "Im Frühjahr.");
    expect(answerQuestionsHeuristically(q, spring, { callDate: december }).umsetzung_6_monate.answer).toBe("ja");
    expect(answerQuestionsHeuristically(q, spring, { callDate: august }).umsetzung_6_monate).toEqual({ answer: "nein", note: "Kunde nennt „Im Frühjahr“ – das liegt nicht innerhalb der Frist" });
    expect(callCalendarText(december)).toBe(" Zum Nachrechnen: Vom Gespräch (Dezember 2026) aus ist in 1 Monat Januar 2027, in 3 Monaten März 2027, in 6 Monaten Juni 2027 und in 12 Monaten Dezember 2027. Das Frühjahr beginnt in 3 Monaten (März), der Sommer beginnt in 6 Monaten (Juni), der Herbst beginnt in 9 Monaten (September), der Winter läuft gerade.");
    expect(callCalendarText(march)).toContain("Das Frühjahr läuft gerade, der Sommer beginnt in 3 Monaten (Juni)"); expect(callCalendarText(null)).toBe(""); expect(callCalendarText("kein Datum")).toBe("");
    const source = read("./call-qa.ts");
    expect(source).toContain("nie mit einer anderen.${SEASON_RULE}${callDayText(options.callDate) ? ` Das Gespräch fand am ${callDayText(options.callDate)} statt.` : \"\"}${callCalendarText(options.callDate)}");
    expect(source).toContain("${SEASON_RULE}${callDayText(context.callDate) ? ` Das Gespräch fand am ${callDayText(context.callDate)} statt.` : \"\"}${callCalendarText(context.callDate)} Bewertungskriterien"); // auch bei den Kriterien
    expect(source).toContain("callDate: call.startedAt ?? call.createdAt });"); expect(source).toContain("answerQuestionsHeuristically(questions, transcript, { callDate: options.callDate, product: options.product })"); // v496: dazu das Produkt
    for (const part of ["es zählt, wann der genannte Zeitraum BEGINNT", "Frühjahr und Frühling beginnen im März", "bei einem Gespräch im Dezember und 6 Monaten also auch „im Frühjahr“", "Ein Nein bei einer Frist gibt es nur, wenn der Kunde ausdrücklich einen späteren Zeitpunkt nennt oder gar nicht umsetzen will."]) expect(SEASON_RULE).toContain(part);
    for (const preset of [AROUNDHOME_PRESET, WATTFOX_PRESET, PV_HAUSKOMPASS_PRESET]) expect(preset.questions.find((question) => question.key === "umsetzung_6_monate")?.hint, preset.key).toMatch(/Jahreszeiten/);
  });
});

describe("v473: Sagt ein Käufer Nein, fragt die Software nicht noch einmal von selbst", () => {
  it("endgültig ist, worauf der Käufer geantwortet hat – nicht, was an der Leitung lag oder gar nicht rausging", () => {
    for (const [status, body] of [[422, '{"code":4,"error":"no partner due to response criteria"}'], [422, '{"code":4,"error":"no partner available"}'], [422, '{"code":6,"error":"email is blocked"}'], [422, '{"code":5,"error":"customer already exists"}'], [400, '{"status":"error","error":"4032: Sorry, we already know this lead"}'], [400, '{"status":"error","error":"Postleitzahl außerhalb des Liefergebiets"}'], [422, '{"errors":{"email":["is invalid"]}}'], [422, '{"ok":true}'], [409, ""]] as Array<[number, string]>) expect(isFinalRefusal(status, body), `${status} ${body}`).toBe(true);
    for (const [status, body] of [[503, "Service Unavailable"], [null, "fetch failed"], [null, "The operation was aborted due to timeout"], [429, "Too Many Requests"], [401, '{"message":"Invalid token"}'], [404, "Not Found"], [422, "Für Aroundhome fehlt: PLZ – nicht gesendet"], [422, '{"error":"Für Wattfox fehlt: Straße – nicht gesendet"}'], [undefined, ""]] as Array<[number | null | undefined, string]>) expect(isFinalRefusal(status, body), `${status} ${body}`).toBe(false);
    expect(NO_RETRY_NOTE).toBe("Der Käufer hat abgelehnt – die Software sendet den Lead nicht noch einmal von selbst.");
  });
  it("Zeitplaner: nach einem Nein kein neuer Versuch – nach einer Störung schon", () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 9, 16, minutes));
    const no = { responseStatus: 422, responseBody: '{"code":4,"error":"no partner due to response criteria"}' };
    expect(refusedForGood([{ occurredAt: at(47) }], [{ ...no, occurredAt: at(47) }])).toBe(true);
    expect(refusedForGood([{ occurredAt: at(47) }], [{ responseStatus: 503, responseBody: "Service Unavailable", occurredAt: at(47) }])).toBe(false);
    expect(refusedForGood([{ occurredAt: at(47) }], [{ responseStatus: 422, responseBody: "Für Aroundhome fehlt: PLZ – nicht gesendet", occurredAt: at(47) }])).toBe(false);
    // erst Störung, dann Nein → endgültig; eine ältere Absage (vor dem ersten Versuch dieser Auslieferung) zählt nicht
    expect(refusedForGood([{ occurredAt: at(10) }, { occurredAt: at(40) }], [{ responseStatus: 503, responseBody: "", occurredAt: at(10) }, { ...no, occurredAt: at(40) }])).toBe(true);
    expect(refusedForGood([{ occurredAt: at(40) }], [{ ...no, occurredAt: at(5) }, { responseStatus: 503, responseBody: "", occurredAt: at(40) }])).toBe(false);
    expect(refusedForGood([{ occurredAt: at(40) }], [])).toBe(true); // ohne Protokoll: lieber nicht noch einmal senden
    expect(refusedForGood([], [{ ...no, occurredAt: at(40) }])).toBe(false);
    const scheduler = read("./delivery-scheduler.ts");
    const check = scheduler.indexOf('if (attempts.length && lead.status === "vorab_abgelehnt" && refusedForGood(attempts, answers.filter((row) => row.leadId === lead.id))) { summary.skipped += 1; summary.refused += 1; continue; }');
    expect(check).toBeGreaterThan(0); expect(check).toBeLessThan(scheduler.indexOf("if (attempts.length >= MAX_ATTEMPTS) {")); // vor dem „aufgegeben“: kein Vermerk, kein Statuswechsel
    expect(scheduler).toContain('.filter((row) => !String(row.externalReference ?? "").startsWith("Rückgabe/"))'); // Rückgaben an den Lieferanten sind keine Antwort des Käufers
    const demo = read("../client/src/demo/backend.ts");
    expect(demo).toContain('if (attempts.length && lead.status === "vorab_abgelehnt" && refusedForGood(attempts as never, T().integrationEvents.filter(');
  });
  it("nach der Freigabe: Nach einem Nein wartet der Lead nicht auf einen neuen Versuch – im Lead-Log steht, was zu tun ist", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain('if (result.attempts.some((attempt) => attempt.outcome === "abgelehnt" && isFinalRefusal(attempt.responseStatus ?? null, attempt.reason ?? ""))) {');
    expect(qa).toContain("note: `${NO_RETRY_NOTE} Stimmt eine Angabe nicht: berichtigen und „Erneut ausliefern“ – sonst an einen anderen Käufer geben oder abhaken.` });");
    expect(qa).toContain("kommt er nicht an, alle 2½ Stunden, höchstens 2 Tage lang (v494). Sagt der Käufer Nein, bleibt es dabei.` });"); // bis v493: höchstens 3 Versuche im Abstand von 30 Minuten
    // so sieht der Vermerk eines abgelehnten Versuchs aus – daran wird die Absage erkannt
    expect(isFinalRefusal(422, 'API-Call (1 Endpoint) hat abgelehnt (HTTP 422: {"code":4,"error":"no partner due to response criteria"})')).toBe(true);
    expect(isFinalRefusal(503, "API-Call (1 Endpoint) hat abgelehnt (HTTP 503: Service Unavailable)")).toBe(false);
    expect(isFinalRefusal(422, "API-Call (1 Endpoint) hat abgelehnt (HTTP 422: Für Aroundhome fehlt: PLZ – nicht gesendet)")).toBe(false);
    expect(helpAnswer("Wir wollen live gehen – was passiert nach der Freigabe?")).toContain("Sagt der Käufer Nein, bleibt es dabei (seit Version 473)");
  });
});

describe("v473: „Absagen auswerten“ zählt jeden Lead einmal", () => {
  const row = (leadId: number | null, outcome: RefusalInput["outcome"], minute: number, body = '{"code":4,"error":"no partner due to response criteria"}'): RefusalInput => ({ buyerKey: "m7", buyerName: "Haus Portal GmbH", membershipId: 7, leadId, outcome, cause: outcome === "abgelehnt" ? "antworten" : null, body: outcome === "abgelehnt" ? body : null, at: new Date(Date.UTC(2026, 11, 9, 16, minute)), postcode: "48249", country: "DE", categoryName: "Photovoltaik" });
  it("dreimal gesendet, dreimal abgelehnt = eine Absage (Bilder vom 09.12.)", () => {
    const rows = [row(1, "abgelehnt", 0), row(1, "abgelehnt", 30), row(1, "abgelehnt", 59), row(2, "abgelehnt", 5), row(2, "abgelehnt", 35), row(3, "angenommen", 10), row(4, "abgelehnt", 12), row(4, "angenommen", 50), row(5, "angenommen", 15), row(5, "abgelehnt", 55), row(6, "fehler", 20), row(6, "abgelehnt", 52)];
    expect(oncePerLead(rows).map((item) => [item.leadId, item.outcome])).toEqual([[1, "abgelehnt"], [2, "abgelehnt"], [3, "angenommen"], [4, "angenommen"], [5, "angenommen"], [6, "abgelehnt"]]); // einmal angenommen = angenommen; sonst die letzte Antwort
    const analysis = buildRefusalAnalysis(rows); const buyer = analysis.buyers[0];
    expect(buyer).toMatchObject({ sent: 6, attempts: 12, accepted: 3, refused: 3, duplicates: 0, faults: 0, percent: 50 });
    expect(analysis).toMatchObject({ sent: 6, attempts: 12, refused: 3 }); expect(buyer.reasons).toMatchObject([{ cause: "antworten", count: 3 }]);
    expect(buyer.regions).toMatchObject([{ label: "Nordrhein-Westfalen", answered: 6, refused: 3, percent: 50 }]);
    // ohne Lead zählt jede Zeile für sich (wie bis v472)
    expect(buildRefusalAnalysis([row(null, "abgelehnt", 0), row(null, "abgelehnt", 30)]).buyers[0]).toMatchObject({ sent: 2, attempts: 2, refused: 2 });
    // derselbe Lead bei zwei Käufern: je Käufer einmal
    expect(buildRefusalAnalysis([row(1, "abgelehnt", 0), { ...row(1, "abgelehnt", 5), buyerKey: "m8", buyerName: "Zweiter Käufer GmbH", membershipId: 8 }]).buyers.map((item) => item.sent)).toEqual([1, 1]);
  });
  it("die Seite sagt es dazu (die „Push-Versuche“, die jeden Versuch zählten, gibt es seit v476 nicht mehr)", () => {
    expect(read("../shared/api-errors.ts")).toContain("leadId: event.leadId /* v473: jeder Lead einmal */, outcome,");
    const panel = read("../client/src/components/RefusalPanel.tsx");
    expect(panel).toContain('{words(buyer.sent, "Lead", "Leads")}:'); expect(panel).toContain("Jeder Lead zählt einmal, auch wenn er mehrmals gesendet wurde.");
    expect(panel).toContain('{buyer.attempts > buyer.sent && <span className="af-rf-attempts">Gesendet wurde {count(buyer.attempts)}-mal: Manche Leads gingen mehrmals raus. Hier zählt jeder Lead einmal – mit seiner letzten Antwort.</span>}');
    expect(read("../client/src/bausteine.css")).toContain(".af-rf .af-rf-buyer>header .af-rf-attempts{flex-basis:100%;");
  });
});

describe("v473: KI-Abweichungen wieder unter „Dialer & Bewertung“; Zuordnung der Dialer-Kampagnen bleibt beim Umstellen", () => {
  it("ein Abschnitt in „Dialer & Bewertung“ – die Zahl der offenen steht am Knopf, alte Links führen weiter hin", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('type CqView = "liste" | "agenten" | "einstellungen";'); expect(page).toContain('["abweichungen", MessageSquareWarning, DEVIATIONS_AREA], ["aufnahmen", Upload, IMPORT_AREA], ["testen"'); // v524: „Aufnahmen testen“ dazwischen
    expect(page).toContain('current.get("view") === "Einstellungen" || current.get("view") === DEVIATIONS_AREA /* Links aus v465–v472 */ ? "einstellungen"');
    expect(page).toContain('return params.get("bereich") === DEVIATIONS_AREA || params.get("view") === DEVIATIONS_AREA ? "abweichungen" : '); // v501: danach „Verbrauch & Speicher“
    expect(page).toContain("Controlling<DeviationsCount /></Button>"); /* v524: „Einrichtung“ statt „Dialer & Bewertung“; v528: „Controlling“ */ expect(page).not.toContain("DeviationsButton");
    const css = read("../client/src/gespraeche.css");
    // die Zahl am (weißen) gewählten Knopf: Fläche in der Farbe des Designs, Schrift weiß – keine weiße Fläche auf dem weißen Knopf
    expect(css).toContain("html:not(.dark) .gq-dev-count{background:#c8102e;color:#fff}"); expect(css).toContain("html.dark .gq-dev-count{background:#8b7cf6;color:#fff}"); expect(css).not.toContain(".flux-button .gq-dev-count");
    expect(helpAnswer("Wo sehe ich die KI-Abweichungen?")).toContain("„Qualitätskontrolle“ → „Controlling“ → links „KI-Abweichungen“"); // v524: neuer Name
  });
  it("Feld „Neue Gespräche vom Dialer landen in“ umstellen: Was bisher nur über „Standard“ ankam, wird fest zugeordnet", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain('if (row.via !== "standard" || !row.target) continue;'); expect(qa).toContain("await assignDialerCampaign(db, tenantId, { dialerName: row.name, campaign: row.target });");
    expect(qa).toContain("return { success: true as const, defaultCampaign: name, kept };"); expect(qa).not.toContain("„Golden Leads“ still");
    const demo = read("../client/src/demo/backend.ts"); expect(demo).toContain('"leadops.setCallQaDefaultCampaign"'); expect(demo).toContain("kept.push(");
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('standard: "nicht zugeordnet", dialer: "nicht zugeordnet – eigene Kampagne"'); expect(page).toContain("bleibt bei"); expect(page).toContain("utilsPanel.leadops.listDialerCampaignNames.invalidate()");
    expect(read("../client/src/gespraeche.css")).toContain(".cq-dialer-state.is-open{font-weight:700;");
    const dialer = HELP_TOPICS.find((item) => item.id === "kampagnen-vom-dialer")!; expect(dialer.keys.test("Was passiert, wenn ich „Kampagne laut Dialer“ einstelle?")).toBe(true);
    expect(dialer.answer).toContain("bleibt, wo sie ist – die Software ordnet sie dabei fest zu und sagt es dazu"); expect(dialer.answer).toContain("in der Liste steht dann „nicht zugeordnet“");
  });
  it("Hilfe kennt die Neuerungen", () => {
    const topic = (id: string) => HELP_TOPICS.find((item) => item.id === id)!;
    for (const question of ["Der Agent sagt Aroundhome mit Akzent – zählt das?", "Die KI erkennt Arend Ome nicht als Aroundhome"]) expect(topic("aroundhome-akzent").keys.test(question), question).toBe(true);
    for (const question of ["Der Kunde sagt im Frühjahr – sind das 6 Monate?", "Wie rechnet die KI die 6 Monate bei Jahreszeiten?"]) expect(topic("sechs-monate-jahreszeiten").keys.test(question), question).toBe(true);
    for (const question of ["Warum wurde ein Lead dreimal an Aroundhome gesendet?", "Sendet die Software abgelehnte Leads noch einmal?"]) expect(topic("kein-erneutes-senden").keys.test(question), question).toBe(true);
    expect(helpAnswer("Sendet die Software abgelehnte Leads noch einmal?")).toContain("nicht noch einmal von selbst");
  });
});

describe("v473: Der Zeitplaner lädt abgelehnte Leads nur zwei Wochen lang", () => {
  const now = new Date("2026-12-10T08:00:00Z"); const days = (count: number) => new Date(now.getTime() - count * 86_400_000);
  it("14 Tage nach der letzten Änderung ist Schluss – ohne Zeitangabe gilt der Lead als frisch", () => {
    expect(REFUSED_WATCH_DAYS).toBe(14);
    expect(refusedStillWatched(days(0), now)).toBe(true); expect(refusedStillWatched(days(13.9), now)).toBe(true); expect(refusedStillWatched(days(14), now)).toBe(true);
    expect(refusedStillWatched(days(14.01), now)).toBe(false); expect(refusedStillWatched(days(90), now)).toBe(false);
    expect(refusedStillWatched(days(3).toISOString(), now)).toBe(true); expect(refusedStillWatched(days(30).toISOString(), now)).toBe(false);
    for (const unknown of [null, undefined, "", "kein Datum"]) expect(refusedStillWatched(unknown, now), String(unknown)).toBe(true);
  });
  it("Server und Vorschau nutzen dieselbe Grenze – neue und freigegebene Leads lädt der Zeitplaner weiter ohne Grenze", () => {
    const server = readFileSync(new URL("./delivery-scheduler.ts", import.meta.url), "utf8");
    expect(server).toContain('or(inArray(leads.status, ["neu", "genehmigt"]), and(eq(leads.status, "vorab_abgelehnt"), gte(leads.updatedAt, refusedSince)))');
    expect(server).toContain("const refusedSince = new Date(now.getTime() - REFUSED_WATCH_DAYS * 86_400_000);");
    const mirror = readFileSync(new URL("../client/src/demo/" + "back" + "end.ts", import.meta.url), "utf8");
    expect(mirror).toContain('(["neu", "genehmigt"].includes(lead.status) || (lead.status === "vorab_abgelehnt" && refusedStillWatched((lead.updatedAt ?? lead.createdAt) as string, now)))');
  });
});
