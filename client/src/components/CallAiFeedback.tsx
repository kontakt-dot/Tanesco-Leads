/**
 * v444 – KI-Abweichungen (Wunsch vom 06.12.: „Bau noch eine Notiz-Funktion: Wenn der Agent nicht einig mit der KI ist, schreibt er dazu – damit wir
 * die Fehler sammeln und darauf basierend die Gesprächs-KI optimieren können. Am besten im Einarbeitungsmodus eine Übersicht, eine Datenbank,
 * wo die KI nicht übereinstimmt.“)
 *
 *  - DisagreementBox: Wer anders entscheidet als die KI, sagt, woran sie falsch lag (Grund), und schreibt kurz, warum. In der Einarbeitung Pflicht.
 *  - CallAiNotes: die Notizen zu einem Gespräch (Entscheidung, geänderte Prüffragen, Einspruch des Agenten) – Notiz ergänzen oder ändern.
 *  - AgentObjection: „Siehst du das anders?“ – der Agent zu seinem eigenen Gespräch.
 *  - CallAiDeviations: die Übersicht für Admins – eigener Menüpunkt in „Dialer & Bewertung“: Zahlen, Gründe, Prüffragen, Filter, offen/erledigt,
 *    Herunterladen (CSV und Excel).
 * Regeln und Rechnen: shared/call-ai-feedback.ts. Server: server/call-ai-feedback.ts.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { downloadCsv, downloadXlsx } from "@/lib/table-download";
import { ArrowRight, Check, Download, FileSpreadsheet, MessageSquareWarning, Search, TriangleAlert, Undo2, X } from "lucide-react";
import { AI_CHECK_TEXT, CERTAINTY_TEXT, DIRECTION_TEXT, FEEDBACK_COLUMNS, FEEDBACK_REASONS, KIND_LABEL, NOTE_MIN, agreeButtonText, certaintyOf, directionOf, feedbackTable, isAgainstRule, isAiCheck, isFeedbackReason, reasonLabel, stornoText, valueText, type AiCheck, type CallChoice, type FeedbackKind } from "../../../shared/call-ai-feedback";

type CallData = inferRouterOutputs<AppRouter>["leadops"]["getCall"];
export type CallNote = CallData["aiFeedback"][number];
type Overview = inferRouterOutputs<AppRouter>["leadops"]["callAiFeedbackOverview"];
type OverviewRow = Overview["rows"][number];

const SHORT = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
/** „06.12. · 14:32 Uhr“ (deutsche Zeit) */
export const shortMoment = (value: Date | string | null | undefined) => (value ? `${SHORT.format(new Date(value)).replace(",", " ·")} Uhr` : "");
const tone = (value: string | null | undefined) => (value === "freigegeben" || value === "ja" ? "gruen" : value === "zurueckgewiesen" || value === "nein" ? "rot" : value === "pruefen" || value === "unklar" ? "gelb" : "leer");

/** „KI: Freigeben → Du: Zurückweisen“ */
export function Versus({ ai, human, who = "Mensch", small = false, humanLabel }: { ai: string | null | undefined; human: string | null | undefined; who?: string; small?: boolean; /** v446: so heißt die Wahl am Knopf (z. B. „Freigeben & verkaufen“) */ humanLabel?: string }) {
  return <span className={`ka-versus ${small ? "is-small" : ""}`}>
    <span className={`ka-val is-${tone(ai)}`}>KI: {valueText(ai)}</span>
    <ArrowRight aria-hidden="true" /><span className="sr-only">, anders: </span>
    <span className={`ka-val is-${tone(human)}`}>{who}: {humanLabel ?? valueText(human)}</span>
  </span>;
}

export type Disagreement = { reason: string | null; note: string; /** v513: stimmt der Grund der KI? */ aiCheck?: AiCheck | null };
/** Was fehlt noch (Pflicht in der Einarbeitung): Grund und/oder ein Satz */
export const disagreementMissing = (value: Disagreement, needReason = true) => [needReason && !value.reason ? "Grund wählen" : null, value.note.trim().length < NOTE_MIN ? "kurz schreiben, warum" : null].filter((item): item is string => Boolean(item));

/** Grund (feste Liste, damit sich die Notizen zählen lassen) und ein Satz, warum */
/**
 * v496 (Punkte 10 und 11 der Auswertung vom 11.12.): `suggested` – der Grund aus der Begründung der KI ist vorgewählt und als „Vorschlag“ markiert;
 * bei „Sonstiges“ ein Hinweis, lieber den passenden Grund zu wählen.
 */
