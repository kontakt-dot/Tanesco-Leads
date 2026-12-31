import { Button } from "@/components/ui/button";
import DeliveryReportButton from "./DeliveryReportButton"; // v563
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { barRange, customRangePreset, formatRangeDate, PERIOD_OPTIONS, rangeDayCount, toDateInput, type DashboardPeriod, type OpenDays } from "@/lib/dashboardPeriod";
import { DASHBOARD_BAR_LABELS, MAP_BAR_LABELS, PeriodCategoryBar } from "@/components/PeriodCategoryBar";
import CategoryMultiSelect, { categorySummary } from "@/components/CategoryMultiSelect";
import { dashboardGreeting } from "@/lib/dashboardGreeting";
import { trpc } from "@/lib/trpc";
import { catPill, categoryColor, statusStyle } from "@/lib/colors";
import { leadDisplayName } from "../../../shared/lead-fields";
import { categoryEmoji } from "../../../shared/category-emoji";
import { berlinDay, REPORT_BASES, type ReportBasis } from "../../../shared/partner-report";
import { berlinDayKey, berlinHour } from "../../../shared/berlin-time";
import LeadTimeline from "@/components/LeadTimeline";
import type { ApiHealthState } from "../../../shared/api-errors";
import LeadMap from "@/components/LeadMap";
import StatisticsWorkspace from "@/components/StatisticsWorkspace";
import { InfoTip } from "@/components/InfoTip";
import { LineGraph, TrendSpark } from "@/components/LineGraph";
import CompanyCustomers from "@/components/CompanyCustomers";
import PartnerReport from "@/components/PartnerReport"; // v539
import { StorageWarning } from "@/components/DatabaseStorage"; // v478: Warnung, wenn der Speicher der Datenbank knapp wird
import { CallServiceWarning } from "@/components/CallAiChip"; // v507: Warnung, wenn der KI-Dienst ausfällt (z. B. Guthaben bei OpenAI leer)
import CustomerMultiSelect, { CustomerSideSelect } from "@/components/CustomerMultiSelect";
import SupplierMultiSelect from "@/components/SupplierMultiSelect";
import { normalizeSupplierPick, supplierPickLabel } from "../../../shared/supplier-scope";
import { customerScopeLabel, customerSides, normalizeCustomerScope, type CustomerScope } from "../../../shared/customer-scope";
import { buyerGroupKey, groupOrderRows, orderGroupLine, orderGroupParts, shownOrderGroups } from "../../../shared/order-groups";
import { byCategoryOrder, categoryRanker } from "../../../shared/category-order"; // v536: feste Reihenfolge der Kategorien
import { allCategoriesQuota, customerQuota, customerQuotas, firmOf, QUOTA_HEAD_HINT, QUOTA_NONE_ADD_HINT, QUOTA_NONE_FIRM_HINT, QUOTA_NONE_HINT, QUOTA_NONE_PLATFORM_HINT, quotaLines, quotaText, rowQuota, totalQuota, type QuotaItem, type QuotaView } from "../../../shared/order-quota"; // v527: Kontingente aus „Plattformen“
import { isMobileViewport } from "@/components/MobileAppShell";
import FirmQuotaDialog from "@/components/FirmQuotaDialog";
import { useBuyerAvatar } from "./AvatarUpload"; // v535: Profilbilder der Kunden in „Ausgelieferte Leads“
import { currency } from "@/lib/leadOps";
import { Activity, ArrowLeftRight, ArrowRight, BarChart3, Building2, CalendarDays, Check, ChevronDown, ChevronRight, Clock3, Handshake, HeartPulse, LayoutDashboard, PackageCheck, RadioTower, RotateCcw, Send, Truck, Wallet } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const CUSTOM_RANGE_KEY = "tanesco.dashboard-custom-range";
/** v432: gewählte Kunden (Firmenkunden und Plattformen) – gemerkt wie die Sparten; null = alle Kunden */
const CUSTOMER_KEY = "tanesco.dashboard-customers";
/** v436: eigene Wahl der Reiter „Firmenkunden“ und „Plattformen“ – nur Kunden dieser Seite (leer = alle) */
const FIRM_PICK_KEY = "tanesco.dashboard-customers.firmenkunden"; const PLATFORM_PICK_KEY = "tanesco.dashboard-customers.plattformen";
/** v445: gewählte Lieferanten – gemerkt wie die Sparten; leer = alle Lieferanten. Gilt in allen drei Reitern. */
const SUPPLIER_KEY = "tanesco.dashboard-suppliers";
function loadSidePick(key: string): string[] { try { const stored = JSON.parse(window.localStorage.getItem(key) ?? "[]") as unknown; return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 200) : []; } catch { return []; } }
function saveSidePick(key: string, value: string[]) { try { if (value.length) window.localStorage.setItem(key, JSON.stringify(value)); else window.localStorage.removeItem(key); } catch { /* ignorieren */ } }
/** Filter eines Reiters: null = alle Kunden der Seite (kein Filter); gewählte Kunden, die es nicht mehr gibt, fallen weg. Solange die Liste lädt, gilt die gemerkte Wahl. */
function sideScope(kind: "firma" | "plattform", picked: string[], choices: Array<{ key: string; kind: string }> | null): CustomerScope | null {
  const keys = choices ? choices.filter((choice) => choice.kind === kind).map((choice) => choice.key) : null;
  const kept = keys ? picked.filter((key) => keys.includes(key)) : picked;
  if (!kept.length || (keys && kept.length >= keys.length)) return null;
  return kind === "firma" ? { firms: kept, platforms: [] } : { firms: [], platforms: kept };
}
function loadCustomerPick(): CustomerScope | null {
  try { const stored = JSON.parse(window.localStorage.getItem(CUSTOMER_KEY) ?? "null") as Partial<CustomerScope> | null; const side = (value: unknown) => value === "alle" ? "alle" as const : Array.isArray(value) ? value.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 200).slice(0, 500) : null; if (stored && typeof stored === "object") { const firms = side(stored.firms); const platforms = side(stored.platforms); if (firms && platforms) return { firms, platforms }; } } catch { /* ignorieren */ }
  return null;
}
type CustomRange = { from: string; to: string };
/** Eigener Zeitraum: zuletzt gewählte Von/Bis-Werte merken, sonst mit den letzten 7 Tagen starten – so zeigt das Dashboard sofort Zahlen. */
function loadCustomRange(): CustomRange {
  try { const stored = JSON.parse(window.localStorage.getItem(CUSTOM_RANGE_KEY) ?? "null") as Partial<CustomRange> | null; if (stored && typeof stored.from === "string" && typeof stored.to === "string") return { from: stored.from, to: stored.to }; } catch { /* ignorieren */ }
  return customRangePreset("last7");
}

/** „Erstellt ab“ / „Erstellt vor“ (seit v377) und „Einzelner Tag“ (seit v495): je ein Tag, gemerkt wie der eigene Zeitraum. Start: der Erste dieses Monats bzw. heute – so stehen sofort Zahlen da. */
const OPEN_RANGE_KEY = "tanesco.dashboard-open-range";
type OpenRange = OpenDays;
function loadOpenRange(): OpenRange {
  const day = /^\d{4}-\d{2}-\d{2}$/; const now = new Date(); const first = toDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  try { const stored = JSON.parse(window.localStorage.getItem(OPEN_RANGE_KEY) ?? "null") as Partial<OpenRange> | null; if (stored && typeof stored.since === "string" && typeof stored.before === "string" && (day.test(stored.since) || day.test(stored.before))) return { since: stored.since, before: stored.before, day: typeof stored.day === "string" && day.test(stored.day) ? stored.day : toDateInput(now) }; } catch { /* ignorieren */ }
  return { since: first, before: first, day: toDateInput(now) };
}

/** Eine Kennzahl der Leiste: Zeichen und Name, große Zahl, darunter eine Zeile, die die Zahl einordnet (Schnitt, Anteil) – wahlweise mit Balken oder kleinem Verlauf. */
function Stat({ icon, label, value, note, tone, share, hint, children, foot, scope }: { icon: ReactNode; label: string; value: string; note: ReactNode; tone?: "good" | "warn" | "bad"; share?: number | null; hint?: string; children?: ReactNode; /** v399: unter der Notiz, z. B. die Lead-Kategorien */ foot?: ReactNode; /** v484: die gewählten Kategorien unter dem Namen der Kachel */ scope?: ReactNode }) {
  return <article className={`db-stat ${tone ? `is-${tone}` : ""}`}><span className="db-stat-label">{icon}{label}{hint && <InfoTip label={label} text={hint} className="db-stat-info" />}</span>{scope}<strong>{value}</strong>{children}{typeof share === "number" && <span className="db-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(share > 0 ? 3 : 0, share))}%` }} /></span>}<small>{note}</small>{foot}</article>;
}
/** Zeiträume des Dashboards – seit v429 in @/lib/dashboardPeriod (PERIOD_GROUPS, PERIOD_OPTIONS, periodName), weil die Gespräche dieselbe Leiste haben. */
/** Zeitraum und „Zeitraum nach“ in der Adresse – die Ansicht lässt sich verlinken (die Sparten merkt sich der Browser). */
const writeParam = (key: string, value: string | null) => { try { const url = new URL(window.location.href); if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); window.history.replaceState(window.history.state, "", url.toString()); } catch { /* ignorieren */ } };
/** v400: Erklärungen der zwei Umsatz-Kacheln (ⓘ) */
export const REVENUE_HINTS = {
  /** v405: Erklärung der Kachel „Ausgelieferte Leads“ mit der Aufteilung; v408: je Seite die Sparten */
  delivered: "Leads, die an Käufer gingen – jeder Lead einmal, nach dem Zeitpunkt der Auslieferung. Darunter, wie viele an Firmenkunden und wie viele an Plattformen gingen (Plattformen sind Käufer, die zurückmelden, was sie zahlen – z. B. Wattfox, Aroundhome) – und je Seite, welche Kategorien. Ging ein Lead an beide, steht er auf beiden Seiten.",
  companies: "Lead-Preise der Leads, die an Firmenkunden gingen – ohne reklamierte. Leads an Plattformen (z. B. Wattfox, Aroundhome) zählen hier nicht: Bei ihnen zählt, was sie wirklich zahlen – unter „Umsatz aus Plattformen“.",
  platforms: "Das Geld, das die Plattformen (z. B. Wattfox, Aroundhome) für die Leads zahlen: validierte Leads mit ihrer Provision, nach dem Tag der Lieferung – wie auf der Seite „Plattformen“. Stornierte bringen nichts; noch offene stehen darunter.",
  /** v408: neue Kachel „Gesamtumsatz“ */
  total: "Alles Geld im Zeitraum zusammen: der Umsatz aus Firmenkunden (Lead-Preise, ohne reklamierte) plus das Geld der Plattformen für validierte Leads. Noch offene Leads der Plattformen zählen erst, wenn sie validiert sind. Darunter der Durchschnitt je ausgeliefertem Lead – getrennt für Firmenkunden und für Plattformen.",
};
/**
 * v408: Zeilen untereinander – je Firmenkunde bzw. je Plattform mit seinem Betrag; die Zahl oben in der Kachel ist ihre Summe.
 * Ab sieben Zeilen stehen die übrigen als „+ n weitere“ mit ihrer Summe (Namen beim Drüberfahren).
 */
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
/** „Vorab abgelehnt“ (hieß bis v395 „PrePing abgelehnt“): in einfachen Worten, für den Hinweis beim Drüberfahren. */
export const PREPING_HINT = "Vorab abgelehnt: Bevor ein Lead rausgeht, wird der Käufer kurz gefragt, ob er ihn nimmt. Hat er Nein gesagt – zum Beispiel weil er den Kontakt schon kennt oder das Gebiet nicht passt –, ging der Lead nicht an ihn und kostet ihn nichts.";

/**
 * v399: Kennzahlen der Bestellverteilung – wie in der Auswertung der Käufer, dazu „Übrig nach Reklamationen“.
 * v400: Überschriften in einer Zeile (kurz: „label“), der volle Name und die Erklärung kommen beim Klick auf ⓘ („name“, „hint“).
 */
type OrderFigures = { pushed: number; rejected: number; /** v422: davon Dubletten */ duplicates?: number; accepted: number; claims: number; claimsOlder: number; cancelled: number; remaining: number; revenue: number };
/** v422: Absagen getrennt – Dubletten (der Käufer kannte den Kontakt schon) und abgelehnt aus anderen Gründen */
export const duplicatesOf = (row: OrderFigures) => Math.min(row.rejected, row.duplicates ?? 0);
export const refusedOf = (row: OrderFigures) => Math.max(0, row.rejected - duplicatesOf(row));
/**
 * v472 (Wunsch vom 09.12.: „Mach die Push-Versuche raus, ich will die tatsächlich ausgelieferte Zahl nur sehen – wenn es diese 200 sind, soll genau das stehen.
 * Mach die Push-Versuche bei API-Fehler rein“): Die Tabelle zeigt nur noch, was beim Kunden angekommen ist – „Ausgeliefert“ (bis v471 „Angenommen“).
 * „Gepusht“, „Dublette“, „Abgelehnt“ und „Annahme“ standen von v472 bis v475 unter „API-Fehler“ → „Push-Versuche“.
 * v476 (Wunsch vom 10.12.: „Dublette und Abgelehnt sollen wieder ins Dashboard rein“ – die Push-Versuche bei „API-Fehler“ sind wieder raus): „Dublette“ und
 * „Abgelehnt“ stehen wieder neben „Ausgeliefert“, wie bis v471; „Gepusht“ und „Annahme“ bleiben draußen.
 */
/**
 * v480 (Frage vom 10.12.: „Sind die 83 nach Dubletten und Abgelehnt? … Ausgeliefert ist gleich wie immer mit Übrig, oder? … Das ist irgendwie verwirrend –
 * wie kann man das einfacher darstellen?“): Die Zahlen stehen in drei Blöcken mit eigener Überschrift. Links, was beim Käufer angekommen ist – als Rechnung
 * Ausgeliefert − Reklamiert = Übrig; daneben, was er nicht genommen hat (Dublette, Abgelehnt – nicht in „Ausgeliefert“); rechts Storno und Umsatz.
 * „Reklamiert“ zählt dafür die Reklamationen zu den ausgelieferten Leads des Zeitraums (bis v479: nach Eingang, auch zu älteren Leads) – so geht die
 * Rechnung immer auf. Reklamationen, die im Zeitraum zu älteren Leads eingingen, stehen klein darunter.
 */
/**
 * v481 (Wünsche vom 10.12.: „Schreib oben auch immer Prozentzahlen dazu“ · „Ich will, dass man die Abgelehnten direkt anklicken kann und zu API-Fehler kommt,
 * damit man sie korrigieren kann“ · „Lass Reklamiert raus … mach die Stornos = Reklamation im Menü bei uns auch“ · „Bei Storno will ich auch die Zahl sehen
 * und die Kontakte anklicken können“): „Reklamiert“ und „Übrig“ sind raus (ohne Reklamiert war Übrig immer gleich Ausgeliefert). In der obersten Zeile je
 * Kunde und in „Gesamt“ steht unter jeder Zahl ihr Anteil. „Storno“ zeigt die Zahl mit Anteil. Ein Klick auf „Abgelehnt“ führt zu „API-Fehler“ (genau diese
 * Leads, zum Korrigieren), ein Klick auf „Storno“ zu den Stornos der Plattformen im Menü „Reklamationen“.
 */
