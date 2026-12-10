import { trpc } from "@/lib/trpc";
import { currency } from "@/lib/leadOps";
import { catPill } from "@/lib/colors";
import { relativeChange } from "@/lib/dashboardPeriod";
import { LineGraph, Sparkline } from "@/components/LineGraph";
import { InfoTip } from "@/components/InfoTip";
import { ArrowDownRight, ArrowUpRight, Building2, CheckCircle2, Clock3, Hourglass, Layers, PackageOpen, Send, ShieldAlert, TrendingUp, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import type { CompanyCustomer, CompanyReport } from "../../../server/company-report";
import type { CustomerScope } from "../../../shared/customer-scope";

/**
 * v409: Dashboard-Reiter „Firmenkunden“ (Wunsch 30.11.: „eine richtig gute, saubere Übersicht mit allen möglichen KPIs zu den Firmenkunden – welche
 * Leads sind rausgegangen, welche Menge, was ist an wen gegangen“). Firmenkunden sind alle Käufer außer den Plattformen (WattFox, Aroundhome).
 * Zeitraum und Sparten kommen aus der Leiste oben. Von oben nach unten: ein Satz in Worten → sechs Kennzahlen (mit Vergleich zum gleich langen
 * Zeitraum davor) → Verlauf als Graph und die Sparten → je Firmenkunde eine Zeile → was an wen ging → die letzten Auslieferungen → wer mit offener
 * Bestellung noch wartet. Die Zahlen passen zu „Umsatz aus Firmenkunden“ in der Übersicht.
 */
type Look = (id: number | null | undefined) => { emoji: string; color: string | undefined };
type Category = { id: number; name: string };
type Props = { range: { from: Date; until: Date; valid: boolean }; categoryIds?: number[]; /** v432: Kunden-Filter des Dashboards */ customers?: CustomerScope | null; /** v432: false, solange gemerkte Kunden noch geladen werden */ ready?: boolean; /** v445: Lieferanten-Filter des Dashboards */ suppliers?: string[] | null; days: number; categories: Category[]; look: Look; onOpenLead: (publicId: string) => void };

export const COMPANY_HINTS = {
  customers: "Firmenkunden, die im Zeitraum mindestens einen Lead bekommen haben – von allen Firmenkunden (Käufer mit Konto, ohne Plattformen wie WattFox oder Aroundhome). „neu“: Die erste Lieferung überhaupt fiel in diesen Zeitraum.",
  leads: "Leads, die an Firmenkunden gingen – jeder Lead einmal, nach dem Zeitpunkt der Auslieferung. Vorab abgelehnte zählen nicht.",
  revenue: "Lead-Preise der Leads an Firmenkunden, ohne reklamierte – genau wie „Umsatz aus Firmenkunden“ in der Übersicht.",
  claims: "Reklamierte Auslieferungen geteilt durch alle Auslieferungen an Firmenkunden im Zeitraum. Abgelehnte Reklamationen zählen nicht.",
  accepted: "Wie viele der gesendeten Leads die Firmenkunden angenommen haben. „Vorab abgelehnt“: Der Käufer wurde vorher gefragt und hat Nein gesagt – meist kannte er den Kontakt schon.",
  orders: "Was in den offenen und aktiven Auslieferungen der Firmenkunden noch zu liefern ist (bestellt minus geliefert). Auslieferungen ohne feste Menge stehen extra.",
};

const count = (value: number) => value.toLocaleString("de-DE");
const leadsWord = (value: number) => `${count(value)} ${value === 1 ? "Lead" : "Leads"}`;
const rate = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–");
const initials = (name: string) => name.split(/[\s-]+/).map((part) => part.replace(/[^A-Za-zÄÖÜäöüß0-9]/g, "")).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
const date = (at: Date | string | null) => (at ? new Date(at).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }) : "");
/** „vor 12 Min.“, „vor 3 Std.“, „gestern“, „vor 4 Tagen“ – ältere mit Datum. */
export function sinceText(at: Date | string | null, now = new Date()): string {
  if (!at) return "noch nie"; const then = new Date(at); const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 1) return "gerade eben"; if (minutes < 60) return `vor ${minutes} Min.`; const hours = Math.round(minutes / 60); if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) / 86_400_000);
  if (days <= 1) return "gestern"; if (days < 14) return `vor ${days} Tagen`; return `am ${date(then)}`;
}
const customerUrl = (membershipId: number | null) => (membershipId ? `/?page=Kunden&member=${membershipId}` : null);

