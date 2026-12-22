import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { handAnswerText, handAnswersOf, handDecision, handDecisionText } from "../shared/hand-answers";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { QUALITY_MUTATIONS } from "../shared/quality-role";

/**
 * Version 547 – Wunsch vom 22.12., 19:39: „… dann steht da auch, dass er das manuell nochmal geupdatet hat. Ich will, dass es bei der QC auch
 * funktioniert … Es muss aber immer dabei stehen, dass quasi das manuell geändert wurde. Bei beiden, bei Admins und bei der QC-Kontrolle.“
 * Antworten des Nutzers (19:50): Die Qualitätskontrolle hört weiter erst an; in der Einarbeitung ändert eine Antwort weiter nur den Vorschlag.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 547 – Prüffrage von Hand: immer mit Vermerk, bei Admin und Qualitätskontrolle gleich", () => {
  it("wer und wann an der Antwort – ältere Antworten von Hand ohne Person und Zeit", () => {
    const answers = { eigentuemer: { answer: "ja", by: "hand", byUserId: 7, at: "2026-12-22T18:41:00.000Z" }, interesse: { answer: "ja" }, alt: { answer: "nein", by: "hand" }, kaputt: { answer: "ja", by: "hand", byUserId: "x", at: "gestern" } };
    expect(handAnswersOf(answers)).toEqual([{ key: "eigentuemer", userId: 7, at: "2026-12-22T18:41:00.000Z" }, { key: "alt", userId: null, at: null }, { key: "kaputt", userId: null, at: null }]);
    expect(handAnswersOf(null)).toEqual([]); expect(handAnswersOf([])).toEqual([]);
  });

  it("das Ergebnis kam aus einer Antwort von Hand: gleiche Zeit wie decidedAt (höchstens 2 Sekunden) – sonst nicht", () => {
    const answers = { eigentuemer: { answer: "ja", by: "hand", byUserId: 7, at: "2026-12-22T18:41:00.000Z" } };
    expect(handDecision({ decidedBy: "automatisch", decidedAt: new Date("2026-12-22T18:41:00.000Z"), qualificationAnswers: answers })).toEqual({ key: "eigentuemer", userId: 7, at: "2026-12-22T18:41:00.000Z" });
    expect(handDecision({ decidedBy: "automatisch", decidedAt: "2026-12-22T18:41:01.500Z", qualificationAnswers: answers })).not.toBeNull();
    expect(handDecision({ decidedBy: "automatisch", decidedAt: "2026-12-22T18:45:00.000Z", qualificationAnswers: answers })).toBeNull(); // später neu bewertet
    expect(handDecision({ decidedBy: "manuell", decidedAt: "2026-12-22T18:41:00.000Z", qualificationAnswers: answers })).toBeNull(); // Knopf: „von Hand (Name)“ wie bisher
    expect(handDecision({ decidedBy: "automatisch", decidedAt: "2026-12-22T18:41:00.000Z", qualificationAnswers: { alt: { answer: "ja", by: "hand" } } })).toBeNull(); // nichts rückwirkend
  });

  it("Texte: „nach Prüffrage von Hand (Name)“ und „von Hand geändert · Name · KI: Nein“", () => {
    expect(handDecisionText("Sophie Brandner")).toBe("nach Prüffrage von Hand (Sophie Brandner)"); expect(handDecisionText(null)).toBe("nach Prüffrage von Hand");
    expect(handAnswerText({ name: "Sophie Brandner", aiAnswer: "nein", changed: true })).toBe("von Hand geändert · Sophie Brandner · KI: Nein");
    expect(handAnswerText({ name: null, aiAnswer: null, changed: true })).toBe("von Hand geändert · KI: keine Antwort");
    expect(handAnswerText({ name: "Tanesco Digital", changed: false })).toBe("von Hand gesetzt · Tanesco Digital");
  });

  it("Server: die Antwort bekommt wer und wann, decidedAt dieselbe Zeit; Gespräch und Liste sagen es – Anhören und Einarbeitung unverändert", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain('const next = { ...current, [key]: { answer, ...(note ? { note } : {}), by: "hand" as const, ...(listener?.userId ? { byUserId: listener.userId } : {}), at: at.toISOString() } };');
    expect(qa).toContain('decidedBy: "automatisch" as const, decidedAt: at /* v547: wie die Antwort – „nach Prüffrage von Hand“ */');
    expect(qa).toContain("handAnswers: hand.map((item) => ({ key: item.key, name: nameOf(item.userId), at: item.at })), decidedByHand: byHand ? { name: nameOf(byHand.userId), at: byHand.at } : null,");
    expect(qa).toContain("/** v547: Ergebnis aus einer Antwort von Hand */ handDecided: Boolean(handDecision(call)),");
    expect(qa).toContain("const missing = await listenGate(db, tenantId, record, listener.userId, \"die Prüffragen beantworten\");"); // erst anhören – wie bisher
    expect(qa).toContain("training ? { aiDecision: byQuestions.decision, nextStep: byQuestions.reason.slice(0, 320) }"); // Einarbeitung – wie bisher
    expect(QUALITY_MUTATIONS.has("setCallQualificationAnswer")).toBe(true); // die Qualitätskontrolle darf es (wie schon bisher)
  });

  it("Oberfläche: bei der Frage, beim Ergebnis, bei „… am …“ und in der Liste", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("handAnswerText({ name: handOf.get(question.key)?.name ?? null, aiAnswer: changedByHand.has(question.key) ? changedByHand.get(question.key) ?? null : undefined, changed: changedByHand.has(question.key) })");
    expect(page).toContain(": data.decidedByHand ? <i title=\"Eine Antwort der Prüffragen wurde von Hand geändert – daraus kam dieses Ergebnis\"> · {handDecisionText(data.decidedByHand.name)}</i>");
    expect(page).toContain(": data.decidedByHand ? ` · ${handDecisionText(data.decidedByHand.name)}` /* v547 */ : \" · automatisch\"");
    expect(page).toContain(": call.handDecided ? <i title=\"Das Ergebnis kam aus einer Prüffrage, die von Hand geändert wurde\"> · Prüffrage von Hand</i>");
    expect(read("../client/src/demo/backend.ts")).toContain("registerHandAnswers({ store: () => store, userId: () => (currentUser().id as number | undefined) ?? null, procedures });");
  });

  it("Hilfe: „Prüffrage von Hand ändern“ nennt den Vermerk", () => {
    const help = HELP_TOPICS.find((item) => item.id === "antwort-von-hand")!;
    expect(help.answer).toContain("Seit Version 547 steht immer dabei, dass von Hand geändert wurde");
    expect(helpAnswer("Prüffrage von Hand ändern – steht das dabei?")).toContain("Seit Version 547");
  });
});
