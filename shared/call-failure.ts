/**
 * v523 (Meldung vom 17.12., 14:33: „Diese Anzeige mit den 108 fehlgeschlagenen funktioniert irgendwie auch nicht. Korrigier das mal.“):
 * Warum ein Gespräch fehlgeschlagen ist – in einfachen Worten, mit dem, was hilft. Für die Zentrale unter „Gespräche“.
 * Die Fehlertexte kommen aus server/call-qa.ts (Aufnahme holen, Text erstellen, Bewertung).
 */
export type FailureKind = "aufnahme" | "keine_aufnahme" | "leer" | "text" | "ki" | "sonst";

export const FAILURE_LABEL: Record<FailureKind, string> = {
  aufnahme: "Aufnahme beim Dialer nicht abrufbar",
  keine_aufnahme: "Keine Aufnahme mitgeschickt",
  leer: "Aufnahme ohne Gespräch",
  text: "Text konnte nicht erstellt werden",
  ki: "Bewertung durch die KI hat nicht geklappt",
  sonst: "Anderer Fehler",
};
export const FAILURE_HINT: Record<FailureKind, string> = {
  aufnahme: "„Neu bewerten“ holt die Aufnahme noch einmal. Hat der Dialer sie schon gelöscht, geht es nicht mehr.",
  keine_aufnahme: "Ohne Aufnahme kann die KI nicht bewerten. In OnDialer prüfen, ob die Aufnahme mitgeschickt wird.",
  leer: "In der Aufnahme ist nichts zu hören – meist Mailbox oder sofort aufgelegt.",
  text: "„Neu bewerten“ versucht es noch einmal.",
  ki: "„Neu bewerten“ versucht es noch einmal.",
  sonst: "„Neu bewerten“ versucht es noch einmal.",
};

/** Reihenfolge in der Zentrale: das Häufigste zuerst, bei Gleichstand in dieser Reihenfolge. */
export const FAILURE_ORDER: FailureKind[] = ["aufnahme", "keine_aufnahme", "leer", "text", "ki", "sonst"];

export function failureKindOf(error: string | null | undefined): FailureKind {
  const text = (error ?? "").trim();
  if (!text) return "sonst";
  if (/Keine Aufzeichnungs-URL|keine Aufnahme mitgeschickt/i.test(text)) return "keine_aufnahme";
  if (/Aufzeichnung konnte nicht geladen werden|Aufnahme ist unter dem Link noch nicht abrufbar|Aufnahme-Datei hinter der Player-Seite|Player-Seite kam wieder eine Webseite|Aufnahme-Link liefert keine Audiodatei|liefert eine Webseite \(Player\)/i.test(text)) return "aufnahme";
  if (/Transkript ist leer/i.test(text)) return "leer";
  if (/Transkription|Transkriptionsdienst|Kein Transkript/i.test(text)) return "text";
  if (/KI-Anfrage|Die KI |KI hat nicht|Bewertung/i.test(text)) return "ki";
  return "sonst";
}

/** Läuft für dieses Gespräch gerade noch ein automatischer neuer Versuch (Aufnahme noch nicht fertig, bis zu 24 Stunden nach dem Eingang)? */
export const AUTO_RETRY_HOURS = 24;
export function autoRetryPending(error: string | null | undefined, createdAt: Date | string | null | undefined, now: number = Date.now()): boolean {
  if (!/Neuer Versuch folgt automatisch/.test(error ?? "")) return false;
  const at = createdAt ? new Date(createdAt).getTime() : NaN;
  return Number.isFinite(at) && now - at < AUTO_RETRY_HOURS * 3_600_000;
}

export type FailedOverview = {
  /** alle fehlgeschlagenen der Auswahl, die noch offen sind (v525: ohne die als erledigt markierten) */
  total: number;
  /** davon lassen sich jetzt neu bewerten (alle außer denen, die gerade von selbst neu versucht werden) */
  actionable: number;
  /** werden gerade von selbst neu versucht (Aufnahme noch nicht fertig) */
  autoRetrying: number;
  /** je Grund – ohne die, die gerade von selbst neu versucht werden */
  kinds: Array<{ kind: FailureKind; label: string; hint: string; count: number }>;
  /** „Neu bewerten“ läuft gerade oder lief vor Kurzem */
  retry: { running: boolean; total: number; done: number; failedAgain: number } | null;
  /** v525: als erledigt markiert (zählen nicht mehr; „zurücknehmen“ macht sie wieder offen) */
  done: number;
};

