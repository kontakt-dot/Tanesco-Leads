import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { confirmAction } from "@/lib/confirm";
import { Check, ExternalLink, Gauge, History, PackageX, PhoneOff, Search, Send, Unplug, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import ApiErrorsWorkspace from "./ApiErrorsWorkspace";
import { FailedCallList } from "./FailedCallList"; // v546
import { QuotaFullPanel } from "./QuotaFullPanel"; // v560
import { ControllingDownload } from "./ControllingDownload"; // v571
import { DeliveryTrackingPanel, TRACKING_DEFAULT_PERIOD } from "./DeliveryTrackingPanel"; // v576
import type { DeliveryTracking } from "../../../shared/delivery-tracking";
import type { FailedCallLeads } from "../../../shared/controlling-export";
import { DONE_LABEL } from "../../../shared/call-lead-owner";
import { FAILED_DONE_HINT, failedDoneLine, failedDoneQuestion, retryProgressLine, type FailedCallGroup, type FailedCallLists, type FailedOverview } from "../../../shared/call-failure";
import { CALL_QUICK_PERIODS, type CallPeriodKey } from "../../../shared/call-period";
import { NOT_DELIVERED_KINDS, notDeliveredLabel, sinceDays, type NotDeliveredKind, type NotDeliveredOverview } from "../../../shared/not-delivered";

/**
 * v542 – „API Controlling“ (bis Version 541 hieß der Menüpunkt „API-Fehler“). Wunsch vom 22.12., 15:10: „… die nicht ausgelieferten bei API-Fehler als extra Menü …
 * es soll so sein wie beim Dashboard, wo wir zwischen Plattformen und Dashboard und Firmenkunden wechseln können … API-Fehler, nicht ausgeliefert, fehlgeschlagene
 * Gespräche. Überall mit Erklärung, wieso was nicht raus geht – und benenne den Menüpunkt um in API Controlling.“
 * Drei Reiter oben im Kopf, wie im Dashboard: API-Fehler (die Seite wie bisher) · Nicht ausgeliefert · Fehlgeschlagene Gespräche. Der Reiter steht in der
 * Adresse (?page=API-Fehler&reiter=…); die Adresse der Seite bleibt, damit alte Links weiter gehen.
 */
export type ControllingTab = "fehler" | "nicht_ausgeliefert" | "nachlieferung" | "gespraeche";
/**
 * v581 (Bild vom 30.12., 12:37: „ich möchte nicht, dass es Tracking heißt, sondern halt Nachlieferung. Lieferung und Kontingent voll ist ja irgendwo das Gleiche,
 * es überschneidet sich – kombiniere den Punkt sinnhaft und mach daraus einen Menüpunkt“): „Kontingent voll“ (v560) und „Tracking“ (v576) sind jetzt ein Bereich
 * „Nachlieferung“ mit zwei Teilen: „Wartet noch“ (die wartenden Leads mit „jetzt ausliefern“, „an anderen Kunden“, „stoppen“) und „Nachgeliefert“ (wann sie und
 * die Kombi-Leads rausgingen). Alte Adressen (reiter=kontingent, reiter=tracking) öffnen den passenden Teil.
 */
export type RefillPart = "wartet" | "nachgeliefert";
const TABS: Array<{ key: ControllingTab; label: string; icon: typeof Unplug; intro: string }> = [
  { key: "fehler", label: "API-Fehler", icon: Unplug, intro: "Was beim Käufer nicht ankam. Du siehst den Grund in einfachen Worten, korrigierst den Lead und schickst ihn noch einmal los." },
  { key: "nicht_ausgeliefert", label: "Nicht ausgeliefert", icon: PackageX, intro: "Freigegebene Leads, die bei keinem Käufer sind – bei jedem steht, warum er nicht rausgeht und was hilft." },
  // v560 „Kontingent voll“ + v576 „Tracking“ → v581 „Nachlieferung“
  { key: "nachlieferung", label: "Nachlieferung", icon: History, intro: "Leads, die warten, weil das Kontingent beim Kunden voll ist – und was schon nachgeliefert wurde, auch die Kombi-Leads: an wen, wie und nach wie langer Wartezeit." },
  { key: "gespraeche", label: "Fehlgeschlagene Gespräche", icon: PhoneOff, intro: "Gespräche, die nicht bewertet werden konnten – ihr Lead wird nicht freigegeben und geht deshalb nicht raus. Je Grund steht, was hilft." },
];
/** alte Adressen: reiter=kontingent → Nachlieferung (wartet noch), reiter=tracking → Nachlieferung (nachgeliefert) */
const readTab = (): ControllingTab => { try { const value = new URLSearchParams(window.location.search).get("reiter"); if (value === "kontingent" || value === "tracking") return "nachlieferung"; return TABS.some((tab) => tab.key === value) ? value as ControllingTab : "fehler"; } catch { return "fehler"; } };
const readPart = (): RefillPart => { try { const params = new URLSearchParams(window.location.search); const part = params.get("teil"); if (part === "wartet" || part === "nachgeliefert") return part; return params.get("reiter") === "tracking" ? "nachgeliefert" : "wartet"; } catch { return "wartet"; } };
const count = (value: number) => value.toLocaleString("de-DE");
/** v568: die kleine Zeile unter dem Namen des Bereichs – was die Zahl zählt */
export const AREA_NOTE: Record<ControllingTab, string> = { fehler: "beim Käufer nicht angekommen", nicht_ausgeliefert: "bei keinem Käufer", nachlieferung: "warten auf Platz beim Kunden", gespraeche: "nicht bewertet" };

export default function ApiControllingWorkspace() {
  const [tab, setTabState] = useState<ControllingTab>(readTab);
  const [part, setPartState] = useState<RefillPart>(readPart); // v581: Teil der Nachlieferung
  useEffect(() => { const onPop = () => { setTabState(readTab()); setPartState(readPart()); }; window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  const setTab = (next: ControllingTab, nextPart?: RefillPart) => {
    setTabState(next); if (nextPart) setPartState(nextPart); window.scrollTo({ top: 0 });
    try { const url = new URL(window.location.href); if (next === "fehler") url.searchParams.delete("reiter"); else url.searchParams.set("reiter", next); if (next === "nachlieferung") url.searchParams.set("teil", nextPart ?? part); else url.searchParams.delete("teil"); window.history.replaceState(window.history.state, "", url.toString()); } catch { /* ohne Adresse bleibt nur der Reiter */ }
  };
  const setPart = (next: RefillPart) => setTab("nachlieferung", next);
  const [period, setPeriod] = useState<CallPeriodKey>("30"); // Reiter „Fehlgeschlagene Gespräche“
  // Zahlen an den Reitern: offene API-Fehler (wie am Menüpunkt), nicht ausgelieferte Leads (wie die Kachel unter „Leads“), fehlgeschlagene Gespräche im gewählten Zeitraum
  const apiOpen = trpc.leadops.apiErrorCount.useQuery(undefined, { retry: false, staleTime: 30_000 }).data?.open;
  const notDelivered = trpc.leadops.leadsOverview.useQuery(undefined, { retry: false, staleTime: 30_000 }).data?.ready;
  const failed = (trpc.leadops.failedCallsOverview.useQuery(failedFilter(period), { retry: false, staleTime: 30_000 }).data as FailedOverview | undefined)?.total;
  const quotaFull = trpc.leadops.quotaFullOverview.useQuery(undefined, { retry: false, staleTime: 30_000 }).data?.total; // v560
  const tracked = (trpc.leadops.deliveryTracking.useQuery({ period: TRACKING_DEFAULT_PERIOD }, { retry: false, staleTime: 60_000 }).data as DeliveryTracking | undefined)?.total; // v576: wie die Liste beim Öffnen
  const badge: Record<ControllingTab, number | undefined> = { fehler: apiOpen, nicht_ausgeliefert: notDelivered, nachlieferung: quotaFull, gespraeche: failed };
  /** v581: unter „Nachlieferung“ dazu, wie viele in 7 Tagen nachgeliefert wurden */
  const areaNote = (key: ControllingTab) => key === "nachlieferung" && tracked ? `${AREA_NOTE.nachlieferung} · ${count(tracked)} in 7 Tagen nachgeliefert` : AREA_NOTE[key];
  const current = TABS.find((item) => item.key === tab)!;
  // v568 (Wunsch vom 28.12., 15:48: „… die Felder API-Fehler, Nicht ausgeliefert, Kontingent voll, Fehlgeschlagene Gespräche … sollen … präsenter erscheinen als Box,
  // so wie bei Offene Probleme … weil das ist ein sehr wichtiger, relevanter Bereich“): die vier Bereiche als große Kästen mit Zahl gleich unter dem Kopf –
  // im Look der Kästen „Offene Probleme“; die kleinen Reiter im Kopf sind dafür weg. Ein Klick öffnet den Bereich.
  const areas = <nav className="ac-areas" role="tablist" aria-label="Bereiche von API Controlling">{TABS.map(({ key, label, icon: Icon }) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={`ac-area is-${key} ${tab === key ? "is-active" : ""} ${badge[key] ? "has-open" : ""}`} onClick={() => setTab(key)}><Icon className="ac-area-icon" aria-hidden="true" /><strong className="ac-area-count">{typeof badge[key] === "number" ? count(badge[key]!) : "–"}</strong><span>{label}</span><small>{areaNote(key)}</small></button>)}</nav>;
  const head = (actions?: ReactNode) => <><header className="page-intro compact ac-intro"><div><span className="eyebrow">ANALYSE</span><h1>API Controlling</h1><p>{current.intro}</p></div>
    {actions ? <div className="ac-head-side">{actions}</div> : null}</header>{areas}</>;
  if (tab === "fehler") return <ApiErrorsWorkspace head={head} />;
  return <div className="fx-scope af ac">{head()}{tab === "nicht_ausgeliefert" ? <NotDeliveredPanel onShowErrors={() => setTab("fehler")} onShowQuota={() => setTab("nachlieferung", "wartet")} /> : tab === "nachlieferung" ? <RefillPanel part={part} onPart={setPart} waiting={quotaFull} delivered={tracked} /> : <FailedCallsPanel period={period} onPeriod={setPeriod} />}</div>;
}

/** v581: „Nachlieferung“ – oben die zwei Teile (Wartet noch · Nachgeliefert), darunter der gewählte */
function RefillPanel({ part, onPart, waiting, delivered }: { part: RefillPart; onPart: (part: RefillPart) => void; waiting: number | undefined; delivered: number | undefined }) {
  const parts: Array<{ key: RefillPart; label: string; note: string; value: number | undefined; icon: typeof Gauge }> = [
    { key: "wartet", label: "Wartet noch", note: "auf Platz beim Kunden – jetzt ausliefern, an einen anderen Kunden oder stoppen", value: waiting, icon: Gauge },
    { key: "nachgeliefert", label: "Nachgeliefert", note: "wann sie rausgingen, auch die Kombi-Leads – in 7 Tagen", value: delivered, icon: History },
  ];
  return <>
    <nav className="nl-parts" role="tablist" aria-label="Nachlieferung">{parts.map(({ key, label, note, value, icon: Icon }) => <button key={key} type="button" role="tab" aria-selected={part === key} className={`nl-part is-${key} ${part === key ? "is-active" : ""} ${key === "wartet" && value ? "has-open" : ""}`} onClick={() => onPart(key)}><Icon className="nl-part-icon" aria-hidden="true" /><strong className="nl-part-count">{typeof value === "number" ? count(value) : "–"}</strong><span>{label}</span><small>{note}</small></button>)}</nav>
    {part === "wartet" ? <QuotaFullPanel /> : <DeliveryTrackingPanel onShowQuota={() => onPart("wartet")} />}
  </>;
}

const failedFilter = (period: CallPeriodKey) => ({ campaign: null, agentName: null, period, from: null, to: null, categoryIds: null });
type RetryResult = { publicId: string; name: string; ok: boolean; message: string };
const PAGE = 50;

/** Reiter „Nicht ausgeliefert“ – je Lead der Grund, was hilft und „Jetzt ausliefern“. */
function NotDeliveredPanel({ onShowErrors, onShowQuota }: { onShowErrors: () => void; /** v571 */ onShowQuota: () => void }) {
  const utils = trpc.useUtils();
  const list = trpc.leadops.notDeliveredLeads.useQuery(undefined, { retry: false, refetchInterval: 60_000, placeholderData: (previous) => previous });
  const [kind, setKind] = useState<NotDeliveredKind | "">(""); const [search, setSearch] = useState(""); const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<RetryResult[] | null>(null); const [limit, setLimit] = useState(PAGE);
  const refresh = () => { void utils.leadops.notDeliveredLeads.invalidate(); void utils.leadops.leadsOverview.invalidate(); void utils.leadops.apiErrorOverview.invalidate(); void utils.leadops.apiErrorCount.invalidate(); void utils.leadops.listLeadsPaged.invalidate(); };
  const deliver = trpc.leadops.retryLeadDeliveries.useMutation({
    onSuccess: (result) => { refresh(); setResults(result.results); setSelected([]);
      if (result.failed === 0) toast.success(result.delivered === 1 ? `${result.results[0].name}: ${result.results[0].message}` : `${count(result.delivered)} Leads ausgeliefert.`);
      else if (result.delivered === 0) toast.error(result.results.length === 1 ? `Noch nicht ausgeliefert: ${result.results[0].message}` : `Keiner der ${count(result.results.length)} Leads ist rausgegangen – die Gründe stehen über der Liste.`);
      else toast.message(`${count(result.delivered)} ausgeliefert, ${count(result.failed)} nicht – die Gründe stehen über der Liste.`); },
    onError: (error) => toast.error(error.message) });
  const data = list.data as NotDeliveredOverview | undefined; const rows = data?.rows ?? [];
  useEffect(() => { setLimit(PAGE); }, [kind, search]);
  useEffect(() => { setSelected((current) => { const next = current.filter((id) => rows.some((row) => row.publicId === id)); return next.length === current.length ? current : next; }); }, [rows]);
  const shown = useMemo(() => { const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean); return rows.filter((row) => (!kind || row.reason.kind === kind) && words.every((word) => `${row.name} ${row.publicId} ${row.categoryName} ${row.supplierName ?? ""} ${row.reason.title}`.toLowerCase().includes(word))); }, [rows, kind, search]);
  const visible = shown.slice(0, limit); const allSelected = visible.length > 0 && visible.every((row) => selected.includes(row.publicId));
  const toggle = (publicId: string) => setSelected((current) => (current.includes(publicId) ? current.filter((id) => id !== publicId) : [...current, publicId]));
  const kinds = NOT_DELIVERED_KINDS.filter((item) => (data?.counts[item.kind] ?? 0) > 0);
  const summary = !data ? "Wird geladen …" : !data.total ? "Jeder freigegebene Lead ist bei einem Käufer." : `${count(data.total)} ${data.total === 1 ? "freigegebener Lead ist" : "freigegebene Leads sind"} bei keinem Käufer${data.oldestDays !== null && data.total > 1 ? ` – der älteste ${sinceDays(data.oldestDays)}` : ""}.`;
  return <>
    {kinds.length > 0 && <section className="af-tiles ac-kinds" aria-label="Warum sie nicht rausgehen">
      <button type="button" className={`af-tile ${!kind ? "is-active" : ""}`} aria-pressed={!kind} onClick={() => setKind("")}><strong>{count(data?.total ?? 0)}</strong><span>Alle</span><small>alle Gründe</small></button>
      {kinds.map((item) => <button key={item.kind} type="button" className={`af-tile ac-kind-tile is-${item.kind} ${kind === item.kind ? "is-active" : ""} has-items`} aria-pressed={kind === item.kind} onClick={() => setKind(kind === item.kind ? "" : item.kind)}><strong>{count(data?.counts[item.kind] ?? 0)}</strong><span>{item.label}</span><small>{item.hint}</small></button>)}
    </section>}
    <section className="af-panel" aria-label="Nicht ausgeliefert">
      <header className="af-head"><div><h2>Freigegeben, aber bei keinem Käufer</h2><p>{summary}{data?.kombiWaiting ? ` Kombi-Leads, die geplant ihre Woche warten (${count(data.kombiWaiting)}), stehen nicht hier – sie gehen an ihrem Tag von selbst raus.` : ""}{/* v571 (Wunsch vom 28.12., 18:33) */ data?.quotaWaiting ? <> {data.quotaWaiting === 1 ? "1 Lead wartet" : `${count(data.quotaWaiting)} Leads warten`} auf ein volles Kontingent – {data.quotaWaiting === 1 ? "er steht" : "sie stehen"} nicht hier, sondern unter <button type="button" className="ac-link" onClick={onShowQuota}>„Nachlieferung“</button>.</> : null}</p></div>
        <div className="ac-head-tools"><label className="af-search ac-search"><Search aria-hidden="true" /><input aria-label="Nicht ausgelieferte Leads durchsuchen" placeholder="Name, Nummer, Kategorie …" value={search} onChange={(event) => setSearch(event.target.value)} />{search && <button type="button" aria-label="Suche leeren" onClick={() => setSearch("")}><X /></button>}</label>
          {/* v571: die angezeigten (oder ausgewählten) Leads als Excel oder CSV */}<ControllingDownload area="nicht_ausgeliefert" publicIds={selected.length ? selected : shown.map((row) => row.publicId)} total={shown.length} picked={selected.length} /></div></header>
      {results && <div className="af-results" role="status"><header><strong>Ergebnis des letzten Versuchs</strong><button type="button" aria-label="Ergebnis schließen" onClick={() => setResults(null)}><X /></button></header><ul>{results.map((row) => <li key={row.publicId} className={row.ok ? "is-ok" : "is-bad"}><b>{row.ok ? "Ausgeliefert" : "Nicht ausgeliefert"}</b><span>{row.name}</span><em>{row.message}</em></li>)}</ul></div>}
      {shown.length > 0 && <div className="af-bulk"><label><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? selected.filter((id) => !visible.some((row) => row.publicId === id)) : Array.from(new Set([...selected, ...visible.map((row) => row.publicId)])))} /> {selected.length ? `${count(selected.length)} ausgewählt` : visible.length < shown.length ? `Alle ${count(visible.length)} angezeigten auswählen` : "Alle auswählen"}</label>
        {selected.length > 0 && <span><Button size="sm" className="flux-button" disabled={deliver.isPending || selected.length > 50} onClick={() => deliver.mutate({ publicIds: selected })}><Send className="h-4 w-4" /> {deliver.isPending ? "Wird ausgeliefert …" : "Jetzt ausliefern"}</Button>{selected.length > 50 && <small>Höchstens 50 auf einmal ausliefern.</small>}</span>}</div>}
      {list.error ? <p className="af-empty is-error">{list.error.message}</p> : !data ? <p className="af-empty">Wird geladen …</p> : !shown.length ? <div className="af-clear"><Check aria-hidden="true" /><strong>{rows.length ? "Kein Lead passt zu dieser Auswahl." : "Nichts liegt herum."}</strong><p>{rows.length ? "Grund oder Suche ändern, um die anderen zu sehen." : "Jeder freigegebene Lead ist bei einem Käufer angekommen oder wartet geplant als Kombi-Lead."}</p></div> : <>
        <ul className="ac-list">{visible.map((row) => <li key={row.publicId} className={`ac-row is-${row.reason.kind}`}>
          <input type="checkbox" className="ac-check" aria-label={`${row.name} auswählen`} checked={selected.includes(row.publicId)} onChange={() => toggle(row.publicId)} />
          <div className="ac-main">
            <div className="ac-top"><a className="ac-name" href={`/?page=Leads&lead=${encodeURIComponent(row.publicId)}`}>{row.name}</a><span className="ac-meta">{row.publicId} · {row.categoryName}{row.supplierName ? ` · ${row.supplierName}` : ""}</span><span className={`ac-age${row.days >= 3 ? " is-old" : ""}`} title={`Freigegeben am ${new Date(row.approvedAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}`}>freigegeben {sinceDays(row.days)}</span></div>
            <p className="ac-why"><span className={`ac-kind is-${row.reason.kind}`}>{notDeliveredLabel(row.reason.kind)}</span><b>{row.reason.title}</b></p>
            {row.reason.detail ? <p className="ac-detail">{row.reason.detail}</p> : null}
            {row.reason.parts.length ? <ul className="ac-parts">{row.reason.parts.map((part, index) => <li key={`${part.who}-${index}`}><b>{part.who}</b>{part.why ? `: ${part.why}` : ""}</li>)}</ul> : null}
            <p className="ac-todo">{row.reason.todo}{row.reason.inApiErrors ? <> <button type="button" className="ac-link" onClick={onShowErrors}>Unter „API-Fehler“ ansehen</button></> : null}</p>
          </div>
          <div className="ac-actions"><Button size="sm" variant="outline" disabled={deliver.isPending} onClick={() => deliver.mutate({ publicIds: [row.publicId] })}><Send className="h-4 w-4" /> Jetzt ausliefern</Button><a className="af-link" href={`/?page=Leads&lead=${encodeURIComponent(row.publicId)}`}>Lead öffnen <ExternalLink aria-hidden="true" /></a></div>
        </li>)}</ul>
        {visible.length < shown.length && <div className="af-more-rows"><Button variant="outline" onClick={() => setLimit(limit + PAGE)}>Weitere {count(Math.min(PAGE, shown.length - visible.length))} anzeigen</Button><small>{count(visible.length)} von {count(shown.length)} angezeigt</small></div>}
        {data && data.total > rows.length && <p className="af-empty">Die {count(rows.length)} ältesten stehen hier – insgesamt sind es {count(data.total)}.</p>}
      </>}
    </section>
  </>;
}

