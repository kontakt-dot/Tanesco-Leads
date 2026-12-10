import map from "@/data/germany-map.json";
import { catPill, categoryColor } from "@/lib/colors";
import { STATE_NAMES } from "../../../shared/plz-regions";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CustomerScope } from "../../../shared/customer-scope";

type Geo = inferRouterOutputs<AppRouter>["leadops"]["deliveryGeo"];
type AreaLeadList = inferRouterOutputs<AppRouter>["leadops"]["deliveryGeoLeads"];
type Zone = { name: string; state: string; x: number; y: number };
const zones = map.zones as Record<string, Zone>;
const money = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/**
 * v445 (Wunsch vom 06.12.: „Ich will hier noch die Namen der Leads sehen“): die Leads des gewählten PLZ-Gebiets – Name, PLZ und Ort, Nummer, Sparte
 * und an wen er ging, neueste zuerst. Erst beim Klick auf ein Gebiet geladen; ein Klick auf einen Lead öffnet ihn.
 */
function AreaLeads({ list, loading, error, onOpenLead }: { list: AreaLeadList | undefined; loading: boolean; error: string | null; onOpenLead?: (publicId: string) => void }) {
  const items = list?.leads ?? []; const total = list?.total ?? 0;
  const day = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
  return <div className="lead-map-leads" role="region" aria-label="Leads in diesem Gebiet">
    <div className="lead-map-leads-head"><h3>Leads in diesem Gebiet</h3>{list ? <b>{total.toLocaleString("de-DE")}</b> : null}</div>
    {loading ? <p className="lead-map-leads-note">Leads werden geladen …</p>
      : error ? <p className="lead-map-leads-note">Die Leads konnten nicht geladen werden: {error}</p>
      : !items.length ? <p className="lead-map-leads-note">Hier stehen keine Leads – im gewählten Zeitraum ging keiner aus diesem Gebiet raus.</p>
      : <ul className="lead-map-list lead-map-lead-list">{items.map((lead) => { const color = categoryColor({ id: lead.categoryId ?? 0, color: lead.categoryColor }); const place = [lead.postcode, lead.city].filter(Boolean).join(" "); const buyers = lead.buyers.join(", "); return <li key={lead.leadId}>
        <button type="button" disabled={!lead.publicId || !onOpenLead} title={lead.publicId ? `${lead.name} öffnen` : lead.name} aria-label={`${lead.name}${place ? `, ${place}` : ""} – ${lead.accepted ? "an" : "angeboten an"} ${buyers}`} onClick={() => lead.publicId && onOpenLead?.(lead.publicId)}>
          <span className="lead-map-lead-text"><strong>{lead.name}</strong><small>{[place || "ohne Ort", lead.publicId].filter(Boolean).join(" · ")}</small><small className="lead-map-lead-to">{lead.accepted ? "an" : "angeboten an"} {buyers}</small></span>
          <span className="lead-map-lead-side"><span className="dash-pill cat-strong" style={catPill(color)}>{lead.categoryName}</span><time dateTime={new Date(lead.at).toISOString()} title={new Date(lead.at).toLocaleString("de-DE")}>{day(lead.at)}</time></span>
        </button>
      </li>; })}</ul>}
    {list && total > items.length ? <p className="lead-map-leads-note">Das sind die neuesten {items.length.toLocaleString("de-DE")} von {total.toLocaleString("de-DE")} Leads.</p> : null}
  </div>;
}

/**
 * Deutschlandkarte: Bundesländer eingefärbt nach gelieferten Leads, PLZ-Gebiete als Kreise; Klick zeigt Lieferant → Kunde je Sparte. Zeitraum und Sparten kommen aus der Leiste oben (v400).
 * v469 (Wunsch vom 09.12.: „Ich will, dass hier auch die Filter von oben stehen – Zeitraum, Sparten, Kunden, Lieferanten –, damit ich hier direkt filtern kann“):
 * `filters` ist dieselbe Leiste wie oben im Dashboard, hier noch einmal direkt in der Karte. Es sind dieselben Filter (eine Wahl gilt für die ganze Seite) – keine zweiten,
 * eigenen Filter wie bis v399. `ready`: Zeitraum vollständig und die gemerkte Wahl geladen – sonst steht statt der Karte `wait`, die Leiste bleibt stehen.
 */
