import { useEffect, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import { ArrowRight, CalendarClock, Layers3, PackagePlus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/lib/trpc";
import { KOMBI_CATEGORY, KOMBI_MAX_WAIT_DAYS, KOMBI_WAIT_DAYS, kombiWhen } from "../../../shared/kombi-leads";

/**
 * v538 – Kombi-Leads (PV + Wärmepumpe) unter Lead-Kategorien (Wunsch vom 22.12., 09:00): einrichten, ein- und ausschalten, Wartezeit – und auf einen
 * Blick, wie viele es gibt, wie viele warten und wann der nächste rausgeht. Fehlt die Auslieferung für Kombi-Leads, steht ein Hinweis mit Knopf da.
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
  const hasOutlet = outlets.orders.length > 0 || outlets.chains > 0;
  const buyers = Array.from(new Set(outlets.orders.map((row) => row.buyerName))).join(", ");
  const waitNumber = Math.round(Number(wait));
  const waitChanged = Number.isFinite(waitNumber) && waitNumber >= 1 && waitNumber <= KOMBI_MAX_WAIT_DAYS && waitNumber !== settings.waitDays;
  const saveWait = () => { if (waitChanged) save.mutate({ waitDays: waitNumber }, { onSuccess: () => toast.success(`Neue Kombi-Leads warten jetzt ${waitNumber} ${waitNumber === 1 ? "Tag" : "Tage"}.`) }); };

  return <section className={`kb is-set${settings.enabled ? "" : " is-paused"}`} style={style} aria-label="Kombi-Leads">
    <span className="kb-mark" aria-hidden="true">{emoji}</span>
    <div className="kb-text">
      <div className="kb-head">
        <strong>{data.category.name} <small>(PV + Wärmepumpe)</small></strong>
        <span className={`kb-state${settings.enabled ? " is-on" : ""}`}><i aria-hidden="true" />{settings.enabled ? "an" : "pausiert"}</span>
      </div>
      <p className="kb-how">Aus {sources}: Will der Kunde auch eine Wärmepumpe, entsteht ein Kombi-Lead. Er geht <label className="kb-wait"><input type="number" min={1} max={KOMBI_MAX_WAIT_DAYS} inputMode="numeric" aria-label="Wartezeit in Tagen" value={wait} onChange={(event) => setWait(event.target.value)} onBlur={saveWait} onKeyDown={(event) => { if (event.key === "Enter") saveWait(); }} /> Tage</label> nach dem PV-Lead raus.{settings.since && settings.enabled ? ` Seit ${sinceText(settings.since)} Uhr.` : ""}</p>
      <ul className="kb-facts" aria-label="Kombi-Leads in Zahlen">
        <li><b>{count(counts.total)}</b> angelegt</li>
        <li><b>{count(counts.waiting)}</b> warten{counts.next ? <span className="kb-next"><CalendarClock aria-hidden="true" />nächster {kombiWhen(counts.next)} Uhr</span> : null}</li>
        {counts.due > 0 && <li className="is-warn"><b>{count(counts.due)}</b> fällig</li>}
        <li><b>{count(counts.out)}</b> ausgeliefert</li>
        {counts.stopped > 0 && <li><b>{count(counts.stopped)}</b> gehen nicht raus</li>}
      </ul>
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