type FigureGroup = "angekommen" | "kontingent" | "nicht" | "geld";
export const ORDER_FIGURE_GROUPS: Array<{ key: FigureGroup; label: string; span: number }> = [
  { key: "angekommen", label: "Beim Käufer angekommen", span: 1 },
  { key: "nicht", label: "Nicht genommen", span: 2 },
  { key: "geld", label: "Rückmeldung und Geld", span: 2 },
  /* v527 (Wunsch vom 21.12.: Wochenkontingente – „bei den Plattformen will ich das reinschreiben … die sollen aber hier übernommen werden“)
     v584 (Bild vom 31.12., 15:31: „Schieb auch hier generell das Kontingent ganz nach rechts als rechten Parameter“): die letzte Spalte (bis v583 gleich nach „Ausgeliefert“) */
  { key: "kontingent", label: "Kontingent", span: 1 },
];
/** `of`: Grundlage des Anteils – „sent“ = alles, was an den Kunden ging (Ausgeliefert + Dublette + Abgelehnt), „accepted“ = die ausgelieferten */
const ORDER_FIGURES: Array<{ key: string; group: FigureGroup; label: string; name: string; hint: string; of?: "sent" | "accepted" }> = [
  { key: "accepted", group: "angekommen", label: "Ausgeliefert", name: "Ausgeliefert", of: "sent", hint: "Beim Käufer angekommen. Dubletten und Absagen stecken nicht darin: Die hat der Käufer nicht genommen, sie stehen rechts unter „Nicht genommen“. Der Anteil in der obersten Zeile eines Kunden: von allem, was an ihn ging (Ausgeliefert + Dublette + Abgelehnt)." },
  { key: "duplicates", group: "nicht", label: "Dublette", name: "Dublette", of: "sent", hint: "Der Käufer kannte den Kontakt schon und hat den Lead bei der Übergabe nicht genommen. Er steckt nicht in „Ausgeliefert“, kostet nichts und ist frei für andere Käufer. Der Anteil: von allem, was an den Kunden ging." },
  { key: "refused", group: "nicht", label: "Abgelehnt", name: "Abgelehnt (andere Gründe)", of: "sent", hint: "Der Käufer hat den Lead bei der Übergabe aus einem anderen Grund nicht genommen – zum Beispiel passt das Gebiet nicht oder eine Angabe fehlt. Er steckt nicht in „Ausgeliefert“ und kostet nichts. Ein Klick auf die Zahl führt zu „API-Fehler“ – genau zu diesen Leads: dort korrigieren und noch einmal ausliefern. Geht er danach raus, zählt er hier nicht mehr, sondern bei „Ausgeliefert“ (seit Version 506). Hakst du ihn dort als erledigt ab oder sperrst du den Kontakt, zählt er hier auch nicht mehr (seit Version 509) – die Zahl zeigt also genau die Absagen, die unter „API-Fehler“ noch offen sind. Der Anteil: von allem, was an den Kunden ging." },
  { key: "storno", group: "geld", label: "Storno", name: "Storno", of: "accepted", hint: "So viele ausgelieferte Leads hat die Plattform (z. B. WattFox oder Aroundhome) später storniert – für sie zahlt sie nicht. Darunter der Anteil an den ausgelieferten. Das entscheidet die Plattform, du musst nichts tun. Ein Klick auf die Zahl zeigt diese Leads im Menü „Reklamationen“ unter „Stornos der Plattformen“." },
  { key: "revenue", group: "geld", label: "Umsatz", name: "Umsatz", hint: "Preise der ausgelieferten Leads laut Auslieferung. Was Plattformen wirklich zahlen, steht oben in der Kachel „Umsatz aus Plattformen“." },
  { key: "quota", group: "kontingent", label: "diese Woche", name: "Kontingent", hint: QUOTA_HEAD_HINT }, // v584: ganz rechts
];
/** v480: erste Spalte eines Blocks – dort steht die Trennlinie */
const startsGroup = (index: number) => index > 0 && ORDER_FIGURES[index - 1].group !== ORDER_FIGURES[index].group;
/** v481: alles, was an den Kunden ging – Ausgeliefert + Dublette + Abgelehnt (im Dashboard früher „Gepusht“) */
export const sentOf = (row: OrderFigures) => row.accepted + row.rejected;
/** v481: Anteil unter einer Zahl – nur in der obersten Zeile eines Kunden und in „Gesamt“ */
const Share = ({ part, whole, title }: { part: number; whole: number; title: string }) => whole > 0 ? <small className="db-pct" title={title}>{rate(part, whole)}</small> : null;
/** v400: Erklärungen zu den Spalten links – die Überschriften sind kurz, darunter steht mehr. */
/**
 * v424 (Frage vom 02.12.: „Wieso kommt hier ‚Nicht zugeordnet‘?“ – seit v428 heißt die Zeile „Manuell ausgeliefert“): Beim Drüberfahren sagt die Zeile, warum der Lead zu keiner Bestellung zählt –
 * über eine Kette ohne Bestellung (die ältere Kette kam bis v423 zuerst dran) oder direkt gesendet.
 */
const notAssignedHint = (row: { hasChain: boolean; chainName: string | null; buyerName: string }) => row.hasChain
  ? `Über die Kette „${row.chainName ?? ""}“ an ${row.buyerName} – diese Kette gehört zu keiner Auslieferung. Seit Version 424 bekommt ein Käufer mit Auslieferung seine Leads nur noch über die Auslieferung.`
  : `Direkt an ${row.buyerName} gesendet („Ausliefern → Direkt an einen Kunden“) – ohne Auslieferung.`;
/*
 * v492 (Wunsch vom 11.12.: „Schreib einfach Lieferant und Auslieferung, mach das mal getrennt voneinander und die Lead-Kategorien neben den Zahlen …
 * guck aber trotzdem, dass man in der Zeile, wo jetzt gerade Wärmepumpe und Photovoltaik steht, trotzdem noch diese Unterteilung hat“): vier Textspalten –
 * Kunde (mit der Linie, an der seine Zeilen hängen) · Lieferant · Auslieferung · Lead-Kategorie direkt vor den Zahlen. Bis Version 491 standen Lieferant
 * und Auslieferung untereinander in einer Spalte und die Kategorie links unter dem Kunden.
 */
