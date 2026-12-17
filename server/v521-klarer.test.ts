import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callLeadOutcome, missingLine, sendLabelFor, summarizeOutcomes, summaryParts, type LeadOwnerFacts } from "../shared/call-lead-owner";
import { buyerIdentity } from "../shared/lead-list-filter";

/**
 * Version 521 – Wunsch vom 17.12., 12:00: „Ja mach sie klarer“ (die Zeile über den Gesprächen: „65 liegen bei Around Home GmbH, einem anderen Käufer,
 * Wärmekraft … – nicht beim Käufer ihrer Kampagne“). Jetzt: „65 beim falschen Käufer“ und je Käufer der Kampagne eine Zeile mit Zahl je Ort und eigenem Knopf.
 * Namen erfunden.
 */
const wf = buyerIdentity(22, ["Zweiter Käufer GmbH"]); const ah = buyerIdentity(11, ["Erster Käufer GmbH"]);
const at = (hours: number) => new Date(Date.UTC(2026, 11, 16, hours, 0));
const lead = (patch: Partial<LeadOwnerFacts>) => ({ status: "zugewiesen", assignedUserId: null, deliveries: [], campaignBuyerUserId: null, ...patch, publicId: "AB12CD34" });
const atAh = lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] });
const atThird = lead({ deliveries: [{ buyerName: "Dritter Käufer GmbH", buyerUserId: 33, result: "angenommen", occurredAt: at(9) }] });
const atWf = lead({ deliveries: [{ buyerName: "Zweiter Käufer GmbH", buyerUserId: 22, result: "angenommen", occurredAt: at(9) }] });
const nowhere = lead({ status: "vorab_abgelehnt", campaignBuyerUserId: 11 });

describe("v521 – die Zeile über den Gesprächen, klarer", () => {
  const forWf = { identity: wf, buyerName: "Zweiter Käufer GmbH" }; const forAh = { identity: ah, buyerName: "Erster Käufer GmbH" };
  const outcomes = [
    ...Array.from({ length: 5 }, () => callLeadOutcome({ lead: atAh, buyer: forWf })),
    ...Array.from({ length: 2 }, () => callLeadOutcome({ lead: atThird, buyer: forWf })),
    callLeadOutcome({ lead: nowhere, buyer: forWf }),
    callLeadOutcome({ lead: atWf, buyer: forAh }),
  ];
  const sum = summarizeOutcomes(outcomes);
  it("oben nur die Zahl – darunter je Käufer der Kampagne, wo die Leads liegen („noch bei keinem“ zuletzt)", () => {
    expect(summaryParts(sum).map((part) => part.text)).toEqual(["Falscher Käufer: 9"]); // v522: einfache Wörter
    expect(sum.missing).toEqual([
      { name: "Zweiter Käufer GmbH", count: 8, at: [{ name: "Erster Käufer GmbH", count: 5 }, { name: "Dritter Käufer GmbH", count: 2 }, { name: "", count: 1 }] },
      { name: "Erster Käufer GmbH", count: 1, at: [{ name: "Zweiter Käufer GmbH", count: 1 }] },
    ]);
    expect(sum.missing.map(missingLine)).toEqual([
      "8 Gespräche für Zweiter Käufer GmbH gingen woanders hin: 5 an Erster Käufer GmbH, 2 an Dritter Käufer GmbH, 1 noch an keinen Käufer.",
      "1 Gespräch für Erster Käufer GmbH ging an Zweiter Käufer GmbH.",
    ]);
    expect(missingLine({ name: "", count: 3, at: [{ name: "", count: 3 }] })).toBe("3 Gespräche aus Kampagnen ohne festen Käufer gingen noch an keinen Käufer.");
    expect(sum.missing.map((item) => sendLabelFor(item.name))).toEqual(["An Zweiter Käufer GmbH schicken", "An Erster Käufer GmbH schicken"]);
    expect(sendLabelFor("")).toBe("An den Käufer der Kampagne schicken");
  });
  it("Knopf je Käufer: der Server schickt nur die Gespräche dieses Käufers", () => {
    const qa = readFileSync(new URL("./call-qa.ts", import.meta.url), "utf8"); const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
    expect(qa).toContain('row.leadOutcome?.kind === "anderer_kaeufer" && forTarget(row.leadOutcome.buyerName)');
    expect(qa).toContain('filter.target === undefined || filter.target === null || (name ?? "") === filter.target');
    const send = routers.slice(routers.indexOf("sendCallsToCampaignBuyer: leadopsProcedure"), routers.indexOf("}),", routers.indexOf("sendCallsToCampaignBuyer: leadopsProcedure")));
    expect(send).toContain("target: z.string().max(200).nullable().optional()");
    const page = readFileSync(new URL("../client/src/components/CallQaWorkspace.tsx", import.meta.url), "utf8");
    expect(page).toContain("sendToBuyer.mutate({ ...outcomeFilter, target: item.name });");
  });
});
