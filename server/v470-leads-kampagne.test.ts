import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_QUERIES } from "../shared/agent-role";
import { helpAnswer } from "../shared/help-knowledge";
import { NO_CAMPAIGN_VALUE, campaignByLead, campaignChoices, campaignInput, campaignValue, leadInCampaign, mayFilterCampaign } from "../shared/lead-campaign-filter";
import { QUALITY_LEAD_QUERIES, QUALITY_QUERIES } from "../shared/quality-role";

/**
 * Version 470 (09.12.) – Wunsch mit Bild der Seite „Leads“: „Bau hier einen Filter ein mit Kampagne von den Gesprächen – also z. B. Aroundhome
 * oder Wattfox auswählbar.“
 * Die Kampagne eines Leads ist die Kampagne seines Gesprächs (das neueste freigegebene, sonst das neueste mit Kampagne – wie bei der Auslieferung).
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");
const demo = () => read("../client/src/demo/" + "back" + "end.ts");

describe("Version 470 – Leads: Filter „Kampagne“", () => {
  it("die Kampagne eines Leads: das neueste freigegebene Gespräch – sonst das neueste mit Kampagne; Gespräche ohne Lead oder ohne Kampagne zählen nicht", () => {
    const byLead = campaignByLead([
      { id: 1, leadId: 10, campaign: "Wattfox", decision: "freigegeben" }, { id: 2, leadId: 10, campaign: "Aroundhome", decision: "pruefen" }, // freigegeben schlägt neuer
      { id: 3, leadId: 11, campaign: "Wattfox", decision: "zurueckgewiesen" }, { id: 4, leadId: 11, campaign: "Aroundhome", decision: "offen" }, // keins freigegeben: das neueste
      { id: 5, leadId: 12, campaign: "Wattfox", decision: "freigegeben" }, { id: 6, leadId: 12, campaign: "Aroundhome", decision: "freigegeben" }, // zwei freigegeben: das neuere
      { id: 7, leadId: 13, campaign: null, decision: "freigegeben" }, { id: 8, leadId: 13, campaign: "  ", decision: "freigegeben" }, // ohne Kampagne
      { id: 9, leadId: null, campaign: "Wattfox", decision: "freigegeben" }, // ohne Lead
      { id: 10, leadId: 14, campaign: null, decision: "freigegeben" }, { id: 11, leadId: 14, campaign: "Wattfox", decision: "pruefen" }, // das Gespräch mit Kampagne zählt
    ]);
    expect(Array.from(byLead.entries()).sort((a, b) => a[0] - b[0])).toEqual([[10, "Wattfox"], [11, "Aroundhome"], [12, "Aroundhome"], [14, "Wattfox"]]);
    expect(campaignByLead([]).size).toBe(0);
  });

  it("gehört der Lead zur gewählten Kampagne? Schreibweise egal – „Ohne Kampagne“ sind die Leads ohne Gespräch mit Kampagne", () => {
    expect(leadInCampaign("Wattfox", "wattfox")).toBe(true); expect(leadInCampaign("  WATTFOX ", "Wattfox")).toBe(true); expect(leadInCampaign("Aroundhome", "Wattfox")).toBe(false);
    expect(leadInCampaign("Golden  Leads", "golden leads")).toBe(true); expect(leadInCampaign(undefined, "Wattfox")).toBe(false); expect(leadInCampaign(null, "Wattfox")).toBe(false);
    expect(leadInCampaign(undefined, "")).toBe(true); expect(leadInCampaign(null, "  ")).toBe(true); expect(leadInCampaign("Wattfox", "")).toBe(false);
  });

  it("die Wahl im Auswahlfeld: „k:Name“ = diese Kampagne, „ohne“ = ohne Kampagne, leer = alle – eine Kampagne, die „ohne“ heißt, bleibt eine Kampagne", () => {
    expect(campaignInput("")).toEqual({}); expect(campaignInput(undefined)).toEqual({}); expect(campaignInput(null)).toEqual({}); expect(campaignInput("k:")).toEqual({}); expect(campaignInput("k:   ")).toEqual({}); expect(campaignInput("Wattfox")).toEqual({});
    expect(campaignInput(campaignValue("Wattfox"))).toEqual({ campaign: "Wattfox" }); expect(campaignInput("k: Golden Leads ")).toEqual({ campaign: "Golden Leads" });
    expect(NO_CAMPAIGN_VALUE).toBe("ohne"); expect(campaignInput(NO_CAMPAIGN_VALUE)).toEqual({ campaign: "" }); expect(campaignInput(campaignValue("ohne"))).toEqual({ campaign: "ohne" });
  });

  it("die Auswahl: eingerichtete Kampagnen und die an Gesprächen – jede einmal, nach Namen sortiert; wer nur bestimmte Kampagnen sieht (v468), bekommt nur sie", () => {
    expect(campaignChoices(["Wattfox", "Aroundhome"], ["wattfox", "Golden Leads", null, "  ", "Golden  Leads"])).toEqual(["Aroundhome", "Golden Leads", "Wattfox"]);
    expect(campaignChoices([], [])).toEqual([]); expect(campaignChoices(["Ärmel", "Zebra", "Apfel"], [])).toEqual(["Apfel", "Ärmel", "Zebra"]);
    expect(campaignChoices(["Wattfox", "Aroundhome"], ["Golden Leads"], ["wattfox"])).toEqual(["Wattfox"]); expect(campaignChoices(["Wattfox", "Aroundhome"], ["Golden Leads"], null)).toHaveLength(3);
    expect(mayFilterCampaign(null, "Aroundhome")).toBe(true); expect(mayFilterCampaign(undefined, "Aroundhome")).toBe(true);
    expect(mayFilterCampaign(["Wattfox"], "wattfox")).toBe(true); expect(mayFilterCampaign(["Wattfox"], "Aroundhome")).toBe(false); expect(mayFilterCampaign(["Wattfox"], "")).toBe(true);
  });

  it("Server: die Liste nimmt „campaign“ an und filtert vor den Zahlen der Reiter – Käufer-/Lieferanten-Zugänge und die Qualitätskontrolle filtern nicht danach", () => {
    const routers = read("routers.ts"); const start = routers.indexOf("    listLeadsPaged: leadopsProcedure.input("); const list = routers.slice(start, routers.indexOf("    leadCampaignChoices: leadopsProcedure.query", start));
    expect(start).toBeGreaterThan(0); expect(list.length).toBeGreaterThan(2000);
    expect(list).toContain('campaign: z.string().trim().max(200).optional()');
    expect(list).toContain("if (input.campaign !== undefined && !partnerScopeOf(tenant) && !hidesMoney(tenant)) {");
    expect(list).toContain("mayFilterCampaign(await visibleCampaignsOf(db, tenant), wanted) ? await callQa.leadCampaigns(db, tenant.id) : null");
    expect(list).toContain("ofCampaign = campaigns ? ofBuyer.filter((lead) => leadInCampaign(campaigns.get(lead.id), wanted)) : [];");
    expect(list).toContain("const inFilters = ofCampaign.filter((lead) => {"); expect(list).not.toContain("const inFilters = ofBuyer.filter(");
    expect(list.indexOf("const inFilters = ofCampaign.filter(")).toBeLessThan(list.indexOf("counts.alle = inFilters.length")); // die Zahlen der Reiter gelten für die Kampagne
    // die Auswahl: nur intern
    const choices = routers.slice(routers.indexOf("    leadCampaignChoices: leadopsProcedure.query"), routers.indexOf("    importLead: leadopsProcedure.input("));
    expect(choices).toContain("if (!db || partnerScopeOf(tenant) || hidesMoney(tenant) || agentScopes.has(tenant)) return { campaigns: [] as string[] };");
    expect(choices).toContain("callQa.leadCampaignChoices(db, tenant.id, await visibleCampaignsOf(db, tenant))");
    expect(routers).toMatch(/const PARTNER_QUERIES = new Set\(\[[^\]]*\]\)/); expect(routers.match(/const PARTNER_QUERIES = new Set\(\[[^\]]*\]\)/)![0]).not.toContain("leadCampaignChoices");
    for (const allowed of [QUALITY_QUERIES, QUALITY_LEAD_QUERIES, AGENT_QUERIES]) expect(allowed.has("leadCampaignChoices")).toBe(false);
    // dieselbe Regel wie bei der Auslieferung: je Lead das Gespräch, das zählt
    const callQa = read("call-qa.ts");
    expect(callQa).toContain("export async function leadCampaigns(db: Db, tenantId: number): Promise<Map<number, string>> {"); expect(callQa).toContain("return campaignByLead(calls);");
    expect(callQa).toContain("return campaignChoices(configured.map((row) => row.name), fromCalls.map((row) => row.campaign), visible);");
    expect(callQa).toContain('.from(callRecords).innerJoin(leads, eq(leads.id, callRecords.leadId)).where(and(eq(callRecords.tenantId, tenantId), eq(leads.kind, "verkauf"), isNotNull(callRecords.campaign)))'); // Kontakte der Vertriebspipeline zählen nicht
    expect(read("../shared/lead-campaign-filter.ts")).toContain("const call = leadCampaignCall(list); if (call?.campaign) out.set(leadId, call.campaign);");
  });

  it("Vorschau rechnet genauso – und die Seite „Leads“ hat das Feld „Kampagne“ neben „Käufer“ (nicht für die Qualitätskontrolle)", () => {
    const backend = demo();
    expect(backend).toContain('if (typeof input.campaign === "string" && !demoQuality()) {'); expect(backend).toContain("mayFilterCampaign(demoVisibleCampaigns(), wanted) ? demoLeadCampaigns() : null");
    expect(backend).toContain("const inFilters = ofCampaign.filter((lead) => {"); expect(backend).toContain('"leadops.leadCampaignChoices": () => { if (demoQuality() || demoAgent()) return { campaigns: [] }; const sales = new Set(salesLeads().map((lead) => lead.id as number));'); expect(backend).toContain("(T().callRecords as Row[]).filter((row) => sales.has(row.leadId as number))");
    const page = read("../client/src/components/LiveLeads.tsx");
    expect(page).toContain('campaign: "", country: ""'); expect(page).toContain('"categoryId", "buyerId", "supplierId", "campaign", "createdFrom", "createdTo"'); // steht in der Zeile – zählt nicht am Knopf „Filter“
    expect(page).toContain("...campaignInput(filters.campaign)"); expect(page).toContain("trpc.leadops.leadCampaignChoices.useQuery(undefined, { retry: false, enabled: !readOnly })");
    const select = page.slice(page.indexOf('aria-label="Kampagne wählen"') - 200, page.indexOf('aria-label="Lieferant wählen"'));
    expect(select).toContain("{!readOnly && (campaignNames.length > 0 || Boolean(filters.campaign)) && <select"); expect(select).toContain('<option value="">Alle Kampagnen</option>'); expect(select).toContain("<option value={NO_CAMPAIGN_VALUE}>Ohne Kampagne</option>");
    expect(select).toContain("campaignNames.map((name) => <option key={name} value={campaignValue(name)}>{name}</option>)");
    expect(page.indexOf('aria-label="Käufer wählen"')).toBeLessThan(page.indexOf('aria-label="Kampagne wählen"')); expect(page.indexOf('aria-label="Kampagne wählen"')).toBeLessThan(page.indexOf('aria-label="Lieferant wählen"'));
    expect(read("../client/src/bausteine.css")).toContain(".live-leads-workspace .lt-panel .lt-campaign-pick{max-width:220px;text-overflow:ellipsis}");
  });

  it("die Hilfe erklärt den Filter", () => {
    for (const question of ["Wie filtere ich Leads nach Kampagne?", "Kann ich die Leads nach Kampagne filtern – z. B. nur Wattfox?", "leads nach kampagne filtern", "Wo wähle ich bei Leads die Kampagne aus?", "Gibt es einen Kampagnen-Filter bei den Leads?", "Was zeigt „Ohne Kampagne“ bei den Leads?"]) {
      expect(helpAnswer(question), question).toContain("Seite „Leads“ – Filter „Kampagne“ (seit Version 470)");
    }
    expect(helpAnswer("Wie filtere ich Leads nach Kampagne?")).toContain("das neueste freigegebene Gespräch des Leads");
    expect(helpAnswer("Wie filtere ich Leads nach Kampagne?")).toContain("Kunden-Zugänge und die Qualitätskontrolle sehen ihn nicht");
  });
});
