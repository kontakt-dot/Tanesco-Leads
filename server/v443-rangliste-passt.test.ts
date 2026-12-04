import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Version 443 – Rangliste der Bestenliste: Bei 1440 px Bildschirmbreite (mit Menü) war die Rangliste breiter als ihr Platz – die letzte Spalte
 * („Gespräche“ bzw. bei Agenten „Meine Gespräche“) ragte rechts heraus. Jetzt kleinere Mindestbreiten; Agenten haben keine Knopf-Spalte mehr
 * („Meine Gespräche“ steht im Menü) und lesen keinen Satz über den Papierkorb, den sie nicht haben.
 */
const css = readFileSync("client/src/bestenliste.css", "utf8");
const board = readFileSync("client/src/components/AgentLeaderboard.tsx", "utf8");
const px = (cols: string) => cols.split(" ").reduce((sum, part) => sum + (Number(/^(\d+)px$/.exec(part)?.[1]) || Number(/^minmax\((\d+)px/.exec(part)?.[1]) || 0), 0);

describe("Version 443 – Rangliste passt", () => {
  it("die kleinste Breite aller Spalten samt Abständen passt in die Rangliste bei 1440 px mit Menü (rund 1070 px)", () => {
    const admin = /\.bl-list\{--bl-cols:([^}]+)\}/.exec(css)![1]; const agent = /\.bl-list\.is-readonly\{--bl-cols:([^}]+)\}/.exec(css)![1];
    expect(px(admin) + 7 * 14).toBeLessThanOrEqual(1040); expect(px(agent) + 6 * 14).toBeLessThanOrEqual(1040);
  });
  it("Agenten: keine Knopf-Spalte (Kopf und Zeilen gleich viele Spalten), kein Satz über den Papierkorb", () => {
    expect(board).toContain("<span>Ergebnis der Gespräche</span>{!readOnly && <span />}</div>");
    expect(board).toContain("{!readOnly && <span className=\"bl-actions\">");
    expect(board).toContain("{readOnly ? \"\" : \" Mit dem Papierkorb am Ende einer Zeile löschst du einen Agenten aus der Bestenliste");
  });
});
