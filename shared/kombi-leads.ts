/**
 * v538 – Kombi-Leads (PV + Wärmepumpe). Wunsch vom 22.12., 09:00: „… eine neue Lead-Sparte anlegen, und zwar PV und Wärmepumpe. Das nennen wir
 * Kombi-Leads. Und da geht es quasi darum, dass wir ganz normal die Photovoltaik-Kampagne machen. Und wenn Leute noch zusätzlich Interesse haben an
 * Wärmepumpe, … dann möchte ich, dass diese Leads nochmal separat gespeichert werden als Kombi-Lead. Ziel ist es, dass wir die durch eine separate
 * Auslieferung eine Woche später nochmal ausliefern.“
 *
 * So läuft es (Server: server/kombi-leads.ts, Vorschau: client/src/demo/kombi.ts – beide rechnen mit diesen Regeln):
 *  - Einmal einrichten (Lead-Kategorien → „Kombi-Leads einrichten“): Es entsteht die Kategorie „Kombi-Leads“ (Kürzel KOMBI) mit den Feldern von
 *    Photovoltaik und Wärmepumpe. Ab diesem Moment – nichts rückwirkend – schaut die Software bei jedem freigegebenen Photovoltaik-Lead nach,
 *    ob der Kunde auch eine Wärmepumpe will.
 *  - Woran sie das erkennt: seit v567 nur am Feld „Kombi Lead: ja“ (OnDialer: „kombi_lead“; bis v566 auch „Wärmepumpe: Ja“, „Interesse Wärmepumpe: Ja“)
 *    – oder daran, dass der Dialer im Gespräch die Leadsparte „PV+WP“ genannt hat.
 *  - Dann legt sie eine Kopie als eigenen Lead in „Kombi-Leads“ an (Status „Freigegeben“). Der PV-Lead bleibt, wie er ist, und läuft normal weiter.
 *  - Die Kopie wartet 7 Tage (einstellbar) ab dem PV-Lead und geht dann über die Auslieferung für Kombi-Leads raus – wie jeder freigegebene Lead.
 *  - Nie dabei: Gespräch, Aufnahme, Bewertung, Agent und Einwilligung (Opt-in) – die Kopie trägt nur die Angaben des Kunden.
 *  - Nur Photovoltaik-Leads: Wärmepumpen-Leads gehen weiter nur ihren Weg (z. B. exklusiv an einen Käufer).
 *
 * v552 – Verteilung nach Wochentagen (Plan vom 22.12., 19:58; gebaut am 23.12., 19:40: „ja bau die Verteilung aber noch nicht starten“):
 *  - Eingeschaltet (Karte unter Lead-Kategorien) gehen die Kombi-Leads einer Woche in der Woche darauf raus – an den Tagen der Verteilung,
 *    je ab 8 Uhr, der älteste zuerst, höchstens so viele am Tag wie eingestellt (Standard: Dienstag 40, Mittwoch 40, Donnerstag der Rest).
 *  - Ausgeschaltet (Standard – „noch nicht starten“): alles wie bisher, Wartezeit in Tagen nach dem PV-Lead.
 *  - Der Tag steht am Kombi-Lead (metadata.kombi.plannedAt). Ist ein Tag voll, rückt er auf den nächsten Tag der Verteilung.
 */
import { categoryProducts } from "./dialer-contact";
import { categoryTier, isKombiCategory } from "./category-order";
import { copyableLeadMetadata, withoutConversation } from "./lead-fields";
import { retryStamp } from "./work-hours";

export { isKombiCategory };

/** So lange wartet ein Kombi-Lead nach dem PV-Lead (Tage) – einstellbar unter Lead-Kategorien. */
export const KOMBI_WAIT_DAYS = 7;
export const KOMBI_MAX_WAIT_DAYS = 60;
/** Ist ein Kombi-Lead so lange überfällig (keine Auslieferung für Kombi-Leads), geht er nicht mehr von selbst – kein Schwall alter Leads an einen Käufer. */
export const KOMBI_LATE_DAYS = 14;
/** So lange nach dem Eingang schaut die Software noch nach (die Angaben aus dem Gespräch kommen manchmal erst nach Minuten). */
export const KOMBI_LOOK_DAYS = 3;
/** Die Kategorie, die beim Einrichten entsteht. */
export const KOMBI_CATEGORY = { name: "Kombi-Leads", shortcode: "KOMBI", emoji: "☀️♨️", color: "#f59e0b", offerDescription: "Photovoltaik-Interessenten, die zusätzlich eine Wärmepumpe wollen. Sie gehen eine Woche nach dem PV-Lead über eine eigene Auslieferung raus." } as const;
/** Aus diesen Status entsteht ein Kombi-Lead: Der PV-Lead ist freigegeben (oder schon weiter). Nicht aus „Neu“, „Reklamiert“, „Fehlerhaft“, „Deaktiviert“. */
export const KOMBI_SOURCE_STATUSES = ["genehmigt", "zugewiesen", "dublette", "vorab_abgelehnt", "hängend"] as const;
/** Ist der PV-Lead bei der Fälligkeit so, geht der Kombi-Lead nicht raus. */
export const KOMBI_STOP_STATUSES = ["fehlerhaft", "deaktiviert"] as const;

