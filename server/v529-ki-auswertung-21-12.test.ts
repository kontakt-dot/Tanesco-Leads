/**
 * v529 – Gesprächs-KI nach der Auswertung der KI-Abweichungen vom 21.12. (Wunsch: „achte vor allem darauf, dass … Hauskompass … nicht richtig erkannt wird.
 * Deswegen optimiere diesen Punkt auf jeden Fall nochmal und alle Erkenntnisse, die du hier aus den Abweichungen hervornehmen kannst“). Die Excel deckt den
 * 16.12. bis 21.12. ab – alles nach den letzten KI-Änderungen (Version 513/514). Alle Sätze hier sind erfunden; die verzerrten Namen stammen aus den
 * Begründungen der KI in der Excel.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hausKompassIntroSpots } from "../shared/brand-sound";
import { agreedTimeframe, applyAgreedTimeframe, applyHausKompassSound, applyHeartQuestionRule, handoverBySense, hausKompassMentions, hausKompassUnheard, heartQuestionQuote, saysPhoneSense, type QualificationAnswer, type QualificationQuestion } from "../shared/call-qualification";
import { HAUSKOMPASS_SOUND_RULE } from "./call-qa";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const filler = (words: number) => Array.from({ length: words }, (_, index) => ["Photovoltaik", "Dach", "Strom", "Angebot", "Termin"][index % 5]).join(" ");
const hk: QualificationQuestion = { key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required" } as QualificationQuestion;
const heart: QualificationQuestion = { key: "herzensfrage", label: "Hat der Mitarbeiter am Ende gefragt, ob dem Kunden noch etwas am Herzen liegt?", rule: "info" } as QualificationQuestion;
const six: QualificationQuestion = { key: "umsetzung_6_monate", label: "Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?", rule: "ko" } as QualificationQuestion;
const no = (note: string): Record<string, QualificationAnswer> => ({ hauskompass_genannt: { answer: "nein", note } });

describe("Version 529 – KI-Gespräche nach der Auswertung vom 21.12.", () => {
  it("HausKompass bei der Vorstellung, auch stark verzerrt: „von Hauskontakt“, „vom Haustraufpass“, „von Hausfunk“, „von Hausplan …“, „von Auskunft“, „ist mein Hauskumpel“", () => {
    const cases: Array<[string, string]> = [
      ["Guten Tag, mein Name ist Lea Beispiel von Hausplan Parteco, Sie hatten sich informiert.", "Hausplan Parteco"],
      ["Guten Tag, Petra Beispiel von Hauskontakt.", "Hauskontakt"],
      ["Guten Tag, hier ist Lea vom Haustraufpass.", "Haustraufpass"],
      ["Hallo, mein Name ist Lea von Hausfunk.", "Hausfunk"],
      ["Hallo, mein Name ist Lea von Auskunft.", "Auskunft"],
      ["Hallo, Hassan ist mein Hauskumpel, ich rufe an wegen Ihrer Anfrage.", "Hauskumpel"],
    ];
    for (const [text, said] of cases) expect(hausKompassIntroSpots(text).map((spot) => spot.said), text).toEqual([said]);
    // was nicht zählt: der Kunde spricht, gewöhnliche Haus-Wörter, später im Gespräch
    expect(hausKompassIntroSpots("Kunde: Ich bin von der Hausverwaltung.")).toEqual([]);
    expect(hausKompassIntroSpots("Mitarbeiter: Wie viele Personen leben in Ihrem Haushalt? Kunde: In meinem Haushalt vier.")).toEqual([]);
    expect(hausKompassIntroSpots("Mitarbeiter: Guten Tag, mein Name ist Lea.\nKunde: Ich rufe von Hauskontakt an.")).toEqual([]);
    expect(hausKompassIntroSpots(`Guten Tag, mein Name ist Lea. ${filler(400)} Das kommt von Hauskontakt.`)).toEqual([]);
  });

  it("die KI sagt „HausKompass fällt nicht“ – bei verzerrtem Namen gilt Ja, bei fehlendem Anfang oder unbekanntem Namen „unklar“, sonst bleibt Nein", () => {
    const intro = `Mitarbeiter: Guten Tag, mein Name ist Lea Beispiel von Hauskontakt, Sie hatten sich informiert.\nKunde: Ja, genau. ${filler(80)}`;
    expect(hausKompassMentions(intro).map((spot) => spot.said)).toContain("Hauskontakt");
    expect(applyHausKompassSound([hk], no("Der Name HausKompass fällt im Gespräch nicht."), intro).hauskompass_genannt).toMatchObject({ answer: "ja" });
    // Anfang fehlt: die Aufnahme beginnt mitten im Gespräch
    const cut = `${filler(120)} und dann würde ich sagen, das passt so.`;
    expect(hausKompassUnheard(cut)).toEqual({ kind: "anfang" });
    const unsure = applyHausKompassSound([hk], no("Der Name HausKompass fällt im gesamten Gespräch nicht."), cut).hauskompass_genannt;
    expect(unsure.answer).toBe("unklar"); expect(unsure.note).toContain("Am Anfang des Gesprächstextes fehlt die Vorstellung");
    // ein ganz anderer, vermutlich verzerrter Name bei der Vorstellung
    const odd = `Guten Tag, mein Name ist Lea Beispiel von Gutti Wind, ich rufe an wegen Ihrer Anfrage. ${filler(80)}`;
    expect(hausKompassUnheard(odd)).toEqual({ kind: "name", said: "Gutti Wind" });
    expect(applyHausKompassSound([hk], no("Der Name HausKompass fällt nicht im Gespräch."), odd).hauskompass_genannt).toMatchObject({ answer: "unklar" });
    // stellt sich ohne Firma vor – dann bleibt Nein
    const plain = `Guten Tag, mein Name ist Lea Beispiel, ich rufe an wegen Ihrer Anfrage. ${filler(80)}`;
    expect(hausKompassUnheard(plain)).toBeNull();
    expect(applyHausKompassSound([hk], no("Der Name HausKompass fällt nicht im Gespräch."), plain).hauskompass_genannt.answer).toBe("nein");
    // nennt die KI einen anderen Grund, bleibt ihre Antwort
    expect(applyHausKompassSound([hk], no("Der Mitarbeiter hat sich als Aroundhome ausgegeben."), cut).hauskompass_genannt.answer).toBe("nein");
  });

  it("„Aroundhome meldet sich bei Ihnen – wann sind Sie am besten erreichbar?“ heißt: Es wird angerufen", () => {
    for (const text of ["Aroundhome meldet sich bei Ihnen. Wann sind Sie am besten erreichbar?", "Die melden sich dann – wie wären Sie gut zu erreichen?", "Ist das unter dieser Nummer?", "Haben Sie eine Handynummer?", "Erreichbarkeit eher vormittags?"]) expect(saysPhoneSense(text), text).toBe(true);
    for (const text of ["Aroundhome meldet sich bei Ihnen.", "Die Firma schickt Ihnen eine E-Mail."]) expect(saysPhoneSense(text), text).toBe(false);
  });

  it("Wattfox-Schlusssatz: „bis zu drei kostenlose und unverbindliche Angebote“ zählt (bis Version 528 nur zwei Wörter dazwischen)", () => {
    expect(handoverBySense("Photovoltaik Angebotsvergleich meldet sich bei Ihnen, und Sie bekommen bis zu drei kostenlose und unverbindliche Angebote.")).toBeTruthy();
    expect(handoverBySense("Sie bekommen bis zu drei kostenlose und unverbindliche Angebote.")).toBeNull(); // ohne „meldet sich“ nicht
  });

  it("„Liegt Ihnen noch etwas am Herzen?“ auch mit anderen Worten – im zweiten Teil, nur vom Mitarbeiter", () => {
    const end = `${filler(200)}\nMitarbeiter: Haben Sie sonst noch Fragen?\nKunde: Nein, danke.`;
    expect(heartQuestionQuote(end)).toBe("Haben Sie sonst noch Fragen");
    expect(applyHeartQuestionRule([heart], { herzensfrage: { answer: "nein", note: "Der Mitarbeiter fragt nicht, ob dem Kunden noch etwas am Herzen liegt." } }, end).herzensfrage.answer).toBe("ja");
    expect(heartQuestionQuote(`Mitarbeiter: Haben Sie noch Fragen? ${filler(300)}`)).toBeNull(); // nur am Anfang
    expect(heartQuestionQuote(`${filler(200)}\nKunde: Haben Sie noch Fragen an mich?`)).toBeNull(); // fragt der Kunde
  });

  it("Zeitrahmen: Frist vom Mitarbeiter, Zustimmung des Kunden = Ja; mit „aber“ oder Späterem bleibt die KI", () => {
    const yes = ["Mitarbeiter: Wäre die Umsetzung in den nächsten vier bis sechs Monaten möglich?", "Kunde: Ja, genau.", "Mitarbeiter: Prima."].join("\n");
    expect(agreedTimeframe(yes, 6)).toEqual({ asked: "Wäre die Umsetzung in den nächsten vier bis sechs Monaten möglich?", answer: "Ja, genau" });
    const unsure: Record<string, QualificationAnswer> = { umsetzung_6_monate: { answer: "unklar", note: "Der Kunde nennt keinen Zeitpunkt." } };
    const checked = applyAgreedTimeframe([six], unsure, yes, { callDate: "2026-12-21T10:00:00Z" }).umsetzung_6_monate;
    expect(checked.answer).toBe("ja"); expect(checked.note).toContain("Der Mitarbeiter fragt „Wäre die Umsetzung in den nächsten vier bis sechs Monaten möglich?“ – der Kunde stimmt zu: „Ja, genau“");
    expect(agreedTimeframe(["Mitarbeiter: In vier bis sechs Monaten?", "Kunde: Ja, aber eher später."].join("\n"), 6)).toBeNull();
    expect(agreedTimeframe(["Mitarbeiter: In acht Monaten?", "Kunde: Ja."].join("\n"), 6)).toBeNull(); // die Frist liegt außerhalb
    expect(agreedTimeframe(["Kunde: Geht das in drei Monaten?", "Mitarbeiter: Ja, sicher."].join("\n"), 6)).toBeNull(); // der Kunde fragt
    // sagt der Kunde irgendwo etwas Späteres, bleibt die Antwort der KI
    const later = `${yes}\nKunde: Wobei, eigentlich erst 2028.`;
    expect(applyAgreedTimeframe([six], unsure, later, { callDate: "2026-12-21T10:00:00Z" }).umsetzung_6_monate.answer).toBe("unklar");
    // ein Ja der KI bleibt, wie es ist
    expect(applyAgreedTimeframe([six], { umsetzung_6_monate: { answer: "ja", note: "x" } }, yes).umsetzung_6_monate).toEqual({ answer: "ja", note: "x" });
  });

  it("die Anweisungen an die KI nennen die Hörfehler bei HausKompass – in beiden Aufträgen; die neuen Regeln laufen nach der KI", () => {
    expect(HAUSKOMPASS_SOUND_RULE).toContain("„Hauskontakt“, „Haustraufpass“, „Hausfunk“, „Hausplan …“, „Hauskumpel“ oder „Auskunft“");
    const server = read("./call-qa.ts");
    expect(server.split("${AROUNDHOME_SOUND_RULE}${HAUSKOMPASS_SOUND_RULE}").length - 1).toBe(2);
    expect(server).toContain("return applyHeartQuestionRule(questions, applyAgreedTimeframe(questions, applyHeatPumpAskedRule(");
    expect(server).toContain("Schlägt der Mitarbeiter eine Frist vor („in vier bis sechs Monaten?“) und der Kunde stimmt zu („Ja, genau“)");
  });
});
