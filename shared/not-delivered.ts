/**
 * v542 – „API Controlling“, Reiter „Nicht ausgeliefert“. Wunsch vom 22.12., 15:10: „… die nicht ausgelieferten bei API-Fehler als extra Menü …
 * Überall mit Erklärung, wieso was nicht raus geht“.
 *
 * Gemeint sind dieselben Leads wie in der Kachel „Nicht ausgeliefert“ unter Leads: freigegeben, aber bei keinem Käufer – ohne Kombi-Leads, die geplant
 * ihre Woche warten. Je Lead steht der Grund in einfachen Worten. Er kommt aus dem, was die Software beim Ausliefern vermerkt hat (offener API-Fehler,
 * geplanter neuer Versuch, Lead-Log seit der Freigabe) – und wenn nie ein Versuch war, aus den eingeschalteten Auslieferungen der Kategorie.
 * Hier wird nur gelesen und erklärt; ausgeliefert wird erst, wenn jemand auf „Jetzt ausliefern“ klickt.
 */
import { NOT_POSSIBLE_PREFIX, NO_RETRY_NOTE, explainNoBuyer, noBuyerReasons } from "./api-errors";
import type { RetryInfo } from "./delivery-retry";

export type NotDeliveredKind = "api_fehler" | "kein_kaeufer" | "nicht_moeglich" | "abgelehnt" | "neuer_versuch" | "wartet" | "keine_auslieferung" | "nur_freigegeben";

/** Reihenfolge der Gründe oben im Reiter – was am ehesten jemand anfassen muss, zuerst. */
export const NOT_DELIVERED_KINDS: Array<{ kind: NotDeliveredKind; label: string; hint: string }> = [
  { kind: "api_fehler", label: "Fehler beim Käufer", hint: "Der Käufer hat ihn nicht angenommen – Angaben oder Schnittstelle prüfen" },
  { kind: "kein_kaeufer", label: "Kein Käufer nahm ihn", hint: "Jede passende Auslieferung hat ihn aus einem Grund nicht genommen" },
  { kind: "nicht_moeglich", label: "Auslieferung nicht möglich", hint: "Die Auslieferung konnte gar nicht starten" },
  { kind: "abgelehnt", label: "Käufer hat abgelehnt", hint: "Ein Käufer hat Nein gesagt – es gibt keinen neuen Versuch von selbst" },
  { kind: "keine_auslieferung", label: "Keine Auslieferung", hint: "Für seine Kategorie ist keine Auslieferung eingeschaltet" },
  { kind: "nur_freigegeben", label: "Nur freigegeben", hint: "Er wurde freigegeben, aber noch nie losgeschickt" },
  { kind: "neuer_versuch", label: "Neuer Versuch geplant", hint: "Die Software versucht es von selbst noch einmal" },
  { kind: "wartet", label: "Wartet auf seine Auslieferung", hint: "Die Software liefert ihn von selbst, sobald es geht" },
];
export const notDeliveredLabel = (kind: NotDeliveredKind) => NOT_DELIVERED_KINDS.find((item) => item.kind === kind)?.label ?? kind;

export type NotDeliveredReason = {
  kind: NotDeliveredKind; title: string; detail: string | null; parts: Array<{ who: string; why: string }>; todo: string;
  /** steht auch unter „API-Fehler“ */ inApiErrors: boolean;
};
export type NotDeliveredRow = {
  leadId: number; publicId: string; name: string; categoryId: number | null; categoryName: string; supplierName: string | null;
  createdAt: string; approvedAt: string; /** ganze Tage seit der Freigabe */ days: number; reason: NotDeliveredReason;
};
export type NotDeliveredOverview = {
  total: number; rows: NotDeliveredRow[]; counts: Partial<Record<NotDeliveredKind, number>>; oldestDays: number | null;
  /** Kombi-Leads, die geplant warten – nicht in der Liste */ kombiWaiting: number;
  /** v571 (Wunsch vom 28.12., 18:33: „hier überschneidet es sich auch“): Leads, die auf ein volles Kontingent warten – nicht in der Liste, sie stehen unter „Kontingent voll“ */ quotaWaiting?: number;
};
/** So viele Leads zeigt der Reiter höchstens (die ältesten zuerst) – gezählt werden alle. */
export const NOT_DELIVERED_LIMIT = 500;

/** Ein offener API-Fehler des Leads (aus der Seite „API-Fehler“) – nur, was hier gebraucht wird. */
export type ProblemForLead = { kind: string; title: string; advice: string; detail: string | null; parts: Array<{ who: string; why: string }> };

