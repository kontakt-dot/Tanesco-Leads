import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentMay } from "../shared/agent-role";
import { BY_HAND, FILTER_LABEL, decisionFilterInput, isReleasedByHand, summarizeCalls, type OverviewRow } from "../shared/call-overview";
import { campaignsForListener, listenerEntries, listenerMaySkip, listenerScopeText, readListenerEntries, readListeners, readSkippers } from "../shared/call-training";
import { qualityMay } from "../shared/quality-role";

/**
 * Version 466 – Wünsche vom 09.12.:
 * 1. „Mach den Einarbeitungsmodus für Aroundhome getrennt … Ich will das den Leuten zuordnen können: Eine Person soll Wattfox hören, eine andere
 *    Aroundhome – mit Sonderrechten, dass sie auch vorspulen kann. Das 100-%-Anhören gilt nur für die erste.“ Nachgereicht: „Die Grünen müssen auch
 *    erst von ihr kontrolliert werden“ – in der Einarbeitung wartet also weiter jedes Gespräch auf einen Menschen.
 * 2. „Bau Kampagnen und Agenten oben neben Zeitraum, benenne Sparte um zu Kategorie – die Suche rechts daneben. Die Smileys bleiben in der Reihe,
 *    ‚Von Hand freigegeben‘ muss dazukommen.“
 * Alle Namen und Nummern erfunden. Den ganzen Ablauf mit Datenbank prüft der Ablauf-Test „v466.“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v466 – in der Einarbeitung wartet weiter jedes Gespräch – auch die grünen", () => {
  it("die Bewertung hält alles an, was in einer Kampagne der Einarbeitung liegt – nichts wird von selbst freigegeben oder verkauft", () => {
    const server = read("./call-qa.ts");
    // v493 (Wunsch vom 11.12.: „ein neues Level in der Einarbeitung … die grünen sollen dann automatisch freigegeben werden“): in Stufe 1 wartet weiter jedes Gespräch (wie seit dem 09.12.);
    // nur in Stufe 2 – je Kampagne, mit Rückfrage eingeschaltet – gibt die KI grüne Gespräche selbst frei, die nach dem Umschalten ankommen
    expect(server).toContain('const aiDecision = decision; if (trainingCovers(config, call.campaign)) { const stage = await trainingLevelOf(db, call.tenantId, call.campaign); if (!(decision === "freigegeben" && greenGoesAlone(stage.level, stage.since, call.createdAt))) decision = "pruefen"; }');
    expect(server).toContain("await applyDecision(db, config, callId, target, decision, evaluation, null);");
    expect(server).toContain("if (decision === \"freigegeben\" && config.autoDeliver) await deliverAfterApproval(db, call.tenantId, target.id, null, decidedAt);");
    // die zwischenzeitlich gebaute Automatik („Grün gibt die KI selbst frei“) ist wieder ganz heraus – Wunsch vom 09.12.: „Die Grünen müssen auch erst kontrolliert werden“
    for (const file of ["./call-qa.ts", "./call-training.ts", "./routers.ts", "../shared/call-training.ts", "../drizzle/schema.ts", "../client/src/components/CallTrainingSetup.tsx", "../client/src/components/CallTraining.tsx"]) expect(read(file)).not.toMatch(/onlyFlagged|trainingOnlyFlagged|greenByAi|trainingSellsGreen|Nur Orange und Rot/);
  });
});

describe("v466 – „Wer hört?“ und „darf vorspulen“", () => {
  it("gespeicherte Personen: Liste aus { id, skip } oder nur Nummern – jede Person einmal, Unsinn fällt weg", () => {
    expect(readListenerEntries([{ id: 7, skip: true }, 9, { id: 9, skip: false }, "12", { id: "x" }, null, -3, 0, 2.5])).toEqual([{ id: 7, skip: true }, { id: 9, skip: false }, { id: 12, skip: false }]);
    expect(readListenerEntries([{ id: 4, skip: false }, { id: 4, skip: true }])).toEqual([{ id: 4, skip: true }]);
    expect(readListeners([{ id: 7, skip: true }, 9])).toEqual([7, 9]); expect(readSkippers([{ id: 7, skip: true }, 9])).toEqual([7]);
    for (const nothing of [null, undefined, "", {}, 5]) { expect(readListeners(nothing)).toEqual([]); expect(readSkippers(nothing)).toEqual([]); }
    expect(readListeners(Array.from({ length: 80 }, (_, index) => index + 1))).toHaveLength(50); // höchstens 50
  });
  it("vorspulen darf nur, wer auch eingetragen ist", () => {
    expect(listenerEntries([3, 5], [5, 8])).toEqual([{ id: 3, skip: false }, { id: 5, skip: true }]); // 8 hört nicht → fällt weg
    const setup = { listeners: [3, 5], skippers: [5] };
    expect(listenerMaySkip(setup, 5)).toBe(true); expect(listenerMaySkip(setup, 3)).toBe(false); expect(listenerMaySkip(setup, 8)).toBe(false);
    expect(listenerMaySkip({ listeners: [3], skippers: [5] }, 5)).toBe(false); // Recht ohne Eintrag zählt nicht
    expect(listenerMaySkip(null, 5)).toBe(false); expect(listenerMaySkip(setup, null)).toBe(false);
  });
  it("jede Person bekommt nur ihre Kampagnen – wer nirgends eingetragen ist, alle der Einarbeitung", () => {
    const setups = [{ name: "Kampagne A", listeners: [1] }, { name: "Kampagne B", listeners: [2] }, { name: "Kampagne C", listeners: [] }];
    expect(campaignsForListener(setups, 1, null)).toEqual(["Kampagne A"]);
    expect(campaignsForListener(setups, 2, ["Kampagne A", "Kampagne B"])).toEqual(["Kampagne B"]);
    expect(campaignsForListener(setups, 3, null)).toBeNull(); // nirgends eingetragen, Einarbeitung für alle
    expect(campaignsForListener(setups, 3, ["Kampagne A", "Kampagne B"])).toEqual(["Kampagne A", "Kampagne B"]);
    expect(campaignsForListener([{ name: "Kampagne A", listeners: [1] }, { name: "Kampagne B", listeners: [1] }], 1, null)).toEqual(["Kampagne A", "Kampagne B"]);
    expect(campaignsForListener(setups, 1, ["kampagne a"])).toEqual(["Kampagne A"]); // Groß/klein egal
    expect(campaignsForListener(setups, 1, ["Kampagne B"])).toEqual(["Kampagne B"]); // ihre Kampagne ist nicht (mehr) in der Einarbeitung → wie alle anderen
  });
  it("die 100-%-Regel fragt an allen vier Stellen nach dem Sonderrecht der Kampagne", () => {
    const server = read("./call-qa.ts"); const plan = read("./call-release-plan.ts");
    expect(server.split("await listenerSkips(db, tenantId,").length - 1).toBe(3); // Antwort von Hand, Entscheidung, Gespräch öffnen
    expect(server).toContain("!listener.mayDecideUnheard && !(await listenerSkips(db, tenantId, listener.userId, record.campaign))");
    expect(server).toContain("!options.mayDecideUnheard && !(await listenerSkips(db, tenantId, userId, call.campaign))");
    expect(server).toContain("mayDecideUnheard: viewer ? viewer.mayDecideUnheard || (await listenerSkips(db, tenantId, viewer.userId, row.call.campaign))");
    expect(plan).toContain("!options.mayDecideUnheard && !(await listenerSkips(db, tenantId, userId, call.campaign))");
  });
  it("einstellen dürfen nur Inhaber und Admins – Qualitätskontrolle, Agenten und Kunden nicht", () => {
    const routers = read("./routers.ts");
    const list = (name: string) => routers.split("\n").find((line) => line.startsWith(`const ${name} = new Set([`)) ?? "";
    expect(list("ADMIN_ONLY_MUTATIONS")).toContain("\"saveCallTrainingSetup\"");
    expect(list("ADMIN_ONLY_QUERIES")).toContain("\"callTrainingSetups\""); expect(list("RESTRICTED_QUERIES")).toContain("\"callTrainingSetups\"");
    expect(list("PARTNER_QUERIES")).not.toContain("callTrainingSetups"); expect(list("OPERATOR_MUTATIONS")).not.toContain("saveCallTrainingSetup");
    expect(qualityMay("callTrainingSetups", false)).toBe(false); expect(qualityMay("saveCallTrainingSetup", true)).toBe(false);
    expect(agentMay("callTrainingSetups", false)).toBe(false); expect(agentMay("saveCallTrainingSetup", true)).toBe(false);
    expect(qualityMay("callTraining", false)).toBe(true); // die Karte „Einarbeitung“ sieht die Qualitätskontrolle weiter
  });
  it("Datenbank: eine neue Spalte an der Kampagne, nichts wird umgeschrieben", () => {
    const sql = read("../drizzle/0146_einarbeitung_je_person.sql");
    expect(sql.trim()).toBe("ALTER TABLE `callQaCampaigns` ADD `trainingListeners` json;");
    expect(sql).not.toMatch(/UPDATE|DELETE|DROP/i);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 146)).toMatchObject({ idx: 146, tag: "0146_einarbeitung_je_person" }); // v474: danach kam 0147 (Sperrliste)
    const schema = read("../drizzle/schema.ts");
    expect(schema).toContain("trainingListeners: json(\"trainingListeners\")");
  });
  it("Karte „Einarbeitung“: Wer eingetragen ist, liest „du hörst …“ – der Satz darunter bleibt „Die KI schlägt vor, ein Mensch entscheidet.“", () => {
    expect(listenerScopeText(["Kampagne A"])).toBe("du hörst „Kampagne A“"); expect(listenerScopeText(["Kampagne A", "Kampagne B"])).toBe("du hörst „Kampagne A“ und „Kampagne B“");
    expect(listenerScopeText(["Kampagne A", "Kampagne B", "Kampagne C"])).toBe("du hörst „Kampagne A“, „Kampagne B“ und „Kampagne C“"); expect(listenerScopeText(null)).toBe("du hörst alle Kampagnen");
    const card = read("../client/src/components/CallTraining.tsx");
    expect(card).toContain("data.assigned ? listenerScopeText(data.campaigns) : trainingScopeText(data.campaigns)");
    expect(card).toContain("<>Die KI schlägt vor, ein Mensch entscheidet. <b>");
  });
});

describe("v466 – „Von Hand freigegeben“ in der Reihe der Smileys", () => {
  const row = (id: number, decision: string | null, decidedBy: string | null, agentName = "Agent Eins"): OverviewRow => ({ id, status: decision ? "bewertet" : "eingegangen", decision, decidedBy, score: 80, agentName, startedAt: new Date(2026, 11, 9, 10, id), durationSeconds: 120 });
  it("zählt nur freigegebene Gespräche, die ein Mensch entschieden hat", () => {
    expect(isReleasedByHand({ decision: "freigegeben", decidedBy: "manuell" })).toBe(true);
    expect(isReleasedByHand({ decision: "freigegeben", decidedBy: "automatisch" })).toBe(false);
    expect(isReleasedByHand({ decision: "zurueckgewiesen", decidedBy: "manuell" })).toBe(false); // von Hand, aber nicht freigegeben
    expect(isReleasedByHand({ decision: "freigegeben" })).toBe(false);
    const overview = summarizeCalls([row(1, "freigegeben", "manuell"), row(2, "freigegeben", "automatisch"), row(3, "pruefen", "automatisch"), row(4, "zurueckgewiesen", "manuell"), row(5, null, null), row(6, "freigegeben", "manuell", "Agent Zwei")]);
    expect(overview).toMatchObject({ total: 6, approved: 3, approvedByHand: 2, review: 1, rejected: 1, open: 1 });
    expect(summarizeCalls([row(1, "freigegeben", "manuell"), row(6, "freigegeben", "manuell", "Agent Zwei")], { agentName: "Agent Zwei" })).toMatchObject({ total: 1, approved: 1, approvedByHand: 1 }); // folgt dem Agenten-Filter
    expect(summarizeCalls([]).approvedByHand).toBe(0);
  });
  it("der Filter schickt „freigegeben“ plus „von Hand“ – die anderen Zähler wie bisher", () => {
    expect(BY_HAND).toBe("von_hand"); expect(FILTER_LABEL[BY_HAND]).toBe("Von Hand freigegeben"); expect(FILTER_LABEL.pruefen).toBe("Zur Prüfung");
    expect(decisionFilterInput(BY_HAND)).toEqual({ decision: "freigegeben", byHand: true, failedOpen: null /* v577 */ });
    expect(decisionFilterInput("zurueckgewiesen")).toEqual({ decision: "zurueckgewiesen", byHand: null, failedOpen: null /* v577 */ });
    expect(decisionFilterInput("")).toEqual({ decision: null, byHand: null, failedOpen: null /* v577 */ });
    const server = read("./call-qa.ts");
    expect(server).toContain("if (filter.byHand) conditions.push(eq(callRecords.decision, \"freigegeben\"), eq(callRecords.decidedBy, \"manuell\"));");
    expect(read("./routers.ts")).toContain("byHand: z.boolean().nullable().optional()");
  });
  it("Oberfläche: Kampagne und Agent stehen in der Leiste, „Kategorien“ heißt in den Gesprächen „Kategorie“ (die Suche stand bis v468 rechts daneben – seit v469 wieder unter den Smileys)", () => {
    const list = read("../client/src/components/CallQaWorkspace.tsx"); const bar = read("../client/src/components/PeriodCategoryBar.tsx"); const board = read("../client/src/components/AgentLeaderboard.tsx");
    expect(list).toContain("categoryCaption={CALL_BAR_CATEGORY.caption} categoryWords={CALL_BAR_CATEGORY.words}"); expect(board).toContain("categoryCaption={CALL_BAR_CATEGORY.caption} categoryWords={CALL_BAR_CATEGORY.words}");
    expect(read("../client/src/lib/callBar.ts")).toContain("caption: \"Kategorie\", words: { all: \"Alle Kategorien\", choose: \"Kategorien wählen\", many: \"Kategorien\", picked: \"Gewählte Kategorien\" }");
    expect(bar).toContain("categoryCaption = \"Kategorie\""); // seit v483 auch im Dashboard „Kategorie“ (bis v482 „Sparten“)
    expect(list).toContain("<select aria-label=\"Kampagne\" value={campaign}"); expect(list).toContain("<AgentPicker variant=\"bar\"");
    expect(list).not.toContain("gq-bar-search"); expect(list).toContain("<div className=\"gq-tools-search\" role=\"search\"><CallSearchBox"); // seit v469 wieder unter den Smileys
    expect(list).not.toContain("className=\"cq-campaign-row\""); expect(list).not.toContain("className=\"gq-search-row\""); expect(list).not.toContain("className=\"gq-agent-row\"");
    expect(list).toContain("...decisionFilterInput(decision)");
    expect(read("../client/src/components/CallScoreboard.tsx")).toContain("<b>{FILTER_LABEL[BY_HAND]}</b><strong>{(overview?.approvedByHand ?? 0).toLocaleString(\"de-DE\")}</strong>");
  });
});
