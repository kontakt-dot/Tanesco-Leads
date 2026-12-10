/**
 * v474 – Sperrliste für Leads (Wunsch vom 09.12.: „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei
 * Gespräche“). Gesperrt wird der Kontakt: seine Rufnummer und seine E-Mail-Adresse.
 *  - Ein gesperrter Kontakt geht an keinen Käufer – weder von selbst noch von Hand, auch nicht „erneut ausliefern“.
 *    Dazu gehören auch „Käufer zuordnen“, der feste Käufer der Haustür-Erfassung und Regeln, die einen Lead weitergeben
 *    („Integration ausführen“, „Webhook auslösen“) – und „Integration testen“ mit seinem Lead.
 *  - Kommt derselbe Kontakt später noch einmal als Lead herein (gleiche Rufnummer oder E-Mail-Adresse), gilt die Sperre auch für ihn.
 *  - Der Lead wird „Deaktiviert“, solange er bei keinem Käufer liegt; ein schon ausgelieferter Lead bleibt, wie er ist.
 *  - Die Sperre lässt sich aufheben; der Lead bekommt dann seinen Status von vorher zurück.
 * Die Sperrliste der E-Mail-Kampagnen (Vertriebspipeline, `blockLeads`) ist etwas anderes und bleibt, wie sie ist.
 * Reine Regeln ohne Datenbank – Server, Vorschau und Oberfläche nutzen dieselben.
 */
import { internationalPhone } from "./phone";

export const BLOCK_REASONS = ["kein_kontakt", "falsche_angaben", "kein_interesse", "test", "sonstiges"] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];
export const BLOCK_REASON_LABEL: Record<BlockReason, string> = {
  kein_kontakt: "Möchte keinen Kontakt mehr", falsche_angaben: "Falsche oder erfundene Angaben", kein_interesse: "Kein Interesse – nicht mehr anbieten", test: "Test oder eigener Kontakt", sonstiges: "Anderer Grund",
};
export const isBlockReason = (value: unknown): value is BlockReason => typeof value === "string" && (BLOCK_REASONS as readonly string[]).includes(value);
/** Von wo gesperrt wurde – steht in der Liste. */
export const BLOCK_SOURCES = ["Leads", "API-Fehler", "Gespräche"] as const;
export type BlockSource = (typeof BLOCK_SOURCES)[number];

/** Status, in denen ein Lead bei keinem Käufer liegt – beim Sperren wird er „Deaktiviert“. Ausgeliefert oder reklamiert bleibt, wie es ist. */
export const BLOCK_DEACTIVATES = new Set(["neu", "genehmigt", "hängend", "fehlerhaft", "dublette", "vorab_abgelehnt"]);
/** So beginnt jeder Vermerk im Lead-Log, den die Sperrliste schreibt – daran erkennt „Sperre aufheben“, welchen Status der Lead vorher hatte. */
export const BLOCK_NOTE_PREFIX = "Sperrliste: ";
/** So beginnt die Meldung, wenn eine Auslieferung an der Sperrliste scheitert (kein Fehler der Auslieferung – kein Eintrag unter „API-Fehler“). */
export const BLOCK_REFUSAL_PREFIX = "Der Kontakt steht auf der Sperrliste";

/** Rufnummer für den Vergleich: international („+49301234567“), sonst nur die Ziffern (mindestens 6) – null, wenn nichts Brauchbares dasteht. */
export function blockPhone(phone: unknown, country?: string | null): string | null {
  const raw = String(phone ?? "").trim(); if (!raw) return null;
  const international = internationalPhone(raw, country); if (international) return international;
  const digits = raw.replace(/\D/g, ""); return digits.length >= 6 ? digits : null;
}
/** E-Mail-Adresse für den Vergleich: klein geschrieben, ohne Leerzeichen – null ohne „@“. */
export function blockEmail(email: unknown): string | null {
  const value = String(email ?? "").replace(/\s+/g, "").toLowerCase(); return value.includes("@") && value.length <= 320 ? value : null;
}

