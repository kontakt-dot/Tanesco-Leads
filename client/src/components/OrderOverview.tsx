import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { ArrowRight, CalendarClock, LayoutGrid, Pencil, Route, Rows3, Trash2 } from "lucide-react";
import type React from "react";
import { Fragment, useId, useState } from "react";
import { toast } from "sonner";
import { confirmAction } from "@/lib/confirm";
import { categoryColor } from "@/lib/colors";
import { orderStatusChoice } from "../../../shared/order-status";
import { nameInitials } from "../../../shared/lead-age";
import { AvatarContent, useBuyerAvatar } from "@/components/AvatarUpload";
import { orderRoutes, passOnOverview, passOnSentence, routeDifferences, routeEnd, routeSentence, routeShort, type OrderRoute, type OrderRouteStop } from "../../../shared/order-route";
import { pulseShape, pulseTitle } from "../../../shared/order-pulse";
import { orderProgress } from "../../../shared/order-quantity";
import { quotaPeriod } from "../../../shared/partner-report"; // v550
import type { OrderDashboardQuota } from "../../../shared/quota-gate"; // v550: Menge aus dem Kontingent im Dashboard

type OrderOverviewProps = {
  categories: Array<{ id: number; name: string; shortcode?: string | null; color?: string | null }>;
  order?: unknown;
  form?: unknown;
  suppliers?: unknown;
  chainCount?: number;
  onEdit?: () => void;
  onAddChain?: () => void;
};

function orderEditLink(orderId: number) {
  const params = new URLSearchParams(window.location.search);
  params.set("page", "Bestellungen");
  params.set("orderId", String(orderId));
  params.delete("overview");
  return `/?${params.toString()}`;
}

/** Die Bestellung öffnen und gleich die Lieferkette zeigen (Schritt 2). */
const orderChainLink = (orderId: number) => `${orderEditLink(orderId)}&kette=1`;

function formatMoney(value: number) { return value.toLocaleString("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }); }
const price = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });

/**
 * Der Pfeil nach einer Station. v445 schrieb daneben, wann sie den Lead weitergibt („weiter bei Dublette · Liefertag · …“); seit v447 (Wunsch vom
 * 07.12.: „Schreib es einfacher und übersichtlicher“) steht das einmal unter der Kette (PassOnRules) – am Pfeil nur noch beim Drüberfahren.
 */
function PassArrow({ from, last = false, show }: { from: OrderRouteStop | undefined; last?: boolean; show: boolean }) {
  const items = show && from?.active ? from.passOn : [];
  if (!items.length) return <ArrowRight className="order-route-arrow" aria-hidden="true" />;
  return <span className="order-route-pass" title={passOnSentence(items, last)}><ArrowRight className="order-route-arrow" aria-hidden="true" /></span>;
}

/**
 * v447: Wann ein Lead zur nächsten Station geht – einmal unter der Kette, in einfachen Worten: „Jede Station: Käufer hat den Kontakt schon,
 * Reklamation wegen „Dublette““ und darunter, was nur einzelne Stationen haben („Station 1 zusätzlich: kein Liefertag …, Schnittstelle lehnt ab“).
 * Beim Drüberfahren über einen Grund steht der ganze Satz.
 */
function PassOnRules({ routes, names }: { routes: OrderRoute[]; names: string[] }) {
  const lines = passOnOverview(routes, names); if (!lines.length) return null;
  return <div className="order-route-rules" role="note" aria-label="Wann ein Lead weitergeht">
    <p className="order-route-rules-head">Wann ein Lead weitergeht</p>
    <ul>{lines.map((line) => <li key={line.where} className="order-route-rule"><b>{line.where}:</b><span>{line.items.map((item, index) => <Fragment key={`${item.key}-${item.text}`}>{index > 0 && ", "}<span className="order-route-reason" title={item.title}>{item.text}</span></Fragment>)}</span></li>)}</ul>
  </div>;
}

