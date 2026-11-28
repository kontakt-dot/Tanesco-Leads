import { Button } from "@/components/ui/button";
import { catPill } from "@/lib/colors";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { AlertTriangle, CalendarRange, CheckCircle2, ChevronRight, FilePenLine, FilePlus2, FileText, Link2, Receipt, Search, Settings2, TriangleAlert, Wallet, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { berlinParts, euro, formatDate, KIND_LABEL, monthLabel, periodLabel, STATUS_COLOR, STATUS_LABEL, type InvoiceStatus } from "../../../shared/invoices";
import BillingRun from "./BillingRun";
import InvoiceDetail from "./InvoiceDetail";
import InvoiceSettingsPanel from "./InvoiceSettingsPanel";

/**
 * Rechnungen (Version 393): roter Kopf mit vier Zahlen (Offen, Überfällig, Bezahlt im Monat, Entwürfe – ein Klick filtert die Liste),
 * darunter die Reiter Rechnungen, Abrechnungslauf und Einstellungen (mit lexoffice). Eine Rechnung öffnet sich als eigene Seite.
 */
type Overview = inferRouterOutputs<AppRouter>["leadops"]["invoiceOverview"];
export type InvoiceRow = Overview["invoices"][number];
type Tab = "liste" | "abrechnungslauf" | "einstellungen";
type Filter = "" | InvoiceStatus | "offen_alle";
const FILTERS: Array<[Filter, string]> = [["", "Alle Status"], ["entwurf", "Entwürfe"], ["offen_alle", "Offen (auch teilbezahlt, überfällig)"], ["überfällig", "Überfällig"], ["teilbezahlt", "Teilbezahlt"], ["bezahlt", "Bezahlt"], ["storniert", "Storniert"]];
const PERIODS = [["", "Alle Zeiträume"], ["monat", "Dieser Monat"], ["vormonat", "Letzter Monat"], ["jahr", "Dieses Jahr"], ["vorjahr", "Letztes Jahr"]] as const;
type Period = (typeof PERIODS)[number][0];
const matchesFilter = (row: InvoiceRow, filter: Filter) => !filter || (filter === "offen_alle" ? ["offen", "teilbezahlt", "überfällig"].includes(row.status) && row.kind === "rechnung" : row.status === filter && (filter === "entwurf" || row.kind === "rechnung" || filter === "storniert"));
function matchesPeriod(row: InvoiceRow, period: Period, now = new Date()) {
  if (!period) return true;
  const at = berlinParts(new Date(row.invoiceDate ?? row.createdAt)); const today = berlinParts(now);
  if (period === "monat") return at.year === today.year && at.month === today.month;
  if (period === "vormonat") { const year = today.month === 1 ? today.year - 1 : today.year; const month = today.month === 1 ? 12 : today.month - 1; return at.year === year && at.month === month; }
  if (period === "jahr") return at.year === today.year;
  return at.year === today.year - 1;
}
const initials = (value: string) => { const words = value.trim().split(/\s+/).filter(Boolean); return (words.length > 1 ? `${words[0][0]}${words[words.length - 1][0]}` : (words[0] ?? "?").slice(0, 2)).toUpperCase(); };
/** Stand als Kapsel; eine Stornorechnung ist mit der Stornierung erledigt – sie heißt „Storno“. */
export function StatusPill({ status, kind }: { status: InvoiceStatus; kind?: string | null }) { return kind === "storno" || kind === "gutschrift" ? <span className="lp-status" style={catPill("#98a2b3")}><i />{kind === "storno" ? "Storno" : "Gutschrift"}</span> : <span className="lp-status" style={catPill(STATUS_COLOR[status])}><i />{STATUS_LABEL[status]}</span>; }
const readView = () => { const params = new URLSearchParams(window.location.search); const id = Number(params.get("invoiceId")); return { invoiceId: Number.isInteger(id) && id > 0 ? id : null, isNew: params.get("neu") === "1", tab: (["abrechnungslauf", "einstellungen"].includes(params.get("view") ?? "") ? params.get("view") : "liste") as Tab }; };
const writeView = (params: Record<string, string>) => { const search = new URLSearchParams({ page: "Rechnungen", ...params }); try { window.history.pushState(null, "", `/?${search.toString()}`); } catch { /* Vorschau ohne Verlauf */ } };

export default function InvoicesWorkspace() {
  const [view, setView] = useState(readView);
  const [filter, setFilter] = useState<Filter>(""); const [period, setPeriod] = useState<Period>(""); const [query, setQuery] = useState("");
  const overview = trpc.leadops.invoiceOverview.useQuery(undefined, { retry: false });
  const settings = trpc.leadops.invoiceSettings.useQuery(undefined, { retry: false });
  useEffect(() => { const onPop = () => setView(readView()); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  const go = (next: { invoiceId?: number | null; isNew?: boolean; tab?: Tab }) => { const tab = next.tab ?? "liste"; setView({ invoiceId: next.invoiceId ?? null, isNew: Boolean(next.isNew), tab }); writeView(next.invoiceId ? { invoiceId: String(next.invoiceId) } : next.isNew ? { neu: "1" } : tab !== "liste" ? { view: tab } : {}); window.scrollTo?.({ top: 0 }); };
  const rows = overview.data?.invoices ?? []; const kpis = overview.data?.kpis; const lexoffice = overview.data?.lexoffice;
  const visible = useMemo(() => { const needle = query.trim().toLowerCase(); return rows.filter((row) => matchesFilter(row, filter) && matchesPeriod(row, period) && (!needle || [row.invoiceNumber, row.recipientName, row.recipientCompany, row.recipientEmail].some((value) => String(value ?? "").toLowerCase().includes(needle)))); }, [rows, filter, period, query]);
  const missing = settings.data?.missing ?? [];

  if (view.invoiceId || view.isNew) return <InvoiceDetail id={view.invoiceId} onBack={() => go({ tab: "liste" })} onOpen={(id) => go({ invoiceId: id })} onSettings={() => go({ tab: "einstellungen" })} />;

  const month = monthLabel(new Date()).split(" ")[0];
  const tiles: Array<{ key: Filter; label: string; icon: LucideIcon; value: string; note: string; alert?: boolean }> = [
    { key: "offen_alle", label: "Offen", icon: Wallet, value: euro(kpis?.openSum ?? 0), note: kpis?.openCount ? `${kpis.openCount} ${kpis.openCount === 1 ? "Rechnung" : "Rechnungen"}` : "nichts offen" },
    { key: "überfällig", label: "Überfällig", icon: TriangleAlert, value: euro(kpis?.overdueSum ?? 0), note: kpis?.overdueCount ? `${kpis.overdueCount} – bitte mahnen` : "alles pünktlich", alert: Boolean(kpis?.overdueCount) },
    { key: "bezahlt", label: `Bezahlt im ${month}`, icon: CheckCircle2, value: euro(kpis?.paidThisMonth ?? 0), note: `Umsatz ${new Date().getFullYear()}: ${euro(kpis?.revenueYear ?? 0)} netto` },
    { key: "entwurf", label: "Entwürfe", icon: FilePenLine, value: String(kpis?.draftCount ?? 0), note: kpis?.draftCount ? "noch festschreiben" : "keine offenen Entwürfe" },
  ];
  const pick = (key: Filter) => { setView((current) => ({ ...current, tab: "liste" })); setFilter((current) => current === key ? "" : key); };
  const tabs: Array<{ key: Tab; label: string; icon: LucideIcon; badge?: number; dot?: boolean }> = [{ key: "liste", label: "Rechnungen", icon: Receipt, badge: rows.length }, { key: "abrechnungslauf", label: "Abrechnungslauf", icon: CalendarRange }, { key: "einstellungen", label: "Einstellungen", icon: Settings2, dot: missing.length > 0 }];
  const total = visible.filter((row) => !row.draft && row.status !== "storniert").reduce((sum, row) => sum + row.amount, 0);

  return <div className="fx-scope em iv">
    <header className="page-intro compact em-hero iv-hero">
      <div><span className="eyebrow">ABRECHNUNG</span><h1>Rechnungen</h1><p>Aus deinen Lieferungen abrechnen, festschreiben, als PDF verschicken, Zahlungen und Mahnungen im Blick – und mit lexoffice abgleichen.</p></div>
      <div className="em-hero-side">
        <button type="button" className={`em-smtp iv-lex ${lexoffice?.connected ? "is-on" : "is-off"}`} onClick={() => go({ tab: "einstellungen" })} title={lexoffice?.connected ? "lexoffice-Verbindung ansehen" : "lexoffice verbinden"}><i aria-hidden="true" />{lexoffice?.connected ? `lexoffice: ${lexoffice.company ?? "verbunden"}` : "lexoffice nicht verbunden"}</button>
        <Button variant="outline" onClick={() => go({ tab: "abrechnungslauf" })}><CalendarRange /> Abrechnungslauf</Button>
        <Button className="flux-button" onClick={() => go({ isNew: true })}><FilePlus2 /> Neue Rechnung</Button>
      </div>
      <div className="em-kpis" aria-label="Rechnungen nach Stand">{tiles.map(({ key, label, icon: Icon, value, note, alert }) => <button key={key} type="button" className={`em-kpi ${filter === key && view.tab === "liste" ? "is-on" : ""} ${alert ? "is-alert" : ""}`} aria-pressed={filter === key && view.tab === "liste"} title={filter === key ? "Filter aufheben" : `Nur „${label}“ zeigen`} onClick={() => pick(key)}><small><Icon aria-hidden="true" />{label}</small><b>{value}</b><em>{note}</em></button>)}</div>
    </header>

    {missing.length > 0 && <div className="iv-banner" role="status"><AlertTriangle aria-hidden="true" /><span><b>Vor der ersten Rechnung:</b> Es fehlen noch deine Angaben als Rechnungssteller ({missing.join(", ")}).</span><button type="button" onClick={() => go({ tab: "einstellungen" })}>Jetzt ergänzen</button></div>}

    <div className="em-tabs" role="tablist" aria-label="Bereiche der Rechnungen">{tabs.map(({ key, label, icon: Icon, badge, dot }) => <button key={key} type="button" role="tab" aria-selected={view.tab === key} className={view.tab === key ? "is-on" : ""} onClick={() => go({ tab: key })}><Icon aria-hidden="true" />{label}{badge !== undefined && <span>{badge}</span>}{dot && <i className="iv-tab-dot" aria-label="Angaben fehlen" />}</button>)}</div>

    {view.tab === "abrechnungslauf" && <BillingRun onCreated={() => { setFilter("entwurf"); go({ tab: "liste" }); }} />}
    {view.tab === "einstellungen" && <InvoiceSettingsPanel />}
    {view.tab === "liste" && <section className="surface-panel em-log iv-list" aria-label="Rechnungen">
      <div className="em-log-head"><div><h2>Alle Rechnungen</h2><p>{visible.length} {visible.length === 1 ? "Rechnung" : "Rechnungen"}{total ? ` · zusammen ${euro(total)} brutto` : ""}</p></div>
        <div className="em-log-tools"><label className="fx-search em-search"><Search aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nummer oder Kunde suchen" aria-label="Rechnungen durchsuchen" /></label>
          <select className="fx-select iv-select" value={period} onChange={(event) => setPeriod(event.target.value as Period)} aria-label="Zeitraum">{PERIODS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <select className="fx-select iv-select" value={filter} onChange={(event) => setFilter(event.target.value as Filter)} aria-label="Status filtern">{FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div></div>
      {overview.isLoading ? <p className="em-loading">Wird geladen …</p> : overview.error ? <p className="em-loading is-bad">{overview.error.message}</p> : !visible.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><FileText /></span>{rows.length ? <><b>Keine Rechnung zu diesem Filter</b><p>Nimm den Filter weg, um wieder alle Rechnungen zu sehen.</p><Button size="sm" variant="outline" onClick={() => { setFilter(""); setPeriod(""); setQuery(""); }}>Filter aufheben</Button></> : <><b>Noch keine Rechnungen</b><p>Am schnellsten geht es mit dem Abrechnungslauf: Er macht aus den gelieferten Leads eines Monats je Kunde einen Rechnungsentwurf.</p><Button size="sm" className="flux-button" onClick={() => go({ tab: "abrechnungslauf" })}><CalendarRange /> Abrechnungslauf öffnen</Button></>}</div> :
        <div className="overflow-x-auto"><table className="em-table iv-table iv-list-table no-stack"><thead><tr><th>Rechnung</th><th>Kunde</th><th>Datum</th><th>Fällig</th><th className="iv-num">Betrag</th><th>Status</th><th><span className="sr-only">lexoffice</span></th><th className="em-th-actions"><span className="sr-only">Öffnen</span></th></tr></thead>
          <tbody>{visible.map((row) => { const customer = row.recipientCompany || row.recipientName; return <tr key={row.id} className="iv-row" tabIndex={0} onClick={() => go({ invoiceId: row.id })} onKeyDown={(event) => { if (event.key === "Enter") go({ invoiceId: row.id }); }}>
            <td><span className="iv-number"><b>{row.draft ? "Entwurf" : row.invoiceNumber}</b><small>{row.kind !== "rechnung" ? KIND_LABEL[row.kind] : row.source === "abrechnungslauf" && row.periodStart ? `Abrechnung ${monthLabel(new Date(row.periodStart))}` : row.periodStart ? periodLabel(row.periodStart, row.periodEnd) : "Rechnung"}</small></span></td>
            <td><span className="em-who"><span className="em-avatar" aria-hidden="true">{initials(customer)}</span><span className="em-who-text"><b>{customer}</b><small>{row.recipientCompany && row.recipientName !== row.recipientCompany ? row.recipientName : row.recipientEmail ?? ""}</small></span></span></td>
            <td><span className="em-when"><b>{row.invoiceDate ? formatDate(row.invoiceDate) : "–"}</b><small>{row.invoiceDate ? "Rechnungsdatum" : `angelegt ${formatDate(row.createdAt)}`}</small></span></td>
            <td className={row.kind === "rechnung" && row.dueAt && !row.draft ? undefined : "iv-nodue"}><span className="em-when"><b>{row.kind === "rechnung" && row.dueAt && !row.draft ? formatDate(row.dueAt) : "–"}</b><small className={row.status === "überfällig" ? "iv-late" : ""}>{row.status === "überfällig" ? `seit ${row.daysOverdue} ${row.daysOverdue === 1 ? "Tag" : "Tagen"} überfällig${row.dunningLevel ? ` · ${row.dunningLevel}. Mahnstufe` : ""}` : row.status === "bezahlt" && row.kind === "rechnung" ? "bezahlt" : row.dueInDays !== null && row.dueInDays >= 0 && !row.draft && row.kind === "rechnung" && row.status !== "storniert" ? (row.dueInDays === 0 ? "heute fällig" : `in ${row.dueInDays} ${row.dueInDays === 1 ? "Tag" : "Tagen"}`) : ""}</small></span></td>
            <td className="iv-num"><span className="em-when iv-amount"><b className={row.amount < 0 ? "is-negative" : ""}>{euro(row.amount)}</b><small>{row.status === "teilbezahlt" || (row.status === "überfällig" && row.paidAmount > 0) ? `offen ${euro(row.open)}` : `netto ${euro(row.netAmount)}`}</small></span></td>
            <td><StatusPill status={row.status} kind={row.kind} /></td>
            <td>{row.lexofficeId ? <span className="iv-lex-badge is-on" title={`In lexoffice${row.lexofficeNumber ? ` als ${row.lexofficeNumber}` : ""}`}><Link2 aria-hidden="true" />lexoffice</span> : row.lexofficeError ? <span className="iv-lex-badge is-bad" title={row.lexofficeError}><X aria-hidden="true" />Fehler</span> : null}</td>
            <td><ChevronRight className="iv-chevron" aria-hidden="true" /></td></tr>; })}</tbody></table></div>}
    </section>}
  </div>;
}

