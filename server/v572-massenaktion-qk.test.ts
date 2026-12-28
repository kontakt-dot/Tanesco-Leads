import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { BULK_CHUNK, bulkQuestion } from "../client/src/components/CallQaWorkspace";

/**
 * Version 572 – Bild vom 28.12., 16:53 (Qualitätskontrolle): „hier soll eine Massenaktion möglich sein wie bei den Leads, sobald ich welche auswähle – wie freigeben,
 * prüfen, neu bewerten etc.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 572 – Massenaktion in der Qualitätskontrolle", () => {
  it("Server: jedes Gespräch über dieselbe Entscheidung wie ein einzelnes – was nicht geht, mit Grund; höchstens 100", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain('reviewCalls: leadopsProcedure.input(z.object({ callIds: z.array(z.number().int().positive()).min(1).max(100), decision: z.enum(["freigegeben", "pruefen", "zurueckgewiesen"]) }))');
    expect(routers).toContain("await callQa.reviewCall(db, tenant.id, ctx.user.id, { callId, decision: input.decision }, { mayDecideUnheard, bulk: true /* v573: in „KI-Abweichungen“ als Massenaktion vermerkt */ }); results.push({ callId, ok: true, message: word[input.decision] });");
    expect(routers).toContain('} catch (error) { results.push({ callId, ok: false, message: error instanceof Error ? error.message : "Nicht entschieden." }); }');
    expect(routers).toContain("const mayDecideUnheard = await decidesWithoutListening(ctx.user.id);");
    // nur Gespräche der eigenen Kampagnen (Einarbeitung) – wie bei EINEM Gespräch; jedes im Verlauf wie ein einzelnes
    expect(routers).toContain("if (scoped && !(await callQa.callVisibleTo(db, tenant.id, ctx.user.id, callId))) throw new Error(CAMPAIGN_NOT_VISIBLE);");
    expect(routers).toContain('await activity.logActivity(db, tenant.id, { kind: "gespraech_bewertet", title: `Gespräch ${word[input.decision]}`, detail: "Massenaktion", actorUserId: ctx.user.id, refType: "callRecord", refId: callId });');
    // wer EIN Gespräch entscheiden darf (auch Vertrieb/Support), darf es auch hier; die Qualitätskontrolle und Agenten nicht (feste Listen ohne reviewCalls)
    expect(routers).toContain('"noteCallAiFeedback" /* v444: Notiz zur KI-Abweichung (Vertrieb und Support entscheiden auch) */, "reviewCalls" /* v572: Massenaktion – wie EIN Gespräch */]);'); expect(routers).toMatch(/const OPERATOR_MUTATIONS = new Set\(\[[^\]]*"reviewCall", "reportCallListening", "markCallListened", "setCallQualificationAnswer"/); // v410 bleibt
    expect(read("../shared/quality-role.ts")).not.toContain('"reviewCalls"');
  });

  it("Oberfläche: in der Leiste über der Liste „Freigeben“, „Zur Prüfung“, „Zurückweisen“ – erst eine Frage, danach was nicht ging mit Grund", () => {
    const page = read("../client/src/components/CallQaWorkspace.tsx");
    for (const part of ['onClick={() => void askDecide("freigegeben")}', 'onClick={() => void askDecide("pruefen")}', 'onClick={() => void askDecide("zurueckgewiesen")}',
      'if (!ids.length || bulkProgress || !(await confirmAction(bulkQuestion(decision, ids.length), { confirmLabel: BULK_LABEL[decision], danger: decision === "zurueckgewiesen" }))) return; await runDecide(decision, ids);',
      // in Päckchen – jede Anfrage kurz, Fortschritt „Gebe frei … 5/40“; geht ein Päckchen schief, stehen seine Gespräche mit dem Grund in der Liste
      'for (let index = 0; index < callIds.length; index += BULK_CHUNK) {', 'try { results.push(...(await decideMany.mutateAsync({ callIds: part, decision })).results); }',
      'catch (error) { const message = error instanceof Error ? error.message : "Nicht entschieden."; for (const callId of part) results.push({ callId, ok: false, message }); }',
      '<div className="cq-bulk-result" role="status">', '{bulkResult.results.filter((row) => !row.ok).map((row) =>']) expect(page, part).toContain(part);
    expect(BULK_CHUNK).toBe(5);
    expect(bulkQuestion("freigegeben", 3)).toBe("Diese 3 Gespräche freigeben? Wie bei einer einzelnen Freigabe: Opt-in-Prüfung, Lead und Auslieferung an den Käufer der Kampagne. Jedes läuft wie eine einzelne Entscheidung. Was so nicht geht – zum Beispiel noch nicht angehört oder ohne Begründung, wo die KI anders entschieden hat –, bleibt, wie es ist, und steht danach mit dem Grund über der Liste.");
    expect(bulkQuestion("pruefen", 1)).toMatch(/^Dieses Gespräch auf „Zur Prüfung“ setzen\? Ihr Lead geht dann noch nicht raus\. /);
    expect(bulkQuestion("zurueckgewiesen", 2)).toMatch(/^Diese 2 Gespräche zurückweisen\? Ihr Lead geht nicht raus\. /);
    const css = read("../client/src/gespraeche.css"); const block = css.slice(css.indexOf("/* Version 572"));
    expect(block.length).toBeGreaterThan(200); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("Vorschau: dieselbe Entscheidung je Gespräch", () => {
    const demo = read("../client/src/demo/review-calls.ts");
    expect(demo).toContain('try { await env.procedures["leadops.reviewCall"]({ callId, decision: input.decision }); results.push({ callId, ok: true, message: WORD[input.decision] }); }');
  });

  it("Hilfe kennt die Massenaktion", () => {
    expect(helpAnswer("Kann ich mehrere Gespräche auf einmal freigeben?")).toContain("Seit Version 572");
    expect(helpAnswer("Wie funktioniert die Massenaktion in der Qualitätskontrolle?")).toContain("„Freigeben“, „Zur Prüfung“, „Zurückweisen“");
  });
});
