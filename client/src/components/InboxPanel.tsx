import { Button } from "@/components/ui/button";
import { campaignOptionText } from "../../../shared/campaign-tag";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { PIPELINE_STAGES, stageLabel } from "../../../shared/sales-pipeline";
import { DELIVERY_GROUP_LABEL, REACTION_LABEL, type DeliveryGroup, type SentReaction } from "../../../shared/sent-tracking";
import { categoryEmoji, suggestCategoryEmoji } from "../../../shared/category-emoji";
import { isCombinedEnergyCategory, resolveSparte } from "../../../shared/lead-sparte";
import { Archive, ArchiveRestore, ArrowDownUp, Ban, CalendarDays, Check, MailOpen, ChevronDown, ChevronLeft, Inbox, Mail, Megaphone, Paperclip, RefreshCw, Reply, Search, Send, ShieldCheck, Sparkles, Trash2, UserPlus, X, Mic, MicOff } from "lucide-react";
import { ATTACHMENT_LIMITS, checkAttachments, formatBytes } from "../../../shared/email-signature";
import { INBOX_AI_FILTERS, inboxAiFilterLabel, periodRange, REPLY_KIND_LABEL, type InboxAiFilter, type InboxPeriod, type ReplyAction, type ReplyKind } from "../../../shared/reply-ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { confirmAction } from "@/lib/confirm";
import { useDictation } from "@/lib/use-dictation";
import { SENT_SOURCE_LABEL, type SentSource } from "../../../shared/email-campaigns";

type Filter = "alle" | "antworten" | "geantwortet" | "unbekannt" | "ungelesen" | "pruefen" | "gesendet" | "archiv" | "gesperrt";
/** Sortierung der Liste: nach Zeit oder nach KI-Einordnung (dann gruppiert von Interesse bis Beschwerde – oder umgekehrt). */
type InboxSort = "neu" | "alt" | "interesse" | "beschwerde";
const SORT_KEY = "tanesco.inbox-sort";
const KIND_ORDER: Array<{ key: ReplyKind | "ohne"; label: string }> = [{ key: "interessiert", label: "Interessiert" }, { key: "frage", label: "Frage" }, { key: "sonstiges", label: "Sonstiges" }, { key: "ohne", label: "Ohne Einordnung" }, { key: "abwesenheit", label: "Abwesenheitsnotiz" }, { key: "abmeldung", label: "Abmeldewunsch" }, { key: "beschwerde", label: "Beschwerde" }];
const loadSort = (): InboxSort => { try { const stored = window.localStorage.getItem(SORT_KEY); if (stored === "neu" || stored === "alt" || stored === "interesse" || stored === "beschwerde") return stored; } catch { /* ignorieren */ } return "neu"; };
type Pipeline = "ads" | "kaltakquise" | "email";
type LeadForm = { pipeline: Pipeline; stage: string; ownerUserId: string; categoryId: string; firstName: string; lastName: string; company: string; phone: string };

const FOLDERS: Array<{ key: Filter; label: string; hint: string }> = [
  { key: "alle", label: "Alle", hint: "Alle Nachrichten im Posteingang" },
  { key: "ungelesen", label: "Ungelesen", hint: "Noch nicht geöffnete Nachrichten" },
  { key: "antworten", label: "Antworten", hint: "Antworten auf E-Mail-Kampagnen" },
  { key: "geantwortet", label: "Geantwortet", hint: "E-Mails, auf die wir schon geantwortet haben – mit Zeitpunkt der letzten Antwort" },
  { key: "unbekannt", label: "Nicht zugeordnet", hint: "Absender, die noch keinem Lead in der Pipeline zugeordnet sind – mit „Als Lead in Pipeline“ zuordnen" },
  { key: "pruefen", label: "Prüfen", hint: "Die KI ist sich nicht sicher: möglicherweise eine Beschwerde oder ein Abmeldewunsch – bitte kurz ansehen" },
  { key: "gesendet", label: "Gesendet", hint: "Alles, was wir verschickt haben: Kampagnen-Mails, Antworten aus dem Posteingang und Einzel-E-Mails" },
  { key: "archiv", label: "Archiv", hint: "Archivierte Nachrichten" },
  { key: "gesperrt", label: "Gesperrt", hint: "Nachrichten gesperrter Absender – die Adressen stehen auf der Sperrliste" },
];