export function DisagreementFields({ value, onChange, reasonRequired, noteRequired, suggested = null }: { value: Disagreement; onChange: (next: Disagreement) => void; reasonRequired: boolean; noteRequired: boolean; /** v496 */ suggested?: string | null }) {
  const id = useId();
  return <div className="ka-fields">
    <div className="ka-reasons" role="group" aria-labelledby={`${id}-reason`}>
      <span id={`${id}-reason`} className="ka-label">Woran lag die KI falsch?{reasonRequired ? null : <i> (freiwillig)</i>}</span>
      <div className="ka-chips">{FEEDBACK_REASONS.map((item) => <button key={item.key} type="button" className={`ka-chip ${value.reason === item.key ? "is-on" : ""}`} aria-pressed={value.reason === item.key} onClick={() => onChange({ ...value, reason: value.reason === item.key ? null : item.key })}>{value.reason === item.key ? <Check aria-hidden="true" /> : null}{item.label}{suggested === item.key ? <i className="ka-suggest-tag">Vorschlag</i> : null}</button>)}</div>
      {value.reason === "sonstiges" ? <p className="ka-other-hint">„Sonstiges“ bitte nur, wenn wirklich kein anderer Grund passt – und im Satz genau sagen, woran es lag.</p> : suggested && value.reason === suggested ? <p className="ka-suggest-hint">Vorgeschlagen aus der Begründung der KI – passt er nicht, wähl einen anderen.</p> : null}
    </div>
    <label className="ka-why" htmlFor={`${id}-note`}>
      <span className="ka-label">Warum?{noteRequired ? null : <i> (freiwillig)</i>}</span>
      <textarea id={`${id}-note`} rows={2} maxLength={1000} value={value.note} placeholder="Ein Satz reicht – z. B. „Der Kunde wollte nur Infos, keinen Termin.“" onChange={(event) => onChange({ ...value, note: event.target.value })} />
    </label>
  </div>;
}

/**
 * Unter den Knöpfen „Freigeben, Zur Prüfung, Zurückweisen“, wenn jemand anders entscheidet als die KI:
 *  - Einarbeitung: vorher – Grund und ein Satz sind Pflicht, erst „Zurückweisen“ (usw.) hier speichert die Entscheidung.
 *  - sonst: danach („after“) – die Entscheidung ist schon gespeichert, die Notiz ist freiwillig („Nein danke“ schließt den Kasten).
 */
/**
 * v446 (Frage vom 06.12.: „Wieso ist „Freigeben & verkaufen“ zweimal da?“): Der Knopf im Kasten hieß wie die Wahl in der Reihe darüber – deshalb
 * stand sie zweimal da. Jetzt heißt er „Mit Notiz bestätigen“ (`label`), und oben im Kasten steht die Wahl mit ihrem Namen am Knopf (`humanLabel`).
 */
/**
 * v484 – zwei Regeln für die Prüferin (Auswertung der KI-Abweichungen vom 10.12., Go des Nutzers):
 *  - `warning`: „Aroundhome-Satz vergessen → nicht freigeben, Agent schulen“ – steht da, wenn jemand freigibt, obwohl laut KI der Satz mit „telefonisch“ fehlt.
 *  - `questions`: „Bei einer Abweichung auch die falsche Prüffrage korrigieren“ – die Fragen, bei denen die KI Nein oder unklar sagt (noch nicht von Hand geändert).
 */
/**
 * v513 (Auswertung der KI-Abweichungen vom 14.12., Punkt 10 und Entscheidung B): `aiReason` – der Hauptgrund der KI in Worten, darunter zwei Knöpfe:
 * „Stimmt nicht – war im Gespräch“ (die KI hat sich geirrt) und „Stimmt – trotzdem freigeben“ (bewusst anders entschieden). Fehlt laut KI eine Pflicht
 * (`ruleMissing`: HausKompass oder der Aroundhome-Satz) und es wird freigegeben, ist die Wahl Pflicht – bei „Stimmt“ auch ein Satz, warum.
 */