const callMoment = (at: string | null) => { if (!at) return "ohne Zeit"; const part = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((item) => [item.type, item.value])); return `${part.day}.${part.month}. ${part.hour}:${part.minute}`; };
const callHref = (id: number) => `/?page=Gespr%C3%A4che&callId=${id}`;

/**
 * v571 (Wunsch vom 28.12., 16:54: „ich will die fehlgeschlagenen als Leads sehen“): die offenen fehlgeschlagenen Gespräche als Leads – Name (öffnet den Lead),
 * Telefon, Kategorie, Kampagne, Zeit und Grund; ein Klick auf „Gespräch“ öffnet das Gespräch. Nur der Kunde – kein Agent, keine Aufnahme.
 */
function FailedLeadsTable({ data, error }: { data: FailedCallLeads | undefined; error: string | null }) {
  if (error) return <p className="af-empty is-error">{error}</p>;
  if (!data) return <p className="af-empty">Wird geladen …</p>;
  if (!data.rows.length) return <p className="af-empty">Keine offenen fehlgeschlagenen Gespräche in diesem Zeitraum.</p>;
  return <div className="ac-leads"><div className="ac-leads-scroll"><table className="ac-leads-table"><thead><tr><th>Lead</th><th>Telefon</th><th>Kategorie</th><th>Kampagne</th><th>Gespräch</th><th>Grund</th></tr></thead>
    <tbody>{data.rows.map((row) => <tr key={row.callId}>
      <td data-label="Lead">{row.lead ? <a className="ac-name" href={`/?page=Leads&lead=${encodeURIComponent(row.lead.publicId)}`}>{row.lead.name || row.lead.publicId}</a> : <span className="ac-muted">noch kein Lead</span>}{row.lead ? <small>{row.lead.publicId}</small> : null}</td>
      <td data-label="Telefon">{row.phone || "–"}</td><td data-label="Kategorie">{row.categoryName || "–"}</td><td data-label="Kampagne">{row.campaign || "–"}</td>
      <td data-label="Gespräch"><a className="ac-link" href={callHref(row.callId)}>{callMoment(row.at)}</a></td><td data-label="Grund">{row.reason}</td>
    </tr>)}</tbody></table></div>
    {data.total > data.rows.length ? <p className="af-empty">Die neuesten {count(data.rows.length)} stehen hier – insgesamt sind es {count(data.total)}. In der Datei („Liste herunterladen“) stehen alle.</p> : null}</div>;
}

