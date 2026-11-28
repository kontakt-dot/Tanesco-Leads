import map from "@/data/germany-map.json";
import { catPill, categoryColor } from "@/lib/colors";
import { STATE_NAMES } from "../../../shared/plz-regions";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { useMemo, useState } from "react";
import CategoryMultiSelect from "@/components/CategoryMultiSelect";
import { CalendarDays } from "lucide-react";

type Geo = inferRouterOutputs<AppRouter>["leadops"]["deliveryGeo"];
type Zone = { name: string; state: string; x: number; y: number };
const zones = map.zones as Record<string, Zone>;
const money = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });

/** Deutschlandkarte: Bundesländer eingefärbt nach gelieferten Leads, PLZ-Gebiete als Kreise; Klick zeigt Lieferant → Kunde je Sparte. */
export default function LeadMap({ from, until, categoryId, categoryIds }: { from: Date; until: Date; categoryId?: number; /** v396: mehrere Sparten aus dem Dashboard */ categoryIds?: number[] }) {
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false });
  const [ownCategories, setOwnCategories] = useState<number[] | undefined>(undefined); // undefined = folgt dem Dashboard-Filter
  const fromDashboard = categoryIds?.length ? categoryIds : categoryId ? [categoryId] : [];
  const effectiveCategories = ownCategories === undefined ? fromDashboard : ownCategories;
  const [period, setPeriod] = useState<"dashboard" | "today" | "7d" | "30d" | "all">("dashboard");
  const range = useMemo(() => { const now = new Date(); const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()); const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999); if (period === "today") return { from: start(now), until: end }; if (period === "7d") return { from: start(new Date(now.getTime() - 6 * 86_400_000)), until: end }; if (period === "30d") return { from: start(new Date(now.getTime() - 29 * 86_400_000)), until: end }; if (period === "all") return { from: new Date(2000, 0, 1), until: end }; return { from, until }; }, [period, from, until]);
  const geo = trpc.leadops.deliveryGeo.useQuery({ from: range.from, until: range.until, categoryIds: effectiveCategories.length ? effectiveCategories : undefined }, { retry: false });
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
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
  return <section className="surface-panel operations-panel lead-map-panel mt-4"><div className="panel-title"><div><span className="eyebrow">LEAD-KARTE</span><h2>Wo fließen die Leads?</h2><p>Bundesländer nach gelieferten Leads eingefärbt, PLZ-Gebiete als Kreise. Klick auf ein Gebiet zeigt, welcher Kunde von welchem Lieferanten Leads bekommen hat – mit Kategorie.</p></div>{data && <span className="text-xs text-slate-500">{data.totals.delivered} geliefert · {data.totals.areas} PLZ-Gebiete{data.totals.offered ? ` · ${data.totals.offered} angeboten` : ""}</span>}</div>
    {/* v396: dezent wie oben im Dashboard – zwei schlanke Auswahlfelder in einer Zeile, jede Wahl lädt sofort */}
    <div className="lead-map-controls db-filterbar is-compact"><label className="db-pick"><CalendarDays aria-hidden="true" /><span className="sr-only">Zeitraum auf der Karte</span><select aria-label="Zeitraum auf der Karte" value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}>{([["dashboard", "Wie im Dashboard"], ["today", "Heute"], ["7d", "Letzte 7 Tage"], ["30d", "Letzte 30 Tage"], ["all", "Gesamt"]] as const).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <CategoryMultiSelect categories={categories.data ?? []} value={effectiveCategories} onChange={(next) => setOwnCategories(next)} label="Sparten auf der Karte" className="db-pick-cats" />{ownCategories !== undefined && <button type="button" className="db-follow" onClick={() => setOwnCategories(undefined)}>Wie im Dashboard</button>}</div>
    <div className="lead-map-grid">
      <div className="lead-map-canvas"><svg viewBox={map.viewBox.join(" ")} role="img" aria-label="Deutschlandkarte mit Lead-Verteilung" className="lead-map-svg">
        {map.states.map((state) => { const value = byState.get(state.id); const share = value ? (value.delivered + value.offered) / maxState : 0; const dim = (focus && focus.state !== state.id) || (stateFilter && stateFilter !== state.id); return <path key={state.id} d={state.d} className={`lead-map-state ${stateFilter === state.id ? "is-selected" : ""}`} style={{ fillOpacity: value ? 0.18 + share * 0.55 : 0.06, opacity: dim ? 0.55 : 1, cursor: "pointer" }} onClick={() => { setSelected(null); setStateFilter((current) => current === state.id ? null : state.id); }}><title>{`${state.name}: ${value?.delivered ?? 0} geliefert${value?.offered ? `, ${value.offered} angeboten` : ""}`}</title></path>; })}
        {map.states.map((state) => <text key={`${state.id}-label`} x={state.cx} y={state.cy} className="lead-map-state-label">{state.id}</text>)}
        {list.map((area) => { const zone = zones[area.plz2]; if (!zone) return null; const total = area.delivered + area.offered; const r = 5 + Math.sqrt(total / maxZone) * 16; const isActive = selected === area.plz2 || hover === area.plz2; return <g key={area.plz2} className={`lead-map-zone ${isActive ? "active" : ""}`} onMouseEnter={() => setHover(area.plz2)} onMouseLeave={() => setHover(null)} onClick={() => { setHover(null); setSelected((current) => current === area.plz2 ? null : area.plz2); }} role="button" tabIndex={0} aria-label={`${area.label}: ${area.delivered} geliefert`}><circle cx={zone.x} cy={zone.y} r={r} /><text x={zone.x} y={zone.y + 3.5}>{area.delivered || total}</text><title>{`${area.label} (${area.stateName}): ${area.delivered} geliefert${area.offered ? `, ${area.offered} angeboten` : ""}`}</title></g>; })}
      </svg>{geo.isLoading && <p className="text-xs text-slate-500">Karte wird geladen …</p>}{data && !list.length && <p className="text-xs text-slate-500">Im gewählten Zeitraum wurden keine Leads mit deutscher PLZ ausgeliefert.</p>}</div>
      <div className="lead-map-side">
        {focus ? <div className="lead-map-detail"><div className="flex items-start justify-between gap-2"><div><span className="eyebrow">PLZ-GEBIET {focus.plz2}</span><strong className="block text-base text-slate-100">{focus.label.split(" · ")[1] ?? focus.label}</strong><small className="text-slate-500">{focus.stateName} · {focus.delivered} geliefert{focus.offered ? ` · ${focus.offered} angeboten` : ""} · {money(focus.revenue)}</small></div>{selected && <button type="button" className="text-xs text-slate-400 hover:text-slate-100" onClick={() => { setSelected(null); setHover(null); }}>Auswahl aufheben</button>}</div>
          <div className="dash-table-wrap mt-3"><table className="dash-table lead-map-table"><thead><tr><th>Lieferant</th><th></th><th>Kunde</th><th>Kategorie</th><th className="num">Leads</th></tr></thead><tbody>{focus.rows.map((row) => { const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor }); return <tr key={`${row.supplierName}-${row.buyerName}-${row.categoryId}`}><td><strong>{row.supplierName}</strong></td><td className="arrow">→</td><td><strong>{row.buyerName}</strong></td><td><span className="dash-pill cat-strong" style={catPill(color)}>{row.categoryName}</span></td><td className="num"><b>{row.delivered}</b>{row.offered ? <small> +{row.offered}</small> : null}</td></tr>; })}</tbody></table></div></div>
        : <div className="lead-map-detail"><span className="eyebrow">{stateFilter ? `GEBIETE · ${(STATE_NAMES[stateFilter] ?? stateFilter).toUpperCase()}` : "ALLE GEBIETE"}</span><p className="mt-1 text-xs text-slate-500">Bundesland auf der Karte anklicken, um die Liste einzugrenzen; Kreis oder Eintrag anklicken für Lieferant → Kunde.</p>{stateFilter && <button type="button" className="mt-2 text-xs text-violet-200 hover:underline" onClick={() => setStateFilter(null)}>Alle Bundesländer anzeigen (aktuell: {STATE_NAMES[stateFilter] ?? stateFilter})</button>}<ul className="lead-map-list lead-map-list-all">{list.map((area, index) => <li key={area.plz2}><button type="button" onClick={() => setSelected(area.plz2)} onMouseEnter={() => setHover(area.plz2)} onMouseLeave={() => setHover(null)}><span className={index < 3 ? `rank ${["gold", "silver", "bronze"][index]}` : "rank"}>{index + 1}</span><span className="min-w-0 flex-1"><strong>{area.label}</strong><small>{area.stateName} · {area.rows.length} Strom{area.rows.length === 1 ? "" : "e"} · {money(area.revenue)}</small><span className="lead-map-cats">{Array.from(new Map(area.rows.map((row) => [row.categoryId ?? row.categoryName, row])).values()).slice(0, 4).map((row) => { const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor }); const count = area.rows.filter((item) => (item.categoryId ?? item.categoryName) === (row.categoryId ?? row.categoryName)).reduce((sum, item) => sum + item.delivered, 0); return <span key={String(row.categoryId ?? row.categoryName)} className="dash-pill cat-strong" style={catPill(color)}>{row.categoryName}{count ? ` ${count}` : ""}</span>; })}</span><span className="dash-bar"><i style={{ width: `${Math.max(6, ((area.delivered + area.offered) / maxZone) * 100)}%` }} /></span></span><b>{area.delivered}</b></button></li>)}</ul>{(data?.areas ?? []).some((area) => area.plz2 === "--") && <p className="mt-2 text-[11px] text-slate-500">{byPlz.get("--")?.delivered ?? 0} Leads ohne deutsche PLZ sind auf der Karte nicht enthalten.</p>}</div>}
      </div>
    </div></section>;
}