const WAITS = /^Wartet auf Auslieferung (\S+?):/;
const AFTER_APPROVAL = "Auslieferung nach der Freigabe nicht möglich: ";
/** Vermerke im Lead-Log, die sagen, warum ein Lead nicht rausging. */
export const isDeliveryNote = (note: string | null | undefined): boolean => {
  const text = String(note ?? "");
  return WAITS.test(text) || text.startsWith(NO_RETRY_NOTE) || /^Auslieferung ohne Abnehmer:/.test(text) || text.startsWith(NOT_POSSIBLE_PREFIX) || text.startsWith(AFTER_APPROVAL) || /^Auslieferung .{1,60} aufgegeben/.test(text);
};

const clip = (value: string, max = 300) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
/** „Keine aktive Lieferkette mit Stop für diese Lead-Kategorie verfügbar.“ und ähnliche Meldungen der Auslieferung in einfachen Worten. */
function plainMessage(message: string): string {
  const text = message.trim();
  if (/^Keine aktive Lieferkette mit Stop/i.test(text)) return "Für die Kategorie gibt es keine eingeschaltete Auslieferung.";
  if (/^Lead wurde bereits an (.+?) ausgeliefert/i.test(text)) return `Er war schon bei ${/^Lead wurde bereits an (.+?) ausgeliefert/i.exec(text)![1]} – ein zweites Mal geht nur ausdrücklich.`;
  return text.replace(/\s*\(\s*\)\s*$/, "");
}

/**
 * Der Grund in einfachen Worten. Reihenfolge: offener API-Fehler → geplanter neuer Versuch → der neueste Vermerk seit der Freigabe → keine Auslieferung
 * für die Kategorie → nur freigegeben.
 */
export function notDeliveredReason(input: {
  problem: ProblemForLead | null; retry: RetryInfo | null; notes: Array<{ note: string }>; categoryName: string; hasActiveDelivery: boolean;
  /** Einstellung der Qualitätskontrolle: freigegebene Leads gleich ausliefern (sonst „nur empfangen“) */ autoDeliver: boolean; fromCall: boolean;
  /** v550: Er wartet auf ein Kontingent im Dashboard (shared/quota-gate.ts, quotaWaitOf) – v560: `stopped` = letzter Tag zum Nachliefern vorbei, er liegt */ quotaWait?: { who: string; stopped?: string | null } | null;
}): NotDeliveredReason {
  const { problem } = input;
  // v560 („Nachliefern“): nach dem Plan der Auslieferung – spätestens am letzten Tag des Plans in der Woche danach; danach liegt er und man entscheidet unter „Kontingent voll“
  if (input.quotaWait?.stopped) return { kind: "wartet", title: `Liegt – kein Platz im Kontingent von ${input.quotaWait.who}`, detail: "Bis zum letzten Tag zum Nachliefern war im Kontingent kein Platz. Er geht nicht mehr von selbst raus.", parts: [], todo: "Unter API Controlling → „Kontingent voll“ entscheiden: jetzt ausliefern, an einen anderen Kunden, Kontingent erhöhen oder nicht mehr ausliefern.", inApiErrors: false };
  if (input.quotaWait) return { kind: "wartet", title: `Wartet auf das Kontingent von ${input.quotaWait.who}`, detail: "Das Kontingent im Dashboard ist für diesen Zeitraum voll. Die Software liefert ihn nach dem Plan der Auslieferung nach („Nachliefern“, voreingestellt Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags) – spätestens am letzten Tag des Plans in der Woche danach.", parts: [], todo: "Nichts zu tun – oder unter API Controlling → „Kontingent voll“ steuern (jetzt ausliefern, an einen anderen Kunden, Kontingent erhöhen).", inApiErrors: false };
  if (problem) {
    const kind: NotDeliveredKind = problem.kind === "kein_abnehmer" ? "kein_kaeufer" : problem.kind === "einrichtung" ? "keine_auslieferung" : "api_fehler";
    return { kind, title: problem.title, detail: problem.detail ? clip(problem.detail) : null, parts: problem.parts.slice(0, 8), todo: problem.advice, inApiErrors: true };
  }
  if (input.retry && input.retry.kind !== "kombi") return { kind: "neuer_versuch", title: `Neuer Versuch geplant (${input.retry.short.replace(/^neuer Versuch\s*/i, "")})`, detail: input.retry.long, parts: [], todo: "Nichts zu tun – oder mit „Jetzt ausliefern“ sofort losschicken.", inApiErrors: false };
  const latest = input.notes.find((row) => isDeliveryNote(row.note))?.note ?? null;
  if (latest) {
    const waits = WAITS.exec(latest);
    if (waits) return { kind: "wartet", title: `Wartet auf die Auslieferung ${waits[1]}`, detail: "Die Auslieferung konnte ihn gerade nicht nehmen – zum Beispiel heute kein Liefertag, noch nicht gestartet oder die Menge für heute ist voll. Die Software liefert ihn von selbst, sobald es geht (sie schaut alle 15 Minuten nach).", parts: [], todo: "Nichts zu tun – oder die Auslieferung prüfen, wenn er lange wartet.", inApiErrors: false };
    if (latest.startsWith(NO_RETRY_NOTE)) {
      const earlier = input.notes.find((row) => /^Auslieferung ohne Abnehmer:/.test(row.note))?.note ?? null;
      return { kind: "abgelehnt", title: "Ein Käufer hat ihn abgelehnt – kein neuer Versuch von selbst", detail: null, parts: earlier ? noBuyerReasons(earlier).slice(0, 8) : [], todo: "Stimmt eine Angabe nicht: berichtigen und „Jetzt ausliefern“ – sonst an einen anderen Käufer geben oder deaktivieren.", inApiErrors: false };
    }
    if (/^Auslieferung ohne Abnehmer:/.test(latest) || /^Auslieferung .{1,60} aufgegeben/.test(latest)) {
      const info = explainNoBuyer(latest);
      return { kind: "kein_kaeufer", title: info.title, detail: null, parts: noBuyerReasons(latest).slice(0, 8), todo: info.advice, inApiErrors: false };
    }
    const message = latest.startsWith(AFTER_APPROVAL) ? latest.slice(AFTER_APPROVAL.length) : latest.slice(NOT_POSSIBLE_PREFIX.length);
    const info = explainNoBuyer(message); const parts = noBuyerReasons(`${NOT_POSSIBLE_PREFIX}${message}`).filter((part) => part.why && part.who && part.who !== message);
    return { kind: info.kind === "einrichtung" ? "keine_auslieferung" : "nicht_moeglich", title: info.kind === "einrichtung" ? info.title : "Die Auslieferung konnte nicht starten.", detail: clip(plainMessage(message)), parts: parts.slice(0, 8), todo: info.advice, inApiErrors: false };
  }
  if (!input.hasActiveDelivery) return { kind: "keine_auslieferung", title: `Keine eingeschaltete Auslieferung für „${input.categoryName}“`, detail: "Es gibt keine aktive Auslieferung, die Leads dieser Kategorie nimmt – deshalb geht er nirgends hin.", parts: [], todo: "Unter „Auslieferung“ eine Auslieferung für die Kategorie anlegen oder einschalten – dann „Jetzt ausliefern“.", inApiErrors: false };
  const why = input.fromCall && !input.autoDeliver
    ? "In der Qualitätskontrolle ist „nur empfangen“ eingestellt: Freigegebene Leads gehen nicht von selbst raus – nur mit „Freigabe & Verkauf“."
    : "Er wurde freigegeben, aber nie an eine Auslieferung geschickt – zum Beispiel von Hand auf „Freigegeben“ gesetzt.";
  return { kind: "nur_freigegeben", title: "Nur freigegeben – noch nicht losgeschickt", detail: why, parts: [], todo: "„Jetzt ausliefern“ klicken – dann geht er an die passende Auslieferung.", inApiErrors: false };
}

