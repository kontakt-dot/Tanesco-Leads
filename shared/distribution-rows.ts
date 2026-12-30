/**
 * v581 – Auslieferungsverteilung (Bild vom 30.12., 12:35: „So wird hier Enpal angezeigt, obwohl die gar keine Leads bekommen haben, und Hyper Holding fehlt
 * einfach“). Welche Zeilen in der Tabelle stehen – am Server (orderDeliveryStatistics) und in der Vorschau gleich gerechnet:
 *  - Eine Zeile, in der nichts steht (nichts angekommen, keine Dublette, keine Absage, keine Reklamation, kein Storno, kein Umsatz), steht nicht da –
 *    z. B. ein Kunde, bei dem nur ein Versuch ohne Ergebnis war (Enpal vor dem Start).
 *  - Eine Zeile, über die in dieser Woche (Montag bis jetzt) Leads beim Kunden ankamen, steht immer da – auch wenn im gewählten Zeitraum (z. B. „Heute“)
 *    nichts rausging; dann mit 0 und ihrem Kontingent dieser Woche (z. B. Hyper). Das gilt nur, wenn der Zeitraum in diese Woche reicht.
 * Die Summe („Gesamt“) ändert sich dadurch nicht – die Zeilen, die wegfallen oder dazukommen, haben in den Zahlen-Spalten nur Nullen.
 */
export type DistributionRowLike = {
  key: string; pushed: number; rejected: number; duplicates: number; accepted: number; claims: number; claimsOlder: number; cancelled: number; remaining: number; revenue: number;
  delivered: number; open: number; validated?: { amount: number; leads: number };
};

/** steht in der Zeile etwas? (die Spalten der Tabelle: Ausgeliefert, Dublette, Abgelehnt, Storno, Umsatz – dazu Reklamationen) */
export const rowHasFigures = (row: DistributionRowLike): boolean => row.accepted > 0 || row.rejected > 0 || row.duplicates > 0 || row.claims > 0 || row.cancelled > 0 || Math.abs(row.revenue) >= 0.005 || (row.validated?.amount ?? 0) > 0;

/** dieselbe Zeile mit 0 in allen Zahlen – für Kunden, die diese Woche Leads bekamen, im gewählten Zeitraum aber nicht */
export function zeroDistributionRow<T extends DistributionRowLike>(row: T): T {
  const { validated: _validated, ...rest } = row;
  return { ...(rest as unknown as T), pushed: 0, rejected: 0, duplicates: 0, accepted: 0, claims: 0, claimsOlder: 0, cancelled: 0, remaining: 0, revenue: 0, delivered: 0, open: 0 };
}

/** Montag 00:00 dieser Woche – reicht der Zeitraum bis in diese Woche? (ohne Ende: ja) */
export const reachesWeek = (until: Date | string | null | undefined, weekStart: Date): boolean => !until || new Date(until).getTime() >= weekStart.getTime();

/**
 * Die Zeilen der Tabelle: ohne leere Zeilen; dazu (mit 0) die Zeilen, über die diese Woche Leads ankamen. `weekRows` = dieselbe Rechnung für diese Woche
 * (null, wenn der Zeitraum nicht in diese Woche reicht).
 */
export function shownDistributionRows<T extends DistributionRowLike>(rows: T[], weekRows: T[] | null | undefined): T[] {
  const activeThisWeek = new Map((weekRows ?? []).filter((row) => row.accepted > 0).map((row) => [row.key, row]));
  const kept = rows.filter((row) => rowHasFigures(row) || activeThisWeek.has(row.key));
  const have = new Set(kept.map((row) => row.key));
  const added = Array.from(activeThisWeek.values()).filter((row) => !have.has(row.key)).map((row) => zeroDistributionRow(row));
  return [...kept, ...added];
}
