import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callLeadOutcome, leadBoundElsewhere, leadOfOtherBuyer, leadReachedBuyer, outcomeLine, sendToBuyerLabel, summarizeOutcomes, summaryParts, type LeadOwnerFacts } from "../shared/call-lead-owner";
import { buyerIdentity } from "../shared/lead-list-filter";

/**
 * Version 520 – Meldung vom 17.12., 09:49: „Wir haben gestern ungefähr 150 Gespräche freigegeben, aber es sind nur 80 ausgeliefert worden bei Wattfox.“
 * 10:12: „ja wir wollen die leads an aroundhome senden und an wattfox danach das soll so funktionieren“.
 * Bis v519 hing ein Gespräch an dem Lead mit derselben Rufnummer – auch wenn der schon bei einem anderen Käufer lag. Jetzt: eigener Lead. Namen erfunden.
 */
const first = buyerIdentity(11, ["Erster Käufer GmbH"]);
const second = buyerIdentity(22, ["Zweiter Käufer GmbH"]);
const facts = (patch: Partial<LeadOwnerFacts> = {}): LeadOwnerFacts => ({ status: "zugewiesen", assignedUserId: null, deliveries: [], campaignBuyerUserId: null, ...patch });
const at = (hours: number) => new Date(Date.UTC(2026, 11, 16, hours, 0));
const src = (path: string) => readFileSync(new URL(`./${path}`, import.meta.url), "utf8");
const body = (source: string, start: string, end: string) => { const from = source.indexOf(start); expect(from).toBeGreaterThan(-1); return source.slice(from, source.indexOf(end, from + start.length)); };

describe("v520 – wem gehört der Lead?", () => {
  it("Lead lag schon beim anderen Käufer (angenommen) → anderer Käufer; beim selben Käufer → nicht (Rückruf)", () => {
    const atFirst = facts({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] });
    expect(leadOfOtherBuyer(atFirst, second)).toBe(true);
    expect(leadOfOtherBuyer(atFirst, first)).toBe(false);
    expect(leadReachedBuyer(atFirst, first)).toBe(true);
    // am Namen erkannt, auch ohne Konto in der Lieferung
    expect(leadOfOtherBuyer(facts({ deliveries: [{ buyerName: "erster käufer gmbh", result: "angeboten", occurredAt: at(9) }] }), first)).toBe(false);
    // reklamiert zählt als angekommen (ging an ihn)
    expect(leadOfOtherBuyer(facts({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "reklamiert", occurredAt: at(9) }] }), second)).toBe(true);
  });
  it("noch nirgends angekommen: zählt die Kampagne, aus der der Lead kommt; ohne Kampagne mit Käufer wie bis v519", () => {
    expect(leadOfOtherBuyer(facts({ status: "vorab_abgelehnt", campaignBuyerUserId: 11, deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "abgelehnt", occurredAt: at(9) }] }), second)).toBe(true);
    expect(leadOfOtherBuyer(facts({ status: "neu", campaignBuyerUserId: 22 }), second)).toBe(false);
    expect(leadOfOtherBuyer(facts({ status: "neu" }), second)).toBe(false);
    expect(leadOfOtherBuyer(facts({ status: "genehmigt", deliveries: [{ buyerName: "Erster Käufer GmbH", result: "übersprungen", occurredAt: at(9) }] }), second)).toBe(false);
    // dem Käufer zugeordnet → seiner
    expect(leadOfOtherBuyer(facts({ assignedUserId: 22, campaignBuyerUserId: 11 }), second)).toBe(false);
  });
});