/* ------------------------------------------------------------------ v552: Verteilung nach Wochentagen */

/** Ab dieser Stunde (deutsche Zeit) gehen Kombi-Leads an einem Tag der Verteilung raus – wie beim Kontingent im Dashboard (v550). */
export const KOMBI_PLAN_HOUR = 8;
export const KOMBI_PLAN_MAX = 100_000;
/** Montag = 1 … Sonntag = 7 */
export const KOMBI_WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;
/** Ein Tag der Verteilung: so viele Kombi-Leads höchstens – `null` = „der Rest“ (alle übrigen). */
export type KombiPlanDay = { weekday: number; amount: number | null };
export type KombiPlan = { enabled: boolean; days: KombiPlanDay[] };
/** Plan vom 22.12.: Dienstag 40, Mittwoch 40, Donnerstag der Rest – ausgeschaltet, bis man ihn einschaltet. */
export const KOMBI_PLAN_DEFAULT: KombiPlan = { enabled: false, days: [{ weekday: 2, amount: 40 }, { weekday: 3, amount: 40 }, { weekday: 4, amount: null }] };

export type KombiSettings = { enabled: boolean; categoryId: number | null; waitDays: number; /** ab hier (ISO) – nichts rückwirkend */ since: string | null; /** v552 */ plan: KombiPlan };
export const EMPTY_KOMBI: KombiSettings = { enabled: false, categoryId: null, waitDays: KOMBI_WAIT_DAYS, since: null, plan: { ...KOMBI_PLAN_DEFAULT, days: KOMBI_PLAN_DEFAULT.days.map((day) => ({ ...day })) } };

const isoOf = (value: unknown): string | null => value instanceof Date ? (Number.isFinite(value.getTime()) ? value.toISOString() : null) : typeof value === "string" && value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null;
const plainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** v552: Plan lesen – jeder Wochentag höchstens einmal, Menge 1 … 100.000 oder „der Rest“ (null); ohne gültigen Tag der Standard. Aus, wenn nicht ausdrücklich an. */
export function readKombiPlan(raw: unknown): KombiPlan {
  const value = plainObject(raw) ? raw : {}; const seen = new Set<number>(); const days: KombiPlanDay[] = [];
  for (const item of Array.isArray(value.days) ? value.days : []) {
    if (!plainObject(item)) continue; const weekday = Math.round(Number(item.weekday)); if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7 || seen.has(weekday)) continue;
    const number = item.amount === null || item.amount === undefined || item.amount === "" ? null : Math.round(Number(item.amount));
    if (number !== null && !(Number.isFinite(number) && number >= 1)) continue;
    seen.add(weekday); days.push({ weekday, amount: number === null ? null : Math.min(KOMBI_PLAN_MAX, number) });
  }
  days.sort((a, b) => a.weekday - b.weekday);
  return { enabled: value.enabled === true && days.length > 0, days: days.length ? days : KOMBI_PLAN_DEFAULT.days.map((day) => ({ ...day })) };
}
/** Einstellungen aus der Datenbank lesen (tenantSettings.kombiLeads) – Fehlendes bekommt den Standard. */
export function readKombiSettings(raw: unknown): KombiSettings {
  const value = typeof raw === "string" ? (() => { try { return JSON.parse(raw) as unknown; } catch { return null; } })() : raw;
  if (!plainObject(value)) return { ...EMPTY_KOMBI, plan: readKombiPlan(null) };
  const categoryId = Number(value.categoryId); const wait = Math.round(Number(value.waitDays));
  return { enabled: value.enabled === true, categoryId: Number.isInteger(categoryId) && categoryId > 0 ? categoryId : null, waitDays: Number.isFinite(wait) && wait >= 1 ? Math.min(KOMBI_MAX_WAIT_DAYS, wait) : KOMBI_WAIT_DAYS, since: isoOf(value.since), plan: readKombiPlan(value.plan) };
}
export const kombiReady = (settings: KombiSettings) => Boolean(settings.categoryId && settings.since);

