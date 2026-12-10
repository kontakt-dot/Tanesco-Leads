import { trpc } from "@/lib/trpc";
import { useMemo, useState } from "react";
import { OrderLeadsDialog, Pick, duplicatesOf, rate, refusedOf, type OrderPickState, type PickFigure } from "@/components/LiveDashboard";
import { groupOrderRows, orderGroupLine } from "../../../shared/order-groups";

/**
 * v472 (Wunsch vom 09.12.: „Mach die Push-Versuche raus, ich will die tatsächlich ausgelieferte Zahl nur sehen … mach die Push-Versuche bei API-Fehler rein“):
 * Die Zahlen „Gepusht“, „Dublette“, „Abgelehnt“ und „Annahme“ standen bis Version 471 im Dashboard – jetzt stehen sie hier, je Kunde.
 * Dieselbe Abfrage und dieselbe Zählung wie die Auslieferungsverteilung im Dashboard: „Ausgeliefert“ ist deshalb auf beiden Seiten dieselbe Zahl.
 * Zahlen mit Leads dahinter sind anklickbar (wie vorher im Dashboard).
 */
type Figures = { pushed: number; rejected: number; duplicates?: number; accepted: number; claims: number; claimsOlder: number; cancelled: number; remaining: number; revenue: number };
const count = (value: number) => value.toLocaleString("de-DE");

function Cells({ row, onPick }: { row: Figures; onPick: (figure: PickFigure) => void }) {
  const duplicates = duplicatesOf(row); const refused = refusedOf(row);
  return <>
    <td className="num"><Pick value={row.pushed} figure="pushed" onPick={onPick}>{count(row.pushed)}</Pick></td>
    <td className="num"><Pick value={row.accepted} figure="accepted" onPick={onPick}><b>{count(row.accepted)}</b></Pick></td>
    <td className="num">{duplicates ? <Pick value={duplicates} figure="duplicates" onPick={onPick}>{count(duplicates)}</Pick> : <span className="af-push-none">–</span>}</td>
    <td className="num">{refused ? <Pick value={refused} figure="refused" onPick={onPick}>{count(refused)}</Pick> : <span className="af-push-none">–</span>}</td>
    <td className="num">{rate(row.accepted, row.pushed)}</td>
  </>;
}

export default function PushAttemptsPanel({ from, until, categoryIds, periodLabel, periodText, enabled }: { from: Date | null; until: Date | null; categoryIds?: number[]; periodLabel: string; periodText: string; enabled: boolean }) {
  const statistics = trpc.leadops.orderDeliveryStatistics.useQuery({ from: from ?? undefined, until: until ?? undefined, categoryIds }, { enabled, retry: false, refetchInterval: 60_000, placeholderData: (previous) => previous });
  const groups = useMemo(() => groupOrderRows(statistics.data?.rows ?? []), [statistics.data]);
  const [pick, setPick] = useState<OrderPickState | null>(null);
  const totals = statistics.data?.totals;
  return <section className="af-panel af-push" aria-label="Push-Versuche">
    <header className="af-head"><div><h2>Push-Versuche</h2><p>So oft ging ein Lead an einen Kunden raus und was daraus wurde – {periodText}. „Ausgeliefert“ ist dieselbe Zahl wie im Dashboard. Gezählt wird jeder Versuch: Ein Lead, der dreimal gesendet wurde, steht hier dreimal. Ein Klick auf eine Zahl zeigt die Leads.</p></div></header>
    {statistics.error ? <p className="af-empty is-error">{statistics.error.message}</p> : !statistics.data ? <p className="af-empty">Wird geladen …</p> : !groups.length ? <p className="af-empty">In diesem Zeitraum ging kein Lead an einen Kunden.</p> :
      <div className="af-push-wrap"><table className="af-push-table">
        <thead><tr><th scope="col">Kunde</th><th scope="col" className="num" title="An den Kunden geschickt – ausgeliefert, Dublette oder abgelehnt">Gepusht</th><th scope="col" className="num" title="Beim Kunden angekommen – auch wenn der Lead später reklamiert wurde">Ausgeliefert</th><th scope="col" className="num" title="Der Kunde kannte den Kontakt schon – kein Fehler">Dublette</th><th scope="col" className="num" title="Aus einem anderen Grund nicht genommen – die Gründe stehen unter „Absagen auswerten“">Abgelehnt</th><th scope="col" className="num" title="Ausgeliefert geteilt durch Gepusht">Annahme</th></tr></thead>
        {groups.map((group) => <tbody key={group.key} aria-label={`Kunde: ${group.buyerName}`}>
          <tr className="af-push-head"><th scope="row"><strong>{group.buyerName}</strong>{group.rows.length > 1 && <small>{orderGroupLine(group)}</small>}{group.rows.length === 1 && <small>{[group.rows[0].orderName, group.rows[0].supplierName, group.rows[0].categoryName].filter(Boolean).join(" · ")}</small>}</th>
            <Cells row={group.totals} onPick={(figure) => setPick(group.rows.length > 1 ? { rowKey: null, buyer: group.buyerName, figure, context: `${group.buyerName} · alle ${group.rows.length} Zeilen` } : { rowKey: group.rows[0].key, figure, context: [group.rows[0].orderName, group.buyerName, group.rows[0].supplierName, group.rows[0].categoryName].filter(Boolean).join(" · ") })} /></tr>
          {group.rows.length > 1 && group.rows.map((row) => <tr key={row.key} className="af-push-row"><th scope="row"><span>{row.orderName}</span><small>{[row.supplierName, row.categoryName].filter(Boolean).join(" · ")}</small></th>
            <Cells row={row} onPick={(figure) => setPick({ rowKey: row.key, figure, context: [row.orderName, row.buyerName, row.supplierName, row.categoryName].filter(Boolean).join(" · ") })} /></tr>)}
        </tbody>)}
        {totals && groups.length > 1 && <tfoot><tr><th scope="row">Gesamt</th><Cells row={totals} onPick={(figure) => setPick({ rowKey: null, figure, context: "Alle Kunden" })} /></tr></tfoot>}
      </table></div>}
    {pick && <OrderLeadsDialog pick={pick} range={{ from, until, label: periodLabel }} categoryIds={categoryIds} onClose={() => setPick(null)} onOpenLead={(publicId) => { setPick(null); /* wie ein Klick im Menü: Adresse setzen, die Seite „Leads“ öffnet den Lead */ window.history.pushState(null, "", `/?page=Leads&lead=${encodeURIComponent(publicId)}`); window.dispatchEvent(new PopStateEvent("popstate")); }} />}
  </section>;
}
