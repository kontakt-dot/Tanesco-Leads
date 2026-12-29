import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Version 578 – Dashboard (Handy-Bild vom 29.12., 16:30: „Der Umsatz soll unter Firmen und Plattformen stehen“): In der Kachel „Ausgelieferte Leads“ steht
 * unter „an Firmenkunden“ und „an Plattformen“ der Umsatz der Seite – dieselben Beträge wie die Kacheln „Umsatz aus Firmenkunden“ und „Umsatz aus Plattformen“.
 */
describe("Version 578 – Umsatz unter „an Firmenkunden“ und „an Plattformen“", () => {
  it("Oberfläche: je Seite der Umsatz aus derselben Rechnung wie die Umsatz-Kacheln", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('const sideMoney = (amount: number, title: string) => <small className={`db-split-money${amount > 0 ? " is-good" : ""}`} title={title}><em>{currency(amount)}</em> Umsatz</small>;');
    expect(page).toContain('<b>{shippedTo.firms.toLocaleString("de-DE")}</b>{split ? sideMoney(split.companies, ');
    expect(page).toContain('<b>{shippedTo.platforms.toLocaleString("de-DE")}</b>{split ? sideMoney(split.platforms, ');
    // dieselben Beträge wie die Kacheln
    expect(page).toContain('label="Umsatz aus Firmenkunden" hint={REVENUE_HINTS.companies} value={split && sides.firms ? currency(split.companies) : "–"}');
    expect(page).toContain('label="Umsatz aus Plattformen" hint={REVENUE_HINTS.platforms} value={split && sides.platforms ? currency(split.platforms) : "–"}');
  });

  it("Aussehen und Hilfe", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 578 (Handy-Bild vom 29.12., 16:30"));
    expect(block).toContain(".db-split-part small.db-split-money{overflow:visible;");
    expect(block).toContain(".db-split-money.is-good em{color:var(--lt-good)}");
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    expect(read("../shared/help-knowledge.ts")).toContain("Seit Version 578 steht in „Ausgelieferte Leads“ unter „an Firmenkunden“ und „an Plattformen“ auch der Umsatz der Seite");
    expect(helpAnswer("Was zeigt der Graph oben rechts, macht das Sinn?")).toContain("Seit Version 578");
  });
});
