/**
 * v472 – Absagen der Käufer auswerten (Auftrag vom 09.12.: „Kontrollier mal noch mal wirklich, ob das so ist, ob da irgendwo ein Fehler ist,
 * woran das liegt“). Je Käufer: wie oft welcher Grund – mit dem Wortlaut der Antwort –, dazu der Anteil der Absagen nach Bundesland, Uhrzeit,
 * Lead-Kategorie und (bei Aroundhome) nach den Antworten des Kunden im Fragebogen. Was deutlich über dem Schnitt liegt, steht als Satz dabei.
 *
 * Gerechnet wird nur aus gespeicherten Antworten der Empfänger (lesen, nichts ändern) – deshalb auch für Übergaben vor Version 472.
 * v473: Gezählt wird jeder Lead einmal je Käufer – mit seiner letzten Antwort (einmal angenommen = angenommen). Bis v472 zählte jede Übergabe:
 * Ein Lead, der dreimal gesendet und dreimal abgelehnt wurde, stand als drei Absagen da (Bilder vom 09.12.: aus rund 20 Leads wurden 65 Absagen).
 * Wie oft insgesamt gesendet wurde, steht als „Versuche“ dabei; jeder einzelne Versuch steht in „Push-Versuche“.
 * Reine Rechnung ohne Datenbank: Server und Vorschau geben dieselben Zeilen hinein.
 */
import { PLZ2_STATE, STATE_NAMES } from "./plz-regions";
import { AROUNDHOME_QUESTIONNAIRES } from "./aroundhome-questions";

/** Grund einer Absage als Schlüssel (dieselben Muster wie in der Erklärung der API-Fehler). */
export type RefusalCause = "kein_partner" | "antworten" | "gebiet" | "gesperrt" | "nicht_gesendet" | "angabe" | "sonstiges";
export const REFUSAL_CAUSES: Record<RefusalCause, { label: string; hint: string }> = {
  kein_partner: { label: "Gerade kein Fachbetrieb frei", hint: "Beim Empfänger nimmt im Moment keiner an: In der Gegend des Kunden gibt es keinen Fachbetrieb oder seine Menge ist voll. Am Lead ist nichts falsch – später noch einmal ausliefern kann klappen." },
  antworten: { label: "Antworten des Kunden passen zu keinem Fachbetrieb", hint: "Es gibt Fachbetriebe, aber keiner nimmt einen Kunden mit diesen Angaben (zum Beispiel Eigentümer, Dach, Zeitraum oder Verbrauch). Später noch einmal senden hilft nicht." },
  gebiet: { label: "Außerhalb des Gebiets", hint: "Die PLZ liegt außerhalb des Gebiets, das der Empfänger beliefert." },
  gesperrt: { label: "Kontakt beim Empfänger gesperrt", hint: "Der Kontakt steht beim Empfänger auf einer Sperrliste." },
  nicht_gesendet: { label: "Nicht gesendet – eine Pflichtangabe fehlte", hint: "Die Software hat den Lead zurückgehalten, weil dem Empfänger sonst eine Angabe gefehlt hätte. Angabe nachtragen und noch einmal ausliefern." },
  angabe: { label: "Eine Angabe des Leads abgelehnt", hint: "Zum Beispiel Rufnummer, E-Mail-Adresse oder PLZ. Angabe berichtigen und noch einmal ausliefern." },
  sonstiges: { label: "Anderer Grund", hint: "Der Empfänger hat abgelehnt, ohne dass die Software den Grund einordnen kann – der Wortlaut steht dabei." },
};

