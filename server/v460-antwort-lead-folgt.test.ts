import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { decideByQuestions } from "../shared/call-qualification";
import { AROUNDHOME_PRESET } from "../shared/call-qa-presets";
import { endpointGapReason } from "./outbound-templates";

/**
 * Version 460 – Prüfung vor dem Live-Start am 09.12. („Überprüfe dann alles … das muss sitzen“).
 * Über den Prüffragen steht „Jede Antwort lässt sich von Hand ändern – die Entscheidung folgt sofort“. Bis Version 459 folgte nur das Gespräch:
 * Wurde es durch eine Antwort grün, blieb der Lead liegen. Jetzt geht der Lead mit (server/call-qa.ts: leadFollowsAnswer) – der ganze Weg bis zur
 * Auslieferung steht in den Ablauf-Tests („v460.“), die Oberfläche in den Vorschau-Tests (v460.test.tsx). Hier: die Verdrahtung und die Hilfe.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v460 – Antwort von Hand: der Lead folgt der Entscheidung", () => {
  const server = read("./call-qa.ts"); const client = read("../client/src/components/CallQaWorkspace.tsx"); const demo = read("../client/src/demo/" + "backend.ts");

  it("Server: der Lead folgt nur, wenn sich die Entscheidung ändert – nicht in der Einarbeitung, nicht nach einer Entscheidung von Hand; ein Fehler nimmt die Antwort nicht zurück", () => {
    expect(server).toContain("if (byQuestions && !training && byQuestions.decision !== record.decision) lead = await leadFollowsAnswer(db, tenantId, callId, byQuestions, listener?.userId ?? null).catch(");
    expect(server).toContain('const byQuestions = record.decidedBy === "manuell" ? null : decideByQuestions('); // von Hand entschieden: keine neue Entscheidung, also auch kein Lead
    expect(server).toContain('return "fehler"; });');
    const body = server.slice(server.indexOf("async function leadFollowsAnswer("), server.indexOf("export const DEFAULT_CRITERIA"));
    // grün: derselbe Weg wie „Freigeben“ – Lead anlegen, Angaben aus dem Gespräch, Entscheidung am Lead, dann weiterleiten (nur bei „Sofort ausliefern“)
    for (const step of ["convertRawContact(db, tenantId, call.rawContactId", "leadFromApprovedCall(db, config, call.id", "fillApprovedLead(db, tenantId, lead.id, call.id, userId, 12_000)", 'applyDecision(db, config, call.id, target, "freigegeben"', "if (config.autoDeliver) await deliverAfterApproval(db, tenantId, target.id, userId, decidedAt);"]) expect(body).toContain(step);
    expect(body.indexOf("fillApprovedLead(")).toBeLessThan(body.indexOf("deliverAfterApproval(")); // erst die Angaben, dann raus
    // strenger: ein ausgelieferter Lead bleibt, ein anderer wird angehalten – wie bei der Nachprüfung
    expect(body).toContain('const delivered = ["zugewiesen", "reklamiert"].includes(lead.status);');
    expect(body).toContain('if (by.decision === "zurueckgewiesen") nextStatus = "fehlerhaft"; else if (["neu", "genehmigt"].includes(lead.status)) nextStatus = "hängend";');
  });

  it("Vorschau: derselbe Ablauf wie am Server", () => {
    expect(demo).toContain("if (byQuestions && !training && byQuestions.decision !== decisionBefore) { try { lead = demoLeadFollowsAnswer(Number(input.callId), byQuestions); } catch { lead = \"fehler\"; } }");
    const body = demo.slice(demo.indexOf("function demoLeadFollowsAnswer("), demo.indexOf("function demoStoreTimeline("));
    expect(body).toContain('applyCallDecision(callId, "freigegeben", effectiveUser().id);');
    expect(body).toContain('if (by.decision === "zurueckgewiesen") nextStatus = "fehlerhaft"; else if (lead.status === "neu" || lead.status === "genehmigt") nextStatus = "hängend";');
    for (const effect of ["ausgeliefert", "nicht_ausgeliefert", "freigegeben", "schon_ausgeliefert", "angehalten", "verworfen"]) { expect(body).toContain(`"${effect}"`); expect(server).toContain(`"${effect}"`); }
  });

  it("Oberfläche: Gibt die Antwort das Gespräch frei, kommt vorher eine Rückfrage – in der Einarbeitung und nach einer Entscheidung von Hand nicht", () => {
    expect(client).toContain('const releases = !training && data.decidedBy !== "manuell" && data.decision !== "freigegeben" && decideByQuestions((data.questions ?? []) as QualificationQuestion[], nextAnswers)?.decision === "freigegeben";');
    expect(client).toContain("onClick={() => void answerByHand(question.key, option)}");
    expect(client).not.toContain("onClick={() => setAnswer.mutate({ callId, key: question.key, answer: option })}");
    expect(client).toContain("Mit dieser Antwort sind alle entscheidenden Fragen erfüllt: Das Gespräch wird freigegeben, und der Lead geht gleich an die passende Auslieferung.");
    expect(client).toContain("die Entscheidung folgt sofort, und der Lead geht mit.");
    for (const effect of ["ausgeliefert", "nicht_ausgeliefert", "unterwegs", "freigegeben", "angehalten", "schon_ausgeliefert", "verworfen"]) expect(client).toContain(`${effect}: "`);
  });

  it("die Rückfrage rechnet wie der Server: erst mit der letzten offenen Antwort ist die Vorlage von Aroundhome „freigegeben“", () => {
    const questions = AROUNDHOME_PRESET.questions; const yes = Object.fromEntries(questions.map((question) => [question.key, { answer: "ja" as const }]));
    expect(decideByQuestions(questions, { ...yes, eigentuemer: { answer: "nein" } })?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(questions, { ...yes, eigentuemer: { answer: "nein" }, vor_ort_termin: { answer: "unklar" } })?.decision).toBe("zurueckgewiesen");
    expect(decideByQuestions(questions, { ...yes, vor_ort_termin: { answer: "unklar" } })?.decision).toBe("pruefen");
    expect(decideByQuestions(questions, yes)?.decision).toBe("freigegeben");
  });

  it("Hilfe: erklärt, was mit dem Lead passiert", () => {
    for (const question of ["Ich habe eine Prüffrage von Hand auf Ja gestellt – geht der Lead jetzt raus?", "Antwort von Hand geändert, was passiert mit dem Lead?", "Das Gespräch ist grün, aber der Lead bleibt liegen"]) {
      const answer = helpAnswer(question);
      expect(answer).toContain("Prüffrage von Hand ändern (seit Version 460)"); expect(answer).toContain("und der Lead geht mit");
    }
    expect(helpAnswer("Die KI sagt Nein obwohl der Kunde in 6 Wochen umsetzen will")).toContain("seit Version 460 geht der Lead mit");
  });
});

/**
 * Zweiter Fund bei derselben Prüfung: Ein Käufer mit Schnittstelle (Wattfox, Aroundhome) bekam einen Lead als „angeboten“ („Ausgeliefert“), wenn für
 * die Sparte des Leads kein Endpoint eingerichtet oder der Endpoint ausgeschaltet war – gesendet wurde dabei nichts. Jetzt überspringt die
 * Auslieferung die Station mit einem Grund; der Lead bleibt „Freigegeben“ und steht unter „API-Fehler“. Der ganze Weg: Ablauf „v460b.“.
 */
