import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { orderGroupParts } from "../shared/order-groups";

/**
 * v483 – Dashboard (Wünsche vom 10.12.): „Macht das hier auch mittig … die ausgelieferte Spalte“ · „Baue hier noch den Namen der Auslieferung dazu. Und links steht
 * halt Around Home, Wattfox untereinander … das kannst du eigentlich weglassen. Mach dafür die Lead-Sparte da rein.“ · „Benutze nicht das Wort Sparte, sondern Kategorie.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
/** sichtbare Texte einer Datei: Zeichenketten, Vorlagen-Teile und JSX-Text (keine Kommentare, keine Namen im Code) */
function visibleTexts(path: string): string[] {
  const text = read(path); const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS); const out: string[] = [];
  const visit = (node: ts.Node) => { if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text); else if (node.kind === ts.SyntaxKind.JsxText) out.push(node.getText(file)); ts.forEachChild(node, visit); };
  visit(file); return out;
}
const SPARTE = /(?<![A-Za-zÄÖÜäöüß„])(?:Sparten?|Leadsparten?|Lead-Sparten?)(?![A-Za-zÄÖÜäöüß“])/;

describe("Version 483 – Kategorie statt Sparte, Auslieferungsverteilung neu aufgeteilt", () => {
  it("Spalte „Ausgeliefert“ mittig: Kopf und Zellen mit „db-center“ – Zahl und Anteil in der Mitte, der Balken links daneben", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx"); const css = read("../client/src/bausteine.css");
    expect(dashboard).toContain('<td className="num db-center" data-label={labels ? "Beim Käufer angekommen" : undefined}><span className="db-acc">'); // v581: Beschriftung im Band „Gesamt" expect(dashboard).toContain('className={`num db-center${startsGroup(index) ? " db-g-start" : ""}`}'); // v501: alle Zahlen-Spalten mittig
    expect(css).toContain(".db .db-orders td.num.db-center{text-align:center}"); expect(css).toContain(".db .db-orders .db-acc{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)");
  });
  it("Unterzeilen: links die Kategorie, daneben „Lieferant & Auslieferung“ mit dem Namen der Auslieferung (die Nummer beim Drüberfahren)", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('<td className="db-col-cat"><span className="db-cat"><span className="dash-pill cat-strong"'); expect(dashboard).toContain('{ label: "Lieferant", hint:'); // v492: die Kategorie direkt vor den Zahlen, Lieferant und Auslieferung getrennt
    expect(dashboard).toContain('<span className="db-order-name" title={row.orderId ? `Auslieferung „${row.orderName}“ · ${row.orderNumber}` : notAssignedHint(row)}>{row.orderName}</span>');
    expect(orderGroupParts({ rows: [], suppliers: 1, categories: 2 } as never)).toBe("1 Lieferant · 2 Kategorien");
  });
  it("„Kategorie“ statt „Sparte“: in keinem sichtbaren Text der Oberfläche steht mehr „Sparte“ – das Feld in der Leiste heißt „Kategorie“ wie in den Gesprächen", () => {
    const dir = new URL("../client/src/components/", import.meta.url);
    for (const name of readdirSync(dir).filter((item) => /\.tsx?$/.test(item))) for (const value of visibleTexts(`../client/src/components/${name}`)) expect(SPARTE.test(value), `${name}: ${value.slice(0, 120)}`).toBe(false);
    expect(read("../client/src/components/PeriodCategoryBar.tsx")).toContain('categoryCaption = "Kategorie"');
    expect(read("../client/src/components/CategoryMultiSelect.tsx")).toContain('export const SPARTEN_WORDS: CategoryWords = { all: "Alle Kategorien", choose: "Kategorien wählen", many: "Kategorien", picked: "Gewählte Kategorien" };');
    // Werte an Partner, Schlüssel und Platzhalter bleiben: {{sparte}} in E-Mail-Vorlagen, das Feld „sparte“ in den Daten von Aroundhome
    expect(read("./partner-accounts.ts")).toContain('"kategorie", "sparte", "product_category"');
  });
  it("Hilfe: erklärt „Kategorie“ statt „Sparte“ und versteht Fragen mit „Kategorie“ wie früher mit „Sparte“", () => {
    expect(helpAnswer("Wo ist die Sparte geblieben?")).toContain("„Kategorie“ statt „Sparte“ (seit Version 483");
    expect(helpAnswer("Wie kann ich die Lead-Kategorien der Kette speichern?")).toContain("Seit Version 391 gilt die Auswahl erst mit „Speichern“");
    expect(helpAnswer("Was steht in der Auslieferungsverteilung je Kunde zusammen?")).toContain("seit Version 483 links die Kategorie der Leads");
  });
});
