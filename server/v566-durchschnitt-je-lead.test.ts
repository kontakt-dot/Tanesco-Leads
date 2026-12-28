import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 566 – Dashboard, Kachel „Gesamtumsatz“ (Bild vom 28.12., 15:28):
 * „hier soll stehen der Unterschied Durchschnitt pro Plattform und Durchschnitt pro Firmenkunde, nicht gesamt zusammen“ – „Gesamtumsatz soll aber bleiben“.
 */
const dashboard = readFileSync(new URL("../client/src/components/LiveDashboard.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../client/src/bausteine.css", import.meta.url), "utf8");

describe("Version 566 – Gesamtumsatz: Durchschnitt je Lead getrennt für Firmenkunden und Plattformen", () => {
  it("die Kachel rechnet je Seite mit ihren eigenen Leads – der Durchschnitt über alle ist weg, der Gesamtumsatz bleibt die Zahl oben", () => {
    expect(dashboard).not.toContain("je ausgeliefertem Lead`");
    expect(dashboard).toContain("Ø ${currency(split.companies / split.companyLeads)} je Lead an Firmenkunden");
    expect(dashboard).toContain("Ø ${currency(split.platforms / split.platformDelivered)} je Lead an Plattformen");
    expect(dashboard).toContain("\"Plattformen: noch nichts validiert\"");
    expect(dashboard).toMatch(/label="Gesamtumsatz" hint=\{REVENUE_HINTS\.total\} value=\{split \? currency\(split\.total\) : "–"\} note=\{totalNote\}/);
    // nur die Seiten, die oben bei „Kunden“ gewählt sind
    expect(dashboard).toContain("sides.firms && split.companyLeads ?"); expect(dashboard).toContain("sides.platforms && split.platformDelivered ?");
  });

  it("Stil nur mit Farben des Themas (Punkt in der Farbe der Seite)", () => {
    const block = css.slice(css.indexOf("/* Version 566"));
    expect(block).toContain(".db-avg-split{"); expect(block).toContain(".db-avg.is-platforms::before{");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("Hilfe: Durchschnitt je Lead – getrennt, mit Rechenweg", () => {
    expect(helpAnswer("Was bedeutet der Durchschnitt je Lead unter dem Gesamtumsatz?")).toContain("Seit Version 566");
    expect(helpAnswer("Wie wird der Schnitt pro Lead bei Plattformen gerechnet?")).toContain("validierte Leads");
    expect(helpAnswer("Was ist ein Firmenkunde?")).not.toContain("Version 566");
  });
});