export default function LeadMap({ from, until, categoryId, categoryIds, customers, suppliers, onOpenLead, filters, ready = true, wait }: { from: Date; until: Date; categoryId?: number; /** v396: mehrere Sparten aus dem Dashboard */ categoryIds?: number[]; /** v432: Kunden-Filter des Dashboards */ customers?: CustomerScope; /** v445: Lieferanten-Filter des Dashboards */ suppliers?: string[]; /** v445: Lead öffnen (Liste im Gebiet) */ onOpenLead?: (publicId: string) => void; /** v469: die Filter des Dashboards, direkt in der Karte */ filters?: ReactNode; ready?: boolean; wait?: string }) {
  // v400: Die Karte folgt der Leiste oben im Dashboard (Zeitraum und Sparten) – eigene Filter hatte sie bis v399 zusätzlich (doppelt)
  const effectiveCategories = categoryIds?.length ? categoryIds : categoryId ? [categoryId] : [];
  const range = { from, until };
  const geo = trpc.leadops.deliveryGeo.useQuery({ from: range.from, until: range.until, categoryIds: effectiveCategories.length ? effectiveCategories : undefined, customers, suppliers }, { retry: false, enabled: ready, placeholderData: (previous) => previous }); // v476: läuft die Uhr des Dashboards weiter, bleibt die Karte stehen, bis die neuen Zahlen da sind
  const [selected, setSelected] = useState<string | null>(null);
  // v445: die Leads des gewählten Gebiets – erst beim Klick geladen (dieselben Filter wie die Karte)
  const areaLeads = trpc.leadops.deliveryGeoLeads.useQuery({ from: range.from, until: range.until, categoryIds: effectiveCategories.length ? effectiveCategories : undefined, customers, suppliers, plz2: selected ?? "--" }, { retry: false, enabled: Boolean(selected) });
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => { if (!ready) { setSelected(null); setHover(null); } }, [ready]); // v469: ohne vollständigen Zeitraum ist kein Gebiet gewählt
  const [stateFilter, setStateFilter] = useState<string | null>(null);
  const data = geo.data;
  const byPlz = useMemo(() => new Map((data?.areas ?? []).map((area) => [area.plz2, area])), [data]);
  const byState = useMemo(() => new Map((data?.byState ?? []).map((row) => [row.state, row])), [data]);
  const maxState = Math.max(1, ...(data?.byState ?? []).map((row) => row.delivered + row.offered));
  const maxZone = Math.max(1, ...(data?.areas ?? []).map((area) => area.delivered + area.offered));
  const active = selected ? byPlz.get(selected) : null;
  const focus = active;
  const allAreas = (data?.areas ?? []).filter((area) => area.plz2 !== "--");
  const list = stateFilter ? allAreas.filter((area) => area.state === stateFilter) : allAreas;
  return <section className="surface-panel operations-panel lead-map-panel mt-4"><div className="panel-title"><div><span className="eyebrow">LEAD-KARTE</span><h2>Wo fließen die Leads?</h2><p>Bundesländer nach gelieferten Leads eingefärbt, PLZ-Gebiete als Kreise. Klick auf ein Gebiet zeigt, welcher Kunde von welchem Lieferanten Leads bekommen hat – mit Kategorie und den Leads mit Namen.</p></div>{ready && data && <span className="text-xs text-slate-500">{data.totals.delivered} geliefert · {data.totals.areas} PLZ-Gebiete{data.totals.offered ? ` · ${data.totals.offered} angeboten` : ""}</span>}</div>
    {filters ? <div className="lead-map-filters">{filters}</div> : null}
    {!ready ? <p className="lead-map-wait" role="status">{wait ?? "Wähle einen vollständigen Zeitraum."}</p> : <div className="lead-map-grid">
      <div className="lead-map-canvas"><svg viewBox={map.viewBox.join(" ")} role="img" aria-label="Deutschlandkarte mit Lead-Verteilung" className="lead-map-svg">
        {map.states.map((state) => { const value = byState.get(state.id); const share = value ? (value.delivered + value.offered) / maxState : 0; const dim = (focus && focus.state !== state.id) || (stateFilter && stateFilter !== state.id); return <path key={state.id} d={state.d} className={`lead-map-state ${stateFilter === state.id ? "is-selected" : ""}`} style={{ fillOpacity: value ? 0.18 + share * 0.55 : 0.06, opacity: dim ? 0.55 : 1, cursor: "pointer" }} onClick={() => { setSelected(null); setStateFilter((current) => current === state.id ? null : state.id); }}><title>{`${state.name}: ${value?.delivered ?? 0} geliefert${value?.offered ? `, ${value.offered} angeboten` : ""}`}</title></path>; })}
        {map.states.map((state) => <text key={`${state.id}-label`} x={state.cx} y={state.cy} className="lead-map-state-label">{state.id}</text>)}
        {list.map((area) => { const zone = zones[area.plz2]; if (!zone) return null; const total = area.delivered + area.offered; const r = 5 + Math.sqrt(total / maxZone) * 16; const isActive = selected === area.plz2 || hover === area.plz2; return <g key={area.plz2} className={`lead-map-zone ${isActive ? "active" : ""}`} onMouseEnter={() => setHover(area.plz2)} onMouseLeave={() => setHover(null)} onClick={() => { setHover(null); setSelected((current) => current === area.plz2 ? null : area.plz2); }} role="button" tabIndex={0} aria-label={`${area.label}: ${area.delivered} geliefert`}><circle cx={zone.x} cy={zone.y} r={r} /><text x={zone.x} y={zone.y + 3.5}>{area.delivered || total}</text><title>{`${area.label} (${area.stateName}): ${area.delivered} geliefert${area.offered ? `, ${area.offered} angeboten` : ""}`}</title></g>; })}
      </svg>{geo.isLoading && <p className="text-xs text-slate-500">Karte wird geladen …</p>}{data && !list.length && <p className="text-xs text-slate-500">Im gewählten Zeitraum wurden keine Leads mit deutscher PLZ ausgeliefert.</p>}</div>
      <div className="lead-map-side">
        {focus ? <div className="lead-map-detail"><div className="flex items-start justify-between gap-2"><div><span className="eyebrow">PLZ-GEBIET {focus.plz2}</span><strong className="block text-base text-slate-100">{focus.label.split(" · ")[1] ?? focus.label}</strong><small className="text-slate-500">{focus.stateName} · {focus.delivered} geliefert{focus.offered ? ` · ${focus.offered} angeboten` : ""} · {money(focus.revenue)}</small></div>{selected && <button type="button" className="text-xs text-slate-400 hover:text-slate-100" onClick={() => { setSelected(null); setHover(null); }}>Auswahl aufheben</button>}</div>
          <div className="dash-table-wrap mt-3"><table className="dash-table lead-map-table"><thead><tr><th>Lieferant</th><th></th><th>Kunde</th><th>Kategorie</th><th className="num">Leads</th></tr></thead><tbody>{focus.rows.map((row) => { const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor }); return <tr key={`${row.supplierName}-${row.buyerName}-${row.categoryId}`}><td><strong>{row.supplierName}</strong></td><td className="arrow">→</td><td><strong>{row.buyerName}</strong></td><td><span className="dash-pill cat-strong" style={catPill(color)}>{row.categoryName}</span></td><td className="num"><b>{row.delivered}</b>{row.offered ? <small> +{row.offered}</small> : null}</td></tr>; })}</tbody></table></div>
          {selected && <AreaLeads list={areaLeads.data} loading={areaLeads.isLoading} error={areaLeads.error ? areaLeads.error.message : null} onOpenLead={onOpenLead} />}</div>
        : <div className="lead-map-detail"><span className="eyebrow">{stateFilter ? `GEBIETE · ${(STATE_NAMES[stateFilter] ?? stateFilter).toUpperCase()}` : "ALLE GEBIETE"}</span><p className="mt-1 text-xs text-slate-500">Bundesland auf der Karte anklicken, um die Liste einzugrenzen; Kreis oder Eintrag anklicken für Lieferant → Kunde.</p>{stateFilter && <button type="button" className="mt-2 text-xs text-violet-200 hover:underline" onClick={() => setStateFilter(null)}>Alle Bundesländer anzeigen (aktuell: {STATE_NAMES[stateFilter] ?? stateFilter})</button>}<ul className="lead-map-list lead-map-list-all">{list.map((area, index) => <li key={area.plz2}><button type="button" onClick={() => setSelected(area.plz2)} onMouseEnter={() => setHover(area.plz2)} onMouseLeave={() => setHover(null)}><span className={index < 3 ? `rank ${["gold", "silver", "bronze"][index]}` : "rank"}>{index + 1}</span><span className="min-w-0 flex-1"><strong>{area.label}</strong><small>{area.stateName} · {area.rows.length} Strom{area.rows.length === 1 ? "" : "e"} · {money(area.revenue)}</small><span className="lead-map-cats">{Array.from(new Map(area.rows.map((row) => [row.categoryId ?? row.categoryName, row])).values()).slice(0, 4).map((row) => { const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor }); const count = area.rows.filter((item) => (item.categoryId ?? item.categoryName) === (row.categoryId ?? row.categoryName)).reduce((sum, item) => sum + item.delivered, 0); return <span key={String(row.categoryId ?? row.categoryName)} className="dash-pill cat-strong" style={catPill(color)}>{row.categoryName}{count ? ` ${count}` : ""}</span>; })}</span><span className="dash-bar"><i style={{ width: `${Math.max(6, ((area.delivered + area.offered) / maxZone) * 100)}%` }} /></span></span><b>{area.delivered}</b></button></li>)}</ul>{(data?.areas ?? []).some((area) => area.plz2 === "--") && <p className="mt-2 text-[11px] text-slate-500">{byPlz.get("--")?.delivered ?? 0} Leads ohne deutsche PLZ sind auf der Karte nicht enthalten.</p>}</div>}
      </div>
    </div>}</section>;
}
