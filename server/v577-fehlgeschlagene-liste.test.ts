import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BY_HAND, decisionFilterInput, FAILED_FILTER, FILTER_LABEL } from "../shared/call-overview";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Version 577 – Qualitätskontrolle (Bild vom 29.12., 15:42: „ich will das hier als Liste haben, wo ich alle Leads so sehe wie die bei Freigegeben etc. –
 * die Fehlgeschlagenen genau so anzeigen“): Der Knopf „Fehlgeschlagene Gespräche“ filtert jetzt auch die Liste – darunter stehen die fehlgeschlagenen
 * Gespräche wie bei den Smileys; die Übersicht darüber bleibt, ohne die kleine Liste „Welche:“ der offenen.
 */
describe("Version 577 – fehlgeschlagene Gespräche als Liste wie bei „Freigegeben“", () => {
  it("Filter: „fehlgeschlagen“ schickt failedOpen – ohne Ergebnis und ohne „von Hand“", () => {
    expect(FAILED_FILTER).toBe("fehlgeschlagen"); expect(FILTER_LABEL[FAILED_FILTER]).toBe("Fehlgeschlagen");
    expect(decisionFilterInput(FAILED_FILTER)).toEqual({ decision: null, byHand: null, failedOpen: true });
    expect(decisionFilterInput(BY_HAND)).toEqual({ decision: "freigegeben", byHand: true, failedOpen: null });
    expect(decisionFilterInput("pruefen")).toEqual({ decision: "pruefen", byHand: null, failedOpen: null });
  });

  it("Server: listCalls nimmt failedOpen – nur fehlgeschlagene, die nicht als erledigt markiert sind (wie die Zahl der Übersicht)", () => {
    const routers = read("./routers.ts"); const qa = read("./call-qa.ts");
    expect(routers).toContain("/** v577: nur fehlgeschlagene, nicht als erledigt markierte */ failedOpen: z.boolean().nullable().optional(),");
    expect(qa).toContain('if (filter.failedOpen) conditions.push(eq(callRecords.status, "fehlgeschlagen"), isNull(callRecords.failedDoneAt));');
    // dieselben Gespräche wie die Übersicht: dort status = fehlgeschlagen und ohne failedDoneAt
    expect(qa).toContain('eq(callRecords.status, "fehlgeschlagen"), isNull(callRecords.failedDoneAt))).orderBy(desc(callRecords.createdAt)).limit(limit);');
  });

  it("Oberfläche: der Knopf ist Filter und Übersicht zugleich – an, blass bei einem anderen Filter; die Liste zeigt die Gespräche wie sonst", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    expect(page).toContain("const failedMode = decision === FAILED_FILTER;");
    expect(page).toContain("const [showHub, setShowHub] = useState(() => decision === FAILED_FILTER);");
    expect(page).toContain('const toggleHub = () => { if (failedMode) { onDecision(""); setShowHub(false); return; }');
    expect(page).toContain("onDecision(FAILED_FILTER); setShowHub(true); setShowPlanned(false);");
    expect(page).toContain('${failedMode ? " is-on" : ""}`} aria-pressed={failedMode} aria-expanded={showHub} aria-controls="gq-hub"');
    expect(page).toContain("onDecision={pickDecision} extra=");
    expect(page).toContain("const pickDecision = (next: DecisionFilter) => { onDecision(next); if (next !== FAILED_FILTER) setShowHub(false); };");
    // über der Liste nur noch die erledigten als kleine Liste – die offenen stehen unten
    expect(page).toContain("const failedCallsLine = (group: FailedCallGroup | undefined, keep = false) => (failedMode && !keep ? null :");
    expect(page).toContain("{failedCallsLine(failedCalls?.done, true)}");
    expect(page).toContain('unten in der Liste – wie bei „Freigegeben“. Ein Klick öffnet {failedTotal === 1 ? "es" : "eins"}.');
    expect(page).toContain('"Die Liste zeigt nur fehlgeschlagene Gespräche" /* v577 */');
    expect(page).toContain('{decision === FAILED_FILTER && failed?.done ? " Als erledigt markierte stehen nicht dabei." : ""}');
    expect(page).toContain('onClick={() => pickDecision("")}>Alle zeigen</button>');
    expect(page).toContain("decision === FAILED_FILTER ? failed?.total ?? 0 /* v577 */");
    expect(page).toContain("failedMode ? <>Keine fehlgeschlagenen Gespräche");
    expect(page).toContain('<span className="gq-failed-tag" title={error ?? "Fehlgeschlagen"}><TriangleAlert aria-hidden="true" />Fehlgeschlagen</span>');
    expect(page).toContain("...decisionFilterInput(decision)");
  });

  it("Aussehen: Knopf an wie ein Smiley, blass bei einem anderen Filter; „Fehlgeschlagen“ beim Ergebnis – nur Farben aus dem Schema", () => {
    const css = read("../client/src/gespraeche.css"); const block = css.slice(css.indexOf("Version 577 – „Fehlgeschlagene Gespräche“ filtert auch die Liste"));
    expect(block.length).toBeGreaterThan(100);
    expect(block).toContain(".gq-tally.has-filter .gq-tally-item.is-failed:not(.is-on){opacity:.55}");
    expect(block).toContain(".gq-failed-tag{display:inline-flex;");
    expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
  });

  it("Vorschau und Hilfe", () => {
    const demo = read("../client/src/demo/failed-call-filter.ts");
    expect(demo).toContain('return call.status === "fehlgeschlagen" && !call.failedDoneAt;');
    const backend = read("../client/src/demo/backend.ts"); expect(backend).toContain("registerFailedCallFilter({ procedures, store: () => store });");
    for (const ask of ["ich will die fehlgeschlagenen als Liste sehen wie bei freigegeben", "wo sehe ich die fehlgeschlagenen Gespräche", "fehlgeschlagene genau so anzeigen"]) expect(helpAnswer(ask), ask).toContain("Fehlgeschlagene Gespräche als Liste (seit Version 577)");
    expect(helpAnswer("Fehlgeschlagene neu bewerten")).not.toContain("seit Version 577)\n");
  });
});
