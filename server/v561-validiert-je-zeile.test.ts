import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validatedByRow, validatedRowOf } from "./statistics";

/**
 * Version 561 – Bild vom 26.12., 21:09 (Auslieferungen von Wattfox: „Umsatz – (validiert je Kunde)“): „Meine das hier ist leer und was heißt validiert je Kunde?“;
 * 21:08: „Schreib bei PPL Firmenkunden dazu und bei validiert Plattformen“. Jede Zeile einer Plattform zeigt ihr eigenes validiertes Geld. Alle Namen erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (value: string) => new Date(value);

describe("Version 561 – validiertes Geld je Zeile der Auslieferungsverteilung", () => {
  it("jeder validierte Lead gehört zu der Zeile, über die er bei diesem Kunden ankam – nur validierte, nur derselbe Kunde, die letzte Lieferung", () => {
    const accepted = [
      { leadId: 1, buyerName: "Beispiel Fox GmbH", rowKey: "A", at: at("2026-12-20T10:00:00Z") },
      { leadId: 2, buyerName: "Beispiel Fox GmbH", rowKey: "B", at: at("2026-12-20T11:00:00Z") },
      { leadId: 3, buyerName: "beispiel fox gmbh ", rowKey: "A", at: at("2026-12-20T09:00:00Z") }, { leadId: 3, buyerName: "Beispiel Fox GmbH", rowKey: "B", at: at("2026-12-21T09:00:00Z") }, // zweimal angekommen: die letzte zählt
      { leadId: 4, buyerName: "Firma Muster", rowKey: "C", at: at("2026-12-20T10:00:00Z") },
    ];
    const entries = [
      { leadId: 1, buyerName: "Beispiel Fox GmbH", commission: 60, status: "confirmed" },
      { leadId: 2, buyerName: "Beispiel Fox GmbH", commission: 55.55, status: "confirmed" },
      { leadId: 3, buyerName: "Beispiel Fox GmbH", commission: 50, status: "confirmed" },
      { leadId: 1, buyerName: "Anderer Kunde", commission: 99, status: "confirmed" }, // anderer Kunde – gehört zu keiner Zeile von Fox
      { leadId: 5, buyerName: "Beispiel Fox GmbH", commission: 70, status: "confirmed" }, // nicht über die Tabelle angekommen
      { leadId: 2, buyerName: "Beispiel Fox GmbH", commission: 40, status: "open" }, // noch offen
    ];
    expect(Object.fromEntries(validatedByRow(accepted, entries))).toEqual({ A: { amount: 60, leads: 1 }, B: { amount: 105.55, leads: 2 } });
    const rowOf = validatedRowOf(accepted);
    expect(rowOf(3, "BEISPIEL FOX GMBH")).toBe("B"); expect(rowOf(4, "Firma Muster")).toBe("C"); expect(rowOf(9, "Beispiel Fox GmbH")).toBeNull();
  });

  it("Server: die Tabelle bekommt je Zeile „validated“; „… validiert“ einer Zeile zeigt genau ihre Leads", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain('Promise.resolve(computeOrderDistribution(events, { ...options, pick: { key: null, figure: "accepted" } }).picked),');
    expect(routers).toContain("rows: distribution.rows.map((row) => (validated.has(row.key) ? { ...row, validated: validated.get(row.key)! } : row))");
    expect(routers).toContain("&& (!rowOf || rowOf(entry.leadId, entry.buyerName) === input.rowKey))");
  });

  it("Oberfläche: kein „validiert je Kunde“ mehr – jede Zeile ihr Geld; „davon PPL (Firmenkunden)“ und „davon validiert (Plattformen)“", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).not.toContain("validiert je Kunde"); expect(dashboard).not.toContain("PLATFORM_ROW");
    expect(dashboard).toContain('const rowCash = (row: { key: string; validated?: { amount: number; leads: number } | null;');
    expect(dashboard).toContain('onPick: () => openFigure({ rowKey: row.key, figure: "validated", context: rowContext(row) }) });');
    expect(dashboard).toContain('cash={platformKeys.has(group.key) ? rowCash(row) : null} /></tr>; })}');
    expect(dashboard).toContain('["davon PPL (Firmenkunden)", money(cash.ppl)], ["davon validiert (Plattformen)", money(cash.validated), "validated", cash.leads]');
    expect(read("../client/src/demo/validated.ts")).toContain('env.procedures["leadops.orderDeliveryStatistics"] = async (input: Input) => {');
    expect(dashboard).toContain('if (cash.kind === "validated") return [["Umsatz (validiert)", cash.leads ? `${money(cash.amount)} · ${count(cash.leads)} validiert` : money(cash.amount), "validated", cash.leads, true]];'); // Handy wie am Rechner
  });
});
