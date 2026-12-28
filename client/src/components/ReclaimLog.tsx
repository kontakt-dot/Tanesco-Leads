import { trpc } from "@/lib/trpc";
import { openInApp } from "@/lib/navigate";
import { Inbox } from "lucide-react";
import { RECLAIM_LOG_COMPACT, RECLAIM_LOG_EMPTY, RECLAIM_LOG_NOTE, RECLAIM_OUTCOME, RECLAIM_TONE_LABEL, reclaimSummary, type ReclaimLogRow } from "../../../shared/reclaim-log";

/**
 * v565 – Liste der Rückmeldungen über die Schnittstelle (/api/reclaim): wann der Käufer welchen Lead mit welchem Grund gemeldet hat und was daraus wurde.
 * Im Reiter „Reklamation“ des Käufers (ganz) und im Kasten der Vorlage GoHighLevel beim Rückweg (die letzten 5).
 */
const stamp = (at: string) => new Date(at).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Row({ row }: { row: ReclaimLogRow }) {
  const outcome = RECLAIM_OUTCOME[row.outcome];
  const lead = row.leadPublicId
    ? <a className="rl-lead" href={`/?page=Leads&lead=${encodeURIComponent(row.leadPublicId)}`} onClick={(event) => { event.preventDefault(); openInApp(`/?page=Leads&lead=${encodeURIComponent(row.leadPublicId!)}`); }}>{row.leadPublicId}</a>
    : <span className="rl-lead is-unknown">{row.leadRef ?? "ohne Nummer"}</span>;
  return <li className={`rl-row is-${outcome.tone}`}>
    <span className="rl-when">{stamp(row.at)} Uhr</span>
    <span className="rl-what">{lead}<span className="rl-reason">{row.reason ? `Grund: ${row.reason}` : "ohne Grund"}</span></span>
    <span className="rl-result"><b className="rl-tone">{RECLAIM_TONE_LABEL[outcome.tone]}</b><span>{outcome.text}</span>
      {row.claimId ? <a className="rl-claim" href={`/?page=Reklamationen&claimId=${row.claimId}`} onClick={(event) => { event.preventDefault(); openInApp(`/?page=Reklamationen&claimId=${row.claimId}`); }}>Zur Reklamation</a> : null}
    </span>
  </li>;
}

export default function ReclaimLog({ membershipId, compact = false }: { membershipId: number; compact?: boolean }) {
  const query = trpc.leadops.reclaimLog.useQuery({ membershipId }, { retry: false, refetchInterval: 60_000 });
  if (query.isLoading) return <p className="rl-hint">Rückmeldungen werden geladen …</p>;
  if (query.error) return <p className="rl-hint">{query.error.message}</p>;
  const rows = query.data?.rows ?? []; const shown = compact ? rows.slice(0, RECLAIM_LOG_COMPACT) : rows; const summary = reclaimSummary(rows);
  return <div className={`rl${compact ? " is-compact" : ""}`}>
    {rows.length ? <>
      {summary ? <p className="rl-summary">{summary}</p> : null}
      <ol className="rl-list" aria-label="Rückmeldungen über die Schnittstelle">{shown.map((row) => <Row key={row.id} row={row} />)}</ol>
      {compact && rows.length > shown.length ? <p className="rl-hint">Die letzten {shown.length} von {query.data?.total ?? rows.length} – alle im Reiter „Reklamation“.</p>
        : !compact && (query.data?.total ?? 0) > rows.length ? <p className="rl-hint">Die letzten {rows.length} von {query.data?.total}.</p> : null}
    </> : <p className="rl-empty"><Inbox aria-hidden="true" /> {RECLAIM_LOG_EMPTY}</p>}
    {!compact ? <p className="rl-hint">{RECLAIM_LOG_NOTE}</p> : null}
  </div>;
}
