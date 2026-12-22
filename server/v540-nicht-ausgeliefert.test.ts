import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS } from "../shared/help-knowledge";

/**
 * Version 540 – Wünsche vom 22.12.: 09:13 „… bei Leads bereit zum Ausliefern … Leads, die teilweise einfach rumliegen oder vergessen werden. Dann nimm den Punkt
 * um in nicht ausgeliefert und mach dort ein Warnsignal hin, damit man weiß, dass es noch kontrolliert werden muss.“ – 09:16 „… beim Dashboard zusätzlich als Info
 * die API-Fehler, wenn da was ist, und die nicht ausgelieferten … nach den welche Leads ausgeliefert werden … nochmal die Integrationsgesundheit … mit diesen beiden
 * Punkten als zusätzlichen Hinweis.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 540 – „Nicht ausgeliefert“ mit Warnzeichen, Hinweise bei der Integrationsgesundheit", () => {
  it("Leads: die Kachel heißt „Nicht ausgeliefert“, mit Warnzeichen solange dort etwas liegt; ein Klick zeigt genau diese Leads (ohne wartende Kombi-Leads)", () => {
    const strip = read("../client/src/components/LeadsOverviewStrip.tsx");
    expect(strip).toContain('export const NOT_DELIVERED_LABEL = "Nicht ausgeliefert";');
    expect(strip).toContain('<TriangleAlert className="lo-alert-icon" aria-label="Bitte prüfen" />');
    expect(strip).not.toMatch(/tile\("ready", "Bereit zum Ausliefern"/);
    expect(strip).toContain('insight("achtung", <Clock aria-hidden="true" />, age ? age.text : "bitte prüfen")');
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('onReady={() => showOnly({ status: "Freigegeben", ...keepPeriod(), notDelivered: true })}');
    expect(leads).toContain('...(notDeliveredOnly && status === "Freigegeben" ? { withoutKombiWaiting: true } : {})');
    expect(leads).toContain('get("nicht_ausgeliefert") === "1"');
    const routers = read("./routers.ts");
    expect(routers).toContain("withoutKombiWaiting: z.boolean().optional(),");
    expect(routers).toMatch(/if \(input\.withoutKombiWaiting && !partnerScopeOf\(tenant\)\) \{ const held = await import\("\.\/kombi-leads"\)/);
    expect(read("../client/src/demo/kombi.ts")).toContain("const listWithoutWaiting = async (list: Handler, input: any) =>");
  });

  it("Dashboard: Integrationsgesundheit gleich unter der Lead-Auslieferung – mit den Hinweisen API-Fehler und Nicht ausgeliefert (nur, wenn es etwas gibt)", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    const at = (id: string) => dashboard.indexOf(`<section id="${id}"`);
    expect(at("dashboard-bestellverteilung")).toBeGreaterThan(0);
    expect(at("dashboard-gesundheit")).toBeGreaterThan(at("dashboard-bestellverteilung"));
    expect(at("dashboard-stundenverlauf")).toBeGreaterThan(at("dashboard-gesundheit"));
    expect(dashboard.match(/INTEGRATIONSGESUNDHEIT/g)).toHaveLength(1); // nur noch an einer Stelle
    expect(dashboard).toContain('<section id="dashboard-stundenverlauf" className="analytics-grid is-single mt-4">');
    expect(dashboard).toContain("const apiOpen = trpc.leadops.apiErrorCount.useQuery(undefined, { retry: false, enabled: overview, refetchInterval: 120_000 });");
    expect(dashboard).toContain('open > 0 ? { key: "api", count: open, label: "API-Fehler"');
    expect(dashboard).toContain('notDelivered > 0 ? { key: "offen", count: notDelivered, label: "Nicht ausgeliefert"');
    expect(dashboard).toContain('go: () => setPage("Leads", "nicht_ausgeliefert", 1)');
    expect(dashboard).toContain('"Keine offenen API-Fehler, kein Lead liegt herum."');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 540"));
    expect(block).toContain(".db .db-alert{"); expect(block).not.toMatch(/#[0-9a-f]{3,6}\b/i); // nur Farben aus dem Schema
  });

  it("Hilfe kennt „Nicht ausgeliefert“", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "nicht-ausgeliefert-540")!; expect(topic).toBeTruthy();
    expect(topic.keys.test("was heißt nicht ausgeliefert")).toBe(true); expect(topic.keys.test("wo ist die integrationsgesundheit")).toBe(true);
    expect(topic.answer).toContain("Kombi-Leads, die geplant ihre Woche warten, zählen nicht mit");
  });
});
