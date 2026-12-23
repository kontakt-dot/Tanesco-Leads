import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { handAnswersOf, handDecision } from "../shared/hand-answers";

/**
 * Version 548 – Nachbesserung zu Version 547 („Prüffrage von Hand“ mit Vermerk): In der Vorschau fehlte nach dem Neuladen oben
 * „nach Prüffrage von Hand (Name)“ – dort stand wieder „automatisch“. Grund: Die Vorschau macht beim Laden aus jeder Zeitangabe ein Datum,
 * auch aus der Zeit an der Antwort. Die Hilfen nahmen nur Text an. Jetzt zählen Text und Datum gleich. Am Server war es nicht betroffen
 * (die Antworten kommen dort als Text aus der Datenbank) – dort bleibt alles, wie es ist.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 548 – „nach Prüffrage von Hand“ auch nach dem Neuladen", () => {
  it("die Zeit an der Antwort darf Text oder Datum sein – beides ergibt dieselbe Zeit", () => {
    const iso = "2026-12-22T19:40:05.120Z";
    expect(handAnswersOf({ eigentuemer: { answer: "ja", by: "hand", byUserId: 7, at: iso } })).toEqual([{ key: "eigentuemer", userId: 7, at: iso }]);
    expect(handAnswersOf({ eigentuemer: { answer: "ja", by: "hand", byUserId: 7, at: new Date(iso) } })).toEqual([{ key: "eigentuemer", userId: 7, at: iso }]);
    expect(handAnswersOf({ eigentuemer: { answer: "ja", by: "hand", at: new Date("kein Datum") } })).toEqual([{ key: "eigentuemer", userId: null, at: null }]);
    expect(handAnswersOf({ eigentuemer: { answer: "ja", by: "hand", at: 12345 } })).toEqual([{ key: "eigentuemer", userId: null, at: null }]);
  });

  it("das Ergebnis aus der Antwort von Hand wird erkannt – auch wenn beide Zeiten ein Datum sind", () => {
    const at = new Date("2026-12-22T19:40:05.120Z");
    const call = { decidedBy: "automatisch", decidedAt: new Date(at), qualificationAnswers: { eigentuemer: { answer: "ja", by: "hand", byUserId: 7, at: new Date(at) } } };
    expect(handDecision(call)).toEqual({ key: "eigentuemer", userId: 7, at: at.toISOString() });
    expect(handDecision({ ...call, decidedAt: new Date(at.getTime() + 60_000) })).toBeNull(); // später neu entschieden – nicht mehr aus dieser Antwort
    expect(handDecision({ ...call, decidedBy: "manuell" })).toBeNull(); // von Hand entschieden – dafür gibt es den eigenen Vermerk
  });

  it("Quelle: die Hilfe nimmt ein Datum an; die Vorschau macht beim Laden weiter Daten aus Zeitangaben", () => {
    expect(read("../shared/hand-answers.ts")).toContain("if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();");
    expect(read("../client/src/demo/store.ts")).toContain("JSON.parse(raw, reviver)");
  });
});