/**
 * Die Kategorien, aus denen Kombi-Leads entstehen: alle Photovoltaik-Kategorien – nicht die Kombi-Kategorie selbst, keine Vorlagen und keine Kategorie, die schon
 * beides ist (z. B. „Photovoltaik & Wärmepumpe“ der Vertriebspipeline).
 */
export function kombiSourceCategories<T extends { id: number; name: string; shortcode?: string | null; isTemplate?: boolean | null }>(categories: readonly T[], kombiCategoryId: number | null): T[] {
  return categories.filter((category) => category.id !== kombiCategoryId && !category.isTemplate && !isKombiCategory(category) && categoryTier(category) === 0 && !categoryProducts(`${category.name} ${category.shortcode ?? ""}`).wp);
}

/* ------------------------------------------------------------------ Woran die Software das zweite Interesse erkennt */

const keyOf = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "");
const yes = (value: unknown) => typeof value === "boolean" ? value : typeof value === "number" ? value === 1 : typeof value === "string" && /^(ja|yes|true|1|x|j|y)\b/i.test(value.trim());
/**
 * Felder, die sagen „will auch eine Wärmepumpe“ – in jeder Schreibweise.
 * v567 (28.12., 16:00: OnDialer schickt jetzt ein eigenes Feld „Kombi Lead“ als „kombi_lead“): Es zählt nur noch dieses Feld. Bis v566 zählte auch
 * „Wärmepumpe: Ja“ (waermepumpe, pv_waermepumpe, Interesse Wärmepumpe …) – bei Hyper schickt OnDialer aber immer ein Feld „Wärmepumpe“ mit, das dort
 * auch „hat schon eine Wärmepumpe“ heißen kann. Kombi-Leads, die vorher so entstanden sind, bleiben, wie sie sind.
 */
const KOMBI_FIELDS: Array<{ keys: string[]; label: string }> = [
  { keys: ["kombi_lead", "pv_kombi_lead", "wp_kombi_lead", "kombilead", "kombi"], label: "Kombi Lead: ja" },
];
const FIELD_INDEX = new Map<string, string>(KOMBI_FIELDS.flatMap((entry) => entry.keys.map((key) => [keyOf(key), entry.label] as const)));
/**
 * Will der Kunde (auch) eine Wärmepumpe? Liefert den Grund in Worten („Wärmepumpe: Ja“) oder null.
 * `dialerCategory`: Leadsparte, die der Dialer im freigegebenen Gespräch genannt hat („PV+WP“ = beides).
 */
export function kombiReason(metadata: unknown, dialerCategory?: string | null): string | null {
  const meta = plainObject(metadata) ? metadata : {};
  for (const [key, value] of Object.entries(meta)) { const label = FIELD_INDEX.get(keyOf(key)); if (label && yes(value)) return label; }
  if (dialerCategory) { const both = categoryProducts(dialerCategory); if (both.pv && both.wp) return `Leadsparte laut Dialer: ${String(dialerCategory).trim().slice(0, 40)}`; }
  return null;
}

/* ------------------------------------------------------------------ Vermerke am Lead */

/** Am Kombi-Lead (metadata.kombi): woher er kommt und wann er rausgeht. */
export type KombiMark = { of: number; ofPublicId: string; ofCategory: string; why: string; createdAt: string; releaseAt: string; /** Wartezeit beim Anlegen (Tage) */ waitDays: number; releasedAt: string | null; stoppedAt: string | null; stopReason: string | null;
  /** v552: wann der PV-Lead kam (seine Woche zählt bei der Verteilung) */ ofAt: string | null; /** v552: sein Tag der Verteilung (8 Uhr) – nur, solange die Verteilung an ist */ plannedAt: string | null };
/** Am PV-Lead (metadata.kombiLead): sein Kombi-Lead. */
export type KombiLink = { leadId: number; publicId: string; at: string; releaseAt: string };