/** Ganze Tage zwischen zwei Zeitpunkten (mindestens 0). */
export const daysBetween = (from: Date | string, to: Date): number => Math.max(0, Math.floor((to.getTime() - new Date(from).getTime()) / 86_400_000));
/** „seit heute“, „seit gestern“, „seit 3 Tagen“ */
export const sinceDays = (days: number): string => (days <= 0 ? "seit heute" : days === 1 ? "seit gestern" : `seit ${days.toLocaleString("de-DE")} Tagen`);

/** Liste und Zahlen je Grund – die ältesten zuerst. */
export function notDeliveredOverview(rows: NotDeliveredRow[], kombiWaiting: number, /** v571 */ quotaWaiting = 0): NotDeliveredOverview {
  const sorted = rows.slice().sort((a, b) => a.approvedAt.localeCompare(b.approvedAt) || a.leadId - b.leadId);
  const counts: Partial<Record<NotDeliveredKind, number>> = {}; for (const row of rows) counts[row.reason.kind] = (counts[row.reason.kind] ?? 0) + 1;
  return { total: rows.length, rows: sorted.slice(0, NOT_DELIVERED_LIMIT), counts, oldestDays: sorted.length ? sorted[0].days : null, kombiWaiting, quotaWaiting };
}

/** Wann wurde der Lead (zuletzt) freigegeben? Der neueste Wechsel nach „genehmigt“ – ohne einen solchen der Tag, an dem er entstand. */
export function approvedAtOf(events: Array<{ previousStatus: string | null; nextStatus: string | null; at: Date | string }>, createdAt: Date | string): Date {
  let best: Date | null = null;
  for (const event of events) if (event.nextStatus === "genehmigt" && event.previousStatus !== "genehmigt") { const at = new Date(event.at); if (!best || at > best) best = at; }
  return best ?? new Date(createdAt);
}
