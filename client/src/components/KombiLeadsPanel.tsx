import { useEffect, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { ArrowRight, CalendarClock, CalendarDays, Layers3, PackageCheck, PackagePlus, Plus, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/lib/trpc";
import { KOMBI_CATEGORY, KOMBI_MAX_WAIT_DAYS, KOMBI_PLAN_MAX, KOMBI_WAIT_DAYS, KOMBI_WEEKDAYS, kombiPlanText, kombiWhen, type KombiPlanDay } from "../../../shared/kombi-leads";
import { REFILL_HOUR, refillDaysText, type RefillPlan } from "../../../shared/refill"; // v562

/**
 * v538 – Kombi-Leads (PV + Wärmepumpe) unter Lead-Kategorien (Wunsch vom 22.12., 09:00): einrichten, ein- und ausschalten, Wartezeit – und auf einen
 * Blick, wie viele es gibt, wie viele warten und wann der nächste rausgeht. Fehlt die Auslieferung für Kombi-Leads, steht ein Hinweis mit Knopf da.
 * v552: „Verteilung nach Wochentagen“ (Plan vom 22.12.: Dienstag 40, Mittwoch 40, Donnerstag der Rest) – eingebaut, aber aus, bis man sie einschaltet
 * (Wunsch vom 23.12., 19:40: „ja bau die Verteilung aber noch nicht starten“).
 */
const count = (value: number) => value.toLocaleString("de-DE");
const go = (url: string) => { try { window.history.pushState(null, "", url); window.dispatchEvent(new PopStateEvent("popstate")); } catch { window.location.href = url; } };
const sinceText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

export default function KombiLeadsPanel() {
  const utils = trpc.useUtils();
  const overview = trpc.leadops.kombiOverview.useQuery(undefined, { retry: false, refetchInterval: 120_000 });
  const refresh = () => { void utils.leadops.kombiOverview.invalidate(); void utils.leadops.listCategories.invalidate(); };
  const setup = trpc.leadops.kombiSetup.useMutation({ onSuccess: (result) => { toast.success(result.created ? "Kombi-Leads eingerichtet – die Kategorie „Kombi-Leads“ ist angelegt." : "Kombi-Leads sind eingeschaltet."); refresh(); }, onError: (error) => toast.error(error.message) });
  const save = trpc.leadops.kombiSave.useMutation({ onSuccess: () => refresh(), onError: (error) => toast.error(error.message) });
  const data = overview.data;
  const [wait, setWait] = useState(String(KOMBI_WAIT_DAYS));
  useEffect(() => { if (data?.settings) setWait(String(data.settings.waitDays)); }, [data?.settings?.waitDays]);
  // v552: Tage der Verteilung zum Bearbeiten (Menge als Text – leer = „der Rest“)
  const savedDays = JSON.stringify(data?.settings?.plan?.days ?? []);
  const [days, setDays] = useState<Array<{ weekday: number; amount: string }>>([]);
  useEffect(() => { const list = (data?.settings?.plan?.days ?? []) as KombiPlanDay[]; setDays(list.map((day) => ({ weekday: day.weekday, amount: day.amount === null ? "" : String(day.amount) }))); }, [savedDays]);
  if (!data) return null; // Partner-Zugänge, Laden, Fehler: nichts

  const sources = data.sources.map((row) => row.name).join(", ") || "Photovoltaik";
  const style = { "--kb": data.category?.color || KOMBI_CATEGORY.color } as CSSProperties;
  const emoji = data.category?.emoji || KOMBI_CATEGORY.emoji;

  if (!data.category) return <section className="kb" style={style} aria-label="Kombi-Leads">
    <span className="kb-mark" aria-hidden="true">{emoji}</span>
    <div className="kb-text">
      <strong>Kombi-Leads (PV + Wärmepumpe)</strong>
      <p>Will ein Photovoltaik-Kunde zusätzlich eine Wärmepumpe, legt die Software eine Kopie als Kombi-Lead an. Sie wartet {KOMBI_WAIT_DAYS} Tage und geht dann über eine eigene Auslieferung raus. Der PV-Lead läuft ganz normal weiter.</p>
    </div>
    <Button className="flux-button kb-go" disabled={setup.isPending} onClick={() => setup.mutate()}><Layers3 aria-hidden="true" /> Kombi-Leads einrichten</Button>
  </section>;

  const { settings, counts, outlets } = data;
  // v562: Auslieferungen, die Kombi-Leads mitliefern (Haken „Kombi-Leads mitliefern“ im Kasten „Nachliefern“) – dann gelten deren Tage und Mengen
  const withOrders = (data as { withOrders?: Array<{ orderId: number; orderNumber: string; name: string; buyerName: string; plan: RefillPlan }> }).withOrders ?? [];
  const leading = withOrders[0] ?? null;
  const hasOutlet = outlets.orders.length > 0 || outlets.chains > 0;
  const buyers = Array.from(new Set(outlets.orders.map((row) => row.buyerName))).join(", ");
  const waitNumber = Math.round(Number(wait));
  const waitChanged = Number.isFinite(waitNumber) && waitNumber >= 1 && waitNumber <= KOMBI_MAX_WAIT_DAYS && waitNumber !== settings.waitDays;
  const saveWait = () => { if (waitChanged) save.mutate({ waitDays: waitNumber }, { onSuccess: () => toast.success(`Neue Kombi-Leads warten jetzt ${waitNumber} ${waitNumber === 1 ? "Tag" : "Tage"}.`) }); };
  // v552: Verteilung nach Wochentagen
  const plan = settings.plan;
  const draft: KombiPlanDay[] = days.map((day) => ({ weekday: day.weekday, amount: day.amount.trim() === "" ? null : Math.round(Number(day.amount)) })).sort((a, b) => a.weekday - b.weekday);
  const invalid = !draft.length || draft.some((day) => day.amount !== null && !(Number.isFinite(day.amount) && day.amount >= 1 && day.amount <= KOMBI_PLAN_MAX));
  const planChanged = JSON.stringify(draft) !== JSON.stringify(plan.days);
  const hasRest = draft.some((day) => day.amount === null);
  const setDay = (index: number, change: Partial<{ weekday: number; amount: string }>) => setDays((list) => list.map((item, position) => (position === index ? { ...item, ...change } : item)));
  const addDay = () => { const free = [1, 2, 3, 4, 5, 6, 7].find((weekday) => !days.some((day) => day.weekday === weekday)); if (free) setDays((list) => [...list, { weekday: free, amount: "" }]); };
  const savePlan = () => { if (!invalid && planChanged) save.mutate({ plan: { days: draft } }, { onSuccess: () => toast.success(`Verteilung gespeichert: ${kombiPlanText({ days: draft })}.`) }); };
  const togglePlan = (enabled: boolean) => save.mutate({ plan: { enabled, ...(planChanged && !invalid ? { days: draft } : {}) } }, { onSuccess: () => toast.success(enabled ? `Verteilung an: ${kombiPlanText({ days: planChanged && !invalid ? draft : plan.days })} – je ab 8 Uhr, der älteste zuerst.` : "Verteilung aus: Kombi-Leads gehen wieder nach der Wartezeit raus.") });

  return <section className={`kb is-set${settings.enabled ? "" : " is-paused"}`} style={style} aria-label="Kombi-Leads">
    <span className="kb-mark" aria-hidden="true">{emoji}</span>
    <div className="kb-text">
      <div className="kb-head">
        <strong>{data.category.name} <small>(PV + Wärmepumpe)</small></strong>
        <span className={`kb-state${settings.enabled ? " is-on" : ""}`}><i aria-hidden="true" />{settings.enabled ? "an" : "pausiert"}</span>
      </div>
      {plan.enabled
        ? <p className="kb-how">Aus {sources}: Will der Kunde auch eine Wärmepumpe, entsteht ein Kombi-Lead. Er geht nach der Verteilung unten raus.{settings.since && settings.enabled ? ` Seit ${sinceText(settings.since)} Uhr.` : ""}</p>
        : <p className="kb-how">Aus {sources}: Will der Kunde auch eine Wärmepumpe, entsteht ein Kombi-Lead. Er geht <label className="kb-wait"><input type="number" min={1} max={KOMBI_MAX_WAIT_DAYS} inputMode="numeric" aria-label="Wartezeit in Tagen" value={wait} onChange={(event) => setWait(event.target.value)} onBlur={saveWait} onKeyDown={(event) => { if (event.key === "Enter") saveWait(); }} /> Tage</label> nach dem PV-Lead raus.{settings.since && settings.enabled ? ` Seit ${sinceText(settings.since)} Uhr.` : ""}</p>}
      <ul className="kb-facts" aria-label="Kombi-Leads in Zahlen">
        <li><b>{count(counts.total)}</b> angelegt</li>
        <li><b>{count(counts.waiting)}</b> warten{counts.next ? <span className="kb-next"><CalendarClock aria-hidden="true" />nächster {kombiWhen(counts.next)} Uhr</span> : null}</li>
        {counts.due > 0 && <li className="is-warn"><b>{count(counts.due)}</b> fällig</li>}
        <li><b>{count(counts.out)}</b> ausgeliefert</li>
        {counts.stopped > 0 && <li><b>{count(counts.stopped)}</b> gehen nicht raus</li>}
      </ul>
      {leading ? <div className="kb-with" role="note"><PackageCheck aria-hidden="true" /><p><strong>Mitgeliefert mit der Auslieferung „{leading.name}“ ({leading.buyerName}){withOrders.length > 1 ? ` und ${withOrders.length - 1} ${withOrders.length === 2 ? "weiteren Auslieferung" : "weiteren Auslieferungen"}` : ""}</strong><span>{leading.plan.on ? `Tage und Mengen stehen dort unter „Nachliefern“: ${refillDaysText(leading.plan)}, je ab ${REFILL_HOUR} Uhr – in der Woche nach dem PV-Lead.` : `Nachliefern ist dort aus – Kombi-Leads gehen nach der Wartezeit (${settings.waitDays} ${settings.waitDays === 1 ? "Tag" : "Tage"}) raus.`} Sie gehen als Wärmepumpe an den Käufer. Die Verteilung hier gilt dann nicht.</span></p><Button size="sm" variant="outline" onClick={() => go("/?page=Bestellungen")}>Zur Auslieferung <ArrowRight aria-hidden="true" /></Button></div> : null}
      <div className={`kb-plan${plan.enabled ? " is-on" : ""}${leading ? " is-replaced" : ""}`} role="group" aria-label="Verteilung nach Wochentagen">
        <div className="kb-plan-head">
          <CalendarDays aria-hidden="true" />
          <strong>Verteilung nach Wochentagen</strong>
          <span className={`kb-state${plan.enabled ? " is-on" : ""}`}><i aria-hidden="true" />{plan.enabled ? "an" : "aus"}</span>
          <label className="kb-switch kb-plan-switch"><Switch checked={plan.enabled} disabled={save.isPending || (!plan.enabled && invalid)} onCheckedChange={togglePlan} aria-label="Verteilung nach Wochentagen" /><span>{plan.enabled ? "an" : "einschalten"}</span></label>
        </div>
        <p>{plan.enabled
          ? "Die Kombi-Leads einer Woche gehen in der Woche darauf raus – je ab 8 Uhr, der älteste zuerst. Ist ein Tag voll, gehen die übrigen am nächsten Tag der Verteilung. Die Wartezeit in Tagen gilt dann nicht."
          : "Noch aus – Kombi-Leads gehen wie oben nach der Wartezeit raus. Eingeschaltet gehen die Kombi-Leads einer Woche in der Woche darauf raus – je ab 8 Uhr, der älteste zuerst."}</p>
        <ul className="kb-plan-days">
          {days.map((day, index) => <li key={index}>
            <select className="kb-plan-day" value={day.weekday} aria-label={`Wochentag ${index + 1}`} onChange={(event) => setDay(index, { weekday: Number(event.target.value) })}>
              {KOMBI_WEEKDAYS.map((name, position) => <option key={name} value={position + 1} disabled={days.some((other, otherIndex) => otherIndex !== index && other.weekday === position + 1)}>{name}</option>)}
            </select>
            <input className="kb-plan-amount" type="number" min={1} max={KOMBI_PLAN_MAX} inputMode="numeric" placeholder="der Rest" aria-label={`Kombi-Leads am ${KOMBI_WEEKDAYS[day.weekday - 1]} – leer = der Rest`} value={day.amount} onChange={(event) => setDay(index, { amount: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") savePlan(); }} />
            <span className="kb-plan-unit">{day.amount.trim() ? "Leads" : ""}</span>
            <button type="button" className="kb-plan-remove" aria-label={`${KOMBI_WEEKDAYS[day.weekday - 1]} entfernen`} disabled={days.length <= 1} onClick={() => setDays((list) => list.filter((_, position) => position !== index))}><X aria-hidden="true" /></button>
          </li>)}
        </ul>
        <div className="kb-plan-actions">
          <Button size="sm" variant="outline" disabled={days.length >= 7} onClick={addDay}><Plus aria-hidden="true" /> Tag</Button>
          {planChanged ? <Button size="sm" className="flux-button" disabled={invalid || save.isPending} onClick={savePlan}>Verteilung speichern</Button> : null}
          <small>Leeres Feld = „der Rest“: An diesem Tag gehen alle übrigen raus.{hasRest ? "" : " Ohne „der Rest“ warten Kombi-Leads, die nicht mehr passen, auf die nächste Woche."}</small>
        </div>
      </div>
      {hasOutlet
        ? <p className="kb-outlet">Geht an: <b>{buyers || `${count(outlets.chains)} ${outlets.chains === 1 ? "Lieferkette" : "Lieferketten"}`}</b></p>
        : <p className="kb-warn" role="status"><TriangleAlert aria-hidden="true" /><span>Es gibt noch keine Auslieferung für Kombi-Leads. Fällige Kombi-Leads warten, bis es eine gibt. Lege unter „Auslieferung“ eine neue an und wähle die Kategorie „{data.category.name}“.</span></p>}
    </div>
    <div className="kb-side">
      <label className="kb-switch"><Switch checked={settings.enabled} disabled={save.isPending} onCheckedChange={(enabled) => save.mutate({ enabled }, { onSuccess: () => toast.success(enabled ? "Kombi-Leads sind an – ab jetzt, nichts rückwirkend." : "Kombi-Leads pausiert: Es entstehen keine neuen. Wartende gehen an ihrem Tag trotzdem raus.") })} aria-label="Kombi-Leads anlegen" /><span>Kombi-Leads anlegen</span></label>
      <Button size="sm" variant="outline" onClick={() => go(`/?page=Leads&kategorie=${data.category!.id}`)}>Kombi-Leads ansehen <ArrowRight aria-hidden="true" /></Button>
      {!hasOutlet && <Button size="sm" className="flux-button" onClick={() => go("/?page=Bestellungen")}><PackagePlus aria-hidden="true" /> Auslieferung anlegen</Button>}
    </div>
  </section>;
}
