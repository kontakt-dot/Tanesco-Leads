import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AGENT_QUERIES, agentMay, isAgentRole, isOwnCall } from "../shared/agent-role";
import { DEFAULT_TEMPLATES, mailAudienceOf, onboardingTemplatesFor } from "../shared/onboarding-mails";

/**
 * Version 438 – Rolle „Agent“: Agenten sehen nur ihre eigenen Gespräche (anhören, Bewertung) und die Bestenliste. Willkommensmail im Du.
 * Die Abläufe mit Datenbank prüft der Ablauf-Test „v438.“. Alle Namen erfunden.
 */
const read = (path: string) => readFileSync(path, "utf8");

describe("Version 438 – Rolle Agent", () => {
  it("wer Agent ist und was er darf: nur seine Gespräche und die Bestenliste – keine einzige Aktion", () => {
    expect(isAgentRole({ role: "agent", partnerType: "intern" })).toBe(true);
    expect(isAgentRole({ role: "agent", partnerType: "käufer" })).toBe(false);
    expect(isAgentRole({ role: "qualitaet", partnerType: "intern" })).toBe(false);
    expect(isAgentRole(null)).toBe(false);
    for (const name of ["listCalls", "getCall", "callStatistics", "dialerAgentReport", "callAgentNames", "customerAccess"]) expect(agentMay(name, false)).toBe(true);
    for (const name of ["listLeadsPaged", "getLeadDetail", "listMembers", "dashboard", "partnerReport", "callTraining", "callRecheckStatus", "getCallQaSettings", "agentAliasOverview", "apiErrorOverview", "invoiceOverview"]) expect(agentMay(name, false)).toBe(false);
    for (const name of ["reviewCall", "setCallQualificationAnswer", "reportCallListening", "markCallListened", "fetchCallTimeline", "hideAgent", "deleteCall", "setCallAgent", "createMember"]) expect(agentMay(name, true)).toBe(false);
    expect(AGENT_QUERIES.has("listLeadsPaged")).toBe(false);
  });

  it("eigenes Gespräch: gleicher Name im Dialer – ohne Groß-/Kleinschreibung und doppelte Leerzeichen; ohne Namen nie", () => {
    expect(isOwnCall("Deniz Beispiel", "Deniz Beispiel")).toBe(true);
    expect(isOwnCall("deniz  beispiel ", "Deniz Beispiel")).toBe(true);
    expect(isOwnCall("Deniz Beispiel", "Denise Beispiel")).toBe(false);
    expect(isOwnCall(null, "Deniz Beispiel")).toBe(false);
    expect(isOwnCall("", "")).toBe(false);
    expect(isOwnCall("Deniz Beispiel", null)).toBe(false);
  });

  it("Willkommensmail für Agenten: eigene Vorlage im Du, Erinnerungen fürs Team", () => {
    expect(mailAudienceOf({ role: "agent", partnerType: "intern" })).toEqual({ welcome: "agent", reminders: "team" });
    const template = DEFAULT_TEMPLATES.find((item) => item.kind === "willkommen" && item.audience === "agent")!;
    expect(template.subject).toBe("Dein Zugang zu deinen Gesprächen, {{vorname}}");
    for (const part of ["Meine Gespräche", "Bestenliste", "{{login_url}}", "{{email}}", "{{passwort}}"]) expect(template.bodyHtml).toContain(part);
    expect(template.bodyHtml).not.toMatch(/\b(Ihr|Ihnen|Sie)\b/);
    const all = [{ id: 1, kind: "willkommen", audience: null, status: "aktiv" }, { id: 2, kind: "willkommen", audience: "agent", status: "aktiv" }, { id: 3, kind: "erinnerung_1", audience: "team", status: "aktiv" }, { id: 4, kind: "erinnerung_1", audience: null, status: "aktiv" }];
    expect(onboardingTemplatesFor(all, { role: "agent", partnerType: "intern" }).map((item) => item.id)).toEqual([2, 3]);
  });

  it("der Server sperrt alles andere und setzt den eigenen Namen selbst ein – auch bei der Aufnahme", () => {
    const routers = read("server/routers.ts");
    expect(routers).toContain("if (isAgentRole(context.membership)) { if (agentMay(name, type === \"mutation\")) return next(); throw new TRPCError({ code: \"FORBIDDEN\", message: AGENT_FORBIDDEN }); }");
    expect(routers).toContain("return callQa.listCalls(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) });"); // v468: dazu nur die eigenen Kampagnen
    expect(routers).toContain("return callQa.callStatistics(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) });");
    expect(routers).toContain("if (!row || !isOwnCall(own.agentName, row.agentName)) throw new TRPCError({ code: \"NOT_FOUND\", message: AGENT_NOT_OWN });");
    expect(routers).toContain("return agentScopes.has(tenant) ? { ...report, hiddenAgents: [] } : report;");
    expect(routers).toContain("return agentScopes.has(tenant) ? rows.map((row) => ({ ...row, instructions: null })) : rows; }), // v438: Agenten ohne die Anweisungen an die KI");
    expect(read("server/publicApi.ts")).toContain("if (!call || !isOwnCall(own, call.agentName)) return res.status(403).send(\"Kein Zugriff.\");");
    expect(read("drizzle/0141_rolle_agent.sql")).toContain("'qualitaet','agent') NOT NULL DEFAULT 'viewer'");
    expect(read("drizzle/0141_rolle_agent.sql")).toContain("ALTER TABLE `memberOperationalSettings` ADD `agentName` varchar(160);");
  });

  it("die Oberfläche: eigener Bereich mit zwei Seiten, Gespräche nur ansehen, Bestenliste ohne Löschen; Anlegen mit Namen im Dialer", () => {
    expect(read("client/src/pages/Home.tsx")).toContain("if (access.data && isAgentRole(access.data)) return <AgentWorkspace access={access.data} />;");
    const workspace = read("client/src/components/AgentWorkspace.tsx");
    expect(workspace).toContain("<CallQaWorkspace agent />"); expect(workspace).toContain("<AgentLeaderboard readOnly me={me}");
    expect(workspace).not.toContain("LiveLeads");
    const calls = read("client/src/components/CallQaWorkspace.tsx");
    expect(calls).toContain("useListenTracker(callId, call.data?.listen, training, !agentView, listenNeed)"); // v493: dazu, was gehört werden muss (Stufe 1 alles, Stufe 2 die markierten Stellen)
    expect(calls).toContain("{agentView ? <>{data.reviewNote ?"); // v444: dazu „Siehst du das anders?“
    expect(calls).toContain("disabled={locked || agentView}");
    expect(read("client/src/components/CallTraining.tsx")).toContain("if (!reportRef.current) return; // v438: Agent – nichts melden");
    const board = read("client/src/components/AgentLeaderboard.tsx");
    expect(board).toContain("{!readOnly && <span className=\"bl-actions\">"); expect(board).toContain("{gone.length > 0 && !readOnly &&"); // seit v443 ohne Knopf-Spalte für Agenten
    const directory = read("client/src/components/MemberDirectory.tsx");
    expect(directory).toContain("<option value=\"agent\">Agent (eigene Gespräche &amp; Bestenliste)</option>"); expect(directory).toContain("Name im Dialer");
    expect(read("client/src/components/MemberDetail.tsx")).toContain("agentName: form.kind === \"agent\" ? form.agentName.trim() || null : undefined");
  });
});
