import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v450 – Wunsch vom 07.12.: „Das Menü rechts ist zu sehr gedrückt mit der Aufnahme – design das Interface um, damit alles breit ist und man direkt
 * das Gespräch bearbeiten kann.“ Bis v449 stand der Kasten mit Aufnahme und Entscheidung schmal rechts oben (340–430 px). Jetzt: oben Ergebnis und
 * Zusammenfassung nebeneinander, darunter der Kasten über die ganze Breite (Aufnahme: Knöpfe und Balken in einer Zeile; Entscheidung: alle Knöpfe
 * in einer Reihe), danach die Angaben. Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../client/src/components/CallQaWorkspace.tsx");
const css = read("../client/src/gespraeche.css");
const at = (needle: string) => { const index = page.indexOf(needle); expect(index, needle).toBeGreaterThan(-1); return index; };

describe("v450 – das Gespräch über die ganze Breite", () => {
  it("Reihenfolge im Feld oben: Ergebnis, Zusammenfassung, der Kasten (Aufnahme, Entscheidung), die Angaben", () => {
    const order = [at('<div className="gq-call-top">'), at('<div className="gq-call-main">'), at('<div className="gq-call-notes">'), at('<div className="gq-call-side gq-call-work">'), at('<div className="gq-player">'), at('{!agentView && <div className="gq-decide" role="group" aria-label="Entscheidung">'), at('<dl className="gq-call-facts">')];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("Raster: oben zwei Spalten (Ergebnis 2 : Zusammenfassung 3), Kasten und Angaben über die ganze Breite", () => {
    expect(css).toContain('.gq-call-top{display:grid;grid-template-columns:minmax(300px,2fr) minmax(0,3fr);grid-template-areas:"main notes" "work work" "facts facts";');
    expect(css).toContain(".gq-call-top>.gq-call-notes{grid-area:notes;margin-top:0;max-width:none}");
    expect(css).toContain(".gq-call-work{grid-area:work;");
    expect(css).not.toContain("minmax(340px,430px)"); // der schmale Kasten rechts ist weg
  });

  it("Aufnahme: Knöpfe und Balken in einer Zeile – Entscheidung: alle Knöpfe in einer Reihe (nur schmal zwei je Reihe)", () => {
    expect(css).toContain(".gq-call-work .gq-player-ui{grid-template-columns:auto minmax(0,1fr);column-gap:18px;align-items:center}");
    expect(css).toContain(".gq-call-work .gq-player-row{grid-column:1}"); expect(css).toContain(".gq-call-work .gq-scrub{grid-column:2}");
    const wide = css.slice(css.indexOf(".gq-call-work{grid-area:work;"), css.indexOf("@container (max-width:900px){", css.indexOf(".gq-call-work{grid-area:work;")));
    expect(wide).not.toContain(".gq-choices{display:grid"); // breit: die Knöpfe wie überall in einer Reihe (flex)
    expect(wide).toContain(".gq-call-work .gq-decide-input{max-width:760px}");
  });

  it("die Hilfe beschreibt das breite Gespräch", () => {
    for (const question of ["Das Menü rechts ist zu gedrückt mit der Aufnahme", "Wo entscheide ich bei einem Gespräch?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Oben stehen Ergebnis und Zusammenfassung nebeneinander. Darunter über die ganze Breite ein Kasten mit „Aufnahme anhören“ und „Entscheidung“");
      expect(answer, question).toContain("die Knöpfe in einer Reihe");
    }
  });
});