export function summarizeFailed(rows: ReadonlyArray<{ error: string | null; createdAt: Date | string | null; /** v525 */ failedDoneAt?: Date | string | null }>, retry: FailedOverview["retry"] = null, now: number = Date.now()): FailedOverview {
  const counts = new Map<FailureKind, number>(); let autoRetrying = 0; let done = 0;
  for (const row of rows) { if (row.failedDoneAt) { done += 1; continue; } if (autoRetryPending(row.error, row.createdAt, now)) { autoRetrying += 1; continue; } const kind = failureKindOf(row.error); counts.set(kind, (counts.get(kind) ?? 0) + 1); }
  const kinds = FAILURE_ORDER.filter((kind) => counts.get(kind)).map((kind) => ({ kind, label: FAILURE_LABEL[kind], hint: FAILURE_HINT[kind], count: counts.get(kind)! })).sort((a, b) => b.count - a.count || FAILURE_ORDER.indexOf(a.kind) - FAILURE_ORDER.indexOf(b.kind));
  const open = rows.length - done;
  return { total: open, actionable: open - autoRetrying, autoRetrying, kinds, retry, done };
}

/**
 * v525 (Wunsch vom 17.12., 15:30: „die werden als fehlgeschlagen angezeigt, ich will dass man das erledigen kann“): Fehlgeschlagene als erledigt markieren –
 * z. B. wenn der Dialer die Aufnahme nicht mehr hat. Sie zählen dann nicht mehr in der Zentrale; in der Liste steht „erledigt“. „Neu bewerten“ macht sie wieder offen.
 */
/** v527 (Wunsch vom 21.12.: „Benenne die Zentrale um in fehlgeschlagene Gespräche“): Name des Knopfs und der Übersicht unter „Gespräche“ – bis Version 526 „Zentrale“. */
export const HUB_LABEL = "Fehlgeschlagene Gespräche";
export const FAILED_DONE_HINT = "Zählen nicht mehr unter „Fehlgeschlagene Gespräche“. In der Liste bleiben sie, mit „erledigt“."; // v527: bis Version 526 „in der Zentrale“
export const failedDoneLine = (done: number) => (done === 1 ? "1 fehlgeschlagenes Gespräch ist als erledigt markiert" : `${done.toLocaleString("de-DE")} fehlgeschlagene Gespräche sind als erledigt markiert`);
export const failedDoneQuestion = (count: number) => `${count === 1 ? "Dieses fehlgeschlagene Gespräch" : `Diese ${count.toLocaleString("de-DE")} fehlgeschlagenen Gespräche`} als erledigt markieren? ${count === 1 ? "Es zählt" : "Sie zählen"} dann nicht mehr unter „Fehlgeschlagene Gespräche“. In der Liste ${count === 1 ? "bleibt es" : "bleiben sie"}, mit „erledigt“ – „zurücknehmen“ macht ${count === 1 ? "es" : "sie"} wieder offen.`;

/*
 * v528 (Wunsch vom 21.12., 16:04, Bild der Übersicht: „Ich will außerdem auch hier, dass angezeigt wird, welche Gespräche fehlgeschlagen sind, damit ich das
 * nachvollziehen kann“): je Grund die Gespräche – die neuesten zuerst, höchstens FAILED_CALLS_SHOWN je Gruppe, mit Tag, Uhrzeit und Kampagne. Dieselbe
 * Aufteilung wie summarizeFailed: erst „erledigt“, dann „wird gerade von selbst neu versucht“, sonst nach dem Grund.
 */
export const FAILED_CALLS_SHOWN = 30;
export type FailedCall = { id: number; at: string | null; campaign: string | null };
export type FailedCallGroup = { calls: FailedCall[]; more: number };
export type FailedCallLists = { kinds: Partial<Record<FailureKind, FailedCallGroup>>; auto: FailedCallGroup; done: FailedCallGroup };
const isoOf = (value: Date | string | null | undefined): string | null => { if (!value) return null; const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date.toISOString(); };
export function failedCallLists(rows: ReadonlyArray<{ id: number; error: string | null; createdAt: Date | string | null; startedAt?: Date | string | null; failedDoneAt?: Date | string | null; campaign?: string | null }>, now: number = Date.now(), shown: number = FAILED_CALLS_SHOWN): FailedCallLists {
  const timeOf = (row: (typeof rows)[number]) => new Date(row.startedAt ?? row.createdAt ?? 0).getTime() || 0;
  const sorted = rows.slice().sort((a, b) => timeOf(b) - timeOf(a) || b.id - a.id);
  const empty = (): FailedCallGroup => ({ calls: [], more: 0 });
  const out: FailedCallLists = { kinds: {}, auto: empty(), done: empty() };
  const add = (group: FailedCallGroup, row: (typeof rows)[number]) => { if (group.calls.length < shown) group.calls.push({ id: row.id, at: isoOf(row.startedAt ?? row.createdAt), campaign: row.campaign?.trim() || null }); else group.more += 1; };
  for (const row of sorted) {
    if (row.failedDoneAt) { add(out.done, row); continue; }
    if (autoRetryPending(row.error, row.createdAt, now)) { add(out.auto, row); continue; }
    const kind = failureKindOf(row.error); add((out.kinds[kind] ??= empty()), row);
  }
  return out;
}

