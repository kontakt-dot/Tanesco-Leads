import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentMay } from "../shared/agent-role";
import { CALL_SCOPED_PROCEDURES, CAMPAIGN_NOT_VISIBLE, campaignScopeApplies, campaignsForListener, seesCampaign, visibleCampaigns } from "../shared/call-training";
import { QUALITY_MUTATIONS, QUALITY_QUERIES } from "../shared/quality-role";

/**
 * Version 468 – Wunsch vom 09.12.: „Wenn ich mich als sie einlogge, kann ich Aroundhome auswählen – das soll weg sein. Ich habe ihr Wattfox zugeordnet,
 * sie soll auch nur Wattfox sehen.“
 * Wer bei Kampagnen der Einarbeitung unter „Wer hört?“ eingetragen ist und nicht Inhaber oder Admin ist, sieht unter „Gespräche“ nur diese Kampagnen –
 * Liste, Zahlen, Auswahl „Kampagne“, Öffnen und Ändern eines Gesprächs. Alle Namen erfunden. Den Ablauf mit Datenbank prüft der Ablauf-Test „v468.“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const A = "Kampagne Eins"; const B = "Kampagne Zwei"; const C = "Kampagne Drei";
const setups = [{ name: A, listeners: [7] }, { name: B, listeners: [9] }, { name: C, listeners: [] }];
const on = (campaigns: string[] | null = null) => ({ trainingMode: true, trainingCampaigns: campaigns });

describe("v468 – für wen die Regel gilt", () => {
  it("das eigene Team ohne Inhaber und Admins – Agenten und Kunden-Zugänge haben ihre eigenen Regeln", () => {
    for (const role of ["qualitaet", "vertrieb", "support", "manager", "viewer"]) expect(campaignScopeApplies({ role, partnerType: "intern" }), role).toBe(true);
    expect(campaignScopeApplies({ role: "qualitaet" })).toBe(true); expect(campaignScopeApplies({ role: "qualitaet", partnerType: null })).toBe(true);
    for (const role of ["inhaber", "admin", "agent"]) expect(campaignScopeApplies({ role, partnerType: "intern" }), role).toBe(false);
    for (const partnerType of ["käufer", "lieferant"]) expect(campaignScopeApplies({ role: "viewer", partnerType }), partnerType).toBe(false);
    expect(campaignScopeApplies(null)).toBe(false); expect(campaignScopeApplies(undefined)).toBe(false);
  });
});

describe("v468 – welche Kampagnen jemand sieht", () => {
  it("eingetragen bei einer Kampagne der Einarbeitung: nur diese", () => {
    expect(visibleCampaigns(setups, 9, on())).toEqual([B]); expect(visibleCampaigns(setups, 7, on([A, B]))).toEqual([A]);
    expect(visibleCampaigns([{ name: A, listeners: [9] }, { name: B, listeners: [9, 7] }], 9, on())).toEqual([A, B]); // in zwei Kampagnen: beide
  });
  it("nirgends eingetragen: alle (null) – wie bisher", () => {
    expect(visibleCampaigns(setups, 5, on())).toBeNull(); expect(visibleCampaigns([], 9, on())).toBeNull(); expect(visibleCampaigns(setups, null, on())).toBeNull(); expect(visibleCampaigns(setups, 0, on())).toBeNull();
  });
  it("außerhalb der Einarbeitung wirken die Einträge nicht: Einarbeitung aus, oder sie gilt nicht für die Kampagne", () => {
    expect(visibleCampaigns(setups, 9, { trainingMode: false, trainingCampaigns: null })).toBeNull(); expect(visibleCampaigns(setups, 9, null)).toBeNull(); expect(visibleCampaigns(setups, 9, undefined)).toBeNull();
    expect(visibleCampaigns(setups, 9, on([A]))).toBeNull(); // ihr Eintrag steht bei B – B ist nicht (mehr) in der Einarbeitung
    expect(visibleCampaigns([{ name: A, listeners: [9] }, { name: B, listeners: [9] }], 9, on([A]))).toEqual([A]); // nur die Kampagne der Einarbeitung zählt
    expect(visibleCampaigns(setups, 9, on(["kampagne  zwei"]))).toEqual([B]); // Groß/klein und doppelte Leerzeichen egal
  });
  it("dieselben Kampagnen wie auf der Karte „Einarbeitung“ – für alle, die eingetragen sind", () => {
    for (const [userId, campaigns] of [[9, null], [7, [A, B]], [9, [A, B]]] as const) {
      const seen = visibleCampaigns(setups, userId, on(campaigns ? [...campaigns] : null)); expect(seen).not.toBeNull();
      expect(seen).toEqual(campaignsForListener(setups, userId, campaigns ? [...campaigns] : null));
    }
  });
  it("gehört ein Gespräch dazu? Groß/klein egal; ein Gespräch ohne Kampagne gehört zu keiner", () => {
    expect(seesCampaign(null, A)).toBe(true); expect(seesCampaign(undefined, null)).toBe(true); // ohne Einschränkung alles
    expect(seesCampaign([B], B)).toBe(true); expect(seesCampaign([B], "kampagne zwei")).toBe(true); expect(seesCampaign([B], " Kampagne   Zwei ")).toBe(true);
    expect(seesCampaign([B], A)).toBe(false); expect(seesCampaign([B], null)).toBe(false); expect(seesCampaign([B], "")).toBe(false); expect(seesCampaign([], B)).toBe(false);
    expect(CAMPAIGN_NOT_VISIBLE).toBe("Dieses Gespräch gehört zu einer Kampagne, die dir nicht zugeordnet ist.");
  });
});

describe("v468 – der Server lässt nichts anderes zu", () => {
  const routers = read("./routers.ts"); const qa = read("./call-qa.ts");
  it("jede Abfrage und Aktion der Qualitätskontrolle zu EINEM Gespräch steht auf der Liste – die Prüfung sitzt an einer Stelle, vor allen Rollen", () => {
    const withCallId = (name: string) => new RegExp(`\\n    ${name}: leadopsProcedure\\.input\\(z\\.object\\(\\{ callId: z\\.number\\(`).test(routers);
    const quality = [...QUALITY_QUERIES, ...QUALITY_MUTATIONS].filter(withCallId).sort();
    expect(quality).toEqual(["addCallAiFeedback", "blockContacts" /* v474: Sperrliste – im Gespräch sperren */, "callLeadData", "callSummaryDownload" /* v549: Zusammenfassung zum Herunterladen */, "cancelCallRelease", "contactBlockState" /* v474 */, "fetchCallTimeline", "getCall", "markCallListened", "planCallRelease", "reportCallListening", "reviewCall", "saveCallLeadData", "setCallQualificationAnswer"]);
    for (const name of quality) expect(CALL_SCOPED_PROCEDURES.has(name), name).toBe(true);
    for (const name of CALL_SCOPED_PROCEDURES) expect(withCallId(name), name).toBe(true); // nur, was wirklich eine Gesprächs-Nummer bekommt
    expect(routers).toContain("const leadopsProcedure = protectedProcedure.use(async ({ type, next }) => {"); expect(routers).toContain("}).use(async ({ ctx, next, type, path, getRawInput }) => {"); // v555: davor nur das Teilen gleichzeitiger Abfragen
    const guard = routers.indexOf("if (CALL_SCOPED_PROCEDURES.has(name) && campaignScopeApplies(context.membership)) {");
    expect(guard).toBeGreaterThan(0); expect(guard).toBeLessThan(routers.indexOf('if (partnerType === "käufer" || partnerType === "lieferant") {\n    if (ADMIN_ONLY_QUERIES.has(name))')); expect(guard).toBeLessThan(routers.indexOf("if (isQualityRole(context.membership)) {\n    // v444"));
    expect(routers).toContain('if (db && !(await callQa.callVisibleTo(db, context.tenant.id, ctx.user.id, callId))) throw new TRPCError({ code: "FORBIDDEN", message: CAMPAIGN_NOT_VISIBLE });');
  });
  it("Liste, Zahlen und die Auswahl „Kampagne“ bekommen die erlaubten Kampagnen mit", () => {
    expect(routers).toContain("return callQa.listCalls(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) });");
    expect(routers).toContain("return callQa.callStatistics(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) });");
    expect(routers).toContain("const visible = await visibleCampaignsOf(db, tenant); const rows = (await callQa.listCampaigns(db, tenant.id)).filter((row) => seesCampaign(visible, row.name));");
    expect(routers).toContain("const member = memberRoles.get(tenant); if (!member || !campaignScopeApplies(member)) return null;");
    expect(routers).toContain("memberRoles.set(tenant, { role: String(context.membership.role), partnerType: partnerType ?? null, userId }); // v468");
    expect(qa.split("if (filter.campaigns) conditions.push(filter.campaigns.length ? inArray(callRecords.campaign, filter.campaigns) : sql`1 = 0`);").length - 1).toBe(4); // Liste, Zahlen, (v523) Zentrale und (v533) „Für später geplant“
    expect(qa).toContain("export async function visibleCampaignsFor(db: Db, tenantId: number, userId: number): Promise<string[] | null> {");
    expect(qa).toContain("if (!config?.trainingMode) return null;"); expect(qa).toContain("return !call || seesCampaign(visible, call.campaign);");
  });
  it("Agenten und Kunden-Zugänge sind davon unberührt (eigene Listen)", () => {
    expect(agentMay("listCalls", false)).toBe(true); expect(agentMay("getCall", false)).toBe(true);
    expect(campaignScopeApplies({ role: "agent", partnerType: "intern" })).toBe(false);
  });
});

