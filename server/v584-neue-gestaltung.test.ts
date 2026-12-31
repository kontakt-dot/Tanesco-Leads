import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER_FIGURE_GROUPS } from "../client/src/components/LiveDashboard";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 584 – Neue Gestaltung (Bilder und Wünsche vom 31.12.):
 *  - 15:23 Umsatz-Kacheln: „besser lesbar, besser strukturiert, besser voneinander getrennt … nach dem PV ist ein Punkt, das irritiert … Größen homogen“
 *  - 15:26 Auslieferungsverteilung: „neu designen – übersichtlich, professionell, modern, maximal benutzerfreundlich“
 *  - 15:31 „Schieb auch hier generell das Kontingent ganz nach rechts als rechten Parameter“
 *  - 15:34 27-Zoll-Bildschirm: „links und rechts noch sehr viel Platz … möglichst viel von den Seiten nutzen“
 *  - 15:38 Karte von WattFox: „homogen … eine einheitliche Schriftgröße“
 */
describe("Version 584 – Kontingent ganz rechts", () => {
  it("die Blöcke: angekommen · nicht genommen · Rückmeldung und Geld · Kontingent", () => {
    expect(ORDER_FIGURE_GROUPS.map((group) => group.label)).toEqual(["Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent"]);
  });
  it("die Spalten und die Zellen in derselben Reihenfolge – das Kontingent nach dem Umsatz", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    const figures = page.slice(page.indexOf("const ORDER_FIGURES:"), page.indexOf("const startsGroup"));
    expect(Array.from(figures.matchAll(/\{ key: "(\w+)", group:/g)).map((match) => match[1])).toEqual(["accepted", "duplicates", "refused", "storno", "revenue", "quota"]);
    const cells = page.slice(page.indexOf("function OrderFigureCells("), page.indexOf("type CashView"));
    const labels = Array.from(cells.matchAll(/data-label=\{labels \? "([^"]+)"/g)).map((match) => match[1]);
    expect(labels).toEqual(["Beim Käufer angekommen", "Dubletten", "Abgelehnt", "Storno", "Umsatz", "Kontingent diese Woche"]);
    expect(cells.indexOf("db-quota-cell")).toBeGreaterThan(cells.indexOf('data-label={labels ? "Umsatz"'));
  });
});

describe("Version 584 – Umsatz-Kacheln: Stücke statt Punkte", () => {
  it("„… % angekommen“ ist ein Stück; „offen“ ein eigenes; die Punkte bleiben nur für Vorleser und Kopieren", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('<span className="db-whom-ok"');
    expect(page).toContain('<span className="db-cust-open">{paid.openLeads.toLocaleString("de-DE")} offen</span>');
    expect(page).not.toContain('` · ${paid.openLeads.toLocaleString("de-DE")} offen`');
  });
});

describe("Version 584 – Größen und Breite (nur Farben aus dem Schema)", () => {
  const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 584 ───"));
  it("breite Bildschirme: ab 1700 px wächst die Seite mit dem Fenster", () => {
    expect(block).toContain("@media (min-width:1700px){.content-area{max-width:min(2400px,100%);");
  });
  it("Kunden-Zeilen: Leads und Umsatz gleich groß, Stücke ohne Punkte", () => {
    expect(block).toContain(".db-cust-row .db-cust-leads>b{font-size:17px;font-weight:800}");
    expect(block).toContain(".db-cust-row .db-cust-money{flex:none;font-size:17px;font-weight:800}");
    expect(block).toContain(".db-cust-row .db-cust-meta .db-whom-sep{display:none}");
  });
  it("Auslieferungsverteilung und Karten der Plattformen in einer Größenreihe", () => {
    expect(block).toContain(".db .db-orders tr.db-group-head td.num b,");
    expect(block).toContain(".pr-card .pr-stat strong,.pr-card .pr-week-value strong{font-size:22px;font-weight:760}");
    expect(block).toContain(".pr-card section.pr-quota .pr-quota-steps dd,.pr-card section.pr-quota .pr-quota-steps small b{font-size:16px}"); // alle Zahlen der Zeile gleich groß (wie seit v524)
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("mittlere Breiten (Laptop): die Tabelle passt ohne Querscrollen – zweizeilige Überschriften, weniger Innenabstand, kürzere Namen", () => {
    const middle = block.slice(block.indexOf("@media (min-width:761px) and (max-width:1799px){"));
    expect(middle.length).toBeGreaterThan(60);
    for (const rule of [".db .db-orders .db-gh>span{display:flex;flex-wrap:wrap;align-items:flex-end;align-content:flex-end;justify-content:center;min-height:2.5em;white-space:normal;line-height:1.25}",
      ".db .db-orders thead th.db-th-top>.db-th{align-items:flex-end;min-height:2.5em;line-height:1.25}",
      ".db .db-orders tfoot.db-total-band td[data-label]::before{display:flex;flex-direction:column;justify-content:flex-end;min-height:2.4em;white-space:normal}",
      ".db .db-orders th,.db .db-orders td{padding-left:9px;padding-right:9px}", ".db .db-orders .db-supplier{max-width:150px}", ".db .db-orders td.db-col-order .db-order-name{max-width:150px}"]) expect(middle, rule).toContain(rule);
  });
  it("ohne Leads im Zeitraum: „Geld für Leads aus früheren Zeiträumen“ in einer eigenen Zeile unter dem Betrag", () => {
    expect(block).toContain(".db-cust-row .db-cust-figs:has(.db-cust-earlier){flex-wrap:wrap;row-gap:3px}");
    expect(block).toContain(".db-cust-row .db-cust-figs:has(.db-cust-earlier) .db-cust-money{order:1;margin-left:auto}");
    expect(block).toContain(".db-cust-row .db-cust-figs:has(.db-cust-earlier) .db-cust-leads{order:2;flex:1 0 100%}");
  });
  it("Karte der Plattform: „ändern“ und „Neuer Wochenstand“ in derselben Größe", () => {
    expect(block).toContain(".pr-card .pr-week-actions>button,.pr-card .pr-week-edit{font-size:13px}");
    expect(block).not.toContain("flux-button");
  });
});

describe("Version 584 – Handy: das Kontingent zuletzt (wie die Spalte ganz rechts am Rechner)", () => {
  it("Gesamt, Kunde und Auslieferung: erst die drei Kästchen, dann der Umsatz, dann das Kontingent", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    const total = page.slice(page.indexOf("function OrderTotalCard("), page.indexOf("function MobileQuota("));
    expect(total.indexOf("<MobileChips figures={totals}")).toBeLessThan(total.indexOf("<MobileCash cash={cash}"));
    expect(total.indexOf("<MobileCash cash={cash}")).toBeLessThan(total.indexOf("<MobileQuota quota={quota} />"));
    expect(page).toContain('<MobileCash cash={cashOf(group.buyerName, group.totals.revenue)} money={money} />{headQuota ? <MobileQuota quota={headQuota} /> : null');
    expect(page).toContain('money={money} /> : null}{several && rowQuotaView ? <MobileQuota quota={rowQuotaView} /> : null');
  });
});
