import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { isQualityRole, leadDetailWithoutMoney, leadRowWithoutMoney, QUALITY_FORBIDDEN, QUALITY_LABEL, QUALITY_MUTATIONS, QUALITY_QUERIES, QUALITY_ROLE, qualityMay } from "../shared/quality-role";
import { buildLeadAuditLog } from "./lead-audit-assembly";

/**
 * Version 411 (Wunsch vom 01.12.): Beim Anlegen eines Teammitglieds gibt es die Rolle „Qualitätskontrolle“. Die Person sieht nur
 * „Gespräche“ (anhören und freigeben) und „Leads“ – sonst nichts. Der Ablauf mit Datenbank steht im Ablauf-Test („v411.“),
 * die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v411.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const routers = read("./routers.ts");

describe("Version 411 – Qualitätskontrolle", () => {
  it("die Rolle: intern und „qualitaet“ – Käufer und Lieferanten sind es nie", () => {
    expect(QUALITY_ROLE).toBe("qualitaet"); expect(QUALITY_LABEL).toBe("Qualitätskontrolle");
    expect(isQualityRole({ role: "qualitaet", partnerType: "intern" })).toBe(true);
    expect(isQualityRole({ role: "qualitaet" })).toBe(true); // ohne Angabe gilt „intern“
    expect(isQualityRole({ role: "qualitaet", partnerType: "käufer" })).toBe(false);
    expect(isQualityRole({ role: "vertrieb", partnerType: "intern" })).toBe(false);
    expect(isQualityRole(null)).toBe(false); expect(isQualityRole(undefined)).toBe(false);
  });

  it("erlaubt sind nur Gespräche (ansehen, entscheiden, anhören) und Leads (lesen)", () => {
    for (const name of ["listCalls", "getCall", "callStatistics", "callTraining", "listLeadsPaged", "getLeadDetail", "getLeadAuditLog", "leadsOverview", "customerAccess"]) expect(qualityMay(name, false)).toBe(true);
    for (const name of ["reviewCall", "setCallQualificationAnswer", "reportCallListening", "markCallListened", "fetchCallTimeline"]) expect(qualityMay(name, true)).toBe(true);
    // gesperrt: alles, was ändert, Geld zeigt oder nicht zu Gesprächen und Leads gehört
    for (const name of ["dashboard", "listOrders", "listMembers", "getMemberDetail", "getTenantSettings", "getCallQaSettings", "dialerAgentReport", "invoiceOverview", "listClaims", "globalSearch", "listTags", "listAutomationRules", "listDeliveryChains", "chainPickers", "callQaCampaignSummary", "activityFeed", "companyReport", "listRawContacts"]) expect(qualityMay(name, false)).toBe(false);
    for (const name of ["deleteCall", "deleteCalls", "reevaluateCall", "reevaluateCalls", "setCallAgent", "linkCallToLead", "optInFromCall", "saveCallQaSettings", "importRecordingFile", "deliverLead", "deactivateLeads", "deleteLeads", "importLead", "exportLeadsTable", "assignLeadTag", "removeLeadTag", "createClaim", "createMember", "updateMemberProfile", "inviteUser"]) expect(qualityMay(name, true)).toBe(false);
    // eine Abfrage ist keine Aktion und umgekehrt
    expect(qualityMay("reviewCall", false)).toBe(false); expect(qualityMay("listCalls", true)).toBe(false);
    expect(QUALITY_FORBIDDEN).toBe("Die Qualitätskontrolle sieht nur Gespräche und Leads.");
  });

  it("jeder Name der Liste gibt es am Server – kein Tippfehler, der still etwas sperrt", () => {
    for (const name of [...Array.from(QUALITY_QUERIES), ...Array.from(QUALITY_MUTATIONS)]) expect(routers, name).toMatch(new RegExp(`\\n\\s+${name}: leadopsProcedure`));
  });

  it("der Server prüft die Rolle vor allen freien Abfragen – auch Abfragen ohne Sperre gehen sonst nicht durch", () => {
    const check = routers.indexOf("if (isQualityRole(context.membership)) {\n    // v444: „Leads“ nur, wenn ein Inhaber oder Admin es für dieses Teammitglied eingeschaltet hat (Standard: aus)"); // v444: mit dem Schalter „Leads“
    const free = routers.indexOf("if (type !== \"mutation\" && !RESTRICTED_QUERIES.has(name)) return next();\n  if (type === \"mutation\" && LISTEN_MUTATIONS.has(name)) return next();");
    const partners = routers.indexOf("if (partnerType === \"käufer\" || partnerType === \"lieferant\") {\n    if (ADMIN_ONLY_QUERIES.has(name))");
    expect(check).toBeGreaterThan(partners); expect(free).toBeGreaterThan(check);
    // Anlegen und Ändern kennen die Rolle; die Datenbank auch
    expect(routers).toMatch(/kind: z\.enum\(\["benutzer", "admin", "vertriebler", \/\* v411 \*\/ "qualitaet", \/\* v438 \*\/ "agent"\]\), [^\n]*\/\*\* v438: Agent/); // seit v438 auch „Agent“ (v483: dazwischen „hideContacts“)
    expect(routers).toContain('kind: z.enum(["benutzer", "admin", "vertriebler", /* v411 */ "qualitaet", /* v438 */ "agent"]).optional()');
    expect(read("./member-admin.ts")).toContain('input.kind === "qualitaet" ? "qualitaet" : input.kind === "agent" ? "agent" : "manager"'); // v438: dazu „Agent“
    expect(read("../drizzle/0134_qualitaetskontrolle.sql")).toContain("enum('inhaber','admin','manager','vertrieb','support','viewer','qualitaet') NOT NULL DEFAULT 'viewer'");
    expect(read("../drizzle/schema.ts")).toContain('"viewer", /* v411: Qualitätskontrolle */ "qualitaet", /* v438: Agent'); // seit v438 dazu „agent“
  });

  it("Leads ohne Geld: Liste ohne Preis und ohne das, was eine Plattform zahlt; Lead-Seite ohne Einkauf, Verkauf, Marge und Erstattungen", () => {
    const row = { id: 7, publicId: "AB12CD34", cost: "42.50", platform: { status: "anerkannt", commission: "18.00" }, buyerName: "Muster Solar" };
    expect(leadRowWithoutMoney(row)).toEqual({ id: 7, publicId: "AB12CD34", cost: "0.00", platform: null, buyerName: "Muster Solar" });
    expect(row.cost).toBe("42.50"); // das Original bleibt
    const detail = { publicId: "AB12CD34", internal: true, cost: "42.50", deliveries: [{ id: 1, buyerName: "Muster Solar", unitPrice: "65.00", result: "angenommen" }], claims: [{ id: 3, reason: "Falsche Nummer", refundAmount: "65.00" }], tags: [] };
    expect(leadDetailWithoutMoney(detail)).toEqual({ publicId: "AB12CD34", internal: false, cost: "0.00", deliveries: [{ id: 1, buyerName: "Muster Solar", unitPrice: "0.00", result: "angenommen" }], claims: [{ id: 3, reason: "Falsche Nummer", refundAmount: null }], tags: [] });
    // Lead-Log: bei der Auslieferung steht ohne Geld nur der Käufer
    const base = { lead: { id: 1, categoryId: 2, status: "zugewiesen", createdAt: new Date("2026-11-30T09:00:00Z"), categoryName: "PV" }, deliveries: [{ id: 5, occurredAt: new Date("2026-11-30T10:00:00Z"), result: "angenommen", buyerName: "Muster Solar", unitPrice: "65.00" }], claimRows: [], claimEventRows: [], statusRows: [], integrationRows: [], automationRows: [] };
    expect(buildLeadAuditLog(base).find((item) => item.type === "auslieferung")!.detail).toBe("Muster Solar · 65.00 €");
    expect(buildLeadAuditLog({ ...base, hideMoney: true }).find((item) => item.type === "auslieferung")!.detail).toBe("Muster Solar");
    // am Server: Liste, Lead-Seite, Lead-Log und Übersicht – Preisfilter zählen nicht
    expect(routers).toContain("return withoutMoney ? leadRowWithoutMoney(row) : row;");
    expect(routers).toContain("return hidesMoney(tenant) ? leadDetailWithoutMoney(detail) : detail;");
    expect(routers).toContain("hideMoney: hidesMoney(tenant) });");
    expect(routers).toContain("return hidesMoney(tenant) ? { ...overview, valueWeek: 0, hints: [] } : overview;");
    expect(routers).toContain("if (hidesMoney(tenant)) input = { ...input, minPrice: undefined, maxPrice: undefined };");
  });

  it("eigener Bereich: die Weiche schickt die Qualitätskontrolle in ihren Bereich mit genau zwei Seiten", () => {
    const home = read("../client/src/pages/Home.tsx");
    expect(home).toContain("if (access.data && isQualityRole(access.data)) return <QualityWorkspace access={access.data} />;");
    expect(home.indexOf("<CustomerWorkspace access={access.data} />")).toBeLessThan(home.indexOf("<QualityWorkspace access={access.data} />"));
    const shell = read("../client/src/components/QualityWorkspace.tsx");
    expect(shell).toContain('{page === "Leads" && leadsOn ? <LiveLeads readOnly contactsHidden={contactsHidden} /> : <CallQaWorkspace quality leads={leadsOn} />}'); // v483: Kontaktdaten verbergen // v444: „Leads“ nur, wenn eingeschaltet
    expect(shell).not.toContain("AssistantLauncher"); expect(shell).not.toContain("GlobalSearch"); expect(shell).not.toContain("ActivityBell"); // nichts, was über alle Daten sucht
  });

  it("Einarbeitung: der Beginn wird auf die Sekunde abgerundet – sonst fehlten Gespräche aus derselben Sekunde in der Warteschlange", () => {
    // Die Datenbank speichert ohne Millisekunden und rundet ab ,5 s auf; neue Gespräche bekommen die abgerundete Sekunde
    expect(read("./call-qa.ts")).toContain("new Date(Math.floor(Date.now() / 1000) * 1000)");
  });

  it("Hilfe: findet die Qualitätskontrolle – und die Einarbeitung nennt die Rolle", () => {
    expect(helpAnswer("Wie lege ich eine Qualitätskontrolle an?")).toContain("Rolle „Qualitätskontrolle (Gespräche & Leads)“");
    expect(helpAnswer("Meine Mitarbeiterin soll nur die Gespräche sehen und freigeben können")).toContain("„Gespräche“ – und „Leads“ nur, wenn du es einschaltest (seit Version 444)"); // v444
    expect(helpAnswer("Wer darf in der Einarbeitung entscheiden?")).toContain("die Rolle „Qualitätskontrolle“ (sieht nur Gespräche – die Leads nur, wenn du sie einschaltest)"); // v444
  });
});
