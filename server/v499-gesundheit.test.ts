import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apiHealthSummary, type ApiHealthRow } from "../shared/api-errors";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 499 – zwei Wünsche vom 13.12.:
 *  - Bild der Karte „Integrationsgesundheit“ mit „Keine aktive API“: „hier sind aktive APIs, nur die werden nicht angezeigt – korrigier das“.
 *    Die Karte zählte nur die alten Partner-Schnittstellen. Jetzt zählt sie dieselben Schnittstellen wie „API-Fehler“ → „API-Gesundheit“.
 *  - Bild der Kontingente („348 noch nachschieben“ in Orange): „mach die Ziffern grün“.
 * Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const row = (key: string, state: ApiHealthRow["state"], active = true, extra: Partial<ApiHealthRow> = {}): ApiHealthRow => ({
  key, kind: "kaeufer", name: `Käufer ${key}`, detail: "Photovoltaik", host: "api.example.test", active, membershipId: 1, state, stateText: `Zustand ${state}`,
  sent: 3, failed: 0, refused: 0, duplicates: 0, rate: 100, lastOkAt: null, lastErrorAt: null, lastError: null, lastCheck: null, ...extra,
});

describe("v499 – Karte „Integrationsgesundheit“ zählt die Schnittstellen der Kunden", () => {
  it("nur eingeschaltete Schnittstellen; Probleme zuerst; „wartet“ ist kein Problem", () => {
    const summary = apiHealthSummary([row("a", "gut"), row("b", "unbekannt"), row("c", "gestoert"), row("d", "warnung"), row("e", "gestoert", false), row("f", "gut")]);
    expect(summary).toMatchObject({ total: 5, good: 2, waiting: 1, shaky: 1, broken: 1 });
    expect(summary.rows.map((item) => item.key)).toEqual(["c", "d", "a", "f", "b"]);
    expect(summary.rows[0]).toEqual({ key: "c", kind: "kaeufer", name: "Käufer c", detail: "Photovoltaik", state: "gestoert", stateText: "Zustand gestoert" });
    expect(apiHealthSummary([])).toEqual({ total: 0, good: 0, waiting: 0, shaky: 0, broken: 0, rows: [] });
    expect(apiHealthSummary([row("x", "gut", false)]).total).toBe(0); // ausgeschaltet zählt nicht
    expect(apiHealthSummary(Array.from({ length: 9 }, (_, index) => row(`k${index}`, "gut"))).rows).toHaveLength(9); // v518: alle (bis v517 höchstens 6)
  });

  it("Server: aus demselben kurz gemerkten Ergebnis wie die Zahl unter „API-Fehler“ – nur für interne Zugänge", () => {
    const server = read("./api-errors.ts"); const routers = read("./routers.ts");
    expect(server).toContain("export async function interfaceHealth(db: Db, tenantId: number): Promise<ApiHealthSummary> { return (await countEntry(db, tenantId)).health; }");
    expect(server).toContain("export async function apiErrorCount(db: Db, tenantId: number): Promise<{ open: number; broken: number }> { return (await countEntry(db, tenantId)).value; }");
    expect(server).toContain("health: apiHealthSummary(overview.health)");
    expect(routers).toContain("interfaceHealth: leadopsProcedure.query(async ({ ctx }) => { const tenant = await requireTenant(ctx.user.id);");
    expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\[[^\]]*"interfaceHealth"/);
  });

  it("Dashboard: die Karte fragt „interfaceHealth“ statt der alten Partner-Schnittstellen", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain("trpc.leadops.interfaceHealth.useQuery(undefined, { retry: false, enabled: overview, refetchInterval: 60_000 });");
    expect(dashboard).not.toContain("listPartnerIntegrations");
    expect(dashboard).toContain('const HEALTH_WORD: Record<ApiHealthState, string> = { gut: "läuft", unbekannt: "wartet", warnung: "prüfen", gestoert: "gestört" };');
    expect(dashboard).toContain('health.warnings === 1 ? "Schnittstelle braucht" : "Schnittstellen brauchen"'); // bis v498: „2 Verbindungen braucht …“
    const preview = read("../client/src/demo/backend.ts");
    expect(preview).toContain('"leadops.interfaceHealth": () => apiHealthSummary(apiErrorOverviewNow(30).health),');
  });

  it("Kontingent: die Zahl „noch nachschieben“ und die Summe oben sind grün", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toMatch(/\.pr-quota-main strong\{[^}]*color:var\(--pr-good\)/);
    expect(css).not.toMatch(/\.pr-quota-main strong\{[^}]*color:var\(--pr-open\)/);
    expect(css).toContain(".pr-stat.is-push.is-open strong{color:var(--pr-good)}");
    expect(css).toContain(".pr-quota{display:grid;gap:12px;padding:14px 16px 15px;border:1px solid var(--lt-line);border-radius:16px;background:var(--lt-tile);box-shadow:inset 3px 0 0 var(--pr-open)}"); // der Strich links bleibt
  });

  it("Hilfe erklärt beides", () => {
    expect(helpAnswer("Warum steht im Dashboard „Keine aktive API“?")).toContain("dieselben Schnittstellen wie „API-Fehler“ → „API-Gesundheit“");
    expect(helpAnswer("Warum ist die Zahl beim Kontingent jetzt grün?")).toContain("„noch nachschieben“ am Kontingent");
  });
});
