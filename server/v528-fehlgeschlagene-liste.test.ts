/**
 * v528 – welche Gespräche fehlgeschlagen sind (Wunsch vom 21.12., 16:04, mit Bild der Übersicht: „Ich will außerdem auch hier, dass angezeigt wird, welche
 * Gespräche fehlgeschlagen sind, damit ich das nachvollziehen kann“). Je Grund die Gespräche – die neuesten zuerst, höchstens 30, mit Tag, Uhrzeit und
 * Kampagne; dieselbe Aufteilung wie die Zahlen (erledigt, wird gerade von selbst neu versucht, Grund). Alle Werte erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FAILED_CALLS_SHOWN, failedCallLists, summarizeFailed } from "../shared/call-failure";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const now = new Date("2026-12-21T15:00:00Z").getTime();
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000);
const row = (id: number, error: string | null, hours: number, patch: Record<string, unknown> = {}) => ({ id, error, createdAt: hoursAgo(hours), startedAt: hoursAgo(hours), failedDoneAt: null as Date | null, campaign: "Aroundhome PV", ...patch });

describe("Version 528 – welche Gespräche fehlgeschlagen sind", () => {
  it("je Grund die Gespräche, die neuesten zuerst – dieselbe Aufteilung wie die Zahlen", () => {
    const rows = [
      row(1, "Aufnahme konnte nicht geladen werden (HTTP 404)", 30),
      row(2, "Aufnahme konnte nicht geladen werden (HTTP 404)", 26, { campaign: " Wattfox " }),
      row(3, "Keine Aufnahme mitgeschickt", 50, { campaign: null }),
      row(4, "Aufnahme konnte nicht geladen werden (HTTP 404)", 40, { failedDoneAt: hoursAgo(1) }),
    ];
    const lists = failedCallLists(rows, now);
    const summary = summarizeFailed(rows, null, now);
    for (const item of summary.kinds) expect(lists.kinds[item.kind]!.calls.length + lists.kinds[item.kind]!.more, item.kind).toBe(item.count);
    expect(lists.done.calls.map((call) => call.id)).toEqual([4]); expect(summary.done).toBe(1);
    const all = Object.values(lists.kinds).flatMap((group) => group!.calls);
    expect(all.find((call) => call.id === 2)).toEqual({ id: 2, at: hoursAgo(26).toISOString(), campaign: "Wattfox" });
    expect(all.find((call) => call.id === 3)?.campaign).toBeNull();
    const first = Object.values(lists.kinds).find((group) => group!.calls.length === 2)!; expect(first.calls.map((call) => call.id)).toEqual([2, 1]); // neueste zuerst
    expect(lists.auto).toEqual({ calls: [], more: 0 });
  });

  it("höchstens 30 je Grund – der Rest als Zahl", () => {
    const rows = Array.from({ length: FAILED_CALLS_SHOWN + 7 }, (_, index) => row(index + 1, "Keine Aufnahme mitgeschickt", 30 + index));
    const group = Object.values(failedCallLists(rows, now).kinds)[0]!;
    expect(group.calls).toHaveLength(30); expect(group.more).toBe(7); expect(group.calls[0].id).toBe(1);
  });

  it("Oberfläche: unter jedem Grund „Welche:“ – ein Klick öffnet das Gespräch; nur bei offener Übersicht geladen", () => {
    const screen = read("../client/src/components/CallQaWorkspace.tsx");
    expect(screen).toContain("trpc.leadops.failedCallsList.useQuery(outcomeFilter, { retry: false, enabled: showHub && !agentView," /* v544: auch die Qualitätskontrolle */);
    expect(screen).toContain("{failedCallsLine(failedCalls?.kinds[item.kind])}"); expect(screen).toContain("{failedCallsLine(failedCalls?.auto)}"); expect(screen).toContain("{failedCallsLine(failedCalls?.done, true)}"); // v577: die erledigten bleiben als kleine Liste
    expect(read("./routers.ts")).toContain("failedCallsList: leadopsProcedure.input(");
    expect(read("../client/src/gespraeche.css").split("/* Version 528 – welche Gespräche fehlgeschlagen sind")[1]).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("Hilfe: „Welche Gespräche sind fehlgeschlagen?“", () => {
    for (const ask of ["Welche Gespräche sind fehlgeschlagen?"]) expect(helpAnswer(ask), ask).toContain("Welche Gespräche fehlgeschlagen sind (seit Version 528)");
    for (const ask of ["wo sehe ich welche gespräche fehlgeschlagen sind", "fehlgeschlagene gespräche liste"]) expect(helpAnswer(ask), ask).toContain("Fehlgeschlagene Gespräche als Liste (seit Version 577)"); // v577: die Liste wie bei „Freigegeben“
  });
});
