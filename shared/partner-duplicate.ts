/**
 * v385: Lehnt ein Käufer einen Lead als Dublette ab (er kennt den Kontakt schon), wird der Lead als „Dublette bei <Käufer>“ markiert:
 * Reiter „Dubletten“, Hinweis an der Zeile, Eintrag im Lead-Log. Erkannt an HTTP 409 oder an Wörtern in der Antwort (Wattfox und andere).
 * v414: Wattfox schreibt „4032: Sorry, we already know this lead“ (HTTP 400) – „already know“ zählt jetzt mit.
 */
export const PARTNER_DUPLICATE_PATTERN = /dublett|duplikat|duplicate|doppelt|bereits (vorhanden|existiert|eingetragen|erfasst|im system|bekannt|gemeldet)|existiert bereits|schon (vorhanden|bekannt)|already (exists?|registered|know|in|submitted)/i;
export function isPartnerDuplicate(status: number | null | undefined, body: string | null | undefined): boolean {
  return status === 409 || PARTNER_DUPLICATE_PATTERN.test(body ?? "");
}
export type PartnerDuplicateMark = { buyerName: string; at: string; status: number | null; message: string };
/** v416: Reklamation oder Storno mit Grund Dublette („Dublette“, „Duplikat“, „duplicate“, „bereits bekannt“ …) – der Lead steht dann auf „Dublette“. */
export function isDuplicateClaim(reason: string | null | undefined, details?: string | null): boolean {
  return PARTNER_DUPLICATE_PATTERN.test(String(reason ?? "")) || PARTNER_DUPLICATE_PATTERN.test(String(details ?? ""));
}
/* v417: shortBuyerName und partnerDuplicateTitle (Zeile unter dem Status in der Leads-Tabelle, v415/v416) sind weg – unter dem Status steht nichts mehr. */
export function partnerDuplicateOf(metadata: unknown): PartnerDuplicateMark | null {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
  const mark = meta.partnerDuplicate; if (!mark || typeof mark !== "object" || Array.isArray(mark)) return null;
  const value = mark as Record<string, unknown>; return typeof value.buyerName === "string" ? { buyerName: value.buyerName, at: String(value.at ?? ""), status: typeof value.status === "number" ? value.status : null, message: String(value.message ?? "") } : null;
}
