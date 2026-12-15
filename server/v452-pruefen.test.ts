import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AROUNDHOME_MIRROR, AROUNDHOME_PRESET } from "../shared/call-qa-presets";
import { decideByQuestions, normalizeQuestions, QUALIFICATION_RULES, recheckReasonLabel, type QualificationAnswer, type QualificationQuestion } from "../shared/call-qualification";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v452 – Wunsch vom 08.12. (Punkte für Aroundhome, „bei Aroundhome anpassen als Kriterien“): HausKompass · Eigentümer · Umsetzung bis 6 Monate ·
 * „WP fragen Pflicht“ · ob er PV hat oder möchte · Vor-Ort-Termin · Aroundhome meldet sich · „Liegt Ihnen noch etwas am Herzen?“ ·
 * „einmal bei Nein nachbohren – mehr als zweimal muss man individuell prüfen“ → neue Regel „Prüfen“ (Nein = zur Prüfung). Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const answers = (values: Record<string, QualificationAnswer["answer"]>): Record<string, QualificationAnswer> => Object.fromEntries(Object.entries(values).map(([key, answer]) => [key, { answer }]));

describe("v452: Regel „Prüfen“ – Nein heißt zur Prüfung", () => {
  const questions: QualificationQuestion[] = [
    { key: "eigentuemer", label: "Eigentümer?", rule: "ko" },
    { key: "termin", label: "Vor-Ort-Termin?", rule: "required" },
    { key: "nachhaken", label: "Höchstens zweimal nachgehakt?", rule: "review" },
    { key: "herz", label: "Am Herzen?", rule: "info" },
  ];
  it("wird gespeichert wie die anderen Regeln", () => {
    expect(QUALIFICATION_RULES).toEqual(["ko", "required", "review", "info"]);
    expect(normalizeQuestions([{ label: "Höchstens zweimal nachgehakt?", rule: "review" }])[0].rule).toBe("review");
    expect(normalizeQuestions([{ label: "Unbekannte Regel", rule: "streng" as never }])[0].rule).toBe("info");
  });
  it("Nein → zur Prüfung; Ja oder unklar → entscheidet nichts", () => {
    expect(decideByQuestions(questions, answers({ eigentuemer: "ja", termin: "ja", nachhaken: "nein", herz: "nein" }))).toEqual({ decision: "pruefen", reason: "Prüffrage „Höchstens zweimal nachgehakt?“ = Nein – bitte reinhören" });
    expect(decideByQuestions(questions, answers({ eigentuemer: "ja", termin: "ja", nachhaken: "ja" }))?.decision).toBe("freigegeben");
    expect(decideByQuestions(questions, answers({ eigentuemer: "ja", termin: "ja", nachhaken: "unklar" }))?.decision).toBe("freigegeben");
  });
  it("K.-o. und Pflicht gehen vor – „Prüfen“ weist nie zurück und gibt nie allein frei", () => {
    expect(decideByQuestions(questions, answers({ eigentuemer: "nein", termin: "ja", nachhaken: "nein" }))?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(questions, answers({ eigentuemer: "ja", termin: "nein", nachhaken: "nein" }))?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(questions, answers({ eigentuemer: "ja", termin: "unklar", nachhaken: "nein" }))?.reason).toBe("„Vor-Ort-Termin?“ ist unklar – bitte reinhören");
    const onlyReview: QualificationQuestion[] = [{ key: "nachhaken", label: "Höchstens zweimal nachgehakt?", rule: "review" }];
    expect(decideByQuestions(onlyReview, answers({ nachhaken: "ja" }))).toBeNull(); // dann entscheidet die Bewertung
    expect(decideByQuestions(onlyReview, answers({ nachhaken: "nein" }))?.decision).toBe("pruefen");
  });
  it("die Nachprüfung erkennt den Grund wieder", () => {
    expect(recheckReasonLabel("Nachprüfung: Prüffrage „Höchstens zweimal nachgehakt?“ = Nein – bitte reinhören")).toBe("Höchstens zweimal nachgehakt?");
    expect(read("./call-qa.ts")).toContain('question.rule === "ko" || question.rule === "required" || question.rule === "review") && question.label === label');
  });
  it("Speichern, Auswahl und Farbe", () => {
    expect(read("./routers.ts").match(/rule: z\.enum\(\["ko", "required", "review", "info"\]\)/g)).toHaveLength(2);
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('<option value="review">Prüfen (Nein = zur Prüfung)</option>');
    expect(page).toContain('<span className="cq-rule is-review">Prüfen</span> Nein = zur Prüfung');
    expect(page).toContain('const RULE_SHORT: Record<Rule, string> = { ko: "K.-o.", required: "Pflicht", review: "Prüfen", info: "Info" };');
    const css = read("../client/src/gespraeche.css");
    expect(css).toContain("--gq-review:#f5d15a"); expect(css).toContain("--gq-review:#ca8a04");
    expect(css).toContain(".cq-dialog .cq-question-row.is-review{box-shadow:inset 3px 0 0 var(--gq-review)}");
  });
});

