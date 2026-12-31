import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { trendLabel } from "../client/src/components/LiveDashboard";

/**
 * Version 570
 * - Frage vom 28.12., 17:01: „Was zeigt der Graph oben rechts – macht das Sinn?“ – 17:03: „mach den Graphen sinnvoller“.
 * - Bild vom 28.12., 17:05: „design diesen Bereich generell um – Plattformen Around und Wattfox sollen bei Umsatz aus Plattformen reinkommen und Wärmekraft
 *   bei Firmenkunden; was links kommt, kannst du episch umdesignen – professionell, sinnvoll, modern“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 570 – Kennzahlen oben im Dashboard", () => {
  it("der Verlauf: gestrichelt der Durchschnitt, am stärksten Punkt die Zahl, beim Drüberfahren Zeit und Anzahl je Punkt; ein Punkt allein ist kein Verlauf", () => {
    const graph = read("../client/src/components/LineGraph.tsx");
    for (const part of ["export function TrendSpark({ values, labels, title, average, className = \"\"",
      'if (values.length < 2 || !values.some((value) => value > 0)) return null; // ein einzelner Punkt ist kein Verlauf',
      '<line className="lg-trend-avg" x1="0" x2={W} y1={fixed(avgY)} y2={fixed(avgY)} vectorEffect="non-scaling-stroke" />',
      '<b className={`lg-trend-peak${beside(peak)}`}', '<span className={`lg-trend-tip${side(hover)}`} style={{ left: left(hover) }} role="status">{labels[hover] ?? ""}: <b>{format(values[hover])}</b></span>',
      'role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setHover(null)}']) expect(graph, part).toContain(part);
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain('<TrendSpark values={hours} labels={sparkLabels} title={sparkTitle} average={sparkAverage} className="db-spark" />');
    expect(board).toContain('<span className="db-trend-axis" aria-hidden="true"><span>{sparkEnds[0]}</span><span className="db-trend-avg">{sparkAverageText}</span><span>{sparkEnds[1]}</span></span>');
    expect(board).toContain('const toTimeline = () => document.getElementById("dashboard-stundenverlauf")?.scrollIntoView({ behavior: "smooth", block: "start" });');
    expect(board).toContain('foot={<>{trend}{deliveredSplit}</>}');
  });

  it("Zeitpunkte: Stunde, Tag (Wochentag und Datum, unten kurz) und Monat", () => {
    expect(trendLabel("09", "hour", false)).toBe("9 Uhr"); expect(trendLabel("00", "hour", true)).toBe("0 Uhr");
    expect(trendLabel("2026-12-14", "day", true)).toBe("14.12."); expect(trendLabel("2026-12-14", "day", false)).toBe("Mo., 14.12.");
    expect(trendLabel("2026-12", "month", false)).toBe("Dez. 2026"); expect(trendLabel("2026-11", "month", true)).toBe("Nov. 26");
  });

  it("die Kunden stehen in ihren Umsatz-Kacheln – Firmenkunden nach Umsatz, Plattformen nach Leads; in „Ausgelieferte Leads“ bleibt die Aufteilung mit „angekommen“", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    for (const part of ['foot={sides.firms ? moneyList(firmLines, "firms", "Umsatz je Firmenkunde") : null}', 'foot={sides.platforms ? moneyList(platformLines, "platforms", "Geld je Plattform") : null}',
      '.sort((a, b) => b.amount - a.amount || b.leads - a.leads || a.name.localeCompare(b.name, "de"));', 'return out.sort((a, b) => b.leads - a.leads || b.amount - a.amount || a.name.localeCompare(b.name, "de"));',
      '<span className="db-cust-name">{row.name}</span>', '<b className="db-cust-money">{currency(row.amount)}</b></span>' /* v581 */, '>Geld für Leads aus früheren Zeiträumen</span>' /* v581: eigenes Feld */,
      '{paid.confirmedLeads.toLocaleString("de-DE")} validiert</button> : "noch nichts validiert"}{paid.openLeads ? <><span className="db-whom-sep" aria-hidden="true"> · </span><span className="db-cust-open">{paid.openLeads.toLocaleString("de-DE")} offen</span></> : null',
      /* v573 (Wunsch vom 28.12., 19:33): die Zeile „… beim Käufer angekommen · Dubletten · abgelehnt“ für alle ist weg – je Käufer in seiner Zeile */]) expect(board, part).toContain(part);
    expect(board).not.toContain("beim Käufer angekommen{duplicatesOf(arrivedTotals)"); expect(board).not.toContain("{arrival}");
    expect(board).not.toContain('<small className="db-split-who">'); expect(board).not.toContain("function MoneyRows("); expect(board).not.toContain("onlyName(");
  });

  it("Gestaltung: nur Farben aus dem Design, keine grauen oder rosa Flächen", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 570"));
    expect(block.length).toBeGreaterThan(500); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|var\(--lt-chip\)|pink|rosa/i);
    for (const rule of [".db-rail .db-stat .db-trend .db-spark.lg-spark{position:relative;right:auto;top:auto;width:100%;max-width:none;height:84px;pointer-events:auto}",
      ".lg-trend .lg-trend-avg{stroke:var(--lt-faint);stroke-width:1.5;stroke-dasharray:5 5}",
      '.db-cust-row{position:relative;display:grid;grid-template-columns:30px minmax(0,1fr) auto;grid-template-areas:"mono name money" "mono leads paid" ". arrived arrived";',
      ".db-split .db-arrival>b{font-weight:800;color:var(--lt-good)}" /* v573 überschreibt die Anordnung der Kunden-Zeile (erst Kunde, dann Umsatz) – die Zeile oben bleibt im Block 570 */]) expect(block, rule).toContain(rule);
  });

  it("Hilfe kennt die neue Aufteilung", () => {
    expect(helpAnswer("Was zeigt der Graph oben rechts?")).toContain("Seit Version 570");
    expect(helpAnswer("Was bedeutet die gestrichelte Linie im Verlauf?")).toContain("Gestrichelt der Durchschnitt");
    expect(helpAnswer("Warum steht Wattfox jetzt bei Umsatz aus Plattformen?")).toContain("„Umsatz aus Plattformen“: je Plattform eine Zeile");
    expect(helpAnswer("Was heißt Geld für Leads aus früheren Zeiträumen?")).toContain("Leads von früher bezahlt");
  });
});
