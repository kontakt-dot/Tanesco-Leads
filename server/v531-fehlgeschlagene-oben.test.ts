/**
 * v531 – Wunsch vom 21.12., 17:56 (Bild der Reihe „Freigegeben · Zur Prüfung · Zurückgewiesen · Offen · Von Hand freigegeben“): „mach Fehlgeschlagene oben,
 * wo wir die Smileys haben, mit Freigegeben, Prüfung etc.“ Der Knopf „Fehlgeschlagene Gespräche“ steht jetzt in dieser Reihe – unten neben „Einstellen“ nicht mehr.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 531 – „Fehlgeschlagene Gespräche“ oben bei den Smileys", () => {
  it("in der Reihe mit den Smileys (am Ende, nach einem Strich) – nicht mehr bei den Werkzeugen", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    const tally = page.slice(page.indexOf('<div className="gq-tally-row">'), page.indexOf('<div className="gq-tools-row">'));
    /* v577: pickDecision – ein anderer Filter schließt die Übersicht der fehlgeschlagenen */ expect(tally).toContain('<CallTally overview={overview} decision={decision} onDecision={pickDecision} extra={!agentView /* v544: auch die Qualitätskontrolle sieht „Für später geplant“ und „Fehlgeschlagene“ */ ? <>'); // v533: davor „Für später geplant“
    expect(tally).toContain('<button type="button" className={`gq-tally-item is-failed gq-hub-button');
    expect(tally).toContain('aria-expanded={showHub} aria-controls="gq-hub"'); expect(tally).toContain("onClick={toggleHub}");
    const tools = page.slice(page.indexOf('<div className="gq-tools-row">'), page.indexOf("<CallRecheckNotice"));
    expect(tools).not.toContain("gq-hub-button"); expect(tools).toContain("<span>Einstellen</span>");
    expect(page.split("gq-hub-button").length - 1).toBe(1); // nur einmal
    const board = read("../client/src/components/CallScoreboard.tsx");
    expect(board).toContain('{extra ? <><span className="gq-tally-sep" aria-hidden="true" />{extra}</> : null}');
  });

  it("sieht aus wie die anderen – nur Farben aus dem Schema; ein Filter oben macht ihn nicht blass", () => {
    const css = read("../client/src/gespraeche.css"); const part = css.slice(css.indexOf("/* Version 531"));
    expect(part).toContain(".gq-tally-item.is-failed{--c:var(--gl-accent)}");
    expect(part).toContain(".gq-tally.has-filter .gq-tally-item.is-failed{opacity:1}");
    expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("Hilfe: „Wo ist der Knopf Fehlgeschlagene Gespräche?“", () => {
    for (const question of ["Wo ist der Knopf Fehlgeschlagene Gespräche?", "Fehlgeschlagene stehen jetzt oben bei den Smileys"]) expect(helpAnswer(question), question).toContain("„Fehlgeschlagene Gespräche“ (seit Version 531)");
  });
});
