import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { CalendarDays, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useId, useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { isDay } from "../../../shared/partner-report";
import {
  MAX_WEEK_NOTE, WEEK_DAYS, WEEK_TEXT, cleanWeekInput, isoWeek, parseEuro, revenuePeriodText, weekBefore, weekDayLabel, weekMoney, weekRateText, weekStatsText, weekWindow,
  type PartnerWeekEntry, type PartnerWeekStats,
} from "../../../shared/partner-week";

/**
 * v541 – Wochenstand aus dem Meeting mit WattFox (Wunsch vom 22.12., 09:21: „… bei Plattformen, bei WattFox brauche ich ein Tracking-Feld … wo ich selber
 * reinschreiben kann aus einem wöchentlichen Meeting … CPL … pro Lead für Photovoltaik oder Wärmepumpe … wie viel Umsatz … die Dublettenquote … automatisch“).
 * Oben das letzte Meeting: CPL Photovoltaik, CPL Wärmepumpe, Umsatz (von Hand, mit dem Wert vom Meeting davor) und die Dublettenquote (rechnet die Software:
 * 7 Tage bis zum Meeting). Darunter „Frühere Meetings“ – Woche für Woche. Eintragen, ändern und löschen dürfen Inhaber und Admins.
 * v543 (Wünsche vom 22.12., 15:12/15:16: „… bei WattFox soll man einstellen können, in welchem Zeitraum der Umsatz entstanden ist“ – „bei Aroundhome … genau so
 * übernehmen“): `revenuePeriod` – Zeitraum des Umsatzes von–bis (vorgewählt die 7 Tage bis zum Meeting); auf der Karte von Aroundhome derselbe Wochenstand ohne Zeitraum.
 * v589 (Wunsch vom 31.12., 21:57: „… nicht die Notiz, sondern generell der Wochenstand aus dem Meeting mit Around Home. Dieser ganze Bereich soll eingeklappt sein“ –
 * 21:55 „auch mobil“): der ganze Wochenstand ist zu – nur die Überschrift mit dem Tag des Meetings. Ein Klick darauf (`pr-week-toggle`) klappt Werte, Notiz,
 * frühere Meetings und die Knöpfe auf und wieder zu. Die Notiz steht darin wieder direkt (wie bis Version 586, ohne eigenen Bereich zum Aufklappen).
 */
type Draft = { id: number | null; meetingDate: string; cplPv: string; cplWp: string; revenue: string; note: string; /** v543 */ revenueFrom: string; revenueTo: string; periodTouched: boolean };
/** Wert fürs Eingabefeld: ganze Euro ohne Komma („55“, „12.400“), sonst mit zwei Stellen („42,50“) */
const typed = (value: number | null) => (value === null ? "" : value.toLocaleString("de-DE", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }));
const sinceText = (day: string, today: string) => {
  const days = Math.round((new Date(`${today}T12:00:00Z`).getTime() - new Date(`${day}T12:00:00Z`).getTime()) / 86_400_000);
  return days <= 0 ? "heute" : days === 1 ? "gestern" : `vor ${days} Tagen`;
};

function WeekValue({ label, value, hint, auto }: { label: string; value: string; hint?: string | null; auto?: boolean }) {
  return <div className={`pr-week-value${auto ? " is-auto" : ""}`}><span>{label}{auto && <em><Sparkles aria-hidden="true" /> automatisch</em>}</span><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>;
}

