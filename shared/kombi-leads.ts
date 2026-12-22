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
 *  - Woran sie das erkennt: an den Angaben des Leads („Wärmepumpe: Ja“, „Kombi Lead: ja“, „Interesse Wärmepumpe: Ja“) – wie das Zusatzinteresse bei
 *    Wattfox – oder daran, dass der Dialer im Gespräch die Leadsparte „PV+WP“ genannt hat.
 *  - Dann legt sie eine Kopie als eigenen Lead in „Kombi-Leads“ an (Status „Freigegeben“). Der PV-Lead bleibt, wie er ist, und läuft normal weiter.
 *  - Die Kopie wartet 7 Tage (einstellbar) ab dem PV-Lead und geht dann über die Auslieferung für Kombi-Leads raus – wie jeder freigegebene Lead.
 *  - Nie dabei: Gespräch, Aufnahme, Bewertung, Agent und Einwilligung (Opt-in) – die Kopie trägt nur die Angaben des Kunden.
 *  - Nur Photovoltaik-Leads: Wärmepumpen-Leads gehen weiter nur ihren Weg (z. B. exklusiv an einen Käufer).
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

export type KombiSettings = { enabled: boolean; categoryId: number | null; waitDays: number; /** ab hier (ISO) – nichts rückwirkend */ since: string | null };
export const EMPTY_KOMBI: KombiSettings = { enabled: false, categoryId: null, waitDays: KOMBI_WAIT_DAYS, since: null };

const isoOf = (value: unknown): string | null => value instanceof Date ? (Number.isFinite(value.getTime()) ? value.toISOString() : null) : typeof value === "string" && value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null;
const plainObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Einstellungen aus der Datenbank lesen (tenantSettings.kombiLeads) – Fehlendes bekommt den Standard. */
export function readKombiSettings(raw: unknown): KombiSettings {
  const value = typeof raw === "string" ? (() => { try { return JSON.parse(raw) as unknown; } catch { return null; } })() : raw;
  if (!plainObject(value)) return { ...EMPTY_KOMBI };
  const categoryId = Number(value.categoryId); const wait = Math.round(Number(value.waitDays));
  return { enabled: value.enabled === true, categoryId: Number.isInteger(categoryId) && categoryId > 0 ? categoryId : null, waitDays: Number.isFinite(wait) && wait >= 1 ? Math.min(KOMBI_MAX_WAIT_DAYS, wait) : KOMBI_WAIT_DAYS, since: isoOf(value.since) };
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
/** Felder, die sagen „will auch eine Wärmepumpe“ – in jeder Schreibweise (wie das Zusatzinteresse bei Wattfox, shared/wattfox.ts). */
const KOMBI_FIELDS: Array<{ keys: string[]; label: string }> = [
  { keys: ["kombi_lead", "pv_kombi_lead", "wp_kombi_lead", "kombilead", "kombi"], label: "Kombi Lead: ja" },
  { keys: ["waermepumpe", "pv_waermepumpe", "wärmepumpe", "interesse_waermepumpe", "pv_interesse_waermepumpe", "interesse_an_waermepumpe", "waermepumpe_interesse", "interesse_wp", "wp_interesse"], label: "Wärmepumpe: Ja" },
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
export type KombiMark = { of: number; ofPublicId: string; ofCategory: string; why: string; createdAt: string; releaseAt: string; /** Wartezeit beim Anlegen (Tage) */ waitDays: number; releasedAt: string | null; stoppedAt: string | null; stopReason: string | null };
/** Am PV-Lead (metadata.kombiLead): sein Kombi-Lead. */
export type KombiLink = { leadId: number; publicId: string; at: string; releaseAt: string };

export function kombiMarkOf(metadata: unknown): KombiMark | null {
  const raw = plainObject(metadata) ? metadata.kombi : null; if (!plainObject(raw)) return null;
  const of = Number(raw.of); const releaseAt = isoOf(raw.releaseAt); if (!Number.isInteger(of) || of <= 0 || !releaseAt) return null;
  const wait = Math.round(Number(raw.waitDays));
  return { of, ofPublicId: String(raw.ofPublicId ?? ""), ofCategory: String(raw.ofCategory ?? ""), why: String(raw.why ?? ""), createdAt: isoOf(raw.createdAt) ?? releaseAt, releaseAt, waitDays: Number.isFinite(wait) && wait >= 1 ? wait : KOMBI_WAIT_DAYS, releasedAt: isoOf(raw.releasedAt), stoppedAt: isoOf(raw.stoppedAt), stopReason: typeof raw.stopReason === "string" ? raw.stopReason : null };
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
export const KOMBI_NO_ORDER = "Es gibt noch keine Auslieferung für Kombi-Leads";
/** Warum ein fälliger Kombi-Lead nicht rausgeht. */
export const kombiStopNote = (reason: string) => `Kombi-Lead geht nicht von selbst raus: ${reason}`;
export const kombiOriginStopReason = (publicId: string, statusLabel: string) => `${publicId} steht auf „${statusLabel}“.`;
export const KOMBI_ORIGIN_GONE = "Der PV-Lead wurde gelöscht.";
export const kombiLateReason = (days: number) => `seit über ${days} Tagen fällig, es gab keine Auslieferung für Kombi-Leads. Bitte von Hand ausliefern.`;

/** Kurz unter dem Status in der Leads-Liste (wie „neuer Versuch …“). */
export function kombiStatusNote(metadata: unknown, status: string | null | undefined, now: Date = new Date()): { kind: "kombi"; short: string; long: string } | null {
  const mark = kombiWaiting(metadata, status); if (!mark) return null;
  const due = new Date(mark.releaseAt).getTime() <= now.getTime();
  return due
    ? { kind: "kombi", short: "Kombi · fällig", long: `Kombi-Lead von ${mark.ofPublicId}: seit ${kombiWhen(mark.releaseAt)} Uhr fällig. Er geht raus, sobald es eine aktive Auslieferung für Kombi-Leads gibt.` }
    : { kind: "kombi", short: `Kombi · ab ${kombiWhen(mark.releaseAt).replace(/, \d\d:\d\d$/, "")}`, long: `Kombi-Lead von ${mark.ofPublicId} (der Kunde will auch eine Wärmepumpe). Er wartet bis ${kombiWhen(mark.releaseAt)} Uhr und geht dann über die Auslieferung für Kombi-Leads raus.` };
}

/* ------------------------------------------------------------------ Übersicht unter Lead-Kategorien */

export type KombiCounts = { total: number; waiting: number; due: number; out: number; stopped: number; next: string | null };
export function kombiCounts(rows: ReadonlyArray<{ status: string; metadata: unknown }>, now: Date = new Date()): KombiCounts {
  const out: KombiCounts = { total: 0, waiting: 0, due: 0, out: 0, stopped: 0, next: null };
  for (const row of rows) {
    const mark = kombiMarkOf(row.metadata); if (!mark) continue; out.total += 1;
    if (mark.stoppedAt || ["fehlerhaft", "deaktiviert"].includes(row.status)) { out.stopped += 1; continue; }
    if (mark.releasedAt || row.status !== "genehmigt") { out.out += 1; continue; }
    if (new Date(mark.releaseAt).getTime() <= now.getTime()) { out.due += 1; continue; }
    out.waiting += 1; if (!out.next || mark.releaseAt < out.next) out.next = mark.releaseAt;
  }
  return out;
}
