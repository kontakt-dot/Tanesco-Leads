import CategoryMultiSelect, { type CategoryWords } from "@/components/CategoryMultiSelect";
import { formatRangeDate, PERIOD_GROUPS, periodName, rangeDayCount, weekdayName, type DashboardPeriod, type DashboardRange, type OpenDays } from "@/lib/dashboardPeriod";
import { ArrowLeftRight, CalendarDays, ChevronDown, RotateCcw } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/**
 * Die Filterleiste des Dashboards: Zeitraum (in Gruppen, eigene Tage gleich daneben), Sparten (mehrere zugleich, als farbige Schilder) und
 * „Zurücksetzen“, sobald etwas anders ist als am Anfang. Seit v429 eine eigene Baustein-Datei – die Gespräche (Liste und Bestenliste) zeigen
 * genau dieselbe Leiste (Wunsch vom 02.12.: „bau hier den Filter ein wie beim Dashboard mit Zeitraum und Lead-Kategorien – 1 zu 1 gleich“).
 * `children` steht hinter den Sparten (im Dashboard: „Kunden“ und bei den Plattformen „Zeitraum nach“).
 * Das Aussehen hängt an `.db .db-filterbar…` – außerhalb des Dashboards liegt die Leiste deshalb in `.fx-scope.db` (siehe `wrap`).
 */
/** v495: `day` – das Feld „Einzelner Tag“ */
export type PeriodBarLabels = { period: string; customFrom: string; customTo: string; since: string; before: string; day: string };
export const DASHBOARD_BAR_LABELS: PeriodBarLabels = { period: "Dashboard-Zeitraum", customFrom: "Dashboard-Zeitraum von", customTo: "Dashboard-Zeitraum bis", since: "Dashboard: erstellt ab Tag", before: "Dashboard: erstellt vor Tag", day: "Dashboard: einzelner Tag" };
/** v469: dieselbe Leiste noch einmal in der Lead-Karte – eigene Namen, damit jedes Feld auf der Seite eindeutig heißt */
export const MAP_BAR_LABELS: PeriodBarLabels = { period: "Lead-Karte: Zeitraum", customFrom: "Lead-Karte: Zeitraum von", customTo: "Lead-Karte: Zeitraum bis", since: "Lead-Karte: erstellt ab Tag", before: "Lead-Karte: erstellt vor Tag", day: "Lead-Karte: einzelner Tag" };
export type CustomDays = { from: string; to: string };
export type { OpenDays };
type Categories = ComponentProps<typeof CategoryMultiSelect>["categories"];

export function PeriodCategoryBar({ period, onPeriod, range, custom, onCustom, open, onOpen, categories, categoryIds, onCategories, changed, onReset, resetTitle = "Zeitraum und Kategorien wie am Anfang", labels = DASHBOARD_BAR_LABELS, wrap = false, children, categoryCaption = "Kategorie", categoryWords, hostClass, ariaLabel = "Filter" }: {
  period: DashboardPeriod; onPeriod: (next: DashboardPeriod) => void; range: DashboardRange;
  custom: CustomDays; onCustom: (patch: Partial<CustomDays>) => void; open: OpenDays; onOpen: (patch: Partial<OpenDays>) => void;
  categories: Categories; categoryIds: number[]; onCategories: (next: number[]) => void;
  changed: boolean; onReset: () => void; resetTitle?: string; labels?: PeriodBarLabels;
  /** außerhalb des Dashboards: in `.fx-scope.db` legen, damit die Leiste genauso aussieht */ wrap?: boolean; children?: ReactNode;
  /** v466 (Gespräche): „Kategorie“ statt „Sparten“ – Überschrift des Felds und die Wörter in der Auswahl */ categoryCaption?: string; categoryWords?: CategoryWords;
  /** v466 (Gespräche): eigene Klasse am Rahmen der Leiste. Nur mit `wrap`. (Die Suche stand von v466 bis v468 rechts daneben – seit v469 wieder unter den Smileys.) */ hostClass?: string;
  /** v469: Name der Leiste für Vorlese-Programme – die Leiste steht im Dashboard zweimal (oben und in der Lead-Karte) */ ariaLabel?: string;
}) {
  const bar = <section className="db-filterbar is-compact is-hero" aria-label={ariaLabel}>
    <label className="db-seg db-seg-period" title={range.valid ? (period === "all" ? `bis ${formatRangeDate(range.until)}` : period === "day" ? `${weekdayName(range.from)}, ${formatRangeDate(range.from)}` : `${formatRangeDate(range.from)} – ${formatRangeDate(range.until)}`) : undefined}><span className="db-seg-badge" aria-hidden="true"><CalendarDays /></span><span className="db-seg-text" aria-hidden="true"><small>Zeitraum</small><b>{periodName(period)}</b></span><ChevronDown className="db-seg-caret" aria-hidden="true" /><select aria-label={labels.period} value={period} onChange={(event) => onPeriod(event.target.value as DashboardPeriod)}>{PERIOD_GROUPS.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}</select></label>
    {/* v495: „Einzelner Tag“ – ein Feld mit Kalender */}
    {period === "day" && <span className="db-days" role="group" aria-label="Einzelner Tag"><input aria-label={labels.day} type="date" value={open.day} onChange={(event) => onOpen({ day: event.target.value })} /></span>}
    {period === "custom" && <span className="db-days" role="group" aria-label="Erstellt zwischen"><input aria-label={labels.customFrom} type="date" value={custom.from} onChange={(event) => onCustom({ from: event.target.value })} /><span aria-hidden="true">–</span><input aria-label={labels.customTo} type="date" value={custom.to} onChange={(event) => onCustom({ to: event.target.value })} />{range.problem === "order" && <button type="button" className="db-swap" title="Von und Bis tauschen" aria-label="Von und Bis tauschen" onClick={() => onCustom({ from: custom.to, to: custom.from })}><ArrowLeftRight aria-hidden="true" /></button>}</span>}
    {period === "since" && <span className="db-days" role="group" aria-label="Erstellt ab"><input aria-label={labels.since} type="date" value={open.since} onChange={(event) => onOpen({ since: event.target.value })} /></span>}
    {period === "before" && <span className="db-days" role="group" aria-label="Erstellt vor"><input aria-label={labels.before} type="date" value={open.before} onChange={(event) => onOpen({ before: event.target.value })} /></span>}
    {(!range.valid || period === "custom" || period === "since" || period === "before" || period === "day") && <span className={`db-range ${range.valid ? "" : "is-invalid"}`} role="status">{!range.valid ? (range.problem === "order" ? "Bis liegt vor Von" : "Bitte Tag wählen") : period === "day" ? weekdayName(range.from) : period === "before" ? `bis ${formatRangeDate(range.until)}` : `${rangeDayCount(range.from, range.until)} ${rangeDayCount(range.from, range.until) === 1 ? "Tag" : "Tage"}`}</span>}
    <span className="db-seg-line" aria-hidden="true" />
    {/* v400: Die gewählten Sparten stehen als farbige Schilder im Feld (vorher ab drei nur „3 Sparten“) */}
    <CategoryMultiSelect categories={categories} value={categoryIds} onChange={onCategories} className="db-pick-cats db-seg db-seg-cats" caption={categoryCaption} words={categoryWords} pills />
    {children}
    {changed && <button type="button" className="db-reset" onClick={onReset} aria-label="Zurücksetzen" title={resetTitle}><RotateCcw aria-hidden="true" /><span>Zurücksetzen</span></button>}
  </section>;
  return wrap ? <div className={`fx-scope db db-bar-host${hostClass ? ` ${hostClass}` : ""}`}>{bar}</div> : bar;
}