export function DisagreementBox({ ai, decision, label, humanLabel, training, after = false, busy, initialNote = "", warning = null, questions = [], suggested = null, aiReason = null, ruleMissing = false, onSubmit, onCancel }: { ai: CallChoice; decision: CallChoice; label: string; /** v446: die Wahl, wie sie am Knopf heißt */ humanLabel?: string; training: boolean; /** schon gespeichert – nur noch die freiwillige Notiz */ after?: boolean; busy: boolean; initialNote?: string; /** v484 */ warning?: string | null; /** v484 */ questions?: string[]; /** v496: Grund aus der Begründung der KI (vorgewählt) */ suggested?: string | null; /** v513 */ aiReason?: string | null; /** v513 */ ruleMissing?: boolean; onSubmit: (value: Disagreement | null) => void; onCancel: () => void }) {
  const [value, setValue] = useState<Disagreement>(() => ({ reason: suggested && isFeedbackReason(suggested) ? suggested : null, note: initialNote, aiCheck: null }));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, []);
  // v513 (Entscheidung B): Freigeben, obwohl laut KI eine Pflicht fehlt – erst sagen, ob der Grund stimmt; bei „Stimmt“ kurz begründen
  // v573 (Auswertung vom 28.12., E3): gegen die KI immer ein Klick, ob ihr Grund stimmt – kein Tippen (bis v572 nur, wenn laut KI eine Pflicht fehlte)
  const againstRule = ruleMissing && decision === "freigegeben" && Boolean(aiReason); const mustChoose = Boolean(aiReason) && !after && !value.aiCheck;
  const mustExplain = againstRule && value.aiCheck === "stimmt" && value.note.trim().length < NOTE_MIN;
  const base = training ? disagreementMissing(value) : after ? disagreementMissing(value, false) : [];
  const missing = [...(mustChoose ? ["sagen, ob der Grund der KI stimmt"] : []), ...base, ...(mustExplain && !base.includes("kurz schreiben, warum") ? ["kurz schreiben, warum"] : [])];
  const filled = Boolean(value.reason || value.note.trim() || value.aiCheck);
  const title = after ? "Gespeichert – du hast anders entschieden als die KI" : "Du entscheidest anders als die KI";
  return <div ref={box} className={`ka-box ${after ? "is-after" : ""}`} role="group" aria-label={title} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}>
    <div className="ka-box-head"><MessageSquareWarning aria-hidden="true" /><div><b>{title}</b><Versus ai={ai} human={decision} who="Du" humanLabel={humanLabel} /></div></div>
    {warning ? <p className="ka-warn" role="alert"><TriangleAlert aria-hidden="true" /><span>{warning}</span></p> : null}
    {aiReason ? <AiReasonCheck aiReason={aiReason} decision={decision} value={value.aiCheck ?? null} onChange={(next) => setValue({ ...value, aiCheck: next })} againstRule={againstRule} questions={questions} /> : null}
    {questions.length ? <p className="ka-fix-hint">Lag die KI bei einer Prüffrage falsch? Dann korrigier bitte auch die Prüffrage – {questions.map((item) => `„${item}“`).join(", ")}. So sieht die Auswertung, welche Frage falsch war.</p> : null}
    <DisagreementFields value={value} onChange={setValue} reasonRequired={training} noteRequired={training || after || (againstRule && value.aiCheck === "stimmt")} suggested={suggested} />
    <div className="ka-box-actions">
      <Button size="sm" className="flux-button" disabled={busy || missing.length > 0} onClick={() => onSubmit(filled ? { reason: value.reason, note: value.note.trim(), aiCheck: value.aiCheck ?? null } : null)}>{label}</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{after ? "Nein danke" : "Abbrechen"}</Button>
      <small className={missing.length && !after ? "is-missing" : ""}>{after ? "Magst du kurz sagen, woran die KI falsch lag? Freiwillig – es hilft, sie zu verbessern." : missing.length ? `Noch offen: ${missing.join(" und ")}.${training ? " In der Einarbeitung gehört die Notiz dazu." : ""}` : training ? "Danke – das hilft, die KI zu verbessern." : "Grund und Notiz sind freiwillig – sie helfen, die KI zu verbessern."} Gesammelt wird alles unter „KI-Abweichungen“.</small>
    </div>
  </div>;
}

/**
 * v513: „Stimmt der Grund der KI?“ – der Grund in Worten und zwei Knöpfe. Im Kasten beim Entscheiden und beim Planen einer Freigabe.
 * `againstRule`: Laut KI fehlt eine Pflicht (HausKompass oder der Aroundhome-Satz) und es wird freigegeben – bei „Stimmt“ kommt der Hinweis, kurz zu begründen.
 */
