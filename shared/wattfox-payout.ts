/**
 * v586 (Wunsch vom 31.12., 15:21: „um den eigentlichen Betrag zu sehen, der WattFox uns auszahlt … auf Conversion klicken, Moderationszeitraum, Datum auswählen
 * und nur die bestätigten Leads … Das ist dann die tatsächliche Summe, die wir ausbezahlt bekommen. Können wir das bei Plattformen widerspiegeln?“ –
 * 15:27 „Möglichkeit 1: aus den Meldungen, die schon ankommen“, 15:33 „Ja: echte Gesamtsumme ab jetzt“):
 * „Auszahlung von WattFox“ auf der Karte von WattFox – alle Bestellungen, die WattFox im Zeitraum bestätigt hat (Moderation) und die noch bestätigt sind,
 * mit der Summe ihrer Provision. Wie im Portal von WattFox: Conversions → Moderationszeitraum → nur bestätigte.
 *  - über Tanesco Leads: die Transaktionen zu Leads von uns – Stand „validiert“ (bestätigt oder ausgezahlt), Bearbeitungsdatum = wann WattFox bestätigt hat
 *  - nicht über uns: Bestellungen aus einer anderen Software – Meldungen ohne Lead von uns (seit v583 aufgehoben; bis v501 auch als Transaktion ohne Lead);
 *    je Bestell-ID zählt der letzte Stand, das Datum ist die Meldung, mit der die Bestellung bestätigt wurde
 * Reine Rechnung – Server (server/partner-accounts.ts) und Vorschau (client/src/demo/wattfox-payout.ts) geben ihr die Zeilen.
 * v588 (31.12., 20:33: „bei WattFox stimmt das nicht ganz mit dem Validierungszeitraum bzw. dem Moderationsdatum“): Das Datum ist jetzt wie im Portal die
 * LETZTE Änderung der Bestellung (Moderationszeitraum = Zeitpunkt der letzten Änderung bei WattFox) – der Tag der letzten Meldung von WattFox zu dieser
 * Bestell-ID, bei uns wie bei Bestellungen aus einer anderen Software. Bis v587 zählte der Tag der ersten Meldung „Bestätigt“.
 */
import { berlinDayKey, shiftDayKey } from "./berlin-time";
import { readWattfoxCallback, type WattfoxKind } from "./wattfox-webhook";

/** Eine Transaktion des WattFox-Kontos (partnerTransactions) – `leadPublicId` = unsere Lead-Nummer, wenn der Lead von uns ist. */
export type PayoutTransaction = { externalId: string; reference: string | null; leadId: number | null; leadPublicId: string | null; status: string; processedAt: Date | string | null; paidAt: Date | string | null; commission: number | string | null };
/** Eine aufgehobene Meldung von WattFox ohne Lead von uns (partnerCallbacks, leadId leer). */
export type PayoutMessage = { id: number; receivedAt: Date | string; payload: unknown; /** v588: Lead von uns (leer = Bestellung aus einer anderen Software) */ leadId?: number | null };
export type PayoutRow = { order: string; at: string; ours: boolean; leadPublicId: string | null; commission: number; paid: boolean };
export type PayoutPart = { total: number; count: number };
export type WattfoxPayout = { from: string; to: string; total: number; count: number; ours: PayoutPart; foreign: PayoutPart; rows: PayoutRow[]; missingForeign: boolean };

/**
 * v502 (13.12.2026, 23:16 Uhr) bis v583 (31.12.2026, 16:20 Uhr) hat die Software Meldungen zu Bestellungen, die nicht über uns liefen, nicht aufgehoben –
 * für diese Tage fehlen sie in „nicht über uns“ und damit in der Summe.
 */
export const FOREIGN_GAP = { from: "2026-12-13", to: "2026-12-31" } as const;
export const FOREIGN_GAP_TEXT = "Bestellungen, die nicht über Tanesco Leads liefen, fehlen vom 14. bis 31.12.2026 (16 Uhr) – die Software hat ihre Meldungen in dieser Zeit nicht aufgehoben. Seitdem kommen alle an.";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const money = (value: number | string | null | undefined) => { const number = Number(value); return Number.isFinite(number) ? Math.max(0, Math.round(number * 100) / 100) : 0; };
const sum = (rows: PayoutRow[]) => Math.round(rows.reduce((total, row) => total + row.commission, 0) * 100) / 100;
const good = (kind: WattfoxKind) => kind === "confirmed" || kind === "paid";
const asDate = (value: Date | string | null | undefined) => { if (!value) return null; const at = new Date(value); return Number.isNaN(at.getTime()) ? null : at; };

/** Von und bis (JJJJ-MM-TT) in der richtigen Reihenfolge. */
export function payoutRange(from: string, to: string): { from: string; to: string } {
  if (!DAY.test(from) || !DAY.test(to)) throw new Error("Bitte einen Zeitraum mit Datum von und bis wählen.");
  return from <= to ? { from, to } : { from: to, to: from };
}