export function kombiMarkOf(metadata: unknown): KombiMark | null {
  const raw = plainObject(metadata) ? metadata.kombi : null; if (!plainObject(raw)) return null;
  const of = Number(raw.of); const releaseAt = isoOf(raw.releaseAt); if (!Number.isInteger(of) || of <= 0 || !releaseAt) return null;
  const wait = Math.round(Number(raw.waitDays));
  return { of, ofPublicId: String(raw.ofPublicId ?? ""), ofCategory: String(raw.ofCategory ?? ""), why: String(raw.why ?? ""), createdAt: isoOf(raw.createdAt) ?? releaseAt, releaseAt, waitDays: Number.isFinite(wait) && wait >= 1 ? wait : KOMBI_WAIT_DAYS, releasedAt: isoOf(raw.releasedAt), stoppedAt: isoOf(raw.stoppedAt), stopReason: typeof raw.stopReason === "string" ? raw.stopReason : null, ofAt: isoOf(raw.ofAt), plannedAt: isoOf(raw.plannedAt) };
}
export function kombiLinkOf(metadata: unknown): KombiLink | null {
  const raw = plainObject(metadata) ? metadata.kombiLead : null; if (!plainObject(raw)) return null;
  const leadId = Number(raw.leadId); const at = isoOf(raw.at); if (!Number.isInteger(leadId) || leadId <= 0 || !at) return null;
  return { leadId, publicId: String(raw.publicId ?? ""), at, releaseAt: isoOf(raw.releaseAt) ?? at };
}
/** Ist der Lead ein Kombi-Lead (Kopie)? Solche Leads bekommen nie ein neues Gespräch und zählen nicht als Dublette ihres PV-Leads. */
export const isKombiCopy = (metadata: unknown): boolean => Boolean(plainObject(metadata) && plainObject(metadata.kombi));
/** Wartet der Kombi-Lead noch auf seinen Tag? (freigegeben, noch nicht raus, nicht gestoppt) */
export function kombiWaiting(metadata: unknown, status: string | null | undefined): KombiMark | null {
  const mark = kombiMarkOf(metadata); return mark && status === "genehmigt" && !mark.releasedAt && !mark.stoppedAt ? mark : null;
}

export const kombiReleaseAt = (base: Date | string | number, waitDays: number): Date => new Date(new Date(base).getTime() + Math.max(1, waitDays) * 86_400_000);
/** v552: Wann er fällig ist – bei der Verteilung sein Tag, sonst PV-Lead + Wartezeit. */
export const kombiDueAt = (mark: Pick<KombiMark, "plannedAt" | "releaseAt">): string => mark.plannedAt ?? mark.releaseAt;
/** v552: Wann der PV-Lead kam (ältere Vermerke: aus Fälligkeit minus Wartezeit). */
export const kombiOfAt = (mark: Pick<KombiMark, "ofAt" | "releaseAt" | "waitDays">): string => mark.ofAt ?? new Date(new Date(mark.releaseAt).getTime() - mark.waitDays * 86_400_000).toISOString();

/* ------------------------------------------------------------------ v552: Tage der Verteilung (deutsche Zeit, Sommer- und Winterzeit) */

