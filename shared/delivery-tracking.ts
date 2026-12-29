/**
 * v576 – API Controlling → „Tracking“. Wunsch vom 29.12., 14:21: „Ich brauch eine Tracking-Ansicht, die ich sehe, wann die Leads mit Kontingent voll
 * ausgeliefert wurden und wann die Kombi-Leads ausgeliefert wurden – wie kann man das filtern?“
 *
 * Eine Rechnung für Server und Vorschau. Aus
 *  - dem Lead-Log (wann ein Lead auf ein volles Kontingent zu warten begann – „Wartet auf das Kontingent …“ – und wie er nachgeliefert wurde: „Nachgeliefert
 *    nach Plan (Dienstag 40)“ oder „Von Hand nachgeliefert …“; bei Kombi-Leads „… mitgeliefert (Dienstag 40)“, „… nach der Verteilung freigegeben (…)“ oder
 *    „Kombi-Lead fällig (7 Tage nach …)“),
 *  - den Auslieferungen (wann er beim Kunden ankam, an wen) und
 *  - dem Vermerk am Kombi-Lead (aus welchem PV-Lead, seit wann)
 * entsteht je Lead eine Zeile: wann raus, an wen, wie und wie lange er gewartet hat. Nur lesen – nichts wird geändert oder gesendet.
 * Gespräch, Aufnahme, Agent und Opt-in kommen nicht vor.
 */
import { QUOTA_FULL_NOW_NOTE } from "./quota-full";
import { QUOTA_WAIT_PREFIX } from "./quota-gate";
import { REFILL_NOTE_PREFIX } from "./refill";
import { kombiMarkOf } from "./kombi-leads";

export const TRACK_KINDS = ["kontingent", "kombi"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];
/** Name der Art – in der Liste, im Filter und in der Datei */
export const TRACK_LABEL: Record<TrackKind, string> = { kontingent: "Kontingent voll", kombi: "Kombi-Lead" };
/** die kleine Zeile unter dem Filter */
export const TRACK_HINT: Record<TrackKind, string> = { kontingent: "nach dem Warten nachgeliefert", kombi: "eine Woche nach dem PV-Lead" };
/** so viele Zeilen höchstens (die Datei hat dieselbe Grenze) */
export const TRACKING_LIMIT = 5000;
/** so viele Tage vor dem Zeitraum sucht der Server nach dem Beginn des Wartens (14 Tage Warten + der Plan der Woche danach) */
export const TRACKING_LOOKBACK_DAYS = 45;
/** die Lead-Log-Einträge, die das Tracking liest */
export const KOMBI_NOTE_PREFIX = "Kombi-Lead ";
export const TRACKING_NOTE_PREFIXES = [QUOTA_WAIT_PREFIX, REFILL_NOTE_PREFIX, KOMBI_NOTE_PREFIX] as const;

export type TrackLeadInput = { id: number; publicId: string; name: string; categoryName: string; metadata: unknown };
export type TrackNoteInput = { leadId: number; at: Date | string; note: string | null };
export type TrackDeliveryInput = { leadId: number; at: Date | string; buyerName: string; orderName?: string | null };
export type TrackRow = {
  leadId: number; publicId: string; name: string; categoryName: string;
  /** an wen und über welche Auslieferung */ buyerName: string; orderName: string | null;
  /** wann er beim Kunden ankam (ISO) */ deliveredAt: string;
  kinds: TrackKind[];
  /** wie: „nach Plan · Dienstag 40“, „von Hand“, „mitgeliefert · Mittwoch 40“ … */ how: string;
  /** seit wann er wartete (ISO) – bei Kombi-Leads seit dem PV-Lead */ waitedSince: string | null; waitedHours: number | null;
  /** Kombi-Lead: Nummer des PV-Leads */ fromLead: string | null;
};
export type DeliveryTracking = {
  /** Zeilen im Zeitraum (beide Arten; ein Lead, der beides ist, zählt einmal) */ total: number;
  counts: Record<TrackKind, number>;
  /** neueste zuerst, höchstens TRACKING_LIMIT */ rows: TrackRow[];
  /** die Kunden der Zeilen – für den Filter */ buyers: string[];
  /** noch nicht raus (ohne Zeitraum): warten auf ein Kontingent bzw. Kombi-Leads, die auf ihren Tag warten */ open: Record<TrackKind, number>;
};
export const emptyTracking = (): DeliveryTracking => ({ total: 0, counts: { kontingent: 0, kombi: 0 }, rows: [], buyers: [], open: { kontingent: 0, kombi: 0 } });

