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
/** v415: Name des Käufers ohne Rechtsform – „Wattfox GmbH“ → „Wattfox“ (die Zeile unter dem Status ist schmal; der ganze Name steht im Tooltip) */
export function shortBuyerName(name: string): string {
  const short = name.trim().replace(/[\s,]+(gmbh\s*&\s*co\.?\s*kg|gmbh|ag|ug\s*\(haftungsbeschränkt\)|ug|gbr|e\.\s*k\.?|kg|ohg|ltd\.?|se|inc\.?|llc)\.?$/i, "").trim();
  return short || name.trim();
}
/** v415: Tooltip der Dubletten-Zeile in der Leads-Tabelle – die Antwort des Käufers lesbar (aus „{"error":"4032: …"}“ wird „4032: …“) */
export function partnerDuplicateTitle(mark: PartnerDuplicateMark): string {
  let answer = mark.message.trim();
  try { const parsed: unknown = JSON.parse(answer); if (parsed && typeof parsed === "object") { const value = parsed as Record<string, unknown>; const text = value.error ?? value.message ?? value.detail; if (typeof text === "string" && text.trim()) answer = text.trim(); } } catch { /* schon Text */ }
  return `${mark.buyerName} kennt den Kontakt schon${answer ? ` (Antwort: ${answer})` : ""}. Der Lead ist frei für andere Käufer.`;
}
export function partnerDuplicateOf(metadata: unknown): PartnerDuplicateMark | null {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
  const mark = meta.partnerDuplicate; if (!mark || typeof mark !== "object" || Array.isArray(mark)) return null;
  const value = mark as Record<string, unknown>; return typeof value.buyerName === "string" ? { buyerName: value.buyerName, at: String(value.at ?? ""), status: typeof value.status === "number" ? value.status : null, message: String(value.message ?? "") } : null;
}
