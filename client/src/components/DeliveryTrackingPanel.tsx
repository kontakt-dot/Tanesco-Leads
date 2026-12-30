import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { Check, Clock, Gauge, Layers, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CALL_MORE_PERIODS, CALL_QUICK_PERIODS, type CallPeriodKey } from "../../../shared/call-period";
import { TRACK_HINT, TRACK_LABEL, TRACK_KINDS, trackDay, trackTime, waitedText, type DeliveryTracking, type TrackKind, type TrackRow } from "../../../shared/delivery-tracking";
import { ControllingDownload } from "./ControllingDownload";

/**
 * v576 – API Controlling → „Tracking“. Wunsch vom 29.12., 14:21: „Ich brauch eine Tracking-Ansicht, die ich sehe, wann die Leads mit Kontingent voll
 * ausgeliefert wurden und wann die Kombi-Leads ausgeliefert wurden – wie kann man das filtern?“
 * Je Tag die Leads, die nach dem Warten auf ein volles Kontingent nachgeliefert wurden, und die Kombi-Leads – mit Uhrzeit, Kunde, wie (nach Plan „Di 40“,
 * von Hand …) und wie lange sie gewartet haben. Filter: Art, Zeitraum, Kunde, Suche. „Liste herunterladen“ wie in den anderen Bereichen.
 */
const count = (value: number) => value.toLocaleString("de-DE");
const PAGE = 300;
/** der Zeitraum, mit dem der Kasten oben zählt – gleiche Abfrage wie die Liste beim Öffnen */
export const TRACKING_DEFAULT_PERIOD: CallPeriodKey = "7";
const PERIOD_WORDS: Record<CallPeriodKey, string> = { heute: "Heute", gestern: "Gestern", "7": "In den letzten 7 Tagen", "30": "In den letzten 30 Tagen", woche: "Diese Woche", letzte_woche: "Letzte Woche", letzte_2_wochen: "In den letzten 2 Wochen", monat: "Diesen Monat", letzter_monat: "Letzten Monat", alle: "Bisher" };
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
const sinceDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit" }) : "");

