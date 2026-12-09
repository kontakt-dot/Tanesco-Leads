import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * v449 – Frage vom 07.12. zum Abschnitt „Lead zu diesem Gespräch“ (v448): „Was ist das? Das brauchen wir nicht – und wo sind die Opt-ins hin?“
 * Der Abschnitt ist weg. „Neu bewerten“ und „Opt-in aus Gespräch“ stehen oben neben „Gespräch löschen“, „Lead-ID zuordnen“ gibt es nicht mehr.
 * Bei den Angaben stehen „Opt-in“ (gibt es einen Nachweis? „ansehen“ springt hin; ohne Lead: „wird mit der Freigabe angelegt“) und „Lead“.
 * Was „Freigeben“ und „Zurückweisen“ mit dem Lead machen, steht beim Drüberfahren am Knopf. Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../client/src/components/CallQaWorkspace.tsx");
const at = (needle: string) => { const index = page.indexOf(needle); expect(index, needle).toBeGreaterThan(-1); return index; };

describe("v449 – kein Abschnitt „Lead zu diesem Gespräch“ mehr", () => {
  it("der Abschnitt und „Lead-ID zuordnen“ sind weg – nach dem Feld oben kommen „Lead-Daten prüfen“ (seit v470) und dann Prüffragen und Kriterien", () => {
    expect(page).not.toContain("gq-lead-panel"); expect(page).not.toContain("<h2>Lead zu diesem Gespräch</h2>"); expect(page).not.toContain('aria-label="Lead-ID zuordnen"'); expect(page).not.toContain("linkCallToLead");
    expect(page).not.toContain("gq-decide-foot"); expect(page).not.toContain("liegt als Kontakt in den Rohdaten");
    // v470: dazwischen steht nur noch „Lead-Daten prüfen“ (Wunsch vom 09.12.) – kein Abschnitt „Lead zu diesem Gespräch“
    const after = page.slice(page.indexOf(" /* v444 */}</> : null}\n") + " /* v444 */}</> : null}\n".length, page.indexOf("    <div className=\"gq-detail-grid\">")); expect(page.indexOf(" /* v444 */}</> : null}\n")).toBeGreaterThan(0);
    expect(after.split("\n").filter((line) => line.trim() && !line.trim().startsWith("{/*") && !line.trim().endsWith("*/}")).map((line) => line.trim())).toEqual(["{!agentView && <CallLeadDataPanel callId={callId} onSaved={refresh} />}"]);
  });

  it("„Neu bewerten“ und „Opt-in aus Gespräch“ oben neben „Gespräch löschen“ – nicht für Qualitätskontrolle und Agenten", () => {
    const bar = page.slice(at('<div className="gq-detail-bar">'), page.indexOf("</div>}</div>", at('<div className="gq-detail-bar">')));
    expect(bar).toContain('{!quality && <div className="gq-bar-tools"><div className="gq-tools">');
    expect(bar.indexOf("<span>Neu bewerten</span>")).toBeLessThan(bar.indexOf("Gespräch löschen"));
    expect(bar).toContain("{data.leadId && <button type=\"button\" className=\"cq-tool\" title=\"Einwilligungsstelle aus der Abschrift als Opt-in-Nachweis anlegen (ohne Freigabe)\"");
    expect(page.split("<span>Neu bewerten</span>").length).toBe(2); // nur einmal
  });

  it("bei den Angaben: „Opt-in“ (nicht für die Qualitätskontrolle) und „Lead“ mit „Lead öffnen“", () => {
    const facts = page.slice(at('<dl className="gq-call-facts">'), page.indexOf("</dl>", at('<dl className="gq-call-facts">')));
    expect(facts).toContain('{!quality && <div className="gq-optin-fact"><dt>Opt-in</dt><dd><CallOptInFact callId={data.id} publicId={data.leadPublicId ?? null} decision={data.decision} status={data.status} /></dd></div>}');
    expect(facts).toContain('<div className="gq-lead-fact"><dt>Lead</dt><dd className="gq-lead-line"><span className="gq-lead-id">{data.leadPublicId}</span>');
    expect(facts).toContain(">Lead öffnen</button>");
    expect(facts.indexOf("Einwilligung zur Aufnahme")).toBeLessThan(facts.indexOf("<dt>Opt-in</dt>"));
    expect(page).toContain('<section id="gq-optins" className="surface-panel operations-panel gq-panel"><OptInPanel publicId={data.leadPublicId} onChanged={refresh} /></section>');
  });

  it("„Opt-in“: ohne Lead „wird mit der Freigabe angelegt“, mit Lead der beste Nachweis (zu diesem Gespräch zuerst, gültig vor offen) und „ansehen“", () => {
    const fact = page.slice(at("function CallOptInFact("), page.indexOf("\n}\n", at("function CallOptInFact(")));
    expect(fact).toContain('"keiner – ohne Einwilligung"'); expect(fact).toContain('"keiner – zurückgewiesen"'); expect(fact).toContain('"wird mit der Freigabe angelegt"'); expect(fact).toContain('<span className="gq-optin-none">noch keiner</span>');
    expect(fact).toContain("Number(b.callRecordId === callId) - Number(a.callRecordId === callId) || (OPT_IN_RANK[a.status] ?? 9) - (OPT_IN_RANK[b.status] ?? 9)");
    expect(fact).toContain('document.getElementById("gq-optins")?.scrollIntoView?.({ block: "start", behavior: "smooth" })');
    expect(page).toContain("const OPT_IN_RANK: Record<string, number> = { gueltig: 0, offen: 1, unvollstaendig: 2, abgelehnt: 3, widerrufen: 4 };");
    expect(read("../server/call-qa.ts")).toContain("const rank: Record<string, number> = { gueltig: 0, offen: 1, unvollstaendig: 2, abgelehnt: 3, widerrufen: 4 };"); // wie in der Liste
  });

  it("was die Entscheidung mit dem Lead macht: beim Drüberfahren am Knopf – vom Opt-in-Nachweis bis „nur empfangen“", () => {
    expect(page).toContain("Freigeben: Der Lead wird „Freigegeben“, und der Opt-in-Nachweis wird aus dem Gespräch angelegt. Weitergeleitet wird nichts – Leads werden gerade nur empfangen.");
    expect(page).toContain("Freigeben: Der Lead wird „Freigegeben“ und geht gleich an die passende Auslieferung. Der Opt-in-Nachweis wird aus dem Gespräch angelegt.");
    expect(page).toContain("Zurückweisen: Der Lead wird als fehlerhaft markiert.");
    expect(page).toContain(' : choiceHint(key)} onClick={() => choose(key)}>');
  });

  it("die Hilfe: wo die Opt-ins, „Neu bewerten“ und die Lead-ID hin sind", () => {
    for (const question of ["Wo sind die Opt-ins hin?", "wo sind die opt ins hin", "Wo ist Neu bewerten hin?", "Wo kann ich die Lead-ID zuordnen?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("„Opt-in“ – ob es einen Opt-in-Nachweis gibt"); expect(answer, question).toContain("„Neu bewerten“ und „Opt-in aus Gespräch“ stehen oben neben „Gespräch löschen“");
    }
    expect(helpAnswer("Gehen die Opt-in-Angaben an den Käufer raus?")).not.toContain("„Opt-in“ – ob es einen Opt-in-Nachweis gibt"); // die anderen Opt-in-Themen bleiben
  });
});