export function AiReasonCheck({ aiReason, decision, value, onChange, againstRule, questions = [] }: { aiReason: string; decision: CallChoice; value: AiCheck | null; onChange: (next: AiCheck | null) => void; againstRule: boolean; questions?: string[] }) {
  const check = (next: AiCheck) => onChange(value === next ? null : next);
  return <div className="ka-check" role="group" aria-label="Stimmt der Grund der KI?">
    <p className="ka-check-reason"><span>Grund der KI</span>{aiReason}</p>
    <div className="ka-check-buttons">
      <button type="button" className={`ka-check-btn is-wrong ${value === "stimmt_nicht" ? "is-on" : ""}`} aria-pressed={value === "stimmt_nicht"} onClick={() => check("stimmt_nicht")}>{value === "stimmt_nicht" ? <Check aria-hidden="true" /> : null}{AI_CHECK_TEXT.stimmt_nicht}</button>
      <button type="button" className={`ka-check-btn is-right ${value === "stimmt" ? "is-on" : ""}`} aria-pressed={value === "stimmt"} onClick={() => check("stimmt")}>{value === "stimmt" ? <Check aria-hidden="true" /> : null}{agreeButtonText(decision)}</button>
    </div>
    {value === "stimmt" && againstRule ? <p className="ka-check-hint is-rule">Gegen die Regel freigegeben – schreib bitte kurz, warum. Unter „KI-Abweichungen“ wird das extra gezählt.</p> : value === "stimmt_nicht" ? <p className="ka-check-hint">Dann hat sich die KI geirrt – genau das hilft, sie zu verbessern.{questions.length ? " Korrigier bitte auch die Prüffrage." : ""}</p> : null}
  </div>;
}

/** Die Notizen zu einem Gespräch – Notiz ergänzen (z. B. zu einer geänderten Prüffrage) oder ändern. */
export function CallAiNotes({ items, canEdit, onChanged, title = "Anders als die KI" }: { items: CallNote[]; canEdit: boolean; onChanged: () => void; title?: string }) {
  if (!items.length) return null;
  return <div className="ka-notes" role="region" aria-label={title}>
    <b className="ka-notes-title"><MessageSquareWarning aria-hidden="true" />{title}</b>
    <ul>{items.map((item) => <CallAiNoteRow key={item.id} item={item} canEdit={canEdit} onChanged={onChanged} />)}</ul>
  </div>;
}

function CallAiNoteRow({ item, canEdit, onChanged }: { item: CallNote; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false); const [value, setValue] = useState<Disagreement>({ reason: item.reason ?? null, note: item.note ?? "" });
  const save = trpc.leadops.noteCallAiFeedback.useMutation({ onSuccess: () => { toast.success("Notiz gespeichert – sie hilft, die KI zu verbessern."); setEditing(false); onChanged(); }, onError: (error) => toast.error(error.message) });
  const what = item.kind === "prueffrage" ? `Prüffrage „${item.questionLabel ?? ""}“` : KIND_LABEL[item.kind as FeedbackKind] ?? item.kind;
  const missing = disagreementMissing(value, false);
  return <li className={`ka-note ${item.status === "erledigt" ? "is-done" : ""}`}>
    <div className="ka-note-line"><span className="ka-note-kind">{what}</span><Versus ai={item.aiValue} human={item.humanValue} who={item.kind === "agent" ? "Agent" : "Mensch"} small />{item.status === "erledigt" ? <span className="ka-done"><Check aria-hidden="true" />erledigt</span> : null}</div>
    {item.reason || item.note ? <p className="ka-note-text">{item.reason ? <b>{reasonLabel(item.reason)}</b> : null}{item.note ? <span>{item.note}</span> : null}</p> : null}
    <small className="ka-note-meta">{item.author ?? "Ohne Namen"} · {shortMoment(item.createdAt)}{canEdit && !editing ? <> · <button type="button" className="gq-link" onClick={() => { setValue({ reason: item.reason ?? null, note: item.note ?? "" }); setEditing(true); }}>{item.note ? "Notiz ändern" : "Notiz ergänzen"}</button></> : null}</small>
    {editing && <div className="ka-note-edit">
      <DisagreementFields value={value} onChange={setValue} reasonRequired={false} noteRequired />
      <div className="ka-box-actions"><Button size="sm" className="flux-button" disabled={save.isPending || missing.length > 0} onClick={() => save.mutate({ id: item.id, reason: value.reason, note: value.note.trim() })}>Notiz speichern</Button><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Abbrechen</Button></div>
    </div>}
  </li>;
}

const CHOICES: Array<[CallChoice, string]> = [["freigegeben", "Freigeben"], ["pruefen", "Zur Prüfung"], ["zurueckgewiesen", "Zurückweisen"]];
const DONE_TEXT: Record<string, string> = { offen: "offen", freigegeben: "freigegeben", pruefen: "zur Prüfung", zurueckgewiesen: "zurückgewiesen" };

