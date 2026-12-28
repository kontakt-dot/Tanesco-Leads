import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v484 – Dashboard (Wunsch vom 10.12.: „Wenn ich hier Photovoltaik auswähle, dann will ich, dass auch oben links nur Photovoltaik angezeigt wird“)
 * und das Schild der Kategorie links in der Auslieferungsverteilung (in Version 483 stand dort nur das Zeichen, der Name war abgeschnitten).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 484 – gewählte Kategorie oben links, Schild in der Unterzeile ganz", () => {
  it("das Schild links in der Unterzeile bleibt ein Schild: Zeichen und Name nebeneinander (die Regel ist stärker als „.db-order>span“)", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db-order>span{display:grid;min-width:0}"); // die alte Regel gilt weiter für Kunde und Auslieferung …
    const fix = ".db .db-orders .db-cat>.dash-pill{display:inline-flex;align-items:center}"; // … für das Schild nicht mehr (v492: das Schild steht in der Spalte „Lead-Kategorie“)
    expect(css).toContain(fix);
    const specificity = (selector: string) => (selector.match(/\.[\w-]+/g) ?? []).length;
    expect(specificity(".db .db-orders .db-cat>.dash-pill")).toBeGreaterThan(specificity(".db-order>span"));
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('<span className="db-cat"><span className="dash-pill cat-strong"');
  });

  it("die Kachel „Ausgelieferte Leads“ bekommt die gewählten Kategorien als Schild; bei genau einer fällt die Aufteilung hinter den Kunden weg", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); const css = read("../client/src/bausteine.css");
    expect(dashboard).toContain('label="Ausgelieferte Leads" hint={REVENUE_HINTS.delivered} foot={<>{trend}{deliveredSplit}</>} scope={scopeChips}'); // v570: davor der Verlauf
    expect(dashboard).toContain("const onlyOneCategory = pickedCategories.length === 1;");
    expect(dashboard).toContain("const shown = onlyOneCategory ? [] : byCategoryOrder((cats ?? []).filter((cat) => cat.leads > 0), (cat) => rankCategory(cat.categoryId));"); // v536: feste Reihenfolge der Kategorien
    expect(dashboard).toContain('</span>{scope}<strong>{value}</strong>');
    expect(dashboard.match(/scope=\{scopeChips\}/g)).toHaveLength(1); // nur oben links
    expect(css).toContain(".db-stat-scope{display:flex;flex-wrap:wrap;gap:5px;max-width:56%;min-width:0}"); // links, neben dem kleinen Verlauf
  });

  it("Hilfe: „Wenn ich Photovoltaik auswähle, steht oben links …“ erklärt Schild und Aufteilung", () => {
    for (const question of ["Ich habe Photovoltaik ausgewählt – warum steht oben links jetzt ein Schild?", "Wieso steht oben links in der Kachel nur Photovoltaik?", "Wo ist das 151 PV hinter Aroundhome hin?"]) {
      const answer = helpAnswer(question);
      expect(answer, question).toContain("Gewählte Kategorie in der Kachel „Ausgelieferte Leads“");
      expect(answer).toContain("dieselbe Zahl noch einmal");
    }
  });
});
