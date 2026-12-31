import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { emptyLeadCounts } from "../shared/lead-overview";
import { QUOTA_WAITING_STATUSES } from "../shared/quota-gate";

/**
 * Version 568 – Wunsch vom 28.12., 15:48: „… bei API-Controlling oben die Felder API-Fehler, nicht ausgeliefert, Kontingent voll, fehlgeschlagene Gespräche.
 * Die sollen … präsenter erscheinen als Box, so wie bei offenen Probleme … Außerdem möchte ich, dass die Leads, die bei Kontingent voll sind, … bei Lead
 * Operations → Leads als eigene Liste erscheinen, damit wir sehen, welche dort noch liegen und später ausgeliefert werden.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 568 – API Controlling: die vier Bereiche als große Kästen", () => {
  it("Kästen gleich unter dem Kopf, mit Zahl, Name und Zeile darunter – die kleinen Reiter im Kopf sind weg", () => {
    const page = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(page).toContain('<nav className="ac-areas" role="tablist" aria-label="Bereiche von API Controlling">');
    expect(page).not.toContain("ac-tabs"); expect(page).not.toContain("ac-tab-count");
    expect(page).toContain('fehler: "beim Käufer nicht angekommen", nicht_ausgeliefert: "bei keinem Käufer", nachlieferung: "warten auf Platz beim Kunden", gespraeche: "nicht bewertet"');
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 568"));
    expect(block).toContain(".ac-areas{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))"); expect(block).toContain("@media (max-width:900px){.ac-areas{grid-template-columns:repeat(2,minmax(0,1fr))");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});

describe("Version 568 – Leads: Reiter „Kontingent voll“", () => {
  it("Reiter gleich nach „Freigegeben“, eigene Zahl, Liste nur der wartenden Leads, Erklärung mit Weg zu API Controlling", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('const labels = ["Alle", "Neu", "Freigegeben", "Kontingent voll", "Kombi-Leads", "Ausgeliefert",'); // v585: „Kombi-Leads“ nach „Kontingent voll“
    expect(leads).toContain('"Kontingent voll": "kontingent"'); expect(leads).toContain('quotaWaitingOnly: status === "Kontingent voll" || undefined');
    expect(leads).toContain('href="/?page=API-Fehler&reiter=nachlieferung&teil=wartet"'); // v581
    expect(leads).toContain("Diese Leads sind freigegeben, aber das Kontingent ihres Kunden im Dashboard ist voll.");
  });
  it("Server: dieselben Leads wie unter API Controlling → „Kontingent voll“ (wartende Status und Vermerk), nur intern; die Zahl gilt für die Filter", () => {
    expect([...QUOTA_WAITING_STATUSES]).toEqual(["genehmigt", "neu"]);
    expect(emptyLeadCounts().kontingent).toBe(0);
    const routers = read("./routers.ts");
    expect(routers).toContain("quotaWaitingOnly: z.boolean().optional()");
    expect(routers).toContain("const quotaIds = partnerScopeOf(tenant) ? new Set<number>() : new Set((await db.select({ id: leads.id }).from(leads).where(and(eq(leads.tenantId, tenant.id), inArray(leads.status, [...QUOTA_WAITING_STATUSES]), sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NOT NULL`)))");
    expect(routers).toContain("counts.kontingent = quick ? quotaIds.size : inFilters.filter((lead) => quotaIds.has(lead.id)).length;");
    expect(routers).toContain("(!input.quotaWaitingOnly || quotaIds.has(lead.id))");
    expect(read("./quota-gate.ts")).toContain('const WAITING_STATUSES = ["genehmigt", "neu"] as const;'); // gleich wie dort
  });
  it("Auslieferung: mehrere Kontingente im Dashboard – je Kontingent eine Zeile mit Balken (Bild vom 28.12., 16:40: „hier soll ein Ladebalken kommen wie Wärmekraft“)", () => {
    const list = read("../client/src/components/OrderOverview.tsx");
    expect(list).toContain('<span className="order-quota-rows">'); expect(list).toContain('className="order-bar is-mini" role="progressbar"');
    expect(list).not.toContain("<span>Kontingente im Dashboard</span>");
    expect(list).toContain("`Menge aus dem Dashboard${!one && samePeriod ? ` · ${samePeriod}` : \"\"}`");
    const css = read("../client/src/bausteine.css"); expect(css.slice(css.lastIndexOf("/* Version 568"))).toContain(".order-quota-row{display:grid;");
  });
  it("Hilfe", () => {
    expect(helpAnswer("Wo sehe ich die Leads, die wegen Kontingent voll noch liegen?")).toContain("Seit Version 568");
    expect(helpAnswer("Was sind die Kästen oben bei API Controlling?")).toContain("große Kästen mit Zahl");
    expect(helpAnswer("Bekommt die Auslieferung einen Ladebalken für jedes Kontingent?")).toContain("je Kontingent eine Zeile mit Balken");
  });
});
