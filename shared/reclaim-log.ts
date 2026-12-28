/**
 * v565 – Liste der Rückmeldungen über die Schnittstelle (offen aus dem Plan vom 14.12. „Hyper über GoHighLevel“; Wunsch vom 28.12., 14:44:
 * „… gebe der rest der fehlt, setze es jetzt auf“). Jede Meldung eines Käufers an /api/reclaim – z. B. Hyper zieht in GoHighLevel eine Karte in die
 * Dubletten-Phase – steht mit Zeit, Lead, Grund und Ergebnis beim Käufer: im Kasten der Vorlage GoHighLevel und im Reiter „Reklamation“.
 * Gespeichert wird nur, was zum Nachvollziehen nötig ist: keine Kommentare, kein Token, keine Angaben aus dem Lead.
 */
export type ReclaimOutcome =
  | "angelegt" | "genehmigt" | "test" | "ohne_grund" | "grund_unbekannt" | "grund_gesperrt" | "nicht_gefunden" | "frist_vorbei"
  | "sofort_angenommen" | "art_gesperrt" | "schon_reklamiert" | "nicht_reklamierbar" | "firmen_token" | "konto_fehlt";
export type ReclaimTone = "ok" | "offen" | "info" | "abgelehnt";
export type ReclaimLogRow = { id: number; at: string; leadId: number | null; leadRef: string | null; leadPublicId: string | null; reason: string | null; outcome: ReclaimOutcome; httpStatus: number; claimId: number | null };
export type ReclaimLogView = { rows: ReclaimLogRow[]; total: number; shown: number };

export const RECLAIM_OUTCOME: Record<ReclaimOutcome, { text: string; tone: ReclaimTone }> = {
  angelegt: { text: "Reklamation angelegt – wartet auf deine Prüfung unter „Reklamationen“", tone: "offen" },
  genehmigt: { text: "Reklamation angelegt und sofort genehmigt – nicht berechnet", tone: "ok" },
  test: { text: "Testlead – der Rückweg klappt (nichts gespeichert, nichts berechnet)", tone: "info" },
  ohne_grund: { text: "Abgelehnt: ohne Grund", tone: "abgelehnt" },
  grund_unbekannt: { text: "Abgelehnt: diesen Grund gibt es nicht", tone: "abgelehnt" },
  grund_gesperrt: { text: "Abgelehnt: Grund für diesen Käufer nicht erlaubt", tone: "abgelehnt" },
  nicht_gefunden: { text: "Abgelehnt: Lead nicht gefunden oder nicht an diesen Käufer geliefert", tone: "abgelehnt" },
  frist_vorbei: { text: "Abgelehnt: Frist zum Reklamieren abgelaufen", tone: "abgelehnt" },
  sofort_angenommen: { text: "Abgelehnt: bei dieser Lieferung ist keine Reklamation möglich", tone: "abgelehnt" },
  art_gesperrt: { text: "Abgelehnt: für diese Lead-Art keine Reklamation", tone: "abgelehnt" },
  schon_reklamiert: { text: "Schon reklamiert – nichts Neues angelegt", tone: "info" },
  nicht_reklamierbar: { text: "Abgelehnt: Lead ist nicht mehr reklamierbar (nicht mehr „Zugewiesen“)", tone: "abgelehnt" },
  firmen_token: { text: "Abgelehnt: Firmen-Token statt Token des Käufers", tone: "abgelehnt" },
  konto_fehlt: { text: "Abgelehnt: Käufer-Konto nicht gefunden", tone: "abgelehnt" },
};
export const RECLAIM_TONE_LABEL: Record<ReclaimTone, string> = { ok: "Genehmigt", offen: "Zu prüfen", info: "Hinweis", abgelehnt: "Abgelehnt" };
export const RECLAIM_LOG_SHOWN = 50;
export const RECLAIM_LOG_COMPACT = 5;
/** So lange bleiben Rückmeldungen gespeichert */
export const RECLAIM_LOG_KEEP_DAYS = 180;
export const RECLAIM_LOG_EMPTY = "Noch keine Rückmeldung über die Schnittstelle. Meldet der Käufer einen Lead (bei GoHighLevel: Karte in die Dubletten-Phase gezogen), steht er hier – mit Zeit, Lead, Grund und Ergebnis.";
export const RECLAIM_LOG_NOTE = "Gespeichert werden nur Zeit, Lead, Grund und Ergebnis – keine Kommentare, kein Token, keine Angaben aus dem Lead. Abgelehnte Meldungen ändern nichts.";
export const reclaimOutcomeOf = (value: string): ReclaimOutcome => (value in RECLAIM_OUTCOME ? value as ReclaimOutcome : "nicht_gefunden");
/** Kurzer Satz über die letzten 30 Tage, z. B. „Letzte 30 Tage: 4 Meldungen – 2 zu prüfen, 1 Testlead, 1 abgelehnt“ */
export function reclaimSummary(rows: Array<Pick<ReclaimLogRow, "at" | "outcome">>, now = new Date()): string | null {
  const recent = rows.filter((row) => now.getTime() - new Date(row.at).getTime() <= 30 * 86_400_000); if (!recent.length) return null;
  const count = (test: (outcome: ReclaimOutcome) => boolean) => recent.filter((row) => test(row.outcome)).length;
  const parts = [
    [count((outcome) => outcome === "angelegt"), "zu prüfen"], [count((outcome) => outcome === "genehmigt"), "genehmigt"], [count((outcome) => outcome === "test"), recent.filter((row) => row.outcome === "test").length === 1 ? "Testlead" : "Testleads"],
    [count((outcome) => outcome === "schon_reklamiert"), "schon reklamiert"], [count((outcome) => RECLAIM_OUTCOME[outcome].tone === "abgelehnt"), "abgelehnt"],
  ].filter(([value]) => Number(value) > 0).map(([value, label]) => `${value} ${label}`);
  return `Letzte 30 Tage: ${recent.length} ${recent.length === 1 ? "Meldung" : "Meldungen"} – ${parts.join(", ")}`;
}