function WeekForm({ accountId, who, draft, today, entries, current, busy, revenuePeriod, onChange, onSave, onCancel, onDelete }: {
  accountId: number; who: string; draft: Draft; today: string; entries: PartnerWeekEntry[]; current: PartnerWeekStats; busy: boolean; revenuePeriod: boolean;
  onChange: (next: Draft) => void; onSave: () => void; onCancel: () => void; onDelete?: () => void;
}) {
  const [asked, setAsked] = useState(false); const [error, setError] = useState<string | null>(null);
  const own = draft.id ? entries.find((entry) => entry.id === draft.id) : undefined;
  const validDay = isDay(draft.meetingDate) && draft.meetingDate <= today;
  const preview = trpc.leadops.partnerWeekPreview.useQuery({ accountId, date: draft.meetingDate }, { enabled: validDay && draft.meetingDate !== today && draft.meetingDate !== own?.meetingDate, retry: false });
  const stats = !validDay ? null : draft.meetingDate === today ? current : own && draft.meetingDate === own.meetingDate ? own.stats : preview.data ?? null;
  const sameDay = entries.find((entry) => entry.meetingDate === draft.meetingDate && entry.id !== draft.id);
  const set = (key: "meetingDate" | "cplPv" | "cplWp" | "revenue" | "note" | "revenueFrom" | "revenueTo") => (event: ChangeEvent<HTMLInputElement>) => {
    setError(null); const value = event.target.value;
    // v543: Solange der Zeitraum des Umsatzes nicht von Hand geändert wurde, folgt er dem Tag des Meetings (die 7 Tage bis dahin)
    if (key === "meetingDate" && revenuePeriod && !draft.periodTouched && isDay(value)) { const window = weekWindow(value); onChange({ ...draft, meetingDate: value, revenueFrom: window.from, revenueTo: window.to }); return; }
    onChange({ ...draft, [key]: value, ...(key === "revenueFrom" || key === "revenueTo" ? { periodTouched: true } : {}) });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const check = cleanWeekInput({ accountId, meetingDate: draft.meetingDate, cplPv: parseEuro(draft.cplPv), cplWp: parseEuro(draft.cplWp), revenue: parseEuro(draft.revenue), note: draft.note, ...(revenuePeriod ? { revenueFrom: draft.revenueFrom, revenueTo: draft.revenueTo } : {}) }, today);
    if (!check.ok) { setError(check.error); return; }
    if (draft.id && sameDay) { setError(WEEK_TEXT.sameDayEdit); return; }
    onSave();
  };
  return <form className="pr-week-form" aria-label={draft.id ? "Wochenstand ändern" : "Wochenstand eintragen"} onSubmit={submit} noValidate>
    <div className="pr-week-fields">
      <label className="is-day">Tag des Meetings<input type="date" className="pr-week-input" max={today} value={draft.meetingDate} onChange={set("meetingDate")} aria-label="Tag des Meetings" /></label>
      <label>CPL Photovoltaik<span>€ je Lead</span><input className="pr-week-input" inputMode="decimal" autoFocus placeholder="z. B. 42,50" value={draft.cplPv} onChange={set("cplPv")} aria-label="CPL Photovoltaik in Euro je Lead" /></label>
      <label>CPL Wärmepumpe<span>€ je Lead</span><input className="pr-week-input" inputMode="decimal" placeholder="z. B. 55,00" value={draft.cplWp} onChange={set("cplWp")} aria-label="CPL Wärmepumpe in Euro je Lead" /></label>
      <label>Umsatz<span>€</span><input className="pr-week-input" inputMode="decimal" placeholder="z. B. 12.400" value={draft.revenue} onChange={set("revenue")} aria-label="Umsatz in Euro" /></label>
      {/* v543: in welchem Zeitraum der Umsatz entstanden ist – vorgewählt die 7 Tage bis zum Meeting */}
      {revenuePeriod && <div className="pr-week-period-field" role="group" aria-label="Zeitraum des Umsatzes"><span className="pr-week-field-label">Zeitraum des Umsatzes<span>von – bis</span></span><div className="pr-week-range"><input type="date" className="pr-week-input" value={draft.revenueFrom} onChange={set("revenueFrom")} aria-label="Umsatz von" /><span aria-hidden="true">–</span><input type="date" className="pr-week-input" value={draft.revenueTo} onChange={set("revenueTo")} aria-label="Umsatz bis" /></div></div>}
      <label className="is-note">Notiz<span>freiwillig</span><input className="pr-week-input" maxLength={MAX_WEEK_NOTE} placeholder="z. B. was im Meeting besprochen wurde" value={draft.note} onChange={set("note")} aria-label="Notiz zum Meeting" /></label>
    </div>
    <p className="pr-week-auto"><Sparkles aria-hidden="true" /><span>Dublettenquote (automatisch): <b>{weekRateText(stats)}</b>{" – "}{validDay ? weekStatsText(stats, who, `bis zum ${weekDayLabel(draft.meetingDate)}`) : WEEK_TEXT.badDay}</span></p>
    {sameDay && !draft.id ? <p className="pr-week-warn" role="status">{WEEK_TEXT.sameDay}</p> : null}
    {error ? <p className="pr-week-error" role="alert">{error}</p> : null}
    <div className="pr-week-buttons">
      <Button type="submit" className="flux-button" disabled={busy}>{busy ? "Speichert …" : "Speichern"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Abbrechen</Button>
      {onDelete && (asked ? <span className="pr-week-ask">Wirklich löschen?<button type="button" className="pr-week-remove" disabled={busy} onClick={onDelete}>Ja, löschen</button><button type="button" className="pr-week-keep" onClick={() => setAsked(false)}>Nein</button></span>
        : <button type="button" className="pr-week-remove" disabled={busy} onClick={() => setAsked(true)}><Trash2 aria-hidden="true" /> Wochenstand löschen</button>)}
    </div>
  </form>;
}

export function PartnerWeekly({ accountId, who, revenuePeriod = false }: { accountId: number; who: string; /** v543: Zeitraum des Umsatzes (WattFox) */ revenuePeriod?: boolean }) {
  const utils = trpc.useUtils();
  const weeks = trpc.leadops.partnerWeeks.useQuery({ accountId }, { retry: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false); const bodyId = useId(); // v589: zu, bis man auf die Überschrift klickt
  const done =(message: string) => { toast.success(message); setDraft(null); void utils.leadops.partnerWeeks.invalidate(); };
  const save = trpc.leadops.savePartnerWeek.useMutation({ onSuccess: (result) => done(result.replaced ? WEEK_TEXT.replaced : WEEK_TEXT.saved), onError: (error) => toast.error(error.message) });
  const remove = trpc.leadops.deletePartnerWeek.useMutation({ onSuccess: () => done(WEEK_TEXT.deleted), onError: (error) => toast.error(error.message) });
  if (weeks.error) return null; // z. B. ohne Recht – die Karte bleibt, wie sie ist
  const data = weeks.data; if (!data) return <section className="pr-week is-loading" aria-label={WEEK_TEXT.title(who)}><p className="pr-week-intro">Wochenstand wird geladen …</p></section>;
  const { entries, today, current, canEdit } = data; const latest = entries[0]; const before = entries[1];
  const startNew = () => { const window = weekWindow(today); setOpen(true); setDraft({ id: null, meetingDate: today, cplPv: typed(latest?.cplPv ?? null), cplWp: typed(latest?.cplWp ?? null), revenue: "", note: "", revenueFrom: revenuePeriod ? window.from : "", revenueTo: revenuePeriod ? window.to : "", periodTouched: false }); };
  // v543: ein Eintrag ohne Zeitraum (von vorher) bekommt beim Ändern die 7 Tage bis zu seinem Meeting vorgeschlagen
  const startEdit = (entry: PartnerWeekEntry) => { const window = weekWindow(entry.meetingDate); setOpen(true); setDraft({ id: entry.id, meetingDate: entry.meetingDate, cplPv: typed(entry.cplPv), cplWp: typed(entry.cplWp), revenue: typed(entry.revenue), note: entry.note ?? "", revenueFrom: revenuePeriod ? entry.revenueFrom ?? window.from : "", revenueTo: revenuePeriod ? entry.revenueTo ?? window.to : "", periodTouched: Boolean(entry.revenueFrom) }); };
  const busy = save.isPending || remove.isPending;
  const form = draft ? <WeekForm accountId={accountId} who={who} draft={draft} today={today} entries={entries} current={current} busy={busy} revenuePeriod={revenuePeriod} onChange={setDraft} onCancel={() => setDraft(null)}
    onSave={() => save.mutate({ id: draft.id, accountId, meetingDate: draft.meetingDate, cplPv: parseEuro(draft.cplPv), cplWp: parseEuro(draft.cplWp), revenue: parseEuro(draft.revenue), note: draft.note.trim() || null, ...(revenuePeriod ? { revenueFrom: draft.revenueFrom || null, revenueTo: draft.revenueTo || null } : {}) })}
    onDelete={draft.id ? () => remove.mutate({ id: draft.id! }) : undefined} /> : null;

  // v589: die Überschrift klappt den ganzen Wochenstand auf und zu – zu, bis man klickt (auch am Handy, auch ohne Wochenstand)
  const head = (meeting: string | null) => <h4><button type="button" className="pr-week-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}><CalendarDays aria-hidden="true" /> {WEEK_TEXT.title(who)}{meeting ? <> <span>{meeting}</span></> : null}</button></h4>;

  if (!latest) return <section className={`pr-week is-empty${open ? " is-open" : ""}`} aria-label={WEEK_TEXT.title(who)}>
    <header className="pr-week-head">{head(null)}{canEdit && !draft && <div className="pr-week-actions" hidden={!open}><Button variant="outline" size="sm" onClick={startNew}><Plus aria-hidden="true" /> Wochenstand eintragen</Button></div>}</header>
    <div className="pr-week-body" id={bodyId} hidden={!open}>{form ?? <p className="pr-week-intro"><b>{WEEK_TEXT.none}</b> {WEEK_TEXT.intro(who)} Gerade: <b>{weekRateText(current)}</b> Dubletten ({weekStatsText(current, who, "bis heute")}).</p>}</div>
  </section>;

  return <section className={`pr-week${open ? " is-open" : ""}`} aria-label={WEEK_TEXT.title(who)}>
    <header className="pr-week-head">
      {head(`Meeting am ${weekDayLabel(latest.meetingDate)} · KW ${isoWeek(latest.meetingDate)} · ${sinceText(latest.meetingDate, today)}`)}
      {canEdit && !draft && <div className="pr-week-actions" hidden={!open}><button type="button" className="pr-week-edit" onClick={() => startEdit(latest)}><Pencil aria-hidden="true" /> ändern</button><Button variant="outline" size="sm" onClick={startNew}><Plus aria-hidden="true" /> Neuer Wochenstand</Button></div>}
    </header>
    <div className="pr-week-body" id={bodyId} hidden={!open}>
    {form}
    <div className="pr-week-values">
      <WeekValue label="CPL Photovoltaik" value={weekMoney(latest.cplPv)} hint={weekBefore(latest.cplPv, before?.cplPv) ?? "je Lead"} />
      <WeekValue label="CPL Wärmepumpe" value={weekMoney(latest.cplWp)} hint={weekBefore(latest.cplWp, before?.cplWp) ?? "je Lead"} />
      <WeekValue label="Umsatz" value={weekMoney(latest.revenue)} hint={[revenuePeriod && revenuePeriodText(latest.revenueFrom, latest.revenueTo) ? `entstanden ${revenuePeriodText(latest.revenueFrom, latest.revenueTo)}` : null, weekBefore(latest.revenue, before?.revenue) ?? (revenuePeriod && latest.revenueFrom ? null : "laut Meeting")].filter(Boolean).join(" · ") || null} />
      <WeekValue label="Dublettenquote" auto value={weekRateText(latest.stats)} hint={weekStatsText(latest.stats, who)} />
    </div>
    {/* v587 hatte nur die Notiz zum Aufklappen – gemeint war der ganze Wochenstand (v589), die Notiz steht darin wieder direkt */}
    {latest.note ? <p className="pr-week-note"><b>Notiz:</b> {latest.note}</p> : null}
    {entries.length > 1 && <details className="pr-week-history"><summary><span>Frühere Meetings</span><em>{(entries.length - 1).toLocaleString("de-DE")}</em></summary>
      <ul>{entries.slice(1).map((entry) => <li key={entry.id} className="pr-week-row">
        <span className="pr-week-day"><b>{weekDayLabel(entry.meetingDate)}</b><small>KW {isoWeek(entry.meetingDate)}</small></span>
        <span><small>CPL PV</small><b>{weekMoney(entry.cplPv)}</b></span>
        <span><small>CPL WP</small><b>{weekMoney(entry.cplWp)}</b></span>
        <span><small>Umsatz</small><b>{weekMoney(entry.revenue)}</b>{revenuePeriod && revenuePeriodText(entry.revenueFrom, entry.revenueTo) ? <em className="pr-week-period">{revenuePeriodText(entry.revenueFrom, entry.revenueTo)}</em> : null}</span>
        <span title={weekStatsText(entry.stats, who)}><small>Dubletten</small><b>{weekRateText(entry.stats)}</b></span>
        {canEdit ? <button type="button" className="pr-week-edit" onClick={() => startEdit(entry)} aria-label={`Wochenstand vom ${weekDayLabel(entry.meetingDate)} ändern`}><Pencil aria-hidden="true" /> ändern</button> : <span aria-hidden="true" />}
        {entry.note ? <p className="pr-week-row-note">{entry.note}</p> : null}
      </li>)}</ul>
    </details>}
    <p className="pr-week-foot">Die Dublettenquote zählt die Dubletten von den gesendeten Leads in den {WEEK_DAYS} Tagen bis zum Meeting – wie oben bei „Nicht genommen“.</p>
    </div>
  </section>;
}
