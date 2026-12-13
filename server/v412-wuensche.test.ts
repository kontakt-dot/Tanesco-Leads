import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 412 (Wünsche vom 01.12.):
 *  1. Dashboard: „Stundenverlauf“ nach oben, die Karte „Wo fließen die Leads?“ nach unten.
 *  2. Kundenbereich → Bestellungen: alle Lead-Kategorien der Bestellung – vorher stand nur die erste da.
 *  3. „Personen & Partner“: Zurück-Knopf oben links.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v412.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v412.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 412 – Wünsche vom 01.12.", () => {
  it("Dashboard: Bestellverteilung → Stundenverlauf → Karte → Lead-Puls", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    const at = (id: string) => dashboard.indexOf(`id="${id}"`);
    expect(at("dashboard-bestellverteilung")).toBeGreaterThan(0);
    expect(at("dashboard-stundenverlauf")).toBeGreaterThan(at("dashboard-bestellverteilung"));
    expect(at("dashboard-karte")).toBeGreaterThan(at("dashboard-stundenverlauf"));
    expect(at("dashboard-lead-puls")).toBeGreaterThan(at("dashboard-karte"));
    expect(helpAnswer("Wie lese ich das Dashboard?")).toContain("→ Auslieferungsverteilung → Lead-Verlauf (bis Version 502 „Stundenverlauf“) → Karte „Wo fließen die Leads?“ → Lead-Puls"); // v503: neuer Name, dieselbe Stelle
  });

  it("Kundenbereich → Bestellungen: alle Lead-Kategorien – am Server und in der Tabelle (die Vorschau prüft der Vorschau-Test)", () => {
    const server = read("./customer-area.ts");
    expect(server).toContain("orderCategoryIds(order, config)"); expect(server).toContain("categories: shown");
    const page = read("../client/src/components/CustomerWorkspace.tsx");
    expect(page).toContain("<th>Lead-Kategorien</th>"); expect(page).toContain('order.categories.map((category) => <span key={category.id} className="cw-cat"');
  });

  it("„Personen & Partner“: oben links zurück zur Liste – der Knopf „Kundenliste“ ist weg", () => {
    const people = read("../client/src/components/LivePeopleAdmin.tsx");
    expect(people).toContain('<button type="button" className="pp-back" onClick={() => window.location.assign(`/?page=${listPage}`)}><ArrowLeft aria-hidden="true" />{listPage === "Team" ? "Zurück zum Team" : "Zurück zu den Kunden"}</button>');
    expect(people).not.toContain(">Kundenliste</Button>");
    const css = read("../client/src/bausteine.css");
    expect(css).toContain("html:not(.dark) .pp-back{color:#bc001d}"); expect(css).toContain("html.dark .pp-back{color:#a39bff}");
  });

  it("Team-Texte und Hilfe nennen die Qualitätskontrolle", () => {
    expect(read("../client/src/components/MemberDirectory.tsx")).toContain("Owner, Admins, Vertriebler, Qualitätskontrolle und Agenten – wer bei dir mitarbeitet und Zugang zur Plattform hat."); // v438: Agenten
    expect(helpAnswer("Wo lege ich ein Teammitglied an?")).toContain("Unter „Team“ stehen Owner, Admins und Vertriebler (seit Version 411 auch die Qualitätskontrolle");
  });
});
