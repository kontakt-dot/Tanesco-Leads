import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { BarChart3, BookOpen, CalendarDays, Check, ChevronDown, ExternalLink, Pencil, RefreshCw, Search, Send, Wand2, X } from "lucide-react";
import { dashboardRange, toDateInput, type DashboardPeriod } from "@/lib/dashboardPeriod";
import CategoryMultiSelect, { categorySummary } from "@/components/CategoryMultiSelect";
import RefusalPanel from "@/components/RefusalPanel";
import DownloadMenu, { type DownloadFormat } from "@/components/DownloadMenu";
import { downloadCsv, downloadXlsx } from "@/lib/table-download";
import { problemKindLabel, type ApiExportScope } from "../../../shared/api-error-export";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { BlockContactButton, ContactBlockListButton } from "@/components/ContactBlocks"; // v474: Sperrliste für Leads
import { LEAD_STATUS_LABEL } from "../../../shared/lead-status";
import { editableExtraFields } from "../../../shared/lead-fields";
import type { CorrectionHint } from "../../../shared/api-correction"; // v505
import { API_ERROR_GUIDE, API_ERROR_KIND_LABEL, LEAD_FIELD_LABEL, apiReasonLabel as reasonLabel, emailProblem, phoneProblem, postcodeProblem, postcodeSuggestion, suggestEmail, type ApiErrorKind, type ApiHealthRow, type ApiProblem, type LeadContactField } from "../../../shared/api-errors";

/**
 * v396: Zeitraum wie auf der Leads-Seite – dazu die Lead-Kategorie.
 * v476 (Wunsch vom 10.12.: „Hier steht 19, ich kann die aber nicht bearbeiten – kümmer dich drum, dass es passt“): „" sind jetzt die letzten 30 Tage – genau das,
 * was die Zahl am Menüpunkt zählt (bis v475 hieß „" „Gesamter Zeitraum“ und zählte auch ältere Leads mit). „Gesamter Zeitraum“ ist „all“.
 */
type Period = "" | Exclude<DashboardPeriod, "last_30">;
const PERIODS: Array<[Period, string]> = [["", "Letzte 30 Tage"], ["today", "Heute"], ["yesterday", "Gestern"], ["week", "Diese Woche"], ["last_week", "Letzte Woche"], ["last_two_weeks", "Letzte 2 Wochen"], ["month", "Dieser Monat"], ["last_month", "Letzter Monat"], ["all", "Gesamter Zeitraum"], ["day", "Einzelner Tag …"], ["custom", "Zwischen …"], ["since", "Ab …"], ["before", "Vor …"]]; // v495: „Einzelner Tag …“
const OPEN_PERIODS: Period[] = ["day", "custom", "since", "before"];
/** Laufende Zeiträume reichen bis jetzt – oben offen, damit neue Fehler sofort dazukommen. */
const RUNNING: Period[] = ["today", "week", "month", "since"];
type Filter = "alle" | "daten" | "empfaenger" | "kein_abnehmer";
type RetryResult = { publicId: string; name: string; ok: boolean; result: string; buyerName: string | null; message: string };

const NO_BUYER: ApiErrorKind[] = ["kein_abnehmer", "einrichtung"];
/** Solange noch nichts geladen ist: immer dieselbe leere Liste (eine neue je Zeichnen würde alles, was davon abhängt, jedes Mal neu anstoßen). */
const NO_PROBLEMS: ApiProblem[] = [];
const PAGE = 50;
const groupOf = (kind: ApiErrorKind): Exclude<Filter, "alle"> => (kind === "daten" ? "daten" : NO_BUYER.includes(kind) ? "kein_abnehmer" : "empfaenger");
/**
 * v481 (Wunsch vom 10.12.: „Ich will, dass man die Abgelehnten direkt anklicken kann und zu API-Fehler kommt, damit man sie korrigieren kann“): Ein Klick auf
 * „Abgelehnt“ in der Auslieferungsverteilung des Dashboards öffnet diese Seite mit genau diesen Leads (?abgelehnt=Lead-Nummern) – über den ganzen Zeitraum.
 */
function readPicked(): string[] | null {
  try { const raw = new URLSearchParams(window.location.search).get("abgelehnt"); const ids = raw ? Array.from(new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))).slice(0, 1000) : []; return ids.length ? ids : null; } catch { return null; }
}
const STATUS_LABEL: Record<string, string> = LEAD_STATUS_LABEL; // v416: mit „Dublette“ und „PrePing abgelehnt“

const HEALTH_LABEL: Record<ApiHealthRow["state"], string> = { gut: "Läuft", warnung: "Wackelt", gestoert: "Gestört", unbekannt: "Noch keine Daten" };
const CONTACT_FIELDS: LeadContactField[] = ["salutation", "firstName", "lastName", "phone", "email", "street", "postcode", "city"];
/** „Angaben fehlen“, wenn nichts falsch ist, sondern nur etwas fehlt (E-Mail-Adresse, Anrede …) – sonst der Name der Art (seit v497 dieselbe Regel wie im Download). */
const kindLabel = (problem: ApiProblem) => problemKindLabel(problem);

const stamp = (value: string) => new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
/** „vor 5 Min“, „vor 3 Std“, „gestern“, sonst das Datum – die genaue Zeit steht im Hinweis beim Darüberfahren. */
function ago(value: string | null, now = Date.now()): string {
  if (!value) return "–";
  const minutes = Math.max(0, Math.round((now - new Date(value).getTime()) / 60_000));
  if (minutes < 1) return "gerade eben"; if (minutes < 60) return `vor ${minutes} Min`;
  const hours = Math.round(minutes / 60); if (hours < 24) return `vor ${hours} Std`;
  const days = Math.round(hours / 24); if (days === 1) return "gestern"; if (days < 14) return `vor ${days} Tagen`;
  return new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
}
const count = (value: number, one: string, many: string) => `${value.toLocaleString("de-DE")} ${value === 1 ? one : many}`;

/**
 * API-Fehler: alles, was beim Ausliefern hakt – an einem Ort.
 * Oben der Zustand jeder Schnittstelle („API-Gesundheit“), darunter die Leads, die nicht rausgegangen sind: Grund in einfachen Worten,
 * Lead korrigieren, noch einmal ausliefern oder abhaken.
 */