export function DeliveryTrackingPanel({ onShowQuota }: { onShowQuota: () => void }) {
  const [period, setPeriod] = useState<CallPeriodKey>(TRACKING_DEFAULT_PERIOD); const [kind, setKind] = useState<TrackKind | "">(""); const [buyer, setBuyer] = useState(""); const [search, setSearch] = useState(""); const [limit, setLimit] = useState(PAGE);
  const query = trpc.leadops.deliveryTracking.useQuery({ period }, { retry: false, refetchInterval: 120_000, placeholderData: (previous) => previous });
  const data = query.data as DeliveryTracking | undefined; const rows = data?.rows ?? [];
  useEffect(() => { setLimit(PAGE); }, [period, kind, buyer, search]);
  useEffect(() => { if (buyer && data && !data.buyers.includes(buyer)) setBuyer(""); }, [data, buyer]);
  const shown = useMemo(() => { const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => (!kind || row.kinds.includes(kind)) && (!buyer || row.buyerName === buyer) && words.every((word) => `${row.name} ${row.publicId} ${row.categoryName} ${row.buyerName} ${row.how} ${row.fromLead ?? ""}`.toLowerCase().includes(word))); }, [rows, kind, buyer, search]);
  const visible = shown.slice(0, limit);
  const days = useMemo(() => { const out: Array<{ day: string; label: string; rows: TrackRow[] }> = []; for (const row of visible) { const day = dayOf(row.deliveredAt); const last = out[out.length - 1]; if (last && last.day === day) last.rows.push(row); else out.push({ day, label: trackDay(row.deliveredAt), rows: [row] }); } return out; }, [visible]);
  const more = CALL_MORE_PERIODS.some(([key]) => key === period) ? period : "";
  const words = PERIOD_WORDS[period];
  const summary = !data ? "Wird geladen …" : !data.total ? `${words}: kein nachgelieferter Lead und kein Kombi-Lead.` : `${words}: ${[data.counts.kontingent ? `${count(data.counts.kontingent)} ${data.counts.kontingent === 1 ? "Lead" : "Leads"} nach „Kontingent voll“ nachgeliefert` : "", data.counts.kombi ? `${count(data.counts.kombi)} Kombi-${data.counts.kombi === 1 ? "Lead" : "Leads"} ausgeliefert` : ""].filter(Boolean).join(", ")}.`;
  return <>
    {data && <section className="af-tiles ac-kinds tr-kinds" aria-label="Art">
      <button type="button" className={`af-tile ${!kind ? "is-active" : ""}`} aria-pressed={!kind} onClick={() => setKind("")}><strong>{count(data.total)}</strong><span>Alle</span><small>beide Arten</small></button>
      {TRACK_KINDS.map((item) => <button key={item} type="button" className={`af-tile tr-kind-tile is-${item} ${kind === item ? "is-active" : ""} ${data.counts[item] ? "has-items" : ""}`} aria-pressed={kind === item} onClick={() => setKind(kind === item ? "" : item)}><strong>{count(data.counts[item])}</strong><span>{item === "kombi" ? "Kombi-Leads" : TRACK_LABEL[item]}</span><small>{TRACK_HINT[item]}</small></button>)}
    </section>}
    <section className="af-panel tr-panel" aria-label="Nachgeliefert">
      <header className="af-head"><div><h2>Wann gingen sie raus?</h2><p>{summary}{data && (data.open.kontingent || data.open.kombi) ? <> Noch nicht raus: {data.open.kontingent ? <><button type="button" className="ac-link" onClick={onShowQuota}>{count(data.open.kontingent)} {data.open.kontingent === 1 ? "wartet" : "warten"} auf ein Kontingent</button>{data.open.kombi ? " · " : ""}</> : null}{data.open.kombi ? `${count(data.open.kombi)} Kombi-${data.open.kombi === 1 ? "Lead wartet" : "Leads warten"} auf ${data.open.kombi === 1 ? "seinen" : "ihren"} Tag` : ""}.</> : null}</p></div>
        <div className="ac-head-tools">
          <div className="ac-periods" role="group" aria-label="Zeitraum">{CALL_QUICK_PERIODS.map(([key, label]) => <button key={key} type="button" className={period === key ? "is-active" : ""} aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>)}</div>
          <select className="tr-more" aria-label="Weitere Zeiträume" value={more} onChange={(event) => { if (event.target.value) setPeriod(event.target.value as CallPeriodKey); }}><option value="">Weitere …</option>{CALL_MORE_PERIODS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </div></header>
      <div className="tr-tools">
        <label className="af-search ac-search"><Search aria-hidden="true" /><input aria-label="Nachgeliefert durchsuchen" placeholder="Name, Nummer, Kategorie …" value={search} onChange={(event) => setSearch(event.target.value)} />{search && <button type="button" aria-label="Suche leeren" onClick={() => setSearch("")}><X /></button>}</label>
        <select className="tr-buyer" aria-label="Kunde" value={buyer} onChange={(event) => setBuyer(event.target.value)}><option value="">Alle Kunden</option>{(data?.buyers ?? []).map((name) => <option key={name} value={name}>{name}</option>)}</select>
        <ControllingDownload area="tracking" period={period} publicIds={shown.map((row) => row.publicId)} total={shown.length} />
      </div>
      {query.error ? <p className="af-empty is-error">{query.error.message}</p> : !data ? <p className="af-empty">Wird geladen …</p> : !shown.length ? <div className="af-clear"><Check aria-hidden="true" /><strong>{rows.length ? "Kein Lead passt zu dieser Auswahl." : "In diesem Zeitraum ist nichts nachgeliefert worden."}</strong><p>{rows.length ? "Art, Kunde oder Suche ändern, um die anderen zu sehen." : "Hier stehen die Leads, die nach „Kontingent voll“ nachgeliefert wurden, und die Kombi-Leads – mit Tag und Uhrzeit."}</p></div> : <>
        {days.map((group) => <section key={group.day} className="tr-day" aria-label={group.label}>
          <h3>{group.label}<small>{count(group.rows.length)} {group.rows.length === 1 ? "Lead" : "Leads"}</small></h3>
          <ul className="tr-list">{group.rows.map((row) => <li key={`${row.leadId}-${row.deliveredAt}`} className={`tr-row ${row.kinds.map((item) => `is-${item}`).join(" ")}`}>
            <time className="tr-time" dateTime={row.deliveredAt}>{trackTime(row.deliveredAt)}</time>
            <div className="tr-main">
              <div className="tr-top"><a className="ac-name" href={`/?page=Leads&lead=${encodeURIComponent(row.publicId)}`}>{row.name}</a><span className="ac-meta">{row.publicId}{row.categoryName ? ` · ${row.categoryName}` : ""}</span></div>
              <p className="tr-to">an <b>{row.buyerName}</b>{row.orderName ? <span className="tr-order"> · Auslieferung „{row.orderName}“</span> : null}</p>
            </div>
            <div className="tr-facts">
              <span className="tr-row-kinds">{row.kinds.map((item) => <span key={item} className={`tr-kind is-${item}`}>{item === "kontingent" ? <Gauge aria-hidden="true" /> : <Layers aria-hidden="true" />}{TRACK_LABEL[item]}</span>)}</span>
              <span className="tr-how">{row.how}</span>
              {row.waitedHours !== null ? <span className="tr-waited" title={row.waitedSince ? `wartete seit ${new Date(row.waitedSince).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : undefined}><Clock aria-hidden="true" />gewartet {waitedText(row.waitedHours)}{row.waitedSince ? ` · seit ${sinceDay(row.waitedSince)}` : ""}</span> : null}
              {row.fromLead ? <span className="tr-from">aus PV-Lead <a className="ac-link" href={`/?page=Leads&lead=${encodeURIComponent(row.fromLead)}`}>{row.fromLead}</a></span> : null}
            </div>
          </li>)}</ul>
        </section>)}
        {visible.length < shown.length && <div className="af-more-rows"><Button variant="outline" onClick={() => setLimit(limit + PAGE)}>Weitere {count(Math.min(PAGE, shown.length - visible.length))} anzeigen</Button><small>{count(visible.length)} von {count(shown.length)} angezeigt</small></div>}
      </>}
    </section>
  </>;
}
