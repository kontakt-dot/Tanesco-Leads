import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyBrandRule, decideByQuestions, soundsLikeBrand, type QualificationQuestion } from "../shared/call-qualification";
import { CALL_QA_PRESETS, WATTFOX_PRESET } from "../shared/call-qa-presets";
import { crossCheckAnswers } from "./call-qa";

/**
 * Version 462 – Bild vom 08.12.: Die KI sagte bei „Wurde am Ende gesagt, dass sich „Photovoltaik Angebotsvergleich“ meldet …?“ Nein, obwohl der
 * Agent die Übergabe nannte – die Abschrift hatte die Wörter verzerrt („… diese 3-fach-Fahrt dann für Sie raussuchen“). Wunsch: „Auch wenn ein Agent
 * etwas Ähnliches sagt wie ‚Fotovoltec‘ – er meint ja Photovoltaik.“ Alle Sätze erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const question: QualificationQuestion = { key: "uebergabe", label: "Wurde am Ende gesagt, dass sich „Photovoltaik Angebotsvergleich“ meldet und der Kunde bis zu 3 Angebote von Fachpartnern bekommt?", rule: "ko" };

describe("v462 – „Photovoltaik Angebotsvergleich“ in verzerrter Schreibweise", () => {
  it("erkennt ähnlich klingende Schreibweisen nahe bei „Angebot“ oder „Vergleich“", () => {
    for (const said of ["Fotovoltec Angebotsvergleich meldet sich bei Ihnen", "Foto Voltaik Angebots Vergleich ruft Sie an", "Photovoltaik-Angebote Vergleich meldet sich", "die Photovoltaik Angebot Vergleich", "Fotovoltaik Angebotsvergleich"]) expect(soundsLikeBrand(`Mitarbeiter: Super. ${said}.`), said).not.toBeNull();
    for (const said of ["Haben Sie schon eine Photovoltaikanlage? Kunde: Ja, schon lange.", "Wir schicken Ihnen ein Angebot."]) expect(soundsLikeBrand(said), said).toBeNull();
  });
  // v573 (A7, Auswertung vom 28.12.): Hörfehler zählen, wenn dabei gesagt wird, dass er sich beim Kunden meldet → Ja; nur der verzerrte Name ohne diese Ankündigung bleibt „bitte reinhören“
  it("„Nein“ der KI wird unklar (Zur Prüfung statt zurückgewiesen) – seit v573 Ja, wenn dabei angekündigt wird, dass er sich meldet; ohne Anhalt bleibt Nein", () => {
    const said = "Mitarbeiter: Wir tragen Ihre Anfrage ein, Fotovoltec Angebotsvergleich meldet sich, die Firma würde dann aus Ihrer Region diese 3-fach-Fahrt für Sie raussuchen.";
    const announced = applyBrandRule([question], { uebergabe: { answer: "nein", note: "Nicht explizit gesagt." } }, said);
    expect(announced.uebergabe.answer).toBe("ja"); expect(announced.uebergabe.note).toContain("von der Abschrift verzerrt"); expect(announced.uebergabe.note).toContain("Einschätzung der KI: Nicht explizit gesagt.");
    const bare = "Mitarbeiter: Danke für das Gespräch, Fotovoltec Angebotsvergleich. Schönen Tag noch.";
    const out = applyBrandRule([question], { uebergabe: { answer: "nein", note: "Nicht explizit gesagt." } }, bare);
    expect(out.uebergabe.answer).toBe("unklar"); expect(out.uebergabe.note).toContain("klingt nach „Photovoltaik Angebotsvergleich“"); expect(out.uebergabe.note).toContain("Einschätzung der KI: Nicht explizit gesagt.");
    expect(decideByQuestions([question], out)?.decision).toBe("pruefen");
    expect(applyBrandRule([question], { uebergabe: { answer: "ja" } }, said).uebergabe.answer).toBe("ja");
    expect(applyBrandRule([question], { uebergabe: { answer: "nein" } }, "Mitarbeiter: Auf Wiederhören.").uebergabe.answer).toBe("nein");
    expect(crossCheckAnswers([question], { uebergabe: { answer: "nein" } }, said).uebergabe.answer).toBe("ja"); // nach der KI immer gegengeprüft – seit v496 (Punkt 1) zählt der Sinn: „… meldet sich“ und „3-fach-Fahrt“ (drei Fachbetriebe) = Ja
  });
  it("der Auftrag an die KI nennt verzerrte Schreibweisen und „die letzte Antwort zählt“ – bei Prüffragen und Kriterien", () => {
    const server = read("./call-qa.ts");
    expect(server.match(/„Fotovoltec“, „Foto Voltaik“ oder „Photovoltaik-Angebote Vergleich“ meinen „Photovoltaik Angebotsvergleich“; „3-fach-Fahrt“ oder „drei Fachfirmen“ meinen „drei Fachbetriebe“/g)).toHaveLength(2);
    expect(server).toContain("Lehnt der Kunde zuerst ab und lässt sich dann doch ein, zählt seine letzte Antwort.");
    const wattfox = WATTFOX_PRESET.questions;
    expect(wattfox.find((item) => item.key === "uebergabe")!.hint).toContain("„Fotovoltec“");
    expect(wattfox.find((item) => item.key === "interesse_produkt")!.hint).toContain("Es zählt, was der Kunde am Ende sagt");
    for (const preset of CALL_QA_PRESETS) for (const item of preset.questions) expect((item.hint ?? "").length, item.key).toBeLessThanOrEqual(500);
  });
});
import { helpAnswer } from "../shared/help-knowledge";
describe("v462 – Hilfe", () => {
  it("erklärt verzerrte Namen", () => {
    for (const q of ["Die KI hat Fotovoltec nicht erkannt", "Angebotsvergleich wurde falsch erkannt, der Agent sagt es richtig"]) expect(helpAnswer(q)).toContain("Namen in der Abschrift (seit Version 462)");
  });
});
