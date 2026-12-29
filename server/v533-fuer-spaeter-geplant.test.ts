/**
 * v533 – Wunsch vom 21.12., 18:30: „… bei Zur Prüfung bei der Qualitätskontrolle, da sind ja welche für später geplant. Dort will ich, dass du auch ein eigenes
 * Menü machst, wo man sieht, welche für später geplant sind, neben oder vor Fehlgeschlagene Gespräche.“ Alle Angaben sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLANNED_CALLS_SHOWN, PLANNED_LABEL, plannedCallLists, plannedWhen } from "../shared/call-failure";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const row = (id: number, patch: Record<string, unknown> = {}) => ({ id, plannedReleaseAt: null, plannedReleaseSell: false, plannedReleaseError: null, decision: "pruefen", startedAt: "2026-12-21T10:00:00.000Z", createdAt: "2026-12-21T10:01:00.000Z", campaign: "Beispiel-Kampagne", agentName: "Agent Beispiel", ...patch });

describe("Version 533 – „Für später geplant“", () => {
  it("die geplanten Freigaben – die früheste zuerst; „Freigabe & Verkauf“ erkennbar; mehr als 50 → „weitere“", () => {
    const lists = plannedCallLists([
      row(1, { plannedReleaseAt: "2026-12-23T07:00:00.000Z" }), row(2, { plannedReleaseAt: new Date("2026-12-22T07:00:00.000Z"), plannedReleaseSell: true }), row(3), row(4, { decision: "freigegeben" }),
    ]);
    expect(lists.total).toBe(2); expect(lists.more).toBe(0);
    expect(lists.calls.map((call) => [call.id, call.plannedAt, call.sell])).toEqual([[2, "2026-12-22T07:00:00.000Z", true], [1, "2026-12-23T07:00:00.000Z", false]]);
    expect(lists.calls[0]).toMatchObject({ at: "2026-12-21T10:00:00.000Z", campaign: "Beispiel-Kampagne", agent: "Agent Beispiel" });
    const many = plannedCallLists(Array.from({ length: 60 }, (_, index) => row(index + 1, { plannedReleaseAt: new Date(Date.UTC(2026, 11, 22, 7, index)).toISOString() })));
    expect(many.total).toBe(60); expect(many.calls.length).toBe(PLANNED_CALLS_SHOWN); expect(many.more).toBe(10); expect(many.calls[0].id).toBe(1);
  });

  it("nicht geklappt: nur die noch zu prüfen sind (nicht freigegeben, nicht zurückgewiesen), die neuesten zuerst", () => {
    const lists = plannedCallLists([
      row(1, { plannedReleaseError: "21.12. 08:00: Der Lead fehlt" }), row(2, { plannedReleaseError: "Fehler", decision: "freigegeben" }), row(3, { plannedReleaseError: "Fehler", decision: "zurueckgewiesen" }),
      row(4, { plannedReleaseError: "Noch einer", startedAt: "2026-12-21T12:00:00.000Z" }), row(5, { plannedReleaseError: "   " }),
    ]);
    expect(lists.total).toBe(0); expect(lists.failed.map((call) => [call.id, call.error])).toEqual([[4, "Noch einer"], [1, "21.12. 08:00: Der Lead fehlt"]]);
  });

  it("Zeit in Worten (deutsche Zeit) und der Name", () => {
    expect(plannedWhen("2026-12-22T07:00:00.000Z")).toBe("Di 22.12., 08:00 Uhr");
    expect(plannedWhen("kaputt")).toBe("ohne Zeit"); expect(PLANNED_LABEL).toBe("Für später geplant");
  });

  it("Oberfläche: Knopf in der Reihe mit den Smileys, vor „Fehlgeschlagene Gespräche“; öffnet die Liste darunter, nur eine Übersicht offen", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    const tally = page.slice(page.indexOf('<div className="gq-tally-row">'), page.indexOf('<div className="gq-tools-row">'));
    expect(tally.indexOf("gq-planned-button")).toBeGreaterThan(0); expect(tally.indexOf("gq-planned-button")).toBeLessThan(tally.indexOf("gq-hub-button"));
    expect(tally).toContain('aria-controls="gq-planned"'); expect(tally).toContain("onClick={togglePlanned}"); expect(tally).toContain("<b>{PLANNED_LABEL}</b>");
    expect(page).toContain("const togglePlanned = () => { if (!showPlanned) void utils.leadops.plannedCallsList.invalidate(); setShowPlanned(!showPlanned); setShowHub(false); };");
    expect(page).toContain("onDecision(FAILED_FILTER); setShowHub(true); setShowPlanned(false);"); // v577: der Knopf filtert auch die Liste
    expect(page).toContain('{showPlanned && !agentView && <section className="gq-planned-panel" id="gq-planned" aria-label={PLANNED_LABEL}>' /* v544: auch die Qualitätskontrolle */);
    expect(page.split("void plannedUtils.leadops.plannedCallsList.invalidate();").length - 1).toBe(2); // planen und aufheben
  });

  it("Server: eigene Abfrage, unabhängig vom Zeitraum, nur sichtbare Kampagnen; Agenten bekommen nichts", () => {
    const qa = read("./call-qa.ts"); const body = qa.slice(qa.indexOf("export async function plannedCallsList("), qa.indexOf("/**\n * v525 (Wunsch vom 17.12., 15:30"));
    expect(body).toContain("or(isNotNull(callRecords.plannedReleaseAt), isNotNull(callRecords.plannedReleaseError))"); expect(body).not.toContain("callPeriodRange");
    expect(body).toContain("inArray(callRecords.campaign, filter.campaigns)");
    const routers = read("./routers.ts"); expect(routers).toContain("plannedCallsList: leadopsProcedure.query(");
    expect(routers).toContain("if (agentScopes.get(tenant)) return { total: 0, calls: [], more: 0, failed: [] }; return callQa.plannedCallsList(db, tenant.id, { campaigns: await visibleCampaignsOf(db, tenant) });");
    const css = read("../client/src/gespraeche.css"); const part = css.slice(css.indexOf("/* Version 533")); expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("Hilfe: „Wo sehe ich, welche für später geplant sind?“", () => {
    for (const question of ["Wo sehe ich, welche für später geplant sind?", "Liste der geplanten Freigaben"]) expect(helpAnswer(question), question).toContain("„Für später geplant“ (seit Version 533)");
  });
});
