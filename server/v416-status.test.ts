import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { combineRefusals, OPEN_LEAD_STATUS, refusalStatus } from "../shared/api-errors";
import { helpAnswer } from "../shared/help-knowledge";
import { leadJourney } from "../shared/lead-journey";
import { emptyLeadCounts, statusSplit } from "../shared/lead-overview";
import { LEAD_STATUSES, LEAD_STATUS_LABEL, isRefusedStatus } from "../shared/lead-status";
import { isDuplicateClaim } from "../shared/partner-duplicate";
import { wattfoxProductName, wattfoxSwapMain } from "../shared/wattfox";

/**
 * Version 416 (Wünsche vom 01.12.):
 *  1. „Ich will hier als Statusmeldung Dublette haben“ – und eine eigene Sparte „PrePing abgelehnt“: Absagen bei der Übergabe bekommen
 *     einen eigenen Status („dublette“ / „vorab_abgelehnt“). Auch wenn eine Plattform den Lead später als Dublette storniert oder eine
 *     Reklamation mit Grund Dublette genehmigt wird. Hakt nur die Schnittstelle, bleibt der Status.
 *  2. „Ich will, dass er der Bestellung zugeordnet wird“: Nach „Freigeben & verkaufen“ geht der Lead gleich an die passende Bestellung.
 *  3. Wattfox meldete „already know“ – die andere Software bekam denselben Kunden kurz danach als Heizung (Wärmepumpe) mit Photovoltaik als
 *     Zusatzinteresse durch. Will der Kunde beides, geht der Lead einmal mit dem anderen Produkt vorn raus.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v416.“), die Oberfläche im Vorschau-Test (client/src/demo/__tests__/v416.test.tsx).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 416 – neue Status", () => {
  it("Liste, Namen, Datenbank", () => {
    expect(LEAD_STATUSES).toEqual(["neu", "genehmigt", "zugewiesen", "reklamiert", "fehlerhaft", "deaktiviert", "hängend", "dublette", "vorab_abgelehnt"]);
    expect(LEAD_STATUS_LABEL.dublette).toBe("Dublette"); expect(LEAD_STATUS_LABEL.vorab_abgelehnt).toBe("PrePing abgelehnt");
    expect(isRefusedStatus("dublette")).toBe(true); expect(isRefusedStatus("genehmigt")).toBe(false);
    expect(read("../drizzle/0135_lead_status_dublette.sql")).toContain("enum('neu','genehmigt','zugewiesen','reklamiert','fehlerhaft','deaktiviert','hängend','dublette','vorab_abgelehnt') NOT NULL DEFAULT 'neu'");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0135_lead_status_dublette"');
    expect(read("../drizzle/schema.ts")).toContain('mysqlEnum("status", ["neu", "genehmigt", "zugewiesen", "reklamiert", "fehlerhaft", "deaktiviert", "hängend", "dublette", "vorab_abgelehnt"])');
    expect(Object.keys(emptyLeadCounts())).toEqual(expect.arrayContaining(["dublette", "vorab_abgelehnt", "dubletten"]));
    expect(OPEN_LEAD_STATUS.has("vorab_abgelehnt")).toBe(true);
  });

  it("welche Antwort welchen Status macht – Störungen ändern nichts", () => {
    expect(refusalStatus(400, '{"status":"error","error":"4032: Sorry, we already know this lead"}')).toBe("dublette");
    expect(refusalStatus(409, "Conflict")).toBe("dublette");
    expect(refusalStatus(400, '{"status":"error","error":"Postleitzahl außerhalb des Liefergebiets"}')).toBe("vorab_abgelehnt");
    expect(refusalStatus(422, '{"errors":{"email":["is invalid"]}}')).toBe("vorab_abgelehnt");
    expect(refusalStatus(422, '{"error":"Für Wattfox fehlt: E-Mail – nicht gesendet"}')).toBe("vorab_abgelehnt"); // Pflichtangabe fehlt: auch eine Absage
    expect(refusalStatus(400, '{"error":"quota reached"}')).toBe("vorab_abgelehnt");
    for (const [status, body] of [[401, "unauthorized"], [403, ""], [404, "Not Found"], [429, ""], [500, ""], [503, "Service unavailable"], [null, "ETIMEDOUT"], [null, "ECONNREFUSED"]] as const) expect(refusalStatus(status, body)).toBeNull();
    expect(combineRefusals(null, "vorab_abgelehnt")).toBe("vorab_abgelehnt"); expect(combineRefusals("vorab_abgelehnt", "dublette")).toBe("dublette"); expect(combineRefusals("dublette", null)).toBe("dublette"); expect(combineRefusals(null, null)).toBeNull();
  });

  it("Reklamation oder Storno mit Grund Dublette", () => {
    expect(isDuplicateClaim("Dublette")).toBe(true); expect(isDuplicateClaim("Duplikat")).toBe(true); expect(isDuplicateClaim("Partner-Storno (wattfox)", "WattFox: storniert – Dublette")).toBe(true);
    expect(isDuplicateClaim("Falsche Telefonnummer")).toBe(false); expect(isDuplicateClaim("Kein Interesse", "Kunde nicht erreichbar")).toBe(false);
  });

  it("der Weg des Leads und die Leiste über der Tabelle kennen die Status", () => {
    const base = { createdAt: new Date("2026-12-01T10:00:00Z"), call: null, claims: [] };
    const dup = leadJourney({ ...base, status: "dublette", deliveries: [] } as never); expect(dup.find((step) => step.key === "auslieferung")).toMatchObject({ title: "Dublette", state: "fail" });
    const refused = leadJourney({ ...base, status: "vorab_abgelehnt", deliveries: [] } as never); expect(refused.find((step) => step.key === "auslieferung")).toMatchObject({ title: "PrePing abgelehnt", state: "fail" });
    const status = { ...emptyLeadCounts(), neu: 1, genehmigt: 2, dublette: 3, vorab_abgelehnt: 4 } as never;
    expect(statusSplit(status).reduce((sum, part) => sum + part.count, 0)).toBe(10);
  });
});

describe("Version 416 – wo der Status gesetzt wird", () => {
  it("direkt senden, Bestellung, Storno, Reklamation, einmalige Umstellung", () => {
    const direct = read("./direct-delivery.ts");
    expect(direct).toContain('const SENDABLE = new Set<string>(["neu", "genehmigt", "hängend", "dublette", "vorab_abgelehnt"]);');
    expect(direct).toContain("if (!SENDABLE.has(before) && !assignedToThisBuyer) return; // liegt schon bei einem anderen Käufer");
    expect(direct).toContain("export async function settleRefusedStatuses(db: Db, now = new Date())");
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain('const fromRefusal = lead.status === "reklamiert" ? null : refusal === "dublette" ? "dublette" : mappedClaim ? null : refusal;');
    expect(pipeline).toContain("const restoredStatus = untouched ? lead.status : fromRefusal ?? (claimId ? \"reklamiert\" : stopOnExhausted ? \"hängend\" : lead.status === \"zugewiesen\" ? \"genehmigt\" : lead.status);");
    expect(read("./partner-accounts.ts")).toContain("if (isDuplicateClaim(input.reasonText, input.status)) {");
    expect(read("./publicApi.ts")).toContain('const claimedStatus = isDuplicateClaim(reason.name, comment) ? "dublette" as const : "reklamiert" as const;');
    expect(read("./routers.ts")).toContain('const next = isDuplicateClaim(claim.reason, claim.details) ? "dublette" as const : "reklamiert" as const;');
    expect(read("./routers.ts")).toContain('export const ASSIGNABLE_TO_BUYER = new Set(["neu", "genehmigt", "hängend", "dublette", "vorab_abgelehnt"]);');
    expect(read("./delivery-scheduler.ts")).toContain("const { settleRefusedStatuses } = await import(\"./direct-delivery\");");
  });

  it("Oberfläche: Reiter „PrePing abgelehnt“, Farbe, Status-Etikett", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('const labels = ["Alle", "Neu", "Freigegeben", "Kontingent voll", "Kombi-Leads", "Ausgeliefert", "Reklamiert", "Fehlerhaft", "Hängend", "Deaktiviert", "PrePing abgelehnt", "Dubletten"] as const;'); // v418: „Ausgeliefert“; v568: „Kontingent voll“; v585: „Kombi-Leads“
    expect(leads).toContain('"PrePing abgelehnt": "vorab_abgelehnt"');
    expect(read("../client/src/lib/colors.ts")).toContain('vorab_abgelehnt: { color: "#92400e", label: "PrePing abgelehnt" },');
    // v417: darunter steht nichts mehr („bei <Käufer>“ ist weg) – nur das Etikett
    expect(read("../client/src/components/LeadTable.tsx")).toContain('const status = statusStyle(lead.status); const pill = <span className="lt-pill-status" style={tint(status.color)}><i aria-hidden="true" />{status.label}</span>;'); // v494: darunter nur der Grund bei „Hängend“ oder ein neuer Versuch
  });
});

describe("Version 416 – Freigeben & verkaufen geht gleich an die Bestellung", () => {
  it("nach der Freigabe (von Hand und von der KI) – nur dieser Lead", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("export async function deliverAfterApproval(db: Db, tenantId: number, leadId: number, actorUserId: number | null, since: Date)");
    expect(qa).toContain('if (!lead || lead.kind !== "verkauf" || lead.status !== "genehmigt") return "übersprungen";');
    expect(qa).toContain('if (input.decision === "freigegeben" && config.autoDeliver) await deliverAfterApproval(db, tenantId, target.id, userId, decidedAt);'); // v419: nach den Feldern aus dem Gespräch (forward)
    expect(qa).toContain('if (decision === "freigegeben" && config.autoDeliver) await deliverAfterApproval(db, call.tenantId, target.id, null, decidedAt);');
    expect(read("../client/src/components/CallQaWorkspace.tsx")).toContain("Freigeben: Der Lead wird „Freigegeben“ und geht gleich an die passende Auslieferung."); // v419: ohne „Lieferkette“; seit v449 beim Drüberfahren am Knopf
  });
});

describe("Version 416 – Wattfox: Dublette nur für ein Produkt", () => {
  it("das andere Produkt kommt nach vorn – ohne zweites Produkt bleibt es bei der Dublette", () => {
    const pv = { productId: 2, childinterests: [6], otherinterests: [20], firstname: "Erika" };
    expect(wattfoxSwapMain(pv)).toEqual({ payload: { productId: 20, childinterests: [6], otherinterests: [2], firstname: "Erika" }, from: 2, to: 20 });
    expect(wattfoxSwapMain({ productId: 20, childinterests: [6], otherinterests: [2] })).toMatchObject({ payload: { productId: 2, otherinterests: [20] }, from: 20, to: 2 });
    expect(wattfoxSwapMain({ productId: 2 })).toBeNull(); expect(wattfoxSwapMain({ productId: 2, otherinterests: [] })).toBeNull();
    expect(wattfoxProductName(2)).toBe("Photovoltaik"); expect(wattfoxProductName(20)).toBe("Heizung (Wärmepumpe)");
    const send = read("./outbound-endpoints.ts");
    expect(send).toContain("if (wattfox && response.status === 400 && isPartnerDuplicate(response.status, text)) {");
    expect(send).toContain("Wattfox kannte den Kunden schon für ${result.switched.from} – noch einmal als ${result.switched.to} mit ${result.switched.from} als Zusatzinteresse gesendet:");
  });
});

describe("Version 416 – Hilfe", () => {
  it("erklärt die Status und die Freigabe", () => {
    expect(helpAnswer("Was bedeutet der Lead-Status PrePing abgelehnt in der Leads-Liste?")).toContain("Status „Dublette“ und „PrePing abgelehnt“ (seit Version 416)");
    const wattfox = helpAnswer("Wie geht ein Lead mit Zusatzinteresse an Wattfox?"); expect(wattfox).toContain("Seit Version 416 geht ein Lead nach „Freigeben & verkaufen“ dann gleich an die passende Auslieferung"); expect(wattfox).toContain("Dublette nur für ein Produkt (seit Version 416)");
  });
});
