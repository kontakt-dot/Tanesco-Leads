import { Button } from "@/components/ui/button";
import { ControllingDownload } from "./ControllingDownload"; // v571
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { Ban, Check, ExternalLink, Gauge, Send, Shuffle, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { isBuyerAccount, memberLabel } from "../../../shared/member-label";
import type { QuotaFullOverview } from "../../../shared/quota-full";

/**
 * v560 – API Controlling → Reiter „Kontingent voll“ (Wunsch vom 26.12., 16:23: „… eine extra Anzeige für diese volles-Kontingent-Operation, damit ich es von da aus
 * perfekt steuern kann“). Je Kunde: sein Kontingent im Dashboard und die Leads, die darauf warten (wann sie nachgeliefert werden, bis wann) – liegen gebliebene
 * oben. Steuern: jetzt ausliefern (auch über das Kontingent hinaus), an einen anderen Kunden, Kontingent im Dashboard ändern, nicht mehr ausliefern.
 */
type Result = { publicId: string; name: string; ok: boolean; message: string };
const count = (value: number) => value.toLocaleString("de-DE");
const day = (value: string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });

export function QuotaFullPanel() {
  const utils = trpc.useUtils();
  const list = trpc.leadops.quotaFullOverview.useQuery(undefined, { retry: false, refetchInterval: 60_000, placeholderData: (previous) => previous });
  const members = trpc.leadops.listMembers.useQuery(undefined, { retry: false });
  const [state, setState] = useState<"" | "wartet" | "liegt">(""); const [selected, setSelected] = useState<string[]>([]); const [results, setResults] = useState<Result[] | null>(null); const [other, setOther] = useState("");
  const refresh = () => { void utils.leadops.quotaFullOverview.invalidate(); void utils.leadops.notDeliveredLeads.invalidate(); void utils.leadops.leadsOverview.invalidate(); void utils.leadops.listLeadsPaged.invalidate(); void utils.leadops.partnerReport.invalidate(); };
  const act = trpc.leadops.quotaFullAction.useMutation({
    onSuccess: (result) => { refresh(); setResults(result.results); setSelected([]);
      if (!result.failed) toast.success(result.done === 1 ? `${result.results[0].name}: ${result.results[0].message}` : `${count(result.done)} Leads erledigt.`);
      else if (!result.done) toast.error(result.results.length === 1 ? `Nicht erledigt: ${result.results[0].message}` : `Keiner der ${count(result.results.length)} Leads – die Gründe stehen über der Liste.`);
      else toast.message(`${count(result.done)} erledigt, ${count(result.failed)} nicht – die Gründe stehen über der Liste.`); },
    onError: (error) => toast.error(error.message) });
  const data = list.data as QuotaFullOverview | undefined; const groups = data?.groups ?? [];
  const allIds = useMemo(() => groups.flatMap((group) => group.leads.map((lead) => lead.publicId)), [groups]);
  useEffect(() => { setSelected((current) => { const next = current.filter((id) => allIds.includes(id)); return next.length === current.length ? current : next; }); }, [allIds]);
  const shown = groups.map((group) => ({ ...group, leads: group.leads.filter((lead) => !state || lead.state === state) })).filter((group) => group.leads.length);
  const buyers = (members.data ?? []).filter((member) => isBuyerAccount(member as never) && (member as { status?: string }).status === "aktiv") as Array<{ userId: number }>;
  const toggle = (publicId: string) => setSelected((current) => (current.includes(publicId) ? current.filter((id) => id !== publicId) : [...current, publicId]));
  const now = async (publicIds: string[], who: string) => { if (await confirmAction(`${publicIds.length === 1 ? "Diesen Lead" : `Diese ${count(publicIds.length)} Leads`} jetzt an ${who} ausliefern – auch wenn das Kontingent voll ist?`, { confirmLabel: "Jetzt ausliefern" })) act.mutate({ publicIds, action: "jetzt" }); };
  const stop = async (publicIds: string[]) => { if (await confirmAction(`${publicIds.length === 1 ? "Diesen Lead" : `Diese ${count(publicIds.length)} Leads`} nicht mehr nachliefern? ${publicIds.length === 1 ? "Er bleibt" : "Sie bleiben"} in ${publicIds.length === 1 ? "seinem" : "ihrem"} Status – ausliefern geht weiter von Hand.`, { confirmLabel: "Nicht mehr ausliefern", danger: true })) act.mutate({ publicIds, action: "stopp" }); };
  const toOther = () => { const buyerUserId = Number(other); if (!buyerUserId) return toast.error("Bitte einen Kunden wählen."); act.mutate({ publicIds: selected, action: "kunde", buyerUserId }); };
  const whoOf = (publicId: string) => groups.find((group) => group.leads.some((lead) => lead.publicId === publicId))?.who ?? "den Kunden";
  const summary = !data ? "Wird geladen …" : !data.total ? "Kein Lead wartet auf ein Kontingent." : `${count(data.waiting)} ${data.waiting === 1 ? "Lead wartet" : "Leads warten"} auf ein Kontingent${data.stopped ? ` · ${count(data.stopped)} ${data.stopped === 1 ? "liegt" : "liegen"} – bitte entscheiden` : ""}.`;
  return <>
    {data && data.total > 0 && <section className="af-tiles ac-kinds" aria-label="Stand">
      <button type="button" className={`af-tile ${!state ? "is-active" : ""}`} aria-pressed={!state} onClick={() => setState("")}><strong>{count(data.total)}</strong><span>Alle</span><small>warten oder liegen</small></button>
      <button type="button" className={`af-tile ${state === "wartet" ? "is-active" : ""} has-items`} aria-pressed={state === "wartet"} onClick={() => setState(state === "wartet" ? "" : "wartet")}><strong>{count(data.waiting)}</strong><span>Warten</span><small>werden nach Plan nachgeliefert</small></button>
      <button type="button" className={`af-tile qf-tile-stopped ${state === "liegt" ? "is-active" : ""} ${data.stopped ? "has-items" : ""}`} aria-pressed={state === "liegt"} onClick={() => setState(state === "liegt" ? "" : "liegt")}><strong>{count(data.stopped)}</strong><span>Liegen</span><small>letzter Tag vorbei – du entscheidest</small></button>
    </section>}
    <section className="af-panel" aria-label="Kontingent voll">
      <header className="af-head"><div><h2>Warten auf ein volles Kontingent</h2><p>{summary} Nachgeliefert wird nach dem Plan der Auslieferung („Nachliefern“) – nie montags, nur soweit das Kontingent im Dashboard Platz hat.</p></div>
        {/* v571: die angezeigten (oder ausgewählten) Leads als Excel oder CSV */}<div className="ac-head-tools"><ControllingDownload area="kontingent" publicIds={selected.length ? selected : shown.flatMap((group) => group.leads.map((lead) => lead.publicId))} total={shown.reduce((sum, group) => sum + group.leads.length, 0)} picked={selected.length} /></div></header>
      {results && <div className="af-results" role="status"><header><strong>Ergebnis</strong><button type="button" aria-label="Ergebnis schließen" onClick={() => setResults(null)}><X /></button></header><ul>{results.map((row) => <li key={row.publicId} className={row.ok ? "is-ok" : "is-bad"}><b>{row.ok ? "Erledigt" : "Nicht erledigt"}</b><span>{row.name}</span><em>{row.message}</em></li>)}</ul></div>}
      {selected.length > 0 && <div className="af-bulk qf-bulk"><span>{count(selected.length)} ausgewählt</span>
        <span className="qf-bulk-actions">
          <Button size="sm" className="flux-button" disabled={act.isPending || selected.length > 50} onClick={() => void now(selected, selected.every((id) => whoOf(id) === whoOf(selected[0])) ? whoOf(selected[0]) : "ihre Kunden")}><Send className="h-4 w-4" /> Jetzt ausliefern</Button>
          <span className="qf-other"><select aria-label="Anderer Kunde" value={other} onChange={(event) => setOther(event.target.value)}><option value="">Anderer Kunde …</option>{buyers.map((member) => <option key={member.userId} value={member.userId}>{memberLabel(member as never)}</option>)}</select><Button size="sm" variant="outline" disabled={act.isPending || !other || selected.length > 50} onClick={toOther}><Shuffle className="h-4 w-4" /> An diesen Kunden</Button></span>
          <Button size="sm" variant="outline" disabled={act.isPending || selected.length > 50} onClick={() => void stop(selected)}><Ban className="h-4 w-4" /> Nicht mehr ausliefern</Button>
          {selected.length > 50 && <small>Höchstens 50 auf einmal.</small>}
        </span></div>}
      {list.error ? <p className="af-empty is-error">{list.error.message}</p> : !data ? <p className="af-empty">Wird geladen …</p> : !shown.length ? <div className="af-clear"><Check aria-hidden="true" /><strong>{data.total ? "Kein Lead passt zu dieser Auswahl." : "Kein Kontingent hält gerade Leads zurück."}</strong><p>{data.total ? "Auswahl oben ändern, um die anderen zu sehen." : "Ist ein Kontingent im Dashboard voll, stehen die wartenden Leads hier – mit dem Tag, an dem sie nachgeliefert werden."}</p></div>
        : shown.map((group) => <section key={group.buyerUserId} className="qf-group" aria-label={`Kunde: ${group.who}`}>
          <header className="qf-group-head"><div><h3><Gauge aria-hidden="true" /> {group.who}</h3><p>{group.waiting ? `${count(group.waiting)} ${group.waiting === 1 ? "wartet" : "warten"}` : ""}{group.waiting && group.stopped ? " · " : ""}{group.stopped ? `${count(group.stopped)} ${group.stopped === 1 ? "liegt" : "liegen"}` : ""}</p></div>
            <ul className="qf-rules">{group.rules.length ? group.rules.map((rule, index) => <li key={index} className={rule.full ? "is-full" : ""}>{rule.text}{rule.full ? <b> · voll</b> : null}</li>) : <li>kein Kontingent mehr eingestellt</li>}</ul>
            <a className="af-link" href="/?page=Dashboard&tab=statistik">Kontingent im Dashboard ändern <ExternalLink aria-hidden="true" /></a></header>
          <ul className="ac-list">{group.leads.map((lead) => <li key={lead.publicId} className={`ac-row qf-row is-${lead.state}`}>
            <input type="checkbox" className="ac-check" aria-label={`${lead.name} auswählen`} checked={selected.includes(lead.publicId)} onChange={() => toggle(lead.publicId)} />
            <div className="ac-main">
              <div className="ac-top"><a className="ac-name" href={`/?page=Leads&lead=${encodeURIComponent(lead.publicId)}`}>{lead.name}</a><span className="ac-meta">{lead.publicId} · {lead.categoryName}</span><span className="ac-age" title={`Eingegangen am ${day(lead.createdAt)}`}>wartet seit {day(lead.since)}</span></div>
              <p className="ac-why"><span className={`ac-kind qf-state is-${lead.state}`}>{lead.state === "liegt" ? "Liegt" : "Wartet"}</span><b>{lead.state === "liegt" ? `Bis ${lead.deadline} kein Platz – bitte entscheiden` : `Geht ${lead.when}`}</b></p>
              <p className="ac-detail">{lead.state === "liegt" ? lead.when : `Spätestens ${lead.deadline}`} · Plan: {lead.plan}{lead.order ? ` (Auslieferung „${lead.order.label}“)` : " (voreingestellt)"}</p>
            </div>
            <div className="ac-actions"><Button size="sm" variant="outline" disabled={act.isPending} onClick={() => void now([lead.publicId], group.who)}><Send className="h-4 w-4" /> Jetzt ausliefern</Button><Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => void stop([lead.publicId])}><Ban className="h-4 w-4" /> Nicht mehr ausliefern</Button></div>
          </li>)}</ul>
        </section>)}
    </section>
  </>;
}
