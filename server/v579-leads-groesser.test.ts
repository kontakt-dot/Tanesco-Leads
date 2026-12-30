import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Version 579 – Dashboard (Handy-Bild vom 29.12., 21:38: „Ich will, dass auch hier die gelieferten Leads größer sind, damit ich direkt und besser lesen kann,
 * welche Leads ich wohin geliefert habe“): In „Umsatz aus Firmenkunden“ und „Umsatz aus Plattformen“ steht je Kunde die Zahl der Leads so groß wie sein Umsatz.
 */
describe("Version 579 – gelieferte Leads je Kunde größer", () => {
  it("Aussehen: Zahl so groß wie der Umsatz (16 px, am Handy 18 px), Kategorien größer – nur Variablen", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 579 (Handy-Bild vom 29.12., 21:38"));
    expect(block).toContain(".db-cust-row .db-cust-leads>b{font-size:16px;font-weight:800;color:var(--lt-ink)}");
    expect(block).toContain(".db-cust-row .db-cust-leads .db-whom-chip{font-size:13px;font-weight:750;color:var(--lt-ink-2)}");
    expect(block).toMatch(/@media \(max-width:760px\)\{\s*\.db-cust-row \.db-cust-leads\{font-size:15\.5px\}\s*\.db-cust-row \.db-cust-leads>b\{font-size:18px\}/);
    // so groß wie der Umsatz daneben (v573: 16 px, am Handy 18 px)
    expect(css).toContain(".db-cust-money{justify-self:start;text-align:left;font-size:16px}");
    expect(css).toMatch(/\.db-cust-row\{grid-template-columns:36px minmax\(0,1fr\);grid-template-areas:"mono name" "mono money" "mono leads" "mono paid" "mono arrived"\}\s*\.db-cust-money\{font-size:18px\}/);
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
  });

  it("Inhalt unverändert: „76 Leads“ mit den Kategorien dahinter; Hilfe", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('<span className="db-cust-figs"><span className="db-cust-leads">{row.leads ? <><b>{row.leads.toLocaleString("de-DE")}</b> <span className="db-cust-word">{row.leads === 1 ? "Lead" : "Leads"}</span></> : <span className="db-cust-earlier">Geld für Leads aus früheren Zeiträumen</span>}</span><b className="db-cust-money">{currency(row.amount)}</b></span>'); // v581: neu gestaltet, die Zahl bleibt <b> in .db-cust-leads
    expect(helpAnswer("Was zeigt der Graph oben rechts, macht das Sinn?")).toContain("Seit Version 579 stehen in diesen beiden Kacheln die gelieferten Leads je Kunde größer");
  });
});
