import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Version 401 – Leads-Seite: Die gewählte Kachel der Leiste („Leads gesamt“ usw.) ist nicht mehr rot gefüllt (Wunsch 30.11.:
 * „entfern den Hintergrund, die Farbe Rot“). Sie ist weiß wie die anderen Kacheln – gewählt erkennt man an der roten Zahl und
 * dem roten Balken unten. Grau (störte am 28.11.) kommt auch nicht zurück. Im dunklen Design bleibt die lila Tönung.
 */
const css = readFileSync(new URL("../client/src/bausteine.css", import.meta.url), "utf8");
const plain = css.replace(/\/\*[\s\S]*?\*\//g, ""); // ohne Kommentare – sonst hängt der Kommentar am Selektor
const rulesFor = (selector: string) => Array.from(plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)).filter((match) => match[1].replace(/\s+/g, " ").trim() === selector).map((match) => match[2]);

describe("Version 401 – gewählte Leads-Kachel ohne rote Füllung", () => {
  it("hell: weiß (keine Füllung, nicht grau, nicht rot), Zahl und Balken in Tanesco-Rot; keine weiße Schrift mehr", () => {
    const light = rulesFor("html:not(.dark) .lo-tile.is-active");
    expect(light.at(-1)).toBe("background:transparent"); // die letzte Regel gilt
    expect(light.some((body) => body.includes("var(--ph-bg)"))).toBe(false);
    expect(rulesFor("html:not(.dark) .lo-tile.is-active:hover").at(-1)).toBe("background:var(--lt-hover)");
    for (const selector of ["html:not(.dark) .lo-tile.is-active strong", "html:not(.dark) .lo-tile.is-active .lo-label", "html:not(.dark) .lo-tile.is-active::after"]) expect(rulesFor(selector)).toEqual([]);
    // gewählt: rote Zahl, roter Balken unten – aus den Grundregeln der Leiste (hell ist der Akzent Tanesco-Rot)
    expect(rulesFor(".lo-tile.is-active strong")).toContain("color:var(--lt-accent)");
    expect(rulesFor(".lo-tile.is-active::after")[0]).toContain("background:var(--lt-accent-strong)");
    expect(css).toMatch(/html:not\(\.dark\) \.live-leads-workspace,html:not\(\.dark\) \.fx-scope\{[^}]*--lt-accent:#bc001d;--lt-accent-strong:#bc001d;/);
  });

  it("dunkel bleibt die lila Tönung der gewählten Kachel", () => {
    expect(rulesFor(".lo-tile.is-active")).toContain("background:var(--lt-tile-on)");
    expect(css).toMatch(/--lt-tile-on:rgba\(130,120,255,\.12\)/);
  });
});