export type RefusalOutcome = "angenommen" | "dublette" | "abgelehnt" | "fehler";
/** Eine Übergabe an die Schnittstelle eines Käufers – mit dem, was über den Lead bekannt ist. */
export type RefusalInput = {
  buyerKey: string; buyerName: string; membershipId: number | null;
  /** v473: der Lead – mehrere Übergaben desselben Leads an denselben Käufer zählen einmal (ohne Angabe zählt jede Zeile für sich) */ leadId?: number | null;
  outcome: RefusalOutcome; /** nur bei „abgelehnt“ */ cause: RefusalCause | null; body: string | null; at: Date | string;
  postcode: string | null; country: string | null; categoryName: string | null;
  /** Aroundhome: Produkt und die Antworten, die für diesen Lead in den Fragebogen gehen */
  questionnaire?: { product: number; picked: ReadonlyArray<{ question: string; answer: string }> } | null;
};
/** Eine Zeile einer Aufteilung: von `answered` Leads (angenommen oder abgelehnt) wurden `refused` abgelehnt. */
export type RefusalSplit = { label: string; answered: number; refused: number; percent: number; /** deutlich über dem Schnitt des Käufers */ notable: boolean };
export type RefusalReason = { cause: RefusalCause; label: string; hint: string; count: number; wordings: Array<{ text: string; count: number }> };
export type RefusalQuestion = { question: string; answers: RefusalSplit[] };
export type RefusalQuestionnaire = { product: number; name: string; answered: number; questions: RefusalQuestion[]; /** Fragen, zu denen bei keinem Lead eine Antwort mitging */ never: string[] };
export type RefusalNotable = { area: "Bundesland" | "Uhrzeit" | "Kategorie" | "Antwort"; label: string; answered: number; refused: number; percent: number };
export type BuyerRefusals = {
  key: string; buyerName: string; membershipId: number | null;
  /** Leads im Zeitraum (v473: jeder einmal) */ sent: number; /** v473: alle Übergaben – auch wiederholte */ attempts: number; accepted: number; duplicates: number; /** abgelehnt wegen des Leads (ohne Dubletten) */ refused: number; /** technisch fehlgeschlagen */ faults: number;
  /** Anteil der Absagen an dem, worauf der Käufer wegen des Leads geantwortet hat (angenommen + abgelehnt; ohne Dubletten, ohne Zurückgehaltene) – null ohne Grundlage */ percent: number | null;
  reasons: RefusalReason[]; regions: RefusalSplit[]; hours: RefusalSplit[]; categories: RefusalSplit[]; questionnaires: RefusalQuestionnaire[]; notable: RefusalNotable[];
};
export type RefusalAnalysis = { buyers: BuyerRefusals[]; sent: number; /** v473: alle Übergaben – auch wiederholte */ attempts: number; accepted: number; duplicates: number; refused: number; faults: number };

/** Ab so vielen Übergaben und Absagen zählt eine Zeile als „auffällig“ – und nur deutlich über dem Schnitt des Käufers. */
export const NOTABLE_MIN_ANSWERED = 6; export const NOTABLE_MIN_REFUSED = 4; export const NOTABLE_ABOVE = 25;
const NO_ANSWER = "Keine Antwort mitgesendet";
const PRODUCT_NAMES: Record<number, string> = { 30: "Solaranlagen", 586: "Heizung" };

/** Bundesland des Leads aus der PLZ (Deutschland, über die ersten zwei Ziffern – wie die Lead-Karte); sonst das Land. */
export function refusalRegion(postcode: string | null | undefined, country: string | null | undefined): string {
  const land = String(country ?? "").trim().toUpperCase() || "DE";
  if (land === "AT") return "Österreich"; if (land === "CH") return "Schweiz"; if (land !== "DE") return "Anderes Land";
  const digits = String(postcode ?? "").replace(/\D/g, ""); if (digits.length < 4 || digits.length > 5) return "Ohne PLZ";
  const state = PLZ2_STATE[digits.padStart(5, "0").slice(0, 2)];
  return state ? STATE_NAMES[state] ?? state : "PLZ unbekannt";
}

const HOUR_FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" });
const HOUR_BUCKETS: Array<[number, string]> = [[10, "vor 10 Uhr"], [12, "10 bis 12 Uhr"], [14, "12 bis 14 Uhr"], [16, "14 bis 16 Uhr"], [18, "16 bis 18 Uhr"], [20, "18 bis 20 Uhr"], [24, "ab 20 Uhr"]];
/** Uhrzeit der Übergabe in Berlin, in Zwei-Stunden-Fenstern („14 bis 16 Uhr“). */
export function refusalHour(at: Date | string): string {
  const hour = Number(HOUR_FORMAT.format(new Date(at))) % 24;
  return (HOUR_BUCKETS.find(([before]) => hour < before) ?? HOUR_BUCKETS[HOUR_BUCKETS.length - 1])[1];
}

/** Wortlaut einer Antwort in Kürze: der Satz aus „error“/„message“ – ohne Rufnummern und E-Mail-Adressen. */
export function refusalWording(body: string | null | undefined): string {
  const raw = String(body ?? "").replace(/\s+/g, " ").trim(); if (!raw) return "";
  let text = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    const words = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(words).filter(Boolean).slice(0, 3).join("; ") : value && typeof value === "object" ? words((value as Record<string, unknown>).message ?? (value as Record<string, unknown>).error ?? (value as Record<string, unknown>).detail ?? "") : "";
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) { const record = parsed as Record<string, unknown>; const found = [record.error, record.message, record.errors, record.reason, record.detail, record.description, record.msg].map(words).find((value) => value.trim()); if (found) text = found.replace(/\s+/g, " ").trim(); }
    else if (typeof parsed === "string" && parsed.trim()) text = parsed.trim();
  } catch { /* kein JSON – der Text selbst */ }
  const masked = text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "…").replace(/\+?\d[\d\s/()-]{5,}\d/g, "…");
  return masked.length > 140 ? `${masked.slice(0, 139).trimEnd()}…` : masked;
}