const ORDER_TEXT_HEADS: Array<{ label: string; hint?: string }> = [
  { label: "Kunde", hint: "Jeder Kunde steht einmal da, seine Zeilen hängen darunter an der Linie. Hat ein Kunde mehrere Zeilen, steht in seiner Zeile die Summe. „Manuell ausgeliefert“ (bis Version 427 „Nicht zugeordnet“): ohne Auslieferung an den Käufer gegangen – direkt gesendet oder über eine Kette ohne Auslieferung. Seit Version 424 bekommt ein Käufer mit Auslieferung seine Leads nur noch über die Auslieferung." },
  { label: "Lieferant", hint: "Wer die Leads geliefert hat. „direkt“: ohne Lieferkette – von Hand ausgeliefert oder direkt der Auslieferung zugeordnet. Die Lieferkette steht beim Drüberfahren." },
  { label: "Auslieferung", hint: "Über welche Auslieferung die Leads an den Kunden gingen – mit ihrem Namen, die Nummer steht beim Drüberfahren. „Manuell ausgeliefert“: ohne Auslieferung an den Käufer gegangen." },
  { label: "Lead-Kategorie", hint: "Die Kategorie der Leads dieser Zeile – seit Version 492 direkt neben den Zahlen (bis Version 491 links unter dem Kunden)." },
];
/** Anteil in Prozent mit höchstens einer Stelle nach dem Komma („83 %“, „98,8 %“) – ohne Grundlage „–“. */
export const rate = (part: number, whole: number) => whole > 0 ? `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–";
const count = (value: number) => value.toLocaleString("de-DE");
/**
 * v430 (Wunsch vom 02.12.: „ich will, dass man hier die gepushten Leads, die Dubletten – also alle Szenarien, die hier auftreten – anklicken kann, damit ich sehe, um welche
 * Leads es sich handelt“): Zahlen mit Leads dahinter sind Knöpfe – Klick zeigt die Leads (dieselbe Zählung wie in der Tabelle, neueste zuerst, Klick öffnet den Lead).
 */
export type PickFigure = "pushed" | "duplicates" | "refused" | "accepted" | "claims" | "claimed" | "remaining" | "cancelled" | /** v559 */ "validated";
export const PICK_LABEL: Record<PickFigure, string> = { pushed: "Gepusht", duplicates: "Dublette", refused: "Abgelehnt", accepted: "Ausgeliefert", claims: "Reklamationen im Zeitraum", claimed: "Reklamiert", remaining: "Übrig nach Reklamationen", cancelled: "Storniert", validated: "Validiert – diese Leads zahlt die Plattform" };
export type OrderPickState = { rowKey: string | null; figure: PickFigure; context: string; /** v469: die Summe eines Kunden – alle seine Zeilen */ buyer?: string };
/** v469: so viele Kunden zeigt die Auslieferungsverteilung zuerst – jeder Kunde ganz, mit allen seinen Zeilen (am Handy weniger, dort ist jede Zeile eine Karte) */
/** v570: Zeitpunkt eines Punkts im kleinen Verlauf – Stunde „9 Uhr“, Tag „Mo., 15.12.“ (unten kurz „15.12.“), Monat „Dez. 2026“ (unten „Dez. 26“) */
export function trendLabel(key: string, unit: "hour" | "day" | "month", short: boolean): string {
  if (unit === "hour") return `${Number(key)} Uhr`;
  if (unit === "day") { const date = new Date(`${key}T12:00:00Z`); if (Number.isNaN(date.getTime())) return key; return short ? `${key.slice(8, 10)}.${key.slice(5, 7)}.` : date.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }); }
  const month = new Date(`${key}-15T12:00:00Z`); if (Number.isNaN(month.getTime())) return key;
  return month.toLocaleDateString("de-DE", { month: "short", year: short ? "2-digit" : "numeric", timeZone: "UTC" });
}
const ORDER_GROUP_LIMIT = 10; const ORDER_GROUP_LIMIT_MOBILE = 3;
/** v481: wohin ein Klick führt – „Abgelehnt“ zu „API-Fehler“, „Storno“ zu „Reklamationen“; alle anderen Zahlen zeigen ihre Leads in einem Fenster */
const PICK_ACTION: Partial<Record<PickFigure, string>> = { refused: "in „API-Fehler“ korrigieren", cancelled: "unter „Reklamationen“ ansehen" };
export function Pick({ value, figure, onPick, children }: { value: number; figure: PickFigure; onPick?: (figure: PickFigure) => void; children: ReactNode }) {
  if (!onPick || value <= 0) return <>{children}</>;
  const what = `${count(value)} ${value === 1 ? "Lead" : "Leads"}`; const action = PICK_ACTION[figure] ?? "ansehen";
  return <button type="button" className="db-pick" title={`${PICK_LABEL[figure]}: ${what} ${action}`} aria-label={`${PICK_LABEL[figure]}: ${what} ${action}`} onClick={() => onPick(figure)}>{children}</button>;
}
/**
 * v527 (Wunsch vom 21.12.: Wochenkontingente – „bei den Plattformen will ich das reinschreiben … die sollen aber hier übernommen werden“): das Kontingent
 * einer Zeile – „61 von 100“, darunter „noch 39“ (bzw. „erfüllt“, „3 mehr“) und eine schmale Leiste wie unter „Ausgeliefert“. Ohne Kontingent ein Strich.
 */
function QuotaCell({ view, empty }: { view: QuotaView | null; empty?: ReactNode }) {
  if (!view) return <>{empty ?? <span className="db-muted" title={QUOTA_NONE_HINT}>–</span>}</>;
  const lines = quotaLines(view);
  return <span className={`db-quota${view.open ? "" : " is-done"}`} title={view.title}><b className="db-quota-num">{lines.main}</b><small className="db-quota-note">{lines.note}</small><span className="db-acc-meter db-quota-meter" aria-hidden="true"><i style={{ width: `${Math.max(3, lines.share)}%` }} /></span></span>;
}
/**
 * v480: in drei Blöcken – angekommen (Ausgeliefert) · nicht genommen (Dublette, Abgelehnt) · Rückmeldung und Geld (Storno, Umsatz) – seit v584 dahinter das Kontingent.
 * v481: `percent` – in der obersten Zeile eines Kunden und in „Gesamt“ steht unter jeder Zahl ihr Anteil; Storno zeigt die Zahl, darunter immer den Anteil.
 */
function OrderFigureCells({ row, money, onPick, percent = false, total = false, quota = null, quotaEmpty, cash = null, labels = false }: { row: OrderFigures; money: (value: number) => string; onPick?: (figure: PickFigure) => void; /** v581: „Gesamt“ – über jeder Zahl steht, was sie ist */ labels?: boolean; /** v559: Umsatz mit seiner Art (PPL, validiert, Gesamt) */ cash?: CashView | null; percent?: boolean; /** v493: Summe eines Kunden mit mehreren Zeilen – unter der Zahl steht „gesamt“ */ total?: boolean; /** v527: Kontingent dieser Zeile (aus „Plattformen“) */ quota?: QuotaView | null; /** v527: was ohne Kontingent dasteht (Standard „–“) */ quotaEmpty?: ReactNode }) {
  const sent = sentOf(row); const sentTitle = `Anteil an allem, was an den Kunden ging (${count(sent)} ${sent === 1 ? "Lead" : "Leads"}: Ausgeliefert + Dublette + Abgelehnt)`;
  // v493 (Wunsch vom 11.12.: „bei 149 und 58 – das sind ja die gesamten Leads der Kunden – da soll dabeistehen, dass es die Gesamtzahl ist“)
  const acceptedShare = total ? <small className="db-pct db-total-word" title={`Alle Zeilen des Kunden zusammen${sent > 0 ? ` · ${sentTitle}` : ""}`}>gesamt{percent && sent > 0 ? ` · ${rate(row.accepted, sent)}` : ""}</small> : percent ? <Share part={row.accepted} whole={sent} title={sentTitle} /> : null;
  return <>
    {/* v483 (Wunsch vom 10.12.: „Macht das mittig, weil wenn es so rechts ist, sieht das nicht so gut aus … die ausgelieferte Spalte“): Zahl und Anteil stehen mittig.
        v500 (Wunsch vom 13.12.: „professioneller, moderner“): statt des roten Balkens links daneben eine schmale grüne Leiste unter dem Anteil – sie zeigt denselben Anteil wie die Zahl darüber */}
    <td className="num db-center" data-label={labels ? "Beim Käufer angekommen" : undefined}><span className="db-acc"><span className="db-acc-num"><Pick value={row.accepted} figure="accepted" onPick={onPick}><b className="db-good">{count(row.accepted)}</b></Pick>{acceptedShare}{percent && sent > 0 ? <span className="db-acc-meter" aria-hidden="true"><i style={{ width: `${Math.max(3, Math.round((row.accepted / sent) * 100))}%` }} /></span> : null}</span></span></td>
    {/* v501 (Wunsch vom 13.12.: „die rechten Zeilen, da wo nicht ausgeliefert, Storno und sowas steht – Umsatz – diese Zahlen auch mittig“): alle Zahlen-Spalten mittig wie „Ausgeliefert“ */}
    <td className="num db-center db-g-start" data-label={labels ? "Dubletten" : undefined}>{duplicatesOf(row) ? <><Pick value={duplicatesOf(row)} figure="duplicates" onPick={onPick}><b className="db-dup">{count(duplicatesOf(row))}</b></Pick>{percent ? <Share part={duplicatesOf(row)} whole={sent} title={sentTitle} /> : null}</> : <span className="db-muted">–</span>}</td>
    <td className="num db-center" data-label={labels ? "Abgelehnt" : undefined}>{refusedOf(row) ? <><Pick value={refusedOf(row)} figure="refused" onPick={onPick}><b className="db-refused">{count(refusedOf(row))}</b></Pick>{percent ? <Share part={refusedOf(row)} whole={sent} title={sentTitle} /> : null}</> : <span className="db-muted">–</span>}</td>
    <td className="num db-center db-g-start" data-label={labels ? "Storno" : undefined}>{row.cancelled ? <><Pick value={row.cancelled} figure="cancelled" onPick={onPick}><b className="db-storno">{count(row.cancelled)}</b></Pick><Share part={row.cancelled} whole={row.accepted} title={`Anteil an den ${count(row.accepted)} ausgelieferten Leads`} /></> : <span className="db-muted">0</span>}</td>
    <td className="num db-center" data-label={labels ? "Umsatz" : undefined}>{cash ? <CashCell cash={cash} money={money} /> : money(row.revenue)}</td>
    {/* v584 (Bild vom 31.12., 15:31): das Kontingent ganz rechts – bis v583 gleich nach „Ausgeliefert“ */}
    <td className="num db-center db-g-start db-quota-cell" data-label={labels ? "Kontingent diese Woche" : undefined}><QuotaCell view={quota} empty={quotaEmpty} /></td>
  </>;
}
/**
 * v559 (Wunsch vom 26.12., 16:13: „Der Gesamtumsatz oben ist unten anders – aktualisier das“ und 16:17: „bei Plattformen … validiert aus den Affiliate-Programmen
 * und den Schnittstellen zu den Plattformen – bei Firmenkunden haben wir Pay per Lead … einmal validiert und einmal PPL, damit man das klar sieht, wie viel Geld
 * woraus entstanden ist“): der Umsatz je Kunde mit seiner Art. Plattformen: das validierte Geld (bis v558 stand dort 0 – ihr Geld fehlte unten);
 * Firmenkunden: PPL. „Gesamt“ = PPL + validiert = Gesamtumsatz oben. „… validiert“ anklicken zeigt die Leads, die die Plattform zahlt.
 */
type CashView = { kind: "ppl"; amount: number } | { kind: "validated"; amount: number; leads: number; onPick: () => void } | { kind: "total"; amount: number; ppl: number; validated: number; leads: number; onPick: () => void };
const PPL_HINT = "PPL – Pay per Lead: jeder ausgelieferte Lead wird bezahlt (Preis laut Auslieferung, ohne reklamierte)";
const VALIDATED_HINT = "Validiert – das Geld aus dem Partnerprogramm bzw. der Schnittstelle der Plattform für die Leads, die sie validiert hat";
function CashCell({ cash, money }: { cash: CashView; money: (value: number) => string }) {
  if (cash.kind === "ppl") return <span className="db-cash"><b>{money(cash.amount)}</b><small title={PPL_HINT}>PPL</small></span>;
  if (cash.kind === "validated") return <span className="db-cash"><b>{money(cash.amount)}</b><small title={VALIDATED_HINT}>{cash.leads ? <button type="button" className="db-cash-link" onClick={cash.onPick}>{count(cash.leads)} validiert</button> : "validiert"}</small></span>;
  // „Gesamt“: schmal in der Spalte – die Aufteilung PPL + validiert steht beim Drüberfahren (bis v574 zusätzlich als Satz darunter)
  return <span className="db-cash is-total" title={`${money(cash.ppl)} PPL + ${money(cash.validated)} validiert`}><b>{money(cash.amount)}</b></span>;
}
/** Dieselben Angaben für die Karten am Handy */
const cashFacts = (cash: CashView | null | undefined, row: OrderFigures, money: (value: number) => string): Array<[string, string, PickFigure?, number?, boolean?]> => {
  if (!cash) return [["Umsatz", money(row.revenue)]];
  if (cash.kind === "ppl") return [["Umsatz (PPL)", money(cash.amount)]];
  if (cash.kind === "validated") return [["Umsatz (validiert)", cash.leads ? `${money(cash.amount)} · ${count(cash.leads)} validiert` : money(cash.amount), "validated", cash.leads, true]]; // v561: wie am Rechner „… € · 6 validiert“
  // v561 (Wunsch vom 26.12., 21:08: „Schreib bei PPL Firmenkunden dazu und bei validiert Plattformen“)
  return [["Umsatz", money(cash.amount)], ["davon PPL (Firmenkunden)", money(cash.ppl)], ["davon validiert (Plattformen)", money(cash.validated), "validated", cash.leads]];
};
/**
 * v530 (Wunsch vom 21.12., 16:59: „… beim Dashboard bei der mobilen Version auch bei den Dubletten abgelehnt … die prozentuale Anzahl … wie beim Dashboard am PC“):
 * auf dem Handy hinter der Zahl ihr Anteil – wie am Rechner unter der Zahl: Anteil an allem, was an den Kunden ging (Ausgeliefert + Dublette + Abgelehnt).
 */
const countWithShare = (part: number, whole: number) => part ? `${count(part)} · ${rate(part, whole)}` : count(part);
/** Dieselben Zahlen als Paare für die Karten auf dem Handy – mit der Zahl dahinter (v430: anklickbar wie in der Tabelle). v530: das fünfte Feld lässt den Wert umbrechen (Kontingent). */
const orderFigureFacts = (row: OrderFigures, money: (value: number) => string, /** v527 */ quota: QuotaView | null = null, /** v559 */ cash: CashView | null = null): Array<[string, string, PickFigure?, number?, boolean?]> => [
  // v481: ohne „Reklamiert“ und „Übrig“ – Ausgeliefert steht groß oben auf der Karte, darunter was nicht genommen wurde, dann Storno (Zahl und Anteil)
  ["Nicht genommen: Dublette", countWithShare(duplicatesOf(row), sentOf(row)), "duplicates", duplicatesOf(row)], ["Nicht genommen: Abgelehnt", countWithShare(refusedOf(row), sentOf(row)), "refused", refusedOf(row)],
  ["Storno", row.cancelled ? `${count(row.cancelled)} · ${rate(row.cancelled, row.accepted)}` : "0", "cancelled", row.cancelled], ...cashFacts(cash, row, money),
  // v527: Kontingent aus „Plattformen“ – nur wenn es für diese Zeile eins gibt
  // v530: der Wert bricht um, statt abgeschnitten zu werden („… von 25 · noch …“ war auf dem Handy nur halb zu lesen)
  ...(quota ? [["Kontingent", quotaText(quota), undefined, undefined, true] as [string, string, PickFigure?, number?, boolean?]] : []),
];

/**
 * v511 (Wunsch vom 14.12., 18:35: „Auf dem Handy sehe ich bei der Lead-Auslieferung nicht die gesamte Anzahl, die fehlt – füg die wieder hinzu“): Auf dem Handy
 * steht die Summe über alle Kunden ganz oben als eigene Karte „Gesamt“ – dieselben Zahlen wie die Zeile „Gesamt“ unten in der Tabelle am Rechner (auch wenn
 * nur ein Teil der Kunden aufgeklappt ist). Ein Tipp auf eine Zahl zeigt die Leads dahinter, wie in der Tabelle.
 */
function OrderTotalCard({ totals, customers, money, onPick, quota = null, cash = null }: { totals: OrderFigures; customers: number; money: (value: number) => string; onPick: (figure: PickFigure) => void; /** v527 */ quota?: QuotaView | null; /** v559 */ cash?: CashView | null }) {
  const sent = sentOf(totals);
  return <li className="order-card order-card-total is-simple" aria-label="Gesamt – alle Kunden"><div className="order-card-head"><div className="min-w-0"><strong>Gesamt</strong><small>{customers === 1 ? "1 Kunde" : `alle ${count(customers)} Kunden`}{sent > 0 ? ` · ${rate(totals.accepted, sent)} angekommen` : ""}{/* v537 (Wunsch vom 21.12., 22:39: „… bei der mobilen Ansicht auch die gesamtprozentuale Anzahl der Dubletten“) */ sent > 0 && duplicatesOf(totals) > 0 ? ` · ${rate(duplicatesOf(totals), sent)} Dubletten` : ""}</small></div><div className="order-card-count"><b><Pick value={totals.accepted} figure="accepted" onPick={onPick}>{count(totals.accepted)}</Pick></b><span>ausgeliefert</span></div></div>
    {/* v569: oben nur das Wichtigste – drei Zahlen als Kästchen, Umsatz in einer Zeile, Kontingent als Balken; alle Zahlen nach einem Tipp auf „Alle Zahlen“.
        v584 (31.12., 15:31: „das Kontingent ganz nach rechts als rechten Parameter“): wie in der Tabelle am Rechner steht das Kontingent zuletzt */}
    <MobileChips figures={totals} onPick={onPick} />
    {cash ? <MobileCash cash={cash} money={money} /> : null}
    {quota ? <MobileQuota quota={quota} /> : null}
    <details className="oc-more"><summary>Alle Zahlen</summary><div className="order-card-meta">{orderFigureFacts(totals, money, quota, cash).map(([label, value, figure, amount, wrap]) => <Fragment key={label}><span>{label}</span><b className={wrap ? "is-wrap" : undefined}>{figure && amount ? <Pick value={amount} figure={figure} onPick={onPick}>{value}</Pick> : value}</b></Fragment>)}</div></details></li>;
}
/**
 * v569 (Bild vom 28.12., 15:54: „Mach diese Ansicht einfacher, übersichtlicher, simpler auf mobiler Ansicht – das ist zu anstrengend zum Lesen“):
 * die Karten der Auslieferungsverteilung auf dem Handy – je Karte die große Zahl, das Kontingent als Balken, Dubletten · Abgelehnt · Storno als drei
 * Kästchen und der Umsatz in einer Zeile. Alles Weitere steht unter „Alle Zahlen“; die einzelnen Auslieferungen eines Kunden nach einem Tipp.
 */
function MobileQuota({ quota }: { quota: QuotaView }) {
  const lines = quotaLines(quota); const share = lines.share;
  return <div className={`oc-quota${quota.accepted >= quota.amount ? " is-full" : ""}`} title={quota.title}><span className="oc-quota-text"><b>Kontingent</b> {lines.main}</span><span className="oc-quota-bar" role="progressbar" aria-label={`Kontingent: ${share} %`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share}><i style={{ width: `${share}%` }} /></span><small>{lines.note}</small></div>;
}
function MobileChips({ figures, onPick }: { figures: OrderFigures; onPick?: (figure: PickFigure) => void }) {
  const sent = sentOf(figures); const duplicates = duplicatesOf(figures); const refused = refusedOf(figures);
  // je Kästchen: oben die Bezeichnung, groß die Zahl (antippbar), klein darunter ihr Anteil – Dublette und Abgelehnt an allem, was an den Kunden ging, Storno an den ausgelieferten
  const chip = (label: string, amount: number, share: string, figure: PickFigure) => <span className={`oc-chip${amount ? " has-value" : ""}`}><small>{label}</small><b>{amount && onPick ? <Pick value={amount} figure={figure} onPick={onPick}>{count(amount)}</Pick> : count(amount)}</b>{amount ? <em>{share}</em> : null}</span>;
  return <div className="oc-chips">{chip("Dubletten", duplicates, rate(duplicates, sent), "duplicates")}{chip("Abgelehnt", refused, rate(refused, sent), "refused")}{chip("Storno", figures.cancelled, rate(figures.cancelled, figures.accepted), "cancelled")}</div>;
}
function MobileCash({ cash, money }: { cash: CashView; money: (value: number) => string }) {
  return <div className="oc-cash"><span>Umsatz</span>{cash.kind === "total" ? <><b>{money(cash.amount)}</b><small><span title={PPL_HINT}>PPL {money(cash.ppl)}</span> · {cash.leads ? <button type="button" className="db-cash-link" onClick={cash.onPick} title={VALIDATED_HINT}>validiert {money(cash.validated)}</button> : <span title={VALIDATED_HINT}>validiert {money(cash.validated)}</span>}</small></> : <CashCell cash={cash} money={money} />}</div>;
}
/** v499: Zustand einer Schnittstelle auf der Karte „Integrationsgesundheit“ – dieselben Wörter wie unter „API-Fehler“ */
const HEALTH_WORD: Record<ApiHealthState, string> = { gut: "läuft", unbekannt: "wartet", warnung: "prüfen", gestoert: "gestört" };
const HEALTH_CLASS: Record<ApiHealthState, string> = { gut: "is-ok", unbekannt: "is-ok is-wait", warnung: "is-warn", gestoert: "is-warn is-broken" };
/** v476: Zeiträume, die bis „jetzt“ reichen – sie gehen mit der Zeit (siehe `clock` im Dashboard) */
const RUNNING_PERIODS = new Set<DashboardPeriod>(["today", "week", "month", "last_7", "last_30", "all", "since"]);
/** v503: Einheit des kleinen Graphen je Art des Zeitraums – „Diese Woche“ am Montagmorgen zeigt trotzdem die Tage; die übrigen wählt der Server nach der Länge */
const SPARK_UNIT: Partial<Record<DashboardPeriod, "hour" | "day">> = { today: "hour", yesterday: "hour", day: "hour", week: "day", last_week: "day", last_two_weeks: "day", month: "day", last_month: "day" };
/** v409: dazu „Firmenkunden“ – in der Adresse ?page=Dashboard&tab=firmenkunden (die Plattformen bleiben ?page=Statistik) */
type DashboardTab = "uebersicht" | "firmenkunden" | "statistik";
const readTab = (initial: DashboardTab): DashboardTab => { if (initial !== "uebersicht") return initial; try { return new URLSearchParams(window.location.search).get("tab") === "firmenkunden" ? "firmenkunden" : initial; } catch { return initial; } };
export default function LiveDashboard({ setPage, initialTab = "uebersicht" }: { setPage: (page: "Leads" | "Statistik" | "API-Fehler" | "Reklamationen", param?: string, value?: string | number) => void; initialTab?: DashboardTab }) {
  // Zwei Reiter: „Übersicht“ (Kennzahlen → Bestellverteilung → Stundenverlauf → Karte → Lead-Puls; seit v412 der Stundenverlauf vor der Karte) und „Plattformen“ (hieß bis v376 „Statistik“, bis v399 „Integrationen“ – in der Adresse und im Code heißt der Reiter weiter so: ?page=Statistik).
  // Zeitraum + Sparten gelten seit v400 für beide Reiter (Übersicht und Plattformen) – eine Leiste oben.
  const [tab, setTabState] = useState<DashboardTab>(() => readTab(initialTab));
  const setTab = (next: DashboardTab) => { setTabState(next); window.scrollTo({ top: 0 }); try { const url = new URL(window.location.href); url.searchParams.set("page", next === "statistik" ? "Statistik" : "Dashboard"); if (next === "firmenkunden") url.searchParams.set("tab", "firmenkunden"); else url.searchParams.delete("tab"); window.history.replaceState(window.history.state, "", url.toString()); } catch { /* ignorieren */ } };
  useEffect(() => { setTabState(readTab(initialTab)); }, [initialTab]);
  // Zeitraum: per Adresse vorgebbar (?period=all), sonst gemerkte Wahl, sonst „Heute“ (Chat-Demo zeigt die gesamte Zeitspanne)
  const [period, setPeriodState] = useState<DashboardPeriod>(() => { const allowed: DashboardPeriod[] = PERIOD_OPTIONS.map(([key]) => key); const fromUrl = new URLSearchParams(window.location.search).get("period") as DashboardPeriod | null; if (fromUrl && allowed.includes(fromUrl)) return fromUrl; try { const stored = window.localStorage.getItem("tanesco.dashboard-period") as DashboardPeriod | null; if (stored && allowed.includes(stored)) return stored; } catch { /* ignorieren */ } return (window as { __demoSearch?: unknown }).__demoSearch ? "all" : "today"; });
  const setPeriod = (next: DashboardPeriod) => { setPeriodState(next); writeParam("period", next); try { window.localStorage.setItem("tanesco.dashboard-period", next); } catch { /* ignorieren */ } };
  const defaultPeriod: DashboardPeriod = (window as { __demoSearch?: unknown }).__demoSearch ? "all" : "today";
  // v400: „Zeitraum nach“ der Plattformen (Zustell-, Transaktions-, Bearbeitungs- oder Auszahlungsdatum) – steht in derselben Leiste
  // (nur in der Adresse, nicht gemerkt – sonst stünden die Zahlen später unbemerkt nach einem anderen Datum)
  const [basis, setBasisState] = useState<ReportBasis>(() => { const fromUrl = new URLSearchParams(window.location.search).get("basis"); return REPORT_BASES.some((item) => item.key === fromUrl) ? fromUrl as ReportBasis : "delivery"; });
  const setBasis = (next: ReportBasis) => { setBasisState(next); writeParam("basis", next === "delivery" ? null : next); };
  const [custom, setCustom] = useState<CustomRange>(loadCustomRange);
  const updateCustom = (patch: Partial<CustomRange>) => setCustom((current) => { const next = { ...current, ...patch }; try { window.localStorage.setItem(CUSTOM_RANGE_KEY, JSON.stringify(next)); } catch { /* ignorieren */ } return next; });
  const [open, setOpen] = useState<OpenRange>(loadOpenRange);
  const updateOpen = (patch: Partial<OpenRange>) => setOpen((current) => { const next = { ...current, ...patch }; try { window.localStorage.setItem(OPEN_RANGE_KEY, JSON.stringify(next)); } catch { /* ignorieren */ } return next; });
  // Sparten (v396): keine, eine oder mehrere – leer = alle; gemerkt wie der Zeitraum, jede Änderung lädt sofort
  const [categoryIds, setCategoryIdsState] = useState<number[]>(() => { try { const stored = JSON.parse(window.localStorage.getItem("tanesco.dashboard-categories") ?? "[]") as unknown; return Array.isArray(stored) ? stored.filter((value): value is number => Number.isInteger(value) && value > 0) : []; } catch { return []; } });
  const setCategoryIds = (next: number[]) => { setCategoryIdsState(next); try { window.localStorage.setItem("tanesco.dashboard-categories", JSON.stringify(next)); } catch { /* ignorieren */ } };
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false });
  // v432: Kunden – alle, alle Firmenkunden, alle Plattformen oder einzelne; gemerkt wie die Sparten. Gewählte Kunden, die es nicht mehr gibt, fallen weg.
  const [customerPick, setCustomerPickState] = useState<CustomerScope | null>(loadCustomerPick);
  const setCustomerPick = (next: CustomerScope | null) => { setCustomerPickState(next); try { if (next) window.localStorage.setItem(CUSTOMER_KEY, JSON.stringify(next)); else window.localStorage.removeItem(CUSTOMER_KEY); } catch { /* ignorieren */ } };
  const customerList = trpc.leadops.dashboardCustomers.useQuery(undefined, { retry: false });
  const customerChoices = useMemo(() => customerList.data?.customers ?? [], [customerList.data]);
  const customers = useMemo(() => customerList.data ? normalizeCustomerScope(customerPick, customerChoices) : null, [customerPick, customerList.data, customerChoices]);
  // gemerkte Kunden: erst laden, wenn die Liste da ist – sonst stünden kurz die Zahlen aller Kunden da
  const customersReady = !customerPick || Boolean(customerList.data) || Boolean(customerList.error);
  const customerInput = customers ?? undefined; const sides = customerSides(customers); const customerText = customers ? customerScopeLabel(customers, customerChoices) : "";
  // v436 (Wunsch vom 03.12.): Die Reiter „Firmenkunden“ und „Plattformen“ haben ihr eigenes Feld „Kunden“ – nur mit den Kunden dieser Seite, jede
  // Wahl für sich gemerkt (leer = alle). Die Wahl der Übersicht gilt dort nicht.
  const [firmPick, setFirmPickState] = useState<string[]>(() => loadSidePick(FIRM_PICK_KEY)); const [platformPick, setPlatformPickState] = useState<string[]>(() => loadSidePick(PLATFORM_PICK_KEY));
  const setFirmPick = (next: string[]) => { setFirmPickState(next); saveSidePick(FIRM_PICK_KEY, next); }; const setPlatformPick = (next: string[]) => { setPlatformPickState(next); saveSidePick(PLATFORM_PICK_KEY, next); };
  const firmScope = useMemo(() => sideScope("firma", firmPick, customerList.data ? customerChoices : null), [firmPick, customerList.data, customerChoices]);
  const platformScope = useMemo(() => sideScope("plattform", platformPick, customerList.data ? customerChoices : null), [platformPick, customerList.data, customerChoices]);
  const firmsReady = !firmPick.length || Boolean(customerList.data) || Boolean(customerList.error); const platformsReady = !platformPick.length || Boolean(customerList.data) || Boolean(customerList.error);
  // v445 (Wunsch vom 06.12.: „Bau hier noch einen Lieferanten-Filter ein“): Lieferanten – alle oder einzelne; gemerkt wie die Sparten, gilt in allen Reitern
  const [supplierPick, setSupplierPickState] = useState<string[]>(() => loadSidePick(SUPPLIER_KEY));
  const setSupplierPick = (next: string[]) => { setSupplierPickState(next); saveSidePick(SUPPLIER_KEY, next); };
  const supplierList = trpc.leadops.dashboardSuppliers.useQuery(undefined, { retry: false });
  const supplierChoices = useMemo(() => supplierList.data?.suppliers ?? [], [supplierList.data]);
  const suppliers = useMemo(() => normalizeSupplierPick(supplierPick, supplierList.data ? supplierChoices : null), [supplierPick, supplierList.data, supplierChoices]);
  // gemerkte Lieferanten: erst laden, wenn die Liste da ist – sonst stünden kurz die Zahlen aller Lieferanten da
  const suppliersReady = !supplierPick.length || Boolean(supplierList.data) || Boolean(supplierList.error);
  const supplierInput = suppliers ?? undefined; const supplierText = suppliers ? supplierPickLabel(suppliers, supplierChoices) : "";
  const filtersReady = customersReady && suppliersReady;
  const overview = tab === "uebersicht"; // v436: die Zahlen der Übersicht laden nur in der Übersicht – vorher liefen sie in den anderen Reitern bei jeder Wahl mit
  // v476 (Wunsch vom 10.12.: „der Stundenverlauf ist auch nicht akkurat mit dem, was wir tatsächlich ausliefern“): Zeiträume bis „jetzt“ (Heute, Diese Woche …) gehen
  // mit der Zeit – bis v475 zählte das Dashboard nur bis zu dem Moment, in dem der Zeitraum gewählt wurde. Neu gerechnet alle zwei Minuten und beim Zurückkommen auf die Seite.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { if (!overview || !RUNNING_PERIODS.has(period)) return; const tick = () => { if (document.visibilityState !== "hidden") setClock(Date.now()); }; const timer = window.setInterval(tick, 120_000); document.addEventListener("visibilitychange", tick); return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); }; }, [overview, period]);
  const range = useMemo(() => barRange(period, custom, open), [period, custom, open, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  // gewählte Sparten, die es (noch) gibt – leer = alle
  const pickedIds = useMemo(() => categoryIds.filter((id) => !categories.data || categories.data.some((category) => category.id === id)), [categoryIds, categories.data]);
  const scopeIds = pickedIds.length && pickedIds.length !== categories.data?.length ? pickedIds : undefined;
  const input = useMemo(() => ({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput }), [range, scopeIds, customerInput, supplierInput]);
  // v476: Geht nur die Uhr weiter (dieselben Filter), bleiben die Zahlen stehen, bis die neuen da sind – kein Flackern alle zwei Minuten. Nach einer neuen Wahl wie bisher „wird geladen“.
  const filterKey = JSON.stringify([period, custom, open, scopeIds ?? null, customerInput ?? null, supplierInput ?? null]); const shownFilters = useRef(filterKey);
  useEffect(() => { shownFilters.current = filterKey; }, [filterKey]);
  const keepOnTick = filterKey === shownFilters.current;
  const dashboard = trpc.leadops.dashboard.useQuery(range.valid ? { from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput } : { customers: customerInput, suppliers: supplierInput }, { retry: false, enabled: overview && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined }); // Lead-Puls folgt Zeitraum, Sparten, Kunden und Lieferanten
  const statistics = trpc.leadops.statistics.useQuery(input, { retry: false, enabled: overview && range.valid && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined });
  // v503: der kleine Graph in „Ausgelieferte Leads“ folgt dem Zeitraum oben – Heute, Gestern, ein Tag je Stunde; Wochen und Monate je Tag; sonst nach der Länge
  // (ein Tag je Stunde, bis 62 Tage je Tag, länger je Monat – bei „Gesamt“ und „Erstellt vor“ ab dem ersten Lead; das wählt der Server: „auto“). Bis v502 immer 0–23 Uhr über alle Tage.
  const spark = trpc.leadops.deliverySeries.useQuery({ from: range.from, until: range.until, unit: SPARK_UNIT[period] ?? "auto", categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput }, { retry: false, enabled: overview && range.valid && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined });
  const orderDistribution = trpc.leadops.orderDeliveryStatistics.useQuery({ from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput }, { retry: false, enabled: overview && range.valid && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined });
  const revenue = trpc.leadops.revenueSplit.useQuery(input, { retry: false, enabled: overview && range.valid && filtersReady, placeholderData: keepOnTick ? (previous) => previous : undefined }); // v400: Umsatz aus Firmenkunden und aus Plattformen
  const scopeText = scopeIds ? categorySummary(categories.data ?? [], scopeIds) : "";
  const [mobile, setMobile] = useState(() => isMobileViewport()); const [showAllOrders, setShowAllOrders] = useState(false); /* v569 */ const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set()); const toggleGroup = (key: string) => setOpenGroups((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const [pick, setPick] = useState<OrderPickState | null>(null); // v430: Leads hinter einer Zahl der Auslieferungsverteilung
  const utils = trpc.useUtils(); const [jumping, setJumping] = useState(false);
  // v481: „Abgelehnt“ führt zu „API-Fehler“ (genau diese Leads – dort korrigieren und noch einmal ausliefern), „Storno“ zu den Stornos der Plattformen
  // im Menü „Reklamationen“. Die Leads kommen aus derselben Zählung wie die Zahl; alle anderen Zahlen zeigen ihre Leads wie bisher in einem Fenster.
  const openFigure = (state: OrderPickState) => {
    if (state.figure !== "refused" && state.figure !== "cancelled") { setPick(state); return; }
    if (!range.valid || jumping) return; setJumping(true);
    utils.leadops.orderDistributionLeads.fetch({ from: range.from ?? undefined, until: range.until ?? undefined, categoryIds: scopeIds, rowKey: state.rowKey, buyer: state.buyer, figure: state.figure, customers: customerInput, suppliers: supplierInput })
      .then((data) => {
        const ids = Array.from(new Set(data.items.map((item) => item.publicId).filter((id): id is string => Boolean(id))));
        if (!ids.length) { toast.message("Hier stehen keine Leads mehr – die Zahl ist inzwischen 0."); return; }
        if (state.figure === "refused") setPage("API-Fehler", "abgelehnt", ids.join(",")); else setPage("Reklamationen", "storno", ids.join(","));
      })
      .catch((error: unknown) => toast.error(`Die Leads konnten nicht geladen werden: ${error instanceof Error ? error.message : "unbekannter Fehler"}`))
      .finally(() => setJumping(false));
  };
  // v469: je Kunde zusammen – jeder Kunde einmal, darunter seine Zeilen; die stärksten Kunden zuerst
  // v527: Kontingente aus „Plattformen“ – unabhängig vom Zeitraum oben (laufende Woche usw.), jede Minute frisch
  const quotaInfo = trpc.leadops.dashboardQuotas.useQuery(undefined, { retry: false, enabled: overview, refetchInterval: 60_000 });
  const quotaItemsList: QuotaItem[] = quotaInfo.data?.items ?? [];
  // v528 (Wunsch vom 21.12., 15:47): Firmenkunden – „eintragen“ öffnet das Fenster gleich hier (Plattformen weiter unter „Plattformen“)
  const firmQuotaList = trpc.leadops.firmQuotas.useQuery(undefined, { retry: false, enabled: overview });
  // v535 (Wunsch vom 21.12., 20:08: „… da wo du die Initialen genommen hast … mach dort das Profilbild rein, welches ich bei Kunden angelegt habe“): Bild des Kunden
  // wie unter „Kunden“ (über Firma oder Name) – ohne Bild bleibt das Kürzel. 20:09: „… etwas schmaler … wenn wir noch mehrere Kunden reinmachen, ist diese Liste
  // viel zu groß“: ab sieben Kunden je Seite die ersten fünf, der Rest auf Klick
  const buyerPicture = useBuyerAvatar(); const [whomOpen, setWhomOpen] = useState<Record<string, boolean>>({});
  const firms = firmQuotaList.data?.firms ?? []; const [quotaFirm, setQuotaFirm] = useState<string | null>(null);
  const platformTargets = firmQuotaList.data?.platforms ?? []; // v530: „eintragen“ auch bei Plattformen gleich hier
  // v536 (Wunsch vom 21.12., 20:13): Kategorien immer in derselben Reihenfolge – Photovoltaik, Wärmepumpe, dann wie unter „Lead-Kategorien“; nie nach Menge
  const rankCategory = useMemo(() => categoryRanker(categories.data ?? []), [categories.data]);
  const orderGroups = useMemo(() => groupOrderRows(orderDistribution.data?.rows ?? [], rankCategory), [orderDistribution.data, rankCategory]); const orderRowCount = orderDistribution.data?.rows.length ?? 0;
  const quotaTotal = useMemo(() => totalQuota(orderGroups.map((group) => customerQuota(customerQuotas(quotaItemsList, group.buyerName)))), [orderGroups, quotaItemsList]);
  const groupLimit = mobile ? ORDER_GROUP_LIMIT_MOBILE : ORDER_GROUP_LIMIT; const shownGroups = shownOrderGroups(orderGroups, groupLimit, showAllOrders); const moreGroups = orderGroups.length > groupLimit;
  useEffect(() => { if (typeof window.matchMedia !== "function") return; const media = window.matchMedia("(max-width: 760px)"); const onChange = () => setMobile(media.matches); media.addEventListener("change", onChange); return () => media.removeEventListener("change", onChange); }, []);
  const money = (value: number) => value.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  // v499 (Bild vom 13.12.: „hier sind aktive APIs, nur die werden nicht angezeigt“): dieselben Schnittstellen wie unter „API-Fehler“ – bis v498 nur die alten Partner-Schnittstellen
  const integrations = trpc.leadops.interfaceHealth.useQuery(undefined, { retry: false, enabled: overview, refetchInterval: 60_000 });
  // Ausgeliefert, Umsatz und Reklamationen nach dem Zeitpunkt der Auslieferung bzw. Reklamation (nicht nach dem Eingang des Leads) – solange sie laden, steht „–“
  const current = statistics.data ? { delivered: statistics.data.delivered, revenue: statistics.data.revenue, duplicates: statistics.data.duplicates, claimed: statistics.data.claims } : null;
  // v503: der Lead-Verlauf (bis v502 „Stundenverlauf“) steht in LeadTimeline.tsx – mit eigener Wahl Tag, Woche, Monat, Jahr
  const recent = dashboard.data?.leads; const pulseTotal = dashboard.data?.leadTotal ?? recent?.length ?? 0; const pulseDay = dashboard.data?.leadsLast24h ?? 0;
  const greeting = dashboardGreeting(new Date().getHours());
  const health = useMemo(() => { const data = integrations.data; if (!data) return { total: 0, healthy: 0, warnings: 0, broken: 0, rows: [] as Array<{ id: string; name: string; state: ApiHealthState; title: string }> }; return { total: data.total, healthy: data.good + data.waiting, warnings: data.shaky + data.broken, broken: data.broken, rows: data.rows.map((row) => ({ id: row.key, /* v518: alle Schnittstellen – bis v517 nur die ersten 4, dann „und … weitere“ */ name: row.detail && row.kind === "kaeufer" ? `${row.name} · ${row.detail}` : row.name, state: row.state, title: row.stateText })) }; }, [integrations.data]);
  // Zeichen und Farbe je Kategorie (für Filter, Bestellverteilung und Lead-Puls)
  const look = (id: number | null | undefined) => { const category = categories.data?.find((row) => row.id === id); return { emoji: category ? categoryEmoji(category) : "", color: category ? categoryColor(category) : undefined }; };
  // Leiste: Was sagt die Zahl? Schnitt je Tag, Erlös je Lead, Anteile
  const days = period === "all" || range.open === "before" || !range.valid ? 0 : rangeDayCount(range.from, range.until); const ready = range.valid && current; // „Gesamt“ und „Erstellt vor“ haben keinen Anfang – kein Schnitt je Tag
  const delivered = current?.delivered ?? 0;
  // v399: welche Lead-Kategorien ausgeliefert wurden – seit v408 je Seite (an Firmenkunden, an Plattformen): je Sparte jeder Lead einmal, die stärkste zuerst
  // v481 (Wunsch vom 10.12.: „Schreib hinter 245 Leads und hinter 127 Leads, wie viele PV und wie viele WP es sind – nicht unten alles zusammen“): je Kunde
  // seine Sparten hinter der Zahl – mit dem Kürzel der Sparte (PV, WP), sonst ihrem Namen. Bis v480 standen die Sparten aller Kunden zusammen darunter.
  // v482 (Wunsch vom 10.12.: „PV und WP sollen rechts von der Gesamtsumme stehen, nicht unter der Summe“): Name · Zahl · Sparten in einer Zeile, die Spalten
  // untereinander bündig. Ist nur eine Seite zu sehen (Filter „Kunden“), nimmt sie die ganze Breite. Ist eine Seite schmal, steht der Name darüber – Zahl
  // und Sparten bleiben nebeneinander (Gestaltung in bausteine.css, Abschnitt „v482“).
  const shortCategory = (categoryId: number | null) => { const category = categories.data?.find((item) => item.id === categoryId); const code = category?.shortcode?.trim(); return code && code.length <= 4 ? code : category?.name ?? "ohne Kategorie"; };
  const categoryWord = (categoryId: number | null) => categories.data?.find((item) => item.id === categoryId)?.name ?? "ohne Kategorie";
  // v484 (Wunsch vom 10.12.: „Wenn ich hier Photovoltaik auswähle, will ich, dass auch oben links nur Photovoltaik angezeigt wird“): Die gewählten Kategorien
  // stehen in der Kachel „Ausgelieferte Leads“ unter ihrem Namen. Ist genau eine gewählt, fällt „151 PV“ hinter jedem Kunden weg – es wäre dieselbe Zahl noch einmal.
  const pickedCategories = scopeIds ? byCategoryOrder((categories.data ?? []).filter((category) => scopeIds.includes(category.id)), (category) => rankCategory(category.id)) : [];
  const onlyOneCategory = pickedCategories.length === 1;
  const scopeChips = pickedCategories.length ? <span className="db-stat-scope" title={`Nur ${pickedCategories.map((category) => category.name).join(", ")}`}>{pickedCategories.length <= 3 ? pickedCategories.map((category) => <span key={category.id} className="dash-pill cat-strong" data-emoji={categoryEmoji(category) || undefined} style={catPill(categoryColor(category))}>{category.name}</span>) : <span className="dash-pill db-scope-more">{pickedCategories.length} Kategorien</span>}</span> : null;
  // v534 (Wunsch vom 21.12., 19:36: „mach hier diese Darstellung moderner, professioneller, epischer“): die Sparten eines Kunden als Schilder in ihrer Farbe mit
  // Zeichen („☀ 331 PV“) – der Text bleibt „331 PV · 73 WP“ (der Punkt dazwischen ist nur noch für Vorleser und Kopieren da)
  const whomCategories = (cats: Array<{ categoryId: number | null; leads: number }> | undefined) => { const shown = onlyOneCategory ? [] : byCategoryOrder((cats ?? []).filter((cat) => cat.leads > 0), (cat) => rankCategory(cat.categoryId)); return shown.length ? <span className="db-split-whom-cats" title={shown.map((cat) => `${categoryWord(cat.categoryId)}: ${leadsWord(cat.leads)}`).join(" · ")}>{shown.map((cat, index) => { const category = categories.data?.find((item) => item.id === cat.categoryId); return <Fragment key={cat.categoryId ?? "ohne"}>{index ? <span className="db-whom-sep" aria-hidden="true">{"\u00a0· "}</span> : null}<span className="db-whom-chip" data-emoji={category ? categoryEmoji(category) || undefined : undefined} style={category ? ({ "--c": categoryColor(category) } as CSSProperties) : undefined}>{`${cat.leads.toLocaleString("de-DE")} ${shortCategory(cat.categoryId)}`}</span></Fragment>; })}</span> : null; };
  /** v534: Kürzel für das Schild vor dem Namen – „Around Home GmbH“ → „AH“, „Wattfox GmbH“ → „WA“ (ohne GmbH, AG …) */
  const whomMono = (name: string) => { const words = name.replace(/\b(gmbh|mbh|ag|kg|ug|gbr|ohg|se|co|inc|ltd)\b\.?/gi, " ").split(/[\s&+·,/-]+/).filter((word) => /[0-9A-Za-zÄÖÜäöüß]/.test(word)); return (words.length >= 2 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? name).slice(0, 2)).toUpperCase(); };
  /** v534: Anteil an dieser Seite („91 %“, unter 10 % mit einer Stelle) */
  // v409: kleiner Graph oben rechts in „Ausgelieferte Leads“ – v503: je Stunde, Tag oder Monat wie der Zeitraum oben; was noch kommt (Stunden nach jetzt, Tage nach heute), fehlt
  const sparkUnit = (spark.data?.[0]?.key.length ?? 2) === 2 ? "hour" : spark.data![0].key.length === 10 ? "day" : "month"; // Stunde „09“, Tag „2026-12-13“, Monat „2026-12“
  const sparkNow = new Date(clock); const sparkToday = berlinDayKey(sparkNow); const sparkPoints = (spark.data ?? []).filter((bucket) => sparkUnit === "hour" ? !(berlinDayKey(range.from) === sparkToday && Number(bucket.key) > berlinHour(sparkNow)) : sparkUnit === "day" ? bucket.key <= sparkToday : bucket.key <= sparkToday.slice(0, 7));
  const hours = sparkPoints.map((bucket) => bucket.delivered); const sparkTitle = sparkUnit === "hour" ? "Verteilung über den Tag (0–23 Uhr)" : sparkUnit === "day" ? "Je Tag im Zeitraum" : "Je Monat im Zeitraum";
  // v570: Beschriftung des kleinen Verlaufs – je Punkt für den Hinweis beim Drüberfahren, unten erster und letzter Zeitpunkt, in der Mitte der Durchschnitt
  const sparkLabels = sparkPoints.map((bucket) => trendLabel(bucket.key, sparkUnit, false)); const sparkEnds: [string, string] = sparkPoints.length ? [trendLabel(sparkPoints[0].key, sparkUnit, true), trendLabel(sparkPoints[sparkPoints.length - 1].key, sparkUnit, true)] : ["", ""];
  const sparkAverage = hours.length ? hours.reduce((sum, value) => sum + value, 0) / hours.length : 0; const sparkAverageText = `Ø ${sparkAverage.toLocaleString("de-DE", { maximumFractionDigits: sparkAverage < 10 ? 1 : 0 })} je ${sparkUnit === "hour" ? "Stunde" : sparkUnit === "day" ? "Tag" : "Monat"}`;
  const toTimeline = () => document.getElementById("dashboard-stundenverlauf")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const trend = hours.length > 1 && hours.some((value) => value > 0) ? <button type="button" className="db-trend" aria-label={`${sparkTitle}, ${sparkAverageText} – zum Lead-Verlauf mit Datum und Zahlen`} title="Klick: zum Lead-Verlauf mit Datum und Zahlen" onClick={toTimeline}><TrendSpark values={hours} labels={sparkLabels} title={sparkTitle} average={sparkAverage} className="db-spark" /><span className="db-trend-axis" aria-hidden="true"><span>{sparkEnds[0]}</span><span className="db-trend-avg">{sparkAverageText}</span><span>{sparkEnds[1]}</span></span></button> : null;
  // v400: Umsatz in zwei Kacheln – Firmenkunden zahlen den Lead-Preis, bei Plattformen zählt ihr Geld (anerkannte Leads mit Provision)
  const split = range.valid ? revenue.data : undefined; const leadsWord = (count: number) => `${count.toLocaleString("de-DE")} ${count === 1 ? "Lead" : "Leads"}`;
  const waiting = range.valid ? "wird geladen …" : "–";
  // v559: Umsatz in der Auslieferungsverteilung – Plattformen „validiert“, Firmenkunden „PPL“, „Gesamt“ = beides = Gesamtumsatz oben
  const platformKeys = new Set([...(split?.platformByBuyer ?? []).map((row) => buyerGroupKey(row.name)), ...(split?.platformMoneyByBuyer ?? []).map((row) => buyerGroupKey(row.name))]);
  /** v561 (Bild vom 26.12., 21:09: „Meine das hier ist leer“): Zeile einer Plattform – ihr eigenes validiertes Geld (die Leads, die über diese Zeile ankamen) */
  const rowCash = (row: { key: string; validated?: { amount: number; leads: number } | null; orderId: number | null; orderName: string; orderNumber: string; buyerName: string; supplierName: string; categoryName: string }): CashView => ({ kind: "validated", amount: row.validated?.amount ?? 0, leads: row.validated?.leads ?? 0, onPick: () => openFigure({ rowKey: row.key, figure: "validated", context: rowContext(row) }) });
  const cashOf = (name: string, ppl: number): CashView => {
    if (!platformKeys.has(buyerGroupKey(name))) return { kind: "ppl", amount: ppl };
    const money = split?.platformMoneyByBuyer?.find((row) => buyerGroupKey(row.name) === buyerGroupKey(name));
    return { kind: "validated", amount: money?.confirmed ?? 0, leads: money?.confirmedLeads ?? 0, onPick: () => openFigure({ rowKey: null, buyer: name, figure: "validated", context: name }) };
  };
  const pplTotal = orderGroups.filter((group) => !platformKeys.has(group.key)).reduce((sum, group) => sum + group.totals.revenue, 0);
  const totalCash: CashView | null = split ? { kind: "total", amount: Math.round((pplTotal + split.platforms) * 100) / 100, ppl: Math.round(pplTotal * 100) / 100, validated: split.platforms, leads: split.platformConfirmedLeads, onPick: () => openFigure({ rowKey: null, figure: "validated", context: "Alle Plattformen" }) } : null;
  const platformNote = !split ? waiting : split.platformConfirmedLeads ? `${leadsWord(split.platformConfirmedLeads)} validiert${split.platformOpenLeads ? ` · ${split.platformOpenLeads.toLocaleString("de-DE")} noch offen` : ""}` : split.platformOpenLeads ? `${leadsWord(split.platformOpenLeads)} noch offen` : split.platformDelivered ? `${leadsWord(split.platformDelivered)} geliefert – noch keine Rückmeldung` : "noch kein Geld von Plattformen";
  // v566 (Bild vom 28.12., 15:28: „hier soll stehen der Unterschied Durchschnitt pro Plattform und Durchschnitt pro Firmenkunde, nicht gesamt zusammen“ –
  // „Gesamtumsatz soll aber bleiben“): unter dem Gesamtumsatz der Durchschnitt je ausgeliefertem Lead – je Seite einmal statt einmal über alle
  const averageLines = split ? [
    sides.firms && split.companyLeads ? { key: "firms", text: `Ø ${currency(split.companies / split.companyLeads)} je Lead an Firmenkunden`, title: `Umsatz aus Firmenkunden geteilt durch ${leadsWord(split.companyLeads)} an Firmenkunden – reklamierte zählen mit 0 €` } : null,
    sides.platforms && split.platformDelivered ? split.platforms > 0
      ? { key: "platforms", text: `Ø ${currency(split.platforms / split.platformDelivered)} je Lead an Plattformen`, title: `Geld der Plattformen für validierte Leads geteilt durch ${leadsWord(split.platformDelivered)} an Plattformen – noch offene zählen erst, wenn sie validiert sind` }
      : { key: "platforms", text: "Plattformen: noch nichts validiert", title: `${leadsWord(split.platformDelivered)} an Plattformen – noch keiner validiert` } : null,
  ].filter((line): line is { key: string; text: string; title: string } => Boolean(line)) : [];
  const totalNote: ReactNode = !split ? waiting : split.total <= 0 ? "noch kein Umsatz" : averageLines.length ? <span className="db-avg-split">{averageLines.map((line) => <span key={line.key} className={`db-avg is-${line.key}`} title={line.title}>{line.text}</span>)}</span> : "Firmenkunden + Plattformen";
  // v408: unter den Umsätzen jeder Firmenkunde und jede Plattform einzeln untereinander – auch mit 0 € – die Zahl oben ist ihre Summe
  // v570 (Bild vom 28.12., 17:05: „Plattformen Around und Wattfox sollen bei Umsatz aus Plattformen reinkommen und Wärmekraft bei Firmenkunden“): je Kunde eine
  // Zeile in seiner Umsatz-Kachel – Bild oder Kürzel, Name, rechts sein Geld; darunter seine Leads mit Kategorien und wie viele davon angekommen sind, bei
  // Plattformen dazu „… validiert · … offen“. Bis v569 standen die Kunden mit ihren Leads in „Ausgelieferte Leads“ und das Geld je Kunde erst ab zwei Kunden.
  type CustomerLine = { name: string; leads: number; byCategory?: Array<{ categoryId: number | null; leads: number }>; amount: number; paid?: { confirmedLeads: number; openLeads: number } };
  const firmLines: CustomerLine[] = (split?.byCompany ?? []).filter((row) => row.leads > 0 || row.revenue > 0).map((row) => ({ name: row.name, leads: row.leads, byCategory: row.byCategory, amount: row.revenue })).sort((a, b) => b.amount - a.amount || b.leads - a.leads || a.name.localeCompare(b.name, "de"));
  const platformLines: CustomerLine[] = (() => {
    if (!split) return [];
    const money = new Map((split.platformMoneyByBuyer ?? []).map((row) => [buyerGroupKey(row.name), row] as const));
    const out: CustomerLine[] = (split.platformByBuyer ?? []).map((row) => { const paid = money.get(buyerGroupKey(row.name)); money.delete(buyerGroupKey(row.name)); return { name: row.name, leads: row.leads, byCategory: row.byCategory, amount: paid?.confirmed ?? 0, paid: { confirmedLeads: paid?.confirmedLeads ?? 0, openLeads: paid?.openLeads ?? 0 } }; });
    for (const row of Array.from(money.values())) if (row.confirmed > 0 || row.confirmedLeads > 0 || row.openLeads > 0) out.push({ name: row.name, leads: 0, amount: row.confirmed, paid: { confirmedLeads: row.confirmedLeads, openLeads: row.openLeads } }); // Geld im Zeitraum für Leads von früher
    return out.sort((a, b) => b.leads - a.leads || b.amount - a.amount || a.name.localeCompare(b.name, "de"));
  })();
  // v400: eine Leiste für beide Reiter – die Plattformen bekommen Tage (deutsche Zeit), Sparten und „Zeitraum nach“ von hier
  const reportFilters = useMemo(() => ({ from: berlinDay(range.from), to: berlinDay(range.until), basis, categoryIds: scopeIds ?? null, customers: platformScope, suppliers }), [range, basis, scopeIds, platformScope, suppliers]); // v436: nur die Plattformen dieses Reiters; v445: Lieferanten
  const firmReportFilters = useMemo(() => ({ ...reportFilters, customers: firmScope }), [reportFilters, firmScope]); // v539: Karten der Firmenkunden im Reiter „Firmenkunden“
  const tabCustomers = tab === "firmenkunden" ? firmScope : tab === "statistik" ? platformScope : customers;
  const changed = period !== defaultPeriod || Boolean(scopeIds) || Boolean(tabCustomers) || Boolean(suppliers) || (tab === "statistik" && basis !== "delivery");
  const resetFilters = () => { setPeriod(defaultPeriod); setCategoryIds([]); if (tab === "firmenkunden") setFirmPick([]); else if (tab === "statistik") setPlatformPick([]); else setCustomerPick(null); setSupplierPick([]); setBasis("delivery"); }; // v436: die Kunden des Reiters; v445: die Lieferanten
  // v469 (Wunsch vom 09.12.: „Ich will, dass hier auch die Filter von oben stehen, damit ich hier direkt filtern kann“): Die Leiste steht noch einmal in der
  // Lead-Karte – es sind dieselben Filter, eine Wahl gilt für die ganze Seite. Wer an der Karte etwas wählt, bleibt an der Karte: Die Zahlen darüber ändern
  // ihre Höhe, deshalb hält die Seite die Karte kurz an ihrer Stelle – bis geladen ist oder man selbst rollt, tippt oder klickt.
  const mapHold = useRef<{ top: number; until: number } | null>(null);
  const holdMap = () => { const node = document.getElementById("dashboard-karte"); if (node) mapHold.current = { top: node.getBoundingClientRect().top, until: Date.now() + 4000 }; };
  useLayoutEffect(() => { const hold = mapHold.current; if (!hold) return; if (Date.now() > hold.until) { mapHold.current = null; return; } const node = document.getElementById("dashboard-karte"); if (!node) return; const shift = node.getBoundingClientRect().top - hold.top; if (Math.abs(shift) > 1) window.scrollBy(0, shift); });
  useEffect(() => { const release = () => { mapHold.current = null; }; const onKey = (event: KeyboardEvent) => { if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) release(); }; window.addEventListener("wheel", release, { passive: true }); window.addEventListener("touchmove", release, { passive: true }); window.addEventListener("pointerdown", release); window.addEventListener("keydown", onKey); return () => { window.removeEventListener("wheel", release); window.removeEventListener("touchmove", release); window.removeEventListener("pointerdown", release); window.removeEventListener("keydown", onKey); }; }, []);
  const atMap = <Value,>(apply: (value: Value) => void) => (value: Value) => { holdMap(); apply(value); };
  const mapBar = <PeriodCategoryBar period={period} onPeriod={atMap(setPeriod)} range={range} custom={custom} onCustom={atMap(updateCustom)} open={open} onOpen={atMap(updateOpen)} categories={categories.data ?? []} categoryIds={pickedIds} onCategories={atMap(setCategoryIds)} changed={changed} onReset={() => { holdMap(); resetFilters(); }} resetTitle="Zeitraum, Kategorien, Kunden und Lieferanten wie am Anfang" labels={MAP_BAR_LABELS} ariaLabel="Filter der Lead-Karte">
    <span className="db-seg-line" aria-hidden="true" /><CustomerMultiSelect customers={customerChoices} value={customers ?? (customerList.data ? null : customerPick)} onChange={atMap(setCustomerPick)} loading={!customerList.data && !customerList.error} className="db-seg db-seg-cats db-seg-customers" />
    <span className="db-seg-line" aria-hidden="true" /><SupplierMultiSelect suppliers={supplierChoices} value={suppliers ?? (supplierList.data ? [] : supplierPick)} onChange={atMap(setSupplierPick)} loading={!supplierList.data && !supplierList.error} className="db-seg db-seg-cats db-seg-suppliers" />
  </PeriodCategoryBar>;
  // v405: „Ausgelieferte Leads“ aufgeteilt – an Firmenkunden und an Plattformen (dieselbe Zählung wie die Kachel: jeder Lead je Seite einmal,
  // nach dem Zeitpunkt der Auslieferung). Darunter der stärkste Käufer je Seite, alle Namen beim Drüberfahren.
  const shippedTo = split && delivered ? { firms: split.companyLeads, platforms: split.platformDelivered, both: split.bothLeads ?? 0, firmRows: split.byCompany.filter((row) => row.leads > 0).map((row) => ({ name: row.name, leads: row.leads, byCategory: row.byCategory })).sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name, "de")), platformRows: split.platformByBuyer ?? [] } : null;
  // v408: in Worten, an wen – bei einem Käufer sein Name („an Nordlicht Energie“), sonst die Zahl der Käufer und der stärkste (bis v407 „Name Zahl“, das war missverständlich)
  // v464 (Wunsch vom 09.12.: „Da steht ‚5 davon an Aroundhome‘ – ich will, dass man alle Kunden direkt sieht“): jeder Kunde mit seiner Zahl, untereinander
  // v534: je Kunde eine eigene Zeile – Kürzel-Schild, Name, darunter die Sparten; rechts groß die Zahl, darunter ihr Anteil an dieser Seite; ganz unten eine feine
  // Linie mit dem Anteil. Im Text bleibt die Reihenfolge Name · Zahl · Sparten; das Schild kommt aus der Gestaltung (data-mono).
  // v542 (Wunsch vom 22.12., 15:14: „die Prozentanzeige kann weg, ansonsten das Design genau so beibehalten“): kein „71 %“ mehr unter der Zahl – der Anteil steht
  // nur noch beim Drüberfahren; die Linie unter dem Kunden bleibt.
  // v558 (Wunsch vom 26.12., 16:03 und 16:08: „Ich will, dass der Ladebalken bei Around und bei Wattfox weg ist“ – „Nimm A – Angekommen“): statt der Linie
  // unter dem Kunden steht, wie viele seiner Leads wirklich angekommen sind – ohne Absagen und Dubletten. Dieselbe Rechnung wie in der Auslieferungsverteilung
  // („94,8 % angekommen“ bei „Gesamt“): Ausgeliefert ÷ (Ausgeliefert + Dublette + Abgelehnt), gleicher Zeitraum und gleiche Filter.
  const whomArrived = (name: string) => {
    const group = orderGroups.find((entry) => entry.key === buyerGroupKey(name)); if (!group) return null;
    const sent = sentOf(group.totals); if (sent <= 0) return null;
    const duplicates = group.totals.duplicates ?? 0; const refused = Math.max(0, group.totals.rejected - duplicates);
    const notTaken = [duplicates > 0 ? `${count(duplicates)} ${duplicates === 1 ? "Dublette" : "Dubletten"}` : "", refused > 0 ? `${count(refused)} ${refused === 1 ? "Absage" : "Absagen"}` : ""].filter(Boolean).join(" und ");
    // v573 (Handy-Bild vom 28.12., 19:33: „Dubletten-Anzeige für jeden Käufer einzeln, die gesamte Anzeige weg“): Dubletten und Abgelehnte stehen beim Käufer
    // selbst – ein Klick zeigt genau diese Leads (wie in der Auslieferungsverteilung); die Zeile „… % beim Käufer angekommen · Dubletten · abgelehnt“ für alle gibt es nicht mehr
    return <span className="db-whom-arrived" title={`Angekommen: ${count(group.totals.accepted)} von ${count(sent)}${notTaken ? ` – nicht genommen: ${notTaken}` : ""}`}><span className="db-whom-ok" /* v584: ein Stück – davor kein Punkt mehr, die Teile stehen mit Abstand nebeneinander */><Check aria-hidden="true" /><b>{rate(group.totals.accepted, sent)}</b> angekommen</span>
      {duplicates > 0 ? <><span className="db-whom-sep" aria-hidden="true"> · </span><button type="button" className="db-row-meta-link db-whom-dup" onClick={() => openFigure({ rowKey: null, figure: "duplicates", buyer: name, context: name })} title={`Welche Leads kannte ${name} schon?`}>{count(duplicates)} {duplicates === 1 ? "Dublette" : "Dubletten"}</button></> : null}
      {refused > 0 ? <><span className="db-whom-sep" aria-hidden="true"> · </span><button type="button" className="db-row-meta-link db-whom-refused" onClick={() => openFigure({ rowKey: null, figure: "refused", buyer: name, context: name })} title={`Welche Leads hat ${name} abgelehnt?`}>{count(refused)} abgelehnt</button></> : null}
    </span>;
  };
  const moneyList = (rows: CustomerLine[], side: "firms" | "platforms", label: string) => {
    if (!rows.length) return null; const long = rows.length >= 7; const shown = long && !whomOpen[side] ? rows.slice(0, 5) : rows;
    return <div className={`db-cust is-${side}`}><ul className="db-cust-list" aria-label={label}>{shown.map((row) => { const picture = buyerPicture(null, row.name, true); const paid = row.paid;
      // v581 (Bild vom 30.12., 12:34: „Die Anzeige der Leads besser, übersichtlicher, epischer, professioneller, besser lesbar vor allem … Nicht so viel Kleinkram“):
      // je Kunde oben Bild und Name, darunter groß die Leads und rechts der Umsatz, dann die Kategorien als Schilder und eine ruhige Zeile mit validiert/offen und angekommen
      const arrived = whomArrived(row.name);
      return <li key={row.name} className={`db-cust-row is-${side}`} data-mono={whomMono(row.name)} title={`${row.name}: ${leadsWord(row.leads)} · ${currency(row.amount)}`}>
        {picture ? <img className="db-cust-pic" src={picture} alt="" decoding="async" draggable={false} onError={(event) => { event.currentTarget.style.display = "none"; /* dann bleibt das Kürzel darunter */ }} /> : null}
        <span className="db-cust-name">{row.name}</span>
        <span className="db-cust-figs"><span className="db-cust-leads">{row.leads ? <><b>{row.leads.toLocaleString("de-DE")}</b> <span className="db-cust-word">{row.leads === 1 ? "Lead" : "Leads"}</span></> : <span className="db-cust-earlier">Geld für Leads aus früheren Zeiträumen</span>}</span><b className="db-cust-money">{currency(row.amount)}</b></span>
        {row.leads ? whomCategories(row.byCategory) : null}
        {paid || arrived ? <span className="db-cust-meta">{paid ? <span className="db-cust-paid">{paid.confirmedLeads ? <button type="button" className="db-row-meta-link" onClick={() => openFigure({ rowKey: null, figure: "validated", buyer: row.name, context: row.name })} title="Welche Leads hat die Plattform validiert?">{paid.confirmedLeads.toLocaleString("de-DE")} validiert</button> : "noch nichts validiert"}{paid.openLeads ? <><span className="db-whom-sep" aria-hidden="true"> · </span><span className="db-cust-open">{paid.openLeads.toLocaleString("de-DE")} offen</span></> : null /* v584: „offen“ als eigenes Stück – der Punkt bleibt nur für Vorleser und Kopieren */}</span> : null}{arrived}</span> : null}
      </li>; })}</ul>{long ? <button type="button" className="db-whom-more" aria-expanded={Boolean(whomOpen[side])} onClick={() => setWhomOpen((open) => ({ ...open, [side]: !open[side] }))}>{whomOpen[side] ? "Weniger anzeigen" : `+ ${(rows.length - 5).toLocaleString("de-DE")} weitere anzeigen`}</button> : null}</div>;
  };
  // v570: in „Ausgelieferte Leads“ bleibt die Aufteilung (Leiste, je Seite die Zahl) – darunter, wie viel beim Käufer ankam: dieselbe Rechnung wie „Gesamt“ in der Auslieferungsverteilung
  // v573 (Wunsch vom 28.12., 19:33: „… die gesamte Anzeige weg“): keine Zeile „… % beim Käufer angekommen · Dubletten · abgelehnt“ für alle mehr – das steht je Käufer in seiner Zeile (whomArrived)
  const buyerTitle = (label: string, rows: Array<{ name: string; leads: number }>) => rows.length ? `${label}: ${rows.map((row) => `${row.name}: ${leadsWord(row.leads)}`).join(" · ")}` : `${label}: keine`;
  const shareOf = (value: number) => shippedTo && shippedTo.firms + shippedTo.platforms ? `${(value / (shippedTo.firms + shippedTo.platforms)) * 100}%` : "0%";
  // v578 (Handy-Bild vom 29.12., 16:30: „Der Umsatz soll unter Firmen und Plattformen stehen“): unter „an Firmenkunden 34“ und „an Plattformen 111“ der Umsatz
  // der Seite – dieselben Beträge wie die Kacheln „Umsatz aus Firmenkunden“ (Lead-Preise, ohne reklamierte) und „Umsatz aus Plattformen“ (Geld für validierte Leads)
  const sideMoney = (amount: number, title: string) => <small className={`db-split-money${amount > 0 ? " is-good" : ""}`} title={title}><em>{currency(amount)}</em> Umsatz</small>;
  const deliveredSplit = shippedTo ? <div className={`db-split${sides.firms !== sides.platforms ? " is-single" : ""}`} role="list" aria-label="Ausgeliefert an Firmenkunden und an Plattformen">
    <span className="db-split-bar" aria-hidden="true">{shippedTo.firms > 0 && <i className="is-firms" style={{ width: shareOf(shippedTo.firms) }} />}{shippedTo.platforms > 0 && <i className="is-platforms" style={{ width: shareOf(shippedTo.platforms) }} />}</span>
    {/* v432: Seiten, die im Filter „Kunden“ nicht gewählt sind, stehen hier nicht */}
    {sides.firms && <span role="listitem" className="db-split-part is-firms" title={buyerTitle("An Firmenkunden", shippedTo.firmRows)} aria-label={`An Firmenkunden: ${leadsWord(shippedTo.firms)}`}><span className="db-split-label"><Building2 aria-hidden="true" />an Firmenkunden</span><b>{shippedTo.firms.toLocaleString("de-DE")}</b>{split ? sideMoney(split.companies, "Umsatz aus Firmenkunden: Lead-Preise der Leads an Firmenkunden, ohne reklamierte") : null}</span>}
    {sides.platforms && <span role="listitem" className="db-split-part is-platforms" title={buyerTitle("An Plattformen", shippedTo.platformRows)} aria-label={`An Plattformen: ${leadsWord(shippedTo.platforms)}`}><span className="db-split-label"><Handshake aria-hidden="true" />an Plattformen</span><b>{shippedTo.platforms.toLocaleString("de-DE")}</b>{split ? sideMoney(split.platforms, "Umsatz aus Plattformen: das Geld der Plattformen für validierte Leads – offene zählen, sobald sie validiert sind") : null}</span>}
    {shippedTo.both > 0 && <small className="db-split-both">{leadsWord(shippedTo.both)} gingen an beide – sie stehen auf beiden Seiten.</small>}
  </div> : null;

  return <div className="fx-scope db">
    <header className="page-intro"><div>{tab === "statistik" ? <span className="eyebrow has-icon"><BarChart3 className="eyebrow-icon" aria-hidden="true" /> PARTNER-PLATTFORMEN</span> : tab === "firmenkunden" ? <span className="eyebrow has-icon"><Building2 className="eyebrow-icon" aria-hidden="true" /> FIRMENKUNDEN</span> : <span className="eyebrow has-icon"><LayoutDashboard className="eyebrow-icon" aria-hidden="true" /> OPERATIONS OVERVIEW</span>}<h1>{tab === "statistik" ? "Plattformen" : tab === "firmenkunden" ? "Firmenkunden" : `${greeting}, Team Tanesco Leads.`}</h1><p>{tab === "statistik" ? "Was aus den gelieferten Leads bei deinen Partnern wurde – geliefert, angenommen, validiert, storniert, ausgezahlt." : tab === "firmenkunden" ? "Wer welche Leads bekommt – Mengen, Kategorien, Umsatz und offene Auslieferungen deiner Firmenkunden auf einen Blick." : "Deine Lead-Operations im Blick — klarer Fokus, mehr Raum für Umsatz."}</p></div><div className="dashboard-tabs dashboard-segments" role="tablist" aria-label="Dashboard-Bereiche"><button type="button" role="tab" aria-selected={tab === "uebersicht"} className={tab === "uebersicht" ? "active" : ""} onClick={() => setTab("uebersicht")}><LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" /> Übersicht</button>{/* v482 (Wunsch vom 10.12.): Reihenfolge Übersicht · Plattformen · Firmenkunden (bis v481 Firmenkunden vor Plattformen) */}<button type="button" role="tab" aria-selected={tab === "statistik"} className={tab === "statistik" ? "active" : ""} onClick={() => setTab("statistik")}><BarChart3 className="h-3.5 w-3.5" aria-hidden="true" /> Plattformen</button><button type="button" role="tab" aria-selected={tab === "firmenkunden"} className={tab === "firmenkunden" ? "active" : ""} onClick={() => setTab("firmenkunden")}><Building2 className="h-3.5 w-3.5" aria-hidden="true" /> Firmenkunden</button></div></header>
    {/* v396: Zeitraum und Sparten in einer Zeile – jede Wahl lädt sofort; eigene Tage stehen direkt daneben.
        v400: EINE schlanke Leiste links unter dem Kopf für Übersicht UND Plattformen (die Plattformen haben keine eigenen Filter mehr);
        bei den Plattformen kommt „Zeitraum nach“ dazu. Kein doppeltes „Heute“ – nur die Zahl der Tage bzw. ein Hinweis, wenn ein Tag fehlt.
        „Zurücksetzen“ erscheint, sobald etwas anders ist als am Anfang. */}
    <PeriodCategoryBar period={period} onPeriod={setPeriod} range={range} custom={custom} onCustom={updateCustom} open={open} onOpen={updateOpen} categories={categories.data ?? []} categoryIds={pickedIds} onCategories={setCategoryIds} changed={changed} onReset={resetFilters} resetTitle="Zeitraum, Kategorien, Kunden, Lieferanten und „Zeitraum nach“ wie am Anfang" labels={DASHBOARD_BAR_LABELS}>
      {/* v432: Kunden – alle, alle Firmenkunden, alle Plattformen oder einzelne */}
      <span className="db-seg-line" aria-hidden="true" />{tab === "firmenkunden" ? <CustomerSideSelect kind="firma" customers={customerChoices} value={firmPick} onChange={setFirmPick} loading={!customerList.data && !customerList.error} className="db-seg db-seg-cats db-seg-customers" />
      : tab === "statistik" ? <CustomerSideSelect kind="plattform" customers={customerChoices} value={platformPick} onChange={setPlatformPick} loading={!customerList.data && !customerList.error} className="db-seg db-seg-cats db-seg-customers" />
      : <CustomerMultiSelect customers={customerChoices} value={customers ?? (customerList.data ? null : customerPick)} onChange={setCustomerPick} loading={!customerList.data && !customerList.error} className="db-seg db-seg-cats db-seg-customers" />}
      {/* v445: Lieferanten – alle oder einzelne; gilt in allen Reitern */}
      <span className="db-seg-line" aria-hidden="true" /><SupplierMultiSelect suppliers={supplierChoices} value={suppliers ?? (supplierList.data ? [] : supplierPick)} onChange={setSupplierPick} loading={!supplierList.data && !supplierList.error} className="db-seg db-seg-cats db-seg-suppliers" />
      {tab === "statistik" && <><span className="db-seg-line" aria-hidden="true" /><label className="db-seg db-seg-basis" title={REPORT_BASES.find((item) => item.key === basis)?.note || "Gezählt wird nach dem Tag, an dem der Lead an den Partner ging."}><span className="db-seg-badge" aria-hidden="true"><Clock3 /></span><span className="db-seg-text" aria-hidden="true"><small>Zeitraum nach</small><b>{(REPORT_BASES.find((item) => item.key === basis)?.label ?? "Zustelldatum").replace(/ \(.*\)$/, "")}</b></span><ChevronDown className="db-seg-caret" aria-hidden="true" /><select aria-label="Zeitraum nach" value={basis} onChange={(event) => setBasis(event.target.value as ReportBasis)}>{REPORT_BASES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label></>}
    </PeriodCategoryBar>
    {tab === "statistik" ? <section id="dashboard-statistik" className="dashboard-stats" aria-label="Plattformen">{range.valid && suppliersReady ? <StatisticsWorkspace embedded filters={reportFilters} /> : !suppliersReady ? <p className="dashboard-range-note">Lieferanten werden geladen …</p> : <p className="dashboard-range-note">Wähle oben einen vollständigen Zeitraum.</p>}</section>
    : tab === "firmenkunden" ? <section id="dashboard-firmenkunden" className="dashboard-firms" aria-label="Firmenkunden"><CompanyCustomers range={range} categoryIds={scopeIds} customers={firmScope} ready={firmsReady && suppliersReady} suppliers={suppliers} days={days} categories={categories.data ?? []} look={look} onOpenLead={(publicId) => setPage("Leads", "lead", publicId)} />{/* v539: die Karten der Firmenkunden mit Schnittstelle – dieselbe Ansicht wie unter „Plattformen“ (dort stehen sie nicht mehr) */}{range.valid && firmsReady && suppliersReady && <PartnerReport filters={firmReportFilters} side="firma" />}</section> : <>
    {/* v478 (nach dem 10.12.: Speicher der Datenbank voll – nichts ließ sich speichern): ab 80 % eine Warnung, nur für Inhaber und Admins */}
    <StorageWarning />
    <CallServiceWarning />
    <section className="db-rail" aria-label="Kennzahlen im gewählten Zeitraum">
      <Stat icon={<Send aria-hidden="true" />} label="Ausgelieferte Leads" hint={REVENUE_HINTS.delivered} foot={<>{trend}{deliveredSplit}</>} scope={scopeChips} value={ready ? delivered.toLocaleString("de-DE") : "–"} note={!ready ? "wird geladen …" : !delivered ? "noch nichts ausgeliefert" : days > 1 ? `Ø ${(delivered / days).toLocaleString("de-DE", { maximumFractionDigits: 1 })} am Tag · ${days} Tage` : days === 1 ? "an diesem Tag" : "im gesamten Zeitraum"} />
      <Stat icon={<Building2 aria-hidden="true" />} label="Umsatz aus Firmenkunden" hint={REVENUE_HINTS.companies} value={split && sides.firms ? currency(split.companies) : "–"} note={!sides.firms ? "kein Firmenkunde gewählt" : !split ? waiting : split.companyLeads ? `Ø ${currency(split.companies / split.companyLeads)} je Lead · ${leadsWord(split.companyLeads)}` : "noch kein Umsatz"} foot={sides.firms ? moneyList(firmLines, "firms", "Umsatz je Firmenkunde") : null} tone={split && split.companies > 0 ? "good" : undefined} />
      <Stat icon={<Handshake aria-hidden="true" />} label="Umsatz aus Plattformen" hint={REVENUE_HINTS.platforms} value={split && sides.platforms ? currency(split.platforms) : "–"} note={sides.platforms ? (split?.platformConfirmedLeads ? <button type="button" className="db-row-meta-link" onClick={() => openFigure({ rowKey: null, figure: "validated", context: "Alle Plattformen" })} title="Welche Leads haben die Plattformen validiert?">{platformNote}</button> : platformNote) : "keine Plattform gewählt"} foot={sides.platforms ? moneyList(platformLines, "platforms", "Geld je Plattform") : null} tone={split && split.platforms > 0 ? "good" : undefined} />
      {/* v408: neue Spalte „Gesamtumsatz“ – Firmenkunden + Plattformen; v566: darunter der Durchschnitt je Lead getrennt für Firmenkunden und Plattformen */}
      <Stat icon={<Wallet aria-hidden="true" />} label="Gesamtumsatz" hint={REVENUE_HINTS.total} value={split ? currency(split.total) : "–"} note={totalNote} tone={split && split.total > 0 ? "good" : undefined} />
    </section>
    {/* v469 (Wunsch vom 09.12.: „Ich will, dass hier die Kunden zusammenstehen“ – „dass man sieht, welche Kategorien zu welchen Kunden gehören“):
        Jeder Kunde steht einmal da, darunter seine Zeilen (Auslieferung, Lieferant, Sparte); bei mehreren Zeilen steht in der Zeile des Kunden die Summe.
        Die Nummer zählt die Kunden und hat keine Kategorie-Farbe mehr – die Farbe gehört nur noch zum Schild der Sparte. */}
    <section id="dashboard-bestellverteilung" className="surface-panel recent-panel mt-4"><div className="panel-title"><div><span className="eyebrow has-icon"><PackageCheck className="eyebrow-icon" aria-hidden="true" /> AUSLIEFERUNGSVERTEILUNG</span><h2>Welche Auslieferung bekommt welche Leads?</h2><p>Je Kunde seine Kategorien, Lieferanten und Auslieferungen – bei mehreren Zeilen mit Summe. „Ausgeliefert“ ist beim Kunden angekommen; daneben, was er nicht genommen hat (Dublette, Abgelehnt) – das steckt nicht in „Ausgeliefert“. In der obersten Zeile je Kunde und in „Gesamt“ steht unter jeder Zahl ihr Anteil. Ein Klick auf „Abgelehnt“ führt zu „API-Fehler“ zum Korrigieren, ein Klick auf „Storno“ zu den Stornos unter „Reklamationen“. <button type="button" className="db-push-link" onClick={() => setPage("API-Fehler", "fenster", "absagen")}>Warum abgelehnt? Absagen auswerten</button></p></div><div className="db-orders-actions">{orderGroups.length ? <span className="db-count" title={`${count(orderRowCount)} ${orderRowCount === 1 ? "Zeile" : "Zeilen"}`}>{shownGroups.length < orderGroups.length ? `${shownGroups.length} von ${orderGroups.length} Kunden` : `${orderGroups.length} ${orderGroups.length === 1 ? "Kunde" : "Kunden"}`}</span> : null}{/* v563 (Wunsch vom 26.12., 16:05): Lieferbericht mit den Filtern oben */}<DeliveryReportButton input={range.valid ? { from: range.from, until: range.until, categoryIds: scopeIds, customers: customerInput, suppliers: supplierInput } : null} /></div></div>
      {orderGroups.length && orderDistribution.data ? mobile
        ? <ul className="order-cards mt-4">{orderDistribution.data.totals ? <OrderTotalCard totals={orderDistribution.data.totals} customers={orderGroups.length} money={money} quota={quotaTotal} onPick={(figure) => openFigure({ rowKey: null, figure, context: "Alle Auslieferungen" })} cash={totalCash} /> : null}{shownGroups.map((group, index) => { const quotas = customerQuotas(quotaItemsList, group.buyerName); const seen = new Set<number>(); /* v569: die Auslieferungen eines Kunden erst nach einem Tipp */ const open = openGroups.has(group.key); const several = group.rows.length > 1; /* oben beim Kunden sein Kontingent – bei nur einer Zeile wie bisher auf ihrer Karte: das ihrer Kategorie, sonst das für alle Kategorien */ const headQuota = several ? customerQuota(quotas) : rowQuota(quotas, group.rows[0]?.categoryId ?? null) ?? allCategoriesQuota(quotas); const groupPick = (figure: PickFigure) => openFigure({ rowKey: null, buyer: group.buyerName, figure, context: several ? `${group.buyerName} · alle ${group.rows.length} Zeilen` : rowContext(group.rows[0]) }); return <Fragment key={group.key}>
            <li className="order-group-head oc-group"><div className="oc-group-top"><span className="db-order db-customer"><em aria-hidden="true">{index + 1}</em><span><strong>{group.buyerName}</strong><small>{several ? `${count(group.rows.length)} Auslieferungen` : group.rows[0]?.categoryName ?? ""}</small></span></span><span className="order-card-count"><b>{group.totals.accepted ? <Pick value={group.totals.accepted} figure="accepted" onPick={groupPick}>{count(group.totals.accepted)}</Pick> : "0"}</b><span>ausgeliefert</span></span></div><MobileChips figures={group.totals} onPick={groupPick} /><MobileCash cash={cashOf(group.buyerName, group.totals.revenue)} money={money} />{headQuota ? <MobileQuota quota={headQuota} /> : null /* v584: Kontingent zuletzt */}<button type="button" className="oc-toggle" aria-expanded={open} onClick={() => toggleGroup(group.key)}>{open ? (several ? "Auslieferungen ausblenden" : "Details ausblenden") : several ? `${count(group.rows.length)} Auslieferungen anzeigen` : "Details anzeigen"}</button></li>
            {group.rows.map((row) => { const firstOfCategory = row.categoryId !== null && !seen.has(row.categoryId); if (row.categoryId !== null) seen.add(row.categoryId); const ownQuota = firstOfCategory ? rowQuota(quotas, row.categoryId) : null; const rowQuotaView = group.rows.length > 1 ? ownQuota : ownQuota ?? allCategoriesQuota(quotas); const cash = group.rows.length === 1 ? cashOf(group.buyerName, row.revenue) : platformKeys.has(group.key) ? rowCash(row) : null; /* v561: eine Zeile = der Kunde, sonst je Zeile ihr Geld */ const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor }); const rowPick = (next: PickFigure) => (next === "validated" && cash && cash.kind !== "ppl" ? cash.onPick() : openFigure({ rowKey: row.key, figure: next, context: rowContext(row) })); return <li key={row.key} className="order-card oc-row" hidden={!open}><div className="order-card-head"><div className="min-w-0"><span className="order-card-cat"><span className="dash-pill cat-strong" data-emoji={look(row.categoryId).emoji || undefined} style={catPill(color)}>{row.categoryName}</span></span><strong>{row.orderName}</strong><small>{row.supplierName} · {row.orderId ? row.orderNumber : "ohne Auslieferung"}</small></div><div className="order-card-count"><b>{row.accepted}</b><span>ausgeliefert</span></div></div>{several ? <MobileChips figures={row} onPick={rowPick} /> : null}{several ? <MobileCash cash={cash ?? { kind: "ppl", amount: row.revenue }} money={money} /> : null}{several && rowQuotaView ? <MobileQuota quota={rowQuotaView} /> : null /* v584: Kontingent zuletzt */}<details className="oc-more" open={!several || undefined}><summary>Alle Zahlen</summary><div className="order-card-meta"><span>Käufer</span><b>{row.buyerName}</b><span>Lieferant</span><b>{row.supplierName}</b>{orderFigureFacts(row, money, rowQuotaView, cash).map(([label, value, figure, amount, wrap]) => <Fragment key={label}><span>{label}</span><b className={wrap ? "is-wrap" : undefined}>{figure && amount ? <Pick value={amount} figure={figure} onPick={rowPick /* v561: „… validiert“ zeigt genau die Leads dieser Zahl */}>{value}</Pick> : value}</b></Fragment>)}</div></details><div className="order-card-tags">{row.hasChain ? <span className="dash-pill dash-pill-clip">Kette · {row.chainName}</span> : <span className="dash-pill muted" title="Ohne Lieferkette: von Hand an den Käufer ausgeliefert oder direkt der Auslieferung zugeordnet">Direkt (ohne Kette)</span>}</div></li>; })}
          </Fragment>; })}{moreGroups ? <li className="order-cards-more"><button type="button" className="segment-tab" onClick={() => setShowAllOrders((value) => !value)}>{showAllOrders ? "Weniger anzeigen" : `Alle ${orderGroups.length} Kunden anzeigen`}</button></li> : null}</ul>
        : <div className="dash-table-wrap mt-4"><table className="dash-table db-orders is-grouped"><thead><tr className="db-head-groups">{ORDER_TEXT_HEADS.map((head) => <th key={head.label} rowSpan={2} className="db-th-top"><span className="db-th">{head.label}{head.hint ? <InfoTip label={head.label} text={head.hint} className="db-th-info" /> : null}</span></th>)}{ORDER_FIGURE_GROUPS.map((group, index) => <th key={group.key} colSpan={group.span} scope="colgroup" className={`db-gh is-${group.key}${index > 0 ? " db-g-start" : ""}`}><span>{group.label}</span></th>)}</tr>{/* v480: drei Blöcke – darunter die Spalten, links als Rechnung */}<tr>{ORDER_FIGURES.map((figure, index) => <th key={figure.key} className={`num db-center${startsGroup(index) ? " db-g-start" : ""}`}><span className="db-th">{figure.label}<InfoTip label={figure.name} text={figure.hint} className="db-th-info" /></span></th>)}</tr></thead>
          {(() => { return shownGroups.map((group, index) => { const single = group.rows.length === 1;
            // v527: Kontingente des Kunden aus „Plattformen“ – je Kategorie in ihrer (ersten) Zeile, für alle Kategorien bzw. als Summe beim Kunden oben
            const quotas = customerQuotas(quotaItemsList, group.buyerName); const seen = new Set<number>();
            // v530 (Wunsch vom 21.12., 17:55: „wenn ich auf eintragen klicke, komm ich zu den Plattformen – korrigier das“): „eintragen“ öffnet bei jedem
            // Kunden das Fenster gleich hier – Firmenkunde oder Plattform; ist die Liste noch nicht geladen, sucht das Fenster den Kunden über seinen Namen
            const target = firmOf(firms, group.buyerName) ?? firmOf(platformTargets, group.buyerName);
            const noQuota = quotas.length ? undefined : <button type="button" className="db-quota-add" title={target?.kind === "plattform" ? QUOTA_NONE_PLATFORM_HINT : target ? QUOTA_NONE_FIRM_HINT : QUOTA_NONE_ADD_HINT} onClick={() => setQuotaFirm(target?.key ?? group.buyerName)}>eintragen</button>;
            return <tbody key={group.key} className={`db-group${single ? " is-single" : ""}`} aria-label={`Kunde: ${group.buyerName}`}>
              {/* Kunde mit mehreren Zeilen: seine Zeile trägt die Summe – ein Klick auf eine Zahl zeigt die Leads aller seiner Zeilen */}
              {single ? null : <tr className="db-group-head"><td colSpan={ORDER_TEXT_HEADS.length}><span className="db-order db-customer"><em aria-hidden="true">{index + 1}</em><span><strong title={group.buyerName}>{group.buyerName}</strong><small><span className="db-group-line">{orderGroupLine(group)}</span><span className="db-group-parts"> · {orderGroupParts(group)}</span></small></span></span></td><OrderFigureCells row={group.totals} money={money} percent total quota={customerQuota(quotas)} quotaEmpty={noQuota} onPick={(figure) => openFigure({ rowKey: null, buyer: group.buyerName, figure, context: `${group.buyerName} · alle ${group.rows.length} Zeilen` })} cash={cashOf(group.buyerName, group.totals.revenue)} /></tr>}
              {group.rows.map((row) => { const color = categoryColor({ id: row.categoryId ?? 0, color: row.categoryColor });
                const firstOfCategory = row.categoryId !== null && !seen.has(row.categoryId); if (row.categoryId !== null) seen.add(row.categoryId);
                const ownQuota = firstOfCategory ? rowQuota(quotas, row.categoryId) : null; // v527
                // v492: Lieferant, Auslieferung und Lead-Kategorie je in einer eigenen Spalte – nebeneinander statt untereinander, die Kategorie direkt vor den Zahlen
                const supply = <><td className="db-col-supplier"><span className="db-supplier" title={row.hasChain ? `${row.supplierName} – über die Lieferkette „${row.chainName ?? ""}“` : `${row.supplierName} – ohne Lieferkette: von Hand an den Käufer ausgeliefert oder direkt der Auslieferung zugeordnet`}><span className="db-supply-name">{row.supplierName}</span>{row.hasChain ? null : <small className="db-direct">direkt</small>}</span></td>
                  <td className="db-col-order"><span className="db-order-name" title={row.orderId ? `Auslieferung „${row.orderName}“ · ${row.orderNumber}` : notAssignedHint(row)}>{row.orderName}</span></td>
                  <td className="db-col-cat"><span className="db-cat"><span className="dash-pill cat-strong" data-emoji={look(row.categoryId).emoji || undefined} style={catPill(color)} title={`Kategorie: ${row.categoryName}`}>{row.categoryName}</span></span></td></>;
                // Kunde mit nur einer Zeile: alles in einer Zeile – links sein Name und die Kategorie, in der Mitte Lieferant und Auslieferung (v485, Wunsch vom 11.12.:
                // „unten bei Around Home, OnDialer und Around Home so weit links – das verwirrt mich“; bis v484 stand beides links unter dem Namen)
                if (single) return <tr key={row.key} className="db-group-head db-group-only"><td><span className="db-order db-customer"><em aria-hidden="true">{index + 1}</em><span><strong title={group.buyerName}>{group.buyerName}</strong></span></span></td>{supply}<OrderFigureCells row={row} money={money} percent quota={ownQuota ?? allCategoriesQuota(quotas)} quotaEmpty={noQuota} onPick={(figure) => openFigure({ rowKey: row.key, figure, context: rowContext(row) })} cash={cashOf(group.buyerName, row.revenue) /* v561: eine Zeile = der Kunde – sein ganzes Geld */} /></tr>;
                // v483 (Wunsch vom 10.12.: „Baue hier noch den Namen der Auslieferung dazu. Und links steht halt Around Home, Wattfox untereinander … Mach dafür die Lead-Sparte da rein“):
                // links die Kategorie der Leads, in der Mitte Lieferant und Name der Auslieferung (bis v482 links der Name der Auslieferung, in der Mitte die Kategorie)
                // v492: links bleibt nur die Linie, an der die Zeile am Kunden hängt – die Kategorie steht rechts vor den Zahlen
                return <tr key={row.key} className="db-group-row"><td className="db-tree" aria-label={`Zeile von ${group.buyerName}`}><span className="db-tree-line" aria-hidden="true" /></td>
                  {supply}
                  <OrderFigureCells row={row} money={money} quota={ownQuota} onPick={(figure) => openFigure({ rowKey: row.key, figure, context: rowContext(row) })} cash={platformKeys.has(group.key) ? rowCash(row) : null} /></tr>; })}
            </tbody>; }); })()}
          {orderDistribution.data.totals && <tfoot className="db-total-band"><tr><th scope="row" colSpan={ORDER_TEXT_HEADS.length}>Gesamt{shownGroups.length < orderGroups.length ? <small> · alle {orderGroups.length} Kunden</small> : null}</th><OrderFigureCells row={orderDistribution.data.totals} money={money} percent quota={quotaTotal} onPick={(figure) => openFigure({ rowKey: null, figure, context: "Alle Auslieferungen" })} cash={totalCash} labels /></tr>{/* v575 (Bild vom 29.12., 14:19): kein erklärender Satz mehr unter „Gesamt“ – die Aufteilung PPL + validiert steht beim Drüberfahren über den Betrag */}</tfoot>}</table>
          {moreGroups ? <p className="db-orders-more"><button type="button" className="segment-tab" onClick={() => setShowAllOrders((value) => !value)}>{showAllOrders ? "Weniger anzeigen" : `Alle ${orderGroups.length} Kunden anzeigen`}</button></p> : null}</div>
        : <p className="py-5 text-sm text-slate-500">Sobald Leads einer Auslieferung zugeordnet und ausgeliefert werden, erscheint die Verteilung hier.</p>}{pick && range.valid ? <OrderLeadsDialog pick={pick} range={range} categoryIds={scopeIds} customers={customerInput} suppliers={supplierInput} onClose={() => setPick(null)} onOpenLead={(publicId) => { setPick(null); setPage("Leads", "lead", publicId); }} /> : null}</section>
    <section id="dashboard-stundenverlauf" className="analytics-grid mt-4">{/* v503 (Wunsch vom 13.12.: Tag, Woche, Monat, Jahr – und „benenne den Stundenverlauf sinnvoll um“): „Lead-Verlauf“ statt „Stundenverlauf“ (die Abschnitts-Adresse bleibt) */}<LeadTimeline rangeFrom={range.from} rangeUntil={range.until} period={period} valid={range.valid} categoryIds={scopeIds} customers={customerInput} suppliers={supplierInput} ready={overview && filtersReady} clock={clock} onPlatforms={() => setTab("statistik")} preping={PREPING_HINT} /><article className="surface-panel focus-panel"><span className="eyebrow has-icon"><Activity className="eyebrow-icon" aria-hidden="true" /> INTEGRATIONSGESUNDHEIT</span><div className="db-health"><span className={`db-ring ${health.warnings ? "is-warn" : ""}`} style={{ "--rate": `${health.total ? Math.round((health.healthy / health.total) * 100) : 0}%` } as CSSProperties} aria-hidden="true"><b>{health.total ? `${Math.round((health.healthy / health.total) * 100)} %` : "–"}</b></span><h2>{integrations.isLoading ? "…" : health.total ? `${health.healthy}/${health.total} stabil` : "Keine aktive API"}</h2></div><p>{health.warnings ? `${health.warnings} ${health.warnings === 1 ? "Schnittstelle braucht" : "Schnittstellen brauchen"} Aufmerksamkeit.` : health.total ? `${health.total === 1 ? "Eine Schnittstelle ist" : `${health.total} Schnittstellen sind`} eingeschaltet – gezählt wie unter „API-Fehler“, letzte 30 Tage.` : "Regelmäßige Prüfungen zeigen dir sofort, wenn eine Schnittstelle aus dem Takt kommt."}</p>{health.rows.length > 0 && <ul className="db-apis">{health.rows.map((row) => <li key={row.id} className={HEALTH_CLASS[row.state]} title={row.title}><i aria-hidden="true" /><span>{row.name}</span><em>{HEALTH_WORD[row.state]}</em></li>)}</ul>}{health.total > health.rows.length && <p className="db-apis-more">und {health.total - health.rows.length} weitere</p>}<div className="focus-foot"><span><RadioTower className="mr-1 inline h-3.5 w-3.5" />Letzter Status</span><strong>{health.broken ? "Gestört" : health.warnings ? "Prüfen" : health.total ? "Stabil" : "Wartet"}</strong></div><button type="button" className="focus-more" onClick={() => setPage("API-Fehler")}>Details und Fehler ansehen<ArrowRight aria-hidden="true" /></button></article></section>
    {/* v469: Die Karte steht immer da – mit den Filtern des Dashboards direkt in der Karte (dieselben wie oben). Ohne vollständigen Zeitraum steht statt der Karte ein Hinweis. */}
    <div id="dashboard-karte"><LeadMap from={range.from} until={range.until} categoryIds={scopeIds} customers={customerInput} suppliers={supplierInput} onOpenLead={(publicId) => setPage("Leads", "lead", publicId)} filters={mapBar} ready={range.valid && filtersReady} wait={range.valid ? "Kunden und Lieferanten werden geladen …" : "Wähle einen vollständigen Zeitraum – dann erscheint die Karte."} /></div>
    <section id="dashboard-lead-puls" className="surface-panel recent-panel pulse-panel">
      <div className="panel-title pulse-head"><div><span className="eyebrow has-icon"><HeartPulse className="eyebrow-icon pulse-heart" aria-hidden="true" /> LEAD-PULS</span><h2>Neueste Leads{scopeIds ? ` · ${scopeText}` : ""}{customers ? ` · ${customerText}` : ""}{suppliers ? ` · von ${supplierText}` : ""}</h2>
        {/* Die Zahlen zählen ALLE Leads des Zeitraums – nicht nur die, die gerade geladen sind */}
        <p className="pulse-live"><i />{!dashboard.data ? "Leads werden geladen …" : pulseTotal ? <>{pulseTotal.toLocaleString("de-DE")} {pulseTotal === 1 ? "Lead" : "Leads"} · {range.label}{scopeIds ? `, nur ${scopeIds.length === 1 ? "diese Kategorie" : "diese Kategorien"}` : ""}{customers ? `, ausgeliefert an ${customerText}` : ""}{suppliers ? `, von ${supplierText}` : ""}{pulseDay ? <> · davon {pulseDay.toLocaleString("de-DE")} in den letzten 24 Stunden</> : null}</> : <>Filter: {range.label}{scopeIds ? `, nur ${scopeIds.length === 1 ? "diese Kategorie" : "diese Kategorien"}` : ""}{customers ? `, ausgeliefert an ${customerText}` : ""}{suppliers ? `, von ${supplierText}` : ""} – neue Leads erscheinen hier sofort</>}</p></div>
        {pulseTotal > 0 && <button type="button" className="segment-tab pulse-open-all" onClick={() => setPage("Leads")}>Alle in „Leads“ öffnen</button>}</div>
      {/* Festes Fenster: alle Leads des Zeitraums, zum Rollen – die Seite wird nicht endlos lang. Ein Klick öffnet den Lead. */}
      {recent?.length ? <div className="recent-list pulse-window" role="list" aria-label="Neueste Leads" tabIndex={0}>{recent.map((lead) => { const status = statusStyle(lead.status); const name = leadDisplayName(lead) || lead.publicId; const initials = [lead.firstName, lead.lastName].map((part) => (part ?? "").trim()).filter((part) => /^[A-Za-zÄÖÜäöü]/.test(part)).map((part) => part[0]).join("").toUpperCase() || "L"; const created = new Date(lead.createdAt); const today = created.toDateString() === new Date().toDateString(); const cat = look(lead.categoryId); return <button key={lead.id} type="button" role="listitem" className="recent-row" title={`${name} öffnen`} style={{ "--cat": cat.color } as CSSProperties} onClick={() => setPage("Leads", "lead", lead.publicId)}><span className="lead-initial">{initials}</span><span className="recent-name"><strong>{name}</strong><small>{lead.publicId} · {[lead.postcode, lead.city].filter(Boolean).join(" ") || "—"}</small></span><span className="recent-type" data-emoji={cat.emoji || undefined}>{categories.data?.find((category) => category.id === lead.categoryId)?.name ?? "Lead"}</span><span className="pulse-status cat-strong" style={catPill(status.color)}>{status.label}</span><time dateTime={created.toISOString()} title={created.toLocaleString("de-DE")}>{today ? created.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : created.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })}</time></button>; })}{pulseTotal > recent.length && <p className="pulse-more">Das sind die neuesten {recent.length.toLocaleString("de-DE")} von {pulseTotal.toLocaleString("de-DE")} Leads. <button type="button" onClick={() => setPage("Leads")}>Alle ansehen</button></p>}</div>
        : dashboard.data ? <p className="pulse-none">Für den gewählten Zeitraum{scopeIds ? (scopeIds.length === 1 ? " und diese Kategorie" : " und diese Kategorien") : ""}{customers ? ` und ${customerText}` : ""}{suppliers ? ` von ${supplierText}` : ""} liegen keine Leads vor.</p>
        : <p className="pulse-none">Leads werden geladen …</p>}
    </section>
    </>}
    {quotaFirm !== null && <FirmQuotaDialog firmKey={quotaFirm} categories={categories.data ?? []} onClose={() => setQuotaFirm(null)} />}
  </div>;
}

/** v430: Zeile der Auslieferungsverteilung in Worten – Auslieferung (Nummer), Käufer, Lieferant, Sparte. */
const rowContext = (row: { orderId: number | null; orderName: string; orderNumber: string; buyerName: string; supplierName: string; categoryName: string }) => [row.orderId ? `${row.orderName} (${row.orderNumber})` : row.orderName, row.buyerName, row.supplierName, row.categoryName].filter(Boolean).join(" · ");
const pickStamp = (value: Date | string) => new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** v430: die Leads hinter einer Zahl – neueste zuerst, mit Grund (Dublette bei …, abgelehnt: …, Reklamation …); Klick öffnet den Lead. */
export function OrderLeadsDialog({ pick, range, categoryIds, customers, suppliers, onClose, onOpenLead }: { pick: OrderPickState; range: { from?: Date | null; until?: Date | null; label: string }; categoryIds?: number[]; /** v432 */ customers?: CustomerScope; /** v445 */ suppliers?: string[]; onClose: () => void; onOpenLead: (publicId: string) => void }) {
  const leads = trpc.leadops.orderDistributionLeads.useQuery({ from: range.from ?? undefined, until: range.until ?? undefined, categoryIds, rowKey: pick.rowKey, buyer: pick.buyer, figure: pick.figure, customers, suppliers }, { retry: false, placeholderData: (previous) => previous }); // v476: läuft die Uhr des Dashboards weiter, bleibt die Liste stehen, bis die neue da ist
  const data = leads.data; const when = pick.figure === "claims" ? "Eingang der Reklamation" : "Zeitpunkt der Auslieferung";
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="fx-scope db-pick-dialog">
      <DialogHeader><DialogTitle>{PICK_LABEL[pick.figure]}{data ? <span className="db-pick-count"> · {count(data.total)} {data.total === 1 ? "Lead" : "Leads"}{"sum" in data && typeof data.sum === "number" ? ` · ${data.sum.toLocaleString("de-DE", { style: "currency", currency: "EUR" })}` : ""}</span> : null}</DialogTitle><DialogDescription>{pick.context} · Zeitraum: {range.label}</DialogDescription></DialogHeader>
      {leads.isLoading ? <p className="db-pick-empty">Leads werden geladen …</p>
        : leads.error ? <p className="db-pick-empty">Die Leads konnten nicht geladen werden: {leads.error.message}</p>
        : !data?.items.length ? <p className="db-pick-empty">Hier stehen keine Leads – die Zahl ist inzwischen 0.</p>
        : <ul className="db-pick-list" aria-label={`${PICK_LABEL[pick.figure]}: Leads`}>{data.items.map((item) => <li key={item.key}>
          <button type="button" disabled={!item.publicId} title={item.publicId ? `${item.name} öffnen` : "Den Lead gibt es nicht mehr"} onClick={() => item.publicId && onOpenLead(item.publicId)}>
            <span className="db-pick-name"><strong>{item.name}</strong><small>{[item.publicId, item.place, item.categoryName].filter(Boolean).join(" · ")}</small></span>
            <span className="db-pick-note">{item.note}{pick.rowKey === null && !pick.buyer ? <small>an {item.buyerName}</small> : null}</span>
            <time dateTime={new Date(item.at).toISOString()} title={when}>{pickStamp(item.at)}</time>
            <ChevronRight aria-hidden="true" />
          </button>
        </li>)}</ul>}
      {data && data.total > data.items.length ? <p className="db-pick-more">Das sind die neuesten {count(data.items.length)} von {count(data.total)} Leads.</p> : null}
    </DialogContent>
  </Dialog>;
}
