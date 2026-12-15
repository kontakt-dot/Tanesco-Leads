import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * v514 – Nachtrag zu v513 (Bild vom Handy am 15.12.): Im Kasten „Du entscheidest anders als die KI“ stand beim langen Grund
 * „Zustimmung zum Anruf falsch erkannt“ die Marke „Vorschlag“ zerbrochen („Vorsc / hlag“). Sie bleibt jetzt ganz und schrumpft nicht.
 */
const css = readFileSync(new URL("../client/src/gespraeche.css", import.meta.url), "utf8");

describe("v514 – „Vorschlag“ im Kasten bleibt ganz", () => {
  it("die Marke bricht nicht um und schrumpft nicht – der Text des Grundes darf umbrechen", () => {
    const rule = /\.ka-suggest-tag\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("white-space:nowrap"); expect(rule).toContain("flex:none");
    expect(css).toContain(".ka-chip.is-on .ka-suggest-tag{border-color:currentColor;color:inherit}"); // Farben wie bisher
  });
});