describe("v520 – Kampagne ohne festen Käufer", () => {
  // der erste Käufer ist an eine andere Kampagne gebunden – er bekommt Leads dieser Kampagne nicht
  const atFirst = facts({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] });
  it("Lead nur beim gebundenen Käufer oder aus seiner Kampagne → eigener Lead; bei einem freien Käufer → bleibt", () => {
    expect(leadBoundElsewhere(atFirst, first)).toBe(true);
    expect(leadBoundElsewhere(facts({ deliveries: [{ buyerName: "Freier Käufer", buyerUserId: 33, result: "angenommen", occurredAt: at(9) }] }), first)).toBe(false);
    expect(leadBoundElsewhere(facts({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }, { buyerName: "Freier Käufer", buyerUserId: 33, result: "angenommen", occurredAt: at(10) }] }), first)).toBe(false);
    expect(leadBoundElsewhere(facts({ status: "hängend", campaignBuyerUserId: 11 }), first)).toBe(true);
    expect(leadBoundElsewhere(facts({ status: "neu" }), first)).toBe(false);
    expect(leadBoundElsewhere(atFirst, { userIds: [], names: [] })).toBe(false); // keine Kampagne mit Käufer: wie bis v519
  });
  it("Anzeige und Zahlen ohne Namen des Käufers der Kampagne", () => {
    const outcome = callLeadOutcome({ lead: { ...atFirst, publicId: "AB12CD34" }, buyer: null, boundElsewhere: first });
    expect(outcome).toMatchObject({ kind: "anderer_kaeufer", otherBuyer: "Erster Käufer GmbH", buyerName: null });
    expect(outcomeLine(outcome).text).toBe("Lead liegt bei Erster Käufer GmbH – nicht beim Käufer der Kampagne");
    const sum = summarizeOutcomes([outcome]);
    expect(summaryParts(sum)[0].text).toBe("1 liegt bei Erster Käufer GmbH – nicht beim Käufer ihrer Kampagne");
    expect(sendToBuyerLabel(sum)).toBe("Jetzt an den Käufer der Kampagne senden");
    // bei einem freien Käufer angekommen → dort
    expect(callLeadOutcome({ lead: { ...facts({ deliveries: [{ buyerName: "Freier Käufer", buyerUserId: 33, result: "angenommen", occurredAt: at(12) }, { buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(14) }] }), publicId: "AB12CD34" }, buyer: null, boundElsewhere: first })).toMatchObject({ kind: "beim_kaeufer", buyerName: "Freier Käufer" });
  });
});

