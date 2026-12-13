import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPartnerReport, computePlatformMoney, type ReportAccount, type ReportDelivery, type ReportTransaction } from "../shared/partner-report";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 502 – Wunsch vom 13.12., 22:12: „Wir hatten ja noch bei WattFox diese Anbindung zu der anderen Software … Bestellungen ohne Leads bei uns.
 * Ich will, dass du diese Funktion rausbaust. Es soll nur noch das getrackt werden bei Plattformen, was tatsächlich über unsere Plattform rausgeht.“
 * Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 11, day, hour));
const account = (id: number, provider: string): ReportAccount => ({ id, provider, label: null, buyerName: `Käufer ${id}`, mode: "push", hasAccess: true, lastSyncAt: null, lastSyncNote: null, buyerUserId: id + 100 });
const delivery = (accountId: number, leadId: number, day: number): ReportDelivery => ({ accountId, leadId, buyerName: `Käufer ${accountId}`, categoryId: 1, deliveredAt: at(day), result: "accepted" });
const tx = (id: number, accountId: number, leadId: number | null, commission: number, day: number): ReportTransaction => ({ id, accountId, leadId, status: "confirmed", transactionAt: at(day), processedAt: at(day), paidAt: null, commission, campaignId: null, campaignName: null, partnerCategory: "Photovoltaik", subId: leadId ? null : "fremd-1", cancelReason: null });

const accounts = [account(1, "wattfox"), account(2, "aroundhome")];
const deliveries = [delivery(1, 501, 5), delivery(2, 502, 6)];
const transactions = [
  tx(1, 1, 501, 40, 5), // unser Lead an WattFox
  tx(2, 1, null, 70, 5), // Bestellung aus einer anderen Software – kein Lead bei uns
  tx(3, 1, 999, 55, 5), // ein Lead, den wir WattFox nie geschickt haben
  tx(4, 2, 502, 30, 6), // unser Lead an Aroundhome
  tx(5, 2, null, 90, 6), // direkt bei Aroundhome eingeliefert (Haustür)
];
const range = { from: at(1), until: at(20, 23) };

describe("v502 – Plattformen zählen nur, was über uns rausging", () => {
  it("Karten: nur Leads von uns – keine Bereiche, Zähler oder Provision für Meldungen ohne unseren Lead", () => {
    const cards = buildPartnerReport({ accounts, deliveries, transactions, filter: { ...range, basis: "delivery" }, today: "2026-12-13" });
    expect(cards.map((card) => [card.account.provider, card.counts.delivered, card.counts.confirmed, card.counts.commission])).toEqual([["wattfox", 1, 1, 40], ["aroundhome", 1, 1, 30]]);
    for (const card of cards) { expect(card).not.toHaveProperty("direct"); expect(card).not.toHaveProperty("unmatched"); expect(card).not.toHaveProperty("unmatchedCommission"); }
    // auch nach Transaktionsdatum zählen fremde Bestellungen nicht
    const byTransaction = buildPartnerReport({ accounts, deliveries, transactions, filter: { ...range, basis: "transaction" }, today: "2026-12-13" });
    expect(byTransaction.map((card) => card.counts.commission)).toEqual([40, 30]);
  });

  it("Dashboard „Umsatz aus Plattformen“: nur die Provision unserer Leads", () => {
    const money = computePlatformMoney({ accounts, deliveries, transactions, ...range });
    expect(money).toMatchObject({ confirmed: 70, confirmedLeads: 2, open: 0, openLeads: 0 });
    expect(money.byPlatform).toEqual([{ name: "WattFox", confirmed: 40, confirmedLeads: 1, openLeads: 0 }, { name: "Aroundhome", confirmed: 30, confirmedLeads: 1, openLeads: 0 }]);
    expect(read("../shared/partner-report.ts")).not.toContain("for (const tx of loose)");
  });

  it("Server: WattFox-Meldung ohne Lead von uns → 200, aber nichts angelegt; Aroundhome-Abgleich speichert nur Vorgänge zu unseren Leads", () => {
    const server = read("./partner-accounts.ts");
    const handler = server.slice(server.indexOf("export async function handleWattfoxCallback("), server.indexOf("export async function wattfoxConnection("));
    const early = handler.indexOf("if (!lead) {"); expect(early).toBeGreaterThan(0); expect(early).toBeLessThan(handler.indexOf("upsertPartnerTransaction("));
    expect(handler).toContain("return { status: 200, body: { ok: true, matched: false, counted: false, lead_id: null, status: call.kind, cancelled: call.kind === \"cancelled\", ...hint } };");
    expect(handler).toContain("– kein Lead von uns, zählt nicht"); // „zuletzt gemeldet“ am Konto zieht trotzdem nach
    expect(server).toContain("const ours = and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.accountId, account.id), isNotNull(partnerCallbacks.leadId));");
    expect(server).toContain("calledAt: account.lastSyncAt ?? null,"); expect(server).not.toContain("unmatched: Number(");
    expect(server).toContain("if (externalId && lead) {");
  });

  it("Oberfläche: keine Bereiche „Bestellungen ohne Lead bei uns“ / „Direkt bei … eingeliefert“ mehr; WattFox-Box erklärt, wenn nur fremde Meldungen kamen", () => {
    const report = read("../client/src/components/PartnerReport.tsx"); const connect = read("../client/src/components/WattfoxConnect.tsx");
    expect(report).not.toContain("directWord"); expect(report).not.toContain("card.unmatched"); expect(report).not.toContain("eingeliefert`");
    expect(report).toContain("const live = wattfox && ((connection.data?.total ?? 0) > 0 || Boolean(connection.data?.calledAt));");
    expect(connect).not.toContain("connection.unmatched"); expect(connect).toContain("WattFox meldet schon – bisher nur zu Bestellungen, die nicht von uns kommen.");
    const preview = read("../client/src/demo/backend.ts"); expect(preview).not.toContain("unmatched: calls.filter"); expect(preview).toContain("calledAt:");
  });

  it("Hilfe erklärt es", () => {
    const answer = helpAnswer("Wo sind die Bestellungen ohne Lead bei uns hin?");
    expect(answer).toContain("Seit Version 502 zählt unter Plattformen nur, was tatsächlich über Tanesco Leads rausgegangen ist"); expect(answer).toContain("Ältere Einträge sind nicht gelöscht");
  });
});