describe("v452: Aroundhome mit den neun Punkten (seit v459 elf)", () => {
  it("Punkte und Regeln wie gewünscht", () => {
    expect(AROUNDHOME_PRESET.questions.map((question) => [question.key, question.rule])).toEqual([
      ["hauskompass_genannt", "required"], ["eigentuemer", "ko"], ["kein_asbest", "ko"], ["umsetzung_6_monate", "ko"], ["satz_bei_unsicherheit", "review"], ["waermepumpe_gefragt", "info" /* v513, Entscheidung C */], ["photovoltaik_gefragt", "info"],
      ["vor_ort_termin", "required"], ["anruf_aroundhome", "required"], ["herzensfrage", "info"], ["nachhaken", "review"], // v459: Asbest-Dach und der Satz bei einem unsicheren Kunden dazu
    ]);
    const byKey = (key: string) => AROUNDHOME_PRESET.questions.find((question) => question.key === key)!;
    expect(byKey("waermepumpe_gefragt").hint).toContain("egal, was der Kunde antwortet");
    expect(byKey("nachhaken").hint).toContain("Einmal nachhaken ist erwünscht, zweimal in Ordnung");
    expect(byKey("herzensfrage").label).toContain("am Herzen liegt");
    expect(AROUNDHOME_PRESET.instructions).toContain("Nach einem Nachhaken zählt die letzte Antwort des Kunden");
  });
  it("Kriterien spiegeln die Prüffragen, Gewichte zusammen 100, alte Gewichte werden erkannt", () => {
    expect(AROUNDHOME_MIRROR.map(([question]) => question)).toEqual(AROUNDHOME_PRESET.questions.map((question) => question.key));
    expect(AROUNDHOME_MIRROR.map(([, criterion]) => criterion)).toEqual(AROUNDHOME_PRESET.criteria.map((criterion) => criterion.key));
    expect(AROUNDHOME_PRESET.criteria.reduce((sum, criterion) => sum + criterion.weight, 0)).toBe(100);
    expect(AROUNDHOME_PRESET.previousWeights?.[0]).toEqual({ zeitrahmen: 20, anruf_aroundhome: 25, vor_ort_termin: 25, eigentuemer: 20, hauskompass: 10 }); // v459: die Gewichte aus v452 stehen als zweite frühere Fassung dabei
    for (const question of AROUNDHOME_PRESET.questions) { expect(question.label.length).toBeLessThanOrEqual(200); expect((question.hint ?? "").length).toBeLessThanOrEqual(500); }
    for (const criterion of AROUNDHOME_PRESET.criteria) { expect(criterion.key.length).toBeLessThanOrEqual(48); expect(criterion.description.length).toBeLessThanOrEqual(2000); }
    expect(AROUNDHOME_PRESET.instructions.length).toBeLessThanOrEqual(4000);
    // eine unveränderte Kampagne aus v451 bekommt beim Nachziehen die neuen Gewichte (sonst blieben 20/25/25/20/10 und die neuen Punkte kämen dazu)
    expect(read("./call-qa.ts")).toContain("const untouched = (preset.previousWeights ?? []).some((set) => Object.keys(set).length === own.length && own.every((criterion) => set[criterion.key] === criterion.weight));");
  });
  it("Hilfe kennt die Regel „Prüfen“ und die neuen Punkte", () => {
    expect(helpAnswer("Was heißt einmal nachbohren, mehr als zweimal individuell prüfen?")).toContain("Prüfen (seit Version 452): Nein = zur Prüfung");
    expect(helpAnswer("Welche Punkte prüft die Kampagne Aroundhome?")).toContain("nach der Wärmepumpe gefragt (seit Version 513 nur ein Hinweis für die Schulung"); // v513 (Entscheidung C vom 14.12.): bis v512 Pflicht
  });
});
