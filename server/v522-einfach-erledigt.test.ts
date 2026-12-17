import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callLeadOutcome, missingLine, outcomeLine, summarizeOutcomes, summaryParts, summaryTitle, type LeadOwnerFacts } from "../shared/call-lead-owner";
import { buyerIdentity } from "../shared/lead-list-filter";

/**
 * Version 522 – Wünsche vom 17.12., 13:41: „ich verstehe diese Darstellungen nicht, benenne sie einfacher“ und
 * „das mit Wärmekraft passt, ich will auch dass man es als erledigt markieren kann“. Namen erfunden.
 */
const ah = buyerIdentity(11, ["Erster Käufer GmbH"]);
const at = (hours: number) => new Date(Date.UTC(2026, 11, 17, hours, 0));
const lead = (patch: Partial<LeadOwnerFacts>) => ({ status: "zugewiesen", assignedUserId: null, deliveries: [], campaignBuyerUserId: null, ...patch, publicId: "AB12CD34" });
const atThird = lead({ deliveries: [{ buyerName: "Dritter Käufer GmbH", buyerUserId: 33, result: "angenommen", occurredAt: at(9) }] });
const forAh = { identity: ah, buyerName: "Erster Käufer GmbH" };

describe("v522 – einfache Wörter", () => {
  it("Zeile über der Liste nach Bedeutung: Geliefert · Falscher Käufer · Abgelehnt · Kommt noch", () => {
    const sum = { ...summarizeOutcomes([]), approved: 1000, buyers: [{ name: "Around Home GmbH", count: 657 }, { name: "Wattfox GmbH", count: 298 }], otherBuyer: 1, refused: 41, duplicates: 39, waiting: 3 };
    expect(summaryParts(sum).map((part) => part.text)).toEqual(["Geliefert: 657 an Around Home GmbH, 298 an Wattfox GmbH", "Falscher Käufer: 1", "Abgelehnt: 39 Kunde schon bekannt, 2 aus anderem Grund", "Kommt noch: 3"]);
    expect(summaryTitle(sum, true)).toBe("Die letzten 1000 freigegebenen Gespräche:");
    expect(summaryTitle({ approved: 143 }, false)).toBe("143 freigegebene Gespräche:");
    expect(missingLine({ name: "Around Home GmbH", count: 1, at: [{ name: "Wärmekraft Heizsysteme GmbH", count: 1 }] })).toBe("1 Gespräch für Around Home GmbH ging an Wärmekraft Heizsysteme GmbH.");
  });
  it("Zeile am Gespräch", () => {
    const now = at(12);
    expect(outcomeLine({ kind: "abgelehnt", buyerName: "Wattfox GmbH", otherBuyer: null, at: at(9).toISOString(), duplicate: true, leadPublicId: null }, now).text).toBe("Wattfox GmbH kannte den Kunden schon · 10:00");
    expect(outcomeLine({ kind: "abgelehnt", buyerName: null, otherBuyer: null, at: null, leadPublicId: null }, now).text).toBe("Vom Käufer abgelehnt");
    expect(outcomeLine({ kind: "wartet", buyerName: null, otherBuyer: null, at: null, leadPublicId: null }).text).toBe("Wird noch geliefert");
    expect(outcomeLine({ kind: "ohne_lead", buyerName: null, otherBuyer: null, at: null, leadPublicId: null }).text).toBe("Noch kein Lead");
  });
});

describe("v522 – „Erledigt“", () => {
  it("als erledigt markiert: zählt nicht mehr als falscher Käufer, Zeile „Bleibt bei … (erledigt)“", () => {
    const open = callLeadOutcome({ lead: atThird, buyer: forAh });
    const done = callLeadOutcome({ lead: atThird, buyer: forAh, done: true });
    expect(open.kind).toBe("anderer_kaeufer"); expect(done).toMatchObject({ kind: "erledigt", otherBuyer: "Dritter Käufer GmbH", buyerName: "Erster Käufer GmbH" });
    expect(outcomeLine(done)).toEqual({ text: "Bleibt bei Dritter Käufer GmbH (erledigt)", tone: "info" });
    const sum = summarizeOutcomes([open, done]);
    expect(sum).toMatchObject({ otherBuyer: 1, done: 1 }); expect(sum.missing).toEqual([{ name: "Erster Käufer GmbH", count: 1, at: [{ name: "Dritter Käufer GmbH", count: 1 }] }]);
    expect(summaryParts(sum).map((part) => part.text)).toEqual(["Falscher Käufer: 1", "Erledigt: 1"]);
    // „done“ ändert nur „anderer Käufer“ – angekommen bleibt angekommen
    expect(callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] }), buyer: forAh, done: true }).kind).toBe("beim_kaeufer");
  });
  it("Server: am Lead vermerkt, nur auf Klick, Nachsenden lässt erledigte aus; Agenten dürfen nicht", () => {
    const owner = readFileSync(new URL("./call-lead-owner.ts", import.meta.url), "utf8"); const qa = readFileSync(new URL("./call-qa.ts", import.meta.url), "utf8"); const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(owner).toContain("done: row ? doneCallIds(row.metadata).includes(call.id) : false");
    expect(owner).toContain("meta.otherCampaignCallsDone = Array.from(ids)");
    expect(qa).toContain('const picked = rows.filter((row) => row.leadOutcome?.kind === "anderer_kaeufer" && forTarget(row.leadOutcome.buyerName));');
    expect(qa).toContain('row.leadOutcome?.kind === "anderer_kaeufer" && forTarget(row.leadOutcome.buyerName)).map((row) => row.id)'); // Nachsenden: nur „anderer Käufer“, nie „erledigt“
    for (const name of ["markOtherBuyerCallsDone", "undoOtherBuyerCallDone"]) { const from = routers.indexOf(`${name}: leadopsProcedure`); expect(from).toBeGreaterThan(-1); expect(routers.slice(from, routers.indexOf("}),", from))).toContain("if (agentScopes.get(tenant)) throw new TRPCError({ code: \"FORBIDDEN\""); }
  });
});
