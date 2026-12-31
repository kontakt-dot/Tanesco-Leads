/**
 * v586: „Auszahlung von WattFox“ in der Vorschau – Spiegel von wattfoxPayout (server/partner-accounts.ts) mit derselben Rechnung (shared/wattfox-payout.ts).
 * Über Tanesco Leads: die Beispiel-Transaktionen des Beispielkontos 9003 (dieselben Bestell-IDs wie in „Meldungen von WattFox“); nicht über uns: erfundene
 * Meldungen zu Bestellungen aus einer anderen Software. Eigene Konten der Vorschau rechnen mit ihren aufgehobenen Meldungen ohne Lead.
 */
import { buildWattfoxPayout, type PayoutMessage, type PayoutTransaction } from "../../../shared/wattfox-payout";
import type { ReportTransaction } from "../../../shared/partner-report";
import type { Store } from "./store";

type Procedures = Record<string, (input: any) => unknown>;
type Row = Record<string, unknown>;

/** Bestell-ID einer Beispiel-Transaktion – wie in sampleWattfoxCalls (./partner-sample). */
export const sampleOrderId = (txId: number) => String(418_000 + txId * 13);

/** Erfundene Meldungen ohne Lead von uns: je Bestellung ihr Weg (vor wie vielen Tagen, Status, Provision) – die neueste Meldung zählt. */
const FOREIGN: Array<[string, Array<[number, string, string | null]>]> = [
  ["512031", [[12, "Offen", null], [6, "Bestätigt", "118,00"]]],
  ["512047", [[15, "Offen", null], [9, "Bestätigt", "96,50"], [2, "Ausgezahlt", "96,50"]]],
  ["512052", [[10, "Offen", null], [4, "Bestätigt", "132,00"], [1, "Abgelehnt", null]]], // später storniert – zählt nicht
  ["512066", [[8, "Offen", null], [3, "Bestätigt", "104,00"]]],
  ["512071", [[20, "Offen", null], [14, "Bestätigt", "89,00"]]],
  ["512088", [[5, "Offen", null]]], // noch offen – zählt nicht
  ["512093", [[44, "Offen", null], [38, "Bestätigt", "121,00"]]],
  ["512104", [[2, "Offen", null], [0, "Bestätigt", "99,00"]]],
];
export function sampleForeignMessages(now: Date = new Date()): PayoutMessage[] {
  const ago = (days: number, hours = 0) => new Date(now.getTime() - days * 86_400_000 - hours * 3_600_000);
  const out: PayoutMessage[] = []; let id = 95_000;
  for (const [order, steps] of FOREIGN) {
    const placed = ago(steps[0][0], 4);
    for (const [days, status, provision] of steps) out.push({ id: (id += 1), receivedAt: ago(days, 1), payload: { bestell_id: order, status, ...(provision ? { provision } : {}), zeitpunkt: placed.toISOString() } });
  }
  return out;
}

export function registerWattfoxPayout(env: { procedures: Procedures; store: () => Store; transactions: () => ReportTransaction[]; leads: () => Array<{ id: number; publicId: string }> }) {
  env.procedures["leadops.wattfoxPayout"] = (input: { accountId: number; from: string; to: string }) => {
    if (input.accountId === 9003) {
      const publicIdOf = new Map(env.leads().map((lead) => [lead.id, lead.publicId]));
      const transactions: PayoutTransaction[] = env.transactions().filter((tx) => tx.accountId === 9003).map((tx) => ({ externalId: sampleOrderId(tx.id), reference: sampleOrderId(tx.id), leadId: tx.leadId, leadPublicId: tx.leadId !== null ? publicIdOf.get(tx.leadId) ?? null : null, status: tx.status, processedAt: tx.processedAt, paidAt: tx.paidAt, commission: tx.commission }));
      return buildWattfoxPayout({ from: input.from, to: input.to, transactions, messages: sampleForeignMessages() });
    }
    const tables = env.store().tables as unknown as Record<string, Row[]>;
    const account = (tables.partnerAccounts ?? []).find((row) => row.id === input.accountId);
    if (!account || account.provider !== "wattfox") throw new Error("Das WattFox-Konto wurde nicht gefunden.");
    const messages = (tables.partnerCallbacks ?? []).filter((row) => row.accountId === account.id && !row.leadId).map((row) => ({ id: row.id as number, receivedAt: row.receivedAt as Date, payload: row.payload }));
    return buildWattfoxPayout({ from: input.from, to: input.to, transactions: [], messages });
  };
}
