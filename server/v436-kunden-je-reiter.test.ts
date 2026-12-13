import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v436 (Wunsch vom 03.12.: „Wenn ich jetzt auf Firmenkunden klicke oder auf Plattformen, dann will ich, dass man auch entsprechend nur Firmenkunden
 * oder Plattformen filtern kann und nicht alle – es macht keinen Sinn, es hängt sich auf“): eigenes Feld „Kunden“ je Reiter; die Übersicht lädt nur in der Übersicht.
 */
const dashboard = readFileSync(new URL("../client/src/components/LiveDashboard.tsx", import.meta.url), "utf8");
const picker = readFileSync(new URL("../client/src/components/CustomerMultiSelect.tsx", import.meta.url), "utf8");

describe("v436 – Kunden-Filter je Reiter", () => {
  it("Reiter „Firmenkunden“ und „Plattformen“: eigenes Feld nur mit den Kunden der Seite, eigene gemerkte Wahl", () => {
    expect(dashboard).toContain('{tab === "firmenkunden" ? <CustomerSideSelect kind="firma" customers={customerChoices} value={firmPick} onChange={setFirmPick}');
    expect(dashboard).toContain(': tab === "statistik" ? <CustomerSideSelect kind="plattform" customers={customerChoices} value={platformPick} onChange={setPlatformPick}');
    expect(dashboard).toContain('const FIRM_PICK_KEY = "tanesco.dashboard-customers.firmenkunden"; const PLATFORM_PICK_KEY = "tanesco.dashboard-customers.plattformen";');
    expect(dashboard).toContain("<CompanyCustomers range={range} categoryIds={scopeIds} customers={firmScope} ready={firmsReady"); // seit v445: „&& suppliersReady“ und die Lieferanten dahinter
    expect(dashboard).toContain("customers: platformScope, suppliers }), [range, basis, scopeIds, platformScope, suppliers]);"); // seit v445 mit den Lieferanten
    expect(dashboard).not.toContain("Im Filter „Kunden“ ist kein Firmenkunde gewählt"); // den Hinweis braucht es nicht mehr
    expect(picker).toContain("export function CustomerSideSelect({ kind, customers, value, onChange, className, loading = false }");
    expect(dashboard).toContain('if (tab === "firmenkunden") setFirmPick([]); else if (tab === "statistik") setPlatformPick([]); else setCustomerPick(null);'); // „Zurücksetzen“ je Reiter
  });

  it("die Zahlen der Übersicht laden nur in der Übersicht – in den anderen Reitern rechnet nichts davon mit", () => {
    expect(dashboard).toContain('const overview = tab === "uebersicht";');
    expect(dashboard).toContain("ready={overview && filtersReady}"); expect(readFileSync(new URL("../client/src/components/LeadTimeline.tsx", import.meta.url), "utf8")).toContain("enabled: valid && ready,"); // v503: der Lead-Verlauf lädt nur in der Übersicht
    for (const query of ["dashboard", "statistics", "deliverySeries", "orderDeliveryStatistics", "revenueSplit"]) {
      const at = dashboard.indexOf(`trpc.leadops.${query}.useQuery(`); expect(at, query).toBeGreaterThan(0);
      const line = dashboard.slice(at, dashboard.indexOf("\n", at)); expect(line, query).toContain("enabled: overview && ");
    }
    expect(dashboard).toContain("trpc.leadops.interfaceHealth.useQuery(undefined, { retry: false, enabled: overview, "); // v499: dieselben Schnittstellen wie unter „API-Fehler“
  });

  it("Hilfe erklärt es", () => {
    const answer = helpAnswer("Wie filtere ich im Reiter Plattformen nur eine Plattform?");
    expect(answer).toContain("Seit Version 436 hat jeder Reiter sein eigenes Feld „Kunden“");
  });
});
