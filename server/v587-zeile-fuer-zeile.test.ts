import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 587 (Bilder und Wünsche vom 31.12.): 20:27 „Design das auch hier nochmal um. Ich will, dass man Zeile für Zeile besser lesen kann.“ (Auslieferungsverteilung),
 * 20:28 „Oben diese farbigen Striche gefallen mir. Macht das auch nochmal so.“, 20:33 „mach die Notizen bei den Plattformen aus den Meetings einklappbar“.
 */
describe("Version 587 – Auslieferungsverteilung Zeile für Zeile", () => {
  const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 587 ───"));
  it("eine Linie je Zeile: oben ausgerichtet, die Hauptzahl jeder Zelle in 24 px, Zusätze klein darunter", () => {
    expect(block).toContain(".db .db-orders.is-grouped tbody.db-group>tr>td{vertical-align:top}");
    expect(block).toContain("{display:inline-block;line-height:24px;vertical-align:top}");
    expect(block).toContain(".db .db-orders.is-grouped tbody.db-group td.num{line-height:24px}");
    expect(block).toContain(".db .db-orders.is-grouped tbody.db-group td small{line-height:1.25}");
  });
  it("feine Linie zwischen den Zeilen eines Kunden (ab „Lieferant“) und ein Farbband beim Drüberfahren", () => {
    expect(block).toContain(".db .db-orders.is-grouped tbody.db-group>tr.db-group-row>td:not(.db-tree){box-shadow:inset 0 1px 0 var(--lt-line)}");
    expect(block).toContain(".db .db-orders.is-grouped tbody.db-group>tr:hover>td{background-image:linear-gradient(");
  });
  it("die farbigen Striche der Überschriften oben an jeder Kunden-Karte – alle vier Blöcke mit Farbe", () => {
    expect(block).toContain(".db .db-orders .db-gh.is-geld>span{border-bottom-color:var(--fx-calm-line)}");
    expect(block).toContain(".db .db-orders .db-gh.is-kontingent>span{border-bottom-color:color-mix(in srgb,var(--lt-accent) 45%,transparent)}");
    for (const [child, color] of [[6, "var(--lt-good-line)"], [5, "var(--fx-warn-line)"], [4, "var(--fx-warn-line)"], [3, "var(--fx-calm-line)"], [2, "var(--fx-calm-line)"]] as const) {
      expect(block, String(child)).toMatch(new RegExp(`tr:first-child>td:nth-last-child\\(${child}\\)::before\\{[^}]*background:${color.replace(/[()]/g, "\\$&")}\\}`));
    }
    expect(block).toContain("tr:first-child>td:nth-last-child(1)::before{right:18px;background:color-mix(in srgb,var(--lt-accent) 45%,transparent)}");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});

describe("Version 587 – Notizen aus den Meetings einklappbar", () => {
  it("die Notiz des letzten Meetings und die der früheren stehen in einem Bereich zum Aufklappen – zu, bis man klickt", () => {
    const view = read("../client/src/components/PartnerWeekly.tsx");
    expect(view).toContain('<details className="pr-week-note-fold"><summary>Notiz aus dem Meeting</summary><p className="pr-week-note">{latest.note}</p></details>');
    expect(view).toContain('<details className="pr-week-row-note-fold"><summary>Notiz</summary><p className="pr-week-row-note">{entry.note}</p></details>');
    expect(view).not.toContain('<b>Notiz:</b>');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 587 ───"));
    expect(block).toContain(".pr-week-note-fold[open]>summary::before,.pr-week-row-note-fold[open]>summary::before{transform:rotate(45deg)}");
  });
});
