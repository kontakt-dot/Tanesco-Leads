/**
 * v534 – Wunsch vom 21.12., 19:36 (Bild der Kachel „Ausgelieferte Leads“: „Wärmekraft Heizsysteme GmbH 56 Leads 56 WP · Around Home GmbH 404 Leads 331 PV · 73 WP …“):
 * „mach hier diese Darstellung moderner, professioneller, epischer“. Je Kunde eine eigene Zeile mit Kürzel-Schild, Zahl und Anteil, Sparten als Schilder in ihrer
 * Farbe und einer feinen Linie. Text und Reihenfolge (Name · Zahl · Sparten) bleiben, damit Vorleser und Kopieren dasselbe bekommen.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 534 – Kunden in der Kachel „Ausgelieferte Leads“", () => {
  it("Zeile je Kunde: Kürzel-Schild und Anteil kommen aus der Gestaltung, der Text bleibt Name · Zahl · Sparten", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    // v570: die Zeilen stehen jetzt in den Umsatz-Kacheln – Kürzel-Schild aus der Gestaltung, Name, Geld, darunter Leads mit Sparten
    expect(page).toContain('<li key={row.name} className={`db-cust-row is-${side}`} data-mono={whomMono(row.name)} title={`${row.name}: ${leadsWord(row.leads)} · ${currency(row.amount)}`}>'); // v581
    expect(page).toContain('<span className="db-cust-leads">{row.leads ? <><b>{row.leads.toLocaleString("de-DE")}</b> <span className="db-cust-word">{row.leads === 1 ? "Lead" : "Leads"}</span></> :'); expect(page).toContain("{row.leads ? whomCategories(row.byCategory) : null}"); // v581: Leads groß, die Kategorien in eigener Zeile
    // v558 (Wunsch vom 26.12.: „Ladebalken bei Around und bei Wattfox weg“): statt der Linie „… % angekommen“
    expect(page).not.toContain('<span className="db-whom-line"'); expect(page).toContain("const arrived = whomArrived(row.name);"); // v581 (vorher {whomArrived(row.name)}); v570: „angekommen“ in eigener Zeile der Kunden-Zeile
    // Sparten als Schilder in ihrer Farbe, mit Zeichen – der Punkt dazwischen bleibt im Text
    expect(page).toContain('<span className="db-whom-chip" data-emoji={category ? categoryEmoji(category) || undefined : undefined} style={category ? ({ "--c": categoryColor(category) } as CSSProperties) : undefined}>');
    expect(page).toContain('{index ? <span className="db-whom-sep" aria-hidden="true">{"\\u00a0· "}</span> : null}');
    expect(page).not.toContain("const whomShare ="); // v570: der Anteil je Kunde (bis v569 beim Drüberfahren) entfällt – die Kunden stehen in ihren Umsatz-Kacheln
  });

  it("Gestaltung: nur Farben aus dem Schema; seit Version 535 flach und schmal (zwei kurze Zeilen je Kunde)", () => {
    const css = read("../client/src/bausteine.css"); const part = css.slice(css.indexOf("/* Version 534"));
    expect(part.length).toBeGreaterThan(500); expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(part).toContain('grid-template-areas:"mono name fig" "mono cats fig"'); // v535: statt Kästen mit vier Zeilen
    expect(part).not.toContain('"cats cats" "line line"');
    expect(part).toContain(".db-whom-row::before{content:attr(data-mono);"); expect(part).not.toContain("content:attr(data-share)"); // v542 (Wunsch vom 22.12., 15:14): keine Prozentanzeige mehr unter der Zahl
    expect(part).toContain(".db-whom-sep{display:none}");
  });
});
