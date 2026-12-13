import { Button } from "@/components/ui/button";
import { LineGraph, type GraphPoint } from "@/components/LineGraph";
import { trpc } from "@/lib/trpc";
import { BarChart3, ChevronLeft, ChevronRight, Truck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { berlinHour, berlinStartOf, shiftDayKey, weekdayOfDayKey } from "../../../shared/berlin-time";
import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
type SeriesInput = inferRouterInputs<AppRouter>["leadops"]["deliverySeries"];

/**
 * v503 (Wunsch vom 13.12.: „dass man die Stunden der einzelnen Tage sieht, wie jetzt gerade – aber auch die gesamte Woche, den gesamten Monat, das gesamte Jahr,
 * dass man filtern kann und dann entsprechend die Graphen sieht“ – und „benenne den Stundenverlauf sinnvoll um“): der „Lead-Verlauf“ (bis v502 „Stundenverlauf“).
 *  - Tag: je Stunde (0–23 Uhr) · Woche: je Tag, Montag bis Sonntag · Monat: je Tag · Jahr: je Monat – mit Pfeilen eine Einheit vor und zurück, „Heute“ springt zurück.
 *  - Am Anfang (und wenn oben ein anderer Zeitraum gewählt wird) passt die Ansicht zum Zeitraum oben: ein Tag → Tag, bis 7 Tage → Woche, bis 31 → Monat, sonst Jahr.
 *  - Gezählt wie bisher: wie „Ausgeliefert“, „Dublette“ und „Abgelehnt“ der Auslieferungsverteilung, in deutscher Zeit; Kategorien, Kunden und Lieferanten von oben gelten.
 *  - Was noch kommt (Stunden nach jetzt, Tage nach heute), steht ohne Linie und ohne „0“ da.
 *  - Tage, Wochen, Monate und Jahre beginnen um 0:00 Uhr deutscher Zeit – wie die Stunden und Tage, nach denen der Server zählt.
 */
export type TimelineView = "tag" | "woche" | "monat" | "jahr";
export const TIMELINE_VIEWS: Array<[TimelineView, string]> = [["tag", "Tag"], ["woche", "Woche"], ["monat", "Monat"], ["jahr", "Jahr"]];
type Unit = "hour" | "day" | "month";
const UNIT: Record<TimelineView, Unit> = { tag: "hour", woche: "day", monat: "day", jahr: "month" };
/** Ein Tag (JJJJ-MM-TT) als Kalendertag – beschriftet ohne Zeitzone, damit „Montag, 07.12.“ auch genau dieser Tag ist. */
const keyDate = (key: string) => { const [year, month, date] = key.split("-").map(Number); return new Date(Date.UTC(year, month - 1, date)); };
const say = (key: string, options: Intl.DateTimeFormatOptions) => keyDate(key).toLocaleDateString("de-DE", { timeZone: "UTC", ...options });
const isoWeek = (key: string) => { const day = keyDate(key); const weekday = day.getUTCDay() || 7; day.setUTCDate(day.getUTCDate() + 4 - weekday); return Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7); };
const monthStart = (year: number, month: number) => { const index = year * 12 + month - 1; return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`; };
const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
/** Heute (bzw. der Tag eines Zeitpunkts) so, wie die Leiste oben ihn meint – der Kalendertag im Browser (beim Nutzer deutsche Zeit). */
export const localDayKey = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

/** Zeitraum der Ansicht um einen Tag (JJJJ-MM-TT) herum – von 0:00 Uhr deutscher Zeit am ersten Tag bis kurz vor 0:00 Uhr nach dem letzten. */
export function timelineWindow(view: TimelineView, anchor: string): { from: Date; until: Date; unit: Unit; label: string } {
  const [year, month] = anchor.split("-").map(Number);
  let first: string; let after: string; let label: string;
  if (view === "tag") { first = anchor; after = shiftDayKey(anchor, 1); label = say(anchor, { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }); }
  else if (view === "woche") { first = shiftDayKey(anchor, -weekdayOfDayKey(anchor)); after = shiftDayKey(first, 7); label = `KW ${isoWeek(first)} · ${say(first, { day: "2-digit", month: "2-digit" })} – ${say(shiftDayKey(first, 6), { day: "2-digit", month: "2-digit", year: "numeric" })}`; }
  else if (view === "monat") { first = monthStart(year, month); after = monthStart(year, month + 1); label = say(first, { month: "long", year: "numeric" }); }
  else { first = `${year}-01-01`; after = `${year + 1}-01-01`; label = String(year); }
  return { from: berlinStartOf(first), until: new Date(berlinStartOf(after).getTime() - 1), unit: UNIT[view], label };
}
/** Eine Einheit vor (+1) oder zurück (−1) – ein Tag, eine Woche, ein Monat (dann der 1.) oder ein Jahr (derselbe Monat). */
export function shiftAnchor(view: TimelineView, anchor: string, step: number): string {
  const [year, month] = anchor.split("-").map(Number);
  if (view === "tag") return shiftDayKey(anchor, step);
  if (view === "woche") return shiftDayKey(anchor, 7 * step);
  return view === "monat" ? monthStart(year, month + step) : monthStart(year + step, month);
}
/** Zeiträume oben, deren Art die Ansicht festlegt – „Diese Woche“ ist am Montagmorgen erst wenige Stunden lang und zeigt trotzdem die Woche. */
const VIEW_OF_PERIOD: Record<string, TimelineView> = { today: "tag", yesterday: "tag", day: "tag", week: "woche", last_week: "woche", month: "monat", last_month: "monat" };
/** Welche Ansicht zum Zeitraum oben passt: nach seiner Art (Heute → Tag, Diese Woche → Woche, Dieser Monat → Monat), sonst nach der Länge – ein Tag → Tag, bis 7 Tage → Woche, bis 31 → Monat, länger → Jahr. */
export function viewForRange(from: Date, until: Date, period?: string): TimelineView {
  const fixed = period ? VIEW_OF_PERIOD[period] : undefined; if (fixed) return fixed;
  const days = (until.getTime() - from.getTime()) / 86_400_000; return days <= 1.01 ? "tag" : days <= 7.01 ? "woche" : days <= 31.01 ? "monat" : "jahr";
}

/** Beschriftung, Titel und „kommt noch“ je Punkt. */
function pointOf(bucket: { key: string; delivered: number; rejected: number; duplicates: number; breakdown: Array<{ category: string; buyer: string; count: number; result: string }> }, view: TimelineView, now: Date): GraphPoint & { name: string } {
  const unit = UNIT[view]; const today = localDayKey(now);
  let name: string; let tick: string | undefined; let pending: boolean;
  if (unit === "hour") { const hour = Number(bucket.key); name = `${bucket.key}:00–${String(hour + 1).padStart(2, "0")}:00`; tick = hour % 3 === 0 ? `${bucket.key}:00` : undefined; pending = false; }
  else if (unit === "day") { const date = Number(bucket.key.slice(8)); name = say(bucket.key, { weekday: "short", day: "2-digit", month: "2-digit" }); tick = view === "woche" ? name : (date === 1 || date % 5 === 0) ? `${date}.` : undefined; pending = bucket.key > today; }
  else { const [year, month] = bucket.key.split("-").map(Number); name = `${MONTHS[month - 1]} ${year}`; tick = MONTHS[month - 1]; pending = bucket.key > today.slice(0, 7); }
  const flow = bucket.breakdown.map((item) => `${item.count}× ${item.category} → ${item.buyer}${item.result === "dublette" ? " (Dublette)" : item.result === "abgelehnt" ? " (abgelehnt)" : ""}`);
  return { key: bucket.key, name, tick, value: bucket.delivered, second: bucket.rejected, pending, title: pending ? `${name} · kommt noch` : `${name} · ${bucket.delivered} geliefert${bucket.rejected ? ` · ${bucket.rejected} vorab abgelehnt` : ""}${flow.length ? `\n${flow.join("\n")}` : ""}` };
}

export default function LeadTimeline({ rangeFrom, rangeUntil, period, valid, categoryIds, customers, suppliers, ready, clock, onPlatforms, preping }: { rangeFrom: Date; rangeUntil: Date; /** Zeitraum oben (today, week, month …) */ period?: string; valid: boolean; categoryIds?: number[]; customers?: SeriesInput["customers"]; suppliers?: SeriesInput["suppliers"]; ready: boolean; clock: number; onPlatforms: () => void; /** Erklärung zu „Vorab abgelehnt“ (wie in der Tabelle) */ preping: string }) {
  // Am Anfang und bei jedem neuen Zeitraum oben: Ansicht und Tag passend dazu – danach wählt man selbst (Tag, Woche, Monat, Jahr; vor und zurück)
  const rangeKey = `${period ?? ""}|${localDayKey(rangeFrom)}|${localDayKey(rangeUntil)}`;
  const [view, setView] = useState<TimelineView>(() => viewForRange(rangeFrom, rangeUntil, period)); const [anchor, setAnchor] = useState(() => localDayKey(rangeUntil));
  const [selected, setSelected] = useState<string | null>(null); const [table, setTable] = useState(false);
  useEffect(() => { setView(viewForRange(rangeFrom, rangeUntil, period)); setAnchor(localDayKey(rangeUntil)); setSelected(null); setTable(false); }, [rangeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = new Date(clock); const today = localDayKey(now); const frame = timelineWindow(view, anchor); const current = timelineWindow(view, today);
  const atNow = frame.from.getTime() >= current.from.getTime(); // weiter als bis heute geht es nicht
  const series = trpc.leadops.deliverySeries.useQuery({ from: frame.from, until: frame.until, unit: frame.unit, categoryIds, customers, suppliers }, { retry: false, enabled: valid && ready, refetchInterval: atNow ? 60_000 : false });
  const buckets = series.data ?? [];
  const points = useMemo(() => buckets.map((bucket) => { const point = pointOf(bucket, view, now); if (frame.unit === "hour" && anchor === today && Number(bucket.key) > berlinHour(now)) return { ...point, pending: true, title: `${point.name} · diese Stunde kommt noch` }; return point; }), [buckets, view, anchor, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = buckets.reduce((sum, bucket) => ({ delivered: sum.delivered + bucket.delivered, rejected: sum.rejected + bucket.rejected, duplicates: sum.duplicates + bucket.duplicates }), { delivered: 0, rejected: 0, duplicates: 0 });
  const dupWord = (value: number) => `${value.toLocaleString("de-DE")} ${value === 1 ? "Dublette" : "Dubletten"}`;
  const word = frame.unit === "hour" ? { one: "Stunde", other: "eine andere Stunde", strongest: "stärkste Stunde", all: "Ganzen Tag anzeigen", head: "Uhrzeit" } : frame.unit === "day" ? { one: "Tag", other: "einen anderen Tag", strongest: "stärkster Tag", all: view === "woche" ? "Ganze Woche anzeigen" : "Ganzen Monat anzeigen", head: "Tag" } : { one: "Monat", other: "einen anderen Monat", strongest: "stärkster Monat", all: "Ganzes Jahr anzeigen", head: "Monat" };
  const go = (next: string) => { setAnchor(next); setSelected(null); };
  const pick = (next: TimelineView) => { setView(next); setSelected(null); setTable(false); };
  const named = (key: string) => points.find((point) => point.key === key)?.name ?? key;
  const has = buckets.some((bucket) => bucket.delivered > 0 || bucket.rejected > 0);
  return <article className="surface-panel chart-panel lead-timeline">
    <div className="panel-title"><div><span className="eyebrow has-icon"><Truck className="eyebrow-icon" aria-hidden="true" /> AUSLIEFERUNG</span><h2>Lead-Verlauf</h2><p>Wie viele Leads an Käufer gingen – {frame.unit === "hour" ? "je Stunde" : frame.unit === "day" ? "je Tag" : "je Monat"}, in deutscher Zeit und gezählt wie „Ausgeliefert“, „Dublette“ und „Abgelehnt“ in der Auslieferungsverteilung oben. Kategorien, Kunden und Lieferanten von oben gelten auch hier.</p></div><Button variant="ghost" size="sm" onClick={onPlatforms}>Plattformen ansehen <BarChart3 /></Button></div>
    <div className="ltl-bar">
      <div className="ltl-views" role="group" aria-label="Ansicht des Lead-Verlaufs">{TIMELINE_VIEWS.map(([key, label]) => <button key={key} type="button" className={view === key ? "is-on" : ""} aria-pressed={view === key} onClick={() => pick(key)}>{label}</button>)}</div>
      <div className="ltl-nav"><button type="button" aria-label={`${TIMELINE_VIEWS.find(([key]) => key === view)?.[1]} davor`} onClick={() => go(shiftAnchor(view, anchor, -1))}><ChevronLeft aria-hidden="true" /></button><strong aria-live="polite">{frame.label}</strong><button type="button" aria-label={`${TIMELINE_VIEWS.find(([key]) => key === view)?.[1]} danach`} disabled={atNow} onClick={() => go(shiftAnchor(view, anchor, 1))}><ChevronRight aria-hidden="true" /></button>{!atNow && <button type="button" className="ltl-today" onClick={() => go(today)}>Heute</button>}</div>
    </div>
    {!valid ? <div className="mt-6 rounded-xl border border-dashed border-white/10 px-5 py-8 text-sm text-slate-500">Wähle oben zuerst einen gültigen Zeitraum.</div>
      : series.isLoading ? <p className="mt-10 text-sm text-slate-500">Lead-Verlauf wird geladen.</p>
      : series.error ? <p className="mt-10 text-sm text-slate-500">Der Lead-Verlauf konnte nicht geladen werden.</p>
      : !has ? <div className="mt-6 rounded-xl border border-dashed border-white/10 px-5 py-8 text-sm text-slate-500">{view === "tag" ? "An diesem Tag" : view === "woche" ? "In dieser Woche" : view === "monat" ? "In diesem Monat" : "In diesem Jahr"} ist {frame.until.getTime() < clock ? "kein" : "noch kein"} Lead an einen Käufer gegangen.</div>
      : <>
        <LineGraph className="hourly-graph mt-5" label={frame.unit === "hour" ? "Stündliche Auslieferungsereignisse" : frame.unit === "day" ? "Auslieferungen je Tag" : "Auslieferungen je Monat"} mainName="geliefert" secondName="vorab abgelehnt" selected={selected} onSelect={(key) => setSelected((before) => before === String(key) ? null : String(key))} points={points} />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="hourly-sum">{view === "tag" ? "An diesem Tag" : view === "woche" ? "In dieser Woche" : view === "monat" ? "In diesem Monat" : "In diesem Jahr"}: <b>{totals.delivered.toLocaleString("de-DE")}</b> geliefert{totals.rejected ? <> · <b>{totals.rejected.toLocaleString("de-DE")}</b> vorab abgelehnt{totals.duplicates ? ` (davon ${dupWord(totals.duplicates)})` : ""}</> : null}</p><button type="button" className="segment-tab" onClick={() => setTable((value) => !value)}>{table ? `Nur gewählte${frame.unit === "hour" ? " Stunde" : frame.unit === "day" ? "n Tag" : "n Monat"}` : word.all}</button></div>
        {table ? <div className="hourly-day"><table className="dash-table"><thead><tr><th>{word.head}</th><th className="num">Geliefert</th><th className="num" title={preping}>Vorab abgelehnt</th><th>Was floss (Kategorie → Kunde)</th></tr></thead><tbody>{buckets.filter((bucket) => bucket.delivered + bucket.rejected > 0).map((bucket) => <tr key={bucket.key} className={selected === bucket.key ? "is-selected" : ""}><td><strong>{named(bucket.key)}</strong></td><td className="num"><b>{bucket.delivered}</b></td><td className="num">{bucket.rejected ? <span className="text-red-200" title={bucket.duplicates ? `davon ${dupWord(bucket.duplicates)}` : undefined}>{bucket.rejected}</span> : "–"}</td><td><div className="hourly-flow">{bucket.breakdown.map((item) => <span key={`${item.category}-${item.buyer}-${item.result}`} className={`dash-pill ${item.result !== "geliefert" ? "is-rejected" : ""}`}><b>{item.count}×</b> {item.category} → {item.buyer}{item.result === "dublette" ? " · Dublette" : item.result === "abgelehnt" ? " · abgelehnt" : ""}</span>)}</div></td></tr>)}</tbody></table></div>
          : (() => { const bucket = buckets.find((item) => item.key === selected); const busiest = !bucket ? [...buckets].sort((a, b) => b.delivered - a.delivered || b.rejected - a.rejected || a.key.localeCompare(b.key))[0] : null; const shown = bucket ?? busiest; if (!shown || !(shown.delivered + shown.rejected)) return null;
            return <div className="hourly-detail"><div className="flex flex-wrap items-baseline justify-between gap-2"><strong>{named(shown.key)}{frame.unit === "hour" ? " Uhr" : ""} · {shown.delivered} geliefert{shown.rejected ? <span className="ml-2 text-xs font-normal text-red-200">{shown.rejected} vorab abgelehnt{shown.duplicates ? ` (davon ${dupWord(shown.duplicates)})` : ""}</span> : null}</strong><span className="text-[11px] text-slate-500">{bucket ? `${word.other[0].toUpperCase()}${word.other.slice(1)} im Graphen anklicken` : `${word.strongest} – im Graphen ${word.other} anklicken`}</span></div><ul>{shown.breakdown.map((item) => <li key={`${item.category}-${item.buyer}-${item.result}`} className={item.result !== "geliefert" ? "is-rejected" : ""}><b>{item.count}×</b><span>{item.category}</span><em>→</em><span>{item.buyer}</span>{item.result !== "geliefert" && <small>{item.result === "dublette" ? "Dublette" : "abgelehnt"}</small>}</li>)}</ul></div>; })()}
      </>}
  </article>;
}
