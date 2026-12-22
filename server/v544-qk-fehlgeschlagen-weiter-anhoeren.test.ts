import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RESUME_MIN_SECONDS, resumePoint } from "../shared/call-training";
import { QUALITY_MUTATIONS, QUALITY_QUERIES, qualityMay } from "../shared/quality-role";

/**
 * Version 544 – Wunsch vom 22.12., 17:52: „… bei der Qualitätskontrolle … sollen auch fehlgeschlagene Gespräche und die für später geplanten Gespräche angezeigt
 * werden. Und … wenn die Mitarbeiterin der Qualitätskontrolle sich ein Gespräch bis 25 % anhört und dann kurz die Seite verlässt … dass dann die 25 % gespeichert
 * bleiben, sodass sie nicht nochmal alles von neu anhören muss.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 544 – Qualitätskontrolle: fehlgeschlagene und geplante Gespräche, weiter anhören", () => {
  it("Weiter bei: am Ende dessen, was von Anfang an ohne Lücke gelaufen ist – sonst von vorn", () => {
    expect(resumePoint([[0, 30]], 120)).toBe(30); // 25 % angehört → weiter bei 0:30
    expect(resumePoint([[0, 30], [50, 60]], 120)).toBe(30); // die erste Lücke zählt
    expect(resumePoint([[0, 10], [10.3, 20]], 120)).toBe(20); // dicht hintereinander = eine Stelle
    expect(resumePoint([[0.8, 30]], 120)).toBe(30); // die erste Sekunde zählt ab 0
    expect(resumePoint([[10, 40]], 120)).toBeNull(); // der Anfang fehlt – von vorn
    expect(resumePoint([[0, RESUME_MIN_SECONDS - 1]], 120)).toBeNull(); // zu nah am Anfang
    expect(resumePoint([[0, 119.5]], 120)).toBeNull(); // schon bis zum Ende gehört – von vorn
    expect(resumePoint([], 120)).toBeNull(); expect(resumePoint([[0, 45]], null)).toBe(45); // Länge noch unbekannt
  });

  it("Qualitätskontrolle: darf fehlgeschlagene und geplante Gespräche sehen – „Neu bewerten“ und „Erledigt“ bleiben bei Inhaber und Admins", () => {
    for (const name of ["failedCallsOverview", "failedCallsList", "plannedCallsList"]) { expect(QUALITY_QUERIES.has(name)).toBe(true); expect(qualityMay(name, false)).toBe(true); expect(qualityMay(name, false, { leads: false })).toBe(true); }
    for (const name of ["retryFailedCalls", "markFailedCallsDone", "undoFailedCallsDone", "callOutcomeSummary"]) { expect(QUALITY_MUTATIONS.has(name)).toBe(false); expect(qualityMay(name, true)).toBe(false); }
    expect(qualityMay("callOutcomeSummary", false)).toBe(false); // was an welche Käufer ging, bleibt intern
  });

  it("Seite: Knöpfe „Für später geplant“ und „Fehlgeschlagene“ auch für die Qualitätskontrolle; dort nur die fehlgeschlagenen, ohne „Neu bewerten“/„Erledigt“", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("const planned = trpc.leadops.plannedCallsList.useQuery(undefined, { retry: false, enabled: !agentView /* v544: auch die Qualitätskontrolle */,");
    expect(page).toContain("const failedInfo = trpc.leadops.failedCallsOverview.useQuery(outcomeFilter, { retry: false, enabled: !agentView /* v544: auch die Qualitätskontrolle */,");
    expect(page).toContain("enabled: showHub && !agentView,"); expect(page).toContain("const outcomes = trpc.leadops.callOutcomeSummary.useQuery(outcomeFilter, { retry: false, enabled: !agentView && !quality,");
    expect(page).toContain("{showPlanned && !agentView && <section"); expect(page).toContain("{showHub && !agentView && <section");
    expect(page).toContain('{!quality && <div className="gq-hub-block"><h3>Freigegebene Gespräche</h3>'); expect(page).toContain("{failedTotal > 0 && !quality && <span className=\"gq-outcome-actions\">");
    expect(page).toContain("resumeAt={listen.resumeAt");
  });

  it("Abspieler: steht an der Stelle, bis zu der schon angehört wurde („Weiter bei …“, „Von vorne“) – auch nach kurzem Seitenwechsel im selben Fenster", () => {
    const player = read("../client/src/components/CallPlayer.tsx");
    expect(player).toContain("resumeAt?: number | null }>(function CallPlayer("); expect(player).toContain("if (!resumeAt || resumeAt <= 0 || usedRef.current) return;");
    expect(player).toContain("– bis dorthin schon angehört. <button type=\"button\" className=\"gq-link\" onClick={() => seek(0)}>Von vorne</button>");
    const tracker = read("../client/src/components/CallTraining.tsx");
    expect(tracker).toContain("const SESSION_HEARD = new Map<number, { ranges: HeardRange[]; length: number }>();"); expect(tracker).toContain("setResumeAt(resumePoint(ranges.current, length.current || null)); // v544");
    const css = read("../client/src/gespraeche.css"); const block = css.slice(css.indexOf("Version 544: Abspieler"));
    expect(block.length).toBeGreaterThan(50); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
describe("Version 544 – Hilfe", () => {
  it("„weiter-anhoeren-544“: findet die Fragen zur Qualitätskontrolle und zum Weiter-Anhören", () => {
    const help = HELP_TOPICS.find((item) => item.id === "weiter-anhoeren-544")!; expect(help).toBeTruthy();
    for (const question of ["Kann ich das Gespräch dort weiter anhören, wo ich aufgehört habe?", "Wird der Fortschritt beim Anhören gespeichert?", "Sieht die Qualitätskontrolle auch fehlgeschlagene Gespräche?", "Hat die Prüferin auch Zugang zu für später geplant?"]) expect(help.keys.test(question)).toBe(true);
    expect(help.keys.test("Werden Gespräche weitergeleitet, die ich anhören kann?")).toBe(false); // „weiterleiten“ ist etwas anderes
    expect(helpAnswer("Sieht die Qualitätskontrolle auch fehlgeschlagene Gespräche?")).toContain("Seit Version 544");
    expect(helpAnswer("Kann sie weiter anhören, wo sie aufgehört hat?")).toContain("Weiter bei 1:23 (25 %)");
    expect(help.answer).not.toMatch(/\b(tRPC|Query|Mutation|SESSION_HEARD|resumePoint)\b/);
  });
});
