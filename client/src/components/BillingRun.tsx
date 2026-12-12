import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { AlertTriangle, CalendarDays, CalendarRange, FilePlus2, Loader2, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { berlinMidnight, berlinParts, euro, monthLabel, monthPeriod, TAX_MODE_LABEL } from "../../../shared/invoices";

/**
 * Abrechnungslauf (Version 393): Monat wählen → je Kunde, was in diesem Zeitraum geliefert und noch nicht abgerechnet ist (je Lead-Kategorie und
 * Preis), dazu Gutschriften für Leads, die früher berechnet und inzwischen reklamiert wurden. Angehakte Kunden bekommen einen Rechnungsentwurf.
 */
const PAYMENT: Record<string, string> = { standard: "Standard", vorkasse: "Guthaben", auf_rechnung: "Auf Rechnung", gesperrt: "Gesperrt", karte_pro_lead: "Karte je Lead", sepa_pro_lead: "SEPA je Lead" };
const dateInput = (value: Date) => { const { year, month, day } = berlinParts(value); return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`; };

export default function BillingRun({ onCreated }: { onCreated: () => void }) {
  const utils = trpc.useUtils();
  const now = new Date(); const today = berlinParts(now);
  const months = useMemo(() => Array.from({ length: 6 }, (_, index) => { const date = new Date(Date.UTC(today.year, today.month - 1 - index, 15)); const { year, month } = berlinParts(date); return { key: `${year}-${month}`, label: monthLabel(date), period: monthPeriod(year, month), current: index === 0 }; }), [today.year, today.month]);
  const [choice, setChoice] = useState(months[1].key); // Standard: der letzte abgeschlossene Monat
  const [custom, setCustom] = useState({ from: dateInput(months[1].period.start), to: dateInput(months[1].period.end) });
  const [single, setSingle] = useState(() => dateInput(new Date(now.getTime() - 86_400_000))); // v495: „Einzelner Tag“ – startet mit gestern (ein abgeschlossener Tag)
  const period = useMemo(() => { if (choice === "tag") { const [y, m, d] = single.split("-").map(Number); return y ? { start: berlinMidnight(y, m, d), end: new Date(berlinMidnight(y, m, d + 1).getTime() - 1) } : months[1].period; } if (choice !== "frei") return months.find((month) => month.key === choice)!.period; const [fy, fm, fd] = custom.from.split("-").map(Number); const [ty, tm, td] = custom.to.split("-").map(Number); return fy && ty ? { start: berlinMidnight(fy, fm, fd), end: new Date(berlinMidnight(ty, tm, td + 1).getTime() - 1) } : months[1].period; }, [choice, custom, single, months]);
  const preview = trpc.leadops.billingPreview.useQuery({ start: period.start, end: period.end }, { retry: false });
  const [selected, setSelected] = useState<Set<number>>(new Set());
  useEffect(() => { if (preview.data) setSelected(new Set(preview.data.rows.filter((row) => !row.inactive && row.paymentMode !== "gesperrt").map((row) => row.membershipId))); }, [preview.data]);
  const run = trpc.leadops.runBilling.useMutation({ onError: (error) => toast.error(error.message) });
  const rows = preview.data?.rows ?? [];
  const chosen = rows.filter((row) => selected.has(row.membershipId));
  const sum = (pick: (row: (typeof rows)[number]) => number) => Math.round(chosen.reduce((total, row) => total + pick(row), 0) * 100) / 100;
  const toggle = (id: number) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const all = rows.length > 0 && chosen.length === rows.length;
  const create = async () => { const result = await run.mutateAsync({ start: period.start, end: period.end, membershipIds: chosen.map((row) => row.membershipId) }).catch(() => null); if (!result) return; toast.success(result.created === 1 ? "1 Rechnungsentwurf angelegt." : `${result.created} Rechnungsentwürfe angelegt.`); await Promise.all([utils.leadops.invoiceOverview.invalidate(), utils.leadops.billingPreview.invalidate()]); onCreated(); };

  return <section className="surface-panel em-log iv-run" aria-label="Abrechnungslauf">
    <div className="em-log-head"><div><h2>Abrechnungslauf</h2><p>Macht aus den gelieferten, noch nicht abgerechneten Leads eines Zeitraums je Kunde einen Rechnungsentwurf. Jeder Lead wird nur einmal berechnet. Shop-Buchungen, die wöchentlich oder alle 2 Wochen zahlen, rechnet die Software selbst ab – sie stehen hier nicht.</p></div></div>
    <div className="iv-run-months" role="group" aria-label="Zeitraum">{months.map((month) => <button key={month.key} type="button" aria-pressed={choice === month.key} className={choice === month.key ? "is-on" : ""} onClick={() => setChoice(month.key)}>{month.label}{month.current && <small>läuft noch</small>}</button>)}<button type="button" aria-pressed={choice === "tag"} className={choice === "tag" ? "is-on" : ""} onClick={() => setChoice("tag")}><CalendarDays aria-hidden="true" />Einzelner Tag</button><button type="button" aria-pressed={choice === "frei"} className={choice === "frei" ? "is-on" : ""} onClick={() => setChoice("frei")}><CalendarRange aria-hidden="true" />Eigener Zeitraum</button></div>
    {choice === "tag" && <div className="iv-run-custom"><label>Tag<input className="fx-field" type="date" aria-label="Einzelner Tag" value={single} onChange={(event) => setSingle(event.target.value)} /></label></div>}
    {choice === "frei" && <div className="iv-run-custom"><label>von<input className="fx-field" type="date" value={custom.from} onChange={(event) => setCustom({ ...custom, from: event.target.value })} /></label><label>bis<input className="fx-field" type="date" value={custom.to} onChange={(event) => setCustom({ ...custom, to: event.target.value })} /></label></div>}
    {preview.isLoading ? <p className="em-loading"><Loader2 className="inline h-4 w-4 animate-spin" /> Lieferungen werden zusammengezählt …</p> : preview.error ? <p className="em-loading is-bad">{preview.error.message}</p> : !rows.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><Wallet /></span><b>Nichts abzurechnen</b><p>Im Zeitraum {preview.data?.period.label} gibt es keine gelieferten Leads, die noch nicht auf einer Rechnung stehen.</p></div> : <>
      <div className="overflow-x-auto"><table className="em-table iv-table iv-run-table"><thead><tr><th className="iv-check"><input type="checkbox" aria-label="Alle Kunden auswählen" checked={all} onChange={() => setSelected(all ? new Set() : new Set(rows.map((row) => row.membershipId)))} /></th><th>Kunde</th><th>Zahlungsart</th><th className="iv-num">Leads</th><th className="iv-num">Gutschriften</th><th className="iv-num">Netto</th><th className="iv-num">Brutto</th><th>Hinweis</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.membershipId} className={selected.has(row.membershipId) ? "is-picked" : ""} onClick={() => toggle(row.membershipId)}>
          <td className="iv-check"><input type="checkbox" aria-label={`${row.name} abrechnen`} checked={selected.has(row.membershipId)} onChange={() => toggle(row.membershipId)} onClick={(event) => event.stopPropagation()} /></td>
          <td><span className="em-who-text"><b>{row.name}</b><small>{row.email ?? row.person ?? ""}</small></span></td>
          <td><span className="iv-chip">{PAYMENT[row.paymentMode] ?? row.paymentMode}</span></td>
          <td className="iv-num">{row.leads}</td><td className="iv-num">{row.credits ? `−${row.credits}` : "–"}</td>
          <td className="iv-num"><b>{euro(row.net)}</b></td><td className="iv-num">{euro(row.gross)}</td>
          <td className="iv-run-note">{!row.hasAddress && <span className="iv-warn"><AlertTriangle aria-hidden="true" />Anschrift fehlt</span>}{row.taxMode !== "standard" && <span>{TAX_MODE_LABEL[row.taxMode]}</span>}{row.prepaid && <span>bei Lieferung bezahlt – wird gleich als bezahlt geführt</span>}{row.inactive && <span>Zugang deaktiviert</span>}</td>
        </tr>)}</tbody></table></div>
      <div className="iv-run-foot"><span><b>{chosen.length}</b> von {rows.length} Kunden · {sum((row) => row.leads)} Leads · <b>{euro(sum((row) => row.net))}</b> netto · {euro(sum((row) => row.gross))} brutto</span><Button className="flux-button" disabled={!chosen.length || run.isPending} onClick={() => void create()}>{run.isPending ? <Loader2 className="animate-spin" /> : <FilePlus2 />} {chosen.length === 1 ? "1 Entwurf anlegen" : `${chosen.length} Entwürfe anlegen`}</Button></div>
      <p className="iv-hint iv-run-hint">Die Entwürfe prüfst du in Ruhe und schreibst sie dann fest – erst dann bekommen sie ihre Nummer. Wird ein Entwurf gelöscht, lassen sich seine Leads wieder abrechnen.</p>
    </>}
  </section>;
}
