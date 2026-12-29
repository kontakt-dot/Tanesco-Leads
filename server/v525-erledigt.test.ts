import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { failedDoneLine, failedDoneQuestion, summarizeFailed } from "../shared/call-failure";
import { qualityMay } from "../shared/quality-role";
import { agentMay } from "../shared/agent-role";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 525 – Wünsche vom 17.12.:
 *  • 15:27 (Bild „1 Gespräch für Wattfox GmbH ging an Around Home GmbH“): „diese Anzeige kommt immer noch – wieso?“ → welche Gespräche es sind, mit Zeit, zum Öffnen
 *  • 15:30 (Bild Zentrale: „108 fehlgeschlagen … 96 wieder fehlgeschlagen“): „die werden als fehlgeschlagen angezeigt, ich will dass man das erledigen kann“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const body = (text: string, start: string, end: string) => { const from = text.indexOf(start); expect(from, start).toBeGreaterThanOrEqual(0); return text.slice(from, text.indexOf(end, from) + end.length); };
const now = Date.parse("2026-12-17T15:00:00Z"); const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000);

describe("Version 525 – fehlgeschlagene als erledigt markieren", () => {
  it("erledigte zählen extra – nicht bei den offenen, nicht bei den Gründen", () => {
    const note = "Aufzeichnung konnte nicht geladen werden (HTTP 404). Neuer Versuch folgt automatisch (Versuch 1/8).";
    const overview = summarizeFailed([
      { error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", createdAt: hoursAgo(30), failedDoneAt: hoursAgo(1) },
      { error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", createdAt: hoursAgo(30), failedDoneAt: null },
      { error: "Keine Aufzeichnungs-URL übergeben.", createdAt: hoursAgo(5) },
      { error: note, createdAt: hoursAgo(2) },
    ], null, now);
    expect(overview).toMatchObject({ total: 3, actionable: 2, autoRetrying: 1, done: 1 });
    expect(overview.kinds.map((item) => [item.kind, item.count])).toEqual([["aufnahme", 1], ["keine_aufnahme", 1]]);
    expect(summarizeFailed([{ error: "x", createdAt: hoursAgo(1), failedDoneAt: hoursAgo(1) }], null, now)).toMatchObject({ total: 0, actionable: 0, done: 1, kinds: [] });
    expect(failedDoneLine(96)).toBe("96 fehlgeschlagene Gespräche sind als erledigt markiert"); expect(failedDoneLine(1)).toBe("1 fehlgeschlagenes Gespräch ist als erledigt markiert");
    expect(failedDoneQuestion(96)).toBe("Diese 96 fehlgeschlagenen Gespräche als erledigt markieren? Sie zählen dann nicht mehr unter „Fehlgeschlagene Gespräche“. In der Liste bleiben sie, mit „erledigt“ – „zurücknehmen“ macht sie wieder offen.");
  });
  it("Server: markieren, zurücknehmen, „Fehlgeschlagene neu bewerten“ lässt erledigte draußen, „Neu bewerten“ macht sie wieder offen", () => {
    const qa = read("./call-qa.ts"); const routers = read("./routers.ts");
    const mark = body(qa, "export async function markFailedCallsDone(", "\n}\n");
    expect(mark).toContain("rows.filter((row) => !row.failedDoneAt && !autoRetryPending(row.error, row.createdAt, now))"); expect(mark).toContain("failedDoneAt: new Date(now), failedDoneBy: userId");
    expect(mark).toContain('eq(callRecords.status, "fehlgeschlagen")');
    expect(body(qa, "export async function undoFailedCallsDone(", "\n}\n")).toContain("failedDoneAt: null, failedDoneBy: null");
    expect(body(qa, "export async function retryFailedCalls(", "\n}\n")).toContain("!row.failedDoneAt && !autoRetryPending");
    expect(body(qa, "export async function reevaluateCalls(", "\n}\n")).toContain('error: null, failedDoneAt: null, failedDoneBy: null');
    expect(routers).toContain("await callQa.reopenFailedCall(db, tenant.id, input.callId); /* v525: neu bewertet = nicht mehr erledigt */ return callQa.processCall(db, input.callId);");
    expect(routers).toContain("markFailedCallsDone: leadopsProcedure.input("); expect(routers).toContain("undoFailedCallsDone: leadopsProcedure.input(");
    // nur Inhaber und Admins – die Qualitätskontrolle und Agenten nicht (am Server gesperrt)
    for (const name of ["markFailedCallsDone", "undoFailedCallsDone"]) { expect(qualityMay(name, true)).toBe(false); expect(agentMay(name, true)).toBe(false); }
    // Datenbank: zwei leere Spalten – nichts wird nachträglich gesetzt
    const sql = read("../drizzle/0154_fehlgeschlagen_erledigt.sql"); expect(sql).toContain("ALTER TABLE `callRecords` ADD `failedDoneAt` timestamp NULL;"); expect(sql).toContain("ALTER TABLE `callRecords` ADD `failedDoneBy` int NULL;");
    expect(JSON.parse(read("../drizzle/meta/_journal.json")).entries.find((entry: { tag: string }) => entry.tag === "0154_fehlgeschlagen_erledigt")).toMatchObject({ idx: 154, tag: "0154_fehlgeschlagen_erledigt" }); // v538: nicht mehr die letzte
    expect(read("../drizzle/schema.ts")).toContain('failedDoneAt: timestamp("failedDoneAt"), failedDoneBy: int("failedDoneBy")');
  });
  it("Zentrale: Knopf „Erledigt“ mit Rückfrage, Zeile mit „zurücknehmen“; in der Liste „Erledigt · …“", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("if (!(await confirmAction(failedDoneQuestion(amount), { confirmLabel: DONE_LABEL }))) return; markFailedDone.mutate(outcomeFilter);");
    expect(page).toContain('<Button size="sm" variant="ghost" className="gq-failed-done-button" disabled={markFailedDone.isPending || Boolean(failed?.retry?.running) || !failed || failed.actionable === 0} title={FAILED_DONE_HINT} onClick={() => void askFailedDone()}>{DONE_LABEL}</Button>');
    expect(page).toContain('{failed?.done ? <div className="gq-failed-done">{failedDoneLine(failed.done)}.{!quality && <> <button type="button" className="gq-outcome-undo" disabled={undoFailedDone.isPending} onClick={() => undoFailedDone.mutate(outcomeFilter)}>zurücknehmen</button></>}{failedCallsLine(failedCalls?.done, true)}</div> : null}' /* v577: die erledigten bleiben als kleine Liste; v544: „zurücknehmen“ nur für Inhaber und Admins; v546: div – darin steht die Liste */); // v528: dahinter welche
    expect(page).toContain('{ cls: "", text: `Erledigt · ${error}` }');
    expect(page).toContain('"Keine offenen fehlgeschlagenen Gespräche"');
  });
  it("Hilfe: erledigen und wieder zurücknehmen", () => {
    expect(helpAnswer("Wie kann ich fehlgeschlagene Gespräche erledigen?")).toContain("„Erledigt“");
  });
});

describe("Version 525 – welche Gespräche beim falschen Käufer liegen", () => {
  it("die Zahlen bringen die neuesten 30 mit Zeit mit – ein Klick öffnet das Gespräch", () => {
    const qa = read("./call-qa.ts"); const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(qa).toContain("export const WRONG_CALLS_SHOWN = 30;");
    const summary = body(qa, "export async function callOutcomeSummary(", "\n}\n");
    expect(summary).toContain('rows.filter((row) => row.leadOutcome?.kind === "anderer_kaeufer").slice(0, WRONG_CALLS_SHOWN)'); expect(summary).toContain("capped: false, wrongCalls };");
    expect(page).toContain('className="gq-outcome-open"'); expect(page).toContain("onClick={() => onOpen(call.id)}>{wrongMoment(call.startedAt)}</button>");
    expect(page).toContain('{item.count === 1 ? "Welches:" : "Welche:"}');
  });
});
