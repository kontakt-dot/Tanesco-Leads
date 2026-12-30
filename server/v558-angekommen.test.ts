import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Version 558 – Wunsch vom 26.12., 16:03: „Ich will auch, dass der Ladebalken bei Around und bei Wattfox weg ist. Hast du einen anderen Vorschlag,
 * was wir stattdessen platzieren können?“ – 16:08: „Nimm A – Angekommen: wie viele Leads die Plattform wirklich angenommen hat (ohne Absagen und Dubletten).“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 558 – „… % angekommen“ statt der Linie unter dem Kunden", () => {
  it("keine Linie mehr in „Ausgelieferte Leads“ – dafür „angekommen“, gerechnet wie in der Auslieferungsverteilung", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).not.toContain('<span className="db-whom-line"');
    expect(dashboard).toContain("const group = orderGroups.find((entry) => entry.key === buyerGroupKey(name)); if (!group) return null;");
    expect(dashboard).toContain("const sent = sentOf(group.totals); if (sent <= 0) return null;");
    expect(dashboard).toContain("<b>{rate(group.totals.accepted, sent)}</b> angekommen"); // v573: danach je Käufer „· N Dubletten · N abgelehnt“ (klickbar)
    expect(dashboard).toContain(": null}{arrived}</span> : null}\n      </li>"); // v581: zusammen mit validiert/offen; v570: in der Kunden-Zeile der Umsatz-Kachel
  });
  it("beim Drüberfahren: wie viele von wie vielen, und was nicht genommen wurde (Dubletten, Absagen)", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("title={`Angekommen: ${count(group.totals.accepted)} von ${count(sent)}${notTaken ? ` – nicht genommen: ${notTaken}` : \"\"}`}");
  });
  it("Gestaltung: eigene Zeile unter den Sparten, nur Farben der Bausteine", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 558 ─"));
    expect(block).toContain(".db-whom-arrived{grid-column:2/-1;grid-row:3;"); expect(block).toContain("color:var(--lt-good)");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
