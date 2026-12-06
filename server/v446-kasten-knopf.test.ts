import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v446 – Frage vom 06.12.: „Wieso ist „Freigeben & verkaufen“ zweimal da?“
 * In der Einarbeitung öffnet der Klick in der Reihe (z. B. „Freigeben & verkaufen“ gegen den Vorschlag der KI) nur den Kasten
 * „Du entscheidest anders als die KI“. Der Knopf darin, der speichert, hieß genauso wie die Wahl – deshalb stand sie zweimal da.
 * Jetzt heißt er „Mit Notiz bestätigen“, und oben im Kasten steht die Wahl mit ihrem Namen am Knopf.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v446 – Kasten „Du entscheidest anders als die KI“", () => {
  it("der Knopf im Kasten heißt „Mit Notiz bestätigen“ – die Wahl steht oben im Kasten mit ihrem Namen", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain('<DisagreementBox key={pending} ai={aiView} decision={decisionOfChoice(pending)} label="Mit Notiz bestätigen" humanLabel={choiceLabel(pending)}');
    expect(page).not.toContain("label={choiceLabel(pending)}");
    expect(page).toContain('label="Notiz speichern"'); // danach (ohne Einarbeitung): die freiwillige Notiz
    const box = read("../client/src/components/CallAiFeedback.tsx");
    expect(box).toContain('<Versus ai={ai} human={decision} who="Du" humanLabel={humanLabel} />');
    expect(box).toContain("{who}: {humanLabel ?? valueText(human)}");
  });

  it("die Hilfe nennt den Knopf", () => {
    for (const question of ["Was passiert, wenn ich anders als die KI entscheide?", "Wo sehe ich die KI-Abweichungen?"]) expect(helpAnswer(question), question).toContain("erst mit „Mit Notiz bestätigen“ im Kasten");
  });
});