describe("v460 – Käufer mit Schnittstelle, aber kein passender Endpoint für diesen Lead", () => {
  const like = { id: 1, enabled: true, url: "https://beispiel.example/api", sourceFilterMode: "alle" as const, sourceSupplierIds: [] as number[], fieldFilters: [] as Array<{ field: string; op: string; value: string }>, rotate: false, sentCount: 0, position: 0, bodyTemplate: null, omitAutoFields: false, valueMappings: [], categoryId: 7 as number | null };
  const names = { buyer: "Beispielkäufer", category: "Wärmepumpe" }; const lead = { categoryId: 7, supplierId: null as number | null };

  it("kein Endpoint überhaupt: ein Käufer ohne Schnittstelle – er bekommt den Lead wie bisher im Portal", () => {
    expect(endpointGapReason([], lead, {}, names)).toBeNull();
  });

  it("passender Endpoint: in Ordnung – auch reihum und neben ausgeschalteten", () => {
    expect(endpointGapReason([like], lead, {}, names)).toBeNull();
    expect(endpointGapReason([{ ...like, id: 2, enabled: false }, { ...like, id: 3, rotate: true }], lead, {}, names)).toBeNull();
    expect(endpointGapReason([{ ...like, categoryId: 8 }, like], lead, {}, names)).toBeNull();
  });

  it("Kategorie ohne Endpoint, Endpoint ausgeschaltet oder ohne Adresse, Filter passt nicht: jeweils der Grund, der sagt, was fehlt", () => {
    expect(endpointGapReason([{ ...like, categoryId: 8 }], lead, {}, names)).toBe("Für „Wärmepumpe“ ist bei Beispielkäufer keine Schnittstelle eingerichtet – nicht gesendet");
    expect(endpointGapReason([{ ...like, enabled: false }], lead, {}, names)).toBe("Die Schnittstelle von Beispielkäufer für „Wärmepumpe“ ist ausgeschaltet – nicht gesendet");
    expect(endpointGapReason([{ ...like, url: "" }], lead, {}, names)).toBe("Die Schnittstelle von Beispielkäufer für „Wärmepumpe“ ist ausgeschaltet – nicht gesendet");
    expect(endpointGapReason([{ ...like, sourceFilterMode: "nur" as const, sourceSupplierIds: [5] }], { categoryId: 7, supplierId: 6 }, {}, names)).toBe("Kein Endpoint von Beispielkäufer passt zu diesem Lead (Filter der Schnittstelle) – nicht gesendet");
    expect(endpointGapReason([{ ...like, fieldFilters: [{ field: "postcode", op: "gleich", value: "99999" }] }], lead, { postcode: "10115" }, names)).toBe("Kein Endpoint von Beispielkäufer passt zu diesem Lead (Filter der Schnittstelle) – nicht gesendet");
    expect(endpointGapReason([{ ...like, fieldFilters: [{ field: "postcode", op: "gleich", value: "10115" }] }], lead, { postcode: "10115" }, names)).toBeNull();
    // die Gründe passen in das Feld der Lieferung (160 Zeichen) – auch mit langen Namen
    const long = endpointGapReason([{ ...like, categoryId: 8 }], lead, {}, { buyer: "Beispielkäufer Nord GmbH & Co. KG", category: "Photovoltaik & Wärmepumpe" })!;
    expect(long.length).toBeLessThanOrEqual(160);
  });

  it("verdrahtet: Die Station wird vor dem Senden übersprungen – am Server und in der Vorschau", () => {
    const pipeline = read("./lead-pipeline.ts"); const endpoints = read("./outbound-endpoints.ts"); const demo = read("../client/src/demo/" + "backend.ts");
    const guard = "if (!skip && buyerUserId) skip = await buyerEndpointGap(db, { tenantId, buyerUserId, lead: currentLead, buyerName: stop.buyerName, extraValues: { order_number: target.order?.orderNumber ?? \"\", unit_price: stop.unitPrice } });";
    expect(pipeline).toContain(guard);
    expect(pipeline.indexOf(guard)).toBeLessThan(pipeline.indexOf('result: "angeboten", windowEndsAt')); // bevor die Lieferung angelegt und der Lead „Ausgeliefert“ wird
    expect(endpoints).toContain("if (!membership || membership.integrationId) return null;"); // ältere Partner-Anbindung: liefert weiter darüber
    expect(endpoints).toContain("return endpointGapReason(all, { categoryId: asHeat ?? input.lead.categoryId, supplierId: input.lead.supplierId }, leadFilterValues(input.lead, category, input.extraValues)"); // v562: Kombi-Lead ohne eigene Schnittstelle → die der Wärmepumpe
    expect(demo).toContain("?? demoEndpointGap(buyerUserId, current, String(stop.buyerName))");
    expect(demo).toContain("const membership = T().memberships.find((row) => row.userId === buyerUserId); if (!membership || membership.integrationId) return null;");
  });

  it("Hilfe: sagt, was der Grund bedeutet und was zu tun ist", () => {
    for (const question of ["Was heißt „keine Schnittstelle eingerichtet – nicht gesendet“?", "Die Schnittstelle von Aroundhome ist ausgeschaltet, was passiert mit den Leads?", "Lead steht als ausgeliefert da, ist aber nie bei Aroundhome angekommen"]) {
      const answer = helpAnswer(question);
      expect(answer).toContain("Käufer mit Schnittstelle, aber kein passender Endpoint (seit Version 460)"); expect(answer).toContain("Endpoint für die Kategorie anlegen bzw. einschalten");
    }
  });
});
