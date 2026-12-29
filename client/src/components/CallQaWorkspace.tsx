import AgentAliasSettings from "@/components/AgentAliasSettings";
import { leadUrl, openInApp } from "@/lib/navigate";
import CallAiChip, { CallServiceWarning } from "@/components/CallAiChip";
import { OUTAGE_WAIT_PREFIX } from "../../../shared/call-outage"; // v507
import UsageStoragePanel, { useUsageStatus } from "@/components/UsageStorage"; // v501: „KI heute“ und „Speicher“ im eigenen Punkt „Verbrauch & Speicher“
import CallRecheckNotice from "@/components/CallRecheckNotice";
import { FailedCallList } from "@/components/FailedCallList"; // v546: „Welche:“ als Liste
import { handAnswerText, handDecisionText } from "../../../shared/hand-answers"; // v547: Antworten von Hand – wer und wann
import DialerIntake from "@/components/DialerIntake";
import { Badge } from "@/components/ui/badge";
import { DATA_ORIGIN_QUESTION, QUESTION_SCOPES, SCOPE_LABEL, decideByQuestions, isHausKompassQuestion, isPhoneHandoverQuestion, questionTopic, type QualificationAnswer, type QualificationQuestion, type QuestionScope } from "../../../shared/call-qualification";
import OptInPanel, { OptInBadge, OptInPreview } from "@/components/OptInPanel";
import type { OptInKind, OptInStatus } from "../../../shared/opt-in";
import { dialerGuideText } from "../../../shared/dialer-guide";
import { CALL_CATEGORY_SOURCE_LABEL, CONTACT_MAPPING, CONTACT_MAPPING_LABELS, type CallCategorySource } from "../../../shared/dialer-contact";
import { CALL_QA_PRESETS, presetByKey, presetForCampaign, presetMatchingName } from "../../../shared/call-qa-presets";
import { campaignKey, type DialerCampaignVia } from "../../../shared/dialer-campaign";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import CallSummaryDownload from "@/components/CallSummaryDownload"; // v549
import { isHiddenContact } from "../../../shared/contact-privacy";
import { CallLeadDataPanel } from "./CallLeadData"; // v464
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useRef, type ReactNode } from "react";
import { Activity, AlarmClock, BookOpenText, Cable, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, FileCheck2, FileText, FlaskConical, Gauge, Headphones, Inbox, Info, LayoutTemplate, ListOrdered, Megaphone, MessageSquareWarning, PhoneIncoming, Play, Plus, RefreshCw, Search, Send, Settings2, ShieldCheck, Sparkles, StickyNote, TextSearch, TriangleAlert, Upload, Users, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { confirmAction } from "@/lib/confirm";
import { TrainingSetupPanel } from "@/components/CallTrainingSetup";
import { Face, FACE_COLOR, MOOD, MoodFace, moodOf } from "@/components/CallMood";
import { CallPlayer, type CallPlayerHandle, type PlayerMark } from "@/components/CallPlayer";
import { clock, criterionMark, questionMark, segmentIndexAt, type CallSegment } from "../../../shared/call-timeline";
import { BY_HAND, CallTally, callRangeInput, decisionFilterInput, FAILED_FILTER, FILTER_LABEL, hasCallRange, overviewSummary, dayKey, dayLabel, timeText, type CallRange, type DecisionFilter } from "@/components/CallScoreboard";
import { useAvatarOf } from "@/components/AvatarUpload";
import { AgentFace, Split } from "@/components/AgentFace";
import AgentLeaderboard from "@/components/AgentLeaderboard";
import { PeriodCategoryBar } from "@/components/PeriodCategoryBar";
import { CALL_BAR_CATEGORY, CALL_BAR_LABELS, callBarOfRange, callBarRange, callBarStart, callRangeOfBar, type CallBar } from "@/lib/callBar";
import { clockText } from "../../../shared/call-overview";
import { DONE_LABEL, missingLine, outcomeLine, sendLabelFor, summaryParts, summaryTitle, type MissingForBuyer } from "../../../shared/call-lead-owner"; // v520, v521: je Käufer eine Zeile, v522: einfache Wörter und „Erledigt“
import { FAILED_DONE_HINT, HUB_LABEL, failedDoneLine, failedDoneQuestion, retryProgressLine, type FailedCallGroup, type FailedCallLists, type FailedOverview, PLANNED_LABEL, plannedWhen, type PlannedCallLists } from "../../../shared/call-failure"; // v523: Zentrale – warum Gespräche fehlgeschlagen sind; v525: „Erledigt“
import { chosenTrainingCampaign, ListenMeter, MilestoneParty, TrainingCard, useListenTracker } from "@/components/CallTraining";
import { berlinDayOf, CHOICE_DONE, CHOICE_LABEL, heldByTraining, shownDecision, trainingCampaignList, trainingCovers, trainingScopeText, type ListenNeed } from "../../../shared/call-training";
import { shiftDay } from "../../../shared/call-period"; // v479: Grenzen für „Beginn der Einarbeitung“
import { berlinMoment, berlinWallToDate, decisionMoment, defaultPlanInputs, planWindowError, untilText } from "../../../shared/call-release";
import { AgentObjection, AiReasonCheck, CallAiDeviations, CallAiNotes, DisagreementBox, DisagreementFields, disagreementMissing, type Disagreement } from "@/components/CallAiFeedback";
import { NOTE_MIN, aiReasonText, aiViewOf, reasonFromAiNote, type CallChoice } from "../../../shared/call-ai-feedback"; // v496: Grund aus der Begründung der KI; v513: der Grund in Worten
import { BlockContactButton } from "@/components/ContactBlocks"; // v474: Sperrliste für Leads
/**
 * v411: Rolle „Qualitätskontrolle“ – anhören, Prüffragen beantworten und entscheiden. Ohne Agenten-Seite, „Dialer & Bewertung“, Einstellen,
 * Aufnahmen testen, KI-Kosten, Auswählen, Löschen, Neu bewerten, Opt-in und Lead-Zuordnung (der Server sperrt das ohnehin).
 */
const QualityMode = createContext(false);
const useQualityMode = () => useContext(QualityMode);
/** v438: Ansicht eines Agenten – nur seine eigenen Gespräche, nur ansehen und anhören (gilt zusätzlich zur schlanken Ansicht der Qualitätskontrolle) */
const AgentMode = createContext(false);
const useAgentMode = () => useContext(AgentMode);
/** v444: Darf dieser Zugang die Seite „Leads“ öffnen? (Qualitätskontrolle nur, wenn ein Inhaber oder Admin es eingeschaltet hat) */
const LeadsAccess = createContext(true);

type Settings = inferRouterOutputs<AppRouter>["leadops"]["getCallQaSettings"];
type CallRow = inferRouterOutputs<AppRouter>["leadops"]["listCalls"][number];
/** v572: Ergebnis der Massenaktion „Freigeben / Zur Prüfung / Zurückweisen“ */
type BulkDecision = inferRouterOutputs<AppRouter>["leadops"]["reviewCalls"];
const BULK_WORD: Record<BulkDecision["decision"], string> = { freigegeben: "freigegeben", pruefen: "zur Prüfung gegeben", zurueckgewiesen: "zurückgewiesen" };
const BULK_LABEL: Record<BulkDecision["decision"], string> = { freigegeben: "Freigeben", pruefen: "Zur Prüfung", zurueckgewiesen: "Zurückweisen" };
/** v572: so viele Gespräche je Anfrage – eine Freigabe wartet wie eine einzelne bis zu 12 Sekunden auf die Angaben aus dem Gespräch und liefert dann aus */
export const BULK_CHUNK = 5;
/** v572: die Frage vor der Massenaktion – in einfachen Worten, was passiert */
export function bulkQuestion(decision: BulkDecision["decision"], amount: number): string {
  const what = amount === 1 ? "Dieses Gespräch" : `Diese ${amount.toLocaleString("de-DE")} Gespräche`;
  const rest = "Jedes läuft wie eine einzelne Entscheidung. Was so nicht geht – zum Beispiel noch nicht angehört oder ohne Begründung, wo die KI anders entschieden hat –, bleibt, wie es ist, und steht danach mit dem Grund über der Liste.";
  if (decision === "freigegeben") return `${what} freigeben? Wie bei einer einzelnen Freigabe: Opt-in-Prüfung, Lead und Auslieferung an den Käufer der Kampagne. ${rest}`;
  if (decision === "pruefen") return `${what} auf „Zur Prüfung“ setzen? Ihr Lead geht dann noch nicht raus. ${rest}`;
  return `${what} zurückweisen? Ihr Lead geht nicht raus. ${rest}`;
}
const verdictLabel: Record<string, string> = { verkaufbar: "Verkaufbar", nachfassen: "Nachfassen", nicht_verkaufbar: "Nicht verkaufbar", unklar: "Unklar" };
const decisionLabel: Record<string, string> = { offen: "Offen", freigegeben: "Freigegeben", pruefen: "Zur Prüfung", zurueckgewiesen: "Zurückgewiesen" };
const statusLabel: Record<string, string> = { eingegangen: "Eingegangen", transkribiert: "Transkribiert", bewertet: "Bewertet", fehlgeschlagen: "Fehlgeschlagen", ohne_einwilligung: "Ohne Einwilligung" };
/** v444: die Knöpfe der Entscheidung – „verkaufen“ ist „Freigeben & verkaufen“ bei „Nur empfangen“ (gibt dieses eine Gespräch gleich aus) */
type ChoiceKey = CallChoice | "verkaufen";
const decisionOfChoice = (key: ChoiceKey): CallChoice => (key === "verkaufen" ? "freigegeben" : key);
const decisionClass = (decision: string) => decision === "freigegeben" ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200" : decision === "zurueckgewiesen" ? "border-red-400/25 bg-red-500/10 text-red-200" : decision === "pruefen" ? "border-amber-400/25 bg-amber-500/10 text-amber-200" : "border-white/15 text-slate-300";
/** Agent im Gespräch: Name aus dem Transkript – von Hand korrigierbar (bleibt dann fest, auch bei neuer Bewertung). */
/**
 * v424 (Frage vom 02.12.: „Wie kommt die Lead-Kategorie zustande?“): Hinter der Kategorie steht, woher sie kommt – „laut Dialer“ (er nennt die
 * Leadsparte), „aus den Feldern des Dialers“ (ausgefüllte pv_…/wp_…-Felder) oder „aus dem Gespräch erkannt“. Hat der Lead eine andere Kategorie
 * (den Kunden gab es schon), steht seine vorn und die des Gesprächs darunter – maßgeblich für die Auslieferung ist die des Leads.
 */
type CategoryRef = { name: string; emoji: string | null };
function CategoryFact({ category, leadCategory, source, dialerCategory }: { category: CategoryRef | null; leadCategory: CategoryRef | null; source: CallCategorySource | null; dialerCategory: string | null }) {
  const label = (item: CategoryRef) => `${item.emoji ? `${item.emoji} ` : ""}${item.name}`;
  // v517: Nennt der Dialer eine Kategorie, die zu keiner Lead-Kategorie eindeutig passt (z. B. „Heizung“), steht das jetzt dabei – bis v516 hieß es „nennt keine“
  const unmatched = source === "gespraech" && dialerCategory ? dialerCategory : null;
  const why = source === "dialer" ? `Der Dialer nennt die Lead-Kategorie „${dialerCategory ?? ""}“ – daraus wird die Kategorie.` : source === "dialer-felder" ? "Der Dialer nennt keine Lead-Kategorie, hat aber ausgefüllte Felder dieser Kategorie geschickt (z. B. „pv_dachart“) – daraus erkannt." : unmatched ? `Der Dialer nennt „${unmatched}“ – dazu passt aber keine Lead-Kategorie eindeutig. Die Software hat aus dem Gespräch erkannt, worum es hauptsächlich ging.` : "Der Dialer nennt keine Lead-Kategorie – die Software hat aus dem Gespräch erkannt, worum es hauptsächlich ging.";
  const note = source ? ` (${CALL_CATEGORY_SOURCE_LABEL[source]}${unmatched ? ` – „${unmatched}“ vom Dialer passt zu keiner Kategorie` : ""})` : "";
  if (leadCategory) return <dd className="gq-cat-fact" title="Den Kunden gab es schon (als Lead oder Kontakt) – der Lead behält seine Kategorie. Für die Auslieferung zählt die Kategorie des Leads.">{label(leadCategory)}{category ? <small className="gq-dialer-campaign" title={why}>im Gespräch: {label(category)}{note}</small> : null}</dd>;
  return <dd className="gq-cat-fact" title={why}>{category ? label(category) : ""}{note}</dd>;
}

function AgentEdit({ callId, agentName, manual, fromDialer = false, alias = null, viaAlias = false, onChanged, bare = false }: { callId: number; agentName: string | null; manual: boolean; /** der Dialer hat den Agenten genannt */ fromDialer?: boolean; /** Name, mit dem sich der Agent am Telefon vorstellt */ alias?: string | null; /** der echte Name kam über den Alias */ viaAlias?: boolean; onChanged: () => void; /** nur der Name – die Beschriftung „Agent“ steht schon daneben */ bare?: boolean }) {
  const [editing, setEditing] = useState(false); const [value, setValue] = useState(agentName ?? ""); const quality = useQualityMode();
  const agents = trpc.leadops.callAgentNames.useQuery(undefined, { retry: false, staleTime: 60_000, enabled: editing });
  const save = trpc.leadops.setCallAgent.useMutation({ onSuccess: (result) => { toast.success(result.agentName ? `Agent auf „${result.agentName}“ gesetzt.` : "Agent wird wieder automatisch aus dem Transkript erkannt."); setEditing(false); onChanged(); }, onError: (error) => toast.error(error.message) });
  if (!editing) return <span className="cq-agent">{bare ? "" : "Agent "}{agentName ?? (bare ? "nicht erkannt" : "–")}{manual ? " (von Hand)" : fromDialer ? " (laut Dialer)" : viaAlias ? " (über den Alias zugeordnet)" : ""}{alias ? <span className="cq-agent-alias" title="So stellt sich der Agent am Telefon vor – Alias-Namen verwaltest du unter „Controlling“ → „Alias-Namen“"> · am Telefon: {alias}</span> : null}{!quality && <> <button type="button" className="cq-agent-edit underline" title="Agent korrigieren – bleibt dann fest, auch wenn das Gespräch neu bewertet wird" onClick={() => { setValue(agentName ?? ""); setEditing(true); }}>ändern</button></>}</span>;
  return <span className="cq-agent inline-flex flex-wrap items-center gap-1 align-middle"><Input className="h-7 w-44 text-xs" aria-label="Agent" list={`cq-agents-${callId}`} autoFocus value={value} placeholder="Name des Agenten" onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") save.mutate({ callId, agentName: value.trim() || null }); if (event.key === "Escape") setEditing(false); }} /><datalist id={`cq-agents-${callId}`}>{(agents.data ?? []).map((item) => <option key={item.name} value={item.name} />)}</datalist><Button size="sm" className="h-7" disabled={save.isPending} onClick={() => save.mutate({ callId, agentName: value.trim() || null })}>{save.isPending ? "…" : "Speichern"}</Button><Button size="sm" variant="ghost" className="h-7" onClick={() => setEditing(false)}>Abbrechen</Button></span>;
}
/** Längere Belege: zwei Zeilen zeigen, Rest per Klick aufklappen – der Text selbst ist immer vollständig. */
function Expandable({ text, quote = false, className = "" }: { text: string; quote?: boolean; className?: string }) {
  const [open, setOpen] = useState(false); const long = text.length > 150;
  return <span className={`cq-expand ${className} ${long && !open ? "is-clamped" : ""}`}><span className="cq-expand-text">{quote ? `„${text}“` : text}</span>{long && <button type="button" className="cq-expand-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "weniger anzeigen" : "alles anzeigen"}</button>}</span>;
}

export default function CallQaWorkspace({ quality = false, agent: agentView = false, leads = true }: { /** v411: Ansicht der Qualitätskontrolle */ quality?: boolean; /** v438: Ansicht eines Agenten – nur eigene Gespräche */ agent?: boolean; /** v444: „Lead öffnen“ nur, wenn der Zugang die Leads sehen darf */ leads?: boolean } = {}) {
  const params = new URLSearchParams(window.location.search);
  // v528 (Wunsch vom 21.12., 16:23: „benenne Einrichtung um in Controlling bei Gespräche“): der Knopf „einstellungen“ heißt „Controlling“ – bis Version 527 „Einrichtung“, davor „Dialer & Bewertung“
  type CqView = "liste" | "agenten" | "einstellungen"; // v473 (Wunsch vom 09.12., 23:08: „Mach KI-Abweichungen wieder als Feld bei Dialer und Bewertung rein“): kein eigener Punkt mehr (v465) – wieder ein Abschnitt in „Dialer & Bewertung“ (wie v444)
  const readUrl = () => { const current = new URLSearchParams(window.location.search); return { view: (quality || agentView ? "liste" : current.get("view") === "Einstellungen" || current.get("view") === DEVIATIONS_AREA /* Links aus v465–v472 */ ? "einstellungen" : current.get("view") === "Agenten" ? "agenten" : "liste") as CqView, callId: Number(current.get("callId")) || null }; };
  const [view, setViewState] = useState<CqView>(() => readUrl().view);
  const [selected, setSelectedState] = useState<number | null>(() => readUrl().callId);
  // Jeder Schritt innerhalb von „Gespräche“ (Reiter, Gespräch öffnen) bekommt einen eigenen Verlaufseintrag – „Zurück“ bleibt so in Gespräche statt auf die vorherige Seite zu springen.
  const go = (nextView: CqView, callId: number | null, /** v444: Abschnitt in „Dialer & Bewertung“, z. B. „KI-Abweichungen“ */ area?: string) => { setViewState(nextView); setSelectedState(callId); try { const next = new URLSearchParams(); next.set("page", "Gespräche"); if (nextView === "agenten") next.set("view", "Agenten"); if (nextView === "einstellungen") next.set("view", "Einstellungen"); if (nextView === "einstellungen" && area) next.set("bereich", area); if (callId) next.set("callId", String(callId)); const url = `/?${next.toString()}`; if (`${window.location.pathname}${window.location.search}` !== url) window.history.pushState({ cq: true }, "", url); } catch { /* Verlauf nicht verfügbar */ } };
  const setView = (nextView: CqView) => go(nextView, nextView === "liste" ? selected : null);
  const setSelected = (callId: number | null) => { if (callId === null && (window.history.state as { cq?: boolean } | null)?.cq) { try { window.history.back(); return; } catch { /* unten weiter */ } } go(view, callId); };
  useEffect(() => { const sync = () => { if (new URLSearchParams(window.location.search).get("page") !== "Gespräche") return; const next = readUrl(); setViewState(next.view); setSelectedState(next.callId); }; window.addEventListener("popstate", sync); return () => window.removeEventListener("popstate", sync); }, []);
  const [agent, setAgent] = useState<string>(() => params.get("agent") ?? ""); // Agent-Filter der Gesprächsliste (aus der Agenten-Auswertung oder der Adresse)
  const [campaign, setCampaign] = useState<string>(() => params.get("campaign") ?? "");
  // v429: Zeitraum und Sparten wie im Dashboard (eine Leiste, 1 zu 1 gleich) – der Server bekommt daraus seinen Zeitraum (lib/callBar.ts)
  const [bar, setBar] = useState<CallBar>(() => callBarStart("all"));
  const range = useMemo(() => callRangeOfBar(bar), [bar]);
  const [categoryIds, setCategoryIds] = useState<number[]>([]);
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const [decision, setDecision] = useState<DecisionFilter>(""); // Zähler der Anzeigetafel filtern die Liste
  // Suche: Das Feld hält seinen Text selbst (siehe CallSearchBox) – hier kommt nur an, wonach gesucht wird. So baut nicht jeder Buchstabe die ganze Liste neu.
  const [searchTerm, setSearchTerm] = useState<string>(() => (params.get("search") ?? "").trim()); const [searchKey, setSearchKey] = useState(0);
  const statsInput = { ...callRangeInput(range), campaign: campaign || null, agentName: agent || null, categoryIds: categoryIds.length ? categoryIds : null, search: searchTerm || null };
  const stats = trpc.leadops.callStatistics.useQuery(statsInput, { retry: false, placeholderData: (previous) => previous, refetchInterval: 30_000 });
  return <QualityMode.Provider value={quality || agentView}><AgentMode.Provider value={agentView}><LeadsAccess.Provider value={leads}>
    <header className="page-intro compact"><div><span className="eyebrow">CALLCENTER</span><h1>{agentView ? "Meine Gespräche" : "Qualitätskontrolle" /* v528: wie im Menü (bis Version 527 „Gespräche“) */}</h1><p>{agentView ? "Hier stehen deine eigenen Gespräche. Hör sie dir an und sieh, wie sie bewertet wurden – mit den Prüffragen, den Kriterien und dem Grund." : quality ? "Hör dir jedes Gespräch ganz an – dann beantwortest du die Prüffragen und entscheidest: freigeben, zur Prüfung oder zurückweisen. Was du freigibst, steht danach unter „Leads“." : "Jedes Telefonat aus dem Dialer wird mitgeschnitten, in Text umgewandelt und von der KI bewertet. Was passt, wird als Lead freigegeben und steht unter „Leads“."}</p></div>{!quality && !agentView /* v439: Agenten ohne „Agenten“ und „Dialer & Bewertung“ */ && <div className="people-header-actions"><Button variant={view === "liste" ? "default" : "outline"} className={view === "liste" ? "flux-button" : ""} onClick={() => go("liste", null)}>Gespräche</Button><Button variant={view === "agenten" ? "default" : "outline"} className={view === "agenten" ? "flux-button" : ""} onClick={() => go("agenten", null)}><Users className="h-4 w-4" /> Agenten</Button><Button variant={view === "einstellungen" ? "default" : "outline"} className={view === "einstellungen" ? "flux-button" : ""} onClick={() => go("einstellungen", null)}>Controlling<DeviationsCount /></Button></div>}</header>
    {view === "einstellungen" ? <CallQaSettings onOpenCall={(id) => go("liste", id)} /> : view === "agenten" ? <AgentLeaderboard onShowCalls={(name, filter) => { setAgent(name); setCampaign(filter.campaign ?? ""); setBar(callBarOfRange(filter.range)); setDecision(""); setCategoryIds(filter.categoryIds ?? []); go("liste", null); }} /> : selected ? <CallDetail key={selected} callId={selected} onBack={() => setSelected(null)} onOpenCall={(id) => go("liste", id)} /> : <>{!agentView && <TrainingCard onOpen={(id) => go("liste", id)} onDeviations={quality ? undefined : () => go("einstellungen", null, DEVIATIONS_AREA)} />}<CallList onOpen={(id) => go("liste", id)} agent={agent} onAgent={setAgent} campaign={campaign} onCampaign={setCampaign} range={range} bar={bar} onBar={setBar} categories={categories.data ?? []} categoryIds={categoryIds} onCategories={setCategoryIds} decision={decision} onDecision={setDecision} overview={stats.data ?? null} searchTerm={searchTerm} onSearchTerm={setSearchTerm} searchKey={searchKey} onClearSearch={() => { setSearchTerm(""); setSearchKey((key) => key + 1); }} /></>}
  </LeadsAccess.Provider></AgentMode.Provider></QualityMode.Provider>;
}

type Overview = inferRouterOutputs<AppRouter>["leadops"]["callStatistics"];
type DayGroup = { key: string; label: string; sub: string; rows: CallRow[] };
const LONG_DAY = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });
/** Gespräche nach Tagen bündeln: „Heute“, „Gestern“, sonst der ausgeschriebene Tag. */
function groupCallsByDay(rows: CallRow[]): DayGroup[] {
  const groups: DayGroup[] = []; const thisYear = new Date().getFullYear();
  for (const row of rows) {
    const date = row.startedAt ? new Date(row.startedAt) : null; const key = date ? dayKey(date) : "ohne"; const last = groups[groups.length - 1];
    if (last && last.key === key) { last.rows.push(row); continue; }
    const near = date ? dayLabel(date) : ""; const isNear = near === "Heute" || near === "Gestern";
    groups.push({ key, label: !date ? "Ohne Datum" : isNear ? near : LONG_DAY.format(date), sub: !date ? "" : isNear ? LONG_DAY.format(date) : date.getFullYear() !== thisYear ? String(date.getFullYear()) : "", rows: [row] });
  }
  return groups;
}
/** Hinweis unter dem Ergebnis, solange ein Gespräch noch nicht fertig bewertet ist. */
/**
 * v428 (Frage vom 02.12.: „Wieso steht hier Rohdaten?“): Gespräch ohne Lead, dessen Kontakt der Dialer neu gemeldet hat – er liegt in den Rohdaten
 * (Liste „Kontakte vom Dialer“). Statt „Rohdaten“ steht „Kein Lead“ (zurückgewiesen) oder „Noch kein Lead“; beim Drüberfahren der Grund.
 */
const rawTagHint = (decision: string | null | undefined) => decision === "zurueckgewiesen"
  ? "Zurückgewiesen – daraus ist kein Lead geworden. Den Kontakt kannte die Software vorher nicht; er liegt in den Rohdaten (Liste „Kontakte vom Dialer“). Gibst du das Gespräch frei, wird er zum Lead."
  : "Noch kein Lead – den Kontakt kannte die Software vorher nicht; er liegt in den Rohdaten (Liste „Kontakte vom Dialer“). Mit der Freigabe des Gesprächs wird er zum Lead.";
const statusNote = (status: string): { cls: string; text: string } | null => status === "eingegangen" ? { cls: "is-working", text: "Eingegangen – Text folgt" } : status === "transkribiert" ? { cls: "is-working", text: "Text liegt vor – Bewertung folgt" } : status === "fehlgeschlagen" ? { cls: "is-warn", text: "Fehlgeschlagen" } : status === "ohne_einwilligung" ? { cls: "is-warn", text: "Ohne Einwilligung" } : null;
type AgentOption = { name: string; total: number; approved: number; review: number; rejected: number; open: number };
/** Die Gesprächsliste lädt in Schritten: erst die neuesten 200, höchstens 1000 – ältere findet man über die Filter. */
const LIST_STEP = 200; const LIST_MAX = 1000;
/**
 * Agent wählen – eine Auswahl mit Suche statt je Agent ein Schild: passt auch bei 80 Agenten in eine Zeile.
 * Die Liste zeigt je Agent die Zahl seiner Gespräche im Zeitraum und wie sie ausgingen (meiste Gespräche zuerst).
 */
