/**
 * v518 – Wunsch vom 16.12. (14:56, mit Bild der Karte „Integrationsgesundheit“): „Ich will, dass wir hier alle API-Schnittstellen sehen.“
 * Bis v517 standen in der Karte höchstens 4 Schnittstellen (der Server lieferte höchstens 6), dann „und … weitere“.
 * Alle Namen hier sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apiHealthSummary, type ApiHealthRow } from "../shared/api-errors";
import { HELP_TOPICS } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const row = (key: string, state: ApiHealthRow["state"]): ApiHealthRow => ({
  key, kind: "kaeufer", name: `Käufer ${key}`, detail: "Photovoltaik", host: "api.example.test", active: true, membershipId: 1, state, stateText: `Zustand ${state}`,
  sent: 3, failed: 0, refused: 0, duplicates: 0, rate: 100, lastOkAt: null, lastErrorAt: null, lastError: null, lastCheck: null,
});

describe("v518 Karte „Integrationsgesundheit“ zeigt alle Schnittstellen", () => {
  it("der Server liefert alle eingeschalteten Schnittstellen – Probleme weiter zuerst", () => {
    const many = [...Array.from({ length: 11 }, (_, index) => row(`k${index}`, "gut")), row("kaputt", "gestoert")];
    const summary = apiHealthSummary(many);
    expect(summary.total).toBe(12); expect(summary.rows).toHaveLength(12);
    expect(summary.rows[0].key).toBe("kaputt");
    expect(apiHealthSummary(many, 3).rows).toHaveLength(3); // eine Grenze geht weiter, wenn man sie ausdrücklich angibt
  });

  it("die Karte zeigt jede Zeile – bei sehr vielen scrollt nur die Liste", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("rows: data.rows.map((row) => ({ id: row.key,");
    expect(dashboard).not.toContain("data.rows.slice(0, 4)");
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db-apis{max-height:344px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding-right:2px}");
  });

  it("Hilfe erklärt es", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "integrationsgesundheit-499")!;
    expect(topic.answer).toContain("Seit Version 518 stehen alle eingeschalteten Schnittstellen in der Liste");
  });
});