const timeOf = (value: Date | string | null | undefined): number => { if (!value) return Number.NaN; const date = value instanceof Date ? value : new Date(value); return date.getTime(); };
const plain = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** der Tag in Klammern: „Nachgeliefert nach Plan (Dienstag 40)“ → „Dienstag 40“ */
const dayIn = (note: string, after: RegExp): string | null => { const hit = new RegExp(`${after.source}\\s*\\(([^()]+)\\)`, "i").exec(note); return hit ? hit[1].trim() : null; };

/** wie ein wartender Lead rausging – aus dem ersten passenden Eintrag im Lead-Log nach dem Beginn des Wartens */
export function quotaHow(notes: readonly string[]): string | null {
  for (const note of notes) {
    if (note.startsWith(REFILL_NOTE_PREFIX)) { const day = dayIn(note, /nach Plan/); return day ? `nach Plan · ${day}` : "nach Plan"; }
    if (note === QUOTA_FULL_NOW_NOTE || note.startsWith("Von Hand nachgeliefert")) return "von Hand";
  }
  return null;
}
/** wie ein Kombi-Lead rausging */
export function kombiHow(notes: readonly string[]): string | null {
  for (const note of notes) {
    if (!note.startsWith(KOMBI_NOTE_PREFIX)) continue;
    if (/mitgeliefert/.test(note)) { const day = dayIn(note, /mitgeliefert/); return day ? `mitgeliefert · ${day}` : "mitgeliefert"; }
    if (/nach der Verteilung freigegeben/.test(note)) { const day = dayIn(note, /freigegeben/); return day ? `Verteilung · ${day}` : "nach der Verteilung"; }
    const due = /fällig \((\d+) Tage? nach/.exec(note); if (due) return `nach ${due[1]} ${due[1] === "1" ? "Tag" : "Tagen"} Wartezeit`;
  }
  return null;
}
/** „5 Tage“, „18 Std.“, „unter 1 Std.“ */
export function waitedText(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) return "";
  if (hours < 1) return "unter 1 Std."; if (hours < 48) return `${Math.round(hours)} Std.`;
  const days = Math.round(hours / 24); return `${days} ${days === 1 ? "Tag" : "Tage"}`;
}
/** „Dienstag, 29.12.“ und „08:00“ – deutsche Zeit */
export const trackDay = (iso: string): string => new Date(iso).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "2-digit", month: "2-digit" });
export const trackTime = (iso: string): string => new Date(iso).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
export const trackKindsText = (kinds: readonly TrackKind[]): string => kinds.map((kind) => TRACK_LABEL[kind]).join(" + ");

/**
 * Die Zeilen des Trackings. `from`/`to` (bis ausschließlich) gelten für den Zeitpunkt der Auslieferung; ohne beide: alles.
 * Ein Lead zählt als „Kontingent voll“, wenn im Lead-Log steht, dass er auf ein Kontingent wartete (oder er gerade wartet) – nachgeliefert ist er mit der
 * ersten Auslieferung danach. Ein Kombi-Lead (Vermerk „kombi“) ist mit seiner ersten Auslieferung raus.
 */