describe("v520 – was aus einem freigegebenen Gespräch wurde", () => {
  const buyer = { identity: second, buyerName: "Zweiter Käufer GmbH" };
  const lead = (patch: Partial<LeadOwnerFacts>) => ({ ...facts(patch), publicId: "AB12CD34" });
  it("beim Käufer, beim anderen Käufer, abgelehnt, wartet, ohne Lead", () => {
    expect(callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Zweiter Käufer GmbH", buyerUserId: 22, result: "angenommen", occurredAt: at(16) }] }), buyer })).toMatchObject({ kind: "beim_kaeufer", buyerName: "Zweiter Käufer GmbH", at: at(16).toISOString() });
    expect(callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] }), buyer })).toMatchObject({ kind: "anderer_kaeufer", otherBuyer: "Erster Käufer GmbH", buyerName: "Zweiter Käufer GmbH" });
    // der Käufer hatte denselben Kunden schon über einen anderen Lead → zählt als angekommen (kein zweites Mal senden)
    expect(callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] }), buyer, sameCustomerAtBuyer: { publicId: "ZZ99YY88", at: at(10) } })).toMatchObject({ kind: "beim_kaeufer", viaOtherLead: true, leadPublicId: "ZZ99YY88" });
    expect(callLeadOutcome({ lead: lead({ status: "dublette", deliveries: [{ buyerName: "Zweiter Käufer GmbH", buyerUserId: 22, result: "abgelehnt", occurredAt: at(16) }] }), buyer })).toMatchObject({ kind: "abgelehnt", duplicate: true });
    expect(callLeadOutcome({ lead: lead({ status: "genehmigt" }), buyer })).toMatchObject({ kind: "wartet" });
    expect(callLeadOutcome({ lead: null, buyer })).toMatchObject({ kind: "ohne_lead" });
    // Kampagne ohne festen Käufer: angekommen bei irgendwem
    expect(callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", result: "angenommen", occurredAt: at(9) }] }), buyer: null })).toMatchObject({ kind: "beim_kaeufer", buyerName: "Erster Käufer GmbH" });
  });
  it("Zahlen über der Liste und die Zeile je Gespräch – in Worten", () => {
    const outcomes = [
      ...Array.from({ length: 3 }, () => callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Zweiter Käufer GmbH", buyerUserId: 22, result: "angenommen", occurredAt: at(16) }] }), buyer })),
      ...Array.from({ length: 2 }, () => callLeadOutcome({ lead: lead({ deliveries: [{ buyerName: "Erster Käufer GmbH", buyerUserId: 11, result: "angenommen", occurredAt: at(9) }] }), buyer })),
      callLeadOutcome({ lead: lead({ status: "dublette", deliveries: [{ buyerName: "Zweiter Käufer GmbH", buyerUserId: 22, result: "abgelehnt", occurredAt: at(16) }] }), buyer }),
      callLeadOutcome({ lead: null, buyer }),
    ];
    const sum = summarizeOutcomes(outcomes);
    expect(sum).toMatchObject({ approved: 7, atBuyer: 3, otherBuyer: 2, refused: 1, duplicates: 1, noLead: 1, otherBuyers: [{ name: "Erster Käufer GmbH", count: 2 }], missingFor: [{ name: "Zweiter Käufer GmbH", count: 2 }] });
    expect(summaryParts(sum).map((part) => part.text)).toEqual(["3 bei Zweiter Käufer GmbH", "2 liegen bei Erster Käufer GmbH – nicht bei Zweiter Käufer GmbH", "1 Dublette", "1 ohne Lead"]);
    expect(summaryParts(sum)[1].warn).toBe(true);
    expect(sendToBuyerLabel(sum)).toBe("Jetzt an Zweiter Käufer GmbH senden");
    expect(sendToBuyerLabel({ missingFor: [{ name: "A", count: 1 }, { name: "B", count: 1 }] })).toBe("Jetzt an den Käufer der Kampagne senden");
    expect(outcomeLine(outcomes[3], at(18))).toEqual({ text: "Lead liegt bei Erster Käufer GmbH – nicht bei Zweiter Käufer GmbH", tone: "warn" });
    expect(outcomeLine(outcomes[0], at(18))).toEqual({ text: "→ Zweiter Käufer GmbH · 17:00", tone: "ok" });
    expect(outcomeLine(outcomes[0], at(40)).text).toBe("→ Zweiter Käufer GmbH · 16.12. 17:00");
    // der Lead ging noch nirgends hin, kommt aber aus der Kampagne eines anderen Käufers
    const unplaced = callLeadOutcome({ lead: lead({ status: "vorab_abgelehnt", campaignBuyerUserId: 11 }), buyer });
    expect(unplaced.kind).toBe("anderer_kaeufer"); expect(outcomeLine(unplaced).text).toBe("Lead gehört zur Kampagne eines anderen Käufers – nicht bei Zweiter Käufer GmbH");
    expect(summaryParts(summarizeOutcomes([unplaced]))[0].text).toBe("1 liegt bei einem anderen Käufer – nicht bei Zweiter Käufer GmbH");
  });
});