/** Agent: „Siehst du das anders?“ – Einschätzung, Grund und ein Satz. Geht an die Qualitätskontrolle und in die „KI-Abweichungen“. */
export function AgentObjection({ callId, decision, items, onChanged }: { callId: number; decision: string; items: CallNote[]; onChanged: () => void }) {
  const own = items.find((item) => item.kind === "agent") ?? null;
  const [open, setOpen] = useState(false);
  const [opinion, setOpinion] = useState<CallChoice | null>(null); const [value, setValue] = useState<Disagreement>({ reason: null, note: "" });
  const send = trpc.leadops.addCallAiFeedback.useMutation({ onSuccess: () => { toast.success("Danke! Deine Notiz ist gespeichert – sie hilft, die KI zu verbessern."); setOpen(false); onChanged(); }, onError: (error) => toast.error(error.message) });
  const start = () => { setOpinion((own?.humanValue as CallChoice | null) ?? null); setValue({ reason: own?.reason ?? null, note: own?.note ?? "" }); setOpen(true); };
  const missing = [...(opinion ? [] : ["Einschätzung wählen"]), ...disagreementMissing(value)];
  return <section className="surface-panel operations-panel gq-panel ka-agent" aria-labelledby="ka-agent-title">
    <div className="gq-panel-head"><div><h2 id="ka-agent-title">Siehst du das anders?</h2><p>Stimmt die Bewertung deiner Meinung nach nicht, schreib kurz dazu, warum. Die Notiz geht an die Qualitätskontrolle und hilft, die KI zu verbessern.</p></div></div>
    {!open && own ? <div className="ka-own">
      <p><b>Deine Notiz</b> vom {shortMoment(own.createdAt)} – deine Einschätzung: <span className={`ka-val is-${tone(own.humanValue)}`}>{valueText(own.humanValue)}</span></p>
      {own.reason || own.note ? <p className="ka-note-text">{own.reason ? <b>{reasonLabel(own.reason)}</b> : null}{own.note ? <span>{own.note}</span> : null}</p> : null}
      <p className="ka-own-foot">{own.status === "erledigt" ? <span className="ka-done"><Check aria-hidden="true" />angesehen</span> : <span className="ka-waiting">noch nicht angesehen</span>}<button type="button" className="gq-link" onClick={start}>Notiz ändern</button></p>
    </div> : !open ? <button type="button" className="ka-open" onClick={start}><MessageSquareWarning aria-hidden="true" />Ich sehe das anders</button> : <div className="ka-box is-agent" role="group" aria-label="Deine Einschätzung">
      <div className="ka-opinion" role="group" aria-label="Deine Einschätzung">
        <span className="ka-label">Bewertet: <b>{DONE_TEXT[decision] ?? decision}</b> – ich finde, das Gespräch sollte so sein:</span>
        <div className="ka-chips">{CHOICES.filter(([key]) => key !== decision).map(([key, label]) => <button key={key} type="button" className={`ka-chip is-choice is-${tone(key)} ${opinion === key ? "is-on" : ""}`} aria-pressed={opinion === key} onClick={() => setOpinion(key)}><i aria-hidden="true" />{label}</button>)}</div>
      </div>
      <DisagreementFields value={value} onChange={setValue} reasonRequired noteRequired />
      <div className="ka-box-actions">
        <Button size="sm" className="flux-button" disabled={send.isPending || missing.length > 0} onClick={() => opinion && send.mutate({ callId, opinion, reason: value.reason ?? "", note: value.note.trim() })}>Notiz senden</Button>
        <Button size="sm" variant="ghost" disabled={send.isPending} onClick={() => setOpen(false)}>Abbrechen</Button>
        {missing.length ? <small className="is-missing">Noch offen: {missing.join(", ")}.</small> : null}
      </div>
    </div>}
  </section>;
}

/* ─────────────────────────── Übersicht „KI-Abweichungen“ (Admins) ─────────────────────────── */

const PERIODS: Array<[number | null, string]> = [[7, "7 Tage"], [30, "30 Tage"], [90, "90 Tage"], [null, "Alles"]];
const KINDS: Array<["" | FeedbackKind, string]> = [["", "Alle"], ["entscheidung", "Entscheidungen"], ["prueffrage", "Prüffragen"], ["agent", "Einsprüche der Agenten"]];
const STATES: Array<["" | "offen" | "erledigt", string]> = [["", "Alle"], ["offen", "Offen"], ["erledigt", "Erledigt"]];
const de = (value: number) => value.toLocaleString("de-DE");

