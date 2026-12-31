import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildWattfoxPayout, type PayoutMessage, type PayoutTransaction } from "../shared/wattfox-payout";
import { helpAnswer } from "../shared/help-knowledge";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 588 (31.12., 20:33: „bei WattFox stimmt das nicht ganz mit dem Validierungszeitraum bzw. dem Moderationsdatum – kannst du das nochmal kontrollieren“):
 * Das Datum ist wie im Portal die letzte Änderung der Bestellung – die letzte Meldung von WattFox je Bestell-ID, auch bei Leads von uns. Nummern erfunden.
 */
const tx = (values: Partial<PayoutTransaction> & { externalId: string }): PayoutTransaction => ({ reference: values.externalId, leadId: 7, leadPublicId: "L-7", status: "confirmed", processedAt: "2026-12-20T10:00:00Z", paidAt: null, commission: "100.00", ...values });
let nextId = 0;
const msg = (at: string, payload: Record<string, unknown>, leadId: number | null = null): PayoutMessage => ({ id: (nextId += 1), receivedAt: at, payload, leadId });

describe("Version 588 – Moderationsdatum wie im Portal", () => {
  it("über uns: im Dezember bestätigt, im Januar noch einmal geändert (neue Provision) → zählt im Januar, nicht im Dezember", () => {
    const transactions = [tx({ externalId: "6001", processedAt: "2026-12-20T10:00:00Z", commission: "120.00" })];
    const messages = [msg("2026-12-20T10:00:00Z", { bestell_id: "6001", status: "Bestätigt", provision: "100,00" }, 7), msg("2027-01-05T09:00:00Z", { bestell_id: "6001", status: "Bestätigt", provision: "120,00" }, 7)];
    expect(buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-31", transactions, messages })).toMatchObject({ total: 0, count: 0 });
    const january = buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", transactions, messages });
    expect(january).toMatchObject({ total: 120, count: 1, ours: { total: 120, count: 1 } }); expect(january.rows[0]).toMatchObject({ order: "6001", at: "2027-01-05T09:00:00.000Z", leadPublicId: "L-7" });
  });
  it("über uns ohne Meldung (ältere Daten): das Bearbeitungsdatum wie bisher", () => {
    expect(buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-31", transactions: [tx({ externalId: "6002" })], messages: [] })).toMatchObject({ total: 100, count: 1 });
  });
  it("die letzte Meldung zählt auch ohne erkennbaren Status (z. B. nur eine neue Provision)", () => {
    const payout = buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", transactions: [], messages: [msg("2026-12-29T09:00:00Z", { bestell_id: "6003", status: "Bestätigt", provision: "90,00" }), msg("2027-01-03T09:00:00Z", { bestell_id: "6003", provision: "95,00" })] });
    expect(payout.rows).toEqual([{ order: "6003", at: "2027-01-03T09:00:00.000Z", ours: false, leadPublicId: null, commission: 95, paid: false }]);
  });
  it("Server, Ansicht und Hilfe: alle Meldungen des Kontos; „Moderiert am“; Datum = letzte Meldung", () => {
    const accounts = read("partner-accounts.ts");
    expect(accounts).toContain("payload: partnerCallbacks.payload, leadId: partnerCallbacks.leadId }).from(partnerCallbacks).where(and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.provider, \"wattfox\"), eq(partnerCallbacks.accountId, account.id), gte(partnerCallbacks.receivedAt, since)))");
    const view = read("../client/src/components/WattfoxPayout.tsx");
    expect(view).toContain("<th>Moderiert am</th>"); expect(view).toContain("gezählt nach dem Moderationsdatum wie im Portal: dem Tag der letzten Meldung von {who} zur Bestellung");
    expect(helpAnswer("Wie zählt die Auszahlung von WattFox das Moderationsdatum?")).toContain("der Tag der letzten Meldung von WattFox zu dieser Bestellung");
  });
});