/** v542: Unter „API Controlling“ ist dies der Reiter „API-Fehler“ – `head` setzt den gemeinsamen Kopf mit den Reitern (die Knöpfe dieser Seite kommen hinein). */
export default function ApiErrorsWorkspace({ head }: { head?: (actions: ReactNode) => ReactNode } = {}) {
  const utils = trpc.useUtils();
  const [picked, setPicked] = useState<string[] | null>(readPicked); const pickedSet = useMemo(() => (picked ? new Set(picked) : null), [picked]);
  const [period, setPeriod] = useState<Period>(() => (readPicked() ? "all" : "")); const [rangeFrom, setRangeFrom] = useState(""); const [rangeTo, setRangeTo] = useState(""); const [categoryIds, setCategoryIds] = useState<number[]>([]);
  const [filter, setFilter] = useState<Filter>("alle"); const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]); const [editing, setEditing] = useState<string | null>(null); const [open, setOpen] = useState<Record<string, boolean>>({});
  const [guideOpen, setGuideOpen] = useState(false); const [results, setResults] = useState<RetryResult[] | null>(null);
  // v476 (Wunsch vom 10.12.: „das als extra Fenster bei API-Fehler“): „Absagen auswerten“ ist ein eigenes Fenster – über den Knopf oben oder aus dem Dashboard (?fenster=absagen)
  const [refusalsOpen, setRefusalsOpen] = useState(() => { try { return new URLSearchParams(window.location.search).get("fenster") === "absagen"; } catch { return false; } });
  const closeRefusals = () => { setRefusalsOpen(false); try { const url = new URL(window.location.href); if (url.searchParams.has("fenster")) { url.searchParams.delete("fenster"); window.history.replaceState(window.history.state, "", url.toString()); } } catch { /* ohne Adresse bleibt nur das Fenster zu */ } };
  useEffect(() => { if (!refusalsOpen) return; const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeRefusals(); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [refusalsOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const [limit, setLimit] = useState(PAGE); // lange Listen in Portionen – die Seite bleibt auch bei vielen Einträgen schnell
  const range = useMemo(() => {
    // v476: „Letzte 30 Tage“ ohne Von/Bis – der Server rechnet dann genau wie für die Zahl am Menüpunkt
    if (!period) return { from: undefined as Date | null | undefined, until: undefined as Date | null | undefined, valid: true, label: "Letzte 30 Tage" };
    if (period === "all") return { from: null, until: null, valid: true, label: "Gesamter Zeitraum" };
    const value = dashboardRange(period, rangeFrom, rangeTo);
    return { from: value.open === "before" ? null : value.from, until: RUNNING.includes(period) ? null : value.until, valid: value.valid, label: value.label };
  }, [period, rangeFrom, rangeTo]);
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false });
  const overview = trpc.leadops.apiErrorOverview.useQuery({ from: range.from, until: range.until, categoryIds: categoryIds.length ? categoryIds : undefined }, { enabled: range.valid, retry: false, refetchInterval: 60_000, placeholderData: (previous) => previous });
  const choosePeriod = (value: Period) => { setPeriod(value); if (!OPEN_PERIODS.includes(value)) { setRangeFrom(""); setRangeTo(""); } else if (value === "day") { const day = rangeFrom && (rangeFrom === rangeTo || period !== "custom") ? rangeFrom : toDateInput(new Date()); setRangeFrom(day); setRangeTo(day); } }; // v495: „Einzelner Tag“ startet mit heute
  const periodText = !period ? "in den letzten 30 Tagen" : period === "all" ? "seit Beginn" : period === "day" && range.valid ? range.label /* v495: „am 09.12.2026“ */ : range.valid ? `im Zeitraum „${range.label}“` : "im gewählten Zeitraum";
  // v476: die Zahl am Menüpunkt – offene Probleme der letzten 30 Tage, alle Kategorien. Zeigt die Seite genau das, übernimmt der Menüpunkt die Zahl der Seite (nie zwei verschiedene Zahlen).
  const badge = trpc.leadops.apiErrorCount.useQuery(undefined, { retry: false, staleTime: 30_000 });
  // v493 (Wunsch vom 11.12.: „Ich will außerdem hier, dass man auch nach Fehler filtern kann“): ein Fehler in Worten – genau der Satz, der über dem Lead steht
  const [reason, setReason] = useState("");
  const filtered = Boolean(period || categoryIds.length || filter !== "alle" || search.trim() || picked || reason);
  useEffect(() => { const counts = overview.data?.counts; if (!counts || period || categoryIds.length || overview.isPlaceholderData) return; utils.leadops.apiErrorCount.setData(undefined, { open: counts.open, broken: counts.schnittstellenGestoert }); }, [overview.data, overview.isPlaceholderData, period, categoryIds, utils]);
  const forgetPicked = () => { setPicked(null); try { const url = new URL(window.location.href); if (url.searchParams.has("abgelehnt")) { url.searchParams.delete("abgelehnt"); window.history.replaceState(window.history.state, "", url.toString()); } } catch { /* ohne Adresse bleibt nur die Auswahl weg */ } };
  const showAll = () => { setFilter("alle"); setSearch(""); choosePeriod(""); setCategoryIds([]); setReason(""); forgetPicked(); };
  const refresh = () => { utils.leadops.apiErrorOverview.invalidate(); utils.leadops.apiErrorCount.invalidate(); utils.leadops.listLeadsPaged.invalidate(); };
  const onError = (error: { message: string }) => toast.error(error.message);
  const retry = trpc.leadops.retryLeadDeliveries.useMutation({ onSuccess: (result) => { refresh(); setResults(result.results); setSelected([]); if (result.failed === 0) toast.success(result.delivered === 1 ? `${result.results[0].name}: ${result.results[0].message}` : `${result.delivered} Leads ausgeliefert.`); else if (result.delivered === 0) toast.error(result.results.length === 1 ? `Noch nicht ausgeliefert: ${result.results[0].message}` : `Keiner der ${result.results.length} Leads ist rausgegangen – die Gründe stehen über der Liste.`); else toast.message(`${result.delivered} ausgeliefert, ${result.failed} nicht – die Gründe stehen über der Liste.`); }, onError });
  const dismiss = trpc.leadops.dismissApiErrors.useMutation({ onSuccess: (result) => { refresh(); setSelected([]); toast.success(result.dismissed === 1 ? "Als erledigt abgehakt." : `${result.dismissed} Probleme abgehakt.`); }, onError });
  // v497 (Wunsch vom 13.12.: „ich will, dass ich hier die Absagen auch runterladen kann … als Excel oder CSV“): je Lead alle Angaben, die Antwort des Empfängers und der Verlauf
  const exportErrors = trpc.leadops.exportApiErrors.useMutation(); const [exporting, setExporting] = useState<ApiExportScope | null>(null);
  const download = async (scope: ApiExportScope, format: DownloadFormat) => {
    if (exporting) return;
    const publicIds = scope === "probleme" ? (selected.length ? selected : shown.map((problem) => problem.publicId)) : undefined;
    if (publicIds && !publicIds.length) { toast.error("Es gibt keine Leads zum Herunterladen."); return; }
    setExporting(scope);
    try {
      const table = await exportErrors.mutateAsync({ scope, from: range.from, until: range.until, categoryIds: categoryIds.length ? categoryIds : undefined, publicIds });
      if (!table.rows.length) { toast.error(scope === "absagen" ? "In diesem Zeitraum hat kein Käufer einen Lead abgelehnt." : "Es gibt keine Leads zum Herunterladen."); return; }
      const name = `${scope === "absagen" ? "Absagen" : "API-Fehler"} ${toDateInput(new Date())}`;
      if (format === "xlsx") await downloadXlsx(table.columns, table.rows, name, scope === "absagen" ? "Absagen" : "API-Fehler"); else downloadCsv(table.columns, table.rows, name);
      toast.success(`${count(table.rows.length, scope === "absagen" ? "Absage" : "Lead", scope === "absagen" ? "Absagen" : "Leads")} als ${format === "xlsx" ? "Excel-Datei" : "CSV-Datei"} gespeichert.`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Das Herunterladen hat nicht geklappt."); } finally { setExporting(null); }
  };
  const check = trpc.leadops.checkInterfacesNow.useMutation({ onSuccess: (result) => { refresh(); toast.success(result.checked ? `${count(result.checked, "Schnittstelle", "Schnittstellen")} geprüft: ${result.healthy} erreichbar${result.warnings ? `, ${result.warnings} nicht` : ""}.` : "Es ist noch keine Schnittstelle eingerichtet."); }, onError });

  const data = overview.data; const problems = data?.problems ?? NO_PROBLEMS;
  // v493: die Fehler zur Auswahl – aus den Problemen, die Kachel und Auswahl aus dem Dashboard übrig lassen; der häufigste zuerst, je mit seiner Zahl
  const reasons = useMemo(() => {
    const counted = new Map<string, number>();
    for (const problem of problems) if ((!pickedSet || pickedSet.has(problem.publicId)) && (filter === "alle" || groupOf(problem.kind) === filter)) counted.set(problem.title, (counted.get(problem.title) ?? 0) + 1);
    return Array.from(counted, ([title, amount]) => ({ title, amount })).sort((a, b) => b.amount - a.amount || a.title.localeCompare(b.title, "de"));
  }, [problems, filter, pickedSet]);
  const reasonGone = Boolean(reason) && Boolean(overview.data) && !reasons.some((item) => item.title === reason);
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return problems.filter((problem) => (!pickedSet || pickedSet.has(problem.publicId)) && (filter === "alle" || groupOf(problem.kind) === filter) && (!reason || problem.title === reason) && words.every((word) => `${problem.name} ${problem.publicId} ${problem.categoryName} ${problem.target ?? ""} ${problem.title} ${problem.lead.email} ${problem.lead.phone} ${problem.lead.city}`.toLowerCase().includes(word)));
  }, [problems, filter, search, pickedSet, reason]);
  // v481: welche der Leads aus dem Dashboard hier noch offen sind – die anderen sind schon erledigt (später ausgeliefert oder abgehakt)
  const pickedOpen = useMemo(() => (pickedSet ? problems.filter((problem) => pickedSet.has(problem.publicId)).length : 0), [problems, pickedSet]);
  const pickedDone = useMemo(() => (picked && overview.data ? picked.filter((id) => !problems.some((problem) => problem.publicId === id)) : []), [picked, problems, overview.data]);
  // Auswahl aufräumen, wenn ein Lead nicht mehr in der Liste steht. Ändert sich nichts, bleibt die Auswahl dieselbe (sonst würde die Seite sich im Kreis neu zeichnen).
  useEffect(() => { setSelected((current) => { const next = current.filter((id) => problems.some((problem) => problem.publicId === id)); return next.length === current.length ? current : next; }); }, [problems]);
  useEffect(() => { setLimit(PAGE); }, [filter, search, period, rangeFrom, rangeTo, categoryIds, reason]);
  const visible = shown.length > limit ? shown.slice(0, limit) : shown;
  const allSelected = visible.length > 0 && visible.every((problem) => selected.includes(problem.publicId));
  const toggle = (publicId: string) => setSelected((current) => current.includes(publicId) ? current.filter((id) => id !== publicId) : [...current, publicId]);
  const tile = (key: Filter, value: number | undefined, label: string, note: string) => <button type="button" className={`af-tile ${filter === key ? "is-active" : ""} ${key !== "alle" && value ? "has-items" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(filter === key && key !== "alle" ? "alle" : key)}><strong>{typeof value === "number" ? value.toLocaleString("de-DE") : "–"}</strong><span>{label}</span><small>{note}</small></button>;
  const health = data?.health ?? []; const broken = health.filter((row) => row.state === "gestoert").length; const shaky = health.filter((row) => row.state === "warnung").length;

  return <div className="fx-scope af">
    {(() => { const actions = <div className="flex flex-wrap items-center gap-3"><Button variant="outline" onClick={() => setRefusalsOpen(true)}><BarChart3 className="h-4 w-4" /> Absagen auswerten</Button><Button variant="outline" onClick={() => setGuideOpen(true)}><BookOpen className="h-4 w-4" /> Welche Fehler gibt es?</Button></div>;
      return head ? head(actions) : <header className="page-intro compact"><div><span className="eyebrow">ANALYSE</span><h1>API-Fehler</h1><p>Alles, was beim Ausliefern hakt. Du siehst den Grund in einfachen Worten, korrigierst den Lead und schickst ihn noch einmal los.</p></div>{actions}</header>; })()}

    {/* v396: Suche, Zeitraum und Lead-Kategorie wie auf der Leads-Seite – gelten für Kacheln, API-Gesundheit und Liste */}
    <section className="af-toolbar" aria-label="Probleme filtern">
      <label className="af-search"><Search aria-hidden="true" /><input aria-label="Probleme durchsuchen" placeholder="Name, Käufer, E-Mail …" value={search} onChange={(event) => setSearch(event.target.value)} />{search && <button type="button" aria-label="Suche leeren" onClick={() => setSearch("")}><X /></button>}</label>
      <select aria-label="Zeitraum auswählen" className="filter-select af-control" value={period} onChange={(event) => choosePeriod(event.target.value as Period)}>{PERIODS.map(([value, label]) => <option key={value || "alle"} value={value}>{label}</option>)}</select>
      {OPEN_PERIODS.includes(period) && <div className="af-custom" role="group" aria-label="Zeitraum wählen"><CalendarDays aria-hidden="true" />
        {period === "day" ? <input type="date" aria-label="Einzelner Tag" value={rangeFrom} onChange={(event) => { setRangeFrom(event.target.value); setRangeTo(event.target.value); }} />
        : period === "since" ? <input type="date" aria-label="Ab Tag" value={rangeFrom} onChange={(event) => setRangeFrom(event.target.value)} />
        : period === "before" ? <input type="date" aria-label="Vor Tag" value={rangeTo} onChange={(event) => setRangeTo(event.target.value)} />
        : <><input type="date" aria-label="Von" value={rangeFrom} onChange={(event) => setRangeFrom(event.target.value)} /><span aria-hidden="true">–</span><input type="date" aria-label="Bis" value={rangeTo} onChange={(event) => setRangeTo(event.target.value)} /></>}
      </div>}
      <CategoryMultiSelect categories={categories.data ?? []} value={categoryIds} onChange={setCategoryIds} allLabel="Alle Lead-Kategorien" label="Lead-Kategorien wählen" className="af-cms" />
      {/* v493: nach Fehler filtern – die Sätze, die über den Leads stehen, mit ihrer Zahl */}
      <select aria-label="Nach Fehler filtern" className={`filter-select af-control af-reason${reason ? " is-set" : ""}`} value={reason} onChange={(event) => setReason(event.target.value)} title={reason || "Alle Fehler"}>
        <option value="">Alle Fehler{reasons.length ? ` (${reasons.length})` : ""}</option>
        {reasons.map((item) => <option key={item.title} value={item.title}>{reasonLabel(item.title)} · {item.amount.toLocaleString("de-DE")}</option>)}
        {reasonGone && <option value={reason}>{reasonLabel(reason)} · 0</option>}
      </select>
      {!range.valid && <small className="af-range-note" role="status">{period === "custom" ? "Bitte Von und Bis wählen (Von vor Bis)." : "Bitte einen Tag wählen."}</small>}
      <ContactBlockListButton />
    </section>

    <section className="af-tiles" aria-label="Offene Probleme nach Art">
      {tile("alle", data?.counts.open, "Offene Probleme", "alle anzeigen")}
      {tile("daten", data?.counts.daten, "Angaben fehlen oder falsch", "E-Mail, Anrede, Rufnummer, PLZ …")}
      {tile("empfaenger", data?.counts.empfaenger, "Beim Empfänger gescheitert", "abgelehnt, Zugang, Störung")}
      {tile("kein_abnehmer", data?.counts.keinAbnehmer, "Kein Abnehmer", "kein Käufer, keine Kette")}
    </section>

    <section className="af-panel" aria-label="Leads, die nicht rausgegangen sind">
      <header className="af-head"><div><h2>Leads, die nicht rausgegangen sind</h2><p>{!data ? "Wird geladen …" : !problems.length ? "Im Moment hakt nichts." : `${count(shown.length, "Lead", "Leads")}${shown.length !== problems.length ? ` von ${problems.length}` : ""} – der neueste Fehler steht oben.`}</p></div>
        {/* v497: die Liste herunterladen – so gefiltert wie hier (oder nur die ausgewählten), je Lead mit allen Angaben, der Antwort des Empfängers und dem Verlauf */}
        <DownloadMenu label="Herunterladen" menuLabel="Liste herunterladen" busy={exporting === "probleme"} disabled={!shown.length || Boolean(exporting)} onPick={(format) => void download("probleme", format)}
          note={`${selected.length ? (selected.length === 1 ? "Der ausgewählte Lead" : `Die ${selected.length.toLocaleString("de-DE")} ausgewählten Leads`) : `Alle ${count(shown.length, "Lead", "Leads")} der Liste`} – mit allen Angaben, Antworten, der Antwort des Empfängers und dem Verlauf`} />
</header>
      {picked && <div className="af-picked" role="status"><div><p><b>Aus dem Dashboard:</b> {count(picked.length, "abgelehnter Lead", "abgelehnte Leads")}. {!data ? "Wird geladen …" : pickedOpen ? `${picked.length === 1 ? "Er steht" : pickedOpen === 1 ? "Einer davon steht" : `${pickedOpen.toLocaleString("de-DE")} davon stehen`} hier – korrigieren und noch einmal ausliefern.` : picked.length === 1 ? "Er ist hier nicht mehr offen." : "Keiner davon ist hier noch offen."}{data && pickedDone.length ? ` ${picked.length === 1 ? "Er ist" : pickedDone.length === 1 ? "Einer ist" : `${pickedDone.length.toLocaleString("de-DE")} sind`} schon erledigt – später ausgeliefert oder abgehakt.` : ""}</p>
        {data && pickedDone.length > 0 && <p className="af-picked-done">Schon erledigt: {pickedDone.slice(0, 12).map((id, index) => <span key={id}>{index ? ", " : ""}<a href={`/?page=Leads&lead=${encodeURIComponent(id)}`}>{id}</a></span>)}{pickedDone.length > 12 ? ` und ${(pickedDone.length - 12).toLocaleString("de-DE")} weitere` : ""}</p>}</div>
        <Button size="sm" variant="outline" onClick={showAll}>Alle Probleme zeigen</Button></div>}
      {/* v476: Die Zahl am Menüpunkt zählt alle offenen Probleme der letzten 30 Tage. Ist hier ein Filter gesetzt, steht hier, wie viele es ohne Filter sind. */}
      {filtered && typeof badge.data?.open === "number" && badge.data.open !== shown.length ? <div className="af-badge-note" role="status"><p>Am Menüpunkt „API Controlling“ steht <b>{badge.data.open.toLocaleString("de-DE")}</b> – alle offenen Probleme der letzten 30 Tage. Hier {shown.length === 1 ? "steht" : "stehen"} <b>{shown.length.toLocaleString("de-DE")}</b>, weil ein Filter gesetzt ist.</p><Button size="sm" variant="outline" onClick={showAll}>Alle {badge.data.open.toLocaleString("de-DE")} anzeigen</Button></div> : null}
      {results && <div className="af-results" role="status"><header><strong>Ergebnis des letzten Versuchs</strong><button type="button" aria-label="Ergebnis schließen" onClick={() => setResults(null)}><X /></button></header><ul>{results.map((row) => <li key={row.publicId} className={row.ok ? "is-ok" : "is-bad"}><b>{row.ok ? "Ausgeliefert" : "Nicht ausgeliefert"}</b><span>{row.name}</span><em>{row.message}</em></li>)}</ul></div>}
      {shown.length > 0 && <div className="af-bulk"><label><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? selected.filter((id) => !visible.some((problem) => problem.publicId === id)) : Array.from(new Set([...selected, ...visible.map((problem) => problem.publicId)])))} /> {selected.length ? `${selected.length} ausgewählt` : visible.length < shown.length ? `Alle ${visible.length} angezeigten auswählen` : "Alle auswählen"}</label>
        {selected.length > 0 && <span><Button size="sm" className="flux-button" disabled={retry.isPending || selected.length > 50} onClick={() => retry.mutate({ publicIds: selected })}><Send className="h-4 w-4" /> {retry.isPending ? "Wird ausgeliefert …" : "Erneut ausliefern"}</Button><Button size="sm" variant="outline" disabled={dismiss.isPending} onClick={() => dismiss.mutate({ publicIds: selected })}><Check className="h-4 w-4" /> Als erledigt abhaken</Button>{selected.length > 50 && <small>Höchstens 50 auf einmal ausliefern.</small>}</span>}</div>}
      {overview.error ? <p className="af-empty is-error">{overview.error.message}</p> : !data ? <p className="af-empty">Wird geladen …</p> : !shown.length ? <div className="af-clear"><Check aria-hidden="true" /><strong>{problems.length ? "Kein Problem passt zu dieser Auswahl." : "Keine offenen Probleme."}</strong><p>{problems.length ? "Filter oder Suche ändern, um die anderen zu sehen." : "Alles, was rausgehen sollte, ist rausgegangen. Leads mit fehlenden oder falschen Angaben stehen hier, sobald es welche gibt."}</p>{filtered && <Button variant="outline" size="sm" onClick={showAll}>Alle anzeigen</Button>}</div> :
        <><ul className="af-list">{visible.map((problem) => <ProblemRow key={problem.publicId} problem={problem} selected={selected.includes(problem.publicId)} onToggle={() => toggle(problem.publicId)} expanded={Boolean(open[problem.publicId])} onExpand={() => setOpen({ ...open, [problem.publicId]: !open[problem.publicId] })} editing={editing === problem.publicId} onEdit={() => setEditing(editing === problem.publicId ? null : problem.publicId)}
          busy={retry.isPending || dismiss.isPending} onRetry={() => retry.mutate({ publicIds: [problem.publicId] })} onDismiss={() => dismiss.mutate({ publicIds: [problem.publicId] })} onSaved={(result) => { refresh(); setEditing(null); if (result) setResults([result]); }} />)}</ul>
          {visible.length < shown.length && <div className="af-more-rows"><Button variant="outline" onClick={() => setLimit(limit + PAGE)}>Weitere {Math.min(PAGE, shown.length - visible.length)} anzeigen</Button><small>{visible.length} von {shown.length} angezeigt</small></div>}</>}
    </section>

    <section className="af-panel" aria-label="API-Gesundheit">
      <header className="af-head"><div><h2>API-Gesundheit</h2><p>{!health.length ? "Zustand jeder Schnittstelle, über die Leads rausgehen." : broken ? `${count(broken, "Schnittstelle ist", "Schnittstellen sind")} gestört.` : shaky ? `${count(shaky, "Schnittstelle wackelt", "Schnittstellen wackeln")} – der Rest läuft.` : "Alle Schnittstellen laufen."} Gezählt werden die Übergaben {periodText}{categoryIds.length ? ` in „${categorySummary(categories.data ?? [], categoryIds)}“` : ""}.</p></div>
        <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()} title="Prüft, ob jeder Empfänger erreichbar ist – es werden keine Leads verschickt"><RefreshCw className={`h-4 w-4 ${check.isPending ? "animate-spin" : ""}`} /> {check.isPending ? "Wird geprüft …" : "Jetzt prüfen"}</Button></header>
      {overview.isLoading ? <p className="af-empty">Wird geladen …</p> : !health.length ? <p className="af-empty">Noch keine Schnittstelle eingerichtet. Solange gehen Leads ohne Übergabe an den Käufer – er sieht sie in seinem Bereich.</p> :
        <ul className="af-health">{health.map((row) => <li key={row.key} className={`af-api is-${row.state}`}>
          <div className="af-api-top"><i aria-hidden="true" /><div><strong>{row.name}</strong><small>{[row.detail, row.host].filter(Boolean).join(" · ") || "–"}{!row.active && " · ausgeschaltet"}</small></div><span className="af-api-state">{HEALTH_LABEL[row.state]}</span></div>
          <p className="af-api-text">{row.stateText}{row.sent > 0 && <> · {count(row.sent, "Übergabe", "Übergaben")}: {[`${row.sent - row.failed} angekommen`, row.duplicates ? `${row.duplicates} ${row.duplicates === 1 ? "Dublette" : "Dubletten"}` : null, row.refused ? `${row.refused} abgelehnt` : null, row.failed - row.refused - (row.duplicates ?? 0) ? `${row.failed - row.refused - (row.duplicates ?? 0)} fehlgeschlagen` : null].filter(Boolean).join(", ")}</>}</p>
          <dl className="af-api-facts">
            <div><dt>Zuletzt angekommen</dt><dd title={row.lastOkAt ? stamp(row.lastOkAt) : undefined}>{ago(row.lastOkAt)}</dd></div>
            <div><dt>Letzter Fehler</dt><dd title={row.lastErrorAt ? stamp(row.lastErrorAt) : undefined}>{row.lastError ? <>{ago(row.lastErrorAt)} – {row.lastError.title}{row.lastError.httpStatus ? ` (Antwort ${row.lastError.httpStatus})` : ""}</> : "keiner"}</dd></div>
            {row.lastCheck && <div><dt>Letzte Probe</dt><dd title={stamp(row.lastCheck.at)}>{ago(row.lastCheck.at)} – {row.lastCheck.ok ? "erreichbar" : "nicht erreichbar"}</dd></div>}
          </dl>
          {row.kind === "kaeufer" && row.membershipId ? <a className="af-link" href={`/?page=Kunden&member=${row.membershipId}&tab=integration`}>Schnittstelle des Käufers öffnen <ExternalLink aria-hidden="true" /></a> : row.kind === "partner" ? <a className="af-link" href="/?page=Integrationen">Integrationen öffnen <ExternalLink aria-hidden="true" /></a> : null}
        </li>)}</ul>}
    </section>

    {(data?.resolved.length ?? 0) > 0 && <details className="af-panel af-resolved"><summary><ChevronDown aria-hidden="true" /> Zuletzt gelöst <span>{data!.resolved.length}</span></summary><ul>{data!.resolved.map((row) => <li key={`${row.publicId}-${row.solvedAt}`}><Check aria-hidden="true" /><a href={`/?page=Leads&lead=${encodeURIComponent(row.publicId)}`}>{row.name}</a><span>{row.categoryName}</span><em>{row.title}</em><small title={stamp(row.solvedAt)}>{row.buyerName ? `angekommen bei ${row.buyerName}` : "angekommen"} · {ago(row.solvedAt)}</small></li>)}</ul></details>}

    {refusalsOpen && <div className="af-overlay" role="presentation" onClick={closeRefusals}><div className="af-window" role="dialog" aria-modal="true" aria-label="Absagen auswerten" onClick={(event) => event.stopPropagation()}>
      <RefusalPanel analysis={data?.refusals} loading={overview.isLoading} periodText={periodText} onClose={closeRefusals} downloading={exporting === "absagen"} onDownload={(format) => void download("absagen", format)} />
    </div></div>}

    {guideOpen && <div className="af-overlay" role="presentation" onClick={() => setGuideOpen(false)}><section className="af-guide" role="dialog" aria-modal="true" aria-label="Welche Fehler gibt es?" onClick={(event) => event.stopPropagation()}>
      <header><div><h2>Welche Fehler gibt es?</h2><p>Jede Art von Problem beim Ausliefern – was sie bedeutet und was zu tun ist. Die Zahl ist der Code, mit dem der Empfänger antwortet.</p></div><button type="button" aria-label="Schließen" onClick={() => setGuideOpen(false)}><X /></button></header>
      <ul>{API_ERROR_GUIDE.map((row) => <li key={row.kind}><div><span className={`af-kind is-${groupOf(row.kind)}`}>{API_ERROR_KIND_LABEL[row.kind]}</span><code title="Code der Antwort">{row.codes}</code></div><div><p>{row.what}</p><strong>{row.todo}</strong></div></li>)}</ul>
    </section></div>}
  </div>;
}

function ProblemRow({ problem, selected, onToggle, expanded, onExpand, editing, onEdit, busy, onRetry, onDismiss, onSaved }: { problem: ApiProblem; selected: boolean; onToggle: () => void; expanded: boolean; onExpand: () => void; editing: boolean; onEdit: () => void; busy: boolean; onRetry: () => void; onDismiss: () => void; onSaved: (result: RetryResult | null) => void }) {
  const group = groupOf(problem.kind);
  const targetHref = problem.targetLink?.kind === "kaeufer" ? `/?page=Kunden&member=${problem.targetLink.membershipId}&tab=integration` : problem.targetLink?.kind === "integration" ? "/?page=Integrationen" : null;
  // v505 (14.12.: „die Korrektur direkt dabei“): Vorschläge aus den Angaben des Leads – mit Wert zum Übernehmen oder nur zum Prüfen
  const fixes = problem.fixes ?? []; const settable = fixes.some((fix) => fix.action === "setzen" && fix.to !== null);
  const [prefill, setPrefill] = useState(0);
  const takeOver = () => { setPrefill((count) => count + 1); if (!editing) onEdit(); };
  const edit = () => { setPrefill(0); onEdit(); }; // „Korrigieren“ öffnet das Formular ohne eingetragene Vorschläge
  const base = problem.fix === "lead" ? "korrigieren" : problem.fix === "schnittstelle" && targetHref ? "schnittstelle" : problem.fix === "lieferkette" ? "lieferkette" : problem.fix === "keine" ? "erledigt" : "ausliefern";
  // Liegt es an der Schnittstelle oder der Lieferkette, bleibt deren Knopf vorn – „Korrektur übernehmen“ steht dann daneben
  const primary = settable && base !== "schnittstelle" && base !== "lieferkette" ? "uebernehmen" : base;
  return <li className={`af-row is-${group} ${selected ? "is-selected" : ""}`}>
    <label className="af-check"><input type="checkbox" aria-label={`${problem.name} auswählen`} checked={selected} onChange={onToggle} /></label>
    <div className="af-main">
      <div className="af-line"><span className={`af-kind is-${group}`}>{kindLabel(problem)}</span><a className="af-name" href={`/?page=Leads&lead=${encodeURIComponent(problem.publicId)}`} title="Lead öffnen">{problem.name}</a><span className="af-meta">{problem.categoryName} · {STATUS_LABEL[problem.status] ?? problem.status}{problem.supplierName ? ` · von ${problem.supplierName}` : ""}</span><span className="af-when" title={stamp(problem.occurredAt)}>{ago(problem.occurredAt)}{problem.attempts > 1 ? ` · ${problem.attempts} Versuche` : ""}</span></div>
      <p className="af-title">{problem.title}{(problem.target || problem.httpStatus) && <span>{problem.target ? ` Empfänger: ${problem.target}` : ""}{problem.httpStatus ? `${problem.target ? " ·" : ""} Antwort ${problem.httpStatus}` : ""}</span>}</p>
      {/* v494: geplanter neuer Versuch – „gerade kein Platz“ außerhalb der Arbeitszeit (einmal zu Beginn der nächsten) oder ohne Nein des Käufers (alle 2½ Stunden, höchstens 2 Tage) */}
      {problem.retry && <p className="af-retry" role="note"><b>{problem.retry.short[0].toUpperCase() + problem.retry.short.slice(1)}.</b> {problem.retry.long} Du musst nichts tun.</p>}
      {problem.dataProblems.length > 0 && <ul className="af-data">{problem.dataProblems.map((item) => <li key={`${item.field}-${item.title}`}><b>{LEAD_FIELD_LABEL[item.field]}</b>{problem.lead[item.field] ? <code>{problem.lead[item.field]}</code> : <code className="is-empty">leer</code>}<span>{item.hint}</span></li>)}</ul>}
      {group === "kein_abnehmer" && problem.parts.length > 0 && <ul className="af-parts">{problem.parts.map((part, index) => <li key={index}>{part.who && <b>{part.who}</b>}<span>{part.why}</span></li>)}</ul>}
      {fixes.length > 0 && <div className="af-fix" role="note" aria-label="Korrektur">
        <b className="af-fix-head">Korrektur</b>
        <ul>{fixes.map((fix) => <li key={fix.key} className={`is-${fix.action}`}>
          <span className="af-fix-what"><b>{fix.label}</b> <code>{fix.from || "leer"}</code>{fix.to !== null ? <> → <code className="is-new">{fix.to}</code></> : <em> – erst prüfen</em>}</span>
          <span className="af-fix-why">{fix.why}</span>
        </li>)}</ul>
      </div>}
      <p className="af-advice">{problem.advice}</p>
      <div className="af-actions">
        {primary === "uebernehmen" && <Button size="sm" className="flux-button" onClick={takeOver} title="Trägt die vorgeschlagenen Werte ins Formular ein – gespeichert wird erst, wenn du speicherst"><Wand2 className="h-4 w-4" /> Korrektur übernehmen</Button>}
        {primary === "korrigieren" && <Button size="sm" className="flux-button" onClick={edit}><Pencil className="h-4 w-4" /> {editing ? "Schließen" : "Korrigieren"}</Button>}
        {primary === "schnittstelle" && targetHref && <a className="af-button flux-button" href={targetHref}>Schnittstelle prüfen <ExternalLink aria-hidden="true" /></a>}
        {primary === "lieferkette" && <a className="af-button flux-button" href="/?page=Bestellungen">Auslieferung öffnen <ExternalLink aria-hidden="true" /></a>}
        {primary === "ausliefern" && <Button size="sm" className="flux-button" disabled={busy} onClick={onRetry}><Send className="h-4 w-4" /> Erneut ausliefern</Button>}
        {primary === "erledigt" && <Button size="sm" className="flux-button" disabled={busy} onClick={onDismiss}><Check className="h-4 w-4" /> Als erledigt abhaken</Button>}
        {settable && primary !== "uebernehmen" && <Button size="sm" variant="outline" onClick={takeOver}><Wand2 className="h-4 w-4" /> Korrektur übernehmen</Button>}
        {primary !== "korrigieren" && <Button size="sm" variant="outline" onClick={edit}><Pencil className="h-4 w-4" /> {editing ? "Schließen" : "Korrigieren"}</Button>}
        {primary !== "ausliefern" && <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}><Send className="h-4 w-4" /> Erneut ausliefern</Button>}
        {primary !== "erledigt" && <Button size="sm" variant="ghost" disabled={busy} onClick={onDismiss} title="Aus der Liste nehmen – scheitert der Lead wieder, steht er wieder da"><Check className="h-4 w-4" /> Erledigt</Button>}
        <BlockContactButton publicId={problem.publicId} source="API-Fehler" variant="ghost" label={problem.name} checkState={false} />
        {(problem.reasons.length > 0 || problem.detail) && <button type="button" className="af-more" aria-expanded={expanded} onClick={onExpand}><ChevronDown aria-hidden="true" /> {expanded ? "Weniger" : "Antwort und Verlauf"}</button>}
      </div>
      {expanded && <div className="af-detail">
        {problem.detail && <div><h4>Antwort des Empfängers</h4><pre>{problem.detail}</pre></div>}
        {problem.reasons.length > 0 && <div><h4>Verlauf</h4><ol>{problem.reasons.map((reason, index) => <li key={`${reason.at}-${index}`}><time title={stamp(reason.at)}>{stamp(reason.at)}</time><span>{reason.title}{reason.target ? ` (${reason.target}${reason.httpStatus ? `, Antwort ${reason.httpStatus}` : ""})` : reason.httpStatus ? ` (Antwort ${reason.httpStatus})` : ""}</span>{reason.parts.length > 0 && <ul>{reason.parts.map((part, at) => <li key={at}>{part.who && <b>{part.who}: </b>}{part.why}</li>)}</ul>}</li>)}</ol></div>}
      </div>}
      {editing && <LeadCorrection key={prefill} problem={problem} prefill={prefill > 0} onSaved={onSaved} onCancel={onEdit} />}
    </div>
  </li>;
}

/** Lead korrigieren: Kontaktangaben und – wenn gewünscht – die Felder der Kategorie. Falsche Angaben werden schon beim Tippen gemeldet. */
function LeadCorrection({ problem, prefill = false, onSaved, onCancel }: { problem: ApiProblem; prefill?: boolean; onSaved: (result: RetryResult | null) => void; onCancel: () => void }) {
  // v505: „Korrektur übernehmen“ – die vorgeschlagenen Werte stehen schon drin (gespeichert wird erst von Hand); Vorschläge zum Prüfen bleiben, wie sie sind
  const fixes: CorrectionHint[] = problem.fixes ?? []; const take = (fix: CorrectionHint) => prefill && fix.action === "setzen" && fix.to !== null;
  const emailFix = fixes.find((fix) => fix.key === "email"); const answerFixes = fixes.filter((fix) => fix.key !== "email");
  const [values, setValues] = useState<Record<LeadContactField, string>>({ salutation: problem.lead.salutation, firstName: problem.lead.firstName, lastName: problem.lead.lastName, email: emailFix && take(emailFix) ? emailFix.to! : problem.lead.email, phone: problem.lead.phone, street: problem.lead.street, postcode: problem.lead.postcode, city: problem.lead.city });
  const [extraOpen, setExtraOpen] = useState(false); const [extra, setExtra] = useState<Record<string, string>>(() => Object.fromEntries(answerFixes.filter(take).map((fix) => [fix.key, fix.to!])));
  const detail = trpc.leadops.getLeadDetail.useQuery({ publicId: problem.publicId }, { enabled: extraOpen, retry: false });
  const save = trpc.leadops.correctLead.useMutation({
    onSuccess: (result, variables) => {
      if (!variables.deliver) { toast.success(result.changed.length ? `Gespeichert: ${result.changed.join(", ")}.` : "Es wurde nichts geändert."); onSaved(null); return; }
      const delivery = result.delivery;
      if (delivery?.ok) toast.success(`Gespeichert und ausgeliefert: ${delivery.message}`); else toast.error(`Gespeichert – aber noch nicht ausgeliefert: ${delivery?.message ?? "unbekannter Grund"}`);
      onSaved(delivery ?? null);
    },
    onError: (error) => toast.error(error.message),
  });
  const wrong = (key: LeadContactField): string | null => key === "email" ? emailProblem(values.email) : key === "phone" ? phoneProblem(values.phone) : key === "postcode" ? postcodeProblem(values.postcode, problem.lead.country) : null;
  const marked = new Set<LeadContactField>([...(problem.field ? [problem.field] : []), ...problem.dataProblems.map((item) => item.field)]);
  const invalid = CONTACT_FIELDS.some((key) => wrong(key)); const noName = !values.firstName.trim() && !values.lastName.trim();
  const changes = () => { const out: Partial<Record<LeadContactField, string>> & { fields?: Record<string, string> } = {}; for (const key of CONTACT_FIELDS) if (values[key].trim() !== problem.lead[key].trim()) out[key] = values[key]; if (Object.keys(extra).length) out.fields = extra; return out; };
  const submit = (deliver: boolean) => save.mutate({ publicId: problem.publicId, changes: changes(), deliver });
  const suggestion = wrong("email") ? suggestEmail(values.email) : emailFix?.to && values.email.trim() === emailFix.from ? emailFix.to : null;
  const plzSuggestion = wrong("postcode") ? postcodeSuggestion(values.postcode, problem.lead.country) : null; // „9633“ → „09633“
  const fields = detail.data?.fields ?? [];
  // v504 (14.12.: „geht nicht“): dazu die Angaben ohne eigenes Feld der Kategorie – z. B. vom Dialer („WP Geplantes Heizsystem“, „WP Neubau“, „PV Eigentümer“);
  // die der eigenen Sparte zuerst (bei Wärmepumpe „WP …“, bei Photovoltaik „PV …“)
  const own = (detail.data?.category?.shortcode ?? "").trim().toUpperCase();
  const extras = detail.data ? editableExtraFields(detail.data.metadata, fields.map((field) => field.key)).sort((a, b) => Number(Boolean(own) && !a.label.toUpperCase().startsWith(`${own} `)) - Number(Boolean(own) && !b.label.toUpperCase().startsWith(`${own} `))) : [];
  return <form className="af-edit" aria-label={`${problem.name} korrigieren`} onSubmit={(event) => { event.preventDefault(); if (!invalid && !noName) submit(true); }}>
    <h4>Angaben korrigieren</h4>
    {answerFixes.length > 0 && <div className="af-edit-fix" role="group" aria-label="Vorgeschlagene Korrektur">
      <p className="af-edit-sub"><b>Vorgeschlagene Korrektur</b> – {prefill && answerFixes.some(take) ? "schon eingetragen. Bitte prüfen und speichern." : "mit „Vorschlag übernehmen“ eintragen."}</p>
      <div className="af-edit-grid">{answerFixes.map((fix) => { const current = fix.key in extra ? extra[fix.key] : fix.from; const set = (value: string) => setExtra({ ...extra, [fix.key]: value });
        const yesNo = /^(ja|nein)$/i.test(fix.from.trim()) || (fix.to !== null && /^(ja|nein)$/i.test(fix.to));
        return <label key={fix.key} className={`af-field is-fix is-${fix.action}`}><span>{fix.label}</span>
          {yesNo ? <select className="filter-select" value={/^ja$/i.test(current.trim()) ? "Ja" : /^nein$/i.test(current.trim()) ? "Nein" : current} onChange={(event) => set(event.target.value)}>{!/^(ja|nein)$/i.test(current.trim()) && <option value={current}>{current || "– leer –"}</option>}<option value="Ja">Ja</option><option value="Nein">Nein</option></select> : <Input value={current} onChange={(event) => set(event.target.value)} />}
          {fix.action === "pruefen" ? <small>Nur ändern, wenn du es im Gespräch gehört hast.</small> : fix.to !== null && current.trim() === fix.to ? <small>Vorher: „{fix.from}“</small> : fix.to !== null ? <button type="button" className="af-suggest" onClick={() => set(fix.to!)}>Vorschlag <b>{fix.to}</b> übernehmen</button> : null}
        </label>; })}</div>
    </div>}
    <div className="af-edit-grid">{CONTACT_FIELDS.map((key) => { const hint = wrong(key); return <label key={key} className={`af-field is-${key} ${hint ? "is-wrong" : marked.has(key) && values[key].trim() === problem.lead[key].trim() ? "is-marked" : ""}`}>
      <span>{LEAD_FIELD_LABEL[key]}</span>
      {key === "salutation" ? <select className="filter-select" aria-label="Anrede" value={values.salutation} onChange={(event) => setValues({ ...values, salutation: event.target.value })}><option value="">– leer –</option><option value="Herr">Herr</option><option value="Frau">Frau</option></select>
        : <Input value={values[key]} inputMode={key === "phone" ? "tel" : key === "email" ? "email" : key === "postcode" ? "numeric" : undefined} autoComplete="off" spellCheck={false} aria-invalid={Boolean(hint)} onChange={(event) => setValues({ ...values, [key]: event.target.value })} />}
      {hint ? <small role="alert">{hint}</small> : marked.has(key) && values[key].trim() === problem.lead[key].trim() ? <small>{values[key].trim() ? "Hier hakt es – bitte prüfen." : "Fehlt – bitte nachtragen."}</small> : null}
      {key === "email" && suggestion && <button type="button" className="af-suggest" onClick={() => setValues({ ...values, email: suggestion })}>Meintest du <b>{suggestion}</b>? Übernehmen</button>}
      {key === "postcode" && plzSuggestion && <button type="button" className="af-suggest" onClick={() => setValues({ ...values, postcode: plzSuggestion })}>Die führende Null fehlt: <b>{plzSuggestion}</b> übernehmen</button>}
    </label>; })}</div>
    <button type="button" className="af-more" aria-expanded={extraOpen} onClick={() => setExtraOpen(!extraOpen)}><ChevronDown aria-hidden="true" /> {extraOpen ? "Felder der Kategorie ausblenden" : `Felder der Kategorie „${problem.categoryName}“ und Angaben vom Dialer bearbeiten`}</button>
    {extraOpen && (detail.isLoading ? <p className="af-edit-note">Felder werden geladen …</p> : !fields.length && !extras.length ? <p className="af-edit-note">Diese Kategorie hat keine eigenen Felder.</p> : <>{fields.length > 0 && <div className="af-edit-grid">{fields.map((field) => { const current = field.key in extra ? extra[field.key] : field.value === null || field.value === undefined ? "" : String(field.value); const set = (value: string) => setExtra({ ...extra, [field.key]: value });
      return <label key={field.key} className="af-field"><span>{field.label}</span>{field.type === "auswahl" && field.options.length ? <select className="filter-select" value={current} onChange={(event) => set(event.target.value)}><option value="">– leer –</option>{!field.options.includes(current) && current && <option value={current}>{current} (passt nicht zur Auswahl)</option>}{field.options.map((option) => <option key={option} value={option}>{option}</option>)}</select> : field.type === "ja_nein" ? <select className="filter-select" value={current} onChange={(event) => set(event.target.value)}><option value="">– leer –</option>{!["Ja", "Nein", ""].includes(current) && <option value={current}>{current}</option>}<option value="Ja">Ja</option><option value="Nein">Nein</option></select> : <Input value={current} onChange={(event) => set(event.target.value)} />}</label>; })}</div>}
      {extras.length > 0 && <div className="af-edit-extra" role="group" aria-label="Weitere Angaben des Leads">
        <p className="af-edit-sub"><b>Weitere Angaben des Leads</b> – zum Beispiel die Antworten vom Dialer. Sie gehen so an den Empfänger, wie sie hier stehen.</p>
        <div className="af-edit-grid">{extras.map((field) => { const current = field.key in extra ? extra[field.key] : field.value; const set = (value: string) => setExtra({ ...extra, [field.key]: value });
          return <label key={field.key} className="af-field is-extra"><span>{field.label}</span>{field.yesNo ? <select className="filter-select" value={/^ja$/i.test(current.trim()) ? "Ja" : /^nein$/i.test(current.trim()) ? "Nein" : current} onChange={(event) => set(event.target.value)}><option value="Ja">Ja</option><option value="Nein">Nein</option></select> : <Input value={current} onChange={(event) => set(event.target.value)} />}</label>; })}</div>
      </div>}</>)}
    <div className="af-edit-foot">
      {noName ? <small role="alert">Vorname oder Nachname muss stehen bleiben.</small> : invalid ? <small role="alert">Bitte zuerst die markierten Angaben berichtigen.</small> : <small>Die Änderung steht mit altem und neuem Wert im Lead-Log.</small>}
      <span><Button type="button" variant="ghost" onClick={onCancel}>Abbrechen</Button><Button type="button" variant="outline" disabled={save.isPending || invalid || noName} onClick={() => submit(false)}>Nur speichern</Button><Button type="submit" className="flux-button" disabled={save.isPending || invalid || noName}><Send className="h-4 w-4" /> {save.isPending ? "Wird gespeichert …" : "Speichern und ausliefern"}</Button></span>
    </div>
  </form>;
}