export function buildWattfoxPayout(input: { from: string; to: string; transactions: PayoutTransaction[]; messages: PayoutMessage[] }): WattfoxPayout {
  const { from, to } = payoutRange(input.from, input.to);
  const inRange = (at: Date) => { const day = berlinDayKey(at); return day >= from && day <= to; };
  const rows: PayoutRow[] = [];
  // alle Meldungen je Bestell-ID (unsere und fremde) – die letzte ist das Moderationsdatum (v588)
  const byOrder = new Map<string, Array<{ id: number; at: Date; kind: WattfoxKind; commission: number | null; foreign: boolean }>>();
  for (const message of input.messages) {
    const payload = message.payload && typeof message.payload === "object" ? (message.payload as Record<string, unknown>) : {};
    const call = readWattfoxCallback(payload); const order = call.order; const received = asDate(message.receivedAt);
    if (!order || !received) continue;
    const list = byOrder.get(order) ?? []; list.push({ id: message.id, at: call.statusAt ?? received, kind: call.kind, commission: call.commission, foreign: message.leadId === null || message.leadId === undefined }); byOrder.set(order, list);
  }
  for (const list of Array.from(byOrder.values())) list.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  const lastAt = (order: string | null | undefined) => { const list = order ? byOrder.get(order) : undefined; return list?.length ? list[list.length - 1].at : null; };
  // Bestellungen mit Transaktion zählen nur über die Transaktion – auch wenn es zu ihnen noch Meldungen ohne Lead gibt (z. B. vor der Zuordnung)
  const known = new Set<string>(); for (const tx of input.transactions) { if (tx.externalId) known.add(tx.externalId); if (tx.reference) known.add(tx.reference); }
  for (const tx of input.transactions) {
    if (tx.status !== "confirmed") continue;
    const at = lastAt(tx.externalId) ?? lastAt(tx.reference) ?? asDate(tx.processedAt); // ohne Meldung (ältere Daten): das Bearbeitungsdatum
    if (!at || !inRange(at)) continue;
    const ours = tx.leadId !== null && tx.leadId !== undefined; // bis v501: Bestellungen aus einer anderen Software als Transaktion ohne Lead
    rows.push({ order: tx.reference || tx.externalId, at: at.toISOString(), ours, leadPublicId: ours ? tx.leadPublicId ?? null : null, commission: money(tx.commission), paid: Boolean(asDate(tx.paidAt)) });
  }
  for (const [order, all] of Array.from(byOrder.entries())) {
    if (known.has(order)) continue;
    const list = all.filter((item) => item.foreign); if (!list.length) continue; // nur Meldungen ohne Lead von uns
    let state: WattfoxKind = "open"; let commission: number | null = null;
    for (const item of list) {
      if (item.commission !== null) commission = item.commission;
      if (item.kind !== "unknown") state = item.kind; // ohne erkennbaren Stand bleibt der letzte – die Meldung zählt trotzdem als Änderung
    }
    const at = list[list.length - 1].at;
    if (!good(state) || !inRange(at)) continue;
    rows.push({ order, at: at.toISOString(), ours: false, leadPublicId: null, commission: money(commission), paid: state === "paid" });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at) || a.order.localeCompare(b.order));
  const ours = rows.filter((row) => row.ours); const foreign = rows.filter((row) => !row.ours);
  return { from, to, total: sum(rows), count: rows.length, ours: { total: sum(ours), count: ours.length }, foreign: { total: sum(foreign), count: foreign.length }, rows, missingForeign: from <= FOREIGN_GAP.to && to >= FOREIGN_GAP.from };
}

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
/** Ein Monat (JJJJ-MM) als Zeitraum vom 1. bis zum letzten Tag. */
export function monthRange(month: string): { from: string; to: string } {
  const [year, index] = month.split("-").map(Number);
  const first = `${year}-${String(index).padStart(2, "0")}-01`;
  const next = index === 12 ? `${year + 1}-01-01` : `${year}-${String(index + 1).padStart(2, "0")}-01`;
  return { from: first, to: shiftDayKey(next, -1) };
}
/** Die letzten Monate zur Auswahl – der laufende zuerst (deutsche Zeit). */
export function payoutMonths(now: Date = new Date(), count = 12): Array<{ key: string; label: string; from: string; to: string }> {
  const [year, month] = berlinDayKey(now).split("-").map(Number);
  return Array.from({ length: count }, (_, back) => {
    const total = year * 12 + (month - 1) - back; const y = Math.floor(total / 12); const m = (total % 12) + 1; const key = `${y}-${String(m).padStart(2, "0")}`;
    return { key, label: `${MONTHS[m - 1]} ${y}`, ...monthRange(key) };
  });
}