/** Kleines Schild „▲ 12 %“ – Vergleich mit dem gleich langen Zeitraum davor (ohne festen Zeitraum keins). */
function Trend({ current, previous, unit }: { current: number; previous: number | null | undefined; unit: (value: number) => string }) {
  if (previous === null || previous === undefined) return null;
  const change = relativeChange(current, previous);
  const title = `Zum gleich langen Zeitraum davor: ${unit(previous)}`;
  if (change === null) return <span className="fk-trend is-up" title={title}><ArrowUpRight aria-hidden="true" />neu</span>;
  if (change === 0) return <span className="fk-trend" title={title}>± 0 %</span>;
  return <span className={`fk-trend ${change > 0 ? "is-up" : "is-down"}`} title={title}>{change > 0 ? <ArrowUpRight aria-hidden="true" /> : <ArrowDownRight aria-hidden="true" />}{count(Math.abs(change))} %</span>;
}

function Kpi({ icon, label, hint, value, note, trend, tone }: { icon: ReactNode; label: string; hint: string; value: string; note: ReactNode; trend?: ReactNode; tone?: "good" | "warn" | "bad" }) {
  return <article className={`fk-kpi${tone ? ` is-${tone}` : ""}`}><span className="fk-kpi-label">{icon}{label}<InfoTip label={label} text={hint} className="fk-kpi-info" /></span><span className="fk-kpi-value"><strong>{value}</strong>{trend}</span><small>{note}</small></article>;
}

export default function CompanyCustomers({ range, categoryIds, customers, ready = true, suppliers, days, categories, look, onOpenLead }: Props) {
  const report = trpc.leadops.companyReport.useQuery({ from: range.from, until: range.until, categoryIds, customers: customers ?? undefined, suppliers: suppliers ?? undefined }, { retry: false, enabled: range.valid && ready, placeholderData: (previous) => previous });
  if (!range.valid) return <p className="dashboard-range-note">Wähle oben einen vollständigen Zeitraum.</p>;
  if (report.error) return <p className="dashboard-range-note">Die Firmenkunden konnten nicht geladen werden: {report.error.message}</p>;
  const data = report.data;
  if (!data) return <div className="fk-loading" role="status">Firmenkunden werden geladen …</div>;
  return <CompanyView data={data} days={days} categories={categories} look={look} onOpenLead={onOpenLead} />;
}