const WEEKDAY_OF: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
function berlinParts(at: Date): { day: string; weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, weekday: WEEKDAY_OF[get("weekday")] ?? 1, hour: Number(get("hour")) };
}
const shiftDay = (day: string, count: number): string => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };
const weekdayOfDay = (day: string): number => { const [y, m, d] = day.split("-").map(Number); const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return js === 0 ? 7 : js; };
/** 8 Uhr deutscher Zeit an diesem Tag */
function slotOn(day: string): Date {
  for (const offset of [1, 2]) { const at = new Date(`${day}T${String(KOMBI_PLAN_HOUR).padStart(2, "0")}:00:00+0${offset}:00`); const parts = berlinParts(at); if (parts.day === day && parts.hour === KOMBI_PLAN_HOUR) return at; }
  return new Date(`${day}T${String(KOMBI_PLAN_HOUR - 1).padStart(2, "0")}:00:00Z`);
}
const planDay = (plan: KombiPlan, weekday: number) => plan.days.find((day) => day.weekday === weekday) ?? null;
/** v552: Der erste Tag der Verteilung in der Woche nach der Woche des PV-Leads (Montag bis Sonntag) – um 8 Uhr. */
export function kombiFirstSlot(plan: KombiPlan, pvAt: Date | string): Date {
  const { day, weekday } = berlinParts(new Date(pvAt)); const monday = shiftDay(day, 8 - weekday);
  for (let index = 0; index < 7; index += 1) if (planDay(plan, index + 1)) return slotOn(shiftDay(monday, index));
  return slotOn(monday);
}
/** v552: Der nächste Tag der Verteilung nach diesem Zeitpunkt – um 8 Uhr. */
export function kombiNextSlot(plan: KombiPlan, after: Date): Date {
  const { day } = berlinParts(after);
  for (let index = 0; index <= 7; index += 1) { const next = shiftDay(day, index); const slot = slotOn(next); if (slot.getTime() > after.getTime() && planDay(plan, weekdayOfDay(next))) return slot; }
  return slotOn(shiftDay(day, 7));
}
/** v552: Heute ein Tag der Verteilung? `open`: schon 8 Uhr. `day`: der deutsche Kalendertag („2026-12-29“). */
export function kombiPlanToday(plan: KombiPlan, now: Date): { day: string; plan: KombiPlanDay | null; open: boolean } {
  const parts = berlinParts(now); const today = planDay(plan, parts.weekday);
  return { day: parts.day, plan: today, open: Boolean(today) && parts.hour >= KOMBI_PLAN_HOUR };
}
/** v552: Fiel diese Freigabe auf diesen deutschen Kalendertag? */
export const kombiSameDay = (at: string | Date | null | undefined, day: string): boolean => Boolean(at) && berlinParts(new Date(at as string)).day === day;
export const kombiDayText = (day: KombiPlanDay): string => `${KOMBI_WEEKDAYS[day.weekday - 1] ?? "?"} ${day.amount === null ? "der Rest" : day.amount.toLocaleString("de-DE")}`;
/** „Dienstag 40, Mittwoch 40, Donnerstag der Rest“ */
export const kombiPlanText = (plan: Pick<KombiPlan, "days">): string => plan.days.map(kombiDayText).join(", ");
/** Was die Kopie vom PV-Lead übernimmt: die Angaben des Kunden – ohne Gespräch, Opt-in, Auslieferung, Merker und Nummern der Software. */
const NOT_FOR_KOMBI = ["rawContactId", "rawBatch", "automationPending", "importBatchId", "sameCustomerLeadId", "sameCustomerLeadPublicId", "otherCampaignCallsDone", "deliveryRetry", "quickRetry", "techRetry", "kombi", "kombiLead", "duplicatedFromLeadId", "automationDuplicate", "duplicateOf", "lastAutomationRule", "smartflow", "creditCheck"];
export function kombiCopyMetadata(metadata: unknown, mark: KombiMark): Record<string, unknown> {
  const own = withoutConversation(copyableLeadMetadata(metadata));
  for (const key of NOT_FOR_KOMBI) delete own[key];
  return { ...own, kombi: mark, /* derselbe Kunde als eigener Lead für eine andere Auslieferung – keine Dublette (wie v520) */ sameCustomerLeadId: mark.of, sameCustomerLeadPublicId: mark.ofPublicId };
}

/* ------------------------------------------------------------------ Texte */

export const kombiWhen = (at: string | Date) => retryStamp(at);
export const kombiCreatedNote = (copyPublicId: string, mark: Pick<KombiMark, "why" | "releaseAt">, waitDays: number) =>
  `Kombi-Lead ${copyPublicId} angelegt – der Kunde will auch eine Wärmepumpe (${mark.why}). Er geht ${kombiWhen(mark.releaseAt)} Uhr über die Auslieferung für Kombi-Leads raus (${waitDays} Tage nach diesem Lead). Dieser Lead läuft normal weiter.`;
export const kombiCopyNote = (mark: Pick<KombiMark, "ofPublicId" | "ofCategory" | "why" | "releaseAt">) =>
  `Kombi-Lead von ${mark.ofPublicId}${mark.ofCategory ? ` (${mark.ofCategory})` : ""} – der Kunde will auch eine Wärmepumpe (${mark.why}). Wartet bis ${kombiWhen(mark.releaseAt)} Uhr, dann geht er über die Auslieferung für Kombi-Leads raus. Gespräch, Aufnahme und Einwilligung bleiben beim PV-Lead.`;
export const kombiReleaseNote = (mark: Pick<KombiMark, "ofPublicId" | "waitDays">) => `Kombi-Lead fällig (${mark.waitDays} Tage nach ${mark.ofPublicId}) – geht jetzt an die Auslieferung für Kombi-Leads.`;
/** v552: Texte bei der Verteilung nach Wochentagen */
export const kombiPlanCreatedNote = (copyPublicId: string, mark: Pick<KombiMark, "why" | "plannedAt" | "releaseAt">, plan: Pick<KombiPlan, "days">) =>
  `Kombi-Lead ${copyPublicId} angelegt – der Kunde will auch eine Wärmepumpe (${mark.why}). Er geht nach der Verteilung raus: frühestens ${kombiWhen(kombiDueAt(mark))} Uhr (${kombiPlanText(plan)} – je ab 8 Uhr, der älteste zuerst). Dieser Lead läuft normal weiter.`;
