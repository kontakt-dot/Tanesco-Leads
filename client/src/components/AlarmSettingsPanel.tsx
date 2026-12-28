import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { trpc } from "@/lib/trpc";
import { openInApp } from "@/lib/navigate";
import { BellRing, Cable, CheckCircle2, PhoneOff, RefreshCw, Save, Send, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ALARM_DAY_NAMES, ALARM_DIALER_NOTE, ALARM_EVENT_LABEL, ALARM_HOW_TEXT, ALARM_INTERFACE_TEXT, ALARM_KI_TEXT, ALARM_MINUTES, ALARM_PHONE_TEXT, alarmClock, alarmDialerText,
  alarmSettingsProblem, alarmStamp, alarmWhereText, readAlarmSettings, type AlarmDialer, type AlarmKind, type AlarmOpen, type AlarmView,
} from "../../../shared/alarm";

/**
 * v564 – Einstellungen → Alarm (Wunsch vom 26.12., 16:30: „Alarm aufs Handy oder per E-Mail, wenn etwas stockt“).
 * Oben der Stand (offene Alarme oder „Alles in Ordnung“), Testalarm und „Jetzt prüfen“; darunter die Einstellungen und der Verlauf.
 */
type Form = { on: boolean; recipients: string; dialer: AlarmDialer; interfaces: boolean; ki: boolean };
const formOf = (view: AlarmView | null | undefined): Form => {
  const settings = view?.settings ?? readAlarmSettings(null);
  return { on: settings.on, recipients: settings.recipients.join(", "), dialer: { ...settings.dialer, days: [...settings.dialer.days] }, interfaces: settings.interfaces.on, ki: settings.ki.on };
};
const KIND_ICON: Record<AlarmKind, typeof PhoneOff> = { dialer: PhoneOff, schnittstelle: Cable, ki: Sparkles };
/** Uhrzeiten zur Auswahl: jede halbe Stunde (24 Stunden), „bis“ auch 23:59 – ein gespeicherter anderer Wert bleibt wählbar */
const HALF_HOURS = Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`);
const timeChoices = (value: string, extra: string[] = []) => Array.from(new Set([...HALF_HOURS, ...extra, value])).sort();
const today = (at: string) => new Date(at).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" }) === new Date().toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" });
const when = (at: string) => (today(at) ? `heute ${alarmClock(at)} Uhr` : `${alarmStamp(at)} Uhr`);

function Box({ title, hint, className = "", children }: { title: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`st-card ${className}`.trim()}><h3 className="fx-h is-sub">{title}</h3>{hint ? <p className="st-hint">{hint}</p> : null}{children}</section>;
}

function OpenAlarm({ item }: { item: AlarmOpen }) {
  const Icon = KIND_ICON[item.kind] ?? BellRing;
  return <li className={`al-open-item is-${item.kind}`}>
    <Icon className="al-open-icon" aria-hidden="true" />
    <div className="al-open-text">
      <b>{item.title}</b>
      <span>{item.detail}</span>
      <small>Seit {when(item.since)}{item.remindedAt ? ` · zuletzt erinnert ${when(item.remindedAt)}` : ""}</small>
      <span className="al-open-todo">Was tun: {item.todo}</span>
    </div>
    <Button type="button" size="sm" variant="outline" onClick={() => openInApp(item.path)}>Ansehen</Button>
  </li>;
}

export default function AlarmSettingsPanel() {
  const utils = trpc.useUtils();
  const query = trpc.leadops.alarmSettings.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const view = query.data ?? null;
  const saved = useMemo(() => formOf(view), [view]);
  const [form, setForm] = useState<Form>(saved);
  useEffect(() => { setForm(saved); }, [saved]);
  const put = (view: AlarmView | null) => utils.leadops.alarmSettings.setData(undefined, view);
  const save = trpc.leadops.saveAlarmSettings.useMutation({ onSuccess: (next) => { put(next); toast.success("Alarm wurde gespeichert."); }, onError: (error) => toast.error(error.message) });
  const test = trpc.leadops.sendTestAlarm.useMutation({
    // v565: jede Adresse bekommt ihre eigene E-Mail – ging sie nicht an alle, steht da, an wen nicht
    onSuccess: (result) => { void utils.leadops.alarmSettings.invalidate(); const missed = (result as { missed?: string[] }).missed ?? []; const reached = result.to.filter((to) => !missed.includes(to)); if (result.mailed && missed.length) toast.warning(`Testalarm an ${reached.join(", ")} gesendet. ${result.note ?? `Nicht zugestellt an ${missed.join(", ")}.`}`); else if (result.mailed) toast.success(`Testalarm an ${result.to.join(", ")} gesendet – und in der Glocke.`); else toast.warning(`Nur in der Glocke: ${result.note ?? "keine E-Mail."}`); },
    onError: (error) => toast.error(error.message),
  });
  const check = trpc.leadops.runAlarmCheck.useMutation({
    onSuccess: (result) => { put(result.view); toast.success(result.view.open.length ? `Geprüft: ${result.view.open.length} ${result.view.open.length === 1 ? "Alarm ist" : "Alarme sind"} offen.` : "Geprüft: Alles in Ordnung."); },
    onError: (error) => toast.error(error.message),
  });
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));
  const setDialer = (patch: Partial<AlarmDialer>) => setForm((current) => ({ ...current, dialer: { ...current.dialer, ...patch } }));
  const toggleDay = (day: number) => setDialer({ days: form.dialer.days.includes(day) ? form.dialer.days.filter((value) => value !== day) : [...form.dialer.days, day].sort((a, b) => a - b) });
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const problem = alarmSettingsProblem({ ...readAlarmSettings(null), dialer: form.dialer });
  const submit = () => { if (problem) return void toast.error(problem); save.mutate({ on: form.on, recipients: form.recipients, dialer: form.dialer, interfaces: { on: form.interfaces }, ki: { on: form.ki } }); };

  if (query.isLoading) return <p className="st-hint">Alarm wird geladen …</p>;
  if (query.error) return <p className="st-issue" role="alert">{query.error.message}</p>;
  if (!view) return <p className="st-hint">Den Alarm stellen Inhaber und Admins ein.</p>;
  const owner = view.ownerEmail;

  return <div className="st-stack al">
    <Box title="Stand jetzt" className="al-now">
      {!view.settings.on ? <p className="al-state is-off"><BellRing aria-hidden="true" /> Der Alarm ist ausgeschaltet.</p>
        : view.open.length ? <ul className="al-open" aria-label="Offene Alarme">{view.open.map((item) => <OpenAlarm key={item.key} item={item} />)}</ul>
          : <p className="al-state is-ok"><CheckCircle2 aria-hidden="true" /> Alles in Ordnung – nichts stockt.</p>}
      <p className="st-hint al-checked">{view.checkedAt ? `Zuletzt geprüft ${when(view.checkedAt)}. ` : "Noch nicht geprüft. "}{ALARM_HOW_TEXT}</p>
      <p className="al-where">{alarmWhereText(view.targets)} {view.targets.length ? ALARM_PHONE_TEXT : null}</p>
      {!view.mail.ready && view.mail.note ? <p className="al-warn" role="note">{view.mail.note} <button type="button" className="al-link" onClick={() => openInApp("/?page=Einstellungen&setting=E-Mail-Versand")}>E-Mail-Versand öffnen</button></p> : null}
      <div className="al-actions">
        <Button type="button" variant="outline" disabled={check.isPending || !view.settings.on} onClick={() => check.mutate()}><RefreshCw aria-hidden="true" /> {check.isPending ? "Prüft …" : "Jetzt prüfen"}</Button>
        <Button type="button" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}><Send aria-hidden="true" /> {test.isPending ? "Sendet …" : "Testalarm senden"}</Button>
      </div>
    </Box>

    <Box title="Einstellungen" className="al-settings">
      <ul className="st-switches">
        <li><label htmlFor="al-on"><b>Alarm an</b><small>Aus: Es wird nichts geprüft und nichts verschickt. Offene Alarme enden ohne E-Mail.</small></label><Switch id="al-on" checked={form.on} onCheckedChange={(checked) => set("on", checked)} aria-label="Alarm an" /></li>
      </ul>
      <label className="rd-field al-recipients"><span>E-Mail-Adressen für den Alarm</span>
        <input className="fx-field" type="text" inputMode="email" value={form.recipients} onChange={(event) => set("recipients", event.target.value)} placeholder={owner ? `leer = an den Inhaber (${owner})` : "z. B. alarm@firma.de"} maxLength={1000} aria-describedby="al-recipients-hint" />
      </label>
      <p className="st-hint" id="al-recipients-hint">Bis zu 5 Adressen, getrennt mit Komma. Leer: an den Inhaber{owner ? ` (${owner})` : ""}.</p>

      <div className="al-block">
        <ul className="st-switches"><li><label htmlFor="al-dialer"><b>Dialer: keine Gespräche</b><small>{alarmDialerText(form.dialer)}</small></label><Switch id="al-dialer" checked={form.dialer.on} onCheckedChange={(checked) => setDialer({ on: checked })} aria-label="Dialer-Alarm an" /></li></ul>
        {form.dialer.on ? <div className="al-dialer">
          <div className="rd-field"><span>Callcenter-Tage</span>
            <div className="al-days" role="group" aria-label="Callcenter-Tage">{ALARM_DAY_NAMES.map((name, index) => { const day = index + 1; const on = form.dialer.days.includes(day); return <button key={name} type="button" className="al-day" aria-pressed={on} onClick={() => toggleDay(day)}>{name}</button>; })}</div>
          </div>
          <div className="al-times">
            <label className="rd-field"><span>von</span><select className="fx-field al-from" value={form.dialer.from} onChange={(event) => setDialer({ from: event.target.value })} aria-label="Callcenter von">{timeChoices(form.dialer.from).map((time) => <option key={time} value={time}>{time} Uhr</option>)}</select></label>
            <label className="rd-field"><span>bis</span><select className="fx-field al-to" value={form.dialer.to} onChange={(event) => setDialer({ to: event.target.value })} aria-label="Callcenter bis">{timeChoices(form.dialer.to, ["23:59"]).map((time) => <option key={time} value={time}>{time} Uhr</option>)}</select></label>
            <label className="rd-field"><span>Alarm nach</span><select className="fx-field al-minutes" value={form.dialer.minutes} onChange={(event) => setDialer({ minutes: Number(event.target.value) })} aria-label="Alarm nach so vielen Minuten ohne Gespräch">{ALARM_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{minutes} Minuten</option>)}</select></label>
          </div>
          <p className="st-hint">{ALARM_DIALER_NOTE} {view.lastDialerCallAt ? `Letztes Gespräch vom Dialer: ${when(view.lastDialerCallAt)}.` : "Bisher kam kein Gespräch vom Dialer."}</p>
        </div> : null}
      </div>
      <ul className="st-switches al-block">
        <li><label htmlFor="al-interfaces"><b>Schnittstelle: Käufer lehnt alles ab</b><small>{ALARM_INTERFACE_TEXT}</small></label><Switch id="al-interfaces" checked={form.interfaces} onCheckedChange={(checked) => set("interfaces", checked)} aria-label="Schnittstellen-Alarm an" /></li>
        <li><label htmlFor="al-ki"><b>KI: kann nicht bewerten</b><small>{ALARM_KI_TEXT}</small></label><Switch id="al-ki" checked={form.ki} onCheckedChange={(checked) => set("ki", checked)} aria-label="KI-Alarm an" /></li>
      </ul>
      {problem && form.dialer.on ? <p className="st-issue" role="alert">{problem}</p> : null}
      <div className="st-foot"><span>{dirty ? "Es gibt ungespeicherte Änderungen." : "Alles gespeichert."}</span><Button type="button" className="flux-button" onClick={submit} disabled={!dirty || save.isPending}><Save aria-hidden="true" /> {save.isPending ? "Speichert …" : "Änderungen speichern"}</Button></div>
    </Box>

    <Box title="Verlauf" hint="Die letzten 30 Meldungen – neueste oben." className="al-log">
      {view.log.length ? <ol className="al-log-list">{view.log.map((entry, index) => <li key={`${entry.at}-${entry.key}-${index}`} className={`is-${entry.event}`}>
        <span className="al-log-when">{when(entry.at)}</span>
        <span className="al-log-event">{ALARM_EVENT_LABEL[entry.event]}</span>
        <span className="al-log-title">{entry.title}</span>
        <small className="al-log-mail">{entry.event === "beendet" ? entry.note ?? "ohne E-Mail" : entry.mailed ? (entry.note ?? "E-Mail gesendet") : `Keine E-Mail: ${entry.note ?? "Versand fehlgeschlagen"}`}</small>
      </li>)}</ol> : <p className="st-hint al-empty">Noch kein Alarm. Mit „Testalarm senden“ siehst du, wie er aussieht.</p>}
    </Box>
  </div>;
}
