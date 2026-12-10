import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { hintText, overviewHints } from "../shared/lead-overview";

/**
 * Version 419 (01.12., Live-Start): „Leads kommen über Gespräche rein, die Einarbeitung ist an, ein Mitarbeiter hört zu 100 % an und gibt frei –
 * danach sollen die Leads automatisch zu Wattfox. Kontrolliere das alles nochmal, das muss sitzen.“
 *  1. Nach der Freigabe: erst die Angaben aus dem Gespräch, dann ausliefern; klappt es gerade nicht, merkt sich der Lead die Bestellung und
 *     der Zeitplaner versucht es wieder (bis v418 blieb er liegen).
 *  2. Hinweise über den Leads: „keine aktive Bestellung“ statt „keine Lieferkette“; alle Kategorien einer Bestellung; Leads aus Gesprächen
 *     liefert bei „Sofort ausliefern“ die Freigabe selbst aus – dafür keine Aufforderung „Automation einrichten“.
 * Den Kasten „Startklar?“ aus Version 419/420 gibt es seit Version 421 nicht mehr (Wunsch vom 01.12.) – siehe server/v421-startklar-entfernt.test.ts.
 * Der ganze Weg mit Datenbank steht im Ablauf-Test („v419.“). Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 419 – nach der Freigabe", () => {
  const qa = read("./call-qa.ts");
  it("erst die Angaben aus dem Gespräch, dann Regeln und Auslieferung", () => {
    expect(qa).toContain("const fill = input.decision === \"freigegeben\" ? await fillApprovedLead(db, tenantId, lead.id, call.id, userId, 12_000) : null;");
    expect(qa).toContain("const waitForFields = Boolean(fill && !fill.done && config.autoDeliver);");
    expect(qa).toContain("{ deferRules: waitForFields }");
    expect(qa).toContain("void fill!.work.then(forward)");
    expect(qa).toContain("Auslieferung wartet: Die Angaben aus dem Gespräch werden noch übernommen – danach geht der Lead von selbst an die passende Auslieferung.");
    expect(qa).toContain("if (rulesDue && !options.deferRules) await triggerLeadAutomations(");
  });
  it("klappt es gerade nicht, wartet der Lead auf seine Bestellung – der Zeitplaner versucht es wieder", () => {
    expect(qa).toContain("await queueForOrder(db, tenantId, leadId, result.orderId ?? null, actorUserId);");
    expect(qa).toContain("await queueForOrder(db, tenantId, leadId, null, actorUserId);");
    expect(qa).toContain('if (!lead || lead.kind !== "verkauf" || !["genehmigt", "vorab_abgelehnt"].includes(lead.status)) return null;'); // keine Dublette, nichts schon Ausgeliefertes
    expect(qa).toContain("order = candidates.length === 1 ? candidates[0] : null;"); // nur, wenn die Bestellung eindeutig ist
    // v473: „PrePing abgelehnt“ lädt der Zeitplaner nur noch 14 Tage nach der letzten Änderung am Lead (nach einem Nein tut er mit dem Lead ohnehin nichts)
    expect(read("./delivery-scheduler.ts")).toContain('or(inArray(leads.status, ["neu", "genehmigt"]), and(eq(leads.status, "vorab_abgelehnt"), gte(leads.updatedAt, refusedSince))), sql`JSON_EXTRACT(${leads.metadata}, \'$.assignedOrderId\') IS NOT NULL`');
  });
});

describe("Version 419 – Hinweise über den Leads", () => {
  it("„keine aktive Bestellung“; Leads aus Gesprächen liefert die Freigabe selbst aus", () => {
    const names = (id: number) => ({ 1: "Photovoltaik", 2: "Wärmepumpe" } as Record<number, string>)[id];
    expect(hintText({ kind: "keine_kette", leads: 2, categories: ["Fenster"], categoryIds: [3] }).text).toBe("2 freigegebene Leads können nicht raus: Für „Fenster“ gibt es keine aktive Auslieferung.");
    const waiting = [{ categoryId: 1, count: 4, fromCalls: 4 }, { categoryId: 2, count: 3, fromCalls: 1 }];
    expect(overviewHints({ waiting, categoryName: names, deliverable: [1, 2], automatic: [], problems: 0 }).map((hint) => [hint.kind, hint.leads])).toEqual([["nicht_von_selbst", 7]]);
    expect(overviewHints({ waiting, categoryName: names, deliverable: [1, 2], automatic: [], problems: 0, callsDeliverThemselves: true }).map((hint) => [hint.kind, hint.leads, hint.categories])).toEqual([["nicht_von_selbst", 2, ["Wärmepumpe"]]]);
    expect(overviewHints({ waiting: [{ categoryId: 1, count: 4, fromCalls: 4 }], categoryName: names, deliverable: [], automatic: [], problems: 0, callsDeliverThemselves: true }).map((hint) => hint.kind)).toEqual(["keine_kette"]); // ohne Bestellung bleibt es dabei
    expect(read("./routers.ts")).toContain("callsDeliverThemselves: Boolean((await db.select({ autoDeliver: callQaConfigs.autoDeliver })");
    expect(read("./routers.ts")).toContain("...orderRows.flatMap((row) => [row.categoryId, ...(Array.isArray(row.categoryIds)");
  });
  it("die Hilfe erklärt, was nach der Freigabe passiert", () => {
    const answer = helpAnswer("Wir wollen live gehen – was passiert nach der Freigabe?");
    expect(answer).toContain("Nach der Freigabe (seit Version 419)"); expect(answer).not.toContain("Startklar");
  });
});
