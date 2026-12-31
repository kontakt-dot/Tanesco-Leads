import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildWattfoxPayout, FOREIGN_GAP_TEXT, monthRange, payoutMonths, payoutRange, type PayoutMessage, type PayoutTransaction } from "../shared/wattfox-payout";
import { helpAnswer } from "../shared/help-knowledge";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 586 – „Auszahlung von WattFox“ (Wunsch vom 31.12., 15:21: „um den eigentlichen Betrag zu sehen, der WattFox uns auszahlt … Conversion …
 * Moderationszeitraum, Datum auswählen und nur die bestätigten Leads“; 15:27 Möglichkeit 1; 15:33 „echte Gesamtsumme ab jetzt“). Nummern erfunden.
 */
const tx = (values: Partial<PayoutTransaction> & { externalId: string }): PayoutTransaction => ({ reference: null, leadId: 1, leadPublicId: "L-1", status: "confirmed", processedAt: "2027-01-10T10:00:00Z", paidAt: null, commission: "100.00", ...values });
let nextId = 0;
const msg = (at: string, payload: Record<string, unknown>): PayoutMessage => ({ id: (nextId += 1), receivedAt: at, payload });

describe("Version 586 – Rechnung der Auszahlung", () => {
  it("über uns: nur „validiert“ (bestätigt oder ausgezahlt) mit Bearbeitungsdatum im Zeitraum; offen und storniert zählen nicht", () => {
    const payout = buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", messages: [], transactions: [
      tx({ externalId: "1001", commission: "120.00" }),
      tx({ externalId: "1002", commission: "80.50", paidAt: "2027-01-20T08:00:00Z" }), // schon ausgezahlt – zählt
      tx({ externalId: "1003", status: "cancelled", commission: "90.00" }),
      tx({ externalId: "1004", status: "open", processedAt: null }),
      tx({ externalId: "1005", processedAt: "2026-12-31T23:30:00Z" }), // 31.12. 23:30 Uhr UTC = 1.1. 0:30 Uhr deutsche Zeit → Januar
      tx({ externalId: "1006", processedAt: "2026-12-31T22:30:00Z" }), // 31.12. 23:30 Uhr deutsche Zeit → Dezember
    ] });
    expect(payout).toMatchObject({ total: 300.5, count: 3, ours: { total: 300.5, count: 3 }, foreign: { total: 0, count: 0 } });
    expect(payout.rows.map((row) => row.order).sort()).toEqual(["1001", "1002", "1005"]);
    expect(payout.rows.find((row) => row.order === "1002")).toMatchObject({ paid: true, ours: true, leadPublicId: "L-1" });
  });
  it("Transaktion ohne Lead (bis v501) zählt als „nicht über uns“", () => {
    const payout = buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-31", messages: [], transactions: [tx({ externalId: "2001", leadId: null, leadPublicId: null, processedAt: "2026-12-05T10:00:00Z", commission: 70 })] });
    expect(payout).toMatchObject({ ours: { count: 0 }, foreign: { total: 70, count: 1 } }); expect(payout.rows[0]).toMatchObject({ ours: false, leadPublicId: null });
  });
  it("nicht über uns: je Bestell-ID der letzte Stand und die letzte Provision – das Datum ist seit v588 die letzte Meldung (Moderationsdatum wie im Portal)", () => {
    const payout = buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", transactions: [], messages: [
      msg("2027-01-03T09:00:00Z", { bestell_id: "3001", status: "Offen" }), msg("2027-01-08T09:00:00Z", { bestell_id: "3001", status: "Bestätigt", provision: "118,00" }),
      msg("2027-01-04T09:00:00Z", { bestell_id: "3002", status: "Bestätigt", provision: "132,00" }), msg("2027-01-09T09:00:00Z", { bestell_id: "3002", status: "Abgelehnt", grund: "Kein Interesse" }), // storniert
      msg("2027-01-05T09:00:00Z", { bestell_id: "3003", status: "Offen" }), // offen
      msg("2026-12-28T09:00:00Z", { bestell_id: "3004", status: "Bestätigt", provision: "99,00" }), msg("2027-01-12T09:00:00Z", { bestell_id: "3004", status: "Ausgezahlt" }), // seit v588: letzte Änderung im Januar
      msg("2027-01-06T09:00:00Z", { bestell_id: "3005", status: "Bestätigt", provision: "50,00" }), msg("2027-01-07T09:00:00Z", { bestell_id: "3005", status: "Bestätigt", provision: "55,00" }), // Provision geändert
      msg("2027-01-06T09:00:00Z", { status: "Bestätigt", provision: "40,00" }), // ohne Bestell-ID – zählt nicht
    ] });
    expect(payout).toMatchObject({ total: 272, count: 3, foreign: { total: 272, count: 3 }, ours: { total: 0, count: 0 } });
    expect(payout.rows.map((row) => [row.order, row.commission, row.at.slice(0, 10)])).toEqual([["3004", 99, "2027-01-12"], ["3001", 118, "2027-01-08"], ["3005", 55, "2027-01-07"]]);
    const december = buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-31", transactions: [], messages: [msg("2026-12-28T09:00:00Z", { bestell_id: "3004", status: "Bestätigt", provision: "99,00" }), msg("2027-01-12T09:00:00Z", { bestell_id: "3004", status: "Ausgezahlt" })] });
    expect(december.rows).toEqual([]); // seit v588: die letzte Änderung war im Januar
  });
  it("storniert und wieder bestätigt: das Datum der neuen Bestätigung", () => {
    const payout = buildWattfoxPayout({ from: "2027-01-15", to: "2027-01-31", transactions: [], messages: [msg("2027-01-02T09:00:00Z", { bestell_id: "4001", status: "Bestätigt", provision: "90,00" }), msg("2027-01-05T09:00:00Z", { bestell_id: "4001", status: "Storniert" }), msg("2027-01-20T09:00:00Z", { bestell_id: "4001", status: "Genehmigt" })] });
    expect(payout.rows).toHaveLength(1); expect(payout.rows[0]).toMatchObject({ order: "4001", commission: 90, at: "2027-01-20T09:00:00.000Z" });
  });
  it("eine Bestellung mit Transaktion zählt nur über die Transaktion – auch wenn es Meldungen ohne Lead zu ihr gibt", () => {
    const payout = buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", transactions: [tx({ externalId: "5001", commission: 100 })], messages: [msg("2027-01-02T09:00:00Z", { bestell_id: "5001", status: "Bestätigt", provision: "100,00" })] });
    expect(payout).toMatchObject({ total: 100, count: 1, ours: { count: 1 }, foreign: { count: 0 } });
  });
  it("Lücke vom 14. bis 31.12.2026 nur bei Zeiträumen, die sie berühren; von und bis werden sortiert", () => {
    const empty = { transactions: [], messages: [] };
    expect(buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-31", ...empty }).missingForeign).toBe(true);
    expect(buildWattfoxPayout({ from: "2026-12-01", to: "2026-12-12", ...empty }).missingForeign).toBe(false);
    expect(buildWattfoxPayout({ from: "2027-01-01", to: "2027-01-31", ...empty }).missingForeign).toBe(false);
    expect(payoutRange("2027-01-31", "2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(() => payoutRange("31.01.2027", "2027-01-01")).toThrow("Bitte einen Zeitraum mit Datum von und bis wählen.");
    expect(FOREIGN_GAP_TEXT).toContain("vom 14. bis 31.12.2026");
  });
  it("Monate zur Auswahl – der laufende zuerst, deutsche Zeit, Schaltjahr", () => {
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" }); expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    const months = payoutMonths(new Date("2026-12-31T23:30:00Z"), 3); // 1.1.2027 0:30 Uhr deutsche Zeit
    expect(months.map((month) => month.label)).toEqual(["Januar 2027", "Dezember 2026", "November 2026"]); expect(months[1]).toMatchObject({ key: "2026-12", from: "2026-12-01", to: "2026-12-31" });
  });
});

describe("Version 586 – Abfrage, Karte und Hilfe", () => {
  it("die Abfrage ist nur intern und rechnet mit den Meldungen des Kontos", () => {
    const routers = read("routers.ts"); const accounts = read("partner-accounts.ts");
    expect(routers).toContain("wattfoxPayout: leadopsProcedure.input(z.object({ accountId: z.number().int().positive(), from: z.string().regex(");
    expect(routers).toContain('"wattfoxPayout", /* v586: Auszahlung von WattFox */');
    expect(accounts).toContain("export async function wattfoxPayout(db: Db, tenantId: number, input: { accountId: number; from: string; to: string })");
    expect(accounts).toContain("eq(partnerCallbacks.accountId, account.id), gte(partnerCallbacks.receivedAt, since)"); // seit v588 alle Meldungen des Kontos (die letzte je Bestellung zählt)
    expect(accounts).toContain('if (!account || account.provider !== "wattfox") throw new Error("Das WattFox-Konto wurde nicht gefunden.");');
  });
  it("auf der Karte nur bei WattFox – mit eigenem Zeitraum, vier Kacheln und der Liste zum Aufklappen", () => {
    const card = read("../client/src/components/PartnerReport.tsx"); const view = read("../client/src/components/WattfoxPayout.tsx");
    expect(card).toContain("{wattfox && account.id > 0 && !account.virtual && <WattfoxPayout accountId={account.id} who={partner} />}");
    for (const part of ["Summe der Provision", "Bestätigte Bestellungen", "davon über Tanesco Leads", "davon nicht über uns", '<option value="custom">Eigener Zeitraum</option>', "Bestellungen ansehen", "{FOREIGN_GAP_TEXT}"]) expect(view, part).toContain(part);
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 586 ───"));
    expect(block).toContain(".pr-payout-values{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}"); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("Hilfe: „Wie sehe ich, was WattFox uns auszahlt?“", () => {
    expect(helpAnswer("Wie sehe ich, was WattFox uns tatsächlich auszahlt?")).toContain("Auszahlung von WattFox (seit Version 586)");
    expect(helpAnswer("Wo ist der Moderationszeitraum von WattFox?")).toContain("Conversions → Moderationszeitraum → nur bestätigte");
  });
});