export const kombiPlanCopyNote = (mark: Pick<KombiMark, "ofPublicId" | "ofCategory" | "why" | "plannedAt" | "releaseAt">, plan: Pick<KombiPlan, "days">) =>
  `Kombi-Lead von ${mark.ofPublicId}${mark.ofCategory ? ` (${mark.ofCategory})` : ""} – der Kunde will auch eine Wärmepumpe (${mark.why}). Er geht nach der Verteilung raus: frühestens ${kombiWhen(kombiDueAt(mark))} Uhr (${kombiPlanText(plan)}). Gespräch, Aufnahme und Einwilligung bleiben beim PV-Lead.`;
export const kombiPlanReleaseNote = (mark: Pick<KombiMark, "ofPublicId">, day: KombiPlanDay) => `Kombi-Lead von ${mark.ofPublicId} nach der Verteilung freigegeben (${kombiDayText(day)}) – geht jetzt an die Auslieferung für Kombi-Leads.`;
export const KOMBI_NO_ORDER = "Es gibt noch keine Auslieferung für Kombi-Leads";
/** Warum ein fälliger Kombi-Lead nicht rausgeht. */
export const kombiStopNote = (reason: string) => `Kombi-Lead geht nicht von selbst raus: ${reason}`;
export const kombiOriginStopReason = (publicId: string, statusLabel: string) => `${publicId} steht auf „${statusLabel}“.`;
export const KOMBI_ORIGIN_GONE = "Der PV-Lead wurde gelöscht.";
export const kombiLateReason = (days: number) => `seit über ${days} Tagen fällig, es gab keine Auslieferung für Kombi-Leads. Bitte von Hand ausliefern.`;

/** Kurz unter dem Status in der Leads-Liste (wie „neuer Versuch …“). */
export function kombiStatusNote(metadata: unknown, status: string | null | undefined, now: Date = new Date()): { kind: "kombi"; short: string; long: string } | null {
  const mark = kombiWaiting(metadata, status); if (!mark) return null;
  const at = kombiDueAt(mark); const due = new Date(at).getTime() <= now.getTime(); // v552: bei der Verteilung ihr Tag
  return due
    ? { kind: "kombi", short: "Kombi · fällig", long: `Kombi-Lead von ${mark.ofPublicId}: seit ${kombiWhen(at)} Uhr fällig. Er geht raus, sobald es eine aktive Auslieferung für Kombi-Leads gibt.` }
    : { kind: "kombi", short: `Kombi · ab ${kombiWhen(at).replace(/, \d\d:\d\d$/, "")}`, long: mark.plannedAt ? `Kombi-Lead von ${mark.ofPublicId} (der Kunde will auch eine Wärmepumpe). Er geht nach der Verteilung raus: ab ${kombiWhen(at)} Uhr über die Auslieferung für Kombi-Leads.` : `Kombi-Lead von ${mark.ofPublicId} (der Kunde will auch eine Wärmepumpe). Er wartet bis ${kombiWhen(at)} Uhr und geht dann über die Auslieferung für Kombi-Leads raus.` };
}

/* ------------------------------------------------------------------ Übersicht unter Lead-Kategorien */

export type KombiCounts = { total: number; waiting: number; due: number; out: number; stopped: number; next: string | null };
export function kombiCounts(rows: ReadonlyArray<{ status: string; metadata: unknown }>, now: Date = new Date()): KombiCounts {
  const out: KombiCounts = { total: 0, waiting: 0, due: 0, out: 0, stopped: 0, next: null };
  for (const row of rows) {
    const mark = kombiMarkOf(row.metadata); if (!mark) continue; out.total += 1;
    if (mark.stoppedAt || ["fehlerhaft", "deaktiviert"].includes(row.status)) { out.stopped += 1; continue; }
    if (mark.releasedAt || row.status !== "genehmigt") { out.out += 1; continue; }
    const at = kombiDueAt(mark); // v552: bei der Verteilung ihr Tag
    if (new Date(at).getTime() <= now.getTime()) { out.due += 1; continue; }
    out.waiting += 1; if (!out.next || at < out.next) out.next = at;
  }
  return out;
}
