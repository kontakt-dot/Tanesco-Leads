import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { autoRetryPending, failureKindOf, retryProgressLine, summarizeFailed } from "../shared/call-failure";

/**
 * Version 523 – Wünsche vom 17.12., 14:33/14:34: „Diese Anzeige mit den 108 fehlgeschlagenen funktioniert irgendwie auch nicht. Korrigier das mal.“ –
 * „baue diese Mitteilungen besser ein … so 'n Knopf … wie so 'ne Art Zentrale … nicht einfach so random oben eingeblendet“ – „Die letzten 1.000 Gespräche macht auch keinen Sinn.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const body = (source: string, start: string, end: string) => { const from = source.indexOf(start); expect(from).toBeGreaterThan(-1); return source.slice(from, source.indexOf(end, from + start.length)); };
const now = Date.UTC(2026, 11, 17, 14, 0);
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000);

describe("v523 – warum ein Gespräch fehlgeschlagen ist", () => {
  it("Gründe in einfachen Worten", () => {
    expect(failureKindOf("Aufzeichnung konnte nicht geladen werden (HTTP 404).")).toBe("aufnahme");
    expect(failureKindOf("Die Aufnahme ist unter dem Link noch nicht abrufbar: Die Seite enthält (noch) keine Audio-Datei. Neuer Versuch folgt automatisch (Versuch 8/8).")).toBe("aufnahme");
    expect(failureKindOf("Keine Aufzeichnungs-URL übergeben.")).toBe("keine_aufnahme");
    expect(failureKindOf("Transkript ist leer.")).toBe("leer");
    expect(failureKindOf("Transkription (OpenAI) fehlgeschlagen: HTTP 400 file too large")).toBe("text");
    expect(failureKindOf("Die KI-Anfrage ist fehlgeschlagen (HTTP 500)")).toBe("ki");
    expect(failureKindOf("Unbekannter Fehler")).toBe("sonst"); expect(failureKindOf(null)).toBe("sonst");
  });
  it("„Neuer Versuch folgt automatisch“ zählt nur, solange der automatische Versuch noch kommt (24 Stunden) – danach lässt es sich neu bewerten", () => {
    const note = "Aufzeichnung konnte nicht geladen werden (HTTP 404). Neuer Versuch folgt automatisch (Versuch 3/8).";
    expect(autoRetryPending(note, hoursAgo(2), now)).toBe(true);
    expect(autoRetryPending(note, hoursAgo(30), now)).toBe(false); // bis v522: für immer übersprungen
    expect(autoRetryPending("Aufzeichnung konnte nicht geladen werden (HTTP 404).", hoursAgo(1), now)).toBe(false);
    const overview = summarizeFailed([
      { error: note, createdAt: hoursAgo(2) }, { error: note, createdAt: hoursAgo(30) }, { error: "Aufzeichnung konnte nicht geladen werden (HTTP 410).", createdAt: hoursAgo(50) },
      { error: "Keine Aufzeichnungs-URL übergeben.", createdAt: hoursAgo(5) }, { error: "Unbekannter Fehler", createdAt: hoursAgo(5) },
    ], null, now);
    expect(overview).toMatchObject({ total: 5, actionable: 4, autoRetrying: 1 });
    expect(overview.kinds.map((item) => [item.label, item.count])).toEqual([["Aufnahme beim Dialer nicht abrufbar", 2], ["Keine Aufnahme mitgeschickt", 1], ["Anderer Fehler", 1]]);
  });
  it("Fortschritt von „Neu bewerten“", () => {
    expect(retryProgressLine({ running: true, total: 108, done: 12, failedAgain: 3 })).toBe("Wird neu bewertet: 12 von 108 – 3 wieder fehlgeschlagen …");
    expect(retryProgressLine({ running: false, total: 108, done: 108, failedAgain: 100 })).toBe("Neu bewertet: 108. 8 haben geklappt, 100 wieder fehlgeschlagen (Grund oben).");
    expect(retryProgressLine({ running: false, total: 1, done: 1, failedAgain: 0 })).toBe("Neu bewertet: 1. 1 hat geklappt.");
  });
});

describe("v523 – Ablauf", () => {
  const qa = read("./call-qa.ts");
  it("„Neu bewerten“: alle der Auswahl ohne Grenze, nur gerade laufende automatische Versuche bleiben draußen, Fortschritt je Gespräch", () => {
    const retry = body(qa, "export async function retryFailedCalls(", "\n}\n");
    expect(retry).toContain("const rows = await failedCallRows(db, tenantId, filter);");
    expect(retry).toContain("rows.filter((row) => !row.failedDoneAt && !autoRetryPending(row.error, row.createdAt, now))"); // v525: ohne als erledigt markierte
    expect(retry).toContain("if (after?.status === \"fehlgeschlagen\") state.failedAgain += 1;");
    expect(retry).not.toContain("limit: 1000");
  });
  it("die Zahlen über die freigegebenen Gespräche zählen alles im Zeitraum – kein „die letzten 1000“", () => {
    const summary = body(qa, "export async function callOutcomeSummary(", "\n}\n");
    expect(summary).toContain("approvedRowsWithOutcome(db, tenantId, filter)"); expect(summary).toContain("capped: false"); expect(summary).not.toContain("limit: 1000");
    for (const name of ["export async function sendCallsToCampaignBuyer(", "export async function markOtherBuyerCallsDone("]) expect(body(qa, name, "\n}\n")).toContain("approvedRowsWithOutcome(db, tenantId, filter)");
  });
  it("Aufnahme später holen: noch nicht fällige halten die fälligen nicht mehr auf", () => {
    const waiting = body(qa, "export async function retryWaitingRecordings(", "\n}\n");
    expect(waiting).toContain(".limit(Math.max(max, 200))"); expect(waiting).toContain("if (handled >= max) break;");
  });
  it("Oberfläche: Knopf „Zentrale“ mit Zahl; die Zeilen stehen nur noch in der Zentrale, nicht mehr über der Liste", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("<b>{HUB_LABEL}</b><strong className=\"gq-hub-count\">{hubCount.toLocaleString(\"de-DE\")}</strong>"); // v527: „Fehlgeschlagene Gespräche“ statt „Zentrale“; v531: oben bei den Smileys, die Zahl immer (auch 0)
    expect(page).toContain('{showHub && !agentView && <section className="gq-hub" id="gq-hub" aria-label={HUB_LABEL}>' /* v544: auch die Qualitätskontrolle (nur ansehen) */);
    const hub = body(page, '<section className="gq-hub" id="gq-hub"', "</section>}");
    expect(hub).toContain('className="gq-result-line gq-failed-line"'); expect(hub).toContain("gq-outcome-line"); expect(hub).toContain("retryProgressLine(failed.retry)");
    expect(page.split('className="gq-result-line gq-failed-line"').length).toBe(2); // nur einmal – in der Zentrale
    expect(page).not.toContain("summaryTitle(outcome, outcome.capped)");
    const routers = read("./routers.ts"); expect(routers).toContain("failedCallsOverview: leadopsProcedure.input(");
  });
});
