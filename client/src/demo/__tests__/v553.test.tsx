import { describe, expect, it } from "vitest";

/**
 * Version 553 – Nachbesserung zu v552 (Karte „Kombi-Leads“, Kasten „Verteilung nach Wochentagen“): „der Rest“ stand abgeschnitten im Zahlenfeld
 * („der Res“), und am Handy brach „Leads“ mitten im Wort um („Lea ds“). Jetzt: breiteres Feld ohne Pfeile, „Leads“ bricht nie um.
 */
const readCss = async () => (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");

describe("Version 553 – Verteilung nach Wochentagen: Feld und „Leads“ passen", () => {
  it("Zahlenfeld breiter und ohne Pfeile; „Leads“ ohne Umbruch; am Handy passt alles in die Zeile", async () => {
    const css = await readCss();
    expect(css).toContain(".lc .kb-plan-amount{width:86px;");
    expect(css).toContain("appearance:textfield}");
    expect(css).toContain(".lc .kb-plan-amount::-webkit-inner-spin-button,.lc .kb-plan-amount::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}");
    expect(css).toContain(".lc .kb-plan-unit{flex:none;white-space:nowrap;");
    // am Handy: Zeile so breit wie der Kasten, Feld 80 px, „Leads“ weg (steht im Feld als Beschreibung) – sonst wäre „×“ abgeschnitten
    expect(css).toContain("@media (max-width:640px){.lc .kb-plan-switch{margin-left:0}.lc .kb-plan-days li{flex:1 1 100%;min-width:0}.lc .kb-plan-day{flex:1 1 auto;min-width:0}.lc .kb-plan-amount{width:80px}.lc .kb-plan-unit{display:none}}");
    // nur Farben aus dem Thema (bausteine.css nach „Version 444“)
    const block = css.slice(css.indexOf("Version 552 ───"));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