function AgentPicker({ agents, value, onChange, pictureOf, variant }: { agents: AgentOption[]; value: string; onChange: (name: string) => void; pictureOf: (name: string | null | undefined) => string | null; /** v466: als Feld der Leiste oben (wie „Zeitraum“ und „Kategorie“) */ variant?: "bar" }) {
  const [open, setOpen] = useState(false); const [query, setQuery] = useState(""); const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null); const list = useRef<HTMLUListElement>(null); const trigger = useRef<HTMLButtonElement>(null);
  const current = value ? agents.find((item) => item.name === value) ?? null : null; const calls = agents.reduce((sum, item) => sum + item.total, 0);
  const needle = query.trim().toLowerCase(); const shown = needle ? agents.filter((item) => item.name.toLowerCase().includes(needle)) : agents;
  const options: Array<AgentOption | null> = needle ? shown : [null, ...shown]; // ohne Suche steht „Alle Agenten“ oben
  useEffect(() => { if (!open) return; const onDown = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); }; document.addEventListener("mousedown", onDown); return () => document.removeEventListener("mousedown", onDown); }, [open]);
  const show = () => { setQuery(""); setActive(Math.max(0, agents.findIndex((item) => item.name === value) + 1)); setOpen(true); window.setTimeout(() => input.current?.focus(), 0); };
  const hide = (refocus = false) => { setOpen(false); if (refocus) trigger.current?.focus(); };
  const choose = (name: string) => { onChange(name); hide(true); };
  useEffect(() => { if (!open) return; const row = list.current?.children[active] as HTMLElement | undefined; row?.scrollIntoView?.({ block: "nearest" }); }, [active, open]);
  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(options.length - 1, index + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); if (options.length) choose(options[Math.min(active, options.length - 1)]?.name ?? ""); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); hide(true); }
    else if (event.key === "Tab") hide();
  };
  return <div className={`gq-pick ${variant === "bar" ? "is-bar" : ""} ${open ? "is-open" : ""}`} ref={box}>
    <button ref={trigger} type="button" className={`gq-pick-button ${variant === "bar" ? "db-seg" : ""} ${value ? "has-value" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={variant === "bar" ? `Agent: ${value || "Alle Agenten"}` : undefined} title={value ? `${value}: ${current?.total ?? 0} ${current?.total === 1 ? "Gespräch" : "Gespräche"} im Zeitraum – anderen Agenten wählen` : "Gespräche eines Agenten zeigen"} onClick={() => (open ? hide() : show())}>
      {variant === "bar"
        ? <><span className="db-seg-badge" aria-hidden="true">{value ? <AgentFace name={value} avatarUrl={pictureOf(value)} /> : <Users />}</span><span className="db-seg-text"><small>Agent</small><b>{value || "Alle Agenten"}</b></span><em title={value ? `${current?.total ?? 0} ${current?.total === 1 ? "Gespräch" : "Gespräche"} im Zeitraum` : `${agents.length} ${agents.length === 1 ? "Agent" : "Agenten"} im Zeitraum`}>{value ? current?.total ?? 0 : agents.length}</em></>
        : value ? <><AgentFace name={value} avatarUrl={pictureOf(value)} /><b>{value}</b><em>{current?.total ?? 0}</em></> : <><Users aria-hidden="true" /><b>Alle Agenten</b><em>{agents.length}</em></>}
      <ChevronDown className={`gq-pick-chevron ${variant === "bar" ? "db-seg-caret" : ""}`} aria-hidden="true" />
    </button>
    {value && <button type="button" className="gq-pick-clear" aria-label="Filter aufheben – wieder alle Agenten zeigen" title="Wieder alle Agenten zeigen" onClick={() => { onChange(""); hide(); }}><X aria-hidden="true" /></button>}
    {open && <div className="gq-pick-pop">
      <label className="gq-pick-search"><Search aria-hidden="true" /><input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="gq-pick-list" aria-autocomplete="list" aria-label="Agent suchen" placeholder={`Agent suchen … (${agents.length})`} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKey} /></label>
      {options.length > 0 ? <ul id="gq-pick-list" role="listbox" aria-label="Agenten" ref={list}>{options.map((option, index) => { const name = option?.name ?? ""; const on = name === value; return <li key={name || "alle"} role="option" aria-selected={on} className={`gq-pick-option ${index === active ? "is-active" : ""} ${on ? "is-on" : ""}`} onMouseEnter={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(name)}>
        {option ? <><AgentFace name={option.name} avatarUrl={pictureOf(option.name)} /><span className="gq-pick-name"><b>{option.name}</b><Split approved={option.approved} review={option.review} rejected={option.rejected} open={option.open} /></span><em title={`${option.total} ${option.total === 1 ? "Gespräch" : "Gespräche"} – ${option.approved} freigegeben, ${option.review} zur Prüfung, ${option.rejected} zurückgewiesen${option.open ? `, ${option.open} offen` : ""}`}>{option.total}</em></>
          : <><span className="gq-who is-all" aria-hidden="true"><Users /></span><span className="gq-pick-name"><b>Alle Agenten</b><small>{agents.length} {agents.length === 1 ? "Agent" : "Agenten"} im Zeitraum</small></span><em title={`${calls} Gespräche`}>{calls}</em></>}
        <Check className="gq-pick-check" aria-hidden="true" />
      </li>; })}</ul> : <p className="gq-pick-empty">Kein Agent mit „{query.trim()}“.</p>}
    </div>}
  </div>;
}
/**
 * Suchfeld der Gesprächsliste. Es hält seinen Text selbst und meldet erst nach einer kurzen Pause, wonach gesucht wird –
 * so baut nicht jeder Buchstabe die ganze Liste neu, und es geht nicht bei jedem Buchstaben eine Abfrage raus.
 */
function CallSearchBox({ initial, onTerm }: { initial: string; onTerm: (term: string) => void }) {
  const [text, setText] = useState(initial); const sent = useRef(initial); const agentView = useAgentMode(); // v439: ein Agent sucht nur in seinen Gesprächen
  useEffect(() => { const term = text.trim(); if (term === sent.current) return; const timer = window.setTimeout(() => { sent.current = term; onTerm(term); }, 280); return () => window.clearTimeout(timer); }, [text, onTerm]);
  const clear = () => { setText(""); sent.current = ""; onTerm(""); };
  return <div className="gq-search"><Search aria-hidden="true" /><input id="gq-search" type="search" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape" && text) { event.stopPropagation(); clear(); } if (event.key === "Enter") { sent.current = text.trim(); onTerm(text.trim()); } }} placeholder={agentView ? "Name, Rufnummer, Kampagne oder ein Wort aus dem Gespräch …" : "Name, Rufnummer, Agent, Kampagne oder ein Wort aus dem Gespräch …"} aria-label="Gespräche durchsuchen" />{text && <button type="button" className="gq-search-clear" aria-label="Suche leeren" title="Suche leeren" onClick={clear}><X aria-hidden="true" /></button>}</div>;
}
function CallList({ onOpen, agent, onAgent, campaign, onCampaign, range, bar, onBar, categories, categoryIds, onCategories, decision, onDecision, overview, searchTerm, onSearchTerm, searchKey, onClearSearch }: { onOpen: (id: number) => void; agent: string; onAgent: (name: string) => void; campaign: string; onCampaign: (name: string) => void; range: CallRange; bar: CallBar; onBar: (bar: CallBar) => void; categories: Array<{ id: number; name: string; shortcode?: string | null; color?: string | null; emoji?: string | null }>; categoryIds: number[]; onCategories: (ids: number[]) => void; decision: DecisionFilter; onDecision: (decision: DecisionFilter) => void; overview: Overview | null; searchTerm: string; onSearchTerm: (value: string) => void; searchKey: number; onClearSearch: () => void }) {
  const utils = trpc.useUtils(); const quality = useQualityMode(); const agentView = useAgentMode();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // v507 (Wunsch vom 14.12.: „ich will, dass diese Leads nochmal kontrolliert werden“): alle fehlgeschlagenen Gespräche der Liste auf einen Klick neu bewerten
  const retryFailed = trpc.leadops.retryFailedCalls.useMutation({ onSuccess: (result) => { if (result.queued) toast.success(`${result.queued} ${result.queued === 1 ? "fehlgeschlagenes Gespräch wird" : "fehlgeschlagene Gespräche werden"} neu bewertet – der Fortschritt steht in der Zentrale.`); else if (result.running) toast.info("„Neu bewerten“ läuft schon – der Fortschritt steht in der Zentrale."); else toast.info("Hier ist nichts neu zu bewerten – was gerade von selbst neu versucht wird, läuft weiter."); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); utils.leadops.failedCallsOverview.invalidate(); void utils.leadops.failedCallsList.invalidate(); }, onError: (error) => toast.error(error.message) });
  // v520 (Meldung vom 17.12.: „150 Gespräche freigegeben, aber nur 80 bei Wattfox ausgeliefert“): wo die freigegebenen Gespräche gelandet sind – und
  // „Jetzt an … senden“ für die, deren Lead schon bei einem anderen Käufer liegt (erst Aroundhome, dann Wattfox). Gesendet wird nur auf Klick.
  const outcomeFilter = { campaign: campaign || null, agentName: agent || null, ...callRangeInput(range), categoryIds: categoryIds.length ? categoryIds : null };
  const outcomes = trpc.leadops.callOutcomeSummary.useQuery(outcomeFilter, { retry: false, enabled: !agentView && !quality, placeholderData: (previous) => previous, refetchInterval: (query) => ((query.state.data as { sending?: boolean } | undefined)?.sending ? 8_000 : 60_000) });
  const sendToBuyer = trpc.leadops.sendCallsToCampaignBuyer.useMutation({ onSuccess: (result) => { if (result.queued) toast.success(`${result.queued === 1 ? "1 Gespräch wird" : `${result.queued} Gespräche werden`} jetzt geschickt – die Zahlen aktualisieren sich von selbst.`); else if (result.running) toast.info("Es wird gerade schon geschickt – die Zahlen aktualisieren sich von selbst."); else toast.info("Hier ist kein Gespräch beim falschen Käufer."); utils.leadops.callOutcomeSummary.invalidate(); utils.leadops.listCalls.invalidate(); }, onError: (error) => toast.error(error.message) });
  // v522 („das mit Wärmekraft passt, ich will auch dass man es als erledigt markieren kann“): „Erledigt“ – der Lead bleibt beim anderen Käufer, nichts wird geschickt
  const markDone = trpc.leadops.markOtherBuyerCallsDone.useMutation({ onSuccess: (result) => { toast.success(result.marked ? `${result.marked === 1 ? "1 Gespräch" : `${result.marked} Gespräche`} als erledigt markiert.` : "Hier ist nichts mehr zu markieren."); utils.leadops.callOutcomeSummary.invalidate(); utils.leadops.listCalls.invalidate(); }, onError: (error) => toast.error(error.message) });
  const undoDone = trpc.leadops.undoOtherBuyerCallDone.useMutation({ onSuccess: () => { toast.success("Zurückgenommen – das Gespräch zählt wieder als „falscher Käufer“."); utils.leadops.callOutcomeSummary.invalidate(); utils.leadops.listCalls.invalidate(); }, onError: (error) => toast.error(error.message) });
  const outcome = outcomes.data ?? null;
  // v525 (17.12., 15:27: „diese Anzeige kommt immer noch – wieso?“): welche Gespräche beim falschen Käufer liegen – mit Tag und Uhrzeit, ein Klick öffnet das Gespräch
  type WrongCall = { id: number; startedAt: string | null; target: string; otherBuyer: string | null };
  const wrongCalls = ((outcome as { wrongCalls?: WrongCall[] } | null)?.wrongCalls) ?? [];
  const wrongFor = (name: string | null | undefined) => wrongCalls.filter((call) => call.target === (name ?? ""));
  const wrongMoment = (at: string | null) => { if (!at) return "ohne Zeit"; const part = Object.fromEntries(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at)).map((item) => [item.type, item.value])); return `${part.day}.${part.month}. ${part.hour}:${part.minute}`; }; // „17.12. 14:20“
  // v521 (Wunsch vom 17.12.: „Ja mach sie klarer“): je Käufer der Kampagne eine Zeile und ein Knopf – gesendet wird nur an diesen Käufer
  const placesOf = (item: MissingForBuyer) => item.at.filter((place) => place.name).map((place) => place.name).join(", ");
  const askSend = async (item: MissingForBuyer) => { const target = item.name || "den Käufer ihrer Kampagne"; const where = placesOf(item);
    const stays = where ? (item.count === 1 ? ` Der Lead bei ${where} bleibt.` : ` Die Leads bei ${where} bleiben.`) : "";
    if (!(await confirmAction(`${item.count === 1 ? "Dieses Gespräch bekommt" : `Diese ${item.count} Gespräche bekommen`} einen eigenen Lead und ${item.count === 1 ? "geht" : "gehen"} an ${target}.${stays} Jetzt schicken?`, { confirmLabel: "Jetzt schicken" }))) return;
    sendToBuyer.mutate({ ...outcomeFilter, target: item.name }); };
  const askDone = async (item: MissingForBuyer) => { const where = placesOf(item);
    if (!(await confirmAction(`${item.count === 1 ? "Dieses Gespräch" : `Diese ${item.count} Gespräche`} als erledigt markieren? ${item.count === 1 ? "Der Lead bleibt" : "Die Leads bleiben"} ${where ? `bei ${where}` : "da, wo sie sind"} – an ${item.name || "den Käufer der Kampagne"} geht nichts.`, { confirmLabel: DONE_LABEL }))) return;
    markDone.mutate({ ...outcomeFilter, target: item.name }); };
  const failedCount = (overview as { failed?: number } | undefined)?.failed ?? 0;
  // v523 (Wünsche vom 17.12.: „Diese Anzeige mit den 108 fehlgeschlagenen funktioniert irgendwie auch nicht“ und „baue diese Mitteilungen besser ein … so 'n Knopf …
  // wie so 'ne Art Zentrale, wo ich das direkt überprüfen kann. Die sollen aber nicht einfach so random oben eingeblendet werden“): Knopf „Zentrale“ mit Zahl,
  // ein Klick zeigt alles, was zu prüfen ist – über der Liste wird nichts mehr eingeblendet.
  // v577 (Bild vom 29.12., 15:42: „ich will das hier als Liste haben, wo ich alle Leads so sehe wie die bei Freigegeben etc. – die Fehlgeschlagenen genau so
  // anzeigen“): Der Knopf filtert jetzt auch die Liste (FAILED_FILTER) – darunter stehen die fehlgeschlagenen Gespräche wie bei den Smileys, die Übersicht
  // darüber bleibt (Grund, „Neu bewerten“, „Erledigt“). Kommt man aus einem Gespräch zurück und der Filter ist noch an, ist sie wieder offen.
  const failedMode = decision === FAILED_FILTER;
  const [showHub, setShowHub] = useState(() => decision === FAILED_FILTER);
  /** ein anderer Filter der Reihe (oder „Alle zeigen“): die Übersicht der fehlgeschlagenen schließt mit ihrem Filter */
  const pickDecision = (next: DecisionFilter) => { onDecision(next); if (next !== FAILED_FILTER) setShowHub(false); };
  // v533 (Wunsch vom 21.12., 18:30: „… da sind ja welche für später geplant … ein eigenes Menü, wo man sieht, welche für später geplant sind, neben oder vor
  // Fehlgeschlagene Gespräche“): Knopf „Für später geplant“ in der Reihe mit den Smileys – alle geplanten Freigaben, unabhängig vom Zeitraum oben
  const [showPlanned, setShowPlanned] = useState(false);
  const planned = trpc.leadops.plannedCallsList.useQuery(undefined, { retry: false, enabled: !agentView /* v544: auch die Qualitätskontrolle */, placeholderData: (previous) => previous, refetchInterval: 60_000 }).data as PlannedCallLists | undefined;
  const plannedCount = planned?.total ?? 0;
  const togglePlanned = () => { if (!showPlanned) void utils.leadops.plannedCallsList.invalidate(); setShowPlanned(!showPlanned); setShowHub(false); };
  const failedInfo = trpc.leadops.failedCallsOverview.useQuery(outcomeFilter, { retry: false, enabled: !agentView /* v544: auch die Qualitätskontrolle */, placeholderData: (previous) => previous, refetchInterval: (query) => ((query.state.data as FailedOverview | undefined)?.retry?.running ? 5_000 : 60_000) }).data as FailedOverview | undefined;
  // v528 (Wunsch vom 21.12., 16:04: „welche Gespräche fehlgeschlagen sind, damit ich das nachvollziehen kann“): je Grund die Gespräche – nur bei offener Übersicht
  const failedCalls = trpc.leadops.failedCallsList.useQuery(outcomeFilter, { retry: false, enabled: showHub && !agentView, placeholderData: (previous) => previous }).data as FailedCallLists | undefined;
  // v546: als Liste (Wunsch vom 22.12., 19:33); v577: die offenen stehen unten in der Liste – über der Liste nur noch die als erledigt markierten (keep)
  const failedCallsLine = (group: FailedCallGroup | undefined, keep = false) => (failedMode && !keep ? null : <FailedCallList group={group} moment={wrongMoment} open={onOpen} />);
  const failed = failedInfo ?? null; const failedTotal = failed ? failed.total : failedCount; // dieselben Gespräche wie „Neu bewerten“ (Zeitraum und Filter oben, ohne die Suche)
  const hubCount = (outcome?.otherBuyer ?? 0) + (failed ? failed.actionable : failedCount);
  // Beim Öffnen holt die Zentrale die Zahlen neu – sonst wären sie bis zu einer Minute alt
  // v577: Der Knopf ist zugleich Filter – an: Liste nur mit den fehlgeschlagenen und die Übersicht offen; noch ein Klick: Filter aus, Übersicht zu
  const toggleHub = () => { if (failedMode) { onDecision(""); setShowHub(false); return; } void utils.leadops.callOutcomeSummary.invalidate(); void utils.leadops.failedCallsOverview.invalidate(); void utils.leadops.failedCallsList.invalidate(); void utils.leadops.callStatistics.invalidate(); onDecision(FAILED_FILTER); setShowHub(true); setShowPlanned(false); /* v533: nur eine Übersicht offen */ };
  // v525: fehlgeschlagene als erledigt markieren (z. B. wenn der Dialer die Aufnahme nicht mehr hat) – und zurücknehmen
  const afterFailedDone = () => { void utils.leadops.failedCallsOverview.invalidate(); void utils.leadops.failedCallsList.invalidate(); void utils.leadops.listCalls.invalidate(); void utils.leadops.callStatistics.invalidate(); };
  const markFailedDone = trpc.leadops.markFailedCallsDone.useMutation({ onSuccess: (result) => { toast.success(result.marked ? `${result.marked === 1 ? "1 fehlgeschlagenes Gespräch" : `${result.marked.toLocaleString("de-DE")} fehlgeschlagene Gespräche`} als erledigt markiert.` : "Hier war nichts mehr offen."); afterFailedDone(); }, onError: (error) => toast.error(error.message) });
  const undoFailedDone = trpc.leadops.undoFailedCallsDone.useMutation({ onSuccess: (result) => { toast.success(result.undone ? `${result.undone === 1 ? "1 Gespräch zählt" : `${result.undone.toLocaleString("de-DE")} Gespräche zählen`} wieder als fehlgeschlagen.` : "Hier war nichts als erledigt markiert."); afterFailedDone(); }, onError: (error) => toast.error(error.message) });
  const askFailedDone = async () => { const amount = failed?.actionable ?? 0; if (!amount) return; if (!(await confirmAction(failedDoneQuestion(amount), { confirmLabel: DONE_LABEL }))) return; markFailedDone.mutate(outcomeFilter); };
  const reevaluateMany = trpc.leadops.reevaluateCalls.useMutation({ onSuccess: (result) => { toast.success(`${result.queued} ${result.queued === 1 ? "Gespräch wird" : "Gespräche werden"} neu bewertet – die Liste aktualisiert sich von selbst.`); setSelected(new Set()); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); }, onError: (error) => toast.error(error.message) });
  // v572 (Bild vom 28.12., 16:53: „hier soll eine Massenaktion möglich sein wie bei den Leads, sobald ich welche auswähle – wie freigeben, prüfen, neu bewerten etc.“):
  // die ausgewählten Gespräche freigeben, zur Prüfung geben oder zurückweisen – jedes läuft wie eine einzelne Entscheidung; was nicht geht, steht mit Grund über der Liste
  const [bulkResult, setBulkResult] = useState<BulkDecision | null>(null);
  // in Päckchen zu je BULK_CHUNK – jede Freigabe wartet wie eine einzelne auf die Angaben aus dem Gespräch und liefert aus; so bleibt jede Anfrage kurz und man sieht den Fortschritt
  const [bulkProgress, setBulkProgress] = useState<{ decision: BulkDecision["decision"]; done: number; total: number } | null>(null);
  const decideMany = trpc.leadops.reviewCalls.useMutation();
  const runDecide = async (decision: BulkDecision["decision"], callIds: number[]) => {
    const results: BulkDecision["results"] = []; setBulkResult(null); setBulkProgress({ decision, done: 0, total: callIds.length });
    for (let index = 0; index < callIds.length; index += BULK_CHUNK) {
      const part = callIds.slice(index, index + BULK_CHUNK);
      try { results.push(...(await decideMany.mutateAsync({ callIds: part, decision })).results); }
      catch (error) { const message = error instanceof Error ? error.message : "Nicht entschieden."; for (const callId of part) results.push({ callId, ok: false, message }); }
      setBulkProgress({ decision, done: Math.min(callIds.length, index + part.length), total: callIds.length });
    }
    setBulkProgress(null); setSelected(new Set());
    const done = results.filter((row) => row.ok).length; const failed = results.length - done; const word = BULK_WORD[decision];
    setBulkResult(failed ? { decision, done, failed, results } : null);
    utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); utils.leadops.listLeadsPaged.invalidate();
    if (!failed) toast.success(`${done === 1 ? "1 Gespräch" : `${done.toLocaleString("de-DE")} Gespräche`} ${word}.`);
    else if (!done) toast.error(`Keins der ${failed.toLocaleString("de-DE")} Gespräche wurde ${word} – die Gründe stehen über der Liste.`);
    else toast.message(`${done.toLocaleString("de-DE")} ${word}, ${failed.toLocaleString("de-DE")} nicht – die Gründe stehen über der Liste.`);
  };
  const askDecide = async (decision: BulkDecision["decision"]) => { const ids = Array.from(selected); if (!ids.length || bulkProgress || !(await confirmAction(bulkQuestion(decision, ids.length), { confirmLabel: BULK_LABEL[decision], danger: decision === "zurueckgewiesen" }))) return; await runDecide(decision, ids); };
  const bulkBusy = (decision: BulkDecision["decision"], idle: string, busy: string) => bulkProgress?.decision === decision ? `${busy} ${bulkProgress.done.toLocaleString("de-DE")}/${bulkProgress.total.toLocaleString("de-DE")}` : idle;
  const removeMany = trpc.leadops.deleteCalls.useMutation({ onSuccess: (result) => { toast.success(`${result.deleted} ${result.deleted === 1 ? "Gespräch" : "Gespräche"} gelöscht.`); setSelected(new Set()); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); }, onError: (error) => toast.error(error.message) });
  const campaigns = trpc.leadops.listCallQaCampaigns.useQuery(undefined, { retry: false });
  // Die Liste zeigt die neuesten Gespräche – bei sehr vielen erst 200, auf Wunsch mehr. Ändert sich ein Filter, beginnt sie wieder bei 200.
  const [limit, setLimit] = useState(LIST_STEP);
  const [rechecked, setRechecked] = useState(false); // nur Gespräche, deren Entscheidung die Nachprüfung geändert hat
  const categoryKey = categoryIds.join(",");
  useEffect(() => { setLimit(LIST_STEP); }, [decision, campaign, agent, range.period, range.from, range.to, categoryKey, searchTerm, rechecked]);
  const calls = trpc.leadops.listCalls.useQuery({ rechecked: rechecked || null, ...decisionFilterInput(decision) /* v466: auch „Von Hand freigegeben“ */, campaign: campaign || null, agentName: agent || null, ...callRangeInput(range), categoryIds: categoryIds.length ? categoryIds : null, search: searchTerm || null, limit }, { retry: false, placeholderData: (previous) => previous, refetchInterval: (query) => ((query.state.data as Array<{ status: string }> | undefined)?.some((row) => row.status === "eingegangen" || row.status === "transkribiert") ? 5_000 : 30_000) });
  const agentNames = trpc.leadops.callAgentNames.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const [showSettings, setShowSettings] = useState(false); const settingsDirty = useRef(false); const closeAsking = useRef(false); // ungespeicherte Änderungen im Einstellen-Fenster
  /** Einstellen-Fenster schließen – mit ungespeicherten Änderungen erst nach Rückfrage (die Esc-Taste, die die Rückfrage schließt, löst keine zweite aus). */
  const closeSettings = async (open: boolean) => {
    if (open) return void setShowSettings(true);
    if (settingsDirty.current) {
      if (closeAsking.current) return; closeAsking.current = true;
      await new Promise((resolve) => setTimeout(resolve, 0));
      const discard = await confirmAction("Du hast Änderungen, die noch nicht gespeichert sind. Fenster trotzdem schließen?", { confirmLabel: "Ohne Speichern schließen", danger: true });
      setTimeout(() => { closeAsking.current = false; }, 0);
      if (!discard) return;
    }
    settingsDirty.current = false; setShowSettings(false);
  };
  const rows: CallRow[] = calls.data ?? []; const days = groupCallsByDay(rows);
  // So viele Gespräche gibt es laut Übersicht für die gewählten Filter – stehen mehr dort, als die Liste zeigt, sagt sie es
  const expected = !overview || rechecked ? 0 : decision === FAILED_FILTER ? failed?.total ?? 0 /* v577 */ : decision === BY_HAND ? overview.approvedByHand ?? 0 : decision === "freigegeben" ? overview.approved : decision === "pruefen" ? overview.review : decision === "zurueckgewiesen" ? overview.rejected : decision === "offen" ? overview.open : overview.total;
  const cut = rows.length >= limit && expected > rows.length;
  const avatarOf = useAvatarOf(); const userIdOf = new Map((agentNames.data ?? []).filter((item) => item.userId).map((item) => [item.name, item.userId] as const));
  const pictureOf = (name: string | null | undefined) => (name ? avatarOf(userIdOf.get(name) ?? null) : null);
  const agentChips = overview?.byAgent ?? [];
  const allSelected = Boolean(rows.length) && selected.size === rows.length;
  const toggle = (id: number, on: boolean) => setSelected((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  // v466 (Wunsch vom 09.12.: „bau Kampagnen und Agenten oben neben Zeitraum … und die Suche rechts daneben“): eine Zeile für alle Filter
  const campaignNames = Array.from(new Set([...(campaigns.data ?? []).map((item) => item.name), ...(campaign ? [campaign] : [])]));
  const filtersChanged = bar.period !== "all" || categoryIds.length > 0 || Boolean(campaign) || Boolean(agent);
  return <>
    <PeriodCategoryBar wrap hostClass="gq-bar-host" period={bar.period} onPeriod={(period) => onBar({ ...bar, period })} range={callBarRange(bar)} custom={bar.custom} onCustom={(patch) => onBar({ ...bar, custom: { ...bar.custom, ...patch } })} open={bar.open} onOpen={(patch) => onBar({ ...bar, open: { ...bar.open, ...patch } })} categories={categories} categoryIds={categoryIds} onCategories={onCategories} categoryCaption={CALL_BAR_CATEGORY.caption} categoryWords={CALL_BAR_CATEGORY.words} changed={filtersChanged} onReset={() => { onBar(callBarStart("all")); onCategories([]); onCampaign(""); onAgent(""); }} resetTitle="Zeitraum, Kategorie, Kampagne und Agent wie am Anfang" labels={CALL_BAR_LABELS}>
      <span className="db-seg-line" aria-hidden="true" />
      <label className={`db-seg db-seg-campaign ${campaign ? "is-set" : ""}`} title={campaign ? `Nur Gespräche der Kampagne „${campaign}“` : "Gespräche aller Kampagnen"}><span className="db-seg-badge" aria-hidden="true"><Megaphone /></span><span className="db-seg-text" aria-hidden="true"><small>Kampagne</small><b>{campaign || "Alle Kampagnen"}</b></span><ChevronDown className="db-seg-caret" aria-hidden="true" /><select aria-label="Kampagne" value={campaign} onChange={(event) => onCampaign(event.target.value)}><option value="">Alle Kampagnen</option>{campaignNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
      {!agentView && <><span className="db-seg-line" aria-hidden="true" /><div className="gq-agents" role="group" aria-label="Nach Agent filtern"><AgentPicker variant="bar" agents={agentChips} value={agent} onChange={onAgent} pictureOf={pictureOf} /></div></>}
    </PeriodCategoryBar>
    <section className="surface-panel operations-panel overflow-hidden cq-list-panel">
      <div className="gq-toolbar">
        <div className="gq-tally-row">
          <span className="gq-label">Ergebnis</span>
          {/* v531 (Wunsch vom 21.12., 17:56): „Fehlgeschlagene Gespräche“ steht oben in der Reihe mit den Smileys – bis Version 530 unten neben „Einstellen“ */}
          <CallTally overview={overview} decision={decision} onDecision={pickDecision} extra={!agentView /* v544: auch die Qualitätskontrolle sieht „Für später geplant“ und „Fehlgeschlagene“ */ ? <><button type="button" className={`gq-tally-item is-planned gq-planned-button${plannedCount ? " has-items" : ""}${showPlanned ? " is-open" : ""}`} aria-expanded={showPlanned} aria-controls="gq-planned" title={plannedCount ? `${plannedCount} ${plannedCount === 1 ? "Gespräch ist" : "Gespräche sind"} für später zur Freigabe geplant – unabhängig vom Zeitraum oben` : "Keine Freigabe für später geplant"} onClick={togglePlanned}><span className="gq-tally-planned" aria-hidden="true"><AlarmClock /></span><b>{PLANNED_LABEL}</b><strong className="gq-planned-count">{plannedCount.toLocaleString("de-DE")}</strong></button><button type="button" className={`gq-tally-item is-failed gq-hub-button${hubCount ? " has-items" : ""}${showHub ? " is-open" : ""}${failedMode ? " is-on" : ""}`} aria-pressed={failedMode} aria-expanded={showHub} aria-controls="gq-hub" title={failedMode ? "Filter aufheben – wieder alle Gespräche zeigen" : `${hubCount ? `${hubCount} ${hubCount === 1 ? "Punkt" : "Punkte"} zu prüfen – für den Zeitraum und die Filter oben. ` : ""}Zeigt in der Liste nur die fehlgeschlagenen Gespräche – wie bei „Freigegeben“`} onClick={toggleHub}><span className="gq-tally-failed" aria-hidden="true"><TriangleAlert /></span><b>{HUB_LABEL}</b><strong className="gq-hub-count">{hubCount.toLocaleString("de-DE")}</strong></button></> : undefined} />
        </div>
        <div className="gq-tools-row">
          {/* v469 (Wunsch vom 09.12.: „Bau die Suche doch wieder unter den Smileys ein“): Von v466 bis v468 stand sie rechts neben der Filterzeile. */}
          <div className="gq-tools-search" role="search"><CallSearchBox key={searchKey} initial={searchTerm} onTerm={onSearchTerm} /></div>
          <div className="gq-sum"><span>{overviewSummary(overview)}</span></div>
          {!quality && <div className="gq-tools">{/* v499: „KI heute“ und „Speicher“ stehen in „Dialer & Bewertung“ – hier nur noch die Warnung, wenn die KI-Grenze erreicht ist */}<CallAiChip onlyWhenFull /><button type="button" className="cq-tool" title={`Kampagne einstellen: Kriterien, Prüffragen, Auswertung${campaign ? ` für „${campaign}“` : ""}`} onClick={() => setShowSettings(true)}><Settings2 aria-hidden="true" /><span>Einstellen</span></button></div>}
        </div>
      </div>
      {!agentView && <CallRecheckNotice active={rechecked} onShow={setRechecked} />}
      {!agentView && !quality && <CallServiceWarning />}
      {showPlanned && !agentView && <section className="gq-planned-panel" id="gq-planned" aria-label={PLANNED_LABEL}>
        <div className="gq-hub-head"><b>{PLANNED_LABEL}</b><span>{!planned ? "Wird geladen …" : planned.total ? `${planned.total.toLocaleString("de-DE")} ${planned.total === 1 ? "Gespräch ist" : "Gespräche sind"} zur Freigabe geplant – die früheste zuerst, unabhängig vom Zeitraum oben` : "Keine Freigabe geplant – unabhängig vom Zeitraum oben"}</span><button type="button" className="gq-hub-close" aria-label={`${PLANNED_LABEL} schließen`} onClick={() => setShowPlanned(false)}><X aria-hidden="true" /></button></div>
        <div className="gq-hub-block">
          {planned?.calls.length ? <ul className="gq-planned-list">{planned.calls.map((call) => <li key={call.id}><button type="button" className="gq-outcome-open gq-planned-when" title="Gespräch öffnen" onClick={() => onOpen(call.id)}>{plannedWhen(call.plannedAt)}</button><span className="gq-planned-left">{untilText(call.plannedAt)}</span><span className="gq-planned-what">{call.sell ? "Freigabe & Verkauf" : "Freigabe"}</span><span className="gq-planned-meta">{[call.at ? `Gespräch vom ${wrongMoment(call.at)}` : null, call.campaign, call.agent].filter(Boolean).join(" · ")}</span></li>)}</ul>
            : <p className="gq-hub-empty">{planned ? "Gerade ist keine Freigabe für später geplant. Planen geht im Gespräch unter „Freigabe planen“." : "Wird geladen …"}</p>}
          {planned?.more ? <p className="gq-hub-empty">und {planned.more.toLocaleString("de-DE")} weitere – die frühesten {planned.calls.length} stehen hier.</p> : null}
        </div>
        {planned?.failed.length ? <div className="gq-hub-block"><h3>Geplante Freigabe hat nicht geklappt</h3><ul className="gq-planned-list is-failed">{planned.failed.map((call) => <li key={call.id}><button type="button" className="gq-outcome-open" title="Gespräch öffnen" onClick={() => onOpen(call.id)}>{call.at ? `Gespräch vom ${wrongMoment(call.at)}` : "Gespräch öffnen"}</button><span className="gq-planned-meta">{[call.campaign, call.agent].filter(Boolean).join(" · ")}</span><span className="gq-planned-error">{call.error}</span></li>)}</ul><p className="gq-hub-empty">Bitte von Hand freigeben oder neu planen.</p></div> : null}
      </section>}
      {showHub && !agentView && <section className="gq-hub" id="gq-hub" aria-label={HUB_LABEL}>
        <div className="gq-hub-head"><b>{HUB_LABEL}</b><span>{hubCount ? `${hubCount} ${hubCount === 1 ? "Punkt" : "Punkte"} zu prüfen` : "Nichts zu prüfen"} – für den Zeitraum und die Filter oben</span><button type="button" className="gq-hub-close" aria-label={`${HUB_LABEL} schließen`} onClick={() => setShowHub(false)}><X aria-hidden="true" /></button></div>
        {/* v544: Die Qualitätskontrolle sieht hier nur die fehlgeschlagenen – was an welchen Käufer ging, bleibt bei Inhaber und Admins */}
        {!quality && <div className="gq-hub-block"><h3>Freigegebene Gespräche</h3>
          {outcome && outcome.approved > 0 ? <div className={`gq-outcome-line${outcome.otherBuyer ? " is-warn" : ""}`} role="status"><span><b>{summaryTitle(outcome, false)}</b> {summaryParts(outcome).map((part, index) => <span key={index} className={part.warn ? "gq-outcome-warn" : undefined}>{index ? " · " : ""}{part.text}</span>)}{outcome.sending ? <span className="gq-outcome-busy"> · wird gerade geschickt …</span> : null}</span>{(outcome.missing ?? []).map((item) => <div key={item.name || "ohne"} className="gq-outcome-missing"><span>{missingLine(item)}</span><span className="gq-outcome-actions"><Button size="sm" variant="outline" disabled={sendToBuyer.isPending || outcome.sending} title="Jedes dieser Gespräche bekommt einen eigenen Lead und geht an den Käufer seiner Kampagne – wie bei „Freigeben & verkaufen“. Der Lead beim anderen Käufer bleibt." onClick={() => void askSend(item)}>{outcome.sending || sendToBuyer.isPending ? "Schickt …" : sendLabelFor(item.name)}</Button><Button size="sm" variant="ghost" disabled={markDone.isPending || outcome.sending} title="Der Lead bleibt beim anderen Käufer, es wird nichts geschickt. Am Gespräch lässt es sich zurücknehmen." onClick={() => void askDone(item)}>{DONE_LABEL}</Button></span>{wrongFor(item.name).length ? <span className="gq-outcome-calls">{item.count === 1 ? "Welches:" : "Welche:"} {wrongFor(item.name).map((call, index) => <span key={call.id}>{index ? " · " : ""}<button type="button" className="gq-outcome-open" title={`Gespräch öffnen${call.otherBuyer ? ` – der Lead liegt bei ${call.otherBuyer}` : ""}`} onClick={() => onOpen(call.id)}>{wrongMoment(call.startedAt)}</button></span>)}{item.count > wrongFor(item.name).length ? ` und ${(item.count - wrongFor(item.name).length).toLocaleString("de-DE")} weitere` : ""}</span> : null}</div>)}</div>
            : <p className="gq-hub-empty">{outcomes.isLoading ? "Wird geladen …" : "In diesem Zeitraum gibt es keine freigegebenen Gespräche."}</p>}
        </div>}
        <div className="gq-hub-block"><h3>Fehlgeschlagene Gespräche</h3>
          {failedTotal > 0 || failed?.done ? <div className="gq-result-line gq-failed-line" role="status"><span><b>{failedTotal === 1 ? "1 Gespräch ist fehlgeschlagen" : failedTotal ? `${failedTotal} Gespräche sind fehlgeschlagen` : "Keine offenen fehlgeschlagenen Gespräche"}</b></span>
            {failed?.kinds.length ? <ul className="gq-failed-kinds">{failed.kinds.map((item) => <li key={item.kind}><b>{item.count}</b> {item.label} – <span>{item.hint}</span>{failedCallsLine(failedCalls?.kinds[item.kind])}</li>)}</ul> : null}
            {failedMode && failedTotal > 0 ? <p className="gq-failed-below">{failedTotal === 1 ? "Das Gespräch steht" : `Die ${failedTotal.toLocaleString("de-DE")} Gespräche stehen`} unten in der Liste – wie bei „Freigegeben“. Ein Klick öffnet {failedTotal === 1 ? "es" : "eins"}.</p> : null}
            {failed?.autoRetrying ? <div className="gq-failed-note">{failed.autoRetrying === 1 ? "1 wird" : `${failed.autoRetrying} werden`} gerade von selbst neu versucht (die Aufnahme war noch nicht fertig) – dafür musst du nichts tun.{failedCallsLine(failedCalls?.auto)}</div> : null}
            {failed?.retry ? <p className="gq-failed-progress">{retryProgressLine(failed.retry)}</p> : null}
            {failed?.done ? <div className="gq-failed-done">{failedDoneLine(failed.done)}.{!quality && <> <button type="button" className="gq-outcome-undo" disabled={undoFailedDone.isPending} onClick={() => undoFailedDone.mutate(outcomeFilter)}>zurücknehmen</button></>}{failedCallsLine(failedCalls?.done, true)}</div> : null}
            {quality && failedTotal > 0 ? <p className="gq-failed-note">Öffne ein Gespräch, um es anzuhören und von Hand zu entscheiden. Neu bewerten oder als erledigt markieren kann ein Admin.</p> : null}
            {failedTotal > 0 && !quality && <span className="gq-outcome-actions"><Button size="sm" variant="outline" disabled={retryFailed.isPending || Boolean(failed?.retry?.running) || (failed ? failed.actionable === 0 : false)} onClick={() => retryFailed.mutate({ campaign: campaign || null, agentName: agent || null, ...callRangeInput(range), categoryIds: categoryIds.length ? categoryIds : null })}>{retryFailed.isPending || failed?.retry?.running ? "Läuft …" : "Fehlgeschlagene neu bewerten"}</Button>
              {/* v525 (Wunsch vom 17.12., 15:30: „die werden als fehlgeschlagen angezeigt, ich will dass man das erledigen kann“) */}
              <Button size="sm" variant="ghost" className="gq-failed-done-button" disabled={markFailedDone.isPending || Boolean(failed?.retry?.running) || !failed || failed.actionable === 0} title={FAILED_DONE_HINT} onClick={() => void askFailedDone()}>{DONE_LABEL}</Button></span>}</div>
            : <p className="gq-hub-empty">Keine fehlgeschlagenen Gespräche.</p>}
        </div>
      </section>}
      {rechecked && <div className="gq-result-line"><span>Die Liste zeigt nur Gespräche, deren Entscheidung die Nachprüfung geändert hat – {rows.length === 1 ? "1 Gespräch" : `${rows.length} Gespräche`}.</span><button type="button" className="gq-link" onClick={() => setRechecked(false)}>Alle zeigen</button></div>}
      {searchTerm && <div className="gq-result-line gq-search-line"><span>Suche nach „{searchTerm}“: <span className="gq-search-hits" role="status">{calls.isPlaceholderData ? "sucht …" : `${rows.length === 1 ? "1 Gespräch" : `${rows.length}${rows.length >= limit ? "+" : ""} Gespräche`} gefunden`}</span></span>{rows.length > 0 && <button type="button" className="gq-link" onClick={onClearSearch}>Suche leeren</button>}</div>}
      {decision && <div className="gq-result-line"><span>{decision === FAILED_FILTER ? "Die Liste zeigt nur fehlgeschlagene Gespräche" /* v577 */ : decision === BY_HAND ? "Die Liste zeigt nur Gespräche, die ein Mensch von Hand freigegeben hat" : `Die Liste zeigt nur Gespräche mit dem Ergebnis „${FILTER_LABEL[decision]}“`} – {rows.length === 1 ? "1 Gespräch" : `${rows.length} Gespräche`}.{decision === FAILED_FILTER && failed?.done ? " Als erledigt markierte stehen nicht dabei." : ""}</span><button type="button" className="gq-link" onClick={() => pickDecision("")}>Alle zeigen</button></div>}
      {bulkResult && <div className="cq-bulk-result" role="status"><header><strong>{bulkResult.done ? `${bulkResult.done.toLocaleString("de-DE")} ${BULK_WORD[bulkResult.decision]}, ${bulkResult.failed.toLocaleString("de-DE")} nicht` : `Keins ${BULK_WORD[bulkResult.decision]}`} – warum:</strong><button type="button" aria-label="Ergebnis schließen" onClick={() => setBulkResult(null)}><X /></button></header>
        <ul>{bulkResult.results.filter((row) => !row.ok).map((row) => { const call = rows.find((item) => item.id === row.callId); return <li key={row.callId}><button type="button" className="gq-link" onClick={() => onOpen(row.callId)}>{call ? `Gespräch vom ${new Date(call.startedAt ?? call.createdAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${call.campaign ? ` · ${call.campaign}` : ""}` : `Gespräch ${row.callId}`}</button><span>{row.message}</span></li>; })}</ul></div>}
      {selected.size > 0 && <div className="cq-bulk gq-bulk"><b>{selected.size} ausgewählt</b>
        {/* v572: entscheiden wie bei einem einzelnen Gespräch */}<Button size="sm" className="flux-button cq-bulk-approve" disabled={Boolean(bulkProgress)} onClick={() => void askDecide("freigegeben")}>{bulkBusy("freigegeben", "Freigeben", "Gebe frei …")}</Button><Button size="sm" variant="outline" className="cq-bulk-check" disabled={Boolean(bulkProgress)} onClick={() => void askDecide("pruefen")}>{bulkBusy("pruefen", "Zur Prüfung", "Setze …")}</Button><Button size="sm" variant="outline" className="cq-bulk-reject" disabled={Boolean(bulkProgress)} onClick={() => void askDecide("zurueckgewiesen")}>{bulkBusy("zurueckgewiesen", "Zurückweisen", "Weise zurück …")}</Button>
        <Button size="sm" variant="outline" className="cq-bulk-reevaluate" disabled={reevaluateMany.isPending} title="Die ausgewählten Gespräche nach den aktuellen Regeln der Kampagne neu bewerten" onClick={() => reevaluateMany.mutate({ callIds: Array.from(selected) })}>{reevaluateMany.isPending ? "Starte …" : "Neu bewerten"}</Button><Button size="sm" variant="outline" className="gq-danger" disabled={removeMany.isPending} onClick={async () => { if (!(await confirmAction(`${selected.size} ${selected.size === 1 ? "Gespräch" : "Gespräche"} samt Transkript, Bewertung und hochgeladenen Aufnahmen endgültig löschen? Kontakte/Leads bleiben erhalten.`, { confirmLabel: "Löschen", danger: true }))) return; removeMany.mutate({ callIds: Array.from(selected) }); }}>{removeMany.isPending ? "Lösche …" : "Ausgewählte löschen"}</Button><button type="button" className="gq-link" onClick={() => setSelected(new Set())}>Auswahl aufheben</button></div>}
      {rows.length > 0 && <div className="gq-table-wrap"><table className={`flux-table no-stack gq-table${quality ? " is-view" : ""}`}>
        <thead><tr>
          {!quality && <th className="gq-col-check"><input type="checkbox" aria-label="Alle auswählen" checked={allSelected} onChange={(event) => setSelected(event.target.checked ? new Set(rows.map((row) => row.id)) : new Set())} /></th>}
          <th className="cq-th-ampel" title="Grün: alle entscheidenden Prüffragen sind mit Ja beantwortet – freigegeben. Orange: mindestens eine ist unklar – bitte reinhören. Rot: mindestens eine wurde mit Nein beantwortet – zurückgewiesen. Neben dem Smiley steht, um welche Frage es geht. Darunter, wie viele aller Prüffragen erfüllt sind.">Ampel <span className="cq-th-info" aria-hidden="true">ⓘ</span></th>
          <th>Uhrzeit</th><th>Gespräch</th><th>Agent, Kampagne</th><th>Ergebnis</th><th className="gq-col-go"><span className="sr-only">Öffnen</span></th>
        </tr></thead>
        {days.map((day, dayIndex) => <tbody key={`${day.key}-${dayIndex}`}>
          <tr className="gq-day"><th colSpan={quality ? 6 : 7} scope="rowgroup"><span className="gq-day-line"><span className="gq-day-name">{day.label}</span>{day.sub && <span className="gq-day-date">{day.sub}</span>}<span className="gq-day-count">{day.rows.length === 1 ? "1 Gespräch" : `${day.rows.length} Gespräche`}</span>{!decision && day.rows.length > 1 && <Split approved={day.rows.filter((row) => row.decision === "freigegeben").length} review={day.rows.filter((row) => row.decision === "pruefen").length} rejected={day.rows.filter((row) => row.decision === "zurueckgewiesen").length} open={day.rows.filter((row) => !["freigegeben", "pruefen", "zurueckgewiesen"].includes(row.decision)).length} />}</span></th></tr>
          {day.rows.map((call) => { const started = call.startedAt ? new Date(call.startedAt) : null; const contact = call.leadName ?? call.rawContactName ?? null; const note = statusNote(call.status); const error = (call as { error?: string | null }).error ?? null; const optIn = (call as { optIn?: { status: OptInStatus; kind: OptInKind; buyerName: string | null; missing: string[] } | null }).optIn ?? null;
            // Zweite Zeile: worum es ging (Zusammenfassung der KI) – oder was gerade mit dem Gespräch passiert
            const gist = call.status === "fehlgeschlagen" && error ? ((call as { failedDoneAt?: unknown }).failedDoneAt ? { cls: "", text: `Erledigt · ${error}` } /* v525 */ : { cls: "is-warn", text: error }) : call.status !== "bewertet" && (error?.startsWith("Tagesgrenze der KI erreicht") || error?.startsWith(OUTAGE_WAIT_PREFIX)) ? { cls: "is-warn", text: `Wartet: ${error}` } : note ? { cls: note.cls, text: note.text } : call.summary ? { cls: "", text: call.summary } : call.nextStep ? { cls: "", text: call.nextStep } : null;
            return <tr key={call.id} className={`gq-call is-${moodOf(shownDecision(call))} ${selected.has(call.id) ? "is-selected" : ""}`} tabIndex={0} aria-label={`Gespräch ${started ? `${day.label}, ${timeText(started)} Uhr` : "ohne Uhrzeit"}${contact ? `, ${contact}` : ""} – öffnen`} onClick={() => onOpen(call.id)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpen(call.id); } }}>
              {!quality && <td className="gq-col-check" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label="Gespräch auswählen" checked={selected.has(call.id)} onChange={(event) => toggle(call.id, event.target.checked)} /></td>}
              <td className="gq-ampel"><MoodFace call={shownDecision(call)} percent layout="row" /></td>
              <td className="gq-time"><b>{started ? <>{timeText(started)}<span> Uhr</span></> : "–"}</b>{typeof call.durationSeconds === "number" && call.durationSeconds > 0 ? <small>{clockText(call.durationSeconds)} Min</small> : null}</td>
              <td className="gq-talkcell">
                <span className="gq-who-line"><b>{contact ?? (isHiddenContact(call.phone) ? "Ohne Namen" /* v483: Kontaktdaten verborgen */ : call.phone) ?? "Unbekannt"}</b>{call.leadPublicId ? <span className="gq-lead-id" title="Diesem Lead zugeordnet">{call.leadPublicId}</span> : call.rawContactName ? <span className="gq-raw" title={rawTagHint(call.decision)}>{call.decision === "zurueckgewiesen" ? "Kein Lead" : "Noch kein Lead"}</span> : null}{contact && call.phone && !isHiddenContact(call.phone) /* v483: verborgen – dann gar nicht */ ? <span className="gq-phone">{call.phone}</span> : null}{call.category && <span className="gq-chip is-cat cq-category" title="Lead-Kategorie – von der KI aus dem Gespräch erkannt">{call.category.emoji ? `${call.category.emoji} ` : ""}{call.category.name}</span>}</span>
                {gist && <span className={`gq-summary ${gist.cls}`} title={gist.text}>{gist.text}</span>}
              </td>
              <td className="gq-agent"><span className="gq-agent-cell">{call.agentName ? <AgentFace name={call.agentName} avatarUrl={pictureOf(call.agentName)} /> : <span className="gq-who is-none" aria-hidden="true">–</span>}<span className="gq-agent-lines"><b className={call.agentName ? "" : "gq-none"} title={(call as { agentAlias?: string | null }).agentAlias ? `Am Telefon: ${(call as { agentAlias?: string | null }).agentAlias}` : undefined}>{call.agentName ?? "Ohne Agent"}</b><small title={`Kampagne: ${call.campaign ?? call.provider}`}>{call.campaign ?? call.provider}</small></span></span></td>
              <td className="gq-result"><span className={`gq-pill is-${call.decision}`}>{decisionLabel[call.decision]}{call.decidedBy === "manuell" ? <i title="Von Hand entschieden"> · von Hand</i> : call.handDecided ? <i title="Das Ergebnis kam aus einer Prüffrage, die von Hand geändert wurde"> · Prüffrage von Hand</i> /* v547 */ : null}</span>{call.status === "fehlgeschlagen" && !(call as { failedDoneAt?: unknown }).failedDoneAt ? <span className="gq-failed-tag" title={error ?? "Fehlgeschlagen"}><TriangleAlert aria-hidden="true" />Fehlgeschlagen</span> /* v577 */ : null}{call.decision === "freigegeben" && call.leadOutcome && !agentView && !quality ? (() => { const line = outcomeLine(call.leadOutcome); return <span className={`gq-outcome is-${line.tone}`} title={call.leadOutcome.kind === "anderer_kaeufer" ? "Der Lead dieses Kunden liegt bei einem anderen Käufer – beim Käufer der Kampagne ist nichts angekommen. Über der Liste: „An … schicken“ oder „Erledigt“." : undefined}>{line.text}{call.leadOutcome.kind === "erledigt" ? <button type="button" className="gq-outcome-undo" disabled={undoDone.isPending} onClick={(event) => { event.stopPropagation(); undoDone.mutate({ callId: call.id }); }} onKeyDown={(event) => event.stopPropagation()}>zurücknehmen</button> : null}</span>; })() : null}{call.plannedReleaseAt ? <span className="gq-planned" title={`Freigabe geplant: ${berlinMoment(call.plannedReleaseAt)}`}><AlarmClock aria-hidden="true" />{plannedShort(call.plannedReleaseAt)}</span> : null}{heldByTraining(call) && call.aiDecision ? <span className={`gq-ai-hint is-${call.aiDecision}`} title="Vorschlag der KI – in der Einarbeitung entscheidet ein Mensch, nachdem er das Gespräch angehört hat">KI: {CHOICE_LABEL[call.aiDecision].toLowerCase()}</span> : null}{call.recheckFrom ? <span className="gq-rechecked" title={`Durch die Nachprüfung geändert – vorher „${decisionLabel[call.recheckFrom] ?? call.recheckFrom}“. Grund: ${call.nextStep ?? ""}`}>nachgeprüft</span> : null}{optIn && <span className="gq-optin"><OptInBadge status={optIn.status} kind={optIn.kind} buyerName={optIn.buyerName} missing={optIn.missing} compact /></span>}</td>
              <td className="gq-col-go" aria-hidden="true"><ChevronRight /></td>
            </tr>; })}
        </tbody>)}
      </table></div>}
      {cut && <div className="gq-more" role="status"><span>Die Liste zeigt die neuesten <b>{rows.length}</b> von <b>{expected}</b> Gesprächen.</span>{limit < LIST_MAX ? <button type="button" className="gq-link" disabled={calls.isFetching} onClick={() => setLimit((current) => Math.min(LIST_MAX, current + LIST_STEP))}>{calls.isFetching ? "Lädt …" : `Weitere ${Math.min(LIST_STEP, expected - rows.length, LIST_MAX - limit)} zeigen`}</button> : <span>Für ältere Gespräche bitte Zeitraum, Kampagne oder Agent eingrenzen.</span>}</div>}
      {!rows.length && searchTerm && !calls.isLoading ? <p className="gq-empty">Zur Suche „{searchTerm}“ gibt es kein Gespräch{hasCallRange(range) ? " im gewählten Zeitraum" : ""}{decision || campaign || agent || categoryIds.length ? " mit diesen Filtern" : ""}. Gesucht wird in Name, Rufnummer, Agent, Kampagne, Kurzfassung und im Text des Gesprächs. <button type="button" className="gq-link" onClick={onClearSearch}>Suche leeren</button></p> : null}
      {!rows.length && !(searchTerm && !calls.isLoading) && <p className="gq-empty">{calls.isLoading ? "Gespräche werden geladen …" : failedMode ? <>Keine fehlgeschlagenen Gespräche{campaign ? ` in der Kampagne „${campaign}“` : ""}{agent ? ` von ${agent}` : ""}{hasCallRange(range) ? " im gewählten Zeitraum" : ""}{categoryIds.length ? (categoryIds.length === 1 ? " in dieser Kategorie" : " in diesen Kategorien") : ""}.{failed?.done ? " Als erledigt markierte stehen in der Übersicht darüber." : ""}</> /* v577 */ : <>Noch keine Gespräche{decision ? (decision === BY_HAND ? ", die von Hand freigegeben wurden," : ` mit dem Ergebnis „${FILTER_LABEL[decision]}“`) : ""}{campaign ? ` in der Kampagne „${campaign}“` : ""}{agent ? ` von ${agent}` : ""}{hasCallRange(range) ? " im gewählten Zeitraum" : ""}{categoryIds.length ? (categoryIds.length === 1 ? " in dieser Kategorie" : " in diesen Kategorien") : ""}. Sobald der Dialer Gespräche meldet, erscheinen sie hier{quality ? "." : " – oder teste die Bewertung unter „Controlling“ → „Aufnahmen testen“."}</>}</p>}
    </section>
    <Dialog open={showSettings} onOpenChange={closeSettings}><DialogContent className="cq-dialog" onInteractOutside={(event) => event.preventDefault()}><DialogHeader><DialogTitle>Kampagne einstellen</DialogTitle><DialogDescription>{campaign ? `„${campaign}“` : "Standard"} – Kriterien, Prüffragen und Auswertung. Einmal einstellen, danach läuft die Bewertung automatisch.</DialogDescription></DialogHeader>{showSettings && <CampaignPanel campaigns={campaigns.data ?? []} campaign={campaign} onSelect={onCampaign} onChanged={() => campaigns.refetch()} onDirty={(dirty) => { settingsDirty.current = dirty; }} />}</DialogContent></Dialog></>;
}

/**
 * v524 (Wunsch vom 17.12., 15:26: „mach Aufnahmen testen zurück zu Dialer und Bewertung und benenne das um“): „Aufnahmen testen“ ist ein eigener Punkt in
 * „Einrichtung“ (bis v523 ein Knopf über der Liste der Gespräche mit eigenem Fenster). Datei hochladen oder Links einfügen – das Ergebnis steht danach unter „Gespräche“.
 */
function CallImportPanel() {
  const utils = trpc.useUtils();
  const [linkText, setLinkText] = useState(""); const [linkAgent, setLinkAgent] = useState(""); const [linkCampaign, setLinkCampaign] = useState("");
  const fileInput = useRef<HTMLInputElement>(null); const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null); const [dropOver, setDropOver] = useState(false);
  const importFile = trpc.leadops.importRecordingFile.useMutation();
  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length) return; const list = Array.from(files).slice(0, 20); setUploading({ done: 0, total: list.length }); let ok = 0; let dup = 0;
    for (const file of list) {
      try {
        const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden.")); reader.readAsDataURL(file); });
        const result = await importFile.mutateAsync({ fileName: file.name, mimeType: file.type || "audio/mpeg", base64, agentName: linkAgent.trim() || null, campaign: linkCampaign.trim() || null });
        if (result.duplicate) dup += 1; else ok += 1;
      } catch (error) { toast.error(`${file.name}: ${error instanceof Error ? error.message : "Fehler"}`); }
      setUploading((current) => (current ? { ...current, done: current.done + 1 } : current));
    }
    setUploading(null); if (fileInput.current) fileInput.current.value = "";
    if (ok) toast.success(`${ok} Aufnahme${ok === 1 ? "" : "n"} hochgeladen – Text und Bewertung folgen in etwa einer halben Minute, das Ergebnis steht dann unter „Gespräche“.${dup ? ` ${dup} ${dup === 1 ? "war" : "waren"} schon da.` : ""}`); else if (dup) toast.info("Diese Aufnahmen sind schon da – sie stehen unter „Gespräche“.");
    utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate();
  };
  const importLinks = trpc.leadops.importRecordingLinks.useMutation({ onSuccess: (result) => { const retried = (result as { retried?: number }).retried ?? 0; const ok = result.created + retried > 0; toast[ok ? "success" : "error"](ok ? `${result.created ? `${result.created} Aufnahme${result.created === 1 ? "" : "n"} angelegt` : ""}${result.created && retried ? ", " : ""}${retried ? `${retried} fehlgeschlagene${retried === 1 ? "" : ""} Aufnahme${retried === 1 ? "" : "n"} wird erneut geholt` : ""} – Text und Bewertung folgen in etwa einer halben Minute, das Ergebnis steht dann unter „Gespräche“.${result.duplicates ? ` ${result.duplicates} ${result.duplicates === 1 ? "war" : "waren"} schon fertig bewertet.` : ""}` : result.duplicates ? "Diese Links sind schon bewertet – du findest sie unter „Gespräche“." : "Kein Link erkannt – bitte eine Adresse je Zeile (beginnt mit https://)."); if (ok) setLinkText(""); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); }, onError: (error) => toast.error(error.message) });
  const campaigns = trpc.leadops.listCallQaCampaigns.useQuery(undefined, { retry: false });
  const agentNames = trpc.leadops.callAgentNames.useQuery(undefined, { retry: false, staleTime: 60_000 });
  return <>
      <div className="cq-links gi">
        <div className="gi-ways">
          <section className="gi-way" aria-labelledby="gi-h-file"><h3 id="gi-h-file">Datei hochladen<span className="gi-tag">am sichersten</span></h3>
            <div className={`cq-upload gi-drop ${dropOver ? "is-over" : ""}`} onDragOver={(event) => { event.preventDefault(); setDropOver(true); }} onDragLeave={() => setDropOver(false)} onDrop={(event) => { event.preventDefault(); setDropOver(false); void uploadFiles(event.dataTransfer.files); }}>
              <input ref={fileInput} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm" multiple className="hidden" onChange={(event) => void uploadFiles(event.target.files)} />
              <span className="gi-drop-icon"><Upload aria-hidden="true" /></span>
              <b>{uploading ? `Lade hoch … ${uploading.done} von ${uploading.total}` : "Aufnahmen hierher ziehen"}</b>
              <small>mp3, wav, m4a oder ogg, bis 24 MB je Datei, mehrere auf einmal</small>
              <button type="button" className="gs-btn" disabled={Boolean(uploading)} onClick={() => fileInput.current?.click()}>{uploading ? "Bitte warten …" : "Datei auswählen"}</button>
              {uploading && <i className="gi-progress" aria-hidden="true"><i style={{ width: `${Math.round((uploading.done / Math.max(1, uploading.total)) * 100)}%` }} /></i>}
            </div>
            <p className="gi-hint">So geht es: im Dialer auf den Link der Aufnahme klicken, die Datei herunterladen und hier hochladen.</p>
          </section>
          <section className="gi-way" aria-labelledby="gi-h-link"><h3 id="gi-h-link">Link einfügen</h3>
            <textarea className="gs-textarea gi-links" aria-label="Links zu Aufnahmen" value={linkText} placeholder={"https://…/getSound.aspx?token=…\nhttps://…/aufnahme-2.mp3 | +49 170 1234567 | Termin vereinbart"} onChange={(event) => setLinkText(event.target.value)} spellCheck={false} />
            <p className="gi-hint">Eine Adresse je Zeile. Dahinter geht optional <code>| Rufnummer</code> (ordnet den Kontakt zu) und <code>| Notiz</code>.</p>
            <Button className="flux-button" size="sm" onClick={() => importLinks.mutate({ text: linkText, agentName: linkAgent.trim() || null, campaign: linkCampaign.trim() || null })} disabled={importLinks.isPending || !/https?:\/\//.test(linkText)}>{importLinks.isPending ? "Lege an …" : "Aufnahmen holen und bewerten"}</Button>
          </section>
        </div>
        <div className="gi-meta"><label className="gs-field">Agent<Input value={linkAgent} placeholder="optional" list="gi-agents" onChange={(event) => setLinkAgent(event.target.value)} /></label><label className="gs-field">Kampagne<Input value={linkCampaign} placeholder="Standard: Aufnahmen-Test" list="gi-campaigns" onChange={(event) => setLinkCampaign(event.target.value)} /></label><p>Gilt für beide Wege. Ohne Angabe landet alles in der Kampagne „Aufnahmen-Test“. Anhören geht danach direkt im Gespräch.</p>
          <datalist id="gi-agents">{(agentNames.data ?? []).map((item) => <option key={item.name} value={item.name} />)}</datalist><datalist id="gi-campaigns">{(campaigns.data ?? []).filter((item) => item.name).map((item) => <option key={item.name} value={item.name} />)}</datalist></div>
      </div>
  </>;
}

/** Kampagne wählen, ihre Qualifizierungsfragen pflegen und die Auswertung (Ja-Anteil je Frage) sehen. */
type Rule = "ko" | "required" | "review" | "info"; // v452: „Prüfen“ – Nein = zur Prüfung
type Scope = QuestionScope; // v467: auch Energieberatung und Wintergarten
const RULE_SHORT: Record<Rule, string> = { ko: "K.-o.", required: "Pflicht", review: "Prüfen", info: "Info" };
type CriterionDraft = { key?: string; label: string; description: string; weight: number };
type QuestionDraft = { key?: string; label: string; rule: Rule; hint: string; onlyFor: Scope | null };
/** „Leads aus dieser Kampagne gehen an“: ein Käufer für die Kampagne – dann bekommen nur er ihre Leads. */
function CampaignBuyer({ campaign, buyerUserId, dialerNames, ready, onChanged }: { campaign: string; buyerUserId: number | null; dialerNames: string[]; ready: boolean; onChanged: () => void }) {
  const pickers = trpc.leadops.chainPickers.useQuery(undefined, { retry: false });
  const buyers = pickers.data?.buyers ?? [];
  const setBuyer = trpc.leadops.setCallQaCampaignBuyer.useMutation({ onSuccess: (result) => { toast.success(result.buyerName ? `Leads aus „${result.campaign}“ gehen ab jetzt nur an ${result.buyerName}.` : `Leads aus „${result.campaign}“ gehen wieder an alle passenden Käufer.`); onChanged(); }, onError: (error) => toast.error(error.message) });
  const current = buyerUserId ? buyers.find((buyer) => buyer.userId === buyerUserId) : undefined;
  return <div className="cq-buyer mt-3">
    <label className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Leads aus dieser Kampagne gehen an
      <select className="filter-select h-9 cq-campaign-buyer" aria-label="Käufer dieser Kampagne" value={buyerUserId ?? ""} disabled={!ready || setBuyer.isPending} onChange={(event) => setBuyer.mutate({ campaign, buyerUserId: event.target.value ? Number(event.target.value) : null })}>
        <option value="">alle passenden Käufer</option>
        {buyers.map((buyer) => <option key={buyer.userId} value={buyer.userId}>{buyer.company}</option>)}
        {buyerUserId && !current ? <option value={buyerUserId}>Käufer {buyerUserId}</option> : null}
      </select>
    </label>
    <p className="mt-1 text-xs text-slate-500">{buyerUserId ? `Nur ${current?.company ?? "dieser Käufer"} bekommt Leads aus „${campaign}“ – andere Käufer nicht, auch wenn ihre Auslieferung passt. Leads aus anderen Kampagnen bekommt ${current?.company ?? "er"} nicht.` : "Leads aus dieser Kampagne gehen an jeden Käufer, dessen Auslieferung oder Lieferkette passt – außer an Käufer, die fest zu einer anderen Kampagne gehören."}{dialerNames.length ? ` Im Dialer: ${dialerNames.map((name) => `„${name}“`).join(", ")}.` : ""}</p>
  </div>;
}

/** v473: klare Worte – „(Standard)“ las sich wie eine feste Zuordnung. „nicht zugeordnet“ heißt: Die Gespräche landen nur über das Feld „Neue Gespräche vom Dialer landen in“ dort. */
const VIA_TEXT: Record<DialerCampaignVia, string> = { zuordnung: "zugeordnet", name: "gleicher Name", standard: "nicht zugeordnet", dialer: "nicht zugeordnet – eigene Kampagne", keine: "" };
/**
 * „Kampagnen vom Dialer“: So heißen die Kampagnen im Dialer – je Name, wie viele Gespräche kamen und wo sie bei uns landen.
 * Zuordnen = die Gespräche dieser Dialer-Kampagne landen in der gewählten Kampagne (deren Regeln und Käufer); die bisherigen kommen mit.
 */
function DialerCampaignMap({ campaigns, defaultCampaign, onChanged }: { campaigns: string[]; defaultCampaign: string | null; onChanged: () => void }) {
  const list = trpc.leadops.listDialerCampaignNames.useQuery(undefined, { retry: false });
  const assign = trpc.leadops.assignDialerCampaign.useMutation({ onSuccess: (result) => { toast.success(`Gespräche aus „${result.dialerName}“ landen ab jetzt in „${result.campaign}“${result.moved ? ` – ${result.moved} ${result.moved === 1 ? "bisheriges Gespräch" : "bisherige Gespräche"} verschoben` : ""}.${result.inheritedFrom ? ` Die neue Kampagne hat die Prüffragen und Kriterien von „${result.inheritedFrom}“ übernommen.` : ""}${result.reverted ? ` ${result.reverted} ${result.reverted === 1 ? "Nachprüfung" : "Nachprüfungen"} mit Fragen, die es dort nicht gibt, zurückgenommen.` : ""}`); list.refetch(); onChanged(); }, onError: (error) => toast.error(error.message) });
  const rows = list.data ?? [];
  if (!list.data) return null; // lädt noch oder kein Zugriff
  if (!rows.length) return <div className="cq-dialer-map is-empty mt-3"><span className="cq-field-label">Kampagnen vom Dialer</span><p className="mt-1 text-xs text-slate-500">Noch kein Gespräch mit Kampagnenname vom Dialer. Schickt der Dialer den Namen seiner Kampagne mit (Feld „campaign“), stehen die Namen hier – dann ordnest du jede einer Kampagne zu.{defaultCampaign ? ` Bis dahin landen alle Gespräche in „${defaultCampaign}“.` : ""}</p></div>;
  const names = Array.from(new Set(campaigns.filter(Boolean))).sort((a, b) => a.localeCompare(b, "de"));
  const choose = async (row: (typeof rows)[number], value: string) => {
    const target = value === "__neu__" ? row.name : value || null;
    const fresh = value === "__neu__";
    const question = target
      ? fresh
        ? `Neue Kampagne „${target}“ für die Gespräche aus „${row.name}“ (Dialer) anlegen? ${row.rulesFrom ? `Sie übernimmt die Prüffragen und Kriterien von „${row.rulesFrom}“` : "Sie startet mit den Standard-Prüffragen und -Kriterien"} – die Bewertung bleibt gleich. Die ${row.calls} bisherigen kommen mit.`
        : `Gespräche aus „${row.name}“ (Dialer) ab jetzt in „${target}“ einsortieren? Die ${row.calls} bisherigen kommen mit – dann gelten die Regeln von „${target}“: fehlende Prüffragen werden nachgeholt (nur strenger), Nachprüfungen mit Fragen, die es dort nicht gibt, werden zurückgenommen.`
      : `Zuordnung von „${row.name}“ lösen? Neue und bisherige Gespräche daraus landen dann wieder dort, wo sie ohne Zuordnung hinkommen${defaultCampaign ? ` (meist „${defaultCampaign}“)` : ""}.`;
    if (!(await confirmAction(question, { confirmLabel: target ? "Zuordnen" : "Lösen" }))) return;
    assign.mutate({ dialerName: row.name, campaign: target, moveExisting: true });
  };
  return <div className="cq-dialer-map mt-3">
    <span className="cq-field-label">Kampagnen vom Dialer</span>
    <p className="mt-1 text-xs text-slate-500">So heißen die Kampagnen im Dialer. Ordne jede einer Kampagne hier zu – dann gelten deren Prüffragen und deren Käufer.{defaultCampaign ? ` Ohne Zuordnung landen sie in „${defaultCampaign}“.` : ""}</p>
    <div className="cq-dialer-rows mt-2">
      {rows.map((row) => <div key={row.name} className="cq-dialer-row">
        <div className="cq-dialer-name"><b>{row.name}</b><small>{row.calls} {row.calls === 1 ? "Gespräch" : "Gespräche"}{row.lastAt ? ` · zuletzt ${new Date(row.lastAt).toLocaleDateString("de-DE")}` : ""}</small></div>
        <span className="cq-dialer-arrow" aria-hidden="true">→</span>
        <select className="filter-select h-9 cq-dialer-target" aria-label={`Kampagne für „${row.name}“`} value={row.via === "zuordnung" ? row.target ?? "" : ""} disabled={assign.isPending} onChange={(event) => { void choose(row, event.target.value); }}>
          <option value="">{row.via === "zuordnung" ? "keine Zuordnung" : row.via === "name" ? `„${row.target ?? row.name}“ (gleicher Name)` : `Nicht zugeordnet – landet in „${row.target ?? row.name}“`}</option>
          {names.map((name) => <option key={name} value={name}>{name}</option>)}
          {/* v565 (Wunsch vom 28.12., 15:11: „wieso steht da neue Kampagne Hyper Energie noch, das soll weg“): nur, solange die Dialer-Kampagne nirgends hingehört */}
          {row.via !== "zuordnung" && !names.some((name) => campaignKey(name) === campaignKey(row.name)) ? <option value="__neu__">Neue Kampagne „{row.name}“</option> : null}
        </select>
        <span className={`cq-dialer-state${row.via === "standard" || row.via === "dialer" ? " is-open" : ""}`}>{row.via === "zuordnung" ? "zugeordnet" : VIA_TEXT[row.via]}{row.elsewhere ? ` · ${row.elsewhere} ${row.elsewhere === 1 ? "liegt" : "liegen"} noch woanders` : ""}</span>
        {/* v473: Ohne feste Zuordnung hängt es am Feld oben – oder die Gespräche landen in einer eigenen Kampagne ohne die Prüffragen und den Käufer des Kunden */}
        {row.via === "standard" ? <small className="cq-dialer-warn">Nur über das Feld „Neue Gespräche vom Dialer landen in“. Wähle im Auswahlfeld die Kampagne, dann ist es fest.</small> : row.via === "dialer" ? <small className="cq-dialer-warn">Neue Gespräche landen in einer eigenen Kampagne „{row.target ?? row.name}“ – ohne die Prüffragen und den Käufer einer Kampagne hier.{row.rulesFrom && campaignKey(row.rulesFrom) !== campaignKey(row.target ?? row.name) ? ` Bisher lagen sie in „${row.rulesFrom}“ – wähle sie im Auswahlfeld aus.` : " Wähle im Auswahlfeld die Kampagne aus."}</small> : null}
      </div>)}
    </div>
  </div>;
}

/**
 * Einstellungen einer Kampagne – alles direkt als Felder änderbar: Name, Kriterien (mit Vorgaben für die KI) und Prüffragen.
 * Gespeichert wird je Bereich mit „Änderungen speichern“; solange nichts geändert ist, bleibt der Knopf grau.
 */
function CampaignPanel({ campaigns, campaign, onSelect, onChanged, onDirty }: { campaigns: Array<{ id: number | null; name: string; questions: Array<{ key: string; label: string; rule?: Rule; hint?: string; onlyFor?: Scope | null }>; custom: boolean }>; campaign: string; onSelect: (name: string) => void; onChanged: () => void; onDirty?: (dirty: boolean) => void }) {
  const utilsPanel = trpc.useUtils();
  const summary = trpc.leadops.callQaCampaignSummary.useQuery({ campaign: campaign || null }, { retry: false });
  const current = campaigns.find((item) => item.name === campaign);
  const questions = summary.data?.questions ?? current?.questions ?? [];
  const criteria = summary.data?.criteria ?? []; const criteriaCustom = summary.data?.criteriaCustom ?? false;
  const refreshLists = () => { onChanged(); summary.refetch(); utilsPanel.leadops.listCalls.invalidate(); utilsPanel.leadops.callStatistics.invalidate(); };

  // Name der Kampagne
  const [nameDraft, setNameDraft] = useState(campaign); const [newName, setNewName] = useState(""); const draftsDirty = useRef(false);
  useEffect(() => { setNameDraft(campaign); }, [campaign]);
  const nameChanged = Boolean(campaign) && nameDraft.trim().length > 0 && nameDraft.trim() !== campaign;
  const rename = trpc.leadops.renameCallCampaign.useMutation({ onSuccess: (result, variables) => { toast.success(result.merged ? `„${variables.from}“ in „${variables.to}“ aufgegangen – ${result.calls} Gespräche umgehängt.` : `Kampagne heißt jetzt „${variables.to}“ (${result.calls} Gespräche).`); onSelect(variables.to); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const saveName = () => { if (!nameChanged || rename.isPending) return; if (draftsDirty.current) return void toast.error("Speichere zuerst deine Änderungen bei Kriterien und Prüffragen (oder setze sie zurück) – danach den Namen."); rename.mutate({ from: campaign, to: nameDraft.trim() }); };
  const removeCampaign = trpc.leadops.deleteCallCampaign.useMutation({ onSuccess: (result, variables) => { toast.success(`Kampagne „${variables.name}“ gelöscht – ${result.deletedCalls} ${result.deletedCalls === 1 ? "Gespräch" : "Gespräche"} entfernt.`); onSelect(""); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const setDefault = trpc.leadops.setCallQaDefaultCampaign.useMutation({ onSuccess: (result) => { /* v473: Was bisher nur über dieses Feld einsortiert wurde, bleibt, wo es ist (fest zugeordnet) – das steht dabei; die Liste darunter lädt neu */ const kept = result.kept?.length ? ` ${result.kept.map((item) => `„${item.dialerName}“ bleibt bei „${item.campaign}“`).join(", ")} – jetzt fest zugeordnet.` : ""; toast.success(`${result.defaultCampaign ? `Neue Gespräche vom Dialer landen ab jetzt in „${result.defaultCampaign}“.` : "Neue Gespräche behalten die Kampagne, die der Dialer mitschickt."}${kept}`, { duration: kept ? 9000 : 4000 }); summary.refetch(); utilsPanel.leadops.listDialerCampaignNames.invalidate(); }, onError: (error) => toast.error(error.message) });

  // Kriterien + Vorgaben für die KI: Entwurf folgt dem gespeicherten Stand, bis man etwas ändert
  const criteriaSource = JSON.stringify({ rows: criteria.map((item): CriterionDraft => ({ key: item.key, label: item.label, description: item.description ?? "", weight: item.weight })), instructions: summary.data?.instructions ?? "" });
  const [criteriaDraft, setCriteriaDraft] = useState<CriterionDraft[]>([]); const [instructionsDraft, setInstructionsDraft] = useState("");
  const resetCriteria = () => { const saved = JSON.parse(criteriaSource) as { rows: CriterionDraft[]; instructions: string }; setCriteriaDraft(saved.rows); setInstructionsDraft(saved.instructions); };
  useEffect(resetCriteria, [campaign, criteriaSource]); // eslint-disable-line react-hooks/exhaustive-deps
  const criteriaDirty = JSON.stringify({ rows: criteriaDraft, instructions: instructionsDraft }) !== criteriaSource;
  const weightSum = criteriaDraft.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
  const patchCriterion = (index: number, change: Partial<CriterionDraft>) => setCriteriaDraft(criteriaDraft.map((row, i) => (i === index ? { ...row, ...change } : row)));
  const saveCriteria = trpc.leadops.saveCallQaCampaignCriteria.useMutation({ onSuccess: (result) => { toast.success(result.custom ? `${result.criteria} Kriterien für „${campaign}“ gespeichert – neue Gespräche werden damit bewertet.` : `„${campaign}“ nutzt wieder die Standard-Kriterien.`); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const saveCriteriaNow = () => {
    const rows = criteriaDraft.filter((item) => item.label.trim());
    if (!rows.length) return void toast.error("Bitte mindestens ein Kriterium eintragen.");
    if (rows.some((item) => item.label.trim().length < 2)) return void toast.error("Jedes Kriterium braucht einen Namen mit mindestens 2 Zeichen.");
    if (rows.reduce((sum, item) => sum + (Number(item.weight) || 0), 0) <= 0) return void toast.error("Mindestens ein Kriterium braucht ein Gewicht größer als 0.");
    saveCriteria.mutate({ name: campaign, criteria: rows.map((item) => ({ key: item.key, label: item.label.trim(), description: item.description.trim().slice(0, 2000), weight: Math.max(0, Math.min(100, Math.round(Number(item.weight) || 0))) })), instructions: instructionsDraft.trim().slice(0, 4000) || null });
  };

  // Prüffragen
  const questionsSource = JSON.stringify(questions.map((question): QuestionDraft => ({ key: question.key, label: question.label, rule: question.rule ?? "info", hint: question.hint ?? "", onlyFor: question.onlyFor ?? null })));
  const [questionsDraft, setQuestionsDraft] = useState<QuestionDraft[]>([]);
  // v454: „Woher haben Sie meine Daten?“ – darf der Mitarbeiter in dieser Kampagne einmal nachhaken? (Vorlage Aroundhome: ja, Wattfox: nein) – wird mit den Prüffragen gespeichert
  const followUpSource = Boolean(summary.data?.dataOriginFollowUp);
  const [followUpDraft, setFollowUpDraft] = useState(false);
  const resetQuestions = () => { setQuestionsDraft(JSON.parse(questionsSource) as QuestionDraft[]); setFollowUpDraft(followUpSource); };
  useEffect(resetQuestions, [campaign, questionsSource, followUpSource]); // eslint-disable-line react-hooks/exhaustive-deps
  const followUpDirty = Boolean(campaign) && followUpDraft !== followUpSource;
  const questionsDirty = JSON.stringify(questionsDraft) !== questionsSource || followUpDirty;
  const patchQuestion = (index: number, change: Partial<QuestionDraft>) => setQuestionsDraft(questionsDraft.map((row, i) => (i === index ? { ...row, ...change } : row)));
  const save = trpc.leadops.saveCallQaCampaign.useMutation({ onSuccess: () => { toast.success("Prüffragen gespeichert – neue Gespräche werden damit geprüft."); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const saveDefault = trpc.leadops.saveCallQaDefaultQuestions.useMutation({ onSuccess: () => { toast.success("Standard-Prüffragen gespeichert."); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const savingQuestions = save.isPending || saveDefault.isPending;
  const saveQuestionsNow = () => {
    const rows = questionsDraft.filter((item) => item.label.trim());
    if (!rows.length) return void toast.error("Bitte mindestens eine Frage eintragen.");
    if (rows.some((item) => item.label.trim().length < 2)) return void toast.error("Jede Frage braucht mindestens 2 Zeichen.");
    const payload = rows.map((item) => ({ key: item.key, label: item.label.trim(), rule: item.rule, hint: item.hint.trim().slice(0, 500) || undefined, onlyFor: item.onlyFor }));
    if (campaign) save.mutate({ id: current?.id ?? null, name: campaign, questions: payload, ...(followUpDirty ? { dataOriginFollowUp: followUpDraft } : {}) }); else saveDefault.mutate({ questions: payload });
  };
  const applyToCampaign = trpc.leadops.applyPresetToCampaign.useMutation({ onSuccess: (result, variables) => { toast.success(`${result.questions} Prüffragen und ${result.criteria} Kriterien der Vorlage für „${variables.campaign}“ übernommen.`); refreshLists(); }, onError: (error) => toast.error(error.message) });
  // v451: Heißt die neue Kampagne wie ein Kunde mit eigener Vorlage („Aroundhome …“, „Wattfox …“), startet sie gleich mit dieser Vorlage
  const createFromPreset = trpc.leadops.applyPresetToCampaign.useMutation({ onSuccess: (result, variables) => { toast.success(`Kampagne „${variables.campaign}“ angelegt – mit der Vorlage „${presetByKey(variables.preset)?.label ?? variables.preset}“ (${result.questions} Prüffragen, ${result.criteria} Kriterien).`); setNewName(""); onSelect(variables.campaign); refreshLists(); }, onError: (error) => toast.error(error.message) });
  const newPreset = newName.trim() ? presetMatchingName(newName) : null;

  // Ungespeicherte Änderungen: dem Fenster melden (Rückfrage beim Schließen) und beim Wechsel der Kampagne nachfragen
  draftsDirty.current = criteriaDirty || questionsDirty;
  const anyDirty = criteriaDirty || questionsDirty || nameChanged;
  useEffect(() => { onDirty?.(anyDirty); return () => onDirty?.(false); }, [anyDirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchCampaign = async (name: string) => { if (name === campaign) return; if (anyDirty && !(await confirmAction("Du hast Änderungen, die noch nicht gespeichert sind. Trotzdem zur anderen Kampagne wechseln?", { confirmLabel: "Ohne Speichern wechseln", danger: true }))) return; onSelect(name); };

  const ruleCount = (rule: Rule) => questions.filter((question) => (question.rule ?? "info") === rule).length;
  const tabs: Array<["kriterien" | "fragen" | "auswertung", string]> = [...(campaign ? [["kriterien", "Kriterien"] as ["kriterien", string]] : []), ["fragen", "Prüffragen"], ["auswertung", "Auswertung"]];
  const [tabState, setTab] = useState<"kriterien" | "fragen" | "auswertung">("kriterien");
  const tab = tabs.some(([key]) => key === tabState) ? tabState : "fragen";
  const [showHelp, setShowHelp] = useState(false);
  const presetLabel = summary.data?.presetLabel ?? null;
  // v456 (Frage 08.12.: „Golden Leads sollen mit der Aroundhome-Vorlage übereinstimmen – wo kann ich das einstellen?“): Die Vorlage wählt man selbst.
  // Vorbelegt: die zum Namen passende – sonst die, die die Kampagne gerade nutzt – sonst die allgemeine (wie bis v455).
  const [presetPick, setPresetPick] = useState<string | null>(null);
  useEffect(() => { setPresetPick(null); }, [campaign]);
  const boundPreset = presetLabel ? CALL_QA_PRESETS.find((preset) => preset.label === presetLabel) ?? null : null;
  const pickedPreset = (presetPick ? presetByKey(presetPick) : null) ?? presetMatchingName(campaign) ?? boundPreset ?? presetForCampaign(campaign);
  const fieldClass = "cq-textarea w-full rounded-md border border-white/10 bg-slate-950 p-2 text-xs text-slate-100";
  const selectClass = "h-9 rounded-md border border-white/10 bg-slate-900 px-2 text-xs text-slate-100";

  return <div className="cq-campaign">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-sm text-slate-200">Kampagne
        <select className="filter-select h-9 cq-campaign-select" aria-label="Kampagne wählen" value={campaign} onChange={(event) => { void switchCampaign(event.target.value); }}>
          <option value="">Standard (für Kampagnen ohne eigene Einstellungen)</option>
          {campaigns.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
        </select>
      </label>
      <div className="cq-newcamp flex flex-wrap items-center justify-end gap-1">
        <Input className="h-9 w-48" placeholder="Neue Kampagne …" aria-label="Name der neuen Kampagne" maxLength={160} value={newName} onChange={(event) => setNewName(event.target.value)} />
        <Button size="sm" variant="outline" disabled={!newName.trim() || save.isPending || createFromPreset.isPending} onClick={async () => { const name = newName.trim(); if (anyDirty && !(await confirmAction("Du hast Änderungen, die noch nicht gespeichert sind. Trotzdem eine neue Kampagne anlegen und dorthin wechseln?", { confirmLabel: "Ohne Speichern anlegen", danger: true }))) return;
          if (newPreset) { if (campaigns.some((item) => item.name.trim().toLowerCase() === name.toLowerCase())) { toast.success(`Die Kampagne „${name}“ gibt es schon – sie ist jetzt ausgewählt.`); setNewName(""); onSelect(campaigns.find((item) => item.name.trim().toLowerCase() === name.toLowerCase())!.name); return; } createFromPreset.mutate({ preset: newPreset.key, campaign: name }); return; }
          save.mutate({ name, questions: questions.length ? questions.map((question) => ({ key: question.key, label: question.label, rule: question.rule ?? "info", hint: question.hint, onlyFor: question.onlyFor ?? null })) : [{ label: "Hat der Kunde generell Interesse?" }] }, { onSuccess: () => { setNewName(""); onSelect(name); } }); }}>Anlegen</Button>
        {newPreset && <small className="cq-new-preset w-full text-right text-xs text-slate-400">Startet mit der Vorlage „{newPreset.label}“</small>}
      </div>
    </div>

    {campaign && <div className="cq-namebar mt-3">
      <span className="cq-field-label">Name der Kampagne</span>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Input className="cq-name-input h-9 w-full max-w-md" aria-label="Name der Kampagne" maxLength={160} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveName(); if (event.key === "Escape") setNameDraft(campaign); }} />
        <Button size="sm" className="cq-name-save flux-button" disabled={!nameChanged || rename.isPending} onClick={saveName}>{rename.isPending ? "Speichere …" : "Name speichern"}</Button>
        <Button size="sm" variant="ghost" className="cq-delete-campaign ml-auto text-red-300 hover:text-red-200" title="Diese Kampagne samt allen Gesprächen löschen" disabled={removeCampaign.isPending} onClick={async () => { const count = summary.data?.calls ?? null; if (!(await confirmAction(`Kampagne „${campaign}“ löschen? ${count !== null ? `${count} ${count === 1 ? "Gespräch" : "Gespräche"}` : "Alle Gespräche"} samt Transkripten, Bewertungen und hochgeladenen Aufnahmen werden endgültig gelöscht – Kontakte/Leads bleiben.`, { confirmLabel: "Löschen", danger: true }))) return; removeCampaign.mutate({ name: campaign }); }}>Kampagne löschen</Button>
      </div>
      <p className="mt-1 text-xs text-slate-500">Beim Umbenennen bekommen alle Gespräche dieser Kampagne den neuen Namen{summary.data?.defaultCampaign === campaign ? " – neue Gespräche vom Dialer landen dann auch unter dem neuen Namen" : ""}.</p>
      <CampaignBuyer campaign={campaign} buyerUserId={summary.data?.buyerUserId ?? null} dialerNames={summary.data?.dialerNames ?? []} ready={Boolean(summary.data)} onChanged={() => { summary.refetch(); onChanged(); }} />
    </div>}

    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2 text-xs text-slate-400" title="Neue Gespräche vom Dialer landen in dieser Kampagne – außer ihre Kampagne im Dialer ist unten bei „Kampagnen vom Dialer“ zugeordnet oder heißt genauso wie eine Kampagne hier">Neue Gespräche vom Dialer landen in
        <select className="filter-select h-9 cq-default-campaign" aria-label="Kampagne für neue Gespräche vom Dialer" value={summary.data?.defaultCampaign ?? ""} disabled={setDefault.isPending} onChange={(event) => setDefault.mutate({ campaign: event.target.value || null })}>
          <option value="">Kampagne laut Dialer</option>
          {campaigns.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
          {summary.data?.defaultCampaign && !campaigns.some((item) => item.name === summary.data?.defaultCampaign) && <option value={summary.data.defaultCampaign}>{summary.data.defaultCampaign}</option>}
        </select>
      </label>
      <button type="button" className="cq-help-toggle text-xs" onClick={() => setShowHelp(!showHelp)}>{showHelp ? "Erklärung ausblenden" : "Wie entscheidet die Software?"}</button>
    </div>
    <DialerCampaignMap campaigns={campaigns.map((item) => item.name)} defaultCampaign={summary.data?.defaultCampaign ?? null} onChanged={() => { refreshLists(); }} />
    {showHelp && <p className="cq-help mt-2 text-xs text-slate-400">Die KI beantwortet je Gespräch jede Prüffrage mit Ja / Nein / Unklar – und <strong className="text-slate-200">diese Fragen entscheiden</strong>: K.-o.-Frage = Nein → zurückgewiesen · Pflichtfrage = Nein → zurückgewiesen, Unklar → zur Prüfung · „Prüfen“ = Nein → zur Prüfung (ein Mensch schaut es sich an) · alle erfüllt → freigegeben. Die Kriterien (0–10 Punkte, gewichtet) ergeben die Qualitätsnote im Gespräch.</p>}

    {campaign && <div className="cq-facts mt-4 grid gap-2 sm:grid-cols-3">
      <button type="button" className={`cq-fact ${tab === "kriterien" ? "is-active" : ""}`} onClick={() => setTab("kriterien")}><strong>{criteria.length}</strong><span>Kriterien</span><small>{criteriaCustom ? "eigene dieser Kampagne" : "Standard aus „Controlling“"}</small></button>
      <button type="button" className={`cq-fact ${tab === "fragen" ? "is-active" : ""}`} onClick={() => setTab("fragen")}><strong>{questions.length}</strong><span>Prüffragen</span><small>{ruleCount("ko")} K.-o. · {ruleCount("required")} Pflicht{ruleCount("review") ? ` · ${ruleCount("review")} Prüfen` : ""} · {ruleCount("info")} Info</small></button>
      <button type="button" className={`cq-fact ${tab === "auswertung" ? "is-active" : ""}`} onClick={() => setTab("auswertung")}><strong>{summary.data?.calls ?? 0}</strong><span>Bewertete Gespräche</span><small>Anteil „Ja“ je Frage</small></button>
    </div>}
    <div className="cq-tabs mt-4" role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "is-active" : ""} onClick={() => setTab(key)}>{label}{(key === "kriterien" && criteriaDirty) || (key === "fragen" && questionsDirty) ? " •" : ""}</button>)}</div>

    <div className="cq-tabpanel mt-3">
      {tab === "kriterien" && campaign && <div className="cq-criteria-box">
        <p className="text-xs text-slate-500">{criteriaCustom ? "Eigene Kriterien dieser Kampagne." : "Diese Kampagne nutzt die Standard-Kriterien. Änderst du hier etwas und speicherst, gelten deine Kriterien nur für diese Kampagne."} Die KI vergibt je Kriterium 0–10 Punkte; das Gewicht bestimmt den Anteil an der Qualitätsnote.{presetLabel && criteriaCustom ? ` Stammt aus der Vorlage „${presetLabel}“ – deine Änderungen bleiben erhalten und werden nicht mehr überschrieben.` : ""}</p>
        <div className="mt-3 grid gap-2">
          {criteriaDraft.map((item, index) => { const share = weightSum ? Math.round(((Number(item.weight) || 0) / weightSum) * 100) : 0; return <div key={index} className="cq-criterion-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className="cq-qnum">{index + 1}</span>
              <Input className="h-9 min-w-[200px] flex-1" value={item.label} placeholder="Kriterium, z. B. Entscheider geklärt" aria-label="Kriterium" maxLength={160} onChange={(event) => patchCriterion(index, { label: event.target.value })} />
              <label className="flex items-center gap-1 text-xs text-slate-400" title="Gewicht: Wie stark dieses Kriterium in die Qualitätsnote eingeht">Gewicht<Input className="h-9 w-20" type="number" min={0} max={100} value={item.weight} aria-label="Gewicht" onChange={(event) => patchCriterion(index, { weight: Number(event.target.value) })} /></label>
              <span className="cq-weight" title="Anteil an der Qualitätsnote">{share} %</span>
              <Button size="sm" variant="ghost" aria-label="Kriterium entfernen" title="Kriterium entfernen" onClick={() => setCriteriaDraft(criteriaDraft.filter((_, i) => i !== index))}>✕</Button>
            </div>
            <textarea className={`${fieldClass} mt-2`} rows={2} value={item.description} placeholder="Was die KI bei diesem Kriterium prüfen soll" aria-label="Beschreibung" maxLength={2000} onChange={(event) => patchCriterion(index, { description: event.target.value })} />
          </div>; })}
          {!criteriaDraft.length && <p className="text-xs text-slate-500">Noch keine Kriterien – füge das erste hinzu.</p>}
        </div>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setCriteriaDraft([...criteriaDraft, { label: "", description: "", weight: 10 }])}>Kriterium hinzufügen</Button>
        <div className="mt-4"><span className="cq-field-label">Vorgaben für die KI – nur für diese Kampagne (optional, ersetzen die Standard-Vorgaben)</span><textarea className={`${fieldClass} mt-1`} rows={7} aria-label="Vorgaben für die KI" maxLength={4000} placeholder="Zum Beispiel: „Am Ende muss der Agent sagen, wer sich beim Kunden meldet.“" value={instructionsDraft} onChange={(event) => setInstructionsDraft(event.target.value)} /></div>
        <div className="cq-savebar">
          <Button size="sm" className="cq-save-criteria flux-button" disabled={!criteriaDirty || saveCriteria.isPending} onClick={saveCriteriaNow}>{saveCriteria.isPending ? "Speichere …" : "Änderungen speichern"}</Button>
          <Button size="sm" variant="ghost" disabled={!criteriaDirty || saveCriteria.isPending} onClick={resetCriteria}>Zurücksetzen</Button>
          {criteriaCustom && <Button size="sm" variant="ghost" className="cq-reset-criteria" disabled={saveCriteria.isPending} onClick={async () => { if (!(await confirmAction(`Eigene Kriterien von „${campaign}“ entfernen und wieder die Standard-Kriterien nutzen?`, { confirmLabel: "Standard nutzen" }))) return; saveCriteria.mutate({ name: campaign, criteria: [], instructions: null }); }}>Standard nutzen</Button>}
          <span className="ml-auto text-xs text-slate-500">{criteriaDirty ? "Ungespeicherte Änderungen" : "Alles gespeichert"} · Gewichte zusammen: {weightSum}</span>
        </div>
      </div>}

      {tab === "fragen" && <div className="cq-questions-box">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-500">{campaign ? `Prüffragen für „${campaign}“` : "Standard-Prüffragen für Kampagnen ohne eigene Fragen"} – <span className="cq-rule is-ko">K.-o.</span> Nein = zurückgewiesen · <span className="cq-rule is-required">Pflicht</span> Ja nötig · <span className="cq-rule is-review">Prüfen</span> Nein = zur Prüfung · <span className="cq-rule is-info">Info</span> nur Auswertung.</p>
          {campaign && <div className="cq-preset-apply">
            <label className="flex items-center gap-2 text-xs text-slate-400" title="Welche Vorlage soll diese Kampagne bekommen? Jede Kampagne kann jede Vorlage nutzen – der Name ist egal.">Vorlage
              <select className={`${selectClass} cq-preset-pick`} aria-label="Vorlage für diese Kampagne" value={pickedPreset.key} disabled={applyToCampaign.isPending} onChange={(event) => setPresetPick(event.target.value)}>
                {CALL_QA_PRESETS.map((preset) => <option key={preset.key} value={preset.key}>{preset.label}</option>)}
              </select>
            </label>
            <Button size="sm" variant="ghost" className="cq-preset-campaign" title={`Die Prüffragen und Kriterien der Vorlage „${pickedPreset.label}“ nur für diese Kampagne setzen`} disabled={applyToCampaign.isPending} onClick={async () => { const preset = pickedPreset; if (!(await confirmAction(`Prüffragen und Kriterien der Vorlage „${preset.label}“ für „${campaign}“ übernehmen? Die jetzigen Fragen und Kriterien dieser Kampagne werden ersetzt.${preset.dataOriginFollowUp ? " Bei „Woher haben Sie meine Daten?“ darf der Mitarbeiter dann einmal nachhaken." : ""}`, { confirmLabel: "Übernehmen" }))) return; applyToCampaign.mutate({ preset: preset.key, campaign }); }}>Vorlage übernehmen</Button>
          </div>}
        </div>
        {campaign && presetLabel ? <p className="cq-preset-now">Diese Kampagne nutzt die Vorlage „{presetLabel}“.</p> : null}
        <div className="mt-3 grid gap-2">
          {questionsDraft.map((question, index) => <div key={index} className={`cq-question-row is-${question.rule}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="cq-qnum">{index + 1}</span>
              <Input className="h-9 min-w-[220px] flex-1" value={question.label} placeholder="Frage, die die KI mit Ja / Nein / Unklar beantwortet" aria-label="Frage" maxLength={200} onChange={(event) => patchQuestion(index, { label: event.target.value })} />
              <select className={selectClass} value={question.rule} aria-label="Regel" onChange={(event) => patchQuestion(index, { rule: event.target.value as Rule })}><option value="ko">K.-o. (Nein = zurückgewiesen)</option><option value="required">Pflicht (Ja für Freigabe)</option><option value="review">Prüfen (Nein = zur Prüfung)</option><option value="info">Nur Auswertung</option></select>
              <select className={selectClass} value={question.onlyFor ?? ""} aria-label="Gilt für" title="Gilt die Frage nur für ein Produkt, entfällt sie bei anderen Gesprächen automatisch" onChange={(event) => patchQuestion(index, { onlyFor: (event.target.value || null) as Scope | null })}><option value="">gilt immer</option>{QUESTION_SCOPES.map((scope) => <option key={scope} value={scope}>nur {SCOPE_LABEL[scope]}</option>)}</select>
              <Button size="sm" variant="ghost" aria-label="Frage entfernen" title="Frage entfernen" onClick={() => setQuestionsDraft(questionsDraft.filter((_, i) => i !== index))}>✕</Button>
            </div>
            <textarea className={`${fieldClass} mt-2`} rows={2} value={question.hint} placeholder="Hinweis für die KI (optional): Wann gilt Ja, wann Nein?" aria-label="Hinweis für die KI" maxLength={500} onChange={(event) => patchQuestion(index, { hint: event.target.value })} />
          </div>)}
          {!questionsDraft.length && <p className="text-xs text-slate-500">Noch keine Fragen – füge die erste hinzu.</p>}
          {/* v433: eingebaute K.-o.-Frage – gilt in jeder Kampagne für neue Gespräche, lässt sich hier nicht ändern */}
          <div className="cq-question-row is-ko cq-builtin" aria-label="Immer geprüft: Herkunft der Daten">
            <div className="flex flex-wrap items-center gap-2"><span className="cq-qnum" aria-hidden="true">K.-o.</span><span className="cq-builtin-label">{DATA_ORIGIN_QUESTION.label}</span><span className="cq-builtin-tag">immer dabei</span></div>
            <p className="cq-builtin-hint">{campaign && followUpDraft ? "In dieser Kampagne darf der Mitarbeiter einmal nachhaken: Fragt der Kunde „Woher haben Sie meine Daten?“, erklärt er einmal, woher die Anfrage kommt. Weiß der Kunde dann Bescheid und ist einverstanden, geht es normal weiter. Sonst – oder wenn er öfter als einmal nachhaken muss – wird das Gespräch zurückgewiesen. Gilt für Gespräche, die ab Version 454 bewertet werden." : "Fragt der Kunde „Woher haben Sie meine Daten?“ oder sagt er, er wisse nicht, woher wir seine Daten haben, und macht danach freundlich weiter, hört ein Mensch rein (Zur Prüfung). Fragt er noch einmal, beschwert er sich oder lehnt er ab, wird das Gespräch zurückgewiesen. Gilt in jeder Kampagne – für Gespräche, die ab Version 496 bewertet werden (vorher: schon bei der ersten Frage zurückgewiesen)."}</p>
            {campaign && <label className="cq-builtin-followup"><input type="checkbox" checked={followUpDraft} onChange={(event) => setFollowUpDraft(event.target.checked)} /><span>Mitarbeiter darf einmal nachhaken</span></label>}
          </div>
        </div>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setQuestionsDraft([...questionsDraft, { label: "", rule: "info", hint: "", onlyFor: null }])}>Frage hinzufügen</Button>
        <div className="cq-savebar">
          <Button size="sm" className="cq-save-questions flux-button" disabled={!questionsDirty || savingQuestions} onClick={saveQuestionsNow}>{savingQuestions ? "Speichere …" : "Änderungen speichern"}</Button>
          <Button size="sm" variant="ghost" disabled={!questionsDirty || savingQuestions} onClick={resetQuestions}>Zurücksetzen</Button>
          <span className="ml-auto text-xs text-slate-500">{questionsDirty ? "Ungespeicherte Änderungen" : "Alles gespeichert"}</span>
        </div>
      </div>}

      {tab === "auswertung" && <div className="cq-eval-box">
        <p className="text-xs text-slate-500">{summary.data?.calls ?? 0} bewertete Gespräche{campaign ? ` in „${campaign}“` : ""} – wie oft die KI je Frage „Ja“ gesagt hat (Ja / Nein / Unklar).</p>
        <div className="mt-3 grid gap-2">{(summary.data?.summary ?? []).map((row) => <div key={row.key} className="qa-summary-row"><span className="min-w-0 truncate text-xs text-slate-300" title={row.label}>{row.label}</span><span className="dash-bar"><i style={{ width: `${row.jaShare}%` }} /></span><b className="text-xs">{row.total ? `${row.jaShare} %` : "–"}</b><small className="text-[10px] text-slate-500">{row.ja}/{row.nein}{row.unklar ? `/${row.unklar}` : ""}</small></div>)}{!(summary.data?.summary ?? []).length && <p className="text-xs text-slate-500">Noch keine bewerteten Gespräche.</p>}</div>
      </div>}
    </div>
  </div>;
}

