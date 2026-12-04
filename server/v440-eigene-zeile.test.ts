import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Version 440 – Bestenliste in der Ansicht des Agenten: „Meine Gespräche“ in der eigenen Zeile ragte rechts aus der Rangliste (die Spalte
 * war für „Gespräche“ bemessen), und die eigene Zeile war nur am kursiven „Du“ zu erkennen. Jetzt: breitere letzte Spalte nur in dieser
 * Ansicht, die eigene Zeile mit einer Leiste links und „Du“ als Abzeichen in der Akzentfarbe des Schemas (hell Rot, dunkel Lila).
 */
const css = readFileSync("client/src/bestenliste.css", "utf8");
const board = readFileSync("client/src/components/AgentLeaderboard.tsx", "utf8");

describe("Version 440 – eigene Zeile in der Bestenliste", () => {
  it("nur in der Ansicht des Agenten ist die letzte Spalte breiter – Admins sehen die Rangliste wie bisher", () => {
    expect(board).toContain("<div className={readOnly ? \"bl-list is-readonly\" : \"bl-list\"}>");
    // seit v443: kleinere Mindestbreiten (passt bei 1440 px mit Menü), für Agenten ohne Knopf-Spalte
    expect(css).toContain(".bl-list{--bl-cols:62px minmax(150px,1.25fr) minmax(150px,1.3fr) 88px 108px 86px minmax(130px,1fr) 150px}");
    expect(css).toContain(".bl-list.is-readonly{--bl-cols:62px minmax(150px,1.25fr) minmax(150px,1.3fr) 88px 108px 86px minmax(130px,1fr)}");
  });

  it("die eigene Zeile: Leiste und Abzeichen in der Akzentfarbe des Schemas, kein Hintergrund", () => {
    expect(css).toContain(".bl-row.is-me{box-shadow:inset 3px 0 0 var(--bl-accent)}");
    const chip = css.split("\n").find((line) => line.startsWith(".bl-me{"))!;
    expect(chip).toContain("color:var(--bl-accent)"); expect(chip).toContain("font-style:normal"); expect(chip).not.toMatch(/background/);
    // die Akzentfarbe ist je Schema gesetzt: dunkel Lila, hell Tanesco-Rot
    expect(css).toMatch(/\.bl-scope\{[\s\S]*?--bl-accent:#b3a9ff;/);
    expect(css).toMatch(/html:not\(\.dark\) \.bl-scope\{[\s\S]*?--bl-accent:#bc001d;/);
  });
});