const percentOf = (refused: number, answered: number) => (answered > 0 ? Math.round((refused / answered) * 100) : 0);
type Tally = { answered: number; refused: number };
/** Aufteilung nach einem Merkmal – `order` legt die Reihenfolge fest (sonst: die meisten Übergaben zuerst). */
function splitBy<Row>(rows: readonly Row[], labelOf: (row: Row) => string | null, isRefused: (row: Row) => boolean, overall: number, order?: readonly string[]): RefusalSplit[] {
  const tallies = new Map<string, Tally>();
  for (const row of rows) { const label = labelOf(row); if (!label) continue; const tally = tallies.get(label) ?? { answered: 0, refused: 0 }; tally.answered += 1; if (isRefused(row)) tally.refused += 1; tallies.set(label, tally); }
  const out = Array.from(tallies.entries()).map(([label, tally]): RefusalSplit => { const percent = percentOf(tally.refused, tally.answered); return { label, ...tally, percent, notable: tally.answered >= NOTABLE_MIN_ANSWERED && tally.refused >= NOTABLE_MIN_REFUSED && percent >= overall + NOTABLE_ABOVE }; });
  if (order) { const rank = (label: string) => { const index = order.indexOf(label); return index < 0 ? order.length : index; }; return out.sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label, "de")); }
  return out.sort((a, b) => b.answered - a.answered || b.refused - a.refused || a.label.localeCompare(b.label, "de"));
}
/** Antwort ohne den Zusatz „/ Abschlag …“ und ohne Doppelpunkt am Ende – so steht sie auch im Lead-Log. */
const answerText = (label: string) => label.replace(/\s*\/ Abschlag.*$/, "").replace(/:$/, "").trim();
const questionText = (label: string) => label.replace(/^\[[^\]]+\]\s*/, "").replace(/\s*\((Adresse erfragen|Dachdeckungstyp)[^)]*\)\s*$/, "").trim();

/**
 * v473: Jeder Lead einmal – die letzte Übergabe zählt; wurde er (irgendwann im Zeitraum) angenommen, zählt die Annahme.
 * Zeilen ohne Lead bleiben einzeln. Die Reihenfolge der ersten Übergabe je Lead bleibt erhalten.
 */