const stamp = (value: Date | string) => new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dayStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
/** Zeit in der Liste: heute nur die Uhrzeit, gestern „Gestern“, sonst das Datum. */
function shortWhen(value: Date | string, now: Date) {
  const date = new Date(value); const diff = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (diff === 0) return date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (diff === 1) return "Gestern";
  return date.toLocaleDateString("de-DE", date.getFullYear() === now.getFullYear() ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", year: "2-digit" });
}
function groupOf(value: Date | string, now: Date): "Heute" | "Gestern" | "Diese Woche" | "Älter" {
  const diff = Math.round((dayStart(now) - dayStart(new Date(value))) / 86_400_000);
  return diff <= 0 ? "Heute" : diff === 1 ? "Gestern" : diff < 7 ? "Diese Woche" : "Älter";
}
const initialsOf = (name: string | null, email: string) => {
  const parts = (name?.trim() || email.split("@")[0]).replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? "")).toUpperCase();
};
const hueOf = (email: string) => { let hash = 0; for (const char of email.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0; return hash % 6; };

/** Merker in der Liste: nur, wenn die KI etwas Nennenswertes erkannt hat. */
function aiTag(ai: { kind: ReplyKind; confidence: number; action: ReplyAction } | null) {
  if (!ai || ai.kind === "sonstiges" || ai.kind === "frage") return null;
  if (ai.action === "pruefen") return <i className="inbox-tag is-check" title={`KI ist sich nicht sicher (${ai.confidence} %) – bitte prüfen`}>Prüfen: {REPLY_KIND_LABEL[ai.kind]}?</i>;
  if (ai.action === null) return null;
  const cls = ai.kind === "beschwerde" || ai.kind === "abmeldung" ? "is-optout" : ai.kind === "interessiert" ? "is-lead" : "is-muted";
  return <i className={`inbox-tag ${cls}`} title={`KI-Einordnung (${ai.confidence} %)`}>KI: {REPLY_KIND_LABEL[ai.kind]}</i>;
}
/** Satz im Lesebereich: was die KI erkannt hat und was daraufhin passiert ist. */
function aiSentence(ai: { kind: ReplyKind; confidence: number; quote: string | null; reason: string | null; source: "ki" | "regeln"; action: ReplyAction }) {
  const who = ai.source === "ki" ? "KI" : "Regelprüfung"; const label = REPLY_KIND_LABEL[ai.kind];
  const what = ai.action === "gesperrt" ? (ai.kind === "beschwerde" ? "Beschwerde erkannt – Absender automatisch gesperrt" : "Abmeldewunsch erkannt – Adresse automatisch auf die Sperrliste gesetzt") : ai.action === "pruefen" ? `möglicherweise ${label} – bitte prüfen` : ai.action === "geprueft" ? `${label} vermutet – als in Ordnung markiert` : ai.kind === "interessiert" ? "Antwort klingt interessiert – Notiz am Lead hinterlegt" : ai.kind === "abwesenheit" ? "Abwesenheitsnotiz – keine echte Antwort" : label;
  return <><strong>{who} ({ai.confidence} %):</strong> {what}{ai.quote ? <> – „{ai.quote}“</> : null}</>;
}
function periodText(period: InboxPeriod, range: { from: Date | null; to: Date | null }) {
  const day = (value: Date) => value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  if (period === "heute") return "Nur heute"; if (period === "gestern") return "Nur gestern"; if (period === "7tage") return "Letzte 7 Tage"; if (period === "30tage") return "Letzte 30 Tage";
  if (period === "tag") return range.from ? `am ${day(range.from)}` : "Einzelner Tag"; // v495
  if (range.from && range.to) return `${day(range.from)} bis ${day(new Date(range.to.getTime() - 1))}`; if (range.from) return `ab ${day(range.from)}`; if (range.to) return `bis ${day(new Date(range.to.getTime() - 1))}`; return "Erstellt zwischen …";
}
/** Posteingang: Antworten lesen, beantworten, Absender sperren oder als Lead in die Pipeline übernehmen. */
export default function InboxPanel({ onOpenLead }: { onOpenLead?: (publicId: string) => void } = {}) {
  const [filter, setFilter] = useState<Filter>("alle"); const [campaignId, setCampaignId] = useState<number | null>(null); const [selectedId, setSelectedId] = useState<number | null>(null);
  const [query, setQuery] = useState(""); const [replyText, setReplyText] = useState(""); const [leadForm, setLeadForm] = useState<LeadForm | null>(null);
  const [brief, setBrief] = useState(""); // KI-Schreibhilfe: was der Nutzer antworten will (getippt oder eingesprochen)
  const dictation = useDictation(brief, setBrief);
  const [bulkLead, setBulkLead] = useState<{ pipeline: "ads" | "kaltakquise" | "email"; stage: string } | null>(null); // Mehrfachauswahl → als Leads anlegen
  const replyRef = useRef<HTMLTextAreaElement>(null); const now = useMemo(() => new Date(), []);
  // v497 (Bild vom 13.12.: „Hier sieht man die Mail nicht – passe es mobil an“): Auf dem Handy steht die geöffnete Mail allein da – oben anfangen, nicht mitten in der langen Liste
  const readRef = useRef<HTMLElement>(null);
  const [period, setPeriod] = useState<InboxPeriod>("alle"); const [customFrom, setCustomFrom] = useState(""); const [customTo, setCustomTo] = useState("");
  const range = useMemo(() => periodRange(period, now, { from: customFrom || null, to: customTo || null }), [period, customFrom, customTo, now]);
  const [aiFilter, setAiFilter] = useState<InboxAiFilter | null>(null);
  const [sort, setSortState] = useState<InboxSort>(loadSort); const setSort = (next: InboxSort) => { setSortState(next); try { window.localStorage.setItem(SORT_KEY, next); } catch { /* ignorieren */ } };
  const inbox = trpc.leadops.listInbox.useQuery({ filter: filter === "gesendet" ? "alle" : filter, campaignId, from: range.from, to: range.to, aiKind: aiFilter }, { retry: false, enabled: filter !== "gesendet" });
  const owners = trpc.leadops.pipelineOwners.useQuery(undefined, { retry: false }); const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false }); const selectedPlatform = (inbox.data?.items ?? []).find((item) => item.id === selectedId)?.lead?.platform ?? null; const stageDefs = trpc.leadops.pipelineStages.useQuery({ source: leadForm?.pipeline ?? (selectedPlatform === "kaltakquise" ? "kaltakquise" : selectedPlatform === "email" ? "email" : "ads") }, { retry: false }); const stagesList = stageDefs.data ?? PIPELINE_STAGES; // Stufen der Pipeline, in die der Lead kommt
  // Vorgeschlagene Stufe: bei Interesse die Stufe „Hat Interesse“/„Qualifiziert“ der Pipeline, sonst „Kontaktiert“ – nie blind die zweite Stufe
  const suggestedStage = (interested: boolean) => (interested ? stagesList.find((stage) => /interess|qualifiz/i.test(stage.label)) : null)?.key ?? stagesList.find((stage) => stage.key === "kontaktiert" || /kontakt/i.test(stage.label))?.key ?? stagesList[1]?.key ?? stagesList[0]?.key ?? "kontaktiert";
  // Steht der Kontakt schon weiter vorn in der Pipeline (z. B. „Termin“), schlagen wir keinen Schritt zurück vor – dann bleibt seine Stufe vorausgewählt
  const indexOfStage = (key: string | null | undefined) => stagesList.findIndex((stage) => stage.key === key);
  const stageForForm = (interested: boolean, current: string | null | undefined) => { const suggested = suggestedStage(interested); return current && indexOfStage(current) > indexOfStage(suggested) ? current : suggested; };
  const keepsCurrent = (interested: boolean, current: string | null | undefined) => Boolean(current) && stageForForm(interested, current) === current && current !== suggestedStage(interested);
  const utils = trpc.useUtils(); const refresh = () => { utils.leadops.listInbox.invalidate(); utils.leadops.pipelineOverview.invalidate(); utils.leadops.listEmailCampaigns.invalidate(); utils.leadops.listEmailSuppressions.invalidate(); };
  const block = trpc.leadops.blockInboxSender.useMutation({ onSuccess: (result) => { toast.success(`${result.email} gesperrt – steht auf der Sperrliste${result.stopped ? `, ${result.stopped} laufende Serie${result.stopped === 1 ? "" : "n"} gestoppt` : ""}. ${result.messages} Nachricht${result.messages === 1 ? "" : "en"} liegen unter „Gesperrt“.`, { duration: 6000 }); setSelectedId(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const unblock = trpc.leadops.unblockInboxSender.useMutation({ onSuccess: (result) => { toast.success(`${result.email} entsperrt – Sperre aufgehoben, Nachrichten wieder im Posteingang.`); setSelectedId(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const sync = trpc.leadops.syncInbox.useMutation({ onSuccess: (result) => { const extra = result as { blocked?: number; flagged?: number; skipped?: number }; toast.success(`${result.scanned} Mails geprüft, ${result.added} neu, ${result.replies} Antworten auf Serien.${extra.skipped ? ` ${extra.skipped} von Fremden übersprungen.` : ""}${extra.blocked ? ` ${extra.blocked} Absender wegen Beschwerde automatisch gesperrt.` : ""}${extra.flagged ? ` ${extra.flagged} zum Prüfen markiert.` : ""}`, { duration: 7000 }); refresh(); }, onError: (error) => toast.error(error.message) });
  const [cleanOpen, setCleanOpen] = useState(false); // Menü „Aufräumen“: fremde Mails oder alles entfernen
  const clean = trpc.leadops.clearInbox.useMutation({ onSuccess: (result) => { toast.success(result.deleted ? `${result.deleted} ${result.deleted === 1 ? "E-Mail" : "E-Mails"} aus dem Posteingang entfernt.` : "Nichts zu entfernen."); setCleanOpen(false); refresh(); }, onError: (error) => toast.error(error.message) });
  const removeMessage = trpc.leadops.deleteInboxMessages.useMutation({ onSuccess: (result) => { toast.success(result.deleted === 1 ? "E-Mail gelöscht – sie kommt auch beim nächsten Abholen nicht wieder." : `${result.deleted} E-Mails gelöscht – sie kommen auch beim nächsten Abholen nicht wieder.`); setSelectedId(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const resolveCheck = trpc.leadops.resolveInboxCheck.useMutation({ onSuccess: () => { toast.success("Als in Ordnung markiert."); refresh(); }, onError: (error) => toast.error(error.message) });
  const markRead = trpc.leadops.markInboxRead.useMutation({ onSuccess: () => refresh() });
  const [picked, setPicked] = useState<number[]>([]); // Mehrfachauswahl: ankreuzen → mehrere Mails auf einmal bearbeiten
  const suggest = trpc.leadops.suggestInboxReply.useMutation({ onSuccess: (result) => { setReplyText(result.text); focusReply(); if (result.source === "vorlage") toast.info("Die KI ist gerade nicht erreichbar – deine Vorgabe steht als Rohtext im Antwortfeld, bitte selbst zu Ende schreiben.", { duration: 7000 }); else toast.success("Text steht im Antwortfeld – lesen, ändern und erst dann selbst auf „Senden“ klicken."); }, onError: (error) => toast.error(error.message) });
  /** KI-Schreibhilfe: aus der kurzen Vorgabe die E-Mail schreiben lassen – nur ins Antwortfeld, kein Versand. Steht schon ein Entwurf drin, wird er nach der Vorgabe überarbeitet. */
  const writeWithAi = () => { if (!selected || !brief.trim() || suggest.isPending) return; dictation.stop(); suggest.mutate({ messageId: selected.id, brief: brief.trim(), draft: replyText.trim() || null }); };
  const bulkStages = trpc.leadops.pipelineStages.useQuery({ source: bulkLead?.pipeline ?? "email" }, { retry: false, enabled: Boolean(bulkLead) });
  const bulkToLead = trpc.leadops.createLeadsFromInbox.useMutation({ onSuccess: (result) => { const parts = [result.created ? `${result.created} neu angelegt` : null, result.updated ? `${result.updated} vorhandene${result.updated === 1 ? "r Kontakt" : " Kontakte"} in die Stufe gesetzt` : null, result.skipped ? `${result.skipped} übersprungen${result.skippedNote ? ` (${result.skippedNote})` : ""}` : null].filter(Boolean); toast.success(`Leads in der Pipeline: ${parts.join(" · ") || "nichts zu tun"}.`, { duration: 7000 }); setPicked([]); setBulkLead(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const bulk = trpc.leadops.inboxBulkAction.useMutation({ onSuccess: (result, input) => { const n = result.count; const word = n === 1 ? "E-Mail" : "E-Mails"; toast.success(input.action === "loeschen" ? `${n} ${word} gelöscht – sie kommen auch beim nächsten Abholen nicht wieder.` : input.action === "sperren" ? `${n} Absender gesperrt – stehen auf der Sperrliste.` : input.action === "archivieren" ? `${n} ${word} archiviert.` : input.action === "zurueck" ? `${n} ${word} zurück im Posteingang.` : `${n} ${word} als ${input.action} markiert.`); if (input.ids.includes(selectedId ?? -1) && (input.action === "loeschen" || input.action === "archivieren" || input.action === "zurueck")) setSelectedId(null); setPicked([]); refresh(); }, onError: (error) => toast.error(error.message) });
  const togglePick = (id: number) => setPicked((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const archive = trpc.leadops.archiveInboxMessage.useMutation({ onSuccess: (_result, input) => { toast.success(input.archived ? "Archiviert." : "Zurück im Posteingang."); setSelectedId(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const reply = trpc.leadops.replyInboxMessage.useMutation({ onSuccess: (result) => { const extra = (result as { attachments?: number }).attachments; toast.success(`${result.status === "gesendet" ? "Antwort gesendet" : "Antwort simuliert (kein Versand eingerichtet)"}${extra ? ` – mit ${extra} Anhang${extra === 1 ? "" : "ängen"}` : ""}.`); setReplyText(""); setFiles([]); refresh(); }, onError: (error) => toast.error(error.message) });
  const [files, setFiles] = useState<File[]>([]); const fileRef = useRef<HTMLInputElement>(null); // Anhänge für die Antwort
  const addFiles = (list: FileList | null) => { if (!list) return; const next = [...files, ...Array.from(list)].filter((file, index, all) => all.findIndex((other) => other.name === file.name && other.size === file.size) === index); const problem = checkAttachments(next.map((file) => ({ filename: file.name, contentType: file.type, contentBase64: "", size: file.size }))); if (problem) { toast.error(problem); return; } setFiles(next); };
  const readAsBase64 = (file: File) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result ?? "").split(",")[1] ?? ""); reader.onerror = () => reject(new Error(`„${file.name}“ konnte nicht gelesen werden.`)); reader.readAsDataURL(file); });
  const createLead = trpc.leadops.createLeadFromInbox.useMutation({ onSuccess: (result) => { const mails = result.linked ? result.linked.incoming + result.linked.replies : 0; const thread = mails > 1 ? ` ${mails} E-Mails stehen im E-Mail-Verlauf der Karte.` : ""; toast.success(result.created ? `Lead ${result.publicId} angelegt – steht jetzt in der Pipeline.${thread}` : `Lead ${result.publicId} in die Pipeline übernommen.${thread}`); setLeadForm(null); refresh(); }, onError: (error) => toast.error(error.message) });
  const items = inbox.data?.items ?? []; const counts = inbox.data?.counts; const campaigns = inbox.data?.campaigns ?? [];
  const needle = query.trim().toLowerCase();
  const visible = useMemo(() => needle ? items.filter((item) => [item.fromName, item.fromEmail, item.subject, item.bodyText, item.campaignName].some((text) => text?.toLowerCase().includes(needle))) : items, [items, needle]);
  useEffect(() => { setPicked((current) => { const next = current.filter((id) => visible.some((item) => item.id === id)); return next.length === current.length ? current : next; }); }, [visible]); // nur, was gerade zu sehen ist
  const groups = useMemo(() => {
    const byTime = (a: (typeof visible)[number], b: (typeof visible)[number]) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime();
    if (sort === "interesse" || sort === "beschwerde") { // nach Einordnung gruppiert, innerhalb neueste zuerst
      const order = sort === "interesse" ? KIND_ORDER : [...KIND_ORDER].reverse();
      return order.map((entry) => [`${entry.label}`, [...visible].filter((item) => (item.ai?.kind ?? "ohne") === entry.key).sort(byTime)] as [string, typeof visible]).filter(([, list]) => list.length > 0).map(([label, list]) => [`${label} (${list.length})`, list] as [string, typeof visible]);
    }
    const sorted = [...visible].sort(byTime); if (sort === "alt") sorted.reverse();
    const map = new Map<string, typeof visible>(); for (const item of sorted) { const key = groupOf(item.receivedAt, now); map.set(key, [...(map.get(key) ?? []), item]); } return Array.from(map.entries());
  }, [visible, now, sort]);
  const selected = useMemo(() => items.find((item) => item.id === selectedId) ?? null, [items, selectedId]); const selectedAi = selected?.ai ?? null;
  useEffect(() => { if (selected && !selected.isRead) markRead.mutate({ id: selected.id, isRead: true }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [selected?.id]);
  useEffect(() => { setLeadForm(null); setReplyText(""); }, [selectedId]);
  useEffect(() => { if (selectedId === null) return; try { if (window.matchMedia?.("(max-width: 1000px)")?.matches) readRef.current?.scrollIntoView({ block: "start" }); } catch { /* ohne Scrollen geht es auch */ } }, [selectedId]);
  const openLeadForm = () => { if (!selected) return; const guessed = (selected.fromName ?? selected.fromEmail.split("@")[0]).replace(/[._]/g, " ").trim().split(/\s+/); setLeadForm({ pipeline: selected.lead?.platform === "kaltakquise" ? "kaltakquise" : selected.lead?.platform === "email" || selected.campaignName ? "email" : "ads", stage: stageForForm(selected.ai?.kind === "interessiert", selected.lead?.stage), ownerUserId: "", categoryId: (selected as { campaignCategoryId?: number | null }).campaignCategoryId ? String((selected as { campaignCategoryId?: number | null }).campaignCategoryId) : "", firstName: guessed.length > 1 ? guessed[0] : "", lastName: guessed.length > 1 ? guessed.slice(1).join(" ") : guessed[0] ?? "", company: selected.fromEmail.split("@")[1]?.split(".")[0] ?? "", phone: selected.phoneHint ?? "" }); };
  const focusReply = () => { replyRef.current?.focus(); replyRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); };
  const sendReply = async () => { if (!selected || !replyText.trim() || reply.isPending) return; try { const attachments = await Promise.all(files.map(async (file) => ({ filename: file.name, contentType: file.type || "application/octet-stream", contentBase64: await readAsBase64(file), size: file.size }))); reply.mutate({ messageId: selected.id, text: replyText, attachments }); } catch (error) { toast.error(error instanceof Error ? error.message : "Anhang konnte nicht gelesen werden."); } };
  const activeCampaign = campaignId ? campaigns.find((campaign) => campaign.id === campaignId) : null;
  const folderLabel = FOLDERS.find((folder) => folder.key === filter)?.label ?? "Alle";
  const selectClass = "mt-1 h-10 w-full rounded-md border border-white/10 bg-slate-900 px-3 text-sm text-slate-100";
  const pipelineLink = (platform: string | null) => `/?page=Vertriebspipeline&quelle=${platform === "kaltakquise" ? "kaltakquise" : platform === "email" ? "email" : "ads"}`;

  const folderNav = <nav className="inbox-folders" aria-label="Ordner">{FOLDERS.map((folder) => <button key={folder.key} type="button" className={filter === folder.key ? "active" : ""} title={folder.hint} aria-pressed={filter === folder.key} onClick={() => { setFilter(folder.key); setSelectedId(null); }}>{folder.label}{counts && folder.key !== "archiv" && folder.key !== "gesendet" && (counts as Record<string, number>)[folder.key] > 0 ? <span className="inbox-count">{(counts as Record<string, number>)[folder.key]}</span> : null}</button>)}</nav>;
  if (filter === "gesendet") return <div className="inbox-shell"><div className="inbox-toolbar">{folderNav}</div><SentMessages onOpenLead={onOpenLead} /></div>;

  return <div className={`inbox-shell ${selected ? "has-selection" : ""}`}>
    <InboxDeliveryNotice onImported={refresh} />
    <div className="inbox-toolbar">
      <div className="inbox-folder-row">{folderNav}<div className="inbox-clean"><Button size="sm" variant="outline" className="inbox-clean-button" disabled={clean.isPending} title="Posteingang aufräumen: Mails von Fremden oder alles entfernen" aria-haspopup="menu" aria-expanded={cleanOpen} onClick={() => setCleanOpen((value) => !value)}><Trash2 /> Aufräumen</Button>{cleanOpen && <div className="inbox-clean-menu" role="menu"><button type="button" role="menuitem" onClick={async () => { if (await confirmAction("Alle Mails entfernen, die zu keinem Kontakt gehören (kein Lead, kein Kampagnen-Empfänger)? Zum Beispiel Rechnungen und Newsletter aus dem alten Postfach. Die Sperrliste bleibt.", { danger: true })) clean.mutate({ scope: "fremde" }); }}><strong>Nur Fremde entfernen</strong><small>Mails ohne Lead und ohne Kampagne – Rechnungen, Newsletter, Unbekannte</small></button><button type="button" role="menuitem" onClick={async () => { if (await confirmAction("Alle Antworten löschen – auf Kampagnen und auf Test-Mails (Betreff „Re:“/„AW:“)? Sie werden auch beim nächsten Abholen nicht wieder geladen. Kontakte und Sperrliste bleiben.", { danger: true })) clean.mutate({ scope: "antworten" }); }}><strong>Alle Antworten löschen</strong><small>Antworten auf Kampagnen und Test-Mails („Re:“, „AW:“) – kommen nicht wieder</small></button><button type="button" role="menuitem" onClick={async () => { if (await confirmAction("Wirklich den kompletten Posteingang leeren? Die gelöschten Mails werden auch beim nächsten Abholen nicht wieder geladen – nur neue Mails kommen dazu. Die Sperrliste bleibt.", { danger: true })) clean.mutate({ scope: "alle" }); }}><strong>Alles entfernen</strong><small>Posteingang komplett leeren – Sperrliste und „Gesendet“ bleiben</small></button></div>}</div><Button size="sm" variant="outline" className="inbox-sync" disabled={sync.isPending} title="Postfach abrufen (IMAP) – neue Antworten laden und von der KI einordnen lassen" onClick={() => sync.mutate()}><RefreshCw className={sync.isPending ? "animate-spin" : ""} /> Aktualisieren</Button></div>
      <div className="inbox-toolbar-tools">
        <label className="inbox-sort" title="Reihenfolge der Liste"><ArrowDownUp className="h-4 w-4" aria-hidden="true" /><select aria-label="Sortierung" value={sort} onChange={(event) => setSort(event.target.value as InboxSort)}><option value="neu">Neueste zuerst</option><option value="alt">Älteste zuerst</option><option value="interesse">Einordnung: Interesse zuerst</option><option value="beschwerde">Einordnung: Beschwerde zuerst</option></select></label>
        <label className="inbox-ai-filter" title="Nur Nachrichten mit einer bestimmten KI-Einordnung zeigen"><Sparkles className="h-4 w-4" aria-hidden="true" /><select aria-label="KI-Einordnung" value={aiFilter ?? ""} onChange={(event) => { setAiFilter((event.target.value || null) as InboxAiFilter | null); setSelectedId(null); }}><option value="">KI: alle Antworten</option>{INBOX_AI_FILTERS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <label className="inbox-period" title="Nur Nachrichten aus einem Zeitraum zeigen"><CalendarDays className="h-4 w-4" aria-hidden="true" /><select aria-label="Zeitraum" value={period} onChange={(event) => { const next = event.target.value as InboxPeriod; if (next === "tag") { const today = new Date(); const pad = (n: number) => String(n).padStart(2, "0"); const value = customFrom && customFrom === customTo ? customFrom : `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`; setCustomFrom(value); setCustomTo(value); } setPeriod(next); setSelectedId(null); }}><option value="alle">Gesamter Zeitraum</option><option value="heute">Heute</option><option value="gestern">Gestern</option><option value="7tage">Letzte 7 Tage</option><option value="30tage">Letzte 30 Tage</option><option value="tag">Einzelner Tag …</option><option value="eigener">Erstellt zwischen …</option></select></label>
        {period === "tag" && <span className="inbox-period-custom"><input type="date" aria-label="Einzelner Tag" value={customFrom} onChange={(event) => { setCustomFrom(event.target.value); setCustomTo(event.target.value); }} /></span>}
        {period === "eigener" && <span className="inbox-period-custom"><input type="date" aria-label="Von" value={customFrom} max={customTo || undefined} onChange={(event) => setCustomFrom(event.target.value)} /><span>bis</span><input type="date" aria-label="Bis" value={customTo} min={customFrom || undefined} onChange={(event) => setCustomTo(event.target.value)} /></span>}
        {(campaigns.length || campaignId) ? <label className="inbox-campaign-filter" title="Nur Antworten auf eine bestimmte Kampagne zeigen"><Megaphone className="h-4 w-4" aria-hidden="true" /><select aria-label="Nach Kampagne filtern" value={campaignId ?? ""} onChange={(event) => { setCampaignId(event.target.value ? Number(event.target.value) : null); setSelectedId(null); }}><option value="">Alle Kampagnen</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaignOptionText((campaign as { tag?: { label: string; emoji: string } | null }).tag, campaign.name)} ({campaign.count})</option>)}{campaignId && !campaigns.some((campaign) => campaign.id === campaignId) ? <option value={campaignId}>Gewählte Kampagne</option> : null}</select></label> : null}
      </div>
    </div>
    {(activeCampaign || period !== "alle" || aiFilter) && <div className="inbox-active-filter">{aiFilter ? <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> : activeCampaign ? <Megaphone className="h-3.5 w-3.5" aria-hidden="true" /> : <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />}<span>{[aiFilter ? `KI-Einordnung: ${inboxAiFilterLabel(aiFilter)}` : null, activeCampaign ? `Nur Antworten auf „${activeCampaign.name}“` : null, period !== "alle" ? periodText(period, range) : null].filter(Boolean).join(" · ")}</span><button type="button" onClick={() => { setCampaignId(null); setPeriod("alle"); setCustomFrom(""); setCustomTo(""); setAiFilter(null); }}>Filter entfernen</button></div>}
    {picked.length > 0 && <div className="inbox-bulk is-active"><label className="inbox-bulk-all"><input type="checkbox" aria-label="Alle auswählen" checked={picked.length > 0 && visible.every((item) => picked.includes(item.id))} ref={(element) => { if (element) element.indeterminate = picked.length > 0 && !visible.every((item) => picked.includes(item.id)); }} onChange={(event) => setPicked(event.target.checked ? visible.map((item) => item.id) : [])} />{picked.length ? `${picked.length} ausgewählt` : "Alle auswählen"}</label>
            {picked.length > 0 && <div className="inbox-bulk-actions">
              <button type="button" disabled={bulk.isPending} title="Als gelesen markieren" onClick={() => bulk.mutate({ ids: picked, action: "gelesen" })}><MailOpen className="h-3.5 w-3.5" /> Gelesen</button>
              <button type="button" disabled={bulk.isPending} title="Als ungelesen markieren" onClick={() => bulk.mutate({ ids: picked, action: "ungelesen" })}><Mail className="h-3.5 w-3.5" /> Ungelesen</button>
              {filter === "archiv" ? <button type="button" disabled={bulk.isPending} onClick={() => bulk.mutate({ ids: picked, action: "zurueck" })}><ArchiveRestore className="h-3.5 w-3.5" /> Zurückholen</button> : <button type="button" disabled={bulk.isPending} onClick={() => bulk.mutate({ ids: picked, action: "archivieren" })}><Archive className="h-3.5 w-3.5" /> Archivieren</button>}
              {filter !== "gesperrt" && <button type="button" className="is-warn" disabled={bulk.isPending} title="Absender auf die Sperrliste – keine E-Mails mehr an sie, ihre Mails landen unter „Gesperrt“" onClick={async () => { if (await confirmAction(`Absender von ${picked.length} ${picked.length === 1 ? "E-Mail" : "E-Mails"} sperren? Sie bekommen keine E-Mails mehr, laufende Serien stoppen.`, { confirmLabel: "Sperren" })) bulk.mutate({ ids: picked, action: "sperren" }); }}><Ban className="h-3.5 w-3.5" /> Sperren</button>}
              <button type="button" className="is-danger" disabled={bulk.isPending} onClick={async () => { if (await confirmAction(`${picked.length} ${picked.length === 1 ? "E-Mail" : "E-Mails"} löschen? Sie kommen auch beim nächsten Abholen nicht wieder.`, { danger: true, confirmLabel: "Löschen" })) bulk.mutate({ ids: picked, action: "loeschen" }); }}><Trash2 className="h-3.5 w-3.5" /> Löschen</button>
              <button type="button" className="is-lead" title="Die ausgewählten Absender als Leads in die Vertriebspipeline übernehmen – vorhandene Kontakte werden in die Stufe gesetzt" onClick={() => setBulkLead((value) => value ? null : { pipeline: "email", stage: suggestedStage(false) })}><UserPlus className="h-3.5 w-3.5" /> Als Leads in Pipeline</button>
              <button type="button" onClick={() => { setPicked([]); setBulkLead(null); }}><X className="h-3.5 w-3.5" /></button>
            </div>}
            {picked.length > 0 && bulkLead && <div className="inbox-bulk-lead"><span>{picked.length} {picked.length === 1 ? "Absender" : "Absender"} übernehmen nach</span>
              <select className="lead-action-select" aria-label="Pipeline" value={bulkLead.pipeline} onChange={(event) => setBulkLead({ pipeline: event.target.value as "ads" | "kaltakquise" | "email", stage: bulkLead.stage })}><option value="email">E-Mail-Akquise</option><option value="kaltakquise">Kaltakquise</option><option value="ads">Meta-Ads</option></select>
              <span>in Stufe</span>
              <select className="lead-action-select" aria-label="Stufe" value={bulkLead.stage} onChange={(event) => setBulkLead({ ...bulkLead, stage: event.target.value })}>{(bulkStages.data ?? []).map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}</select>
              <button type="button" className="flux-button inbox-bulk-go" disabled={bulkToLead.isPending} onClick={() => bulkToLead.mutate({ messageIds: picked, pipeline: bulkLead.pipeline, stage: bulkLead.stage })}>{bulkToLead.isPending ? "Wird angelegt …" : "Anlegen"}</button>
              <small>Vorhandene Kontakte werden nur in die Stufe gesetzt und verknüpft – nichts doppelt.</small>
            </div>}</div>}
    <div className="inbox-grid">
      <section className="surface-panel inbox-list" aria-label="Nachrichtenliste">
        <div className="inbox-list-head"><label className="inbox-search"><Search className="h-4 w-4" aria-hidden="true" /><input type="search" value={query} placeholder={`In „${folderLabel}“ suchen`} aria-label="Nachrichten durchsuchen" onChange={(event) => setQuery(event.target.value)} />{query && <button type="button" aria-label="Suche leeren" onClick={() => setQuery("")}><X className="h-3.5 w-3.5" /></button>}</label>{needle ? <div className="inbox-search-hint">{visible.length} {visible.length === 1 ? "Treffer" : "Treffer"} für „{query.trim()}“</div> : null}
          </div>
        <div className="inbox-items">
          {!visible.length && <div className="inbox-list-empty">{inbox.isLoading ? <span>Wird geladen …</span> : needle ? <><strong>Nichts gefunden</strong><span>Keine Nachricht passt zu „{query.trim()}“.</span></> : aiFilter ? <><strong>Nichts mit dieser Einordnung</strong><span>In „{folderLabel}“ gibt es keine Nachricht mit „{inboxAiFilterLabel(aiFilter)}“.</span></> : activeCampaign ? <><strong>Keine Antworten</strong><span>Zu dieser Kampagne liegt in „{folderLabel}“ nichts vor.</span></> : <><strong>Keine Nachrichten in „{folderLabel}“</strong><span>„Aktualisieren“ liest das Postfach (Einstellungen → E-Mail-Versand → IMAP).</span></>}</div>}
          {groups.map(([group, list]) => <div key={group} className="inbox-group"><div className="inbox-group-label">{group}</div>{list.map((item) => <button key={item.id} type="button" className={`inbox-item ${item.id === selectedId ? "active" : ""} ${item.isRead ? "" : "is-unread"} ${picked.includes(item.id) ? "is-picked" : ""} ${picked.length ? "is-picking" : ""}`} aria-current={item.id === selectedId ? "true" : undefined} onClick={() => setSelectedId(item.id)}>
            <span className={`inbox-avatar av-${hueOf(item.fromEmail)} inbox-pick`} role="checkbox" aria-checked={picked.includes(item.id)} aria-label={`${item.fromName || item.fromEmail} auswählen`} title="Auswählen" tabIndex={0} onClick={(event) => { event.stopPropagation(); togglePick(item.id); }} onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); togglePick(item.id); } }}><span className="inbox-pick-initials">{initialsOf(item.fromName, item.fromEmail)}</span><span className="inbox-pick-box" aria-hidden="true">{picked.includes(item.id) ? <Check className="h-3.5 w-3.5" /> : null}</span></span>
            <span className="inbox-item-main">
              <span className="inbox-item-head"><strong>{item.fromName || item.fromEmail}</strong><time dateTime={new Date(item.receivedAt).toISOString()} title={stamp(item.receivedAt)}>{shortWhen(item.receivedAt, now)}</time></span>
              <span className="inbox-item-subject">{item.subject || "(kein Betreff)"}</span>
              <span className="inbox-item-preview">{item.bodyText.replace(/\s+/g, " ").slice(0, 110) || "(kein Text)"}</span>
              <span className="inbox-item-tags">{item.answeredAt ? <i className="inbox-tag is-answered" title={`Von uns beantwortet am ${stamp(item.answeredAt)}`}>Beantwortet {shortWhen(item.answeredAt, now)}</i> : null}{item.blocked ? <i className="inbox-tag is-blocked">Gesperrt</i> : item.optOut ? <i className="inbox-tag is-optout">Abgemeldet</i> : null}{item.campaignName && <i className="inbox-tag is-reply" title={`Antwort auf „${item.campaignName}“`}>Antwort: {item.campaignName}</i>}{item.lead ? <i className="inbox-tag is-lead" title={`In der Pipeline${item.lead.owner ? ` bei ${item.lead.owner}` : ""}`}>{item.lead.inPipeline === false ? "Nur E-Mail-Akquise" : item.lead.stageName ?? (item.lead.stage ? stageLabel(item.lead.stage, stagesList) : "Lead")}{item.lead.owner ? ` (${item.lead.owner})` : ""}</i> : !item.blocked ? <i className="inbox-tag is-open" title="Noch keinem Lead in der Pipeline zugeordnet">Nicht zugeordnet</i> : null}{aiTag(item.ai)}</span>
            </span>
          </button>)}</div>)}
        </div>
      </section>
      <section className="surface-panel inbox-read" aria-label="Nachricht" ref={readRef}>
        {!selected ? <div className="inbox-empty"><Inbox className="h-9 w-9" aria-hidden="true" /><strong>Keine Nachricht ausgewählt</strong><span>Wähle links eine Nachricht aus – oder lade neue Antworten aus dem Postfach.</span><Button size="sm" variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}><RefreshCw /> Aktualisieren</Button></div> : <>
          <button type="button" className="inbox-back" onClick={() => setSelectedId(null)}><ChevronLeft className="h-4 w-4" /> Zurück zur Liste</button>
          <header className="inbox-read-head">
            <div className="inbox-read-from"><span className={`inbox-avatar is-big av-${hueOf(selected.fromEmail)}`} aria-hidden="true">{initialsOf(selected.fromName, selected.fromEmail)}</span><div className="inbox-read-who"><strong>{selected.fromName || selected.fromEmail}</strong><a href={`mailto:${selected.fromEmail}`}>{selected.fromEmail}</a></div><time className="inbox-read-time" dateTime={new Date(selected.receivedAt).toISOString()}>{stamp(selected.receivedAt)}</time></div>
            <h2>{selected.subject || "(kein Betreff)"}</h2>
            <div className="inbox-read-context">
              {selected.campaignName && <span className="inbox-note is-reply"><Megaphone className="h-3.5 w-3.5" aria-hidden="true" /> Antwort auf die Kampagne „{selected.campaignName}“</span>}
              {selected.lead && selected.lead.inPipeline === false && <span className="inbox-note is-lead" title="Der Kontakt steht nur in der E-Mail-Akquise – mit „In Vertriebspipeline anlegen“ kommt er aufs Board"><UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> Noch nicht in der Pipeline – nur in der E-Mail-Akquise</span>}
              {selected.lead && selected.lead.inPipeline !== false && <a className="inbox-note is-lead" href={pipelineLink(selected.lead.platform)} title="Zur Vertriebspipeline"><UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> In der Pipeline{selected.lead.pipelineName ? ` „${selected.lead.pipelineName}“` : ""}: {selected.lead.stageName ?? (selected.lead.stage ? stageLabel(selected.lead.stage, stagesList) : "Lead")}{selected.lead.owner ? ` bei ${selected.lead.owner}` : ""}{!selected.lead.phone ? " – ohne Telefonnummer" : ""}</a>}
              {selectedAi && selectedAi.action !== null && selectedAi.kind !== "sonstiges" ? <span className={`inbox-note is-ai ${selectedAi.action === "pruefen" ? "is-check" : selectedAi.kind === "beschwerde" || selectedAi.kind === "abmeldung" ? "is-optout" : selectedAi.kind === "interessiert" ? "is-lead" : ""}`}><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> {aiSentence(selectedAi)}{selectedAi.action === "pruefen" && !selected.blocked ? <span className="inbox-note-actions"><button type="button" className="inbox-note-button is-danger" disabled={block.isPending} onClick={async () => { if (await confirmAction(`${selected.fromEmail} sperren? Die Adresse kommt auf die Sperrliste (keine Kampagnen-E-Mails mehr, laufende Serien stoppen).`, { danger: true, confirmLabel: "Ja, sperren" })) block.mutate({ messageId: selected.id, note: `Nach KI-Hinweis gesperrt: ${REPLY_KIND_LABEL[selectedAi.kind]} (${selectedAi.confidence} %)` }); }}>Sperren</button><button type="button" className="inbox-note-button" disabled={resolveCheck.isPending} onClick={() => resolveCheck.mutate({ id: selected.id })}>Ist in Ordnung</button></span> : null}</span> : null}
              {selected.blocked ? <span className="inbox-note is-blocked"><Ban className="h-3.5 w-3.5" aria-hidden="true" /> Absender gesperrt – steht auf der Sperrliste, bekommt keine Kampagnen-E-Mails mehr.</span> : selected.optOut ? <span className="inbox-note is-optout"><Ban className="h-3.5 w-3.5" aria-hidden="true" /> Abmeldung erkannt – Adresse steht auf der Sperrliste (Abmeldungen), laufende Serien gestoppt.</span> : selected.suppressed ? <span className="inbox-note is-blocked"><Ban className="h-3.5 w-3.5" aria-hidden="true" /> Adresse steht auf der Sperrliste – bekommt keine Kampagnen-E-Mails.</span> : null}
            </div>
            <div className="inbox-read-actions">
              {!selected.blocked && <Button size="sm" className="flux-button" title={selected.lead && selected.lead.inPipeline !== false ? `Steht schon in der Pipeline${selected.lead.pipelineName ? ` „${selected.lead.pipelineName}“` : ""} (${selected.lead.stageName ?? stageLabel(selected.lead.stage, stagesList)}) – hier Pipeline, Stufe und Vertriebler ändern` : "Kontakt als Lead in die Vertriebspipeline aufnehmen – Stufe schlägt die KI nach der Antwort vor"} onClick={openLeadForm}><UserPlus /> In Vertriebspipeline anlegen</Button>}
              <Button size="sm" variant="outline" onClick={focusReply}><Reply /> Antworten</Button>
              {selected.blocked ? <Button size="sm" variant="outline" disabled={unblock.isPending} onClick={() => unblock.mutate({ messageId: selected.id })}><ShieldCheck /> Entsperren</Button> : <Button size="sm" variant="outline" className="inbox-block" title="Absender auf die Sperrliste setzen (keine E-Mails mehr) und seine Nachrichten nach „Gesperrt“ verschieben" disabled={block.isPending} onClick={async () => { if (await confirmAction(`${selected.fromEmail} sperren? Die Adresse kommt auf die Sperrliste (keine Kampagnen-E-Mails mehr, laufende Serien stoppen) und alle Nachrichten dieses Absenders wandern nach „Gesperrt“.`, { danger: true, confirmLabel: "Ja, sperren" })) block.mutate({ messageId: selected.id }); }}><Ban /> Sperren</Button>}
              <Button size="sm" variant="ghost" className="inbox-archive" onClick={() => archive.mutate({ id: selected.id, archived: !selected.archived })}>{selected.archived ? <><ArchiveRestore /> Zurückholen</> : <><Archive /> Archivieren</>}</Button>
              <Button size="sm" variant="ghost" className="inbox-delete" disabled={removeMessage.isPending} title="E-Mail endgültig löschen – sie wird auch beim nächsten Abholen nicht wieder geladen" onClick={async () => { if (await confirmAction("Diese E-Mail endgültig löschen? Sie wird auch beim nächsten Abholen aus dem Postfach nicht wieder geladen. Der Kontakt und die Sperrliste bleiben unverändert.", { danger: true })) removeMessage.mutate({ ids: [selected.id] }); }}><Trash2 /> Löschen</Button>
            </div>
          </header>
          <div className="inbox-read-scroll">
          {leadForm && <div className="inbox-lead-form">
            <div className="inbox-lead-form-head"><strong>{selected.lead && selected.lead.inPipeline !== false ? `In der Vertriebspipeline einordnen – steht schon in „${selected.lead.pipelineName ?? (selected.lead.platform === "kaltakquise" ? "Kaltakquise" : selected.lead.platform === "email" ? "E-Mail-Kampagne" : "Meta Ads")}“ (${selected.lead.stageName ?? stageLabel(selected.lead.stage, stagesList)})` : "In Vertriebspipeline anlegen"}</strong><button type="button" aria-label="Schließen" onClick={() => setLeadForm(null)}><X className="h-4 w-4" /></button></div>
            <div className="dashboard-segments inbox-lead-pipelines"><button type="button" className={leadForm.pipeline === "ads" ? "active" : ""} onClick={() => setLeadForm({ ...leadForm, pipeline: "ads" })}>Meta-Ads-Pipeline</button><button type="button" className={leadForm.pipeline === "kaltakquise" ? "active" : ""} onClick={() => setLeadForm({ ...leadForm, pipeline: "kaltakquise" })}>Kaltakquise-Pipeline</button><button type="button" className={leadForm.pipeline === "email" ? "active" : ""} onClick={() => setLeadForm({ ...leadForm, pipeline: "email" })}>E-Mail-Pipeline</button></div>
            <div className="inbox-lead-fields">
              <label className="text-xs text-slate-400">Stufe<select className={selectClass} value={leadForm.stage} onChange={(event) => setLeadForm({ ...leadForm, stage: event.target.value })}>{stagesList.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}</select><span className={`inbox-lead-suggest ${selected.ai?.kind === "interessiert" ? "is-interest" : ""}`}>{keepsCurrent(selected.ai?.kind === "interessiert", selected.lead?.stage) ? <>Bleibt in <strong>{stageLabel(selected.lead!.stage, stagesList)}</strong> – schon weiter als der Vorschlag „{stageLabel(suggestedStage(selected.ai?.kind === "interessiert"), stagesList)}“{selected.ai?.kind === "interessiert" ? " (die Antwort zeigt Interesse)" : ""}</> : selected.ai?.kind === "interessiert" ? <>Vorschlag der KI: <strong>{stageLabel(suggestedStage(true), stagesList)}</strong> – die Antwort zeigt Interesse</> : selected.ai ? <>Vorschlag: <strong>{stageLabel(suggestedStage(false), stagesList)}</strong> – KI: {REPLY_KIND_LABEL[selected.ai.kind as ReplyKind] ?? selected.ai.kind}, kein Interesse erkannt</> : <>Vorschlag: <strong>{stageLabel(suggestedStage(false), stagesList)}</strong></>}</span></label>
              <label className="text-xs text-slate-400">Vertriebler<select className={selectClass} value={leadForm.ownerUserId} onChange={(event) => setLeadForm({ ...leadForm, ownerUserId: event.target.value })}><option value="">– offen –</option>{(owners.data ?? []).map((owner) => <option key={owner.userId} value={owner.userId}>{owner.name}</option>)}</select></label>
              {!selected.lead && <>
                <label className="text-xs text-slate-400">Vorname<Input className="mt-1" placeholder="Vorname" value={leadForm.firstName} onChange={(event) => setLeadForm({ ...leadForm, firstName: event.target.value })} /></label>
                <label className="text-xs text-slate-400">Nachname<Input className="mt-1" placeholder="Nachname" value={leadForm.lastName} onChange={(event) => setLeadForm({ ...leadForm, lastName: event.target.value })} /></label>
                <label className="text-xs text-slate-400">Firma<Input className="mt-1" placeholder="Firma" value={leadForm.company} onChange={(event) => setLeadForm({ ...leadForm, company: event.target.value })} /></label>
                <label className="text-xs text-slate-400">Telefon{selected.phoneHint && leadForm.phone === selected.phoneHint ? <span className="text-emerald-300"> – aus der E-Mail erkannt</span> : null}<Input className="mt-1" placeholder="Telefon (für den Dialer)" value={leadForm.phone} onChange={(event) => setLeadForm({ ...leadForm, phone: event.target.value })} /></label>
                <label className="text-xs text-slate-400 inbox-lead-wide">Kategorie<select className={selectClass} value={leadForm.categoryId} onChange={(event) => setLeadForm({ ...leadForm, categoryId: event.target.value })}><option value="">{(() => { const name = (selected as { campaignCategoryName?: string | null }).campaignCategoryName; return name ? leadForm.pipeline === "email" && isCombinedEnergyCategory(name) ? "wie die Kampagne (Photovoltaik oder Wärmepumpe – passend zur Firma)" : `wie die Kampagne (${name})` : "erste aktive"; })()}</option>{(categories.data ?? []).filter((category) => !(leadForm.pipeline === "email" && isCombinedEnergyCategory(category.name) && String(category.id) !== leadForm.categoryId)).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
              </>}
              {selected.lead && !selected.lead.phone && <label className="text-xs text-slate-400 inbox-lead-wide">Telefon nachtragen – damit der Dialer in der Pipeline nutzbar ist{selected.phoneHint && leadForm.phone === selected.phoneHint ? <span className="text-emerald-300"> – aus der E-Mail erkannt</span> : null}<Input className="mt-1" placeholder="Telefon" value={leadForm.phone} onChange={(event) => setLeadForm({ ...leadForm, phone: event.target.value })} /></label>}
            </div>
            <div className="inbox-lead-form-actions"><Button className="flux-button" disabled={createLead.isPending} onClick={() => createLead.mutate({ messageId: selected.id, pipeline: leadForm.pipeline, stage: leadForm.stage, ownerUserId: leadForm.ownerUserId ? Number(leadForm.ownerUserId) : null, categoryId: leadForm.categoryId ? Number(leadForm.categoryId) : null, firstName: leadForm.firstName || null, lastName: leadForm.lastName || null, company: leadForm.company || null, phone: leadForm.phone || null })}>{selected.lead && selected.lead.inPipeline !== false ? "Einordnen" : "In Vertriebspipeline anlegen"}</Button><Button variant="ghost" onClick={() => setLeadForm(null)}>Abbrechen</Button></div>
          </div>}
          <SentThread items={(selected as { sentBefore?: PriorMail[] }).sentBefore ?? []} to={selected.fromEmail} />
          {((selected as { sentBefore?: PriorMail[] }).sentBefore ?? []).length > 0 && <div className="thread-mail is-reply"><div className="thread-mail-head"><span className={`inbox-avatar av-${hueOf(selected.fromEmail)} thread-avatar`} aria-hidden="true">{initialsOf(selected.fromName, selected.fromEmail)}</span><div className="thread-mail-lines"><span className="thread-line"><em>Von</em><strong>{selected.fromName || selected.fromEmail}</strong>{selected.fromName ? <small>{selected.fromEmail}</small> : null}</span><span className="thread-line"><em>An</em><span>uns</span><small>Antwort</small></span></div><time dateTime={new Date(selected.receivedAt).toISOString()}>{stamp(selected.receivedAt)}</time></div></div>}
          <pre className="inbox-body">{selected.bodyText || "(kein Text)"}</pre>
          </div>
          <footer className="inbox-compose">
            <div className="inbox-compose-head"><Reply className="h-4 w-4" aria-hidden="true" /><span>Antwort an <strong>{selected.fromName || selected.fromEmail}</strong></span><small>{selected.fromEmail}</small></div>
            <div className={`inbox-ai-brief ${dictation.listening ? "is-listening" : ""}`} title="Sag der KI kurz, was du antworten willst – sie schreibt daraus die E-Mail ins Antwortfeld. Gesendet wird erst, wenn du selbst auf „Senden“ klickst.">
              <Sparkles className="h-4 w-4 inbox-ai-brief-icon" aria-hidden="true" />
              <input className="inbox-ai-brief-input" aria-label="Was willst du antworten? Die KI schreibt daraus die E-Mail" placeholder={dictation.listening === "fenster" ? "Sprich im kleinen Fenster – der Text landet hier …" : dictation.listening ? "Sprich jetzt … (Stopp mit dem Mikrofon)" : "Was willst du antworten? Kurz tippen oder einsprechen – z. B. „Termin nächste Woche anbieten, Dienstag oder Donnerstag“"} value={brief} onChange={(event) => setBrief(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); writeWithAi(); } }} />
              <button type="button" className={`note-mic inbox-ai-mic ${dictation.listening ? "active" : ""}`} aria-pressed={Boolean(dictation.listening)} title={dictation.supported ? (dictation.listening ? "Aufnahme beenden" : "Einsprechen (Mikrofon)") : "Spracheingabe braucht Chrome, Edge oder Safari"} onClick={() => { void dictation.toggle(); }}>{dictation.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</button>
              <Button size="sm" variant="outline" className="inbox-ai-write" disabled={!brief.trim() || suggest.isPending} onClick={writeWithAi}><Sparkles /> {suggest.isPending ? "KI schreibt …" : replyText.trim() ? "Entwurf überarbeiten" : "E-Mail schreiben lassen"}</Button>
            </div>
            <textarea ref={replyRef} className="inbox-compose-text" rows={4} placeholder="Antwort schreiben – oder oben der KI sagen, was du antworten willst …" value={replyText} onChange={(event) => setReplyText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) sendReply(); }} />
            {files.length > 0 && <ul className="inbox-attachments">{files.map((file) => <li key={`${file.name}-${file.size}`}><Paperclip className="h-3.5 w-3.5" aria-hidden="true" /><span>{file.name}</span><small>{formatBytes(file.size)}</small><button type="button" aria-label={`${file.name} entfernen`} onClick={() => setFiles(files.filter((item) => item !== file))}><X className="h-3.5 w-3.5" /></button></li>)}</ul>}
            <div className="inbox-compose-actions"><small>Strg + Enter sendet · Signatur aus den E-Mail-Einstellungen wird angehängt</small><div className="flex items-center gap-2"><input ref={fileRef} type="file" multiple className="hidden" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} /><Button size="sm" variant="outline" type="button" title={`Dateien anhängen (max. ${ATTACHMENT_LIMITS.maxFiles}, je ${Math.round(ATTACHMENT_LIMITS.maxFileBytes / 1024 / 1024)} MB)`} onClick={() => fileRef.current?.click()}><Paperclip /> Anhang</Button><Button size="sm" className="flux-button" disabled={!replyText.trim() || reply.isPending} onClick={sendReply}><Reply /> {reply.isPending ? "Wird gesendet …" : "Senden"}</Button></div></div>
          </footer>
        </>}
      </section>
    </div>
  </div>;
}
export const InboxIcon = Mail;

/**
 * Ordner „Gesendet“: alles, was wir per E-Mail herausgeschickt haben – Kampagnen-Mails aus den Serien,
 * Antworten aus dem Posteingang und Einzel-E-Mails aus einer Karte. Filter: Art, Reaktion, Kampagne, Zeitraum, Suche.
 * Je Mail steht, an wen sie ging (Kontakt verlinkt) und was danach passiert ist: geöffnet, geklickt, geantwortet – mit Uhrzeit.
 * Klick auf die Zeile zeigt die E-Mail so, wie sie rausging.
 */
const whenShort = (value: Date | string) => { const date = new Date(value); const today = new Date(); const sameDay = date.toDateString() === today.toDateString(); return sameDay ? `heute ${date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : date.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const REACTION_FILTERS: SentReaction[] = ["geoeffnet", "geklickt", "geantwortet", "ohne", "bounce", "abgemeldet"];

/** Gesendete E-Mails – im Posteingang alle, in einer Kampagne (fixedCampaignId) nur deren E-Mails, jede mit dem Text, der wirklich rausging. */
export function SentMessages({ onOpenLead, fixedCampaignId }: { onOpenLead?: (publicId: string) => void; fixedCampaignId?: number | null }) {
  const fixed = typeof fixedCampaignId === "number" && fixedCampaignId > 0;
  const [kind, setKind] = useState<"alle" | "kampagne" | "antwort" | "einzel">(fixed ? "kampagne" : "alle");
  const [reaction, setReaction] = useState<SentReaction | null>(null);
  const [delivery, setDelivery] = useState<DeliveryGroup | null>(null); // Zustellung: zugestellt, verzögert, nicht angekommen, ohne Meldung
  const [campaignIdState, setCampaignId] = useState<number | null>(null); const campaignId = fixed ? fixedCampaignId! : campaignIdState;
  const [period, setPeriod] = useState<"alle" | "heute" | "gestern" | "7tage" | "30tage" | "tag" | "eigener">("alle");
  const [dayText, setDayText] = useState(""); // v495: „Einzelner Tag“
  const [fromText, setFromText] = useState(""); const [toText, setToText] = useState(""); // eigener Zeitraum: Datum + Uhrzeit
  const [timeFrom, setTimeFrom] = useState(""); const [timeTo, setTimeTo] = useState(""); // Uhrzeit an jedem Tag, z. B. 09:00–11:30
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null); // Vorschau einer gesendeten E-Mail
  const [sparteFilter, setSparteFilter] = useState<string | null>(null); // nach Leadsparte/Lead-Kategorie der Kampagne trennen
  const range = useMemo(() => { const now = new Date(); const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset); const parse = (text: string, plusMinute = false) => { if (!text) return null; const value = new Date(text); return Number.isNaN(value.getTime()) ? null : new Date(value.getTime() + (plusMinute ? 60_000 : 0)); };
    return period === "heute" ? { from: day(0), to: null } : period === "gestern" ? { from: day(-1), to: day(0) } : period === "7tage" ? { from: day(-6), to: null } : period === "30tage" ? { from: day(-29), to: null } : period === "tag" ? (() => { const start = /^\d{4}-\d{2}-\d{2}$/.test(dayText) ? new Date(`${dayText}T00:00:00`) : null; return start ? { from: start, to: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1) } : { from: null, to: null }; })() : period === "eigener" ? { from: parse(fromText), to: parse(toText, true) } : { from: null, to: null }; }, [period, fromText, toText, dayText]);
  const timeOk = (value: string) => /^\d{2}:\d{2}$/.test(value);
  const sent = trpc.leadops.listSent.useQuery({ kind: kind === "alle" ? null : kind, reaction, delivery, campaignId, search: search.trim() || null, from: range.from, to: range.to, timeFrom: timeOk(timeFrom) ? timeFrom : null, timeTo: timeOk(timeTo) ? timeTo : null }, { retry: false });
  const allItems = sent.data?.items ?? [];
  type SparteInfo = { sparte: string; categoryId: number | null; categoryName: string | null } | null;
  const sparteKey = (item: { sparte?: SparteInfo }) => item.sparte?.categoryName ?? item.sparte?.sparte ?? null;
  const sentCategories = trpc.leadops.listCategories.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const emojiFor = (key: string) => { const row = (sentCategories.data ?? []).find((category) => category.name === key); return row ? categoryEmoji(row) : resolveSparte(key)?.key === "pv-wp" ? "☀️♨️" : suggestCategoryEmoji(key); }; // Emoji der Lead-Kategorie, sonst passend zum Namen
  const sparten = useMemo(() => { const map = new Map<string, number>(); for (const item of allItems) { const key = sparteKey(item as { sparte?: SparteInfo }); if (key) map.set(key, (map.get(key) ?? 0) + 1); } return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de")); }, [allItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = sparteFilter ? allItems.filter((item) => sparteKey(item as { sparte?: SparteInfo }) === sparteFilter) : allItems;
  const filtered = period !== "alle" || timeOk(timeFrom) || timeOk(timeTo) || Boolean(sparteFilter);
  const resetWhen = () => { setPeriod("alle"); setFromText(""); setToText(""); setDayText(""); setTimeFrom(""); setTimeTo(""); };
  // Satz über dem Ergebnis, z. B. „37 E-Mails gingen raus – heute zwischen 09:00 und 11:30 Uhr.“
  const whenSentence = (() => {
    if (!filtered || !sent.data) return null;
    const day = (value: Date) => value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
    const clock = (value: Date) => value.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    const start = range.from; const until = range.to && period === "eigener" ? new Date(range.to.getTime() - 60_000) : range.to; // „bis“ zählt im eigenen Zeitraum mit
    const sameDay = Boolean(period === "eigener" && start && until && start.toDateString() === until.toDateString()); const singleDay = period === "heute" || period === "gestern" || period === "tag";
    const periodText = period === "heute" ? "heute" : period === "gestern" ? "gestern" : period === "tag" ? (start ? `am ${day(start)}` : "") : period === "7tage" ? "in den letzten 7 Tagen" : period === "30tage" ? "in den letzten 30 Tagen"
      : period !== "eigener" ? "" : sameDay && start && until ? `am ${day(start)} von ${clock(start)} bis ${clock(until)} Uhr`
      : start && until ? `vom ${day(start)}, ${clock(start)} Uhr bis ${day(until)}, ${clock(until)} Uhr` : start ? `ab ${day(start)}, ${clock(start)} Uhr` : until ? `bis ${day(until)}, ${clock(until)} Uhr` : "";
    const a = timeOk(timeFrom) ? timeFrom : null; const b = timeOk(timeTo) ? timeTo : null;
    const between = a && b ? `zwischen ${a} und ${b} Uhr` : a ? `ab ${a} Uhr` : b ? `bis ${b} Uhr` : "";
    const timeText = !between ? "" : singleDay ? between : sameDay ? `nur ${between}` : `jeweils ${between}`;
    const detail = [periodText, timeText].filter(Boolean).join(singleDay ? " " : ", ");
    const base = kind === "alle" ? sent.data.counts.alle : sent.data.counts[kind]; const total = sent.data.total;
    const head = `${sent.data.capped ? "Mindestens " : ""}${base === 0 ? "Keine E-Mail" : base === 1 ? "1 E-Mail" : `${base} E-Mails`} ${base <= 1 ? "ging" : "gingen"} raus`;
    const tail = items.length < total ? `In der Liste: die neuesten ${items.length} von ${total}.` : total !== base ? `In der Liste: ${total} (passend zu Reaktion bzw. Suche).` : "";
    return { head, detail, tail };
  })();
  const choosePeriod = (value: typeof period) => {
    if (value === "tag" && !dayText) { const now = new Date(); const pad = (n: number) => String(n).padStart(2, "0"); setDayText(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`); } // v495: startet mit heute
    if (value === "eigener" && !fromText && !toText) { // eigener Zeitraum startet mit dem bisher gezeigten Zeitraum, sonst mit den letzten 7 Tagen
      const now = new Date(); const pad = (n: number) => String(n).padStart(2, "0"); const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      setFromText(local(range.from ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))); setToText(local(range.to ? new Date(range.to.getTime() - 60_000) : now));
    }
    setPeriod(value);
  };
  const label: Record<string, string> = { kampagne: "Kampagne", antwort: "Antwort", einzel: "Einzel-E-Mail" };
  const openLead = (publicId: string) => { if (onOpenLead) onOpenLead(publicId); else window.location.assign(`/?page=Vertriebspipeline&lead=${publicId}`); };
  return <div className="inbox-sent">
    <div className="inbox-sent-filters">
      {!fixed && <div className="dashboard-segments">{([["alle", `Alle${sent.data ? ` (${sent.data.counts.alle})` : ""}`], ["kampagne", `Kampagnen${sent.data ? ` (${sent.data.counts.kampagne})` : ""}`], ["antwort", `Antworten${sent.data ? ` (${sent.data.counts.antwort})` : ""}`], ["einzel", `Einzeln${sent.data ? ` (${sent.data.counts.einzel})` : ""}`]] as const).map(([key, text]) => <button key={key} type="button" className={kind === key ? "active" : ""} onClick={() => setKind(key)}>{text}</button>)}</div>}
      {!fixed && <select className="lead-action-select" aria-label="Kampagne" value={campaignId ?? ""} onChange={(event) => setCampaignId(event.target.value ? Number(event.target.value) : null)}><option value="">Alle Kampagnen</option>{(sent.data?.campaigns ?? []).map((item) => <option key={item.id} value={item.id}>{campaignOptionText((item as { tag?: { label: string; emoji: string } | null }).tag, item.name)} ({item.count})</option>)}</select>}
      {!fixed && sparten.length > 0 && <select className="lead-action-select" aria-label="Lead-Kategorie" title="Nur E-Mails aus Kampagnen dieser Lead-Kategorie" value={sparteFilter ?? ""} onChange={(event) => setSparteFilter(event.target.value || null)}><option value="">Alle Kategorien</option>{sparten.map(([key, count]) => <option key={key} value={key}>{emojiFor(key)} {key} ({count})</option>)}</select>}
      <select className="lead-action-select" aria-label="Zeitraum" value={period} onChange={(event) => choosePeriod(event.target.value as typeof period)}><option value="alle">Gesamter Zeitraum</option><option value="heute">Heute</option><option value="gestern">Gestern</option><option value="7tage">Letzte 7 Tage</option><option value="30tage">Letzte 30 Tage</option><option value="tag">Einzelner Tag …</option><option value="eigener">Erstellt zwischen (Datum + Uhrzeit) …</option></select>
      <input className="inbox-search" placeholder="Suchen: Adresse, Betreff, Kampagne" value={search} onChange={(event) => setSearch(event.target.value)} />
    </div>
    <div className="inbox-sent-when">
      {period === "tag" && <label><span>Tag</span><input type="date" aria-label="Gesendet am (einzelner Tag)" value={dayText} onChange={(event) => setDayText(event.target.value)} /></label>}
      {period === "eigener" && <><label><span>Von</span><input type="datetime-local" aria-label="Gesendet ab (Datum und Uhrzeit)" value={fromText} max={toText || undefined} onChange={(event) => setFromText(event.target.value)} /></label><label><span>Bis</span><input type="datetime-local" aria-label="Gesendet bis (Datum und Uhrzeit)" value={toText} min={fromText || undefined} onChange={(event) => setToText(event.target.value)} /></label></>}
      <div className="inbox-sent-time" role="group" aria-label="Uhrzeit, an jedem Tag" title="Nur E-Mails, die zu dieser Uhrzeit rausgingen – an jedem Tag des Zeitraums, z. B. 09:00 bis 11:30"><span>Uhrzeit</span><input type="time" value={timeFrom} onChange={(event) => setTimeFrom(event.target.value)} aria-label="Uhrzeit von" /><em>bis</em><input type="time" value={timeTo} onChange={(event) => setTimeTo(event.target.value)} aria-label="Uhrzeit bis" /></div>
      <span className="inbox-sent-quick">{[["08:00", "12:00", "Vormittags 8–12 Uhr"], ["13:00", "16:30", "Nachmittags 13–16:30 Uhr"]].map(([a, b, text]) => <button key={text} type="button" className={timeFrom === a && timeTo === b ? "is-on" : ""} onClick={() => { if (timeFrom === a && timeTo === b) { setTimeFrom(""); setTimeTo(""); } else { setTimeFrom(a); setTimeTo(b); } }}>{text}</button>)}</span>
    </div>
    {whenSentence && <p className="inbox-sent-range" aria-live="polite"><span><strong>{whenSentence.head}</strong>{whenSentence.detail ? ` – ${whenSentence.detail}` : ""}.</span>{whenSentence.tail ? <span>{whenSentence.tail}</span> : null}<button type="button" onClick={resetWhen}>Zeitfilter zurücksetzen</button></p>}
    {sent.data?.origins && (sent.data.origins.ki + sent.data.origins.hand + sent.data.origins.vorlage + sent.data.origins["entwurf-vorlage"]) > 0 && <div className={`inbox-sent-origins ${sent.data.origins.vorlage + sent.data.origins["entwurf-vorlage"] ? "has-template" : ""}`}><strong>Was rausging:</strong><span className="is-ki">{sent.data.origins.ki} mit KI-Text</span>{sent.data.origins.hand ? <span className="is-ki">{sent.data.origins.hand} eigener Text</span> : null}{sent.data.origins["entwurf-vorlage"] ? <span className="is-tpl">{sent.data.origins["entwurf-vorlage"]} Ersatz aus Vorlage</span> : null}{sent.data.origins.vorlage ? <span className="is-tpl">{sent.data.origins.vorlage} mit Vorlage</span> : null}<small>Klick auf eine E-Mail zeigt den Text, der wirklich verschickt wurde.</small></div>}
    {(() => { const counts = (sent.data as { deliveries?: Record<DeliveryGroup, number> } | undefined)?.deliveries; if (!counts || counts.zugestellt + counts.verzoegert + counts.probleme === 0) return null; return <div className="inbox-sent-reactions is-delivery" role="group" aria-label="Nach Zustellung filtern" title="Zustellung laut Versanddienst: „Gesendet“ heißt übergeben – hier steht, ob die E-Mail wirklich ankam"><span>Zustellung:</span>{(["zugestellt", "verzoegert", "probleme", "offen"] as const).filter((key) => counts[key] > 0 || delivery === key).map((key) => <button key={key} type="button" className={`inbox-reaction-chip is-delivery-${key} ${delivery === key ? "is-active" : ""}`} onClick={() => setDelivery(delivery === key ? null : key)}>{DELIVERY_GROUP_LABEL[key]} {counts[key]}</button>)}{delivery && <button type="button" className="inbox-reaction-reset" onClick={() => setDelivery(null)}>alle</button>}</div>; })()}
    <div className="inbox-sent-reactions" role="group" aria-label="Nach Reaktion filtern"><span>Reaktion:</span>{REACTION_FILTERS.map((key) => <button key={key} type="button" className={`inbox-reaction-chip is-${key} ${reaction === key ? "is-active" : ""}`} onClick={() => setReaction(reaction === key ? null : key)}>{REACTION_LABEL[key]}{sent.data ? ` ${sent.data.reactions[key]}` : ""}</button>)}{reaction && <button type="button" className="inbox-reaction-reset" onClick={() => setReaction(null)}>alle</button>}</div>
    {sent.isLoading ? <p className="py-10 text-center text-sm text-slate-500">Wird geladen …</p>
      : !items.length ? <p className="py-10 text-center text-sm text-slate-500">Noch nichts gesendet{search || campaignId || kind !== "alle" || filtered || reaction ? " – oder keine Treffer für diese Filter" : ""}.</p>
      : <ul className="inbox-sent-list">{items.map((item) => <li key={item.id} className={`inbox-sent-row ${openId === item.id ? "is-open" : ""}`} role="button" tabIndex={0} title="Klick zeigt die E-Mail, wie sie rausging" onClick={() => setOpenId(openId === item.id ? null : item.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpenId(openId === item.id ? null : item.id); } }}>
          <div className="inbox-sent-main">
            <strong>{item.subject}</strong>
            <small>an {item.lead ? <button type="button" className="inbox-sent-contact" title="Kontakt öffnen" onClick={(event) => { event.stopPropagation(); openLead(item.lead!.publicId); }}>{item.lead.name}</button> : item.name ? <span>{item.name}</span> : null}{item.lead || item.name ? " · " : ""}{item.to}{item.campaignName ? ` · ${item.campaignName}` : ""}{item.sender ? ` · von ${item.sender}` : ""}{sparteKey(item as { sparte?: SparteInfo }) ? <span className="inbox-sent-sparte" title="Lead-Kategorie der Kampagne"><span aria-hidden="true">{emojiFor(sparteKey(item as { sparte?: SparteInfo })!)}</span> {sparteKey(item as { sparte?: SparteInfo })}</span> : null}</small>
            {item.kind !== "kampagne" && item.preview ? <p className="inbox-sent-preview">{item.preview}</p> : null}
            {(item as { attachments?: Array<{ filename: string; size: number }> }).attachments?.length ? <div className="inbox-sent-track">{(item as { attachments: Array<{ filename: string; size: number }> }).attachments.map((file) => <i key={file.filename} className="inbox-track-step is-done" title={formatBytes(file.size)}>📎 {file.filename}</i>)}</div> : null}
            {item.tracking && <div className="inbox-sent-track" aria-label="Was mit dieser E-Mail passiert ist">
              {(() => { const delivery = (item as { delivery?: { status: string; note: string | null; at: Date | string | null } | null }).delivery; if (!delivery) return null; const bad: Record<string, string> = { unzustellbar: "Unzustellbar", blockiert: "Blockiert", spam: "Als Spam gemeldet", fehler: "Fehler beim Versanddienst" }; return delivery.status === "zugestellt" ? <i className="inbox-track-step is-delivered" title="Der Versanddienst hat die E-Mail beim Empfänger abgeliefert">Zugestellt{delivery.at ? ` ${whenShort(delivery.at)}` : ""}</i> : delivery.status === "verzoegert" ? <i className="inbox-track-step is-wait" title={delivery.note ?? "Der Empfänger-Server hat die E-Mail vorerst nicht angenommen – der Versanddienst versucht es weiter"}>Zustellung verzögert</i> : <i className="inbox-track-step is-bad" title={delivery.note ?? undefined}>Nicht angekommen: {bad[delivery.status] ?? delivery.status}</i>; })()}
              <i className={`inbox-track-step ${item.tracking.openedAt ? "is-done" : ""}`}>{item.tracking.openedAt ? `Geöffnet ${whenShort(item.tracking.openedAt)}` : "Nicht geöffnet"}</i>
              <i className={`inbox-track-step ${item.tracking.clickedAt ? "is-done" : ""}`}>{item.tracking.clickedAt ? `Geklickt ${whenShort(item.tracking.clickedAt)}` : "Kein Klick"}</i>
              <i className={`inbox-track-step ${item.tracking.repliedAt ? "is-done is-reply" : ""}`}>{item.tracking.repliedAt ? `Geantwortet ${whenShort(item.tracking.repliedAt)}` : "Keine Antwort"}</i>
              {item.tracking.bouncedAt && <i className="inbox-track-step is-bad">Unzustellbar {whenShort(item.tracking.bouncedAt)}</i>}
              {item.tracking.unsubscribedAt && <i className="inbox-track-step is-bad">Abgemeldet {whenShort(item.tracking.unsubscribedAt)}</i>}
            </div>}
          </div>
          <div className="inbox-sent-meta">
            <i className={`inbox-tag is-${item.kind}`}>{label[item.kind] ?? item.kind}</i>
            {item.origin ? <i className={`inbox-tag is-src-${item.origin.source}`} title={item.origin.source === "ki" ? "Ging mit einem persönlichen KI-Text raus" : item.origin.source === "hand" ? "Ging mit deinem selbst geschriebenen bzw. geänderten Text raus" : item.origin.source === "vorlage" ? "Ging mit der Vorlage des Schritts raus – ohne KI-Text" : "Ersatz-Entwurf aus der Vorlage – die KI hatte hier nicht geschrieben"}>{SENT_SOURCE_LABEL[item.origin.source]}</i> : null}
            {item.tracking ? <i className={`inbox-tag inbox-reaction is-${item.tracking.reaction}`}>{REACTION_LABEL[item.tracking.reaction]}</i> : null}
            {item.status !== "gesendet" ? <i className="inbox-tag is-blocked">{item.status}</i> : null}
            <time>{new Date(item.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</time>
          </div>
          {openId === item.id && <div className="inbox-sent-preview-wrap" onClick={(event) => event.stopPropagation()}><SentMailPreview id={item.id} onClose={() => setOpenId(null)} /></div>}
        </li>)}</ul>}
  </div>;
}

/**
 * Gesendete E-Mails an einen Kontakt (Reiter „Kontakte“, Zahl bei „Mails“): wann sie rausging (Datum + Uhrzeit), Betreff,
 * Kampagne und was danach passiert ist. Klick zeigt die E-Mail genau so, wie sie verschickt wurde.
 */
export function ContactSentMails({ leadId, email }: { leadId: number; email: string | null }) {
  const sent = trpc.leadops.listSent.useQuery({ leadId, email: email || null, limit: 100 }, { retry: false });
  const [openId, setOpenId] = useState<string | null>(null);
  if (sent.isLoading) return <p className="contact-sent-empty">Wird geladen …</p>;
  if (sent.error) return <p className="contact-sent-empty">{sent.error.message}</p>;
  const items = sent.data?.items ?? [];
  if (!items.length) return <p className="contact-sent-empty">An diesen Kontakt ging noch keine E-Mail raus.</p>;
  const kindLabel: Record<string, string> = { kampagne: "Kampagne", antwort: "Antwort", einzel: "Einzel-E-Mail" };
  const reactionAt = (tracking: { reaction: SentReaction; openedAt: Date | string | null; clickedAt: Date | string | null; repliedAt: Date | string | null; bouncedAt: Date | string | null; unsubscribedAt: Date | string | null }) => tracking.reaction === "geantwortet" ? tracking.repliedAt : tracking.reaction === "geklickt" ? tracking.clickedAt : tracking.reaction === "geoeffnet" ? tracking.openedAt : tracking.reaction === "bounce" ? tracking.bouncedAt : tracking.reaction === "abgemeldet" ? tracking.unsubscribedAt : null;
  return <div className="contact-sent">
    <p className="contact-sent-head">{items.length === 1 ? "1 E-Mail" : `${items.length} E-Mails`} an diesen Kontakt, neueste zuerst. Klick zeigt die E-Mail so, wie sie rausging.</p>
    <ul>{items.map((item) => { const at = item.tracking ? reactionAt(item.tracking) : null; return <li key={item.id} className={openId === item.id ? "is-open" : ""}>
      <button type="button" className="contact-sent-row" aria-expanded={openId === item.id} onClick={() => setOpenId(openId === item.id ? null : item.id)}>
        <time>{new Date(item.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} Uhr</time>
        <strong>{item.subject}</strong>
        <span className="contact-sent-where">{item.campaignName ?? kindLabel[item.kind] ?? item.kind}</span>
        {item.tracking ? <i className={`inbox-tag inbox-reaction is-${item.tracking.reaction}`}>{REACTION_LABEL[item.tracking.reaction]}{at ? ` ${whenShort(at)}` : ""}</i> : <i className="inbox-tag">{kindLabel[item.kind] ?? item.kind}</i>}
      </button>
      {openId === item.id && <SentMailPreview id={item.id} onClose={() => setOpenId(null)} />}
    </li>; })}</ul>
  </div>;
}

type PriorMail = { id: string; step: number; subject: string; at: string | Date; excerpt: string | null; source: string | null; testLeads: number | null; fromName?: string | null; fromEmail?: string | null };
/**
 * Was wir diesem Kontakt davor geschickt haben – direkt über der Antwort: die letzte E-Mail mit Betreff, Datum und Textanfang,
 * ältere eingeklappt; „Ansehen“ zeigt die E-Mail so, wie sie rausging. So weiß man beim Antworten, worauf sich der Kontakt bezieht
 * (z. B. wie viele Test-Leads versprochen wurden).
 */
/**
 * Der Schriftwechsel wie in einem normalen Posteingang: erst unsere E-Mails an den Kontakt (jede komplett, genau so, wie sie
 * rausging – älteste zuerst), danach seine Antwort. Jede unserer E-Mails lässt sich zuklappen.
 */
function SentThread({ items, to }: { items: PriorMail[]; to: string }) {
  if (!items.length) return null;
  const ordered = [...items].sort((a, b) => a.step - b.step);
  return <section className="thread" aria-label="Davor von uns gesendet">
    <div className="thread-head"><Send className="h-3.5 w-3.5" aria-hidden="true" /><strong>Davor von uns gesendet</strong><small>{items.length === 1 ? "1 E-Mail" : `${items.length} E-Mails`} an {to}</small></div>
    {ordered.map((mail) => <ThreadMail key={mail.id} mail={mail} to={to} />)}
  </section>;
}
function ThreadMail({ mail, to }: { mail: PriorMail; to: string }) {
  const [open, setOpen] = useState(false); const [height, setHeight] = useState(360); // zugeklappt, bis man draufklickt – wie im Postfach
  const preview = trpc.leadops.sentMailPreview.useQuery({ id: mail.id }, { retry: false, enabled: open, staleTime: 5 * 60_000 });
  const from = (preview.data as { from?: { name: string | null; email: string | null } | null } | undefined)?.from ?? null;
  const senderName = mail.fromName || from?.name || "Wir"; const senderEmail = mail.fromEmail || from?.email || "";
  return <article className={`thread-mail ${open ? "is-open" : "is-closed"}`}>
    <button type="button" className="thread-mail-head" aria-expanded={open} onClick={() => setOpen((value) => !value)} title={open ? "E-Mail zuklappen" : "E-Mail aufklappen"}>
      <span className="inbox-avatar av-us thread-avatar" aria-hidden="true">{initialsOf(senderName, senderEmail)}</span>
      <div className="thread-mail-lines"><span className="thread-line"><em>Von</em><strong>{senderName}</strong>{senderEmail ? <small>{senderEmail}</small> : null}</span><span className="thread-line"><em>An</em><span>{to}</span>{mail.testLeads ? <small>{mail.testLeads} Test-Leads versprochen</small> : null}</span></div>
      <span className={`rv-kind ${mail.step > 1 ? "is-followup" : "is-first"}`}>{mail.step > 1 ? `Follow-up ${mail.step}` : "Erst-E-Mail"}</span>
      <time dateTime={new Date(mail.at).toISOString()}>{stamp(mail.at)}</time>
      <ChevronDown className="thread-chevron" aria-hidden="true" />
    </button>
    {open ? <div className="thread-mail-body">
      <p className="thread-subject">{mail.subject || "(ohne Betreff)"}</p>
      {preview.isLoading ? <p className="thread-loading">E-Mail wird geladen …</p> : preview.error || !preview.data ? <p className="thread-loading is-error">{preview.error?.message ?? "E-Mail nicht verfügbar."}</p> : <>
        {preview.data.note && <small className={`thread-note ${"source" in preview.data && preview.data.source ? `is-src-${preview.data.source}` : ""}`}>{"source" in preview.data && preview.data.source ? <b>{SENT_SOURCE_LABEL[preview.data.source as SentSource]}: </b> : null}{preview.data.note}</small>}
        <iframe title={`Gesendete E-Mail: ${mail.subject}`} className="thread-frame" style={{ height }} srcDoc={preview.data.html} sandbox="allow-same-origin" onLoad={(event) => { try { const doc = event.currentTarget.contentDocument; const next = Math.max(doc?.body?.scrollHeight ?? 0, doc?.documentElement?.scrollHeight ?? 0); if (next > 40) setHeight(next + 24); } catch { /* fremde Seite – Höhe bleibt */ } }} />
      </>}
    </div> : <p className="thread-collapsed"><strong>{mail.subject || "(ohne Betreff)"}</strong>{mail.excerpt ? <span> – {mail.excerpt.slice(0, 160)}…</span> : null}</p>}
  </article>;
}

/** Vorschau einer gesendeten E-Mail: Kampagnen-Mails werden aus dem Schritt und den Empfängerdaten nachgebaut, Einzel-Mails aus dem gespeicherten Text. */
export function SentMailPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const preview = trpc.leadops.sentMailPreview.useQuery({ id }, { retry: false });
  if (preview.isLoading) return <p className="py-6 text-center text-sm text-slate-500">Vorschau wird geladen …</p>;
  if (preview.error || !preview.data) return <p className="py-6 text-center text-sm text-rose-300">{preview.error?.message ?? "Vorschau nicht möglich."}</p>;
  const mail = preview.data;
  return <div className="sent-preview">
    <div className="sent-preview-head">
      <div><strong>{mail.subject || "(ohne Betreff)"}</strong><small>an {mail.name ? `${mail.name} · ` : ""}{mail.to} · {new Date(mail.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}{mail.campaignName ? ` · ${mail.campaignName}` : ""}</small>{mail.note ? <small className={`sent-preview-note ${"source" in mail && mail.source ? `is-src-${mail.source}` : ""}`}>{"source" in mail && mail.source ? <b>{SENT_SOURCE_LABEL[mail.source as SentSource]}: </b> : null}{mail.note}</small> : null}</div>
      <button type="button" className="text-xs text-violet-200 hover:underline" onClick={onClose}>schließen</button>
    </div>
    <iframe title={`Gesendete E-Mail: ${mail.subject}`} className="sent-preview-frame" srcDoc={mail.html} sandbox="allow-same-origin" />
  </div>;
}

/**
 * Hinweise, damit keine Antwort verloren geht:
 *  - Antworten gehen an eine andere Adresse als das Abhol-Postfach → Warnung mit Weg zur Einstellung.
 *  - Beim Abholen übersprungene Absender (unbekannt) → Liste mit „Übernehmen“: holt die Mails dieses Absenders sofort herein.
 */
function InboxDeliveryNotice({ onImported }: { onImported: () => void }) {
  const settings = trpc.leadops.getMailSettings.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const skipped = trpc.leadops.inboxSkippedSenders.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const utils = trpc.useUtils();
  // Weggeklickt: diese Absender nicht mehr zeigen (neue unbekannte Absender erscheinen wieder); Warnung bis zur nächsten Änderung aus
  const readSet = (key: string) => { try { return new Set<string>(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]); } catch { return new Set<string>(); } };
  const [hidden, setHidden] = useState<Set<string>>(() => readSet("posteingang-uebersprungen-aus"));
  const [warnHidden, setWarnHidden] = useState<string>(() => { try { return localStorage.getItem("posteingang-warnung-aus") ?? ""; } catch { return ""; } });
  const [open, setOpen] = useState(false);
  const take = trpc.leadops.syncInbox.useMutation({ onSuccess: (result, variables) => { toast.success(result.added ? `${result.added} E-Mail${result.added === 1 ? "" : "s"} von ${variables?.allowSenders?.join(", ")} übernommen.` : "Keine neue E-Mail von diesem Absender gefunden."); utils.leadops.inboxSkippedSenders.invalidate(); onImported(); }, onError: (error) => toast.error(error.message) });
  const routing = (settings.data as { replyRouting?: { ok: boolean; note: string | null } } | undefined)?.replyRouting;
  const items = (skipped.data?.items ?? []).filter((item) => !hidden.has(item.email));
  const hide = (emails: string[]) => { const next = new Set([...Array.from(hidden), ...emails]); setHidden(next); try { localStorage.setItem("posteingang-uebersprungen-aus", JSON.stringify(Array.from(next).slice(-500))); } catch { /* egal */ } };
  const showWarn = routing && !routing.ok && routing.note && warnHidden !== routing.note;
  if (!showWarn && !items.length) return null;
  return <div className="inbox-notices">
    {showWarn && <div className="inbox-notice is-warn"><div className="inbox-notice-top"><strong>Antworten kommen evtl. nicht hier an</strong><button type="button" className="inbox-notice-close" aria-label="Hinweis schließen" title="Schließen" onClick={() => { setWarnHidden(routing!.note!); try { localStorage.setItem("posteingang-warnung-aus", routing!.note!); } catch { /* egal */ } }}>✕</button></div><span>{routing!.note} Bitte unter Einstellungen → E-Mail-Versand „Antwort an“ auf das Abhol-Postfach setzen.</span></div>}
    {items.length > 0 && <div className="inbox-notice">
      <div className="inbox-notice-top"><button type="button" className="inbox-notice-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><strong>{items.length} Absender beim Abholen übersprungen</strong><span>{open ? "ausblenden" : "anzeigen"}</span></button><button type="button" className="inbox-notice-close" aria-label="Hinweis schließen" title="Schließen – diese Absender nicht mehr anzeigen" onClick={() => hide(items.map((item) => item.email))}>✕</button></div>
      {open && <><span>Diese Mails kamen von Adressen, die keinem Kontakt gehören. Wenn eine Antwort dabei ist, mit „Übernehmen“ hereinholen.</span>
      <ul>{items.slice(0, 30).map((item) => <li key={item.email}><span className="inbox-notice-who"><b>{item.name || item.email}</b>{item.name ? <small>{item.email}</small> : null}{item.subject ? <small>„{item.subject}“{item.count > 1 ? ` · ${item.count} Mails` : ""}</small> : null}</span><span className="inbox-notice-actions"><button type="button" className="cj-btn" disabled={take.isPending} onClick={() => take.mutate({ allowSenders: [item.email] })}>Übernehmen</button><button type="button" className="inbox-notice-close" aria-label={`${item.email} ausblenden`} title="Ausblenden" onClick={() => hide([item.email])}>✕</button></span></li>)}</ul></>}
    </div>}
  </div>;
}