function CompanyView({ data, days, categories, look, onOpenLead }: { data: CompanyReport; days: number; categories: Category[]; look: Look; onOpenLead: (publicId: string) => void }) {
  const t = data.totals; const previous = data.previous; const now = new Date();
  const nameOf = (id: number | null) => categories.find((category) => category.id === id)?.name ?? "Ohne Kategorie";
  const pill = (categoryId: number | null, text: ReactNode, key?: string | number, title?: string) => { const shown = look(categoryId); return <span key={key ?? String(categoryId)} className="dash-pill cat-strong" data-emoji={shown.emoji || undefined} style={catPill(shown.color ?? "#64748b")} title={title}>{text}</span>; };
  const unitWord = data.unit === "day" ? "je Tag" : data.unit === "week" ? "je Woche" : "je Monat";
  const every = Math.max(1, Math.ceil(data.timeline.length / 8));
  const caption = !t.leads ? `Im Zeitraum hat kein Firmenkunde Leads bekommen${t.known ? ` – ${t.known === 1 ? "1 Firmenkunde ist" : `${count(t.known)} Firmenkunden sind`} angelegt` : ""}.`
    : `${t.customers === 1 ? "1 Firmenkunde hat" : `${count(t.customers)} von ${count(t.known)} Firmenkunden haben`} im Zeitraum Leads bekommen – zusammen ${leadsWord(t.leads)} für ${currency(t.revenue)}.`;
  const accepted = t.pushed - t.rejected; const claimRate = t.deliveries ? t.claims / t.deliveries : 0;
  // Was ging an wen: die stärksten Firmenkunden × die stärksten Sparten
  const matrixCustomers = data.customers.filter((row) => row.leads > 0).slice(0, 8); const matrixCategories = data.categories.slice(0, 6); const otherIds = new Set(data.categories.slice(6).map((row) => row.categoryId));
  const others = (row: CompanyCustomer) => row.categories.filter((item) => otherIds.has(item.categoryId)).reduce((sum, item) => sum + item.leads, 0);
  const maxCell = Math.max(1, ...matrixCustomers.flatMap((row) => row.categories.filter((item) => !otherIds.has(item.categoryId)).map((item) => item.leads)));
  const maxCategory = Math.max(1, ...data.categories.map((row) => row.leads));
  return <div className="fk">
    <p className="fk-caption" role="status"><Building2 aria-hidden="true" /><span>{caption}</span></p>

    <section className="fk-rail" aria-label="Kennzahlen der Firmenkunden">
      <Kpi icon={<Users aria-hidden="true" />} label="Aktive Firmenkunden" hint={COMPANY_HINTS.customers} value={count(t.customers)} trend={<Trend current={t.customers} previous={previous?.customers} unit={(value) => `${count(value)} aktiv`} />} note={<>von {count(t.known)} Firmenkunden{t.newCustomers ? <b className="fk-new"> · {count(t.newCustomers)} neu</b> : null}</>} />
      <Kpi icon={<Send aria-hidden="true" />} label="Ausgelieferte Leads" hint={COMPANY_HINTS.leads} value={count(t.leads)} trend={<Trend current={t.leads} previous={previous?.leads} unit={leadsWord} />} note={days > 0 && t.leads ? `Ø ${(t.leads / days).toLocaleString("de-DE", { maximumFractionDigits: 1 })} am Tag · ${days} ${days === 1 ? "Tag" : "Tage"}` : `${count(t.deliveries)} ${t.deliveries === 1 ? "Auslieferung" : "Auslieferungen"}`} />
      <Kpi icon={<Wallet aria-hidden="true" />} label="Umsatz" hint={COMPANY_HINTS.revenue} value={currency(t.revenue)} tone={t.revenue > 0 ? "good" : undefined} trend={<Trend current={t.revenue} previous={previous?.revenue} unit={currency} />} note={t.avgPrice !== null ? `Ø ${currency(t.avgPrice)} je Lead` : "noch kein Umsatz"} />
      <Kpi icon={<ShieldAlert aria-hidden="true" />} label="Reklamationsquote" hint={COMPANY_HINTS.claims} value={rate(t.claims, t.deliveries)} tone={claimRate > 0.1 ? "bad" : claimRate > 0.05 ? "warn" : undefined} note={t.claims ? `${count(t.claims)} von ${count(t.deliveries)} reklamiert` : "nichts reklamiert"} />
      <Kpi icon={<CheckCircle2 aria-hidden="true" />} label="Annahme" hint={COMPANY_HINTS.accepted} value={rate(accepted, t.pushed)} note={t.rejected ? `${count(t.rejected)} vorab abgelehnt von ${count(t.pushed)} gesendeten` : t.pushed ? "nichts vorab abgelehnt" : "noch nichts gesendet"} />
      <Kpi icon={<PackageOpen aria-hidden="true" />} label="Offene Leadmengen" hint={COMPANY_HINTS.orders} value={t.openOrders ? leadsWord(t.remaining) : "–"} tone={t.waiting ? "warn" : undefined} note={t.openOrders ? <>in {count(t.openOrders)} {t.openOrders === 1 ? "Auslieferung" : "Auslieferungen"}{t.unlimitedOrders ? ` · ${count(t.unlimitedOrders)} ohne feste Menge` : ""}{t.waiting ? <b className="fk-wait-note"> · {count(t.waiting)} {t.waiting === 1 ? "wartet" : "warten"} auf Leads</b> : null}</> : "keine offene Auslieferung"} />
    </section>

    <section className="fk-duo">
      <article className="surface-panel fk-panel fk-panel-graph"><div className="fk-head"><div><span className="eyebrow has-icon"><TrendingUp className="eyebrow-icon" aria-hidden="true" /> VERLAUF</span><h2>Leads an Firmenkunden <span>{unitWord}</span></h2></div>{previous ? <span className="fk-head-note">{leadsWord(t.leads)} · davor {leadsWord(previous.leads)}</span> : <span className="fk-head-note">{leadsWord(t.leads)}</span>}</div>
        {t.leads ? <LineGraph className="fk-graph" label={`Leads an Firmenkunden ${unitWord}`} mainName="Leads an Firmenkunden" points={data.timeline.map((bucket, index) => ({ key: bucket.key, tick: index % every === 0 ? bucket.label : undefined, value: bucket.leads, title: [`${bucket.title} · ${leadsWord(bucket.leads)} · ${currency(bucket.revenue)}`, ...bucket.top.map((row) => `${row.name}: ${leadsWord(row.leads)}`)].join("\n") }))} /> : <p className="fk-empty">Im gewählten Zeitraum ging kein Lead an Firmenkunden.</p>}
      </article>
      <article className="surface-panel fk-panel fk-panel-cats"><div className="fk-head"><div><span className="eyebrow has-icon"><Layers className="eyebrow-icon" aria-hidden="true" /> KATEGORIEN</span><h2>Welche Leads rausgingen</h2></div><span className="fk-head-note">{data.categories.length} {data.categories.length === 1 ? "Kategorie" : "Kategorien"}</span></div>
        {data.categories.length ? <ul className="fk-cats" aria-label="Leads an Firmenkunden je Kategorie">{data.categories.map((row) => <li key={String(row.categoryId)}>{pill(row.categoryId, nameOf(row.categoryId))}<span className="fk-cats-bar" aria-hidden="true"><i style={{ width: `${Math.max(4, (row.leads / maxCategory) * 100)}%` }} /></span><b>{count(row.leads)}</b><small>{currency(row.revenue)} · {row.customers === 1 ? "1 Kunde" : `${count(row.customers)} Kunden`}</small></li>)}</ul> : <p className="fk-empty">Noch keine Kategorie.</p>}
      </article>
    </section>

    <section className="surface-panel fk-panel fk-board" aria-label="Firmenkunden im Überblick"><div className="fk-head"><div><span className="eyebrow has-icon"><Building2 className="eyebrow-icon" aria-hidden="true" /> FIRMENKUNDEN</span><h2>Wer wie viel bekommt</h2><p>Der stärkste Firmenkunde oben. Ein Klick auf den Namen öffnet den Kunden.</p></div><span className="fk-head-note">{data.customers.length} {data.customers.length === 1 ? "Firmenkunde" : "Firmenkunden"}</span></div>
      {data.customers.length ? <div className="dash-table-wrap"><table className="dash-table fk-table"><thead><tr><th>Firmenkunde</th><th className="num">Leads</th><th>Verlauf</th><th>Kategorien</th><th className="num">Umsatz</th><th className="num" title="Vorab abgelehnt: Der Käufer wurde vorher gefragt und hat Nein gesagt">Abgelehnt</th><th className="num">Reklamiert</th><th className="num" title="Was in den offenen Auslieferungen noch zu liefern ist">Noch offen</th><th>Letzte Lieferung</th></tr></thead>
        <tbody>{data.customers.map((row, index) => <CustomerRow key={row.key} row={row} rank={index + 1} now={now} pill={pill} nameOf={nameOf} />)}</tbody></table></div> : <p className="fk-empty">Im gewählten Zeitraum hat kein Firmenkunde Leads bekommen.</p>}
    </section>

    <section className="surface-panel fk-panel fk-panel-matrix" aria-label="Was an wen ging"><div className="fk-head"><div><span className="eyebrow has-icon"><Layers className="eyebrow-icon" aria-hidden="true" /> VERTEILUNG</span><h2>Was an wen ging</h2></div><span className="fk-head-note">Leads je Firmenkunde und Kategorie</span></div>
        {matrixCustomers.length && matrixCategories.length ? <div className="dash-table-wrap"><table className="dash-table fk-matrix"><thead><tr><th>Firmenkunde</th>{matrixCategories.map((category) => <th key={String(category.categoryId)} className="num" title={nameOf(category.categoryId)}><span className="fk-matrix-head" data-emoji={look(category.categoryId).emoji || undefined}>{nameOf(category.categoryId)}</span></th>)}{otherIds.size > 0 && <th className="num" title={data.categories.slice(6).map((row) => nameOf(row.categoryId)).join(", ")}>Weitere</th>}<th className="num">Zusammen</th></tr></thead>
          <tbody>{matrixCustomers.map((row) => <tr key={row.key}><td><b className="fk-matrix-name" title={row.name}>{row.name}</b></td>{matrixCategories.map((category) => { const cell = row.categories.find((item) => item.categoryId === category.categoryId)?.leads ?? 0; return <td key={String(category.categoryId)} className="num" title={`${row.name} · ${nameOf(category.categoryId)}: ${leadsWord(cell)}`}>{cell ? <span className="fk-cell"><b>{count(cell)}</b><i style={{ width: `${Math.max(10, (cell / maxCell) * 100)}%` }} /></span> : <span className="fk-cell is-none">–</span>}</td>; })}{otherIds.size > 0 && <td className="num">{others(row) ? <b className="fk-other">{count(others(row))}</b> : <span className="fk-cell is-none">–</span>}</td>}<td className="num"><b>{count(row.leads)}</b></td></tr>)}</tbody></table></div> : <p className="fk-empty">Noch nichts verteilt.</p>}
    </section>

    <section className="surface-panel fk-panel fk-panel-recent" aria-label="Letzte Auslieferungen an Firmenkunden"><div className="fk-head"><div><span className="eyebrow has-icon"><Clock3 className="eyebrow-icon" aria-hidden="true" /> ZULETZT</span><h2>Letzte Auslieferungen</h2></div><span className="fk-head-note">an Firmenkunden</span></div>
        {data.recent.length ? <ul className="fk-recent">{data.recent.map((item) => <li key={`${item.leadId}-${new Date(item.at).getTime()}-${item.buyerName}`}>
          <time dateTime={new Date(item.at).toISOString()} title={new Date(item.at).toLocaleString("de-DE")}>{sinceText(item.at, now)}</time>
          <button type="button" className="fk-recent-lead" disabled={!item.publicId} onClick={() => item.publicId && onOpenLead(item.publicId)} title={item.publicId ? `${item.name} öffnen` : undefined}><b>{item.name}</b><small>{[item.publicId, item.place].filter(Boolean).join(" · ")}</small></button>
          {pill(item.categoryId, nameOf(item.categoryId), "cat")}
          <span className="fk-recent-to"><small>an</small> {item.buyerName}</span>
          <span className={`fk-recent-price${item.claimed ? " is-claimed" : ""}`}>{item.claimed ? "reklamiert" : currency(item.price)}</span>
        </li>)}</ul> : <p className="fk-empty">Noch keine Auslieferung im Zeitraum.</p>}
    </section>

    {data.waiting.length > 0 && <section className="surface-panel fk-panel fk-waiting" aria-label="Firmenkunden, die auf Leads warten"><div className="fk-head"><div><span className="eyebrow has-icon"><Hourglass className="eyebrow-icon" aria-hidden="true" /> WARTEN AUF LEADS</span><h2>Offene Auslieferung, aber nichts bekommen</h2><p>Diese Firmenkunden haben eine offene Auslieferung, im Zeitraum aber keinen Lead bekommen – der am längsten wartende zuerst.</p></div></div>
      <ul className="fk-wait">{data.waiting.map((row) => { const url = customerUrl(row.membershipId); return <li key={row.key}><span className="fk-avatar" aria-hidden="true">{initials(row.name)}</span><span className="fk-wait-name">{url ? <a href={url}>{row.name}</a> : <b>{row.name}</b>}<small>{count(row.orders)} {row.orders === 1 ? "offene Auslieferung" : "offene Auslieferungen"}{row.remaining ? ` · noch ${leadsWord(row.remaining)}` : ""}{row.unlimited ? ` · ${count(row.unlimited)} ohne feste Menge` : ""}</small></span><span className="fk-wait-since">letzte Lieferung {sinceText(row.lastAt, now)}</span></li>; })}</ul>
    </section>}
  </div>;
}