export function oncePerLead(rows: readonly RefusalInput[]): RefusalInput[] {
  const kept = new Map<string, RefusalInput>(); let loose = 0;
  const time = (row: RefusalInput) => new Date(row.at).getTime();
  for (const row of rows) {
    const key = typeof row.leadId === "number" ? `l${row.leadId}` : `x${loose += 1}`; const current = kept.get(key);
    if (!current) { kept.set(key, row); continue; }
    const better = current.outcome === "angenommen" ? row.outcome === "angenommen" && time(row) >= time(current) : row.outcome === "angenommen" || time(row) >= time(current);
    if (better) kept.set(key, row);
  }
  return Array.from(kept.values());
}
/** Auswertung je Käufer – nur Käufer, an die im Zeitraum etwas ging; wer am meisten abgelehnt hat, steht oben. */
export function buildRefusalAnalysis(rows: readonly RefusalInput[]): RefusalAnalysis {
  const byBuyer = new Map<string, RefusalInput[]>();
  for (const row of rows) byBuyer.set(row.buyerKey, [...(byBuyer.get(row.buyerKey) ?? []), row]);
  const buyers: BuyerRefusals[] = [];
  for (const [key, all] of Array.from(byBuyer.entries())) {
    const list = oncePerLead(all); // v473: jeder Lead einmal
    const accepted = list.filter((row) => row.outcome === "angenommen"); const duplicates = list.filter((row) => row.outcome === "dublette");
    const refused = list.filter((row) => row.outcome === "abgelehnt"); const faults = list.filter((row) => row.outcome === "fehler");
    // Für Anteile zählt nur, worauf der Käufer wegen des Leads geantwortet hat: angenommen oder abgelehnt (was die Software selbst zurückhielt, hat er nie gesehen)
    const byBuyerRefused = refused.filter((row) => row.cause !== "nicht_gesendet"); const answered = [...accepted, ...byBuyerRefused];
    const isRefused = (row: RefusalInput) => row.outcome === "abgelehnt"; const overall = percentOf(byBuyerRefused.length, answered.length);
    // Gründe mit Wortlaut
    const reasonMap = new Map<RefusalCause, { count: number; wordings: Map<string, number> }>();
    for (const row of refused) { const cause = row.cause ?? "sonstiges"; const entry = reasonMap.get(cause) ?? { count: 0, wordings: new Map<string, number>() }; entry.count += 1; const wording = refusalWording(row.body); if (wording) entry.wordings.set(wording, (entry.wordings.get(wording) ?? 0) + 1); reasonMap.set(cause, entry); }
    const reasons = Array.from(reasonMap.entries()).map(([cause, entry]): RefusalReason => ({ cause, ...REFUSAL_CAUSES[cause], count: entry.count, wordings: Array.from(entry.wordings.entries()).map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "de")).slice(0, 3) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "de"));
    const regions = splitBy(answered, (row) => refusalRegion(row.postcode, row.country), isRefused, overall);
    const hours = splitBy(answered, (row) => refusalHour(row.at), isRefused, overall, HOUR_BUCKETS.map(([, label]) => label));
    const categories = splitBy(answered, (row) => row.categoryName?.trim() || "Ohne Kategorie", isRefused, overall);
    // Aroundhome: je Frage die Antworten, die für die Leads in den Fragebogen gehen – dazu „keine Antwort“
    const questionnaires: RefusalQuestionnaire[] = [];
    for (const product of Array.from(new Set(answered.map((row) => row.questionnaire?.product).filter((value): value is number => typeof value === "number"))).sort((a, b) => a - b)) {
      const list = AROUNDHOME_QUESTIONNAIRES[product]; if (!list) continue;
      const scope = answered.filter((row) => row.questionnaire?.product === product); const questions: RefusalQuestion[] = []; const never: string[] = [];
      for (const question of list) {
        const answerOf = (row: RefusalInput) => { const found = row.questionnaire?.picked.find((item) => item.question === question.label)?.answer; return found ? answerText(found) : null; };
        if (!scope.some((row) => answerOf(row))) { never.push(questionText(question.label)); continue; }
        questions.push({ question: questionText(question.label), answers: splitBy(scope, (row) => answerOf(row) ?? NO_ANSWER, isRefused, overall, [...question.answers.map((answer) => answerText(answer.label)), NO_ANSWER]) });
      }
      questionnaires.push({ product, name: PRODUCT_NAMES[product] ?? `Produkt ${product}`, answered: scope.length, questions, never });
    }
    const notable: RefusalNotable[] = [
      ...regions.filter((row) => row.notable).map((row): RefusalNotable => ({ area: "Bundesland", label: row.label, answered: row.answered, refused: row.refused, percent: row.percent })),
      ...hours.filter((row) => row.notable).map((row): RefusalNotable => ({ area: "Uhrzeit", label: row.label, answered: row.answered, refused: row.refused, percent: row.percent })),
      ...(categories.length > 1 ? categories.filter((row) => row.notable).map((row): RefusalNotable => ({ area: "Kategorie", label: row.label, answered: row.answered, refused: row.refused, percent: row.percent })) : []),
      ...questionnaires.flatMap((sheet) => sheet.questions.flatMap((question) => question.answers.filter((row) => row.notable).map((row): RefusalNotable => ({ area: "Antwort", label: `${question.question} – ${row.label}`, answered: row.answered, refused: row.refused, percent: row.percent })))),
    ].sort((a, b) => b.percent - a.percent || b.refused - a.refused).slice(0, 8); // bei Gleichstand bleibt die Reihenfolge: Bundesland, Uhrzeit, Kategorie, Antwort
    buyers.push({
      key, buyerName: list[0].buyerName, membershipId: list[0].membershipId, sent: list.length, attempts: all.length, accepted: accepted.length, duplicates: duplicates.length, refused: refused.length, faults: faults.length,
      percent: answered.length ? overall : null, reasons, regions, hours, categories, questionnaires, notable,
    });
  }
  buyers.sort((a, b) => b.refused - a.refused || b.duplicates - a.duplicates || b.sent - a.sent || a.buyerName.localeCompare(b.buyerName, "de"));
  const sum = (pick: (buyer: BuyerRefusals) => number) => buyers.reduce((total, buyer) => total + pick(buyer), 0);
  return { buyers, sent: sum((buyer) => buyer.sent), attempts: sum((buyer) => buyer.attempts), accepted: sum((buyer) => buyer.accepted), duplicates: sum((buyer) => buyer.duplicates), refused: sum((buyer) => buyer.refused), faults: sum((buyer) => buyer.faults) };
}