/** Fortschritt von „Neu bewerten“ in Worten. */
export function retryProgressLine(retry: NonNullable<FailedOverview["retry"]>): string {
  if (retry.running) return `Wird neu bewertet: ${retry.done} von ${retry.total}${retry.failedAgain ? ` – ${retry.failedAgain} wieder fehlgeschlagen` : ""} …`;
  const ok = retry.total - retry.failedAgain;
  return `Neu bewertet: ${retry.total}. ${ok === 1 ? "1 hat geklappt" : `${ok} haben geklappt`}${retry.failedAgain ? `, ${retry.failedAgain} wieder fehlgeschlagen (Grund oben)` : ""}.`;
}

/**
 * v533 (Wunsch vom 21.12., 18:30: „… bei Zur Prüfung … da sind ja welche für später geplant. Dort will ich, dass du auch ein eigenes Menü machst, wo man
 * sieht, welche für später geplant sind, neben oder vor Fehlgeschlagene Gespräche“): die geplanten Freigaben – die früheste zuerst, unabhängig vom Zeitraum
 * oben. Dazu die, deren geplante Freigabe nicht geklappt hat und die noch zu prüfen sind (nicht freigegeben, nicht zurückgewiesen).
 */
export const PLANNED_CALLS_SHOWN = 50;
export type PlannedCall = { id: number; plannedAt: string; sell: boolean; at: string | null; campaign: string | null; agent: string | null };
export type PlannedFailedCall = { id: number; error: string; at: string | null; campaign: string | null; agent: string | null };
export type PlannedCallLists = { total: number; calls: PlannedCall[]; more: number; failed: PlannedFailedCall[] };
type PlannedRow = { id: number; plannedReleaseAt: Date | string | null; plannedReleaseSell?: boolean | null; plannedReleaseError?: string | null; decision?: string | null; startedAt?: Date | string | null; createdAt?: Date | string | null; campaign?: string | null; agentName?: string | null };
const plannedIso = (value: Date | string | null | undefined) => { if (!value) return null; const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date.toISOString(); };
export function plannedCallLists(rows: ReadonlyArray<PlannedRow>, shown = PLANNED_CALLS_SHOWN): PlannedCallLists {
  const pending = rows.filter((row) => plannedIso(row.plannedReleaseAt)).map((row) => ({ id: row.id, plannedAt: plannedIso(row.plannedReleaseAt)!, sell: Boolean(row.plannedReleaseSell), at: plannedIso(row.startedAt ?? row.createdAt ?? null), campaign: row.campaign ?? null, agent: row.agentName ?? null }))
    .sort((a, b) => a.plannedAt.localeCompare(b.plannedAt) || a.id - b.id);
  const failed = rows.filter((row) => !plannedIso(row.plannedReleaseAt) && (row.plannedReleaseError ?? "").trim() && row.decision !== "freigegeben" && row.decision !== "zurueckgewiesen")
    .map((row) => ({ id: row.id, error: (row.plannedReleaseError ?? "").trim(), at: plannedIso(row.startedAt ?? row.createdAt ?? null), campaign: row.campaign ?? null, agent: row.agentName ?? null }))
    .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "") || b.id - a.id).slice(0, shown);
  return { total: pending.length, calls: pending.slice(0, shown), more: Math.max(0, pending.length - shown), failed };
}
/** v533: so heißen Knopf und Bereich */
export const PLANNED_LABEL = "Für später geplant";
/** v533: „Mo 22.12., 08:00 Uhr“ – Zeitpunkt der geplanten Freigabe (deutsche Zeit) */
export function plannedWhen(value: Date | string): string {
  const date = new Date(value); if (Number.isNaN(date.getTime())) return "ohne Zeit";
  const day = date.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", weekday: "short" }).replace(".", "");
  const dm = date.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit" });
  const time = date.toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
  return `${day} ${dm}, ${time} Uhr`;
}