describe("v520 – Ablauf in der Software", () => {
  const qa = src("call-qa.ts");
  it("Eingang vom Dialer und Lead aus grünem Gespräch: mit der Kampagne – kein Lead eines anderen Käufers", () => {
    expect(qa).toContain("findDialerTarget(db, config.tenantId, leadRef, phone, campaignTarget.campaign) : { lead: undefined, rawContact: undefined }");
    expect(qa).toContain("const target = await findDialerTarget(db, config.tenantId, leadRef, phone, campaignTarget.campaign);");
    expect(qa).toContain('const known = await findDialerTarget(db, config.tenantId, "", phone, call.campaign);');
    const finder = body(qa, "async function findDialerTarget(", "\n}\n");
    expect(finder).toContain("if (lead && bound && !(await usable(lead))) lead = undefined;");
    expect(finder).toContain("if (!bound) lead = candidates.find((row) => row.phone && normalizePhone(row.phone) === digits) ?? candidates[0];"); // ohne festen Käufer wie bisher
  });
  it("Freigabe von Hand und geänderte Prüffrage lösen das Gespräch vom fremden Lead – die Bewertung der KI nicht (nichts rückwirkend)", () => {
    const review = body(qa, "export async function reviewCall(", "\n}\n");
    expect(review.indexOf("detachFromOtherBuyerLead(db, tenantId, call, userId)")).toBeGreaterThan(-1);
    expect(review.indexOf("detachFromOtherBuyerLead(db, tenantId, call, userId)")).toBeLessThan(review.indexOf("let lead = call.leadId ?"));
    expect(review).toContain("if (lead && detached) await adoptDetachedCall(db, tenantId, call.id, lead.id, detached.fromLeadId, fresh.created);");
    const answer = body(qa, "async function leadFollowsAnswer(", "\n}\n");
    expect(answer.indexOf("detachFromOtherBuyerLead(db, tenantId, call, userId)")).toBeLessThan(answer.indexOf("let lead = call.leadId ?"));
    expect(body(qa, "export async function processCall(", "\n}\n")).not.toContain("detachFromOtherBuyerLead");
  });
  it("Nachsenden nur auf Klick, nur Gespräche, deren Lead beim anderen Käufer liegt; nie zweimal gleichzeitig", () => {
    const send = body(qa, "export async function sendCallsToCampaignBuyer(", "\n}\n");
    expect(send).toContain('row.leadOutcome?.kind === "anderer_kaeufer"');
    expect(send).toContain("if (sendingToCampaignBuyer.has(tenantId)) return { queued: 0, running: true };");
    const one = body(qa, "export async function sendCallToCampaignBuyer(", "\n}\n");
    expect(one).toContain("if (!call || call.decision !== \"freigegeben\") return \"übersprungen\";");
    expect(one).toContain("const detached = await detachFromOtherBuyerLead(db, tenantId, call, userId); if (!detached) return \"übersprungen\";");
    expect(one).toContain("quiet: true"); // der neue Lead gehört zum Tag des Gesprächs
    expect(one).toContain("return deliverAfterApproval(db, tenantId, lead.id, userId, decidedAt);");
    const routers = src("routers.ts");
    expect(routers).toContain('sendCallsToCampaignBuyer: leadopsProcedure');
    expect(body(routers, "sendCallsToCampaignBuyer: leadopsProcedure", "}),")).toContain("if (agentScopes.get(tenant)) throw new TRPCError({ code: \"FORBIDDEN\"");
    // Käufer je Gespräch nur für Inhaber und Admins
    expect(routers).toContain("if (hidesMoney(tenant) || agentScopes.get(tenant)) return (await callQa.listCalls(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) })).map((row) => ({ ...row, leadOutcome: null }));");
  });
  it("derselbe Kunde als eigener Lead für einen anderen Käufer zählt auf „Leads“ nicht als Dublette", () => {
    const duplicates = body(src("routers.ts"), "function getDuplicateLeadIds(", "\n}\n");
    expect(duplicates).toContain("sameCustomerLeadId) continue;");
  });
  it("der fremde Lead bleibt, wie er war – nur die Gesprächsnummer zeigt wieder auf sein eigenes Gespräch; das Opt-in geht mit", () => {
    const owner = src("call-lead-owner.ts");
    const detach = body(owner, "export async function detachFromOtherBuyerLead(", "\n}\n");
    expect(detach).toContain("await db.update(callRecords).set({ leadId: null, rawContactId: null })");
    expect(detach).not.toMatch(/set\(\{ status/);
    expect(detach).toContain("if (Number(meta.callRecordId) === call.id)");
    expect(owner).toContain("await db.update(optIns).set({ leadId: toLeadId })");
  });
});
