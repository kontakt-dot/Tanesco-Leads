import { providerName } from "./partner-report";

/**
 * v409: Was eine Plattform (WattFox, Aroundhome) für einen Lead zahlt – aus ihrer Rückmeldung. Es steht in der Lead-Liste in der Spalte „Preis“,
 * wird aber getrennt gespeichert: Der Preis beim Lead (kommt beim Eingang mit, Filter „Preis von/bis“) und der Preis der Auslieferung
 * (aus der Bestellung – Rechnungen, Umsatz) bleiben unverändert. So bekommt eine Plattform keine Rechnung und im Dashboard zählt nichts doppelt.
 * Gibt es zu einem Lead mehrere Meldungen, gilt die zuletzt geänderte.
 */
export type PlatformPrice = { provider: string; partner: string; status: "open" | "confirmed" | "cancelled"; commission: number; paid: boolean; at: Date | null };
export type PlatformPriceRow = { id?: number; leadId: number | null; provider: string; status: string; commission: string | number | null; transactionAt?: Date | string | null; processedAt?: Date | string | null; paidAt?: Date | string | null; updatedAt?: Date | string | null };

const when = (value: Date | string | null | undefined) => { if (!value) return null; const at = value instanceof Date ? value : new Date(value); return Number.isNaN(at.getTime()) ? null : at; };
const STATUS = new Set(["open", "confirmed", "cancelled"]);

export function platformPriceByLead(rows: PlatformPriceRow[]): Map<number, PlatformPrice> {
  const best = new Map<number, { row: PlatformPriceRow; stamp: number }>();
  for (const row of rows) {
    if (row.leadId === null || row.leadId === undefined || !STATUS.has(row.status)) continue;
    const stamp = (when(row.updatedAt) ?? when(row.processedAt) ?? when(row.transactionAt))?.getTime() ?? 0;
    const known = best.get(row.leadId);
    if (!known || stamp > known.stamp || (stamp === known.stamp && (row.id ?? 0) > (known.row.id ?? 0))) best.set(row.leadId, { row, stamp });
  }
  const prices = new Map<number, PlatformPrice>();
  for (const [leadId, { row }] of Array.from(best)) {
    const status = row.status as PlatformPrice["status"]; const paidAt = when(row.paidAt); const paid = status === "confirmed" && Boolean(paidAt);
    const commission = status === "confirmed" ? Math.round((Number(row.commission) || 0) * 100) / 100 : 0;
    prices.set(leadId, { provider: row.provider, partner: providerName(row.provider), status, commission, paid, at: paid ? paidAt : status === "open" ? when(row.transactionAt) : when(row.processedAt) ?? when(row.transactionAt) });
  }
  return prices;
}

const euro = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const day = (at: Date | null) => (at ? ` am ${at.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}` : "");

/** Für die Spalte „Preis“: der Betrag (bei „offen“ keiner), darunter ein kurzes Wort, beim Drüberfahren der ganze Satz. */
export function platformPriceView(price: PlatformPrice, leadPrice: number): { amount: number | null; note: string; title: string } {
  const own = ` Der Preis beim Lead (${euro(leadPrice)}) bleibt unverändert.`;
  if (price.status === "open") return { amount: null, note: `${price.partner} prüft`, title: `${price.partner} prüft den Lead noch. Sobald ${price.partner} ihn anerkennt, steht hier die Provision.${own}` };
  if (price.status === "cancelled") return { amount: 0, note: "storniert", title: `${price.partner} hat den Lead storniert${day(price.at)} – dafür gibt es kein Geld.${own}` };
  if (price.paid) return { amount: price.commission, note: "ausgezahlt", title: `Provision von ${price.partner}: ${euro(price.commission)} – ausgezahlt${day(price.at)}.${own}` };
  return { amount: price.commission, note: `von ${price.partner}`, title: `Provision von ${price.partner}: ${euro(price.commission)} – anerkannt${day(price.at)}, noch nicht ausgezahlt.${own}` };
}