export function CallAiDeviations({ onOpenCall }: { onOpenCall: (callId: number) => void }) {
  const [days, setDays] = useState<number | null>(30);
  const [kind, setKind] = useState<"" | FeedbackKind>(""); const [reason, setReason] = useState(""); const [status, setStatus] = useState<"" | "offen" | "erledigt">("");
  const [text, setText] = useState(""); const [term, setTerm] = useState("");
  useEffect(() => { const timer = window.setTimeout(() => setTerm(text.trim()), 300); return () => window.clearTimeout(timer); }, [text]);
  const utils = trpc.useUtils();
  const overview = trpc.leadops.callAiFeedbackOverview.useQuery({ days, kind: kind || null, reason: reason || null, status: status || null, search: term || null }, { retry: false, placeholderData: (previous) => previous });
  const mark = trpc.leadops.setCallAiFeedbackStatus.useMutation({ onSuccess: (result, variables) => { toast.success(variables.status === "erledigt" ? (result.changed === 1 ? "Als erledigt markiert." : `${de(result.changed)} Notizen als erledigt markiert.`) : "Wieder offen."); void utils.leadops.callAiFeedbackOverview.invalidate(); void utils.leadops.callTraining.invalidate(); }, onError: (error) => toast.error(error.message) });
  const data = overview.data;
  const rows = data?.rows ?? []; const stats = data?.stats;
  const openShown = rows.filter((row) => row.status !== "erledigt").map((row) => row.id);
  const reasons = useMemo(() => Object.entries(stats?.byReason ?? {}).map(([key, count]) => ({ key, label: reasonLabel(key) ?? key, count })).sort((a, b) => b.count - a.count), [stats]);
  const most = Math.max(1, ...reasons.map((item) => item.count));
  const filtered = Boolean(kind || reason || status || term);
  const save = (format: "csv" | "xlsx") => { const name = `KI-Abweichungen ${new Date().toISOString().slice(0, 10)}`; const table = feedbackTable(rows as never); if (format === "csv") downloadCsv(FEEDBACK_COLUMNS, table, name); else void downloadXlsx(FEEDBACK_COLUMNS, table, name, "KI-Abweichungen"); };
  const reset = () => { setKind(""); setReason(""); setStatus(""); setText(""); setTerm(""); };
  // v444: eigener Menüpunkt in „Dialer & Bewertung“ – Karte wie die übrigen Abschnitte dort
  return <section className="surface-panel operations-panel gs-card ka-page" aria-labelledby="gs-h">
    <header className="gs-head">
      <div><h2 id="gs-h">KI-Abweichungen</h2><p>Hier sammelt sich, wo Mensch und KI nicht einig sind: Entscheidungen von Hand, geänderte Prüffragen und Einsprüche der Agenten – mit Grund und Notiz. Daraus sehen wir, woran die KI danebenliegt, und verbessern ihre Bewertung: Prüffragen, Regeln und die Anweisung an die KI.</p></div>
      <div className="ka-head-actions"><Button variant="outline" size="sm" disabled={!rows.length} onClick={() => save("xlsx")}><FileSpreadsheet className="h-4 w-4" />Excel</Button><Button variant="outline" size="sm" disabled={!rows.length} onClick={() => save("csv")}><Download className="h-4 w-4" />CSV</Button></div>
    </header>
    <div className="ka-periods" role="group" aria-label="Zeitraum">{PERIODS.map(([value, label]) => <button key={label} type="button" className={days === value ? "is-on" : ""} aria-pressed={days === value} onClick={() => setDays(value)}>{label}</button>)}</div>
    <dl className="ka-stats">
      <div className="is-lead"><dt>Einig mit der KI</dt><dd>{stats?.agreement === null || stats?.agreement === undefined ? "–" : `${stats.agreement} %`}</dd><small>{stats?.decided ? `bei ${de(stats.decided)} ${stats.decided === 1 ? "Entscheidung" : "Entscheidungen"} von Hand` : "noch keine Entscheidung von Hand"}</small></div>
      <div><dt>Abweichungen</dt><dd>{de(stats?.total ?? 0)}</dd><small>{de(stats?.withNote ?? 0)} mit Notiz</small></div>
      <div><dt>Offen</dt><dd>{de(stats?.open ?? 0)}</dd><small>noch nicht angesehen</small></div>
      <div><dt>Richtung</dt><dd className="ka-direction"><span><b>{de(stats?.direction?.zu_streng ?? 0)}</b> KI zu streng</span><span><b>{de(stats?.direction?.zu_locker ?? 0)}</b> KI zu locker</span></dd><small>bei Entscheidungen und Einsprüchen</small></div>
      {/* v496 (Punkt 13 der Auswertung vom 11.12.): „KI unsicher“ getrennt von „KI falsch“ */}
      <div className="ka-certainty"><dt>Unsicher oder falsch</dt><dd className="ka-direction"><span><b>{de(stats?.certainty?.unsicher ?? 0)}</b> KI unsicher</span><span><b>{de(stats?.certainty?.falsch ?? 0)}</b> KI falsch</span></dd><small>unsicher: Die KI wollte „Zur Prüfung“ · falsch: Freigeben statt Zurückweisen oder umgekehrt</small></div>
      {/* v484 (Auswertung vom 10.12., Punkt 15): Wie oft stornieren die Plattformen Leads, die gegen die KI freigegeben wurden? */}
      {/* v513 (Auswertung vom 14.12., Punkt 10 und Entscheidung B): Stimmt der Grund der KI? Und wie oft wurde gegen die Regel freigegeben? */}
      <div className="ka-rule"><dt>Gegen die Regel freigegeben</dt><dd>{de(stats?.againstRule ?? 0)}</dd><small>Grund der KI stimmt nicht (KI geirrt): {de(stats?.aiCheck?.stimmt_nicht ?? 0)} · stimmt, trotzdem anders entschieden: {de(stats?.aiCheck?.stimmt ?? 0)}</small></div>
      <div className="ka-storno"><dt>Storno gegen die KI</dt><dd>{stats?.storno?.againstAi.released ? `${((stats.storno.againstAi.cancelled / stats.storno.againstAi.released) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–"}</dd><small title="Freigegeben im Zeitraum. Stornos der Plattformen kommen oft erst Wochen später – die Zahl wächst mit der Zeit.">{stats?.storno ? <>Gegen die KI freigegeben: {stornoText(stats.storno.againstAi)} · mit der KI: {stornoText(stats.storno.withAi)}</> : "wird geladen …"}</small></div>
    </dl>
    {(reasons.length > 0 || (stats?.topQuestions.length ?? 0) > 0) && <div className="ka-insights">
      <div className="ka-insight"><h3>Häufigste Gründe</h3>{reasons.length ? <ul className="ka-bars">{reasons.map((item) => <li key={item.key}><button type="button" className={reason === item.key ? "is-on" : ""} aria-pressed={reason === item.key} title={reason === item.key ? "Filter aufheben" : `Nur „${item.label}“ zeigen`} onClick={() => setReason(reason === item.key ? "" : item.key)}><span className="ka-bar-label">{item.label}</span><span className="ka-bar" aria-hidden="true"><i style={{ width: `${Math.max(6, Math.round((item.count / most) * 100))}%` }} /></span><b>{de(item.count)}</b></button></li>)}</ul> : <p className="ka-quiet">Noch kein Grund angegeben.</p>}</div>
      <div className="ka-insight"><h3>Am häufigsten geänderte Prüffragen</h3>{stats?.topQuestions.length ? <ul className="ka-questions">{stats.topQuestions.map((item) => <li key={item.label}><button type="button" title="Nur diese Prüffrage zeigen" onClick={() => { setKind("prueffrage"); setText(item.label); }}><span>{item.label}</span><small>{Object.entries(item.changes).sort((a, b) => b[1] - a[1]).map(([change, count]) => `${change} (${de(count)}×)`).join(" · ")}</small></button><b>{de(item.count)}</b></li>)}</ul> : <p className="ka-quiet">Noch keine Prüffrage von Hand geändert.</p>}</div>
    </div>}
    <div className="ka-filters">
      <label>Art<select value={kind} onChange={(event) => setKind(event.target.value as "" | FeedbackKind)}>{KINDS.map(([value, label]) => <option key={label} value={value}>{label}</option>)}</select></label>
      <label>Grund<select value={reason} onChange={(event) => setReason(event.target.value)}><option value="">Alle Gründe</option>{FEEDBACK_REASONS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
      <label>Status<select value={status} onChange={(event) => setStatus(event.target.value as "" | "offen" | "erledigt")}>{STATES.map(([value, label]) => <option key={label} value={value}>{label}</option>)}</select></label>
      <label className="ka-search">Suche<span><Search aria-hidden="true" /><input type="search" value={text} placeholder="Notiz, Agent, Kampagne, Prüffrage …" onChange={(event) => setText(event.target.value)} />{text ? <button type="button" aria-label="Suche leeren" onClick={() => setText("")}><X aria-hidden="true" /></button> : null}</span></label>
      {openShown.length > 1 && <Button size="sm" variant="outline" className="ka-all-done" disabled={mark.isPending} onClick={() => mark.mutate({ ids: openShown, status: "erledigt" })}><Check className="h-4 w-4" />Alle {de(openShown.length)} angezeigten erledigt</Button>}
    </div>
    {overview.error ? <p className="ka-empty is-error">{overview.error.message}</p> : !data ? <p className="ka-empty">Wird geladen …</p> : !rows.length ? <div className="ka-empty">{filtered ? <><b>Keine Notiz passt zu den Filtern.</b> <button type="button" className="gq-link" onClick={reset}>Filter zurücksetzen</button></> : <><b>Noch keine Abweichung{days ? " in diesem Zeitraum" : ""}.</b> Sobald jemand anders entscheidet als die KI, eine Prüffrage ändert oder ein Agent „Ich sehe das anders“ schreibt, steht es hier.</>}</div> : <>
      <div className="ka-table-wrap"><table className="ka-table stack-mobile">
        <thead><tr><th scope="col">Wann</th><th scope="col">Gespräch</th><th scope="col">Was</th><th scope="col">KI und Mensch</th><th scope="col">Grund und Notiz</th><th scope="col">Von</th><th scope="col"><span className="sr-only">Status</span></th></tr></thead>
        <tbody>{rows.map((row) => <DeviationRow key={row.id} row={row} busy={mark.isPending} onOpenCall={onOpenCall} onMark={(next) => mark.mutate({ ids: [row.id], status: next })} />)}</tbody>
      </table></div>
      {data.matching > rows.length ? <p className="ka-more">Die neuesten {de(rows.length)} von {de(data.matching)} – zum Eingrenzen Zeitraum oder Filter wählen. Herunterladen enthält die angezeigten.</p> : null}
    </>}
  </section>;
}

function DeviationRow({ row, busy, onOpenCall, onMark }: { row: OverviewRow; busy: boolean; onOpenCall: (callId: number) => void; onMark: (status: "offen" | "erledigt") => void }) {
  const direction = row.kind === "prueffrage" ? null : directionOf(row.aiValue, row.humanValue);
  const certainty = row.kind === "prueffrage" ? null : certaintyOf(row.aiValue, row.humanValue); // v496
  const done = row.status === "erledigt";
  return <tr className={done ? "is-done" : ""}>
    <td data-label="Wann"><span className="ka-when">{shortMoment(row.createdAt)}</span></td>
    <td data-label="Gespräch"><div className="ka-call"><b>{row.agentName ?? "Agent unbekannt"}</b><small>{[row.campaign, row.categoryName].filter(Boolean).join(" · ") || "ohne Kampagne"}</small><button type="button" className="gq-link" onClick={() => onOpenCall(row.callId)}>Gespräch öffnen</button></div></td>
    <td data-label="Was"><div className="ka-what"><span>{KIND_LABEL[row.kind as FeedbackKind] ?? row.kind}</span>{row.kind === "prueffrage" && row.questionLabel ? <small>{row.questionLabel}</small> : null}</div></td>
    <td data-label="KI und Mensch"><div className="ka-cell-versus"><Versus ai={row.aiValue} human={row.humanValue} who={row.kind === "agent" ? "Agent" : "Mensch"} small />{direction ? <small className={`ka-dir is-${direction}`}>{DIRECTION_TEXT[direction]}{certainty ? <b className={`ka-cert is-${certainty}`}> · {CERTAINTY_TEXT[certainty]}</b> : null}</small> : null}{row.kind === "agent" && row.callDecision ? <small className="ka-dir">Bewertet: {DONE_TEXT[row.callDecision] ?? row.callDecision}</small> : null}{row.aiNote ? <small className="ka-ai-note" title={row.aiNote}>KI: {row.aiNote}</small> : null /* v484: die Begründung der KI */}{isAiCheck(row.aiCheck) ? <small className={`ka-check-tag is-${row.aiCheck}${isAgainstRule(row) ? " is-rule" : ""}`}>{isAgainstRule(row) ? "Gegen die Regel freigegeben" : AI_CHECK_TEXT[row.aiCheck]}</small> : null /* v513 */}</div></td>
    <td data-label="Grund und Notiz"><div className="ka-reason">{row.reason ? <b>{reasonLabel(row.reason)}</b> : null}{row.note ? <span title={row.note.length > 160 ? row.note : undefined}>{row.note}</span> : !row.reason ? <i>ohne Notiz</i> : null}</div></td>
    <td data-label="Von"><span className="ka-author">{row.author ?? "–"}</span></td>
    <td data-label=""><div className="ka-status">{done ? <><span className="ka-done"><Check aria-hidden="true" />erledigt</span><button type="button" className="gq-link" disabled={busy} title="Wieder auf „offen“ setzen" onClick={() => onMark("offen")}><Undo2 aria-hidden="true" />wieder öffnen</button></> : <button type="button" className="ka-mark" disabled={busy} onClick={() => onMark("erledigt")}><Check aria-hidden="true" />Erledigt</button>}</div></td>
  </tr>;
}