describe("v468 – Vorschau, Einstellungen, Hilfe", () => {
  it("die Vorschau rechnet wie der Server", () => {
    const demo = read("../client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain("function demoVisibleCampaigns(): string[] | null {"); expect(demo).toContain("if (!campaignScopeApplies(membership)) return null;");
    expect(demo).toContain("return T().callRecords.filter((row) => seesCampaign(visible, (row.campaign ?? null) as string | null) && (!onlyRechecked || Boolean(row.recheckFrom)) &&");
    expect(demo).toContain("if (!seesCampaign(visible, (row.campaign ?? null) as string | null)) return false; if (input?.campaign && row.campaign !== input.campaign) return false;");
    expect(demo).toContain('if (path.startsWith("leadops.") && CALL_SCOPED_PROCEDURES.has(path.slice("leadops.".length))) {'); expect(demo).toContain("throw new Error(CAMPAIGN_NOT_VISIBLE);");
    expect(demo).toContain('if (path === "leadops.listCallQaCampaigns" && Array.isArray(result)) { const visible = demoVisibleCampaigns(); if (visible) result = (result as Row[]).filter((row) => seesCampaign(visible, String(row.name ?? ""))); }');
  });
  it("unter „Wer hört welche Kampagne?“ steht, was das für die Person bedeutet", () => {
    const panel = read("../client/src/components/CallTrainingSetup.tsx");
    expect(panel).toContain("<li>Wer eingetragen ist und kein Inhaber oder Admin ist, sieht unter „Gespräche“ nur seine Kampagnen – in der Liste, in den Zahlen und in der Auswahl „Kampagne“. Andere Gespräche kann er nicht öffnen. Inhaber und Admins sehen immer alles.</li>");
    expect((panel.match(/<ul className="gs-setup-rules">(.*?)<\/ul>/s)?.[1].match(/<li>/g) ?? []).length).toBe(5); // v493: Stufe 1 und Stufe 2 statt „Jedes Gespräch wartet“
  });
  it("Hilfe: „Einarbeitung zuordnen“ nennt die neue Regel", async () => {
    const { HELP_TOPICS, helpAnswer } = await import("../shared/help-knowledge");
    const topic = HELP_TOPICS.find((item) => item.id === "einarbeitung-zuordnen")!;
    expect(topic.answer).toContain("Seit Version 468: Wer eingetragen ist und kein Inhaber oder Admin ist, sieht unter „Gespräche“ nur seine Kampagnen");
    expect(helpAnswer("Die Qualitätskontrolle soll nur ihre Kampagne sehen")).toContain("sieht unter „Gespräche“ nur seine Kampagnen");
  });
});