export function buildDeliveryTracking(input: { leads: readonly TrackLeadInput[]; notes: readonly TrackNoteInput[]; deliveries: readonly TrackDeliveryInput[]; from?: Date | null; to?: Date | null }): DeliveryTracking {
  const notesOf = new Map<number, Array<{ at: number; note: string }>>(); const deliveriesOf = new Map<number, Array<{ at: number; buyerName: string; orderName: string | null }>>();
  for (const row of input.notes) { const at = timeOf(row.at); if (!row.note || !Number.isFinite(at)) continue; const list = notesOf.get(row.leadId) ?? []; list.push({ at, note: row.note }); notesOf.set(row.leadId, list); }
  for (const row of input.deliveries) { const at = timeOf(row.at); if (!Number.isFinite(at)) continue; const list = deliveriesOf.get(row.leadId) ?? []; list.push({ at, buyerName: row.buyerName, orderName: row.orderName ?? null }); deliveriesOf.set(row.leadId, list); }
  notesOf.forEach((list) => list.sort((a, b) => a.at - b.at)); deliveriesOf.forEach((list) => list.sort((a, b) => a.at - b.at));
  const from = input.from ? input.from.getTime() : null; const to = input.to ? input.to.getTime() : null;
  const out = emptyTracking(); const rows: TrackRow[] = [];
  for (const lead of input.leads) {
    const notes = notesOf.get(lead.id) ?? []; const meta = plain(lead.metadata);
    const waitNote = notes.find((row) => row.note.startsWith(QUOTA_WAIT_PREFIX))?.at ?? null;
    const waitNow = plain(meta.quotaWait); const waitMeta = timeOf(typeof waitNow.since === "string" ? waitNow.since : null);
    const waitStart = [waitNote, Number.isFinite(waitMeta) ? waitMeta : null].filter((value): value is number => typeof value === "number").sort((a, b) => a - b)[0] ?? null;
    const mark = kombiMarkOf(lead.metadata); const refilled = plain(meta.quotaRefill); const refillAt = timeOf(typeof refilled.at === "string" ? refilled.at : null);
    const quota = waitStart !== null || Number.isFinite(refillAt); if (!quota && !mark) continue;
    const kombiStart = mark ? timeOf(mark.ofAt ?? mark.createdAt) : Number.NaN;
    // nachgeliefert: die erste Auslieferung nach dem Beginn des Wartens (eine Minute Spielraum); beim Kombi-Lead seine erste
    const after = waitStart !== null ? waitStart - 60_000 : Number.isFinite(refillAt) ? refillAt - 10 * 60_000 /* nur der Vermerk „nachgeliefert“: die Auslieferung kurz davor */ : Number.NEGATIVE_INFINITY;
    const delivery = (deliveriesOf.get(lead.id) ?? []).find((row) => row.at >= after);
    if (!delivery) {
      if (quota && Object.keys(waitNow).length) out.open.kontingent += 1;
      else if (mark && !mark.releasedAt && !mark.stoppedAt) out.open.kombi += 1;
      continue;
    }
    if ((from !== null && delivery.at < from) || (to !== null && delivery.at >= to)) continue;
    const kinds: TrackKind[] = [...(quota ? ["kontingent" as const] : []), ...(mark ? ["kombi" as const] : [])];
    const later = notes.filter((row) => row.at >= (quota && waitStart !== null ? waitStart : Number.NEGATIVE_INFINITY)).map((row) => row.note);
    const how = (quota ? quotaHow(later) : null) ?? (mark ? kombiHow(notes.map((row) => row.note)) : null) ?? (quota ? "ohne Plan" : "ausgeliefert");
    const start = mark && Number.isFinite(kombiStart) ? kombiStart : waitStart;
    rows.push({ leadId: lead.id, publicId: lead.publicId, name: lead.name, categoryName: lead.categoryName, buyerName: delivery.buyerName, orderName: delivery.orderName, deliveredAt: new Date(delivery.at).toISOString(), kinds, how,
      waitedSince: start !== null ? new Date(start).toISOString() : null, waitedHours: start !== null ? Math.max(0, (delivery.at - start) / 3_600_000) : null, fromLead: mark?.ofPublicId || null });
  }
  rows.sort((a, b) => timeOf(b.deliveredAt) - timeOf(a.deliveredAt) || b.leadId - a.leadId);
  out.total = rows.length; for (const row of rows) for (const kind of row.kinds) out.counts[kind] += 1;
  out.rows = rows.slice(0, TRACKING_LIMIT);
  out.buyers = Array.from(new Set(rows.map((row) => row.buyerName).filter(Boolean))).sort((a, b) => a.localeCompare(b, "de"));
  return out;
}
