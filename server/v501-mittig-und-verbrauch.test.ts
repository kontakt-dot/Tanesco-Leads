import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 501 – zwei Wünsche vom 13.12., 22:09:
 *  - Dashboard: „die rechten Zeilen, da wo nicht ausgeliefert, Storno und sowas steht – Umsatz – diese Zahlen auch mittig“.
 *  - Gespräche: „bei Dialer und Anbindungen möchte ich, dass du den Verbrauch und den Speicher in ein eigenes Menü packst“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v501 – Dashboard: alle Zahlen-Spalten mittig", () => {
  it("Kopf und Zellen von Dublette, Abgelehnt, Storno und Umsatz tragen „db-center“ – wie „Ausgeliefert“", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('<th key={figure.key} className={`num db-center${startsGroup(index) ? " db-g-start" : ""}`}>');
    const cells = dashboard.slice(dashboard.indexOf("function OrderFigureCells("), dashboard.indexOf("/** Dieselben Zahlen als Paare"));
    expect(cells.match(/<td className="num db-center/g)).toHaveLength(6); // v527: dazu „Kontingent“ (num db-center db-g-start db-quota-cell)
    expect(cells).not.toMatch(/<td className="num( db-g-start)?">/);
    expect(cells).toContain('<td className="num db-center" data-label={labels ? "Umsatz" : undefined}>{cash ? <CashCell cash={cash} money={money} /> : money(row.revenue)}</td>'); // v581: Beschriftung im Band // v559: mit PPL / validiert
    expect(read("../client/src/bausteine.css")).toContain(".db .db-orders td.num.db-center{text-align:center}");
  });
});

describe("v501 – „Dialer & Bewertung“ → eigener Punkt „Verbrauch & Speicher“", () => {
  const page = read("../client/src/components/CallQaWorkspace.tsx"); const panel = read("../client/src/components/UsageStorage.tsx"); const storage = read("../client/src/components/DatabaseStorage.tsx");
  it("eigener Punkt in der Leiste, auch über die Adresse erreichbar; nicht mehr über jedem Abschnitt", () => {
    expect(page).toContain('const USAGE_AREA = "Verbrauch & Speicher";');
    expect(page).toContain('["testen", FlaskConical, "Ausprobieren"], ["verbrauch", Activity, USAGE_AREA]];');
    expect(page).toContain('params.get("bereich") === USAGE_AREA ? "verbrauch" : params.get("bereich") === IMPORT_AREA ? "aufnahmen" : null'); // v524: auch „Aufnahmen testen“
    expect(page).toContain('else if (next === "verbrauch") params.set("bereich", USAGE_AREA);');
    expect(page).toContain("verbrauch: usage.text,"); expect(page).toContain('verbrauch: usage.warn ? "is-warn" : ""');
    expect(page).toContain('{tab === "verbrauch" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">');
    expect(page).not.toContain("gs-usage\""); expect(page).not.toContain("StorageChip");
    expect(page).toContain('{((tab !== "abweichungen" && tab !== "verbrauch") || dirty) && <div className={`gs-savebar'); // nichts zu speichern
  });
  it("Inhalt: KI bei Gesprächen heute (Fenster „KI-Verbrauch“ über „Verlauf und Obergrenze“) und der Speicher wie im Fenster", () => {
    expect(panel).toContain('<h3 id="gs-usage-ai">KI bei Gesprächen heute</h3>'); expect(panel).toContain("{open && <AiUsageDialog onClose={() => setOpen(false)} />}");
    expect(panel).toContain('<h3 id="gs-usage-db">Speicher der Datenbank</h3>'); expect(panel).toContain("<StorageDetails />");
    expect(panel).toContain('<div className="gs-usage-grid fx-scope">');
    expect(storage).toContain("export function StorageDetails() {"); expect(storage).not.toContain("export default function StorageChip");
    expect(storage).toContain('<DialogContent className="fx-scope db-storage-dialog">');
  });
  it("Aussehen: zwei Karten nebeneinander, schmal untereinander – Farben der Oberfläche", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".gq-settings .gs-usage-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}");
    expect(css).toContain("@media (max-width:1100px){.gq-settings .gs-usage-grid{grid-template-columns:minmax(0,1fr)}}");
    expect(css).toContain(".gq-settings .gs-usage-meter b{display:block;height:100%;border-radius:inherit;background:var(--gl-accent)}");
  });
  it("die Hilfe nennt den neuen Punkt", () => {
    expect(helpAnswer("Wo sehe ich den Speicher der Datenbank?")).toContain("links der Punkt „Verbrauch & Speicher“");
    expect(helpAnswer("Was kostet die KI bei den Gesprächen?")).toContain("„Verlauf und Obergrenze“ öffnet das Fenster „KI-Verbrauch“");
  });
});