function CustomerRow({ row, rank, now, pill, nameOf }: { row: CompanyCustomer; rank: number; now: Date; pill: (categoryId: number | null, text: ReactNode, key?: string | number, title?: string) => ReactNode; nameOf: (id: number | null) => string }) {
  const url = customerUrl(row.membershipId); const shown = row.categories.slice(0, 3); const rest = row.categories.slice(3);
  const change = row.previousLeads === null ? undefined : relativeChange(row.leads, row.previousLeads);
  return <tr className={rank <= 3 ? `is-top is-top-${rank}` : undefined}>
    <td><span className="fk-who"><span className="fk-rank" title={`Platz ${rank}`}>{rank}</span><span className="fk-avatar" aria-hidden="true">{initials(row.name)}</span><span className="fk-who-text">{url ? <a href={url} title={`${row.name} öffnen`}>{row.name}</a> : <b title={row.name}>{row.name}</b>}<small>{row.firstAt ? `Kunde seit ${date(row.firstAt)}` : "noch nichts bekommen"}{row.isNew ? <em className="fk-new-tag">neu</em> : null}</small></span></span></td>
    <td className="num"><span className="fk-leads"><b>{count(row.leads)}</b><span className="fk-share" aria-hidden="true"><i style={{ width: `${Math.max(row.leads ? 4 : 0, row.share * 100)}%` }} /></span><small>{(row.share * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %{change === undefined ? "" : change === null ? " · neu" : ` · ${change > 0 ? "▲" : change < 0 ? "▼" : "±"} ${count(Math.abs(change))} %`}</small></span></td>
    <td><Sparkline values={row.series} className="fk-spark" title={`${row.name}: Leads im Zeitraum`} /></td>
    <td><span className="fk-pills">{shown.map((item) => pill(item.categoryId, <>{nameOf(item.categoryId)}<b>{count(item.leads)}</b></>, String(item.categoryId), `${nameOf(item.categoryId)}: ${leadsWord(item.leads)}`))}{rest.length > 0 && <span className="dash-pill db-cats-more" title={rest.map((item) => `${nameOf(item.categoryId)}: ${leadsWord(item.leads)}`).join(" · ")}>+ {rest.length} weitere</span>}</span></td>
    <td className="num"><span className="fk-money"><b>{currency(row.revenue)}</b><small>{row.avgPrice !== null ? `Ø ${currency(row.avgPrice)}` : "–"}</small></span></td>
    <td className="num">{row.rejected ? <span className="fk-two"><b>{count(row.rejected)}</b><small>{rate(row.rejected, row.pushed)}</small></span> : <span className="fk-none">–</span>}</td>
    <td className="num">{row.claims ? <span className="fk-two is-bad"><b>{count(row.claims)}</b><small>{rate(row.claims, row.pushed - row.rejected)}</small></span> : <span className="fk-none">–</span>}</td>
    <td className="num">{row.orders.open ? <span className="fk-two fk-orders"><b>{row.orders.remaining ? count(row.orders.remaining) : "–"}</b><small>{row.orders.open === 1 ? "1 Auslieferung" : `${count(row.orders.open)} Auslieferungen`}{row.orders.unlimited ? " · ohne Grenze" : ""}</small></span> : <span className="fk-none">–</span>}</td>
    <td><span className="fk-two"><b>{sinceText(row.lastAt, now)}</b><small>{row.lastAt ? new Date(row.lastAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}</small></span></td>
  </tr>;
}