/**
 * Wohin die Leads einer Bestellung gehen (seit v379): die Lieferkette als Zeile unter der Bestellung – Station 1 ist die Bestellung, danach
 * die weiteren Stationen der Reihe nach, am Ende, was mit einem Lead passiert, den niemand nimmt. Haben die Leadsparten verschiedene Ketten,
 * steht je Weg eine Zeile; Sparten mit demselben Weg stehen zusammen. Seit v500 steht unter Zeilen mit denselben Käufern „Warum getrennt?“
 * – was anders ist, auch was man an den Stationen nicht sieht (Höchstmenge, anderes Kundenkonto, andere Gründe zum Weitergeben).
 */
function OrderRouteStrip({ orderId, routes, categoryLabel, several }: { orderId: number; routes: OrderRoute[]; categoryLabel: (id: number) => string; several: boolean }) {
  if (!routes.length) return <div className="order-route is-missing"><span className="order-route-label"><Route aria-hidden="true" />Lieferkette</span><span className="order-route-none">Für diese Auslieferung gibt es noch keine Lieferkette. Sie entsteht, sobald du die Auslieferung speicherst.</span><a className="order-route-edit" href={orderChainLink(orderId)}>Kette anlegen</a></div>;
  const lineNames = routes.map((route) => route.categoryIds.map(categoryLabel).join(", ")); const why = routeDifferences(routes, lineNames);
  return <div className="order-route" aria-label="Lieferkette: wohin die Leads gehen">
    <span className="order-route-label" title="Station 1 bekommt jeden passenden Lead zuerst. Nimmt sie ihn nicht (Gebiet passt nicht, Dublette, Höchstmenge erreicht, abgelehnt oder reklamiert), geht er zur nächsten Station – unter der Kette steht, wann."><Route aria-hidden="true" />Lieferkette</span>
    <div className="order-route-lines">{routes.map((route, index) => { const names = lineNames[index]; const sentence = routeSentence(route);
      return <div key={route.chainIds.join("-")} className={`order-route-line ${route.active ? "" : "is-off"}`} title={sentence}>
        {(several || routes.length > 1) && <span className="order-route-cats">{routes.length === 1 ? "Alle Kategorien" : names}</span>}
        <ol className="order-route-stops" aria-label={`${routes.length === 1 && several ? "Alle Kategorien" : names}: ${sentence}`}>
          {route.stops.map((stop, index) => <Fragment key={`${stop.position}-${stop.buyerName}`}>{index > 0 && <li className="order-route-gap"><PassArrow from={route.stops[index - 1]} show={route.active} /></li>}<li className={`order-route-stop ${stop.active ? "" : "is-off"} ${stop.orderStop ? "is-order" : ""}`}><span className="order-route-chip" title={`Station ${index + 1}${stop.orderStop ? " – die Auslieferung" : ""}${stop.active ? "" : " – ausgeschaltet, wird übersprungen"}${stop.maxLeads ? ` – höchstens ${stop.maxLeads.toLocaleString("de-DE")} Leads` : ""}`}><em>{index + 1}</em><b>{stop.buyerName}</b><small>{price(stop.unitPrice)}{stop.active ? "" : " · aus"}</small></span></li></Fragment>)}
          <li className="order-route-gap"><PassArrow from={route.stops[route.stops.length - 1]} show={route.active} last /></li>
          <li className="order-route-end"><span>{!route.active ? "Kette ausgeschaltet" : !route.stops.some((stop) => stop.active) ? "keine eingeschaltete Station" : `sonst ${routeEnd(route).replace(/^geht er |^ist er /, "")}`}</span></li>
        </ol>
        {why[index] && <p className="order-route-split"><b>Warum getrennt?</b> {why[index]}</p>}
      </div>; })}
      <PassOnRules routes={routes} names={routes.map((route) => route.categoryIds.map(categoryLabel).join(", "))} /></div>
    <a className="order-route-edit" href={orderChainLink(orderId)} aria-label="Lieferkette dieser Auslieferung bearbeiten">Kette bearbeiten</a>
  </div>;
}
const number = (value: number) => value.toLocaleString("de-DE");
/**
 * v422 (Wunsch vom 01.12.: „zweimal unbegrenzt … und dieses Unendlich-Balken-Symbol: mach was Besseres, Moderneres, Professionelleres“):
 * Bei einer Bestellung ohne Mengengrenze gibt es kein „wie weit“ – deshalb der Verlauf der Lieferungen der letzten 14 Tage als Linie mit
 * weicher Fläche. Der Punkt rechts ist heute; solange die Bestellung Leads bekommt (aktiv, gestartet, nicht beendet), pulsiert er leise.
 * Ohne Lieferung eine gestrichelte Grundlinie. Beim Drüberfahren: Summe, stärkster Tag, heute.
 */