export type BlockEntry = { id: number; phone: string | null; email: string | null; reason: string; note: string | null; source: string | null; leadId: number | null; name: string | null; createdAt: Date | string };
export type BlockIndex<Entry extends Pick<BlockEntry, "phone" | "email">> = { byPhone: Map<string, Entry>; byEmail: Map<string, Entry>; size: number };
/** Nachschlagen nach Rufnummer und E-Mail-Adresse – der älteste Eintrag gewinnt (er nennt, seit wann gesperrt ist). */
export function blockIndex<Entry extends Pick<BlockEntry, "phone" | "email">>(entries: readonly Entry[]): BlockIndex<Entry> {
  const byPhone = new Map<string, Entry>(); const byEmail = new Map<string, Entry>();
  for (const entry of entries) { if (entry.phone && !byPhone.has(entry.phone)) byPhone.set(entry.phone, entry); if (entry.email && !byEmail.has(entry.email)) byEmail.set(entry.email, entry); }
  return { byPhone, byEmail, size: entries.length };
}
/** Steht dieser Kontakt auf der Sperrliste? Es genügt, dass Rufnummer ODER E-Mail-Adresse übereinstimmt. */
export function findBlock<Entry extends Pick<BlockEntry, "phone" | "email">>(index: BlockIndex<Entry>, contact: { phone?: unknown; email?: unknown; country?: string | null }): Entry | null {
  if (!index.size) return null;
  const phone = blockPhone(contact.phone, contact.country); const email = blockEmail(contact.email);
  return (phone ? index.byPhone.get(phone) : undefined) ?? (email ? index.byEmail.get(email) : undefined) ?? null;
}

const day = (value: Date | string) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(value));
export const blockReasonText = (entry: Pick<BlockEntry, "reason" | "note">): string => { const label = isBlockReason(entry.reason) ? BLOCK_REASON_LABEL[entry.reason] : entry.reason || BLOCK_REASON_LABEL.sonstiges; const note = entry.note?.trim(); return note ? `${label} – ${note}` : label; };
/** „seit 09.12.2026 – Möchte keinen Kontakt mehr“ */
export const blockSince = (entry: Pick<BlockEntry, "reason" | "note" | "createdAt">): string => `seit ${day(entry.createdAt)} – ${blockReasonText(entry)}`;
/** Meldung, wenn ein gesperrter Lead ausgeliefert werden soll. */
export const blockRefusal = (entry: Pick<BlockEntry, "reason" | "note" | "createdAt">): string => `${BLOCK_REFUSAL_PREFIX} (${blockSince(entry)}) – nicht ausgeliefert. Soll er doch raus: erst die Sperre aufheben (Leads → „Sperrliste“).`;
export const isBlockRefusal = (message: string | null | undefined): boolean => String(message ?? "").startsWith(BLOCK_REFUSAL_PREFIX);
/** Was jemand von außen an seiner Erfassung sieht (Haustür-Vertriebler): nur, DASS der Kontakt gesperrt ist – Grund, Notiz und wer gesperrt hat, bleiben intern. */
export const BLOCKED_FOR_PARTNER = "Nicht übermittelt – der Kontakt ist gesperrt.";
/** Vermerk im Lead-Log beim Sperren. */
export const blockLogNote = (entry: Pick<BlockEntry, "reason" | "note">, source: string | null | undefined): string => `${BLOCK_NOTE_PREFIX}Kontakt gesperrt${source ? ` (unter „${source}“)` : ""} – ${blockReasonText(entry)}. Er geht an keinen Käufer mehr.`.slice(0, 900);
/** Vermerk, wenn ein Lead an der Sperrliste hängen bleibt, weil sein Kontakt schon gesperrt war. */
export const blockCaughtNote = (entry: Pick<BlockEntry, "reason" | "note" | "createdAt">): string => `${BLOCK_NOTE_PREFIX}nicht ausgeliefert – der Kontakt ist gesperrt (${blockSince(entry)}).`.slice(0, 900);
export const UNBLOCK_NOTE = "Sperre aufgehoben – der Kontakt darf wieder ausgeliefert werden.";