/** v460: Was eine Antwort von Hand mit dem Lead gemacht hat – der zweite Satz der Meldung. */
const ANSWER_LEAD_SAID: Record<string, string> = { ausgeliefert: " Der Lead ist ausgeliefert.", nicht_ausgeliefert: " Der Lead ist freigegeben, ging aber noch nicht raus – warum, steht beim Lead.", unterwegs: " Der Lead geht gleich an die passende Auslieferung.", freigegeben: " Der Lead ist freigegeben.", angehalten: " Der Lead ist angehalten.", schon_ausgeliefert: " Der Lead war schon ausgeliefert und bleibt, wie er ist.", verworfen: " Der Kontakt ist verworfen." };
function CallDetail({ callId, onBack, onOpenCall }: { callId: number; onBack: () => void; /** v410: zum nächsten Gespräch der Einarbeitung */ onOpenCall: (callId: number) => void }) {
  const utils = trpc.useUtils(); const quality = useQualityMode(); const agentView = useAgentMode(); const leadsAllowed = useContext(LeadsAccess);
  const listened = trpc.leadops.markCallListened.useMutation({ onSuccess: () => utils.leadops.activityFeed.invalidate() }); // Glocke: „Gespräch abgehört“ – einmal je Aufruf der Seite
  const listenedOnce = useRef(false);
  const setAnswer = trpc.leadops.setCallQualificationAnswer.useMutation({ onSuccess: (result) => { utils.leadops.getCall.invalidate({ callId }); utils.leadops.listCalls.invalidate(); utils.leadops.callQaCampaignSummary.invalidate(); if (result.lead) { utils.leadops.listLeadsPaged.invalidate(); utils.leadops.callStatistics.invalidate(); } /* v460: der Lead ist mitgegangen */ if (result.lead === "fehler") toast.error("Die Antwort ist gespeichert – der Lead konnte aber nicht mitgenommen werden. Bitte unten auf „Freigeben“ klicken."); else if (result.reason) toast.success(result.training && result.aiDecision ? `Vorschlag der KI: ${CHOICE_LABEL[result.aiDecision]} – ${result.reason}` : `Entscheidung: ${decisionLabel[result.decision] ?? result.decision} – ${result.reason}${result.lead && ANSWER_LEAD_SAID[result.lead] ? `.${ANSWER_LEAD_SAID[result.lead]}` : ""}`); }, onError: (error) => toast.error(error.message) });
  const call = trpc.leadops.getCall.useQuery({ callId }, { retry: false });
  // Einarbeitung (v410): wie weit angehört (gemeldet wird von selbst), das nächste wartende Gespräch, die Erfolgsmeldung
  const training = Boolean(call.data?.training);
  const listenNeed = ((call.data as { listenNeed?: ListenNeed | null } | undefined)?.listenNeed ?? null); // v493: Stufe 2 der Einarbeitung – nur die roten und orangen Stellen
  const listen = useListenTracker(callId, call.data?.listen, training, !agentView, listenNeed); // v438: Agenten hören nur nach – nichts wird gemeldet
  const trainingNext = trpc.leadops.callTraining.useQuery({ exclude: callId, campaign: chosenTrainingCampaign() || null /* v451: die auf der Karte gewählte Kampagne */ }, { retry: false, enabled: training });
  const [note, setNote] = useState(""); // v449: „Lead-ID zuordnen“ ist weg (Wunsch vom 07.12.: „das brauchen wir nicht“)
  const remove = trpc.leadops.deleteCall.useMutation({ onSuccess: () => { toast.success("Gespräch gelöscht."); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); onBack(); }, onError: (error) => toast.error(error.message) });
  const refresh = () => { utils.leadops.getCall.invalidate({ callId }); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); utils.leadops.listLeadsPaged.invalidate(); };
  // v444: anders als die KI → erst Grund und Notiz (Kasten unter den Knöpfen), dann gespeichert
  // Ohne Einarbeitung: sofort gespeichert – danach die freiwillige Notiz (followUp, zur Zeile in der Sammlung)
  const [pending, setPending] = useState<ChoiceKey | null>(null); const [followUp, setFollowUp] = useState<{ id: number; ai: CallChoice; decision: CallChoice } | null>(null);
  const noteFollowUp = trpc.leadops.noteCallAiFeedback.useMutation({ onSuccess: () => { toast.success("Notiz gespeichert – sie hilft, die KI zu verbessern."); setFollowUp(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const review = trpc.leadops.reviewCall.useMutation({ onSuccess: (result, variables) => { const done = CHOICE_DONE[variables.decision]; const said = `${done.charAt(0).toUpperCase()}${done.slice(1)}`; setPending(null); setFollowUp(!variables.disagreement && result.feedbackId && result.aiDecision && !result.agreed ? { id: result.feedbackId, ai: result.aiDecision, decision: variables.decision } : null); toast.success(variables.sell && variables.decision === "freigegeben" ? `Freigegeben – der Lead geht gleich an die passende Auslieferung.${result.noted ? " Deine Notiz ist gespeichert." : ""}` : result.noted ? (result.aiDecision && !result.agreed ? `${said}. Die KI hätte „${CHOICE_LABEL[result.aiDecision]}“ vorgeschlagen – deine Notiz ist gespeichert.` : `${said}. Deine Notiz ist gespeichert.`) : training && result.aiDecision ? (result.agreed ? `${said} – du und die KI seid euch einig.` : `${said}. Die KI hätte „${CHOICE_LABEL[result.aiDecision]}“ vorgeschlagen.`) : "Entscheidung gespeichert."); refresh(); void utils.leadops.callTraining.invalidate(); }, onError: (error) => toast.error(error.message) });
  const optInFromCall = trpc.leadops.optInFromCall.useMutation({ onSuccess: (result) => { if (!result) toast.error("Zu diesem Gespräch gibt es keinen Lead."); else toast[result.status === "gueltig" ? "success" : "warning"](result.created ? `Opt-in ${result.number} angelegt – ${result.status === "gueltig" ? "gültig" : "unvollständig, bitte prüfen oder per SMS bestätigen lassen"}.` : `Opt-in ${result.number} gibt es schon (${result.status}).`); refresh(); utils.leadops.listOptIns.invalidate(); }, onError: (error) => toast.error(error.message) });
  const reevaluate = trpc.leadops.reevaluateCall.useMutation({ onSuccess: (result) => { toast[result.status === "bewertet" ? "success" : "error"](result.status === "bewertet" ? `Neu bewertet: ${MOOD[moodOf({ verdict: result.verdict, decision: result.aiDecision ?? result.decision, status: result.status, score: result.score })].label}${result.aiDecision && result.aiDecision !== result.decision ? ` – Vorschlag der KI: ${CHOICE_LABEL[result.aiDecision]}` : ""}` : result.error ?? "Fehlgeschlagen"); refresh(); }, onError: (error) => toast.error(error.message) });
  // Abspieler: Zeiten im Gespräch springen dorthin; das Transkript erfährt die laufende Stelle, ohne dass die ganze Seite neu gezeichnet wird
  const player = useRef<CallPlayerHandle>(null); const timeListeners = useRef(new Set<(seconds: number) => void>());
  const onTime = useCallback((seconds: number) => { timeListeners.current.forEach((listener) => listener(seconds)); }, []);
  const subscribeTime = useCallback((listener: (seconds: number) => void) => { timeListeners.current.add(listener); return () => { timeListeners.current.delete(listener); }; }, []);
  const jump = useCallback((seconds: number) => player.current?.seek(seconds, true), []);
  // Zeitmarken fehlen noch (älteres Gespräch): einmal je Aufruf der Seite von selbst nachholen
  const timeline = trpc.leadops.fetchCallTimeline.useMutation({ onSuccess: () => utils.leadops.getCall.invalidate({ callId }), onError: (error) => toast.error(error.message) });
  const timelineAsked = useRef(false); const timelineMissing = call.data?.timelineState === "fehlt"; const fetchTimeline = timeline.mutate;
  useEffect(() => { if (timelineMissing && !timelineAsked.current && !agentView) { timelineAsked.current = true; fetchTimeline({ callId }); } }, [timelineMissing, callId, fetchTimeline, agentView]);
  // v448 (Wunsch vom 07.12.: „… sonst muss er immer runter scrollen“): Ist das Gespräch geladen, steht es oben im Fenster – mit „Alle Gespräche“ darüber.
  // Einmal je Gespräch (auch nach „Nächstes Gespräch“), nicht bei jedem Neuladen der Angaben.
  const detailTop = useRef<HTMLDivElement>(null); const loaded = Boolean(call.data);
  useEffect(() => { if (loaded) detailTop.current?.scrollIntoView?.({ block: "start" }); }, [loaded]);
  if (call.error) return <section className="surface-panel p-6 text-sm text-red-200">{call.error.message} <Button variant="ghost" size="sm" onClick={onBack}>Zurück</Button></section>;
  if (!call.data) return <section className="surface-panel p-6 text-sm text-slate-400">Gespräch wird geladen…</section>;
  const data = call.data;
  const shown = shownDecision(data); const mood = moodOf(shown); const started = data.startedAt ? new Date(data.startedAt) : null;
  const decidedAt = decisionMoment(data); // v441: wann entschieden (Tag, Datum, Uhrzeit)
  const aiView = aiViewOf(data); const aiNotes = data.aiFeedback ?? []; // v444: der eigene Vorschlag der KI und die Notizen, wo Mensch und KI nicht einig sind
  // v484 – Regeln für die Prüferin: die Prüffragen, bei denen die KI Nein oder unklar sagt (noch nicht von Hand geändert), und der fehlende Aroundhome-Satz
  const givenAnswers = (data.qualificationAnswers ?? {}) as Record<string, QualificationAnswer & { by?: string }>;
  const kiDoubts = (data.questions ?? []).filter((question) => { const rule = (question as { rule?: string }).rule ?? "info"; const given = givenAnswers[question.key]; return rule !== "info" && Boolean(given) && given.answer !== "ja" && given.by !== "hand"; }).map((question) => questionTopic(question.label));
  const phoneQuestion = (data.questions ?? []).find((question) => isPhoneHandoverQuestion(question));
  const phoneMissing = Boolean(phoneQuestion && givenAnswers[phoneQuestion.key]?.answer === "nein");
  // v496 (Punkte 9 und 12 der Auswertung vom 11.12.): HausKompass nicht genannt = nicht freigeben – der Kasten fragt vor dem Freigeben nach, wie beim Aroundhome-Satz
  const hkQuestion = (data.questions ?? []).find((question) => isHausKompassQuestion(question));
  const hausKompassMissing = Boolean(hkQuestion && givenAnswers[hkQuestion.key]?.answer === "nein");
  const releaseWarning = (choice: ChoiceKey | null) => { if (!choice || decisionOfChoice(choice) !== "freigegeben") return null; const parts = [phoneMissing ? "Laut KI fehlt der Satz, dass sich Aroundhome telefonisch meldet – oder der Kunde hat nicht zugestimmt. Ohne Zustimmung zum Anruf bitte nicht freigeben und den Agenten schulen. Ist der Satz doch gefallen, setz die Prüffrage auf „Ja“." : null, hausKompassMissing ? "Laut KI wurde HausKompass nicht genannt. Ohne HausKompass bitte nicht freigeben und den Agenten schulen. Ist der Name doch gefallen, setz die Prüffrage auf „Ja“." : null].filter(Boolean); return parts.length ? parts.join(" ") : null; };
  const suggestedReason = reasonFromAiNote(data.nextStep); // v496 (Punkt 11): Grund aus der Begründung der KI
  // v513 (Auswertung vom 14.12., Punkt 10 und Entscheidung B): der Grund der KI in Worten – mit „Stimmt nicht – war im Gespräch“ / „Stimmt – trotzdem …“
  const aiReason = aiReasonText(data.aiFirstNextStep ?? data.nextStep) /* v573 (A9): ihr erster Grund */; const ruleMissing = phoneMissing || hausKompassMissing;
  // v444: „Nur empfangen“ → zusätzlich „Freigeben & verkaufen“ (dieses eine Gespräch gleich ausliefern); „Sofort ausliefern“ → „Freigeben & verkaufen“ wie bisher
  const choices: Array<[ChoiceKey, string, string]> = [["freigegeben", "gruen", data.autoDeliver ? "Freigeben & verkaufen" : "Freigeben"], ...(data.autoDeliver ? [] : [["verkaufen", "gruen", "Freigeben & verkaufen"] as [ChoiceKey, string, string]]), ["pruefen", "gelb", "Zur Prüfung"], ["zurueckgewiesen", "rot", "Zurückweisen"]];
  const choiceLabel = (key: ChoiceKey) => choices.find(([item]) => item === key)?.[2] ?? key;
  // v449: Was die Entscheidung mit dem Lead macht – stand bis v448 als Text im Abschnitt „Lead zu diesem Gespräch“, jetzt beim Drüberfahren am Knopf
  const choiceHint = (key: ChoiceKey): string | undefined => key === "freigegeben" ? (data.autoDeliver ? "Freigeben: Der Lead wird „Freigegeben“ und geht gleich an die passende Auslieferung. Der Opt-in-Nachweis wird aus dem Gespräch angelegt." : "Freigeben: Der Lead wird „Freigegeben“, und der Opt-in-Nachweis wird aus dem Gespräch angelegt. Weitergeleitet wird nichts – Leads werden gerade nur empfangen.") : key === "verkaufen" ? "Freigeben und diesen Lead gleich an die passende Auslieferung geben – auch wenn „Nur empfangen“ eingestellt ist. Der Opt-in-Nachweis wird aus dem Gespräch angelegt." : key === "zurueckgewiesen" ? "Zurückweisen: Der Lead wird als fehlerhaft markiert." : key === "pruefen" ? "Zur Prüfung: Das Gespräch bleibt offen, bis jemand entscheidet." : undefined;
  // v460: Macht eine Antwort alle entscheidenden Fragen „erfüllt“, gibt sie das Gespräch frei – und der Lead geht mit (wie nach „Freigeben“).
  // Ausliefern lässt sich nicht zurücknehmen, deshalb vorher eine Rückfrage. In der Einarbeitung ändert eine Antwort nur den Vorschlag der KI – keine Rückfrage.
  const answerByHand = async (key: string, answer: "ja" | "nein" | "unklar") => {
    const nextAnswers = { ...((data.qualificationAnswers ?? {}) as Record<string, QualificationAnswer>), [key]: { answer } };
    const releases = !training && data.decidedBy !== "manuell" && data.decision !== "freigegeben" && decideByQuestions((data.questions ?? []) as QualificationQuestion[], nextAnswers)?.decision === "freigegeben";
    if (releases && !(await confirmAction(data.autoDeliver ? "Mit dieser Antwort sind alle entscheidenden Fragen erfüllt: Das Gespräch wird freigegeben, und der Lead geht gleich an die passende Auslieferung." : "Mit dieser Antwort sind alle entscheidenden Fragen erfüllt: Das Gespräch wird freigegeben. Weitergeleitet wird nichts – Leads werden gerade nur empfangen.", { confirmLabel: data.autoDeliver ? "Freigeben & ausliefern" : "Freigeben" }))) return;
    setAnswer.mutate({ callId, key, answer });
  };
  // Einarbeitung: erst Grund und Notiz – verkaufen geht trotzdem. v484: Fehlt laut KI der Aroundhome-Satz, fragt der Kasten auch ohne Einarbeitung vor dem Freigeben nach (mit Warnung)
  const choose = (key: ChoiceKey) => { setFollowUp(null); const decision = decisionOfChoice(key); if (aiView && aiView !== decision && (training || Boolean(aiReason) /* v573 (E3): gegen die KI – ein Klick, ob ihr Grund stimmt */ || (decision === "freigegeben" && (phoneMissing || hausKompassMissing)))) { setPending(key); return; } setPending(null); review.mutate({ callId, decision, note, sell: key === "verkaufen" }); };
  const changedByHand = new Map(aiNotes.filter((item) => item.kind === "prueffrage" && item.questionKey).map((item) => [item.questionKey as string, item.aiValue] as const));
  const handOf = new Map((data.handAnswers ?? []).map((item) => [item.key, item] as const)); // v547: Antworten von Hand – wer und wann
  // Anhören (v410, seit v413 immer – auch ohne Einarbeitung): Wer nicht Inhaber oder Admin ist (vor allem die Qualitätskontrolle), entscheidet erst, wenn
  // die ganze Aufnahme gelaufen ist (100 %) – Freigeben, Zur Prüfung, Zurückweisen und die Prüffragen. Ohne Aufnahme gibt es nichts anzuhören, dann ist nichts gesperrt.
  const locked = !agentView && Boolean(data.recordingUrl) && !data.mayDecideUnheard && !listen.heard;
  // v493: In Stufe 2 der Einarbeitung reichen die roten und orangen Stellen – das sagen auch die Hinweise
  const byPassages = listenNeed?.kind === "stellen"; const passageCount = listenNeed?.kind === "stellen" ? listenNeed.passages.length : 0;
  const lockHint = (what: string) => byPassages ? `Erst die roten und orangen Stellen anhören – danach kannst du ${what}` : `Erst ganz anhören – bei 100 % der Aufnahme kannst du ${what}`;
  const nextCall = training ? trainingNext.data?.next ?? null : null; const contactName = data.leadName ?? data.rawContact?.name ?? null;
  const recordingSource = (data as { recordingSource?: string | null }).recordingSource ?? null;
  // Stellen im Gespräch: je Prüffrage und Kriterium die Zeit (Sekunden); Abschnitte der Abschrift mit Zeit
  const marks = (data.marks ?? {}) as Record<string, number>; const segments = (data.segments ?? []) as CallSegment[]; const canPlay = Boolean(data.recordingUrl);
  const answerTone = (answer: string | undefined): PlayerMark["tone"] => answer === "ja" ? "gruen" : answer === "nein" ? "rot" : "gelb";
  const playerMarks: PlayerMark[] = []; const usedSeconds = new Set<number>();
  for (const question of data.questions ?? []) { const at = marks[questionMark(question.key)]; if (typeof at !== "number" || usedSeconds.has(Math.round(at))) continue; usedSeconds.add(Math.round(at)); const given = data.qualificationAnswers?.[question.key]?.answer; playerMarks.push({ at, tone: answerTone(given), label: `${question.label} – ${given === "ja" ? "Ja" : given === "nein" ? "Nein" : "Unklar"}` }); }
  for (const criterion of data.criteria) { const at = marks[criterionMark(criterion.key)]; if (typeof at !== "number" || usedSeconds.has(Math.round(at))) continue; usedSeconds.add(Math.round(at)); playerMarks.push({ at, tone: criterion.score === null ? "offen" : criterion.score >= 7 ? "gruen" : criterion.score >= 4 ? "gelb" : "rot", label: criterion.label }); }
  const timelineBusy = !agentView && (timeline.isPending || (timelineMissing && !timeline.isError));
  // Woran es liegt: die entscheidenden Prüffragen (K.-o. und Pflicht), die nicht mit Ja beantwortet sind – „Nein“ zuerst
  const reasons = (data.questions ?? []).flatMap((question) => { const rule = ((question as { rule?: Rule }).rule ?? "info") as Rule; const given = data.qualificationAnswers?.[question.key]; if (rule === "info" || !given || given.answer === "ja" || (rule === "review" && given.answer !== "nein") /* v452: „Prüfen“ zählt nur bei Nein */ || /^Entfällt/i.test(given.note ?? "")) return []; return [{ key: question.key, label: question.label, answer: given.answer === "nein" ? "nein" as const : "unklar" as const }]; }).sort((a, b) => Number(a.answer === "unklar") - Number(b.answer === "unklar"));
  const dialer = data.dialer ?? null; // was der Dialer zum Kontakt mitgeschickt hat (Name, Anschrift, weitere Felder, Notiz)
  const dialerFacts: Array<[string, string]> = dialer ? ([["Lead-Kategorie", dialer.category], ["Name", dialer.name], ["Firma", dialer.company], ["Straße", dialer.street], ["PLZ und Ort", dialer.place], ["E-Mail", dialer.email], ["Kontakt-Nummer im Dialer", dialer.contactId], ["Rückruf oder Termin", dialer.callbackAt && !Number.isNaN(new Date(dialer.callbackAt).getTime()) ? `${new Date(dialer.callbackAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} Uhr` : dialer.callbackAt]] as Array<[string, string | null]>).filter((item): item is [string, string] => Boolean(item[1])) : [];
  return <div ref={detailTop} className="grid gap-4 gq-detail">
    {/* v449 (07.12.: „Was ist das? Das brauchen wir nicht“ zu „Lead zu diesem Gespräch“): die Werkzeuge stehen oben neben „Gespräch löschen“ */}
    <div className="gq-detail-bar"><button type="button" className="gq-back" onClick={onBack}><ChevronLeft aria-hidden="true" />{agentView ? "Meine Gespräche" : "Alle Gespräche"}</button>{!quality && <div className="gq-bar-tools"><div className="gq-tools"><button type="button" className="cq-tool" disabled={reevaluate.isPending || data.status === "ohne_einwilligung"} title="Das Gespräch nach den aktuellen Regeln der Kampagne neu bewerten" onClick={() => reevaluate.mutate({ callId })}><RefreshCw aria-hidden="true" /><span>Neu bewerten</span></button>{data.leadId && <button type="button" className="cq-tool" title="Einwilligungsstelle aus der Abschrift als Opt-in-Nachweis anlegen (ohne Freigabe)" disabled={optInFromCall.isPending} onClick={() => optInFromCall.mutate({ callId })}><FileCheck2 aria-hidden="true" /><span>Opt-in aus Gespräch</span></button>}</div><Button variant="outline" size="sm" className="gq-danger" disabled={remove.isPending} onClick={async () => { if (!(await confirmAction("Dieses Gespräch samt Transkript, Bewertung und hochgeladener Aufnahme endgültig löschen? Der Kontakt/Lead bleibt erhalten.", { confirmLabel: "Löschen", danger: true }))) return; remove.mutate({ callId }); }}>Gespräch löschen</Button></div>}</div>
    <section className="gq-stage gq-call-stage" aria-label="Ergebnis des Gesprächs">
      <div className="gq-call-top">
        <div className="gq-call-main">
          <MoodFace call={shown} size="lg" percent />
          <div className="gq-call-text">
            <h2 className="gq-count">{MOOD[mood].label}</h2>
            <p className="gq-talk">{contactName ? `${contactName}, ` : ""}{started ? `${LONG_DAY.format(started)} um ${timeText(started)} Uhr` : "ohne Uhrzeit"}{typeof data.durationSeconds === "number" && data.durationSeconds > 0 ? `, ${clockText(data.durationSeconds)} Minuten` : ""}</p>
            <p className="gq-call-pills"><span className={`gq-pill is-${data.decision}`}>{decisionLabel[data.decision]}{data.decidedBy === "manuell" ? <i> · von Hand{data.reviewer ? ` (${data.reviewer})` : ""}</i> : heldByTraining(data) || (training && data.decision === "pruefen" && data.decidedBy === "automatisch") ? <i> · wartet auf Entscheidung</i> : data.decidedByHand ? <i title="Eine Antwort der Prüffragen wurde von Hand geändert – daraus kam dieses Ergebnis"> · {handDecisionText(data.decidedByHand.name)}</i> /* v547 */ : data.decidedBy === "automatisch" ? <i> · automatisch</i> : null}</span>{data.aiDecision && data.aiDecision !== data.decision && (training || heldByTraining(data)) ? <span className={`gq-pill is-ai is-ai-${data.aiDecision}`} title="Was die KI nach Prüffragen und Kriterien vorschlägt – entschieden hat sie nicht">Vorschlag der KI: {CHOICE_LABEL[data.aiDecision]}</span> : null}{data.recheckFrom && data.decidedBy !== "manuell" ? <span className="gq-pill is-rechecked" title="Die Prüffragen wurden später nachgeholt – dabei wurde die Entscheidung strenger. Der Grund steht unten bei „Nächster Schritt“.">nachgeprüft · vorher „{decisionLabel[data.recheckFrom] ?? data.recheckFrom}“</span> : null}{data.callback && <span className="gq-pill cq-callback" title="Die Software hat erkannt, dass es ein Rückruf ist – der Firmenname muss dann nicht noch einmal genannt werden">Rückruf</span>}</p>
          </div>
        </div>
      {(data.summary || data.nextStep || data.error || data.redFlags.length > 0 || reasons.length > 0) && <div className="gq-call-notes">
        {data.summary && <p className="gq-call-summary">{data.summary}</p>}
        {data.nextStep && <p className="gq-call-next">Nächster Schritt: {data.nextStep}</p>}
        {/* v549 (Wunsch vom 23.12., 11:00): Zusammenfassung zum Herunterladen – ohne Aufnahme, Agent und Bewertung; nicht für Agenten */}
        {!agentView && data.status === "bewertet" && (data.summary || data.transcript) && <p className="gq-csd-line"><CallSummaryDownload callId={callId} className="gq-csd" /></p>}
        {reasons.length > 0 && <div className="gq-why"><b>Woran es liegt</b><ul>{reasons.map((reason) => <li key={reason.key} className={`is-${reason.answer}`}><span className="gq-why-answer">{reason.answer === "nein" ? "Nein" : "Unklar"}</span><span className="gq-why-text">{reason.label}</span><AtChip at={marks[questionMark(reason.key)]} label={reason.label} onJump={canPlay ? jump : null} /></li>)}</ul></div>}
        {data.error && <p className="gq-call-error">{data.error}</p>}
        {data.redFlags.length > 0 && <p className="gq-call-flags">{data.redFlags.map((flag) => <span key={flag} className="gq-flag">⚠ {flag}</span>)}</p>}
      </div>}
        {/* v448 (Wunsch vom 07.12.: „Die Felder der Einarbeitung und die Aufnahme zusammen – sonst muss der Agent immer runterscrollen“) und
            v450 (Wunsch vom 07.12.: „Das Menü rechts ist zu sehr gedrückt mit der Aufnahme – design das Interface um, damit alles breit ist und man
            direkt das Gespräch bearbeiten kann“): oben Ergebnis und Zusammenfassung nebeneinander, darunter über die ganze Breite ein Kasten mit
            Aufnahme und Entscheidung, danach die Angaben. Lead und Opt-in stehen seit v449 bei den Angaben, die Werkzeuge oben neben „Gespräch löschen“. */}
        <div className="gq-call-side gq-call-work">
          <div className="gq-player">
            <b>Aufnahme anhören</b>
            {data.recordingUrl ? <>
              <CallPlayer ref={player} src={data.recordingUrl} duration={data.durationSeconds || (segments.length ? segments[segments.length - 1].e : null)} marks={playerMarks} hint="Die Punkte auf dem Balken zeigen, wo die Prüffragen und Kriterien besprochen werden." onTime={onTime} onHeard={listen.tracker.onHeard} resumeAt={listen.resumeAt /* v544: weiter, wo schon angehört wurde */} onPlay={() => { if (!listenedOnce.current && !agentView) { listenedOnce.current = true; listened.mutate({ callId }); } }} />
              {(training || !data.mayDecideUnheard) && !agentView && <ListenMeter tracker={listen.tracker} locked={locked} training={training} need={listenNeed} onJump={canPlay ? jump : null} />}
              <small>{recordingSource === "vorschau" ? "Vorschau ohne Ton: Hier läuft nur die Uhr. Spulen, Tempo und die Zeiten arbeiten wie im echten Betrieb mit der Aufnahme." : recordingSource === "datei" ? "Hochgeladene Aufnahme – liegt bei uns, nur angemeldet abrufbar." : "Die Aufnahme liegt beim Dialer. Zum Anhören holen wir sie kurz zu uns – so kannst du vor- und zurückspulen."}</small>
              {timelineBusy ? <small className="gq-player-note is-busy">Die Zeiten zu den Prüffragen werden gerade geholt …</small> : data.timelineState === "ohne" && data.timelineNote ? <small className="gq-player-note">Keine Zeiten zu diesem Gespräch: {data.timelineNote} {!agentView && <button type="button" className="gq-link" disabled={timeline.isPending} onClick={() => timeline.mutate({ callId, force: true })}>Noch einmal versuchen</button>}</small> : null}
            </> : <small>{data.status === "ohne_einwilligung" ? "Ohne dokumentierte Einwilligung gibt es keine Aufnahme." : "Zu diesem Gespräch liegt keine Aufnahme vor."}</small>}
          </div>
          {!agentView && <div className="gq-decide" role="group" aria-label="Entscheidung">
            <b className="gq-decide-title">Entscheidung</b>
            {(training || locked) && <div className={`tr-advice ${locked ? "is-locked" : ""}`}>
              <span className="tr-advice-icon" aria-hidden="true"><Headphones /></span>
              <p className="tr-advice-text"><b>{training ? "Einarbeitung:" : "Anhören:"}</b> {locked ? (byPassages ? `Stufe 2: Hör dir die roten und orangen Stellen an (${passageCount === 1 ? "eine Stelle" : `${passageCount} Stellen`}) – die Knöpfe unter dem Abspieler springen hin. Danach gehen Freigeben, Zur Prüfung und Zurückweisen – die Prüffragen auch.` : "Erst ganz anhören, dann entscheiden: Freigeben, Zur Prüfung und Zurückweisen gehen erst, wenn die ganze Aufnahme gelaufen ist (100 %) – die Prüffragen auch. Lädt die Aufnahme nicht, sag einem Admin Bescheid.") : data.decidedBy === "manuell" ? `Entschieden${data.reviewer ? ` von ${data.reviewer}` : ""}. Du kannst die Entscheidung noch ändern.` : data.recordingUrl && !listen.heard ? "Du hast das Gespräch noch nicht angehört. Als Inhaber oder Admin kannst du trotzdem entscheiden." : "Die KI hat nur einen Vorschlag gemacht – du entscheidest."}{training && aiView ? <> Vorschlag der KI: <span className={`tr-ai is-${aiView}`}>{CHOICE_LABEL[aiView]}</span>{data.aiDecision && data.aiDecision !== aiView ? <> · mit den geänderten Antworten: <span className={`tr-ai is-${data.aiDecision}`}>{CHOICE_LABEL[data.aiDecision]}</span></> : null}</> : null}</p>
              {nextCall && <button type="button" className="tr-next" onClick={() => onOpenCall(nextCall.callId)}>Nächstes Gespräch<ChevronRight aria-hidden="true" /></button>}
            </div>}
            {/* v441/v444 (Wünsche vom 04.12. und 06.12.): unter der Memo des Agenten untereinander – Freigeben, Zur Prüfung, Zurückweisen und Freigabe planen;
                darunter die KI-Notiz, wenn du anders entscheidest als die KI (verkaufen geht trotzdem); dann die Notiz zur Entscheidung */}
            {dialer?.note && <div className="gq-memo" role="note" aria-label="Memo des Agenten"><StickyNote aria-hidden="true" /><div><b>Memo des Agenten</b><p>{dialer.note}</p></div></div>}
            <div className="gq-decide-row">
              <div className="gq-choices" role="group" aria-label="Entscheidung treffen">{choices.map(([key, mood, label]) => { const decision = decisionOfChoice(key); const sell = key === "verkaufen"; const on = !sell && data.decision === key; return <button key={key} type="button" className={`gq-choice is-${mood} ${sell ? "is-sell" : ""} ${on ? "is-on" : ""} ${pending === key ? "is-pending" : ""} ${locked ? "is-waiting" : ""}`} aria-pressed={sell ? undefined : on} aria-expanded={pending === key ? true : undefined} disabled={review.isPending || locked} title={locked ? lockHint("entscheiden") : training && aiView && aiView !== decision ? `Die KI schlägt „${CHOICE_LABEL[aiView]}“ vor – du sagst kurz, woran sie falsch lag${sell ? " (verkauft wird trotzdem)" : ""}` : choiceHint(key)} onClick={() => choose(key)}>{sell ? <Send aria-hidden="true" /> : <i aria-hidden="true" />}{label}</button>; })}</div>
              <ReleasePlan callId={callId} lockTitle={lockHint("die Freigabe planen")} decision={data.decision} plannedAt={data.plannedReleaseAt ?? null} plannedBy={data.plannedReleaseByName ?? null} plannedNote={data.plannedReleaseNote ?? null} plannedError={data.plannedReleaseError ?? null} plannedSell={Boolean(data.plannedReleaseSell)} autoDeliver={Boolean(data.autoDeliver)} note={note} locked={locked} ai={aiView} training={training} aiReason={aiReason} ruleMissing={ruleMissing} questions={kiDoubts} onChanged={refresh} />
            </div>
            {pending && aiView && <DisagreementBox key={pending} ai={aiView} decision={decisionOfChoice(pending)} label="Mit Notiz bestätigen" humanLabel={choiceLabel(pending)} training={training} busy={review.isPending} initialNote={note} warning={releaseWarning(pending)} questions={kiDoubts} suggested={suggestedReason} aiReason={aiReason} ruleMissing={ruleMissing} onSubmit={(value) => review.mutate({ callId, decision: decisionOfChoice(pending), note, disagreement: value, sell: pending === "verkaufen" })} onCancel={() => setPending(null)} />}
            {followUp && !pending && <DisagreementBox key={`f${followUp.id}`} after ai={followUp.ai} decision={followUp.decision} label="Notiz speichern" training={false} questions={kiDoubts} suggested={suggestedReason} aiReason={aiReason} busy={noteFollowUp.isPending} onSubmit={(value) => value && noteFollowUp.mutate({ id: followUp.id, reason: value.reason, note: value.note, aiCheck: value.aiCheck ?? null })} onCancel={() => setFollowUp(null)} />}
            <Input className="gq-decide-input" value={note} placeholder="Notiz zur Entscheidung (optional)" title="Geht mit dem Klick auf eine Entscheidung oben mit" aria-label="Notiz zur Entscheidung" onChange={(event) => setNote(event.target.value)} />
            {decidedAt && data.decision !== "offen" && <p className="gq-decided-at"><b>{decisionLabel[data.decision]}</b> am {berlinMoment(decidedAt)}{data.decidedBy === "manuell" ? (data.reviewer ? ` · von ${data.reviewer}` : " · von Hand") : data.decidedByHand ? ` · ${handDecisionText(data.decidedByHand.name)}` /* v547 */ : " · automatisch"}</p>}
            {data.reviewNote && <p className="gq-decide-note">Notiz: {data.reviewNote}</p>}
            <CallAiNotes items={aiNotes} canEdit onChanged={refresh} />
          </div>}
        </div>
      <dl className="gq-call-facts">
        <div><dt>Agent</dt><dd><AgentEdit bare callId={data.id} agentName={data.agentName ?? null} manual={data.agentSource === "manuell"} fromDialer={data.agentSource === "dialer"} alias={(data as { agentAlias?: string | null }).agentAlias || null} viaAlias={data.agentSource === "alias"} onChanged={() => { call.refetch(); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); utils.leadops.dialerAgentReport.invalidate(); utils.leadops.callAgentNames.invalidate(); }} /></dd></div>
        <div><dt>Kampagne</dt><dd>{data.campaign ?? data.provider}{data.dialerCampaign && campaignKey(data.dialerCampaign) !== campaignKey(data.campaign) ? <small className="gq-dialer-campaign" title="So heißt die Kampagne im Dialer">im Dialer: {data.dialerCampaign}</small> : null}</dd></div>
        {data.category || data.leadCategory ? <div><dt>Lead-Kategorie</dt><CategoryFact category={data.category} leadCategory={data.leadCategory ?? null} source={(data.categorySource ?? null) as CallCategorySource | null} dialerCategory={dialer?.category ?? null} /></div> : null}
        <div><dt>Einwilligung zur Aufnahme</dt><dd>{data.consent ? `Ja (${data.consentSource ?? "Dialer"})` : "Nein"}</dd></div>
        {/* v449 (Frage vom 07.12.: „Wo sind die Opt-ins hin?“): ob es einen Opt-in-Nachweis gibt – gleich oben; „ansehen“ springt zu den Nachweisen */}
        {!quality && <div className="gq-optin-fact"><dt>Opt-in</dt><dd><CallOptInFact callId={data.id} publicId={data.leadPublicId ?? null} decision={data.decision} status={data.status} /></dd></div>}
        {data.leadPublicId ? <div className="gq-lead-fact"><dt>Lead</dt><dd className="gq-lead-line"><span className="gq-lead-id">{data.leadPublicId}</span>{data.leadStatus ? <span className="gq-chip">{data.leadStatus}</span> : null}{leadsAllowed && <button type="button" className="gq-link" title={`Lead ${data.leadPublicId} auf der Lead-Seite öffnen`} onClick={() => openInApp(leadUrl(data.leadPublicId!))}>Lead öffnen</button>}</dd></div> : null}
        {!agentView && <div className="gq-block-fact"><dt>Sperrliste</dt><dd><BlockContactButton callId={data.id} source="Gespräche" variant="ghost" canUnblock={!quality} /></dd></div>}
        {dialer?.result ? <div><dt>Ergebnis im Dialer</dt><dd>{dialer.result}</dd></div> : null}
      </dl>
      </div>
    </section>
    {agentView ? <>{data.reviewNote ? <section className="surface-panel operations-panel gq-panel gq-decide" aria-label="Notiz zur Entscheidung"><div className="gq-panel-head"><div><h2>Notiz zur Entscheidung</h2><p>Das hat die Qualitätskontrolle zu diesem Gespräch notiert.</p></div></div><p className="gq-decide-note">{data.reviewNote}</p></section> : null}{data.status === "bewertet" ? <AgentObjection callId={callId} decision={data.decision} items={aiNotes} onChanged={refresh} /> : null /* v444 */}</> : null}
    {/* v470 (Wunsch vom 09.12.: „Bau ‚Lead-Daten prüfen‘ unterhalb von ‚Aufnahme anhören‘ und oberhalb der Prüffragen ein“): Der Kasten steht jetzt gleich
        unter dem Kasten mit Aufnahme und Entscheidung – von v464 bis v469 stand er unter Prüffragen und Kriterien. Fehlt eine wichtige Angabe, meldet er es. */}
    {!agentView && <CallLeadDataPanel callId={callId} onSaved={refresh} />}
    <div className="gq-detail-grid">
      <section className="surface-panel operations-panel gq-panel" aria-label="Prüffragen">
        <div className="gq-panel-head"><div><h2>Prüffragen{data.campaign ? <span> {data.campaign}</span> : null}</h2><p>Diese Fragen entscheiden über Freigabe, Prüfung oder Zurückweisung.{agentView ? "" : training ? " Jede Antwort lässt sich von Hand ändern – die Entscheidung folgt sofort." : " Jede Antwort lässt sich von Hand ändern – die Entscheidung folgt sofort, und der Lead geht mit."}{data.nextStep ? <> <b>Aktuell:</b> {data.nextStep}</> : null}</p></div></div>
        <ul className="gq-qlist">{(data.questions ?? []).map((question) => { const answer = data.qualificationAnswers?.[question.key]; const rule = ((question as { rule?: Rule }).rule ?? "info") as Rule; const given = answer?.answer ?? "unklar"; return <li key={question.key} className={`gq-q is-${given}`}>
          <div className="gq-q-text"><strong>{question.label}</strong><span className="gq-q-tags"><span className={`gq-rule is-${rule}`}>{RULE_SHORT[rule]}</span>{question.onlyFor && <span className="gq-rule">nur {SCOPE_LABEL[question.onlyFor]}</span>}<AtChip at={marks[questionMark(question.key)]} label={question.label} onJump={canPlay ? jump : null} />{handOf.has(question.key) || changedByHand.has(question.key) ? <span className="gq-rule ka-changed" title={changedByHand.has(question.key) ? "Von Hand geändert – steht unter „KI-Abweichungen“" : "Von Hand gesetzt – dieselbe Antwort wie die KI"}>{handAnswerText({ name: handOf.get(question.key)?.name ?? null, aiAnswer: changedByHand.has(question.key) ? changedByHand.get(question.key) ?? null : undefined, changed: changedByHand.has(question.key) }) /* v547: immer „von Hand“, mit Namen */}</span> : null}</span>{answer?.note && <Expandable text={answer.note} className="gq-q-note" />}</div>
          <div className="gq-answers" role="group" aria-label={`Antwort: ${question.label}`}>{(["ja", "nein", "unklar"] as const).map((option) => <button key={option} type="button" className={`gq-answer is-${option} ${given === option ? "is-on" : ""} ${locked ? "is-waiting" : ""}`} aria-pressed={given === option} disabled={locked || agentView} title={locked ? lockHint("die Prüffragen beantworten") : undefined} onClick={() => void answerByHand(question.key, option)}>{option === "ja" ? "Ja" : option === "nein" ? "Nein" : "Unklar"}</button>)}</div>
        </li>; })}</ul>
        {!(data.questions ?? []).length && <p className="gq-panel-empty">Für diese Kampagne sind keine Fragen hinterlegt.</p>}
      </section>
      <section className="surface-panel operations-panel gq-panel" aria-label="Kriterien">
        <div className="gq-panel-head"><div><h2>Kriterien{data.criteriaCustom ? <span> eigene der Kampagne</span> : null}</h2>{data.verdict && <p>KI-Einschätzung zur Gesprächsqualität: <b>{verdictLabel[data.verdict]}</b>{typeof data.score === "number" && <>, Qualitätsnote <b>{data.score} %</b> (aus den gewichteten Kriterien)</>}. Entschieden wird aber über die Prüffragen (K.-o. und Pflicht) – deshalb kann die Ampel davon abweichen.</p>}</div></div>
        {data.criteriaUnscored && <p className="cq-unscored">Die Kriterien dieses Gesprächs sind noch nicht bewertet. Das holt die Software in den nächsten Minuten automatisch nach – die Ampel oben gilt trotzdem, denn sie kommt aus den Prüffragen.{quality ? "" : " Sofort geht es mit „Neu bewerten“."}{data.criteriaNote ? <span className="mt-1 block opacity-70">Technischer Hinweis: {data.criteriaNote}</span> : null}</p>}
        <ul className="gq-clist">{data.criteria.map((criterion) => { const mood = criterion.score === null ? "offen" : criterion.score >= 7 ? "gruen" : criterion.score >= 4 ? "gelb" : "rot"; return <li key={criterion.key} className={`gq-c is-${mood}`}>
          <div className="gq-c-head"><strong>{criterion.label}</strong><small>Gewicht {criterion.weight}</small><AtChip at={marks[criterionMark(criterion.key)]} label={criterion.label} onJump={canPlay ? jump : null} />{criterion.score !== null && <b className="cq-percent-sm">{criterion.score * 10} %</b>}<span className="cq-mood is-sm" title={criterion.score === null ? "Noch nicht bewertet" : `Einschätzung der KI: ${criterion.score >= 7 ? "erfüllt" : criterion.score >= 4 ? "teilweise" : "nicht erfüllt"}`}><Face mood={mood} size={24} /></span></div>
          <i className="gq-c-bar" aria-hidden="true"><i style={{ width: `${((criterion.score ?? 0) / 10) * 100}%` }} /></i>
          {criterion.evidence && <Expandable text={criterion.evidence} quote className="gq-c-evidence" />}
        </li>; })}</ul>
        {/* v461 (Frage vom 08.12.: „Das ist nicht gleich – es müssten doch immer gleich viele sein?“): Die eingebaute K.-o.-Frage hat kein Kriterium – das steht hier */}
        {(data.questions ?? []).some((question) => question.key === DATA_ORIGIN_QUESTION.key) ? <p className="gq-c-builtin">Bei den Prüffragen steht eine mehr: „{DATA_ORIGIN_QUESTION.label}“ ist eingebaut und gilt in jeder Kampagne als K.-o. Sie entscheidet nur, ob der Lead raus darf – Punkte für die Note gibt sie nicht.</p> : null}
        {!data.criteriaUnscored && data.status === "bewertet" && data.criteria.some((criterion) => criterion.score === null) ? <p className="cq-unscored gq-c-later">Für {data.criteria.filter((criterion) => criterion.score === null).map((criterion) => `„${criterion.label}“`).join(", ")} gibt es bei diesem Gespräch noch keine Punkte – der Punkt kam später dazu.{quality ? "" : " „Neu bewerten“ holt sie nach."}</p> : null}
      </section>
    </div>
    {/* Seit v377 unter Prüffragen und Kriterien in dieser Reihenfolge: Opt-in-Nachweise → was der Dialer gemeldet hat → Transkript (das Längste steht am Ende) */}
    {data.leadPublicId && !quality && <section id="gq-optins" className="surface-panel operations-panel gq-panel"><OptInPanel publicId={data.leadPublicId} onChanged={refresh} /></section>}
    {/* v455: noch kein Lead (vor der Freigabe) – derselbe Kasten als Vorschau: für wen, was fehlt, die Stelle aus dem Gespräch */}
    {!data.leadPublicId && !quality && data.status !== "ohne_einwilligung" && data.decision !== "zurueckgewiesen" && <section id="gq-optins" className="surface-panel operations-panel gq-panel"><OptInPreview callId={data.id} /></section>}
    {/* v455 (Wunsch 08.12.): „Transkript“ und „Vom Dialer gemeldet“ als Klappfenster – standardmäßig zu; das Transkript steht über „Vom Dialer gemeldet“ */}
    <FoldSection key={`t-${data.id}`} label="Transkript" className="is-wide" hint={segments.length > 0 ? (canPlay ? "Ein Klick auf eine Zeile spielt die Aufnahme ab dieser Stelle. Die Zeile, die gerade läuft, ist hervorgehoben." : "Links steht, wann im Gespräch der Satz fällt.") : null}>
      {segments.length > 0 ? <TimedTranscript segments={segments} onJump={canPlay ? jump : null} subscribe={subscribeTime} /> : <Transcript text={data.transcript ?? null} fallback={data.status === "ohne_einwilligung" ? "Ohne dokumentierte Einwilligung wird das Gespräch nicht transkribiert." : "Noch kein Transkript."} />}
    </FoldSection>
    {dialer && (dialerFacts.length > 0 || dialer.fields.length > 0 || (dialer.note && agentView)) && <FoldSection key={`d-${data.id}`} label="Vom Dialer gemeldet" className="gq-dialer" hint={`Diese Angaben hat der Dialer mit dem Gespräch geschickt. ${data.leadPublicId ? "Sie stehen im Lead; vorhandene Angaben wurden nicht überschrieben." : "Bei einer Freigabe wird daraus der Lead."}`}>
      {(dialerFacts.length > 0 || dialer.fields.length > 0) && <dl className="gq-dialer-facts">{dialerFacts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}{dialer.fields.map((field) => <div key={field.label} className="is-extra"><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>}
      {dialer.note && agentView && <p className="gq-dialer-note"><b>Memo des Agenten</b>{dialer.note}</p>}
    </FoldSection>}
    {listen.party !== null && <MilestoneParty value={listen.party} onClose={listen.closeParty} />}
  </div>;
}

/**
 * v449 (Frage vom 07.12.: „Wo sind die Opt-ins hin?“): oben bei den Angaben, ob es einen Opt-in-Nachweis gibt. Mit Lead der beste für den Fachbetrieb
 * (zu diesem Gespräch zuerst, dann gültig vor offen und unvollständig – wie in der Liste) und „ansehen“, das zu den Opt-in-Nachweisen unter Prüffragen
 * und Kriterien springt. Ohne Lead gibt es noch keinen: angelegt wird er mit der Freigabe (aus der Einwilligungsstelle des Gesprächs).
 */
const OPT_IN_RANK: Record<string, number> = { gueltig: 0, offen: 1, unvollstaendig: 2, abgelehnt: 3, widerrufen: 4 };
/** v455 (Wunsch 08.12.): Klappfenster im Gespräch – standardmäßig zu. Der Inhalt bleibt im Dokument und ist nur ausgeblendet (die Aufnahme läuft weiter, Zeilen bleiben anklickbar). */
function FoldSection({ label, className = "", hint, children }: { label: string; className?: string; hint?: string | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <section className={`surface-panel operations-panel gq-panel gq-fold ${open ? "is-open" : ""} ${className}`} aria-label={label}>
    <div className="gq-panel-head"><div><h2><button type="button" className="gq-fold-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight aria-hidden="true" />{label}</button></h2>{hint ? <p hidden={!open}>{hint}</p> : null}</div><button type="button" className="gq-fold-more" tabIndex={-1} aria-hidden="true" onClick={() => setOpen(!open)}>{open ? "Zuklappen" : "Aufklappen"}</button></div>
    <div className="gq-fold-body" hidden={!open}>{children}</div>
  </section>;
}
function CallOptInFact({ callId, publicId, decision, status }: { callId: number; publicId: string | null; decision: string; status: string }) {
  const list = trpc.leadops.listOptIns.useQuery({ publicId: publicId ?? "" }, { retry: false, enabled: Boolean(publicId) });
  if (!publicId) return <span className="gq-optin-none">{status === "ohne_einwilligung" ? "keiner – ohne Einwilligung" : decision === "zurueckgewiesen" ? "keiner – zurückgewiesen" : "wird mit der Freigabe angelegt"}{status !== "ohne_einwilligung" && decision !== "zurueckgewiesen" ? <button type="button" className="gq-link" onClick={() => document.getElementById("gq-optins")?.scrollIntoView({ behavior: "smooth", block: "start" })}>Vorschau ansehen</button> : null}</span>;
  if (list.isLoading) return <span className="gq-optin-none">wird geladen …</span>;
  const rows = list.data ?? []; const forBuyer = rows.filter((row) => row.grantedTo === "kaeufer"); const pool = forBuyer.length ? forBuyer : rows;
  const best = [...pool].sort((a, b) => Number(b.callRecordId === callId) - Number(a.callRecordId === callId) || (OPT_IN_RANK[a.status] ?? 9) - (OPT_IN_RANK[b.status] ?? 9))[0];
  if (!best) return <span className="gq-optin-none">noch keiner</span>;
  return <><OptInBadge status={best.status} kind={best.kind} buyerName={best.buyerName} missing={best.missing} /><span className="gq-optin-number">{best.number}</span>{rows.length > 1 ? <span className="gq-optin-more" title={`${rows.length} Opt-in-Nachweise zu diesem Lead`}>+{rows.length - 1}</span> : null}<button type="button" className="gq-link" onClick={() => document.getElementById("gq-optins")?.scrollIntoView?.({ block: "start", behavior: "smooth" })}>ansehen</button></>;
}

/** Zeit einer Stelle im Gespräch („1:31“). Mit Aufnahme ein Knopf, der dorthin springt und abspielt; ohne Aufnahme nur die Zeit. */
function AtChip({ at, label, onJump }: { at: number | undefined; label: string; onJump: ((seconds: number) => void) | null }) {
  if (typeof at !== "number") return null;
  if (!onJump) return <span className="gq-at is-static" title="Stelle im Gespräch">{clock(at)}</span>;
  return <button type="button" className="gq-at" title={`In der Aufnahme zu ${clock(at)} springen`} aria-label={`${label}: in der Aufnahme zu ${clock(at)} springen`} onClick={() => onJump(at)}><Play aria-hidden="true" />{clock(at)}</button>;
}
/** Abschrift mit Zeiten: jede Zeile trägt ihre Zeit; ein Klick spielt ab dieser Stelle, die laufende Zeile ist hervorgehoben. */
function TimedTranscript({ segments, onJump, subscribe }: { segments: CallSegment[]; onJump: ((seconds: number) => void) | null; subscribe: (listener: (seconds: number) => void) => () => void }) {
  const [current, setCurrent] = useState(-1); const list = useRef<HTMLOListElement>(null);
  useEffect(() => subscribe((seconds) => { const index = segmentIndexAt(segments, seconds); setCurrent((old) => (old === index ? old : index)); }), [segments, subscribe]);
  // Lange Gespräche: Die Liste rollt mit, sobald die laufende Zeile aus ihrem Fenster wandert (nur in der Liste – die Seite bleibt, wo sie ist)
  useEffect(() => { const box = list.current; const row = box?.children[current] as HTMLElement | undefined; if (!box || !row || box.clientHeight <= 0 || box.scrollHeight <= box.clientHeight) return; const top = row.offsetTop; if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 3); }, [current]);
  const rows = segments.map((segment) => { const match = segment.sp === undefined ? /^\s*([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß .\-]{0,28}?):\s+(.*)$/.exec(segment.t) : null; return { at: segment.s, who: segment.sp !== undefined ? `Sprecher ${segment.sp + 1}` : match ? match[1].trim() : "", text: match ? match[2] : segment.t }; });
  const speakers = Array.from(new Set(rows.map((row) => row.who).filter(Boolean)));
  return <ol ref={list} className="gq-segs">{rows.map((row, index) => { const body = <><time>{clock(row.at)}</time><span>{row.who && <b className={`is-speaker-${Math.max(0, speakers.indexOf(row.who)) % 4}`}>{row.who}</b>}{row.text}</span></>; return <li key={index}>{onJump ? <button type="button" className={`gq-seg ${index === current ? "is-now" : ""}`} aria-current={index === current ? "true" : undefined} aria-label={`Ab ${clock(row.at)} abspielen: ${row.text.slice(0, 80)}`} onClick={() => onJump(row.at)}>{body}</button> : <div className="gq-seg is-static">{body}</div>}</li>; })}</ol>;
}
/** Abschrift als Gespräch: erkennt Zeilen wie „Agent: …“ / „Kunde: …“ und setzt sie als Wortwechsel; sonst bleibt der Text, wie er ist. */
function Transcript({ text, fallback }: { text: string | null; fallback: string }) {
  if (!text?.trim()) return <p className="gq-panel-empty">{fallback}</p>;
  const turns: Array<{ who: string; text: string }> = [];
  for (const line of text.split(/\n+/)) { const match = /^\s*([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß .\-]{0,28}?):\s+(.*)$/.exec(line); if (match) turns.push({ who: match[1].trim(), text: match[2] }); else if (turns.length && line.trim()) turns[turns.length - 1].text += ` ${line.trim()}`; else if (line.trim()) turns.push({ who: "", text: line.trim() }); }
  const speakers = Array.from(new Set(turns.map((turn) => turn.who).filter(Boolean)));
  if (speakers.length < 2 || speakers.length > 4) return <pre className="gq-transcript">{text}</pre>;
  return <div className="gq-turns">{turns.map((turn, index) => <p key={index} className={`gq-turn is-speaker-${Math.max(0, speakers.indexOf(turn.who))}`}>{turn.who && <b>{turn.who}</b>}<span>{turn.text}</span></p>)}</div>;
}

/* ─────────────── Dialer & Bewertung: links die Abschnitte mit ihrem Stand, rechts immer genau ein Abschnitt ─────────────── */
type SettingsTab = "anbindung" | "alias" | "vorlagen" | "bewertung" | "regeln" | "daten" | "beispiele" | "abweichungen" | "aufnahmen" | "testen" | "verbrauch";
/** v444 (Wunsch vom 06.12.: „Bau die KI-Abweichung bei Dialer und Bewertung ein – da soll es ein extra Menü geben“) */
const DEVIATIONS_AREA = "KI-Abweichungen";
/** v501 (Wunsch vom 13.12.: „den Verbrauch und den Speicher in ein eigenes Menü packen“) – bis v500 zwei Knöpfe über jedem Abschnitt */
const USAGE_AREA = "Verbrauch & Speicher";
/** v524: „Aufnahmen testen“ – bis v523 ein Knopf über der Liste der Gespräche */
const IMPORT_AREA = "Aufnahmen testen";
const SETTINGS_TABS: Array<[SettingsTab, typeof Cable, string]> = [["anbindung", Cable, "Anbindung"], ["alias", Users, "Alias-Namen"], ["vorlagen", LayoutTemplate, "Vorlagen"], ["bewertung", Gauge, "Kriterien und Ampel"], ["regeln", ListOrdered, "Eigene Regeln"], ["daten", TextSearch, "Daten auslesen"], ["beispiele", BookOpenText, "Beispiele für die KI"], ["abweichungen", MessageSquareWarning, DEVIATIONS_AREA], ["aufnahmen", Upload, IMPORT_AREA], ["testen", FlaskConical, "Ausprobieren"], ["verbrauch", Activity, USAGE_AREA]];
/** Abschnitt aus der Adresse (nur „KI-Abweichungen“ steht dort – so führt „Zurück“ aus einem Gespräch wieder dorthin) */
const settingsTabFromUrl = (): SettingsTab | null => { const params = new URLSearchParams(window.location.search); return params.get("bereich") === DEVIATIONS_AREA || params.get("view") === DEVIATIONS_AREA ? "abweichungen" : params.get("bereich") === USAGE_AREA ? "verbrauch" : params.get("bereich") === IMPORT_AREA ? "aufnahmen" : null; }; // v473: wieder ein Abschnitt hier (v465–v472: eigener Punkt neben „Agenten“)
/** Welche Felder zu welchem Abschnitt gehören – daraus entsteht der Punkt „ungespeichert“ in der Leiste. */
const SETTINGS_FIELDS: Partial<Record<SettingsTab, string[]>> = { anbindung: ["enabled", "autoDeliver", "trainingMode", "trainingCampaigns", /* v479 */ "trainingStartDay", "trainingRestart", "consentRequired", "fieldMapping", "recordingAuthHeader", "transcriptionProvider", "transcriptionLanguage"], bewertung: ["criteria", "instructions", "autoApproveThreshold", "autoRejectThreshold", "retentionDays"], regeln: ["decisionRules"], daten: ["extractFields"], beispiele: ["examples"] };
const RULE_IDEAS = [{ label: "Warnsignal vorhanden", field: "redFlags", op: "any", value: "", decision: "zurueckgewiesen", then: "zurückweisen" }, { label: "Transkript enthält „Mieter“", field: "transcript", op: "contains", value: "Mieter", decision: "pruefen", then: "zur Prüfung" }, { label: "Gesamtpunkte höchstens 30", field: "score", op: "lte", value: "30", decision: "zurueckgewiesen", then: "zurückweisen" }] as const;
const FIELD_IDEAS = [{ key: "dachflaeche", label: "Dachfläche", question: "Wie groß ist die Dachfläche?" }, { key: "baujahr", label: "Baujahr", question: "In welchem Jahr wurde das Haus gebaut?" }, { key: "wunschtermin", label: "Wunschtermin", question: "Wann soll sich ein Fachbetrieb melden?" }];
const VERDICT_CHOICES = [["verkaufbar", "gruen", "Verkaufbar"], ["nachfassen", "gelb", "Nachfassen"], ["nicht_verkaufbar", "rot", "Nicht verkaufbar"]] as const;
/** Aus einer Bezeichnung wird das Kürzel (Kleinbuchstaben, Ziffern, Unterstrich). */
const keyOf = (text: string) => text.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
const cleanKey = (text: string) => text.replace(/[^a-z0-9_]/gi, "").toLowerCase();
const whole = (value: string, max: number) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
/** Schalter – der ganze Kasten ist die Schaltfläche. */
const Switch = ({ checked, onChange, label, hint, plain = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string; plain?: boolean }) => <button type="button" role="switch" aria-checked={checked} className={`gs-switch ${checked ? "is-on" : ""} ${plain ? "is-plain" : ""}`} onClick={() => onChange(!checked)}><i aria-hidden="true" /><span><b>{label}</b>{hint && <small>{hint}</small>}</span></button>;

/** v473: Zahl der offenen KI-Abweichungen am Knopf „Dialer & Bewertung“ – dort steht der Abschnitt wieder (v465–v472 war es ein eigener Knopf neben „Agenten“). */
function DeviationsCount() {
  const training = trpc.leadops.callTraining.useQuery(undefined, { retry: false, staleTime: 30_000 }); const open = training.data?.deviationsOpen ?? 0;
  return open ? <span className="gq-dev-count" title={`${open.toLocaleString("de-DE")} KI-Abweichungen offen – unter „Controlling“ → „KI-Abweichungen“`} aria-label={`${open} KI-Abweichungen offen`}>{open.toLocaleString("de-DE")}</span> : null;
}
function CallQaSettings({ onOpenCall }: { onOpenCall: (callId: number) => void }) {
  const utils = trpc.useUtils();
  const settings = trpc.leadops.getCallQaSettings.useQuery(undefined, { retry: false });
  const [tab, setTabState] = useState<SettingsTab>(() => settingsTabFromUrl() ?? "anbindung"); // der gewählte Abschnitt bleibt stehen, auch wenn das Formular nach dem Speichern neu aufgebaut wird
  const setTab = (next: SettingsTab) => { setTabState(next); try { const params = new URLSearchParams(window.location.search); if (next === "abweichungen") params.set("bereich", DEVIATIONS_AREA); else if (next === "verbrauch") params.set("bereich", USAGE_AREA); else if (next === "aufnahmen") params.set("bereich", IMPORT_AREA); else params.delete("bereich"); const url = `/?${params.toString()}`; if (`${window.location.pathname}${window.location.search}` !== url) window.history.replaceState(window.history.state, "", url); } catch { /* ohne Verlauf weiter */ } };
  if (settings.error) return <section className="surface-panel p-6 text-sm text-red-200">{settings.error.message}</section>;
  if (!settings.data) return <section className="surface-panel p-6 text-sm text-slate-400">Einstellungen werden geladen…</section>;
  return <SettingsForm key={settings.data.updatedAt ? String(settings.data.updatedAt) : "init"} data={settings.data} tab={tab} onTab={setTab} onOpenCall={onOpenCall} onDone={() => { utils.leadops.getCallQaSettings.invalidate(); utils.leadops.listCalls.invalidate(); utils.leadops.callStatistics.invalidate(); }} />;
}

/**
 * v479 (Wunsch vom 10.12.: „Ich hab einmal den Einarbeitungsmodus ein- und ausgeschaltet – jetzt fängt er wieder an, von vorne zu zählen …“):
 * Beginn der Einarbeitung. Ab hier zählen das Team („Seit Beginn“) und die Warteschlange. Aus- und wieder Einschalten ändert ihn nicht mehr.
 * Ein anderer Tag → 0 Uhr deutscher Zeit (zurückstellen holt Gespräche, die seitdem noch „Zur Prüfung“ warten, wieder in die Warteschlange);
 * „Ab jetzt neu beginnen“ → von vorne. Gespeichert wird mit „Änderungen speichern“.
 */
const START_AT = (at: Date | string) => new Date(at).toLocaleString("de-DE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
const START_DAY = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Berlin" });
function TrainingStart({ savedSince, savedOn, day, restart, onDay, onRestart }: { savedSince: Date | string | null; savedOn: boolean; day: string; restart: boolean; onDay: (day: string) => void; onRestart: (restart: boolean) => void }) {
  const today = berlinDayOf(new Date()); const savedDay = savedSince ? berlinDayOf(savedSince) : "";
  const hint = restart ? "Beim Speichern beginnt die Einarbeitung neu – ab dann zählen das Team („Seit Beginn“) und die Warteschlange von vorne."
    : day && day !== savedDay ? `Ab ${START_DAY(day)}, 0 Uhr: Das Team („Seit Beginn“) zählt ab dann, und Gespräche, die seitdem noch „Zur Prüfung“ warten, kommen wieder in die Warteschlange.`
    : savedSince ? `${savedOn ? "Läuft" : "Zählt beim Einschalten weiter"} seit ${START_AT(savedSince)} Uhr. Aus- und wieder Einschalten ändert den Beginn nicht. Zurückstellen: einen früheren Tag wählen.`
    : "Beginnt beim Speichern (ab jetzt). Oder einen Tag wählen, ab dem gezählt wird.";
  return <div className="gs-training-start" role="group" aria-label="Beginn der Einarbeitung">
    <span className="gs-scope-label">Beginn</span>
    <input type="date" className="gs-start-day" aria-label="Beginn der Einarbeitung (Tag)" value={restart ? "" : day} min={shiftDay(today, -366)} max={today} onChange={(event) => onDay(event.target.value)} />
    <button type="button" className={`gs-scope ${restart ? "is-on" : ""}`} aria-pressed={restart} onClick={() => onRestart(!restart)}>Ab jetzt neu beginnen</button>
    <small className="gs-start-hint">{hint}</small>
  </div>;
}

function SettingsForm({ data, onDone, tab, onTab, onOpenCall }: { data: Settings; onDone: () => void; tab: SettingsTab; onTab: (tab: SettingsTab) => void; onOpenCall: (callId: number) => void }) {
  const initial = () => ({ enabled: data.enabled, consentRequired: data.consentRequired, autoApproveThreshold: data.autoApproveThreshold, autoRejectThreshold: data.autoRejectThreshold, autoDeliver: data.autoDeliver, criteria: data.criteria, instructions: data.instructions ?? "", fieldMapping: data.fieldMapping, recordingAuthHeader: data.recordingAuthHeader, transcriptionProvider: data.transcriptionProvider, transcriptionLanguage: data.transcriptionLanguage, retentionDays: data.retentionDays, decisionRules: data.decisionRules, examples: data.examples, extractFields: data.extractFields, trainingMode: Boolean(data.trainingMode), /* v451: null = alle Kampagnen */ trainingCampaigns: trainingCampaignList(data.trainingCampaigns), /* v479: Beginn der Einarbeitung (Tag, deutsche Zeit) und „Ab jetzt neu beginnen“ */ trainingStartDay: data.trainingSince ? berlinDayOf(data.trainingSince) : "", trainingRestart: false });
  type Form = ReturnType<typeof initial>;
  const saved = useMemo(() => JSON.stringify(initial()), [data]);
  const base = useMemo(() => JSON.parse(saved) as Record<string, unknown>, [saved]);
  const [form, setForm] = useState(initial);
  useEffect(() => { setForm(initial()); }, [saved]); // nur wenn sich der gespeicherte Stand wirklich ändert – ein bloßes Neuladen der Daten verwirft keine Eingaben
  const patch = (changes: Partial<Form>) => setForm((current) => ({ ...current, ...changes }));
  const dirtyTabs = SETTINGS_TABS.map(([key]) => key).filter((key) => (SETTINGS_FIELDS[key] ?? []).some((name) => JSON.stringify((form as Record<string, unknown>)[name]) !== JSON.stringify(base[name])));
  const dirty = dirtyTabs.length > 0;
  const save = trpc.leadops.saveCallQaSettings.useMutation({ onSuccess: () => { toast.success("Einstellungen gespeichert."); onDone(); }, onError: (error) => toast.error(error.message) });
  // v451: Kampagnen für „Einarbeitung gilt für“ und „Als Kampagne anlegen“ (Vorlagen)
  const settingsUtils = trpc.useUtils();
  const campaignList = trpc.leadops.listCallQaCampaigns.useQuery(undefined, { retry: false });
  const campaignNames = Array.from(new Set([...(campaignList.data ?? []).map((item) => item.name), ...(form.trainingCampaigns ?? [])].filter(Boolean))).sort((a, b) => a.localeCompare(b, "de"));
  const inTraining = (name: string) => Boolean(form.trainingCampaigns?.some((item) => item.toLowerCase() === name.toLowerCase()));
  const toggleTraining = (name: string) => { const list = form.trainingCampaigns ?? []; const next = inTraining(name) ? list.filter((item) => item.toLowerCase() !== name.toLowerCase()) : [...list, name]; patch({ trainingCampaigns: next.length ? next : null }); };
  const createCampaign = trpc.leadops.applyPresetToCampaign.useMutation({ onSuccess: (result, variables) => { toast.success(`Kampagne „${variables.campaign}“ angelegt – ${result.questions} Prüffragen und ${result.criteria} Kriterien. Unter „Gespräche → Einstellen“ wählst du, an welchen Käufer ihre Leads gehen.`); void settingsUtils.leadops.listCallQaCampaigns.invalidate(); }, onError: (error) => toast.error(error.message) });
  const submit = () => {
    if (!form.criteria.length) { onTab("bewertung"); toast.error("Mindestens ein Kriterium ist nötig."); return; }
    if (form.criteria.some((criterion) => !criterion.key.trim() || !criterion.label.trim())) { onTab("bewertung"); toast.error("Bitte jedem Kriterium eine Bezeichnung geben."); return; }
    if (form.criteria.reduce((sum, criterion) => sum + (Number(criterion.weight) || 0), 0) <= 0) { onTab("bewertung"); toast.error("Mindestens ein Kriterium braucht ein Gewicht über 0."); return; }
    if (form.autoRejectThreshold >= form.autoApproveThreshold) { onTab("bewertung"); toast.error("„Rot bis“ muss kleiner sein als „Grün ab“."); return; }
    save.mutate(form);
  };
  const rotate = trpc.leadops.rotateCallQaToken.useMutation({ onSuccess: () => { toast.success("Neue Webhook-Adresse erzeugt. Bitte im Dialer aktualisieren."); onDone(); }, onError: (error) => toast.error(error.message) });
  const simulate = trpc.leadops.simulateCall.useMutation({ onSuccess: (result) => { toast[result.status === "bewertet" ? "success" : "error"](result.status === "bewertet" ? `Bewertung: ${MOOD[moodOf({ verdict: result.verdict, decision: result.aiDecision ?? result.decision, status: result.status, score: result.score })].label} – ${verdictLabel[result.verdict ?? "unklar"]} → ${decisionLabel[result.decision]}${result.aiDecision && result.aiDecision !== result.decision ? ` (Vorschlag der KI: ${CHOICE_LABEL[result.aiDecision]})` : ""}` : result.error ?? "Fehlgeschlagen"); onDone(); }, onError: (error) => toast.error(error.message) });
  const [transcript, setTranscript] = useState(""); const [testLead, setTestLead] = useState("");
  const [presetAll, setPresetAll] = useState(true);
  const applyPreset = trpc.leadops.applyCallQaPreset.useMutation({ onSuccess: (result) => { toast.success(`Vorlage übernommen – Kriterien, KI-Anweisung und Prüffragen sind gesetzt${result.campaigns ? ` (auch für ${result.campaigns} Kampagnen-Fragensätze)` : ""}.`); onDone(); onTab("bewertung"); }, onError: (error) => toast.error(error.message) });
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); toast.success("Kopiert."); } catch { toast.error("Kopieren nicht möglich."); } };
  const mappingKeys: Array<[keyof typeof form.fieldMapping, string]> = [["callId", "Gesprächs-ID"], ["leadId", "Lead-ID (unsere)"], ["phone", "Telefonnummer"], ["agent", "Agent"], ["campaign", "Kampagne"], ["direction", "Richtung"], ["startedAt", "Beginn"], ["duration", "Dauer (Sek.)"], ["recordingUrl", "Aufzeichnungs-URL"], ["transcript", "Transkript (falls vorhanden)"], ["consent", "Einwilligung"]];
  const sample = JSON.stringify({ [form.fieldMapping.callId]: "abc-123", [form.fieldMapping.leadId]: "API-1A2B3C4D", [form.fieldMapping.phone]: "+49 170 1234567", [form.fieldMapping.agent]: "Deniz Kaya", [(form.fieldMapping as Record<string, string>).category ?? CONTACT_MAPPING.category]: "PV", [form.fieldMapping.campaign]: "PV Q4", [form.fieldMapping.startedAt]: "2026-09-23T10:15:00Z", [form.fieldMapping.duration]: 312, [form.fieldMapping.recordingUrl]: "https://…/aufzeichnung.mp3", [form.fieldMapping.consent]: true }, null, 2);

  // Aufnahme → Text: welcher Dienst gerade greift (oder dass keiner eingerichtet ist)
  const { openai, deepgram } = data.transcriptionAvailable; const provider = form.transcriptionProvider;
  const textService = provider === "payload" ? "Transkript kommt vom Dialer – kein Dienst nötig." : provider === "openai" || (provider === "auto" && openai) ? "Aktiv: OpenAI Whisper (Schlüssel beim Hosting hinterlegt)." : provider === "deepgram" || (provider === "auto" && deepgram) ? "Aktiv: Deepgram (Schlüssel beim Hosting hinterlegt)." : null;
  const enabledHint = form.enabled ? (form.enabled === data.enabled ? "An: Gespräche werden angenommen und bewertet." : "Wird nach dem Speichern eingeschaltet.") : (form.enabled === data.enabled ? "Aus: Es wird nichts angenommen (Antwort „call evaluation disabled“)." : "Wird nach dem Speichern ausgeschaltet.");

  // Listen bearbeiten
  const setCriterion = (index: number, changes: Partial<Form["criteria"][number]>) => setForm((current) => ({ ...current, criteria: current.criteria.map((item, i) => i === index ? { ...item, ...changes } : item) }));
  const savedCriteria = new Set(((base.criteria as Form["criteria"] | undefined) ?? []).map((criterion) => criterion.key));
  /** Neue Kriterien bekommen ihr Kürzel aus der Bezeichnung – gespeicherte behalten ihres (Regeln und alte Bewertungen hängen daran). */
  const renameCriterion = (index: number, label: string) => setForm((current) => {
    const item = current.criteria[index]; const follows = !item.key || (!savedCriteria.has(item.key) && (/^kriterium_\d+$/.test(item.key) || item.key === keyOf(item.label)));
    let key = follows ? keyOf(label) || `kriterium_${index + 1}` : item.key; if (key !== item.key && current.criteria.some((entry, i) => i !== index && entry.key === key)) key = `${key}_${index + 1}`;
    return { ...current, criteria: current.criteria.map((entry, i) => i === index ? { ...entry, label, key } : entry), decisionRules: key === item.key ? current.decisionRules : current.decisionRules.map((rule) => rule.field === `criterion:${item.key}` ? { ...rule, field: `criterion:${key}` as typeof rule.field } : rule) };
  });
  const setRule = (index: number, changes: Partial<Form["decisionRules"][number]>) => setForm((current) => ({ ...current, decisionRules: current.decisionRules.map((item, i) => i === index ? { ...item, ...changes } : item) }));
  const addRule = (idea?: (typeof RULE_IDEAS)[number]) => setForm((current) => ({ ...current, decisionRules: [...current.decisionRules, { id: `r${Date.now()}`, label: idea?.label ?? "", field: idea?.field ?? "score", op: idea?.op ?? "gte", value: idea?.value ?? "", decision: idea?.decision ?? "pruefen", active: true } as Form["decisionRules"][number]] }));
  const savedFields = new Set(((base.extractFields as Form["extractFields"] | undefined) ?? []).map((item) => item.key));
  const setExtract = (index: number, changes: Partial<Form["extractFields"][number]>) => setForm((current) => ({ ...current, extractFields: current.extractFields.map((item, i) => i === index ? { ...item, ...changes } : item) }));
  const renameExtract = (index: number, label: string) => setForm((current) => ({ ...current, extractFields: current.extractFields.map((item, i) => i === index ? { ...item, label, key: !item.key || (!savedFields.has(item.key) && item.key === keyOf(item.label)) ? keyOf(label) : item.key } : item) }));
  const setExample = (index: number, changes: Partial<Form["examples"][number]>) => setForm((current) => ({ ...current, examples: current.examples.map((item, i) => i === index ? { ...item, ...changes } : item) }));

  const deviations = trpc.leadops.callTraining.useQuery(undefined, { retry: false, staleTime: 30_000 }); const deviationsOpen = deviations.data ? deviations.data.deviationsOpen ?? 0 : null; // v444
  const aliasOverview = trpc.leadops.agentAliasOverview.useQuery(undefined, { retry: false, staleTime: 30_000 }); const aliasCount = aliasOverview.data ? aliasOverview.data.aliases.filter((item) => item.name).length : null;
  const weightTotal = form.criteria.reduce((sum, criterion) => sum + (Number(criterion.weight) || 0), 0);
  const low = Math.max(0, Math.min(100, form.autoRejectThreshold)); const high = Math.max(0, Math.min(100, form.autoApproveThreshold)); const scaleOk = low < high;
  const activeRules = form.decisionRules.filter((rule) => rule.active).length;
  const usage = useUsageStatus(); // v501: Kurzfassung für den Punkt „Verbrauch & Speicher“
  const status: Record<SettingsTab, string> = {
    anbindung: !form.enabled ? "Ausgeschaltet" : textService ? (form.trainingMode ? "Eingeschaltet · Einarbeitung" : "Eingeschaltet") : "Text-Dienst fehlt",
    alias: aliasCount === null ? "Name am Telefon → echter Name" : aliasCount ? `${aliasCount} ${aliasCount === 1 ? "Zuordnung" : "Zuordnungen"}` : "Noch keine",
    vorlagen: `${CALL_QA_PRESETS.length} fertige Vorlagen`,
    bewertung: `${form.criteria.length} Kriterien, grün ab ${form.autoApproveThreshold} %`,
    regeln: form.decisionRules.length ? `${activeRules} von ${form.decisionRules.length} aktiv` : "Noch keine",
    daten: form.extractFields.length ? `${form.extractFields.length} ${form.extractFields.length === 1 ? "Frage" : "Fragen"}` : "Noch keine Fragen",
    beispiele: form.examples.length ? `${form.examples.length} ${form.examples.length === 1 ? "Beispiel" : "Beispiele"}` : "Noch keine",
    abweichungen: deviationsOpen === null ? "Wo Mensch und KI nicht einig sind" : deviationsOpen ? `${deviationsOpen.toLocaleString("de-DE")} offen` : "Nichts offen",
    aufnahmen: "Datei oder Link",
    testen: "Text einfügen und bewerten",
    verbrauch: usage.text,
  };
  const tone: Partial<Record<SettingsTab, string>> = { anbindung: !form.enabled ? "is-off" : textService ? "is-ok" : "is-warn", verbrauch: usage.warn ? "is-warn" : "" };
  const tested = simulate.data ?? null; const testedMood = tested && tested.status === "bewertet" ? moodOf({ verdict: tested.verdict, decision: tested.aiDecision ?? tested.decision, status: tested.status, score: tested.score }) : null;

  return <div className="gq-settings">
    <nav className="surface-panel gs-rail" aria-label="Abschnitte der Einstellungen">{SETTINGS_TABS.map(([key, Icon, label]) => <button key={key} type="button" className={`gs-nav ${tab === key ? "is-on" : ""}`} aria-current={tab === key ? "true" : undefined} onClick={(event) => { onTab(key); event.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" }); /* am Handy ist die Leiste eine Reihe zum Wischen */ }}>
      <span className="gs-nav-icon"><Icon aria-hidden="true" /></span>
      <span className="gs-nav-text"><b>{label}</b><small className={tone[key] ?? ""}>{status[key]}</small></span>
      {dirtyTabs.includes(key) && <i className="gs-nav-dot" role="img" aria-label="ungespeicherte Änderungen" title="Ungespeicherte Änderungen" />}
    </button>)}</nav>

    <div className="gs-main">
      {tab === "alias" && <AgentAliasSettings />}
      {tab === "abweichungen" && <CallAiDeviations onOpenCall={onOpenCall} />}
      {tab === "anbindung" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Anbindung an den Dialer</h2><p>Der Dialer meldet jedes beendete Gespräch an deine Adresse. Den Rest erledigt die Software von selbst.</p></div><Switch checked={form.enabled} onChange={(value) => patch({ enabled: value })} label="Gesprächsbewertung" hint={enabledHint} /></header>
        <DialerIntake />
        <ol className="gs-flow" aria-label="So läuft ein Gespräch durch">
          <li className={form.enabled ? "is-ok" : "is-off"}><span className="gs-flow-icon"><PhoneIncoming aria-hidden="true" /></span><b>Der Dialer meldet das Gespräch</b><small>{form.enabled ? "Die Adresse nimmt Gespräche an." : "Ausgeschaltet – es wird nichts angenommen."}</small></li>
          <li className="is-ok"><span className="gs-flow-icon"><Download aria-hidden="true" /></span><b>Die Aufnahme wird geholt</b><small>Noch nicht fertig? Dann holen wir sie nach – bis zu 8 Versuche in etwa 4 Stunden.</small></li>
          <li className={textService ? "is-ok" : "is-warn"}><span className="gs-flow-icon"><FileText aria-hidden="true" /></span><b>Aus der Aufnahme wird Text</b><small>{provider === "payload" ? "Der Text kommt fertig vom Dialer." : textService ? `${textService.replace(/^Aktiv: /, "").replace(/ \(.*$/, "")} ist aktiv.` : "Kein Dienst eingerichtet – so kann die KI nichts auswerten."}</small></li>
          <li className="is-ok"><span className="gs-flow-icon"><Sparkles aria-hidden="true" /></span><b>Die KI bewertet</b><small>Nach deinen Kriterien und den Prüffragen der Kampagne.</small></li>
        </ol>
        <div className="gs-address">
          <div className="gs-address-label"><b>Adresse für den Dialer</b><small>Im Dialer als Webhook für „Gespräch beendet“ eintragen.</small></div>
          <div className="gs-address-row"><code title={data.webhookUrl}><span>POST</span><em>{data.webhookUrl}</em></code><button type="button" className="gs-btn" onClick={() => copy(data.webhookUrl)}><Copy aria-hidden="true" />Kopieren</button></div>
          <div className="gs-address-more"><button type="button" className="gs-textbtn" title="Fertige Anleitung mit dieser Adresse, den Feldnamen und Beispielen – zum Einfügen in eine E-Mail an den Entwickler des Dialers (ohne Produktname)" onClick={() => copy(dialerGuideText({ webhookUrl: data.webhookUrl, fieldMapping: form.fieldMapping, consentRequired: form.consentRequired, recordingAuthHeader: Boolean(form.recordingAuthHeader) }))}>Anleitung für den Dialer-Entwickler kopieren</button><button type="button" className="gs-textbtn" onClick={async () => { if (await confirmAction("Neue Adresse erzeugen? Die alte wird ungültig.")) rotate.mutate(); }}>Neue Adresse erzeugen</button></div>
        </div>
        <div className="gs-box gs-deliver"><div className="gs-deliver-head"><h3>Freigegebene Leads</h3><p>{form.autoDeliver ? "Was freigegeben wird – von der KI oder von Hand –, geht gleich an die passende Auslieferung. Klappt es gerade nicht, versucht es die Software von selbst wieder." : "Die Leads kommen an und bleiben unter „Leads“ liegen, bis du sie selbst weitergibst."}</p></div>
          <div className="gs-modes" role="radiogroup" aria-label="Was passiert mit freigegebenen Leads?">
            <button type="button" role="radio" aria-checked={!form.autoDeliver} className={`gs-mode ${form.autoDeliver ? "" : "is-on"}`} onClick={() => patch({ autoDeliver: false })}><Inbox aria-hidden="true" /><span><b>Nur empfangen</b><small>Nichts wird weitergeleitet.</small></span></button>
            <button type="button" role="radio" aria-checked={form.autoDeliver} className={`gs-mode ${form.autoDeliver ? "is-on" : ""}`} onClick={() => patch({ autoDeliver: true })}><Send aria-hidden="true" /><span><b>Sofort ausliefern</b><small>Gleich an die passende Auslieferung.</small></span></button>
          </div></div>
        <div className={`gs-box gs-training ${form.trainingMode ? "is-on" : ""}`}>
          <div className="gs-training-head"><span className="gs-training-icon" aria-hidden="true"><Headphones /></span><div><h3>Einarbeitung</h3><p>Für neue Leute im Team: Die KI bewertet jedes Gespräch weiter und macht einen Vorschlag. Freigegeben oder zurückgewiesen wird aber nichts von selbst – jemand hört das Gespräch an und entscheidet. Für jedes angehörte Gespräch gibt es einen Haken, bei 10, 25, 50, 100 und mehr eine Erfolgsmeldung.</p></div></div>
          <Switch checked={form.trainingMode} onChange={(value) => patch({ trainingMode: value })} label="Einarbeitung: nur von Hand freigeben" hint={form.trainingMode === Boolean(data.trainingMode) ? (form.trainingMode ? `An${data.trainingSince ? ` seit ${new Date(data.trainingSince).toLocaleString("de-DE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} Uhr` : ""} ${trainingScopeText(trainingCampaignList(data.trainingCampaigns))}: Neue Gespräche warten „Zur Prüfung“, bis jemand sie angehört hat.` : "Aus: Die KI entscheidet selbst.") : form.trainingMode ? "Wird nach dem Speichern eingeschaltet." : "Wird nach dem Speichern ausgeschaltet."} />
          {/* v479 (Wunsch vom 10.12.: Nach Aus- und Einschalten zählte das Team von vorne): Beginn selbst einstellen – ein Tag oder „Ab jetzt neu beginnen“. */}
          {form.trainingMode && <TrainingStart savedSince={data.trainingSince ?? null} savedOn={Boolean(data.trainingMode)} day={form.trainingStartDay} restart={form.trainingRestart} onDay={(day) => patch({ trainingStartDay: day, trainingRestart: false })} onRestart={(restart) => patch({ trainingRestart: restart, trainingStartDay: restart ? "" : data.trainingSince ? berlinDayOf(data.trainingSince) : "" })} />}
          {/* v451 (Wunsch vom 08.12.: „bei der Einarbeitung will ich beide Kampagnen auswählen können oder nur eine“) */}
          <div className="gs-training-scope" role="group" aria-label="Für welche Kampagnen gilt die Einarbeitung?">
            <span className="gs-scope-label">Gilt für</span>
            <label className={`gs-scope ${!form.trainingCampaigns ? "is-on" : ""}`}><input type="checkbox" checked={!form.trainingCampaigns} onChange={() => patch({ trainingCampaigns: null })} />Alle Kampagnen</label>
            {campaignNames.map((name) => <label key={name} className={`gs-scope ${inTraining(name) ? "is-on" : ""}`}><input type="checkbox" checked={inTraining(name)} onChange={() => toggleTraining(name)} />{name}</label>)}
          </div>
          {/* v466 (Wunsch vom 09.12.): je Kampagne – was wartet auf einen Menschen, wer hört, wer darf vorspulen */}
          <TrainingSetupPanel trainingOn={form.trainingMode} covers={(name) => !form.trainingCampaigns || inTraining(name)} savedCovers={(name) => trainingCovers({ trainingMode: Boolean(data.trainingMode), trainingCampaigns: trainingCampaignList(data.trainingCampaigns) }, name)} />
          <ul className="gs-training-rules"><li>Gilt für neue Gespräche. Was schon entschieden ist, bleibt so.</li><li>Gilt für alle Kampagnen – oder nur für die angeklickten. Gespräche der anderen Kampagnen entscheidet die KI wie gewohnt selbst.</li><li>Anhören gilt immer, auch ohne Einarbeitung: Wer nicht Inhaber oder Admin ist (z. B. die Qualitätskontrolle), entscheidet erst, wenn die ganze Aufnahme gelaufen ist (100 %) – auch „Zur Prüfung“ und die Prüffragen. Inhaber und Admins können immer entscheiden.</li><li>Ausschalten: Die KI entscheidet wieder selbst, bei neuen Gesprächen. Was dann noch wartet, bleibt „Zur Prüfung“. Der Beginn bleibt gespeichert – wieder eingeschaltet, zählt es weiter.</li></ul>
        </div>
        <div className="gs-grid-2">
          <div className="gs-box"><h3>Aufnahmen</h3><Switch checked={form.consentRequired} onChange={(value) => patch({ consentRequired: value })} label="Einwilligung erforderlich" hint="Nur Gespräche mit dokumentierter Einwilligung zur Aufzeichnung (Feld „Einwilligung“ = ja) werden in Text umgewandelt und bewertet." />
            <p className="gs-note"><ShieldCheck aria-hidden="true" /><span>Aufzeichnen ohne Einwilligung beider Seiten ist in Deutschland strafbar (§ 201 StGB).</span></p>
            <label className="gs-field">Zugang zu den Aufnahmen (Header)<Input value={form.recordingAuthHeader} placeholder="Authorization: Bearer …" onChange={(event) => patch({ recordingAuthHeader: event.target.value })} /><small>Nur nötig, wenn der Dialer die Aufnahmen nicht frei herausgibt.</small></label></div>
          <div className="gs-box"><h3>Aus der Aufnahme wird Text</h3>
            <div className="gs-fields-row is-service"><label className="gs-field">Dienst<select className="gs-select" value={form.transcriptionProvider} onChange={(event) => patch({ transcriptionProvider: event.target.value as typeof form.transcriptionProvider })}><option value="auto">Automatisch</option><option value="payload">Transkript kommt vom Dialer</option><option value="openai" disabled={!openai}>OpenAI Whisper{openai ? "" : " (Schlüssel fehlt)"}</option><option value="deepgram" disabled={!deepgram}>Deepgram{deepgram ? "" : " (Schlüssel fehlt)"}</option></select></label><label className="gs-field">Sprache<Input value={form.transcriptionLanguage} onChange={(event) => patch({ transcriptionLanguage: event.target.value })} /></label></div>
            {textService ? <p className="cq-transcription-state is-ok gs-note is-good" role="status"><Check aria-hidden="true" /><span>{textService}</span></p> : <p className="cq-transcription-state is-missing gs-note is-warn" role="status"><TriangleAlert aria-hidden="true" /><span>Kein Transkriptionsdienst eingerichtet – die KI kann Aufnahmen nicht auswerten. Beim Hosting (Railway → Variables) den Schlüssel OPENAI_API_KEY oder DEEPGRAM_API_KEY eintragen; nach dem Neustart steht hier „Aktiv“.</span></p>}
            <p className="gs-hint">Liefert der Dialer schon ein fertiges Transkript, reicht beim Dienst „Transkript kommt vom Dialer“.</p></div>
        </div>
        <details className="gs-details"><summary><span><b>Felder des Dialers zuordnen</b><small>Nur nötig, wenn der Dialer andere Feldnamen schickt als üblich.</small></span><ChevronDown aria-hidden="true" /></summary><div className="gs-details-body">
          <p>Welches Feld im Webhook des Dialers welche Bedeutung hat (Punkt-Schreibweise für verschachtelte Felder, z. B. call.id). Die Vorgaben passen zu einem Standard-Webhook; nach Erhalt der OnDialer-Dokumentation hier anpassen.</p>
          <h4 className="gs-map-title">Zum Gespräch</h4>
          <div className="gs-map">{mappingKeys.map(([key, label]) => <label key={key} className="gs-field">{label}<Input value={form.fieldMapping[key]} onChange={(event) => patch({ fieldMapping: { ...form.fieldMapping, [key]: event.target.value } })} /></label>)}</div>
          <h4 className="gs-map-title">Zum Kontakt <span>wenn der Dialer den ganzen Kontakt mitschickt</span></h4>
          <div className="gs-map is-contact">{CONTACT_MAPPING_LABELS.map(([key, label]) => <label key={key} className="gs-field">{label}<Input value={(form.fieldMapping as Record<string, string>)[key] ?? CONTACT_MAPPING[key]} onChange={(event) => patch({ fieldMapping: { ...form.fieldMapping, [key]: event.target.value } })} /></label>)}</div>
          <p>Kennt die Software die Rufnummer noch nicht, legt sie den Kontakt selbst an (Liste „Kontakte vom Dialer“ unter „Rohdaten“). Ein grünes Gespräch macht ihn zum Lead, ein rotes verwirft ihn. Deutsche Feldnamen wie <code>vorname</code>, <code>plz</code> oder <code>ort</code> werden auch ohne Zuordnung erkannt.</p>
          <p>Beispiel, wie der Webhook aussehen sollte (mit Kontakt: Knopf „Anleitung für den Dialer-Entwickler kopieren“). Wichtig sind der volle Name des Agenten und die Lead-Kategorie (PV, WP oder PV+WP) – dann steht bei jedem Lead, wer ihn gemacht hat und wozu er gehört:</p><pre>{sample}</pre>
          <p>Für den Entwickler des Dialers: Ein Aufruf der Adresse im Browser (GET) zeigt, ob alles stimmt. Ein Testgespräch mit <code>"test": true</code> prüft Felder und Aufnahme-Link, ohne etwas zu speichern.</p>
        </div></details>
      </section>}

      {tab === "vorlagen" && <section className="surface-panel operations-panel gs-card cq-presets" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Mit einer Vorlage starten</h2><p>Eine Vorlage setzt Kriterien, die Anweisung an die KI und die Prüffragen in einem Schritt. Danach kannst du alles noch anpassen.</p></div></header>
        <ul className="gs-presets">{CALL_QA_PRESETS.map((preset) => { const parts = preset.description.split(" · "); const cut = parts.length > 1 ? parts[0].indexOf(". ") : -1; const lead = cut >= 0 ? parts[0].slice(0, cut + 1) : parts[0]; const points = (cut >= 0 ? [parts[0].slice(cut + 2), ...parts.slice(1)] : parts.slice(1)).map((point) => point.replace(/\.$/, "")); const inUse = data.presetKey === preset.key; return <li key={preset.key} className={`gs-preset ${inUse ? "is-used" : ""}`}><span className="gs-preset-icon"><LayoutTemplate aria-hidden="true" /></span>
          <div className="gs-preset-text"><b>{preset.label}{inUse && <span className="gs-used" title="Kriterien und KI-Anweisung stammen unverändert aus dieser Vorlage – Verbesserungen an ihr kommen von selbst an.">im Einsatz</span>}</b><p>{lead}</p>{points.length > 0 && <ul>{points.map((point) => <li key={point}><Check aria-hidden="true" />{point}</li>)}</ul>}<small>{preset.criteria.length} Kriterien, {preset.questions.length} Prüffragen</small></div>
          {preset.campaignName ? (() => { const name = preset.campaignName; const exists = (campaignList.data ?? []).some((item) => item.name.trim().toLowerCase() === name.toLowerCase()); return <button type="button" className="gs-btn is-strong gs-preset-campaign" disabled={exists || createCampaign.isPending} title={exists ? `Die Kampagne „${name}“ gibt es schon – unter „Gespräche → Einstellen“ kannst du ihre Prüffragen und Kriterien ändern.` : `Legt die Kampagne „${name}“ mit diesen Prüffragen und Kriterien an – die anderen Kampagnen bleiben, wie sie sind.`} onClick={async () => { if (!(await confirmAction(`Kampagne „${name}“ mit der Vorlage „${preset.label}“ anlegen? Die anderen Kampagnen und der Standard bleiben, wie sie sind.`, { confirmLabel: "Anlegen" }))) return; createCampaign.mutate({ preset: preset.key, campaign: name }); }}>{exists ? `Kampagne „${name}“ gibt es schon` : createCampaign.isPending ? "Lege an …" : "Als Kampagne anlegen"}</button>; })() : <button type="button" className="gs-btn is-strong" disabled={applyPreset.isPending} onClick={async () => { if (!(await confirmAction(`Vorlage „${preset.label}“ übernehmen? Kriterien, KI-Anweisung und Prüffragen werden ersetzt – deine jetzigen Einstellungen in diesen drei Bereichen gehen verloren.${dirty ? " Ungespeicherte Änderungen auf dieser Seite gehen ebenfalls verloren." : ""}`, { confirmLabel: "Übernehmen" }))) return; applyPreset.mutate({ preset: preset.key, allCampaigns: presetAll }); }}>{applyPreset.isPending ? "Übernehme …" : inUse ? "Neu übernehmen" : "Vorlage übernehmen"}</button>}
        </li>; })}</ul>
        <Switch checked={presetAll} onChange={setPresetAll} label="Auch für vorhandene Kampagnen-Fragensätze" hint="An: Die Prüffragen aller Kampagnen, die schon eigene Fragen haben, werden mit ersetzt – außer bei Kampagnen mit eigener Kunden-Vorlage (z. B. Aroundhome). Aus: Nur der Standard ändert sich." />
      </section>}

      {tab === "bewertung" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Kriterien und Ampel</h2><p>Die KI prüft jedes Kriterium und belegt es mit einer Stelle aus dem Gespräch. Das Gewicht bestimmt, wie stark ein Kriterium in die Note eingeht.</p></div></header>
        <div className="gs-block"><div className="gs-sub"><h3>Kriterien</h3><span className="gs-sub-meta">{form.criteria.length} Kriterien, Gewichte zusammen {weightTotal}</span></div>
          {form.criteria.length > 0 && <div className="gs-cols" aria-hidden="true"><span>Bezeichnung</span><span>Kürzel</span><span>Gewicht</span><span /></div>}
          <ul className="gs-crits">{form.criteria.map((criterion, index) => { const share = weightTotal ? Math.round(((Number(criterion.weight) || 0) / weightTotal) * 100) : 0; return <li key={index} className="gs-crit">
            <Input className="gs-crit-label" aria-label="Bezeichnung" value={criterion.label} placeholder="Bezeichnung, z. B. Bedarf & Interesse" onChange={(event) => renameCriterion(index, event.target.value)} />
            <Input className="gs-key" aria-label="Kürzel" value={criterion.key} placeholder="kuerzel" onChange={(event) => setCriterion(index, { key: cleanKey(event.target.value) })} />
            <label className="gs-crit-weight"><span>Gewicht</span><Input type="number" min={0} max={100} value={criterion.weight} onChange={(event) => setCriterion(index, { weight: whole(event.target.value, 100) })} /></label>
            <button type="button" className="gs-x" aria-label={`Kriterium „${criterion.label || "ohne Namen"}“ entfernen`} title="Entfernen" onClick={() => patch({ criteria: form.criteria.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button>
            <textarea className="gs-textarea gs-crit-text" aria-label="Was erfüllt sein muss" rows={2} value={criterion.description} placeholder="Was erfüllt sein muss" onChange={(event) => setCriterion(index, { description: event.target.value })} />
            <span className="gs-crit-share"><i aria-hidden="true"><i style={{ width: `${share}%` }} /></i><small>{share} % der Note</small></span>
          </li>; })}</ul>
          {!form.criteria.length && <p className="gs-empty">Noch kein Kriterium. Ohne Kriterien kann die KI keine Note vergeben.</p>}
          <button type="button" className="gs-add" onClick={() => patch({ criteria: [...form.criteria, { key: `kriterium_${form.criteria.length + 1}`, label: "", weight: 10, description: "" }] })}><Plus aria-hidden="true" />Kriterium hinzufügen</button>
        </div>
        <div className="gs-block"><div className="gs-sub"><h3>Zusätzliche Vorgaben für die KI</h3><span className="gs-sub-meta">optional</span></div>
          <textarea className="gs-textarea" aria-label="Zusätzliche Vorgaben für die Bewertung" rows={3} value={form.instructions} placeholder="z. B. Nur Eigentümer von Einfamilienhäusern gelten als verkaufbar; Mieter immer „nicht verkaufbar“." onChange={(event) => patch({ instructions: event.target.value })} /></div>
        <div className="gs-block"><div className="gs-sub"><h3>Ampel</h3><p>Bis zu welcher Note die KI zurückweist und ab welcher sie freigibt. Alles dazwischen landet bei dir zur Prüfung.</p></div>
          <div className={`gs-scale ${scaleOk ? "" : "is-bad"}`}>
            <div className="gs-scale-bar" role="img" aria-label={`Zurückweisen bis Note ${low}, zur Prüfung dazwischen, freigeben ab Note ${high}`}><i className="is-rot" style={{ flexGrow: low }} /><i className="is-gelb" style={{ flexGrow: Math.max(0, high - low) }} /><i className="is-gruen" style={{ flexGrow: Math.max(0, 100 - Math.max(low, high)) }} /></div>
            <div className="gs-scale-ticks" aria-hidden="true"><span style={{ left: "0%" }}>0</span><span style={{ left: `${low}%` }}>{low}</span>{scaleOk && <span style={{ left: `${high}%` }}>{high}</span>}<span style={{ left: "100%" }}>100</span></div>
            <ul className="gs-scale-legend"><li><Face mood="rot" size={28} /><span><b>Zurückweisen</b><small>bis Note {low}</small></span></li><li><Face mood="gelb" size={28} /><span><b>Zur Prüfung</b><small>dazwischen</small></span></li><li><Face mood="gruen" size={28} /><span><b>Freigeben</b><small>ab Note {high}</small></span></li></ul>
          </div>
          {!scaleOk && <p className="gs-note is-warn" role="alert"><TriangleAlert aria-hidden="true" /><span>„Rot bis“ muss kleiner sein als „Grün ab“ – sonst bleibt für „Zur Prüfung“ kein Platz.</span></p>}
          <div className="gs-fields-row"><label className="gs-field">Rot bis Note<Input type="number" min={0} max={100} value={form.autoRejectThreshold} onChange={(event) => patch({ autoRejectThreshold: whole(event.target.value, 100) })} /><small>Der Lead wird „fehlerhaft“.</small></label><label className="gs-field">Grün ab Note<Input type="number" min={0} max={100} value={form.autoApproveThreshold} onChange={(event) => patch({ autoApproveThreshold: whole(event.target.value, 100) })} /><small>{form.autoDeliver ? "Der Lead wird „genehmigt“ und gleich an die passende Auslieferung ausgeliefert." : "Der Lead wird „genehmigt“ und bleibt bei dir liegen."}</small></label></div>
          <p className="gs-note"><Info aria-hidden="true" /><span><b>Zuerst entscheiden die Prüffragen der Kampagne</b> (K.-o. und Pflicht) – einzustellen auf der Seite „Gespräche“ unter „Einstellen“. Die Ampel hier ist die Qualitätsnote der KI und greift nur, wenn eine Kampagne keine solche Frage hat.</span></p>
        </div>
        <div className="gs-block"><div className="gs-sub"><h3>Aufbewahrung</h3></div>
          <div className="gs-after">
            <label className="gs-field gs-keep">Texte aufbewahren (Tage)<Input type="number" min={0} max={3650} value={form.retentionDays} onChange={(event) => patch({ retentionDays: whole(event.target.value, 3650) })} /><small>Danach werden Transkript und Aufzeichnungs-Link gelöscht, die Bewertung bleibt. 0 = nie.</small></label></div></div>
      </section>}

      {tab === "regeln" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Eigene Regeln</h2><p>Regeln greifen vor der Ampel. Es geht von oben nach unten: Die erste Regel, die passt, entscheidet.</p></div></header>
        {!form.decisionRules.length && <div className="gs-empty"><p>Noch keine eigenen Regeln – die Ampel und die Prüffragen entscheiden allein. Starte mit einem Beispiel:</p><div className="gs-ideas">{RULE_IDEAS.map((idea) => <button key={idea.label} type="button" className="gs-idea" onClick={() => addRule(idea)}><Plus aria-hidden="true" /><span>{idea.label}</span><em>dann {idea.then}</em></button>)}</div></div>}
        <div className="gs-block"><ol className="gs-rules">{form.decisionRules.map((rule, index) => <li key={rule.id || index} className={`gs-rule ${rule.active ? "" : "is-off"}`}>
          <span className="gs-rule-no" aria-label={`Regel ${index + 1}`}>{index + 1}</span>
          <Input className="gs-rule-name" aria-label="Name der Regel" value={rule.label} placeholder="Name der Regel" onChange={(event) => setRule(index, { label: event.target.value })} />
          <Switch plain checked={rule.active} onChange={(value) => setRule(index, { active: value })} label={rule.active ? "Aktiv" : "Aus"} />
          <button type="button" className="gs-x" aria-label={`Regel ${index + 1} entfernen`} title="Entfernen" onClick={() => patch({ decisionRules: form.decisionRules.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button>
          <div className="gs-rule-line"><span>Wenn</span>
            <select className="gs-select" aria-label="Was geprüft wird" value={rule.field} onChange={(event) => setRule(index, { field: event.target.value as typeof rule.field })}><option value="score">Gesamtpunkte</option><option value="verdict">Urteil</option><option value="redFlags">Warnsignale</option><option value="transcript">Transkript</option><option value="dialerResult">Ergebnis im Dialer</option>{form.criteria.map((criterion) => <option key={criterion.key} value={`criterion:${criterion.key}`}>Kriterium: {criterion.label}</option>)}</select>
            <select className="gs-select" aria-label="Vergleich" value={rule.op} onChange={(event) => setRule(index, { op: event.target.value as typeof rule.op })}><option value="gte">mindestens</option><option value="lte">höchstens</option><option value="eq">ist genau</option><option value="contains">enthält</option><option value="any">ist vorhanden</option></select>
            {rule.op === "any" ? <i className="gs-rule-gap" aria-hidden="true" /> : <Input aria-label="Wert" value={rule.value} placeholder={rule.field === "verdict" ? "verkaufbar / nachfassen / nicht_verkaufbar" : rule.field === "transcript" ? "Wort oder Satz" : rule.field === "dialerResult" ? "z. B. kein Interesse" : "Zahl"} onChange={(event) => setRule(index, { value: event.target.value })} />}
            <span>dann</span>
            <select className="gs-select" aria-label="Entscheidung" value={rule.decision} onChange={(event) => setRule(index, { decision: event.target.value as typeof rule.decision })}><option value="freigegeben">freigeben</option><option value="pruefen">zur Prüfung</option><option value="zurueckgewiesen">zurückweisen</option></select></div>
        </li>)}</ol>
        <button type="button" className="gs-add" onClick={() => addRule()}><Plus aria-hidden="true" />Regel hinzufügen</button></div>
      </section>}

      {tab === "daten" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Daten aus dem Gespräch auslesen</h2><p>Die KI beantwortet diese Fragen aus dem Gespräch und schreibt die Antworten als Zusatzfelder in den Lead. So wird der Lead für den Käufer wertvoller.</p></div></header>
        {!form.extractFields.length && <div className="gs-empty"><p>Noch keine Fragen. Starte mit einem Beispiel:</p><div className="gs-ideas">{FIELD_IDEAS.map((idea) => <button key={idea.key} type="button" className="gs-idea" onClick={() => patch({ extractFields: [...form.extractFields, { ...idea }] })}><Plus aria-hidden="true" /><span>{idea.label}</span><em>{idea.question}</em></button>)}</div></div>}
        <div className="gs-block">{form.extractFields.length > 0 && <div className="gs-cols is-fields" aria-hidden="true"><span>Bezeichnung</span><span>Frage an das Gespräch</span><span>Feldname im Lead</span><span /></div>}
        <ul className="gs-fieldrows">{form.extractFields.map((item, index) => <li key={index} className="gs-fieldrow">
          <Input aria-label="Bezeichnung" value={item.label} placeholder="Bezeichnung, z. B. Dachfläche" onChange={(event) => renameExtract(index, event.target.value)} />
          <Input aria-label="Frage an das Gespräch" value={item.question} placeholder="Frage, z. B. Wie groß ist die Dachfläche?" onChange={(event) => setExtract(index, { question: event.target.value })} />
          <Input className="gs-key" aria-label="Feldname im Lead" value={item.key} placeholder="feldname" onChange={(event) => setExtract(index, { key: cleanKey(event.target.value) })} />
          <button type="button" className="gs-x" aria-label={`Frage „${item.label || "ohne Namen"}“ entfernen`} title="Entfernen" onClick={() => patch({ extractFields: form.extractFields.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button>
        </li>)}</ul>
        <button type="button" className="gs-add" onClick={() => patch({ extractFields: [...form.extractFields, { key: "", label: "", question: "" }] })}><Plus aria-hidden="true" />Frage hinzufügen</button></div>
      </section>}

      {tab === "beispiele" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Beispiele für die KI</h2><p>Zeig der KI an echten Gesprächsausschnitten, wie ihr entscheiden würdet. Die Beispiele gehen bei jeder Bewertung mit und verbessern die Trefferquote.</p></div></header>
        {!form.examples.length && <p className="gs-empty">Noch keine Beispiele. Ein gutes Beispiel ist ein kurzer Ausschnitt, bei dem die Entscheidung nicht auf der Hand liegt – etwa ein Mieter, der Interesse zeigt.</p>}
        <div className="gs-block"><ul className="gs-examples">{form.examples.map((example, index) => <li key={index} className="gs-example">
          <div className="gs-example-top"><Input aria-label="Titel" value={example.title} placeholder="Titel, z. B. Mieter ohne Eigentum" onChange={(event) => setExample(index, { title: event.target.value })} />
            <div className="gs-seg" role="group" aria-label="So würdet ihr entscheiden">{VERDICT_CHOICES.map(([key, mood, label]) => <button key={key} type="button" className={`gs-seg-item is-${mood} ${example.verdict === key ? "is-on" : ""}`} aria-pressed={example.verdict === key} onClick={() => setExample(index, { verdict: key })}><i aria-hidden="true" />{label}</button>)}</div>
            <button type="button" className="gs-x" aria-label={`Beispiel „${example.title || "ohne Titel"}“ entfernen`} title="Entfernen" onClick={() => patch({ examples: form.examples.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button></div>
          <textarea className="gs-textarea" aria-label="Gesprächsausschnitt" rows={3} placeholder="Gesprächsausschnitt" value={example.transcript} onChange={(event) => setExample(index, { transcript: event.target.value })} />
          <Input aria-label="Begründung" value={example.reason} placeholder="Begründung, z. B. Mieter dürfen keine PV-Anlage beauftragen" onChange={(event) => setExample(index, { reason: event.target.value })} />
        </li>)}</ul>
        <button type="button" className="gs-add" onClick={() => patch({ examples: [...form.examples, { title: "", transcript: "", verdict: "nachfassen", reason: "" }] })}><Plus aria-hidden="true" />Beispiel hinzufügen</button></div>
      </section>}

      {/* v524: „Aufnahmen testen“ – bis v523 ein Knopf über der Liste der Gespräche */}
      {tab === "aufnahmen" && <section className="surface-panel operations-panel gs-card gs-import" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">{IMPORT_AREA}</h2><p>Die Software holt die Aufnahme, wandelt sie in Text um und bewertet sie wie ein echtes Gespräch. Das dauert je Aufnahme etwa eine halbe Minute. Das Ergebnis steht danach unter „Gespräche“.</p></div></header>
        <CallImportPanel />
      </section>}

      {tab === "testen" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">Bewertung ausprobieren</h2><p>Füge den Text eines Gesprächs ein – zum Beispiel aus einem Testanruf – und sieh, wie die KI bewertet und entscheidet. Mit einer Lead-ID wirkt die Entscheidung auf diesen Lead.</p></div></header>
        {dirty && <p className="gs-note is-warn"><TriangleAlert aria-hidden="true" /><span>Getestet wird mit den gespeicherten Einstellungen. Deine Änderungen zählen erst nach dem Speichern.</span></p>}
        <textarea className="gs-textarea is-tall" aria-label="Gesprächstext" value={transcript} placeholder={"Agent: Guten Tag, hier ist … vom Energieservice. Sie hatten sich für eine Photovoltaikanlage interessiert?\nKunde: Ja, wir überlegen, nächstes Frühjahr …"} onChange={(event) => setTranscript(event.target.value)} />
        <div className="gs-test-row"><Input value={testLead} placeholder="Lead-ID (optional)" aria-label="Lead-ID (optional)" onChange={(event) => setTestLead(event.target.value)} /><Button className="flux-button" size="sm" onClick={() => simulate.mutate({ transcript, publicId: testLead.trim() || null, agentName: "Test" })} disabled={simulate.isPending || transcript.trim().length < 20}>{simulate.isPending ? "Bewertet …" : "Bewerten"}</Button><small>{transcript.trim().length < 20 ? "Mindestens 20 Zeichen einfügen." : "Das Ergebnis erscheint hier und als Gespräch in der Liste."}</small></div>
        {tested && (testedMood ? <div className={`gs-result is-${testedMood}`} role="status"><Face mood={testedMood} size={40} /><div><b>{MOOD[testedMood].label}{typeof tested.score === "number" ? `, Note ${tested.score} %` : ""}</b><span>Urteil der KI: {verdictLabel[tested.verdict ?? "unklar"]}. Entscheidung: {decisionLabel[tested.decision]}.</span></div><button type="button" className="gs-btn" onClick={() => onOpenCall(tested.callId)}>Gespräch öffnen<ChevronRight aria-hidden="true" /></button></div> : <p className="gs-note is-warn" role="status"><TriangleAlert aria-hidden="true" /><span>{tested.error ?? "Die Bewertung ist fehlgeschlagen."}</span></p>)}
      </section>}

      {/* v501: „Verbrauch & Speicher“ – Zahlen zum Ansehen, nichts zu speichern (wie bei den KI-Abweichungen nur bei offenen Änderungen) */}
      {tab === "verbrauch" && <section className="surface-panel operations-panel gs-card" aria-labelledby="gs-h">
        <header className="gs-head"><div><h2 id="gs-h">{USAGE_AREA}</h2><p>Was die KI bei den Gesprächen heute gekostet hat – und wie voll der Speicher der Datenbank ist. Ist der Speicher voll, lässt sich nichts mehr speichern: kein Gespräch, keine Entscheidung, kein Lead.</p></div></header>
        <UsageStoragePanel />
      </section>}

      {((tab !== "abweichungen" && tab !== "verbrauch") || dirty) && <div className={`gs-savebar ${dirty ? "is-dirty" : ""}`}>
        <span className="gs-save-state" role="status">{dirty ? <>Ungespeicherte Änderungen in <b>{dirtyTabs.map((key) => SETTINGS_TABS.find(([name]) => name === key)?.[2]).join(", ")}</b></> : "Alles gespeichert."}</span>
        {dirty && <button type="button" className="gs-btn" onClick={() => setForm(initial())}>Verwerfen</button>}
        <Button className="flux-button" size="sm" onClick={submit} disabled={!dirty || save.isPending}>{save.isPending ? "Speichert …" : "Änderungen speichern"}</Button>
      </div>}
    </div>
  </div>;
}

/** v441: „Mo 08:00“ – geplante Freigabe in der Liste (deutsche Zeit) */
function plannedShort(value: Date | string): string {
  const date = new Date(value); const day = date.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", weekday: "short" }).replace(".", "");
  return `geplant · ${day} ${date.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" })}`;
}
/**
 * v441 – Freigabe planen (Wunsch vom 04.12.: „… dass bei Freigeben ein Timer mit eingebaut wird, wann der Lead freigegeben wird – Uhrzeit, Tag, Datum“;
 * auf die Rückfrage: „Beides“). Tag und Uhrzeit wählen (Vorschlag: morgen 08:00). Geplant: Zeitpunkt mit Restzeit, wer geplant hat, „Planung aufheben“.
 * Bis dahin bleibt alles stehen; dann gibt die Software frei wie „Freigeben“ von Hand. Die Notiz von oben geht mit.
 */
function ReleasePlan({ callId, decision, plannedAt, plannedBy, plannedNote, plannedError, plannedSell = false, autoDeliver = true, note, locked, lockTitle, ai = null, training = false, aiReason = null, ruleMissing = false, questions = [], onChanged }: { /** v493: Hinweis, solange gesperrt (Stufe 2: die roten und orangen Stellen) */ lockTitle?: string; callId: number; decision: string; plannedAt: Date | string | null; plannedBy: string | null; plannedNote: string | null; plannedError: string | null; /** v444: dann gleich verkaufen (bei „Nur empfangen“) */ plannedSell?: boolean; autoDeliver?: boolean; note: string; locked: boolean; /** v444: Vorschlag der KI – schlägt sie etwas anderes vor, sagt man beim Planen, woran sie falsch lag */ ai?: CallChoice | null; training?: boolean; /** v513: der Grund der KI in Worten – „Stimmt der Grund der KI?“ */ aiReason?: string | null; /** v513 (Entscheidung B): laut KI fehlt HausKompass oder der Aroundhome-Satz */ ruleMissing?: boolean; questions?: string[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false); const [inputs, setInputs] = useState(() => defaultPlanInputs()); const [sell, setSell] = useState(false);
  const [why, setWhy] = useState<Disagreement>({ reason: null, note: "", aiCheck: null }); const differs = Boolean(ai && ai !== "freigegeben");
  // v513 (Entscheidung B vom 14.12.): wie beim Freigeben – fehlt laut KI eine Pflicht, erst sagen, ob der Grund stimmt; bei „Stimmt“ kurz begründen
  const againstRule = differs && ruleMissing && Boolean(aiReason);
  const [, setTick] = useState(0); const planned = plannedAt ? new Date(plannedAt) : null; const plannedMs = planned?.getTime() ?? 0;
  useEffect(() => { if (!plannedMs) return; const timer = window.setInterval(() => setTick((value) => value + 1), 30_000); return () => window.clearInterval(timer); }, [plannedMs]);
  const plannedUtils = trpc.useUtils(); // v533: „Für später geplant“ gleich neu holen
  const plan = trpc.leadops.planCallRelease.useMutation({ onSuccess: (result) => { toast.success(`${!autoDeliver && result.sell ? "Freigabe & Verkauf" : "Freigabe"} geplant: ${result.label}.`); setOpen(false); void plannedUtils.leadops.plannedCallsList.invalidate(); onChanged(); }, onError: (error) => toast.error(error.message) });
  const cancel = trpc.leadops.cancelCallRelease.useMutation({ onSuccess: () => { toast.success("Planung aufgehoben – das Gespräch wartet wieder auf deine Entscheidung."); void plannedUtils.leadops.plannedCallsList.invalidate(); onChanged(); }, onError: (error) => toast.error(error.message) });
  if (planned) return <div className="gq-plan is-set" role="status"><AlarmClock aria-hidden="true" />
    <p><b>{plannedSell ? "Freigabe & Verkauf geplant:" : "Freigabe geplant:"}</b> {berlinMoment(planned)} <span className="gq-plan-left">({untilText(planned)})</span>{plannedBy ? ` – von ${plannedBy}` : ""}{plannedNote ? ` · Notiz: ${plannedNote}` : ""}. Bis dahin bleibt der Lead stehen{plannedSell ? ", dann geht er gleich an die passende Auslieferung" : ""}.</p>
    <button type="button" className="gq-link" disabled={cancel.isPending} onClick={() => cancel.mutate({ callId })}>Planung aufheben</button>
  </div>;
  if (decision === "freigegeben") return plannedError ? <p className="gq-plan-error">Geplante Freigabe – {plannedError}</p> : null;
  const at = berlinWallToDate(inputs.date, inputs.time); const problem = planWindowError(at);
  const base = differs && training ? disagreementMissing(why) : []; const mustExplain = againstRule && why.aiCheck === "stimmt" && why.note.trim().length < NOTE_MIN;
  const missing = [...(differs && aiReason && !why.aiCheck /* v573 (E3) */ ? ["sagen, ob der Grund der KI stimmt"] : []), ...base, ...(mustExplain && !base.includes("kurz schreiben, warum") ? ["kurz schreiben, warum"] : [])];
  const filled = Boolean(why.reason || why.note.trim() || why.aiCheck);
  return <div className={`gq-plan ${open ? "is-open" : ""}`}>
    {plannedError && <p className="gq-plan-error">Die geplante Freigabe hat nicht geklappt ({plannedError}). Bitte von Hand freigeben oder neu planen.</p>}
    {!open ? <button type="button" className="gq-plan-open" disabled={locked} title={locked ? lockTitle ?? "Erst ganz anhören – bei 100 % der Aufnahme kannst du die Freigabe planen" : "Tag und Uhrzeit wählen – bis dahin bleibt der Lead stehen"} onClick={() => setOpen(true)}><AlarmClock aria-hidden="true" />Freigabe planen</button>
      : <div className="gq-plan-form" role="group" aria-label="Freigabe planen">
        {differs && <div className="ka-plan-why"><p className="ka-plan-why-head"><MessageSquareWarning aria-hidden="true" /><b>Die KI schlägt „{CHOICE_LABEL[ai!]}“ vor</b> – du gibst frei. {training ? "In der Einarbeitung: Grund wählen und kurz schreiben, warum." : "Grund und Notiz sind freiwillig."}</p>{aiReason ? <AiReasonCheck aiReason={aiReason} decision="freigegeben" value={why.aiCheck ?? null} onChange={(next) => setWhy({ ...why, aiCheck: next })} againstRule={againstRule} questions={questions} /> : null}<DisagreementFields value={why} onChange={setWhy} reasonRequired={training} noteRequired={training || (againstRule && why.aiCheck === "stimmt")} />{missing.length ? <p className="ka-plan-missing">Noch offen: {missing.join(" und ")}.</p> : null}</div>}
        <label>Tag<input type="date" value={inputs.date} onChange={(event) => setInputs((current) => ({ ...current, date: event.target.value }))} /></label>
        <label>Uhrzeit<input type="time" value={inputs.time} step={300} onChange={(event) => setInputs((current) => ({ ...current, time: event.target.value }))} /></label>
        {!autoDeliver && <label className="gq-plan-sell"><input type="checkbox" checked={sell} onChange={(event) => setSell(event.target.checked)} />dann gleich verkaufen</label>}
        <Button size="sm" className="flux-button" disabled={Boolean(problem) || plan.isPending || locked || missing.length > 0} onClick={() => plan.mutate({ callId, at: at.toISOString(), note: note.trim() || undefined, disagreement: differs && filled ? { reason: why.reason, note: why.note.trim(), aiCheck: why.aiCheck ?? null } : undefined, sell: !autoDeliver && sell })}>Freigabe planen</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Abbrechen</Button>
        <small className={problem || missing.length ? "is-problem" : ""}>{problem ?? (missing.length ? `Noch offen: ${missing.join(" und ")}.` : `Freigabe am ${berlinMoment(at)} (${untilText(at)}) – bis dahin bleibt der Lead stehen, dann gibt die Software ihn frei wie „${autoDeliver || sell ? "Freigeben & verkaufen" : "Freigeben"}“.`)}</small>
      </div>}
  </div>;
}