function OrderPulse({ values, live }: { values: number[]; live: boolean }) {
  const gradient = `ov-pulse-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const shape = pulseShape(values); const title = pulseTitle(values, new Date());
  return <span className={`order-pulse ${live ? "is-live" : "is-still"} ${shape.total ? "" : "is-empty"}`} role="img" aria-label={title} title={title}>
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.34" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
      {shape.total > 0 && <path className="order-pulse-area" d={shape.area} fill={`url(#${gradient})`} />}
      {shape.total > 0 && <path className="order-pulse-glow" d={shape.line} vectorEffect="non-scaling-stroke" />}
      <path className="order-pulse-line" d={shape.line} vectorEffect="non-scaling-stroke" />
    </svg>
    <i className="order-pulse-dot" style={{ top: `${shape.lastTop}%` }} aria-hidden="true" />
  </span>;
}
const shortDate = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
const tint = (color: string) => ({ ["--cat" as string]: color }) as React.CSSProperties;

/** Ansicht der Bestellübersicht (v387): „liste“ (eine Zeile je Bestellung) oder „kacheln“ (Karten wie bei den Benutzern). Wird je Browser gemerkt. */
export type OrderView = "liste" | "kacheln";
const VIEW_KEY = "tanesco-order-view";
function initialOrderView(): OrderView {
  try { const asked = new URLSearchParams(window.location.search).get("ansicht"); if (asked === "kacheln" || asked === "liste") return asked; } catch { /* egal */ }
  try { return window.localStorage.getItem(VIEW_KEY) === "kacheln" ? "kacheln" : "liste"; } catch { return "liste"; }
}
/**
 * Bestellübersicht (neu gestaltet in Version 366): oben vier Zahlen über alle Bestellungen, darunter je Bestellung eine Zeile –
 * links ein Streifen in der Farbe des Status (Aktiv grün, Inaktiv bernstein), Käufer mit Kürzel, Kategorien als Marken,
 * der Lieferstand als Balken (seit v422 bei unbegrenzter Menge der Verlauf der letzten 14 Tage), Preis und Wert, Status und Aktionen rechts. Beginnt eine Bestellung erst später,
 * steht das am Namen („startet am 30.11.“) – bis dahin bekommt sie keine Leads.
 */
export function OrderOverview({ categories }: OrderOverviewProps) {
  const utils = trpc.useUtils();
  const orders = trpc.leadops.listOrders.useQuery({}, { retry: false });
  const chains = trpc.leadops.listDeliveryChains.useQuery(undefined, { retry: false });
  const deleteOrder = trpc.leadops.deleteOrder.useMutation({
    onSuccess: async (result) => { await Promise.all([utils.leadops.listOrders.invalidate(), utils.leadops.listDeliveryChains.invalidate()]); toast.success(`Auslieferung ${result.orderNumber} wurde gelöscht.`); window.location.assign("/?page=Bestellungen&overview=1"); },
    onError: (error) => toast.error(error.message),
  });
  const updateStatus = trpc.leadops.updateOrderStatus.useMutation({
    onSuccess: async () => { await utils.leadops.listOrders.invalidate(); toast.success("Auslieferungsstatus aktualisiert."); },
    onError: (error) => toast.error(error.message),
  });
  const list = orders.data ?? [];
  // v429 (Wunsch vom 02.12.: „übernimm hier immer die Profilbilder der Kundenansicht“): das Profilbild des Käufers – sonst wie bisher das Kürzel
  const avatarOf = useBuyerAvatar(); const buyerPicture = (order: { buyerUserId?: number | null; buyerName: string }) => avatarOf(order.buyerUserId, order.buyerName);
  const [view, setViewState] = useState<OrderView>(initialOrderView);
  const setView = (next: OrderView) => { setViewState(next); try { window.localStorage.setItem(VIEW_KEY, next); } catch { /* privater Modus: dann gilt die Wahl nur bis zum Neuladen */ } };
  const activeOrders = list.filter((order) => order.status === "aktiv").length;
  const deliveredAll = list.reduce((sum, order) => sum + order.deliveredCount, 0);
  // v426: bei einer Wochen- oder Monatsmenge zählt, was im laufenden Zeitraum noch offen ist
  const openAll = list.filter((order) => order.status === "aktiv" || order.status === "offen" || order.status === "pausiert").reduce((sum, order) => sum + (orderProgress(order).remaining ?? 0), 0);
  const unlimitedActive = list.some((order) => !order.quantity && order.status !== "storniert" && order.status !== "erfüllt");
  const valueAll = list.reduce((sum, order) => sum + Number(order.unitPrice) * order.deliveredCount, 0);
  const now = Date.now();

  return <section className="surface-panel order-overview"><div className="order-overview-head compact"><div><span className="eyebrow">AUSLIEFERUNGSÜBERSICHT</span><h2>Alle Auslieferungen</h2><p>Prüfe Käufer, Lieferant, Lieferfortschritt und Status direkt dort, wo du die Auslieferung steuerst.</p></div>
      <dl className="order-kpis" aria-label="Alle Auslieferungen in Zahlen">
        <div className="is-active"><dt>Aktiv</dt><dd><b>{number(activeOrders)}</b><small>von {number(list.length)}</small></dd></div>
        <div><dt>Geliefert</dt><dd><b>{number(deliveredAll)}</b><small>Leads</small></dd></div>
        <div><dt>Noch offen</dt><dd><b>{number(openAll)}</b><small>{unlimitedActive ? "+ unbegrenzte" : "Leads"}</small></dd></div>
        <div><dt>Wert geliefert</dt><dd><b>{formatMoney(valueAll)}</b></dd></div>
      </dl>
    </div>
    {list.length > 0 && <div className="order-toolbar">
      <span className="order-toolbar-count">{number(list.length)} {list.length === 1 ? "Auslieferung" : "Auslieferungen"}</span>
      <div className="order-view" role="group" aria-label="Ansicht der Auslieferungen">
        <button type="button" aria-pressed={view === "liste"} className={view === "liste" ? "is-on" : ""} title="Untereinander, eine Zeile je Auslieferung" onClick={() => setView("liste")}><Rows3 aria-hidden="true" />Liste</button>
        <button type="button" aria-pressed={view === "kacheln"} className={view === "kacheln" ? "is-on" : ""} title="Als Kacheln nebeneinander – wie bei den Benutzern" onClick={() => setView("kacheln")}><LayoutGrid aria-hidden="true" />Kacheln</button>
      </div>
    </div>}
    <div className={view === "kacheln" ? "order-cards" : "order-stream"} aria-label="Alle Auslieferungen">{orders.isLoading && <p className="order-empty">Auslieferungen werden geladen.</p>}
      {view === "liste" && list.length > 0 && <div className="order-stream-head" aria-hidden="true"><span>Auslieferung</span><span>Käufer und Lieferant</span><span>Kategorie</span><span>Lieferstatus</span><span>Preis & Wert</span><span>Status</span><span /></div>}
      {list.map((order) => {
      // v426: Leadmenge einmalig, je Woche, je Monat oder unbegrenzt – bei Woche und Monat zählt der laufende Zeitraum („12 / 50 diese Woche“)
      const amountState = orderProgress(order); const delivered = order.deliveredCount; const unlimited = amountState.mode === "unbegrenzt"; const periodic = amountState.mode === "tag" || amountState.mode === "woche" || amountState.mode === "monat"; const statusChoice = orderStatusChoice(order.status);
      const completion = amountState.share ?? 0;
      const categoryIds = Array.isArray(order.categoryIds) ? order.categoryIds.filter((id): id is number => typeof id === "number") : [order.categoryId];
      const orderCategories = categories.filter((category) => categoryIds.includes(category.id)); const categoryText = orderCategories.map((category) => category.name).join(" · ") || "Keine Kategorie";
      const chainCount = chains.data?.filter((chain) => chain.orderId === order.id).length ?? 0;
      const routes = orderRoutes((chains.data ?? []).filter((chain) => chain.orderId === order.id), categoryIds); const categoryLabel = (id: number) => categories.find((category) => category.id === id)?.name ?? "Kategorie";
      const value = Number(order.unitPrice) * delivered; /* geliefert – daneben der Wert der ganzen Bestellung (bei unbegrenzt gibt es keinen) */ const orderValue = amountState.mode === "einmalig" && amountState.amount ? Number(order.unitPrice) * amountState.amount : null; /* je Tag / Woche / Monat (und je Kategorie mit einer Kategorie ohne Grenze) gibt es keinen Gesamtwert */
      const startsLater = order.startsAt && new Date(order.startsAt).getTime() > now; const ended = order.endsAt && new Date(order.endsAt).getTime() < now;
      const interval = "in Echtzeit"; // seit v391 liefert jede Bestellung sofort – das alte Lieferintervall zählt nicht mehr
      const statusSelect = <select aria-label={`Status für ${order.orderNumber}`} className={`order-status-select status-${statusChoice}`} value={statusChoice} title={statusChoice === "aktiv" ? "Aktiv: bekommt Leads" : statusChoice === "pausiert" ? "Inaktiv: bekommt keine Leads" : undefined} disabled={updateStatus.isPending} onChange={(event) => updateStatus.mutate({ id: order.id, status: event.target.value as "aktiv" | "pausiert" })}><option value="aktiv">Aktiv</option><option value="pausiert">Inaktiv</option>{statusChoice === "erfüllt" && <option value="erfüllt" disabled>Erfüllt</option>}{statusChoice === "storniert" && <option value="storniert" disabled>Storniert</option>}</select>;
      const remove = async () => { if (await confirmAction(`Auslieferung ${order.orderNumber} wirklich löschen? Zugehörige Lieferketten, Auslieferungsdaten und Auslieferungseinstellungen werden entfernt. Bereits zugeordnete Leads bleiben erhalten, werden aber von dieser Auslieferung gelöst.`)) deleteOrder.mutate({ orderId: order.id }); };
      const flag = startsLater ? <em className="order-flag is-later" title="Bis dahin bekommt die Auslieferung keine Leads"><CalendarClock aria-hidden="true" />startet am {shortDate(order.startsAt!)}</em> : ended ? <em className="order-flag is-ended" title="Die Auslieferung bekommt keine Leads mehr">endete am {shortDate(order.endsAt!)}</em> : null;
      // v422: statt des gestreiften Balkens der Verlauf der letzten 14 Tage – der Punkt rechts ist heute.
      // v423 (Wunsch vom 02.12.: „0 in 14 Tagen ist unnötig – schreib da die gesamte Menge rein, die wir ausliefern“): oben rechts die Gesamtmenge
      // der Bestellung – „Menge unbegrenzt“ steht nur dort; unten „Noch keine Lieferung“, solange über die Bestellung nichts ankam.
      const recentDaily = Array.isArray(order.recentDaily) ? order.recentDaily : [];
      const live = statusChoice === "aktiv" && !startsLater && !ended;
      // v428: Mengen je Kategorie – ohne Summe (eine Kategorie ohne Grenze) steht „je Kategorie“ statt Prozent; darunter je Kategorie „WP 80/100“
      const stateLine = <span className="order-progress-line"><b>{number(unlimited ? delivered : amountState.counted)}</b>{unlimited ? <span>geliefert</span> : amountState.amount !== null ? <span>/ {number(amountState.amount)} {periodic ? amountState.scope : "geliefert"}</span> : <span>{periodic ? amountState.scope : "geliefert"}</span>}<em>{unlimited ? "Menge unbegrenzt" : amountState.share !== null ? `${completion} %` : "je Kategorie"}</em></span>;
      const stateBar = unlimited ? <OrderPulse values={recentDaily} live={live} /> : amountState.share === null ? null : <span className="order-bar" role="progressbar" aria-label={`${completion} % geliefert`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={completion}><i style={{ width: `${completion}%` }} /></span>;
      const perCategory = amountState.categories.length ? <span className="order-progress-cats">{amountState.categories.map((item) => { const category = categories.find((row) => row.id === item.categoryId); const name = category?.name ?? "Kategorie"; return <span key={item.categoryId} className={item.reached ? "is-full" : ""} title={`${name}: ${item.counted.toLocaleString("de-DE")} ${item.amount !== null ? `von ${item.amount.toLocaleString("de-DE")}` : "– ohne Grenze"} ${amountState.scope || "insgesamt"}`}>{category?.shortcode || name} <b>{number(item.counted)}</b>{item.amount !== null ? `/${number(item.amount)}` : ""}</span>; })}</span> : null;
      // v427: Ist die Wochen- oder Monatsmenge voll, steht kurz „Voll – weiter ab Montag, 07.12.“ da (der ganze Satz wurde abgeschnitten) – beim Drüberfahren der ganze Satz
      const stateFoot = <span className={`order-progress-foot ${periodic && amountState.reached ? "is-paused" : ""}`} title={periodic ? amountState.foot : undefined}>{unlimited ? (delivered ? `Lieferung ${interval}` : `Noch keine Lieferung · ${interval}`) : periodic && amountState.reached ? amountState.label : `${amountState.foot} · ${interval}`}</span>;
      // v550: Kommt die Menge ganz aus dem Kontingent im Dashboard, steht dessen Stand da – „37 / 100 diese Woche“ (mehrere Kontingente: je Kontingent)
      const dash = (order as { dashboardQuota?: OrderDashboardQuota | null }).dashboardQuota ?? null;
      const dashTitle = dash ? `Leadmenge aus dem Kontingent im Dashboard (${dash.who}) – es gilt für alle Auslieferungen an ${dash.who} zusammen.` : undefined;
      const dashInner = dash?.allCovered ? (() => {
        const rules = dash.rules; const one = rules.length === 1 ? rules[0] : null; const waiting = rules.reduce((sum, rule) => sum + rule.waiting, 0); const full = rules.find((rule) => rule.full);
        const share = one ? Math.min(100, Math.round((one.used / Math.max(1, one.amount)) * 100)) : null;
        const label = (rule: OrderDashboardQuota["rules"][number]) => rule.categoryIds?.length ? rule.categoryIds.map((id) => categories.find((category) => category.id === id)?.shortcode || categories.find((category) => category.id === id)?.name || "Kategorie").join("+") : "Alle";
        // v568 (Bild vom 28.12., 16:40: „hier soll ein Ladebalken kommen wie bei Wärmekraft, auch für die anderen Leads“): mehrere Kontingente – je Kontingent
        // eine Zeile mit Balken („PV ▬▬ 78/900“, „WP+KOMBI ▬ 7/100“) statt nur der Zahlen; ein Kontingent wie bisher mit großem Balken
        const periods = Array.from(new Set(rules.map((rule) => rule.period))); const samePeriod = periods.length === 1 ? quotaPeriod(periods[0]).now : null;
        const partOf = (rule: OrderDashboardQuota["rules"][number]) => Math.min(100, Math.round((rule.used / Math.max(1, rule.amount)) * 100));
        return <>
          {one ? <span className="order-progress-line"><b>{number(one.used)}</b><span>/ {number(one.amount)} {quotaPeriod(one.period).now}</span><em>{share} %</em></span> : null}
          {one && share !== null ? <span className="order-bar" role="progressbar" aria-label={`${share} % des Kontingents`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><i style={{ width: `${share}%` }} /></span> : null}
          {one ? null : <span className="order-quota-rows">{rules.map((rule, index) => { const part = partOf(rule); return <span key={index} className={`order-quota-row ${rule.full ? "is-full" : ""}`} title={`${label(rule)}: ${rule.used.toLocaleString("de-DE")} von ${rule.amount.toLocaleString("de-DE")} ${quotaPeriod(rule.period).now} – ${part} %`}><b className="oq-name">{label(rule)}</b><span className="order-bar is-mini" role="progressbar" aria-label={`${label(rule)}: ${part} % des Kontingents`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={part}><i style={{ width: `${part}%` }} /></span><span className="oq-num"><b>{number(rule.used)}</b>/{number(rule.amount)}{samePeriod ? "" : ` ${quotaPeriod(rule.period).now}`}</span></span>; })}</span>}
          <span className={`order-progress-foot ${full ? "is-paused" : ""}`}>{full ? `Voll – weiter ${full.resume}` : `Menge aus dem Dashboard${!one && samePeriod ? ` · ${samePeriod}` : ""}`}{waiting ? ` · ${number(waiting)} ${waiting === 1 ? "wartet" : "warten"}` : ""}</span>
        </>; })() : null;
      const dashProgress = dashInner ? <div className="order-progress order-card-progress is-dashboard" title={dashTitle}>{dashInner}</div> : null;
      const progress = dashProgress ?? <div className={`order-progress order-card-progress ${unlimited ? "is-unlimited" : ""}`}>{stateLine}{stateBar}{stateFoot}{perCategory}</div>;
      if (view === "kacheln") { const short = routeShort(routes); const title = order.name || order.orderNumber;
        return <article key={order.id} className={`order-card is-${statusChoice}`}>
          <a className="order-card-main" href={orderEditLink(order.id)} aria-label={`${title} bearbeiten`}>
            <span className={`order-card-mono${buyerPicture(order) ? " has-picture" : ""}`} aria-hidden="true"><AvatarContent avatarUrl={buyerPicture(order)} initials={nameInitials(order.buyerName)} /></span>
            <span className="order-card-title"><b title={title}>{title}</b><small title={order.buyerName}>{order.buyerName}</small><small className="order-card-supplier" title={`Lieferant: ${order.supplierText}`}>{order.supplierText}</small></span>
            <code className="order-card-id">{order.orderNumber}</code>
          </a>
          <div className="order-card-tags">{orderCategories.length ? orderCategories.map((category) => <b key={category.id} className="order-cat" style={tint(categoryColor(category))} title={category.name}>{category.shortcode || category.name.slice(0, 3).toUpperCase()}</b>) : <em className="order-none">Keine Kategorie</em>}{flag}</div>
          {progress}
          <dl className="order-card-facts">
            <div><dt>Preis</dt><dd><b>{formatMoney(Number(order.unitPrice))}</b> je Lead</dd></div>
            <div><dt>Wert</dt><dd title={orderValue !== null ? "Wert der gelieferten Leads von dem der ganzen Auslieferung" : "Wert der gelieferten Leads"}>{formatMoney(value)}{orderValue !== null && <> von {formatMoney(orderValue)}</>}</dd></div>
            <div className="is-route"><dt>Lieferkette</dt><dd title={short.title}><a className="order-card-route" href={orderChainLink(order.id)}>{short.text}</a></dd></div>
          </dl>
          <footer className="order-card-foot">{statusSelect}<div className="order-card-actions"><Button size="sm" variant="ghost" className="order-edit" asChild><a href={orderEditLink(order.id)}><Pencil /> Bearbeiten</a></Button><Button size="sm" variant="ghost" className="order-delete" aria-label={`Auslieferung ${order.orderNumber} löschen`} title="Löschen" disabled={deleteOrder.isPending} onClick={remove}><Trash2 /></Button></div></footer>
        </article>; }
      return <article key={order.id} className={`order-stream-row is-${statusChoice}`}>
        <div className="order-stream-identity"><strong title={order.name || order.orderNumber}>{order.name || order.orderNumber}</strong><span className="order-stream-meta"><code>{order.orderNumber}</code>{startsLater ? <em className="order-flag is-later" title="Bis dahin bekommt die Auslieferung keine Leads"><CalendarClock aria-hidden="true" />startet am {shortDate(order.startsAt!)}</em> : ended ? <em className="order-flag is-ended" title="Die Auslieferung bekommt keine Leads mehr">endete am {shortDate(order.endsAt!)}</em> : null}{chainCount > 0 && <span className="order-chain" title={`${chainCount} ${chainCount === 1 ? "Lieferkette" : "Lieferketten"}`}><Route aria-hidden="true" />{chainCount}</span>}</span></div>
        <div className="order-stream-metric order-party order-buyer"><i className={`order-avatar${buyerPicture(order) ? " has-picture" : ""}`} aria-hidden="true"><AvatarContent avatarUrl={buyerPicture(order)} initials={nameInitials(order.buyerName)} /></i><span className="order-buyer-text"><small>Käufer</small><b title={order.buyerName}>{order.buyerName}</b><span className="order-supplier" title={`Lieferant: ${order.supplierText}`}>{order.supplierText}</span></span></div>
        <div className="order-stream-metric order-cats"><small>Kategorie</small><span className="order-cat-list" title={categoryText}>{orderCategories.length ? orderCategories.map((category) => <b key={category.id} className="order-cat" style={tint(categoryColor(category))}>{category.shortcode || category.name.slice(0, 3).toUpperCase()}</b>) : <em className="order-none">Keine Kategorie</em>}</span></div>
        {dashInner ? <div className="order-stream-metric order-progress is-dashboard" title={dashTitle}><small>Lieferstatus</small>{dashInner}</div> : <div className={`order-stream-metric order-progress ${unlimited ? "is-unlimited" : ""}`}><small>Lieferstatus</small>{stateLine}{stateBar}{stateFoot}{perCategory}</div>}
        <div className="order-stream-metric order-money"><small>Preis & Wert</small><b>{formatMoney(Number(order.unitPrice))}<span> je Lead</span></b><span title={orderValue !== null ? "Wert der gelieferten Leads von dem der ganzen Auslieferung" : "Wert der gelieferten Leads"}>Wert {formatMoney(value)}{orderValue !== null && <> von {formatMoney(orderValue)}</>}</span></div>
        {statusSelect}
        <div className="order-stream-actions"><Button size="sm" variant="ghost" className="order-edit" asChild><a href={orderEditLink(order.id)}><Pencil /> Bearbeiten</a></Button><Button size="sm" variant="ghost" className="order-delete" aria-label={`Auslieferung ${order.orderNumber} löschen`} title="Löschen" disabled={deleteOrder.isPending} onClick={remove}><Trash2 /></Button></div>
        {chains.data && <OrderRouteStrip orderId={order.id} routes={routes} categoryLabel={categoryLabel} several={categoryIds.length > 1} />}
      </article>; })}</div>
    {!orders.isLoading && !orders.data?.length && <div className="order-empty">Noch keine Auslieferungen vorhanden. Lege die erste Auslieferung an – die Kennzahlen landen danach direkt hier.</div>}
  </section>;
}