/** Reiter „Fehlgeschlagene Gespräche“ – dieselben Zahlen und Knöpfe wie in der Qualitätskontrolle unter „Fehlgeschlagene Gespräche“, mit eigenem Zeitraum. */
function FailedCallsPanel({ period, onPeriod }: { period: CallPeriodKey; onPeriod: (period: CallPeriodKey) => void }) {
  const utils = trpc.useUtils(); const filter = failedFilter(period);
  const info = trpc.leadops.failedCallsOverview.useQuery(filter, { retry: false, placeholderData: (previous) => previous, refetchInterval: (query) => ((query.state.data as FailedOverview | undefined)?.retry?.running ? 5_000 : 60_000) });
  const lists = trpc.leadops.failedCallsList.useQuery(filter, { retry: false, placeholderData: (previous) => previous });
  const failed = info.data as FailedOverview | undefined; const calls = lists.data as FailedCallLists | undefined;
  const after = () => { void utils.leadops.failedCallsOverview.invalidate(); void utils.leadops.failedCallsList.invalidate(); void utils.leadops.listCalls.invalidate(); void utils.leadops.callStatistics.invalidate(); };
  const retry = trpc.leadops.retryFailedCalls.useMutation({ onSuccess: (result) => { if (result.queued) toast.success(`${count(result.queued)} ${result.queued === 1 ? "fehlgeschlagenes Gespräch wird" : "fehlgeschlagene Gespräche werden"} neu bewertet – der Fortschritt steht hier.`); else if (result.running) toast.info("„Neu bewerten“ läuft schon – der Fortschritt steht hier."); else toast.info("Hier ist nichts neu zu bewerten – was gerade von selbst neu versucht wird, läuft weiter."); after(); }, onError: (error) => toast.error(error.message) });
  const markDone = trpc.leadops.markFailedCallsDone.useMutation({ onSuccess: (result) => { toast.success(result.marked ? `${result.marked === 1 ? "1 fehlgeschlagenes Gespräch" : `${count(result.marked)} fehlgeschlagene Gespräche`} als erledigt markiert.` : "Hier war nichts mehr offen."); after(); }, onError: (error) => toast.error(error.message) });
  const undo = trpc.leadops.undoFailedCallsDone.useMutation({ onSuccess: (result) => { toast.success(result.undone ? `${result.undone === 1 ? "1 Gespräch zählt" : `${count(result.undone)} Gespräche zählen`} wieder als fehlgeschlagen.` : "Hier war nichts als erledigt markiert."); after(); }, onError: (error) => toast.error(error.message) });
  const askDone = async () => { const amount = failed?.actionable ?? 0; if (!amount) return; if (!(await confirmAction(failedDoneQuestion(amount), { confirmLabel: DONE_LABEL }))) return; markDone.mutate(filter); };
  const which = (group: FailedCallGroup | undefined) => <FailedCallList group={group} moment={callMoment} href={callHref} />; // v546: als Liste (Wunsch vom 22.12., 19:33)
  const total = failed?.total ?? 0;
  // v571 (Wunsch vom 28.12., 16:54: „ich will die fehlgeschlagenen als Leads sehen und die Möglichkeit haben, diese als Liste runterzuladen“)
  const [asLeads, setAsLeads] = useState(false);
  const leadsList = trpc.leadops.failedCallLeads.useQuery({ period }, { retry: false, enabled: asLeads, placeholderData: (previous) => previous }); const leadRows = (leadsList.data as FailedCallLeads | undefined);
  return <section className="af-panel ac-failed" aria-label="Fehlgeschlagene Gespräche">
    <header className="af-head"><div><h2>Fehlgeschlagene Gespräche</h2><p>{!failed ? "Wird geladen …" : total ? `${total === 1 ? "1 Gespräch ist" : `${count(total)} Gespräche sind`} fehlgeschlagen – je Grund steht, was hilft.` : "Keine offenen fehlgeschlagenen Gespräche in diesem Zeitraum."}</p></div>
      <div className="ac-head-tools"><div className="ac-periods" role="group" aria-label="Zeitraum">{CALL_QUICK_PERIODS.map(([key, label]) => <button key={key} type="button" className={period === key ? "is-active" : ""} aria-pressed={period === key} onClick={() => onPeriod(key)}>{label}</button>)}</div>
        <ControllingDownload area="gespraeche" period={period} total={total} /></div></header>
    {total > 0 ? <div className="ac-view" role="group" aria-label="Ansicht"><button type="button" className={!asLeads ? "is-active" : ""} aria-pressed={!asLeads} onClick={() => setAsLeads(false)}>Nach Grund</button><button type="button" className={asLeads ? "is-active" : ""} aria-pressed={asLeads} onClick={() => setAsLeads(true)}>Als Leads</button></div> : null}
    {asLeads && total > 0 ? <FailedLeadsTable data={leadRows} error={leadsList.error?.message ?? null} /> : info.error ? <p className="af-empty is-error">{info.error.message}</p> : !failed ? <p className="af-empty">Wird geladen …</p> : <>
      {failed.kinds.length ? <ul className="ac-failed-kinds">{failed.kinds.map((item) => <li key={item.kind}><div className="ac-failed-head"><strong>{count(item.count)}</strong><b>{item.label}</b></div><p className="ac-detail">{item.hint}</p>{which(calls?.kinds[item.kind])}</li>)}</ul> : null}
      {failed.autoRetrying ? <div className="gq-failed-note ac-note">{failed.autoRetrying === 1 ? "1 wird" : `${count(failed.autoRetrying)} werden`} gerade von selbst neu versucht (die Aufnahme war noch nicht fertig) – dafür musst du nichts tun. {which(calls?.auto)}</div> : null}
      {failed.retry ? <p className="gq-failed-progress ac-note">{retryProgressLine(failed.retry)}</p> : null}
      {failed.done ? <div className="gq-failed-done ac-note">{failedDoneLine(failed.done)}. <button type="button" className="gq-outcome-undo" disabled={undo.isPending} onClick={() => undo.mutate(filter)}>zurücknehmen</button> {which(calls?.done)}</div> : null}
      {total > 0 ? <div className="ac-failed-actions"><Button size="sm" variant="outline" disabled={retry.isPending || Boolean(failed.retry?.running) || failed.actionable === 0} onClick={() => retry.mutate(filter)}>{retry.isPending || failed.retry?.running ? "Wird neu bewertet …" : "Neu bewerten"}</Button>
        <Button size="sm" variant="ghost" disabled={markDone.isPending || Boolean(failed.retry?.running) || failed.actionable === 0} title={FAILED_DONE_HINT} onClick={() => void askDone()}>{DONE_LABEL}</Button></div>
        : !failed.done && !failed.autoRetrying ? <div className="af-clear"><Check aria-hidden="true" /><strong>Nichts fehlgeschlagen.</strong><p>Jedes Gespräch in diesem Zeitraum wurde bewertet.</p></div> : null}
    </>}
  </section>;
}
