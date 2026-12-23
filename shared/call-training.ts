import { berlinDayStart, callPeriodRange, daysBetween } from "./call-period"; // v479: Zeitraum der Team-Tabelle und Beginn der Einarbeitung
/**
 * Einarbeitung (v410) – für Server, Vorschau und Oberfläche gleich.
 *
 * - Ist die Einarbeitung an, bewertet die KI jedes neue Gespräch wie gewohnt (Prüffragen, Kriterien, Ampel) – entschieden wird aber nichts
 *   von selbst: Das Gespräch bleibt „Zur Prüfung“, der Vorschlag der KI steht daneben (`aiDecision`). Ein Mensch hört es an und entscheidet.
 * - Angehört ist ein Gespräch, wenn die ganze Aufnahme wirklich abgespielt wurde (seit v413 100 %, vorher 80 %). Spulen zählt nicht,
 *   das Tempo ist egal, und was man an zwei Tagen in zwei Hälften hört, zählt zusammen. Wer nicht Inhaber oder Admin ist, entscheidet
 *   erst danach (seit v413 immer, nicht nur in der Einarbeitung).
 * - Wer zuhört, sammelt: Bei 10, 25, 50, 100 … angehörten Gesprächen kommt eine Erfolgsmeldung.
 */
export type CallChoice = "freigegeben" | "pruefen" | "zurueckgewiesen";
/** Abgespielte Stelle der Aufnahme: von – bis (Sekunden). */
export type HeardRange = [number, number];

/** Ab diesem Anteil der Aufnahme gilt ein Gespräch als angehört – seit v413 die ganze Aufnahme (Wunsch vom 01.12., vorher 80 %). */
export const HEARD_SHARE = 1;
/** Dasselbe in ganzen Prozent – für Anzeige und Texte. */
export const HEARD_PERCENT = Math.round(HEARD_SHARE * 100);
/**
 * Am Anfang und am Ende zählt so nah daran als ganz gehört (Sekunden): Der Abspieler meldet die ersten Bruchteile einer Sekunde nicht
 * (er setzt erst an), und die Länge der Aufnahme wird auf ganze Sekunden gerundet. Ohne das wären 100 % nie zu schaffen.
 */
export const EDGE_SECONDS = 1;
/** Proben (Text eingefügt, Datei oder Link hochgeladen) – die stehen nicht in der Warteschlange der Einarbeitung. */
export const TRIAL_CALL_PROVIDERS = ["test", "datei", "link"] as const;
export const CHOICE_LABEL: Record<CallChoice, string> = { freigegeben: "Freigeben", pruefen: "Zur Prüfung", zurueckgewiesen: "Zurückweisen" };
export const CHOICE_DONE: Record<CallChoice, string> = { freigegeben: "freigegeben", pruefen: "zur Prüfung gelegt", zurueckgewiesen: "zurückgewiesen" };

const tenth = (value: number, up: boolean) => (up ? Math.ceil(value * 10) : Math.floor(value * 10)) / 10;
/**
 * Abgespielte Stellen zusammenfassen: auf die Aufnahme begrenzen, sortieren, Überlappendes und dicht Aneinanderliegendes (bis 0,5 s Lücke –
 * so viel liegt höchstens zwischen zwei Meldungen des Abspielers) zu einer Stelle verbinden. Ungültiges fällt weg. Beginnt die erste Stelle
 * in der ersten Sekunde, zählt sie ab 0; endet die letzte in der letzten Sekunde (Länge bekannt), zählt sie bis zum Ende (v413).
 */
export function mergeRanges(ranges: ReadonlyArray<readonly [number, number]>, duration?: number | null): HeardRange[] {
  const end = duration && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const clean = ranges
    .map(([from, to]) => [Math.max(0, Number(from)), Math.min(end, Number(to))] as [number, number])
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .map(([from, to]) => [tenth(from, false), Math.min(end, tenth(to, true))] as HeardRange)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: HeardRange[] = [];
  for (const [from, to] of clean) { const last = out[out.length - 1]; if (last && from <= last[1] + 0.5) { if (to > last[1]) last[1] = to; } else out.push([from, to]); }
  if (out.length && out[0][0] <= EDGE_SECONDS) out[0][0] = 0;
  if (out.length && Number.isFinite(end) && out[out.length - 1][1] >= end - EDGE_SECONDS) out[out.length - 1][1] = end;
  return out.slice(0, 400);
}
/** Wie viele Sekunden der Aufnahme wirklich gelaufen sind. */
export const heardSeconds = (ranges: ReadonlyArray<readonly [number, number]>) => ranges.reduce((sum, [from, to]) => sum + Math.max(0, to - from), 0);
/** Anteil in ganzen Prozent (abgerundet – 79,6 % sind noch keine 80). */
export function heardPercent(ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined): number {
  if (!duration || duration <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((heardSeconds(ranges) / duration) * 100 + 1e-9)));
}
/** Angehört: die Aufnahme ist ganz gelaufen (HEARD_SHARE; die Stellen vorher mit mergeRanges und der Länge zusammenfassen). */
export function isHeard(ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined): boolean {
  return Boolean(duration && duration > 0) && heardSeconds(ranges) >= duration! * HEARD_SHARE - 0.05;
}
/** v544: So nah am Anfang lohnt kein „Weiter bei …“ (Sekunden) – darunter beginnt die Aufnahme einfach von vorn. */
export const RESUME_MIN_SECONDS = 5;
/**
 * v544 (Wunsch vom 22.12., 17:52: „… bis 25 % anhört und dann kurz die Seite verlässt … dass dann die 25 % gespeichert bleiben, sodass sie nicht nochmal alles
 * von neu anhören muss“): Wo geht es weiter? Am Ende dessen, was ohne Lücke von Anfang an gelaufen ist – also an der ersten Stelle, die noch fehlt.
 * Nichts gehört, erst ab später gehört (der Anfang fehlt) oder schon bis zum Ende gehört: null – dann von vorn.
 */
export function resumePoint(ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined): number | null {
  const merged = mergeRanges(ranges, duration);
  if (!merged.length || merged[0][0] > EDGE_SECONDS) return null;
  const end = merged[0][1];
  if (end < RESUME_MIN_SECONDS) return null;
  if (duration && duration > 0 && end >= duration - EDGE_SECONDS * 2) return null;
  return Math.floor(end * 10) / 10;
}
/** Gespeicherte Stellen lesen (JSON aus der Datenbank) – alles andere wird verworfen. */
export function readRanges(value: unknown): HeardRange[] {
  let list: unknown = value;
  if (typeof value === "string") { try { list = JSON.parse(value); } catch { list = []; } }
  if (!Array.isArray(list)) return [];
  return mergeRanges(list.filter((item): item is [number, number] => Array.isArray(item) && item.length === 2 && item.every((part) => typeof part === "number")));
}

/* ─────────────── Erfolgsmeldungen ─────────────── */

/** Bei diesen Zahlen angehörter Gespräche gibt es eine Erfolgsmeldung – danach alle 500. */
export const LISTEN_MILESTONES = [10, 25, 50, 100, 200, 300, 400, 500, 750, 1000] as const;
const LAST = LISTEN_MILESTONES[LISTEN_MILESTONES.length - 1];
export function isListenMilestone(count: number): boolean { return (LISTEN_MILESTONES as readonly number[]).includes(count) || (count > LAST && count % 500 === 0); }
export function nextListenMilestone(count: number): number { const next = LISTEN_MILESTONES.find((value) => value > count); return next ?? (Math.floor(count / 500) + 1) * 500; }
export function previousListenMilestone(count: number): number { const before = [...LISTEN_MILESTONES].reverse().find((value) => value <= count); return count >= LAST ? Math.max(LAST, Math.floor(count / 500) * 500) : before ?? 0; }
/**
 * v429 (Wunsch vom 02.12.: „bau hier mehr Etappen ein – 500, 750, 1000 – und immer mehr Belohnungseffekte“): Stufen der Etappen.
 * Bronze bis 50, Silber bis 300, Gold bis 750, ab 1.000 Legende. Mit jeder Stufe wird die Erfolgsmeldung größer (rewardOf).
 */
export type MilestoneTier = "bronze" | "silber" | "gold" | "legende";
export const TIER_LABEL: Record<MilestoneTier, string> = { bronze: "Bronze", silber: "Silber", gold: "Gold", legende: "Legende" };
export const milestoneTier = (value: number): MilestoneTier => (value <= 50 ? "bronze" : value <= 300 ? "silber" : value < LAST ? "gold" : "legende");
/** Wie groß die Erfolgsmeldung ausfällt: Konfetti, Feuerwerk, Goldregen, wie lange sie stehen bleibt – mit jeder Etappe etwas mehr. */
export function rewardOf(value: number): { tier: MilestoneTier; confetti: number; fireworks: number; goldRain: boolean; seconds: number } {
  const tier = milestoneTier(value); const step = Math.max(0, (LISTEN_MILESTONES as readonly number[]).indexOf(value)); // 0 … 9, danach wie 1.000
  const grow = value > LAST ? 10 + Math.min(10, Math.floor((value - LAST) / 500)) : step;
  return { tier, confetti: Math.min(260, 72 + grow * 18), fireworks: tier === "bronze" ? 0 : tier === "silber" ? 2 : tier === "gold" ? 4 : 6, goldRain: tier === "legende", seconds: tier === "bronze" ? 12 : tier === "silber" ? 14 : tier === "gold" ? 16 : 20 };
}
/**
 * Abzeichen für die Leiste (seit v429): alle Etappen bis 1.000 – erreichte, die nächste hervorgehoben, die übrigen als Ziel. Ab 1.000 kommen alle 500
 * dazu: die letzten drei erreichten und die nächsten zwei.
 */
export function milestoneBadges(count: number): Array<{ value: number; reached: boolean; next: boolean; tier: MilestoneTier }> {
  const extra: number[] = []; for (let value = LAST + 500; value <= Math.max(LAST, count) + 1000; value += 500) extra.push(value);
  const all = [...LISTEN_MILESTONES, ...extra.filter((value) => value <= count).slice(-3), ...(count >= LAST ? extra.filter((value) => value > count).slice(0, 2) : [])];
  const next = nextListenMilestone(count);
  return all.map((value) => ({ value, reached: value <= count, next: value === next, tier: milestoneTier(value) }));
}
const de = (value: number) => value.toLocaleString("de-DE");
/** Die Erfolgsmeldung zu einer erreichten Zahl. */
export function milestoneMessage(count: number): { title: string; text: string } {
  const title = count === 10 ? "Die ersten 10 Gespräche angehört!" : `${de(count)} Gespräche angehört!`;
  const text = count === 10 ? "Guter Start – du bekommst ein Gefühl dafür, was einen guten Lead ausmacht."
    : count === 25 ? "Du bist drin. Weiter so!"
      : count === 50 ? "Stark – ein halbes Hundert."
        : count === 100 ? "Dreistellig! Du kennst die Gespräche jetzt richtig gut."
          : count < 500 ? "Auf dich ist Verlass – jedes Gespräch, das du anhörst, macht die Leads besser."
            : count === 500 ? "Profi-Ohr: Dir entgeht kein Detail mehr."
              : count < 1000 ? "Unglaublich ausdauernd. Danke dir!"
                : count === 1000 ? "Tausend Gespräche – das ist Spitzenklasse."
                  : "Wahnsinn – du bist die Qualitätskontrolle in Person.";
  return { title, text };
}
/** Kurzer Satz zum Stand: „Noch 13 bis 50.“ */
export function toNextMilestone(count: number): string { const next = nextListenMilestone(count); const rest = next - count; return `Noch ${de(rest)} bis ${de(next)}.`; }

/* ─────────────── Warteschlange ─────────────── */

type CallLike = { status?: string | null; decision?: string | null; decidedBy?: string | null; aiDecision?: string | null; provider?: string | null; createdAt?: Date | string | null };
/** Von der Einarbeitung angehalten: Die KI hätte anders entschieden, das Gespräch wartet aber auf einen Menschen. */
export const heldByTraining = (call: CallLike) => call.decision === "pruefen" && call.decidedBy === "automatisch" && Boolean(call.aiDecision) && call.aiDecision !== "pruefen";
/** Wartet auf eine Entscheidung von Hand (Warteschlange der Einarbeitung): fertig bewertet, „Zur Prüfung“, noch von niemandem entschieden, keine Probe. */
export function waitsForDecision(call: CallLike, since?: Date | string | null): boolean {
  if (call.status !== "bewertet" || call.decision !== "pruefen" || call.decidedBy !== "automatisch") return false;
  if ((TRIAL_CALL_PROVIDERS as readonly string[]).includes(String(call.provider ?? ""))) return false;
  if (since && call.createdAt && new Date(call.createdAt).getTime() < new Date(since).getTime()) return false;
  return true;
}
/** Die Ampel zeigt bei angehaltenen Gesprächen, was die KI meint – entschieden ist trotzdem noch nichts. */
export const shownDecision = <T extends CallLike>(call: T): T => (heldByTraining(call) ? { ...call, decision: call.aiDecision } : call);
/** Einig mit der KI in Prozent (ganze Zahl) – ohne Vergleich null. */
export const agreementPercent = (agreed: number, compared: number) => (compared > 0 ? Math.round((agreed / compared) * 100) : null);

/**
 * v451 (Wunsch vom 08.12.: „bei der Einarbeitung will ich entweder beide Kampagnen auswählen können oder nur eine“): Für welche Kampagnen gilt
 * die Einarbeitung? null = für alle (wie bis v450). Sonst nur für Gespräche dieser Kampagnen – die anderen entscheidet die KI wie gewohnt selbst.
 */
export function trainingCampaignList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>(); const out: string[] = [];
  for (const item of value) { const name = typeof item === "string" ? item.replace(/\s+/g, " ").trim().slice(0, 160) : ""; const key = name.toLowerCase(); if (name && !seen.has(key)) { seen.add(key); out.push(name); } }
  return out.length ? out : null;
}
/** Gilt die Einarbeitung für ein Gespräch dieser Kampagne? Aus = nie; ohne Auswahl = für jedes Gespräch. */
export function trainingCovers(config: object | null | undefined, campaign: string | null | undefined): boolean {
  const own = (config ?? {}) as { trainingMode?: unknown; trainingCampaigns?: unknown };
  if (!own.trainingMode) return false;
  const list = trainingCampaignList(own.trainingCampaigns); if (!list) return true;
  const key = String(campaign ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return Boolean(key) && list.some((name) => name.toLowerCase() === key);
}
/** Text für Karte und Einstellungen: „für alle Kampagnen“ bzw. „nur für „Aroundhome““ / „für „A“ und „B““. */
export function trainingScopeText(campaigns: string[] | null | undefined): string {
  const list = trainingCampaignList(campaigns ?? null);
  if (!list) return "für alle Kampagnen";
  const quoted = list.map((name) => `„${name}“`);
  return list.length === 1 ? `nur für ${quoted[0]}` : `für ${quoted.slice(0, -1).join(", ")} und ${quoted[quoted.length - 1]}`;
}

/* ───────── v466: Einarbeitung je Person (Wunsch vom 09.12.) ─────────
 * „Mach den Einarbeitungsmodus für Aroundhome getrennt … ich will das den Leuten zuordnen können: Eine Person soll Wattfox hören, eine andere
 * Aroundhome – mit Sonderrechten, dass sie auch vorspulen kann. Das 100-%-Anhören gilt nur für die erste.“ Nachgereicht am selben Tag: „Die Grünen
 * müssen auch erst von ihr kontrolliert werden“ – es bleibt also dabei: In der Einarbeitung wartet jedes Gespräch auf einen Menschen.
 *
 * Je Kampagne (Zeile in callQaCampaigns, Spalte trainingListeners):
 * - `listeners` – wer die Gespräche dieser Kampagne in der Einarbeitung hört („Wer hört?“).
 * - `skippers`  – wer davon vorspulen darf: entscheidet auch, ohne die ganze Aufnahme gehört zu haben (Inhaber und Admins dürfen das immer).
 */
export type TrainingSetup = { listeners: number[]; skippers: number[] };
export type TrainingListener = { id: number; skip: boolean };
/** Gespeicherte Personen lesen: Liste aus { id, skip } (oder nur Benutzer-IDs) – alles andere fällt weg, jede Person einmal. */
export function readListenerEntries(value: unknown): TrainingListener[] {
  if (!Array.isArray(value)) return [];
  const out = new Map<number, TrainingListener>();
  for (const item of value) {
    const record = item && typeof item === "object" && !Array.isArray(item) ? (item as { id?: unknown; skip?: unknown }) : null;
    const id = Number(record ? record.id : item); if (!Number.isInteger(id) || id <= 0) continue;
    out.set(id, { id, skip: Boolean(record?.skip) || Boolean(out.get(id)?.skip) });
  }
  return Array.from(out.values()).slice(0, 50);
}
/** Wer hört (Benutzer-IDs). */
export const readListeners = (value: unknown): number[] => readListenerEntries(value).map((entry) => entry.id);
/** Wer davon vorspulen darf (Benutzer-IDs). */
export const readSkippers = (value: unknown): number[] => readListenerEntries(value).filter((entry) => entry.skip).map((entry) => entry.id);
/** So wird gespeichert: nur eingetragene Personen können vorspulen dürfen. */
export function listenerEntries(listeners: readonly number[], skippers: readonly number[] = []): TrainingListener[] {
  const skip = new Set(skippers); return readListenerEntries(listeners.map((id) => ({ id, skip: skip.has(id) })));
}
/** Darf diese Person in dieser Kampagne vorspulen (entscheiden, ohne alles gehört zu haben)? Nur wer eingetragen ist und das Sonderrecht hat. */
export const listenerMaySkip = (setup: Pick<TrainingSetup, "listeners" | "skippers"> | null | undefined, userId: number | null | undefined): boolean =>
  Boolean(setup && userId && setup.listeners.includes(userId) && setup.skippers.includes(userId));
/**
 * Welche Kampagnen hört diese Person? Ist sie bei mindestens einer Kampagne eingetragen, nur diese – sonst alle der Einarbeitung (null).
 * Kampagnen ohne eingetragene Personen hört jeder, der bei keiner eingetragen ist.
 */
export function campaignsForListener(setups: Array<{ name: string; listeners: number[] }>, userId: number, trainingCampaigns: string[] | null): string[] | null {
  const mine = setups.filter((setup) => setup.listeners.includes(userId)).map((setup) => setup.name);
  if (!mine.length) return trainingCampaigns;
  if (!trainingCampaigns) return mine;
  const allowed = new Set(trainingCampaigns.map((name) => name.toLowerCase()));
  const both = mine.filter((name) => allowed.has(name.toLowerCase()));
  return both.length ? both : trainingCampaigns;
}
/** Karte „Einarbeitung“ für jemanden, der bei Kampagnen eingetragen ist: „du hörst „Wattfox““ bzw. „du hörst „A“ und „B““. */
export function listenerScopeText(campaigns: string[] | null | undefined): string {
  const list = trainingCampaignList(campaigns ?? null); if (!list) return "du hörst alle Kampagnen";
  const quoted = list.map((name) => `„${name}“`);
  return `du hörst ${list.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(", ")} und ${quoted[quoted.length - 1]}`}`;
}

/* ───────── v468: Wer eingetragen ist, sieht nur seine Kampagnen (Wunsch vom 09.12.) ─────────
 * „Wenn ich mich als sie einlogge, kann ich Aroundhome auswählen – das soll weg sein. Ich habe ihr Wattfox zugeordnet, sie soll auch nur Wattfox sehen.“
 * Wer bei mindestens einer Kampagne der Einarbeitung unter „Wer hört?“ eingetragen ist, sieht unter „Gespräche“ nur diese Kampagnen: in der Liste,
 * in den Zahlen, in der Auswahl „Kampagne“ und beim Öffnen eines Gesprächs – der Server lässt auch nichts anderes zu.
 * Inhaber und Admins sehen immer alles (sie richten ein und springen ein). Wer nirgends eingetragen ist, sieht alles wie bisher.
 * Außerhalb der Einarbeitung wirken die Einträge nicht – wie bei der Karte „Einarbeitung“ (v466).
 */
/** Für wen die Regel überhaupt gilt: das eigene Team ohne Inhaber und Admins. (Agenten sehen ohnehin nur ihre eigenen Gespräche, Kunden-Zugänge gar keine.) */
export function campaignScopeApplies(member: { role?: string | null; partnerType?: string | null } | null | undefined): boolean {
  if (!member) return false;
  return (member.partnerType ?? "intern") === "intern" && !["inhaber", "admin", "agent"].includes(String(member.role ?? ""));
}
/** Kampagnen, die diese Person sieht – oder null: alle (Einarbeitung aus, oder sie ist bei keiner Kampagne der Einarbeitung eingetragen). */
export function visibleCampaigns(setups: Array<{ name: string; listeners: number[] }>, userId: number | null | undefined, training: { trainingMode?: unknown; trainingCampaigns?: unknown } | null | undefined): string[] | null {
  if (!userId || !training?.trainingMode) return null;
  const mine = setups.filter((setup) => setup.listeners.includes(userId) && trainingCovers(training, setup.name)).map((setup) => setup.name);
  return mine.length ? mine : null;
}
const scopeKey = (name: string | null | undefined) => String(name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
/** Sieht die Person Gespräche dieser Kampagne? (`visible` null = sie sieht alle; ein Gespräch ohne Kampagne gehört zu keiner) */
export function seesCampaign(visible: readonly string[] | null | undefined, campaign: string | null | undefined): boolean {
  if (!visible) return true;
  const key = scopeKey(campaign); return Boolean(key) && visible.some((name) => scopeKey(name) === key);
}
/** Meldung, wenn jemand ein Gespräch einer anderen Kampagne öffnen oder ändern will. */
export const CAMPAIGN_NOT_VISIBLE = "Dieses Gespräch gehört zu einer Kampagne, die dir nicht zugeordnet ist.";
/** Abfragen und Aktionen zu EINEM Gespräch (Eingabe mit callId) – dort prüft der Server die Kampagne des Gesprächs. */
export const CALL_SCOPED_PROCEDURES: ReadonlySet<string> = new Set(["blockContacts", "contactBlockState", /* v474: Sperrliste – nur Gespräche, die man sehen darf */ "getCall", "callLeadData", "saveCallLeadData", "setCallQualificationAnswer", "reviewCall", "planCallRelease", "cancelCallRelease", "reportCallListening", "markCallListened", "addCallAiFeedback", "fetchCallTimeline", "reevaluateCall", "linkCallToLead", "setCallAgent", "deleteCall", "callSummaryDownload" /* v549 */]);

/*
 * v479 (Wunsch vom 10.12.: „Ich hab einmal den Einarbeitungsmodus ein- und ausgeschaltet – jetzt fängt er wieder an, von vorne zu zählen,
 * welcher Agent wie viel abgehört hat. Kann man das rückgängig machen, sodass ich wirklich alles sehe, was abgehört wurde – seit dieser Woche?“):
 * Verloren war nichts – wer wann ganz angehört und entschieden hat, ist gespeichert. Gezählt wurde nur ab dem Beginn der Einarbeitung,
 * und den setzte das Wiedereinschalten auf „jetzt“. Seitdem:
 * - Die Team-Tabelle hat einen Zeitraum (Heute, Gestern, Diese Woche, Dieser Monat, Seit Beginn) – gerechnet aus dem Gespeicherten.
 * - Den Beginn stellt man selbst ein (ein Tag, 0 Uhr deutscher Zeit) – oder „Ab jetzt neu beginnen“.
 * - Aus- und wieder Einschalten setzt den Beginn nicht mehr zurück.
 */
export const TEAM_PERIODS = [["heute", "Heute"], ["gestern", "Gestern"], ["woche", "Diese Woche"], ["monat", "Dieser Monat"], ["beginn", "Seit Beginn"]] as const;
export type TeamPeriod = (typeof TEAM_PERIODS)[number][0];
export const TEAM_PERIOD_KEYS = TEAM_PERIODS.map(([key]) => key) as [TeamPeriod, ...TeamPeriod[]];
export const isTeamPeriod = (value: unknown): value is TeamPeriod => typeof value === "string" && (TEAM_PERIOD_KEYS as readonly string[]).includes(value);
/** Überschrift der Team-Tabelle je Zeitraum. */
export const TEAM_PERIOD_TITLE: Record<TeamPeriod, string> = { heute: "Team heute", gestern: "Team gestern", woche: "Team diese Woche", monat: "Team in diesem Monat", beginn: "Team seit Beginn der Einarbeitung" };
/** Grenzen der Team-Tabelle: ab `from` (einschließlich) bis vor `to` (null = offen). „Seit Beginn“ = Beginn der Einarbeitung. */
export function teamPeriodRange(period: TeamPeriod | null | undefined, since: Date | null, now = new Date()): { from: Date | null; to: Date | null } {
  if (!period || period === "beginn") return { from: since, to: null };
  return callPeriodRange({ period }, now);
}
/** Der Kalendertag (deutsche Zeit) eines Zeitpunkts, als JJJJ-MM-TT – für das Feld „Beginn“. */
export const berlinDayOf = (at: Date | string) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
/** Beginn an einem Tag (0 Uhr deutscher Zeit): nicht in der Zukunft, höchstens ein Jahr zurück. Sonst ein Satz, was nicht stimmt. */
export function trainingStartOfDay(day: string, now = new Date()): { at: Date } | { error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "Bitte einen Tag für den Beginn der Einarbeitung wählen." };
  const today = berlinDayOf(now);
  if (day > today) return { error: "Der Beginn der Einarbeitung kann nicht in der Zukunft liegen." };
  if (daysBetween(day, today) > 366) return { error: "Der Beginn der Einarbeitung kann höchstens ein Jahr zurückliegen." };
  return { at: berlinDayStart(day) };
}
/**
 * Beginn der Einarbeitung beim Speichern der Einstellungen (Server und Vorschau gleich):
 * - „Ab jetzt neu beginnen“ → jetzt.
 * - Ein anderer Tag unter „Beginn“ → dieser Tag, 0 Uhr deutscher Zeit (zurückstellen oder neu anfangen). Derselbe Tag ändert nichts.
 * - Sonst bleibt der gespeicherte Beginn – auch beim Aus- und wieder Einschalten (bis v478: aus = Beginn gelöscht, wieder an = ab jetzt).
 * - Zum ersten Mal an (nichts gespeichert) → jetzt.
 * Ein falscher Tag wirft einen Fehler mit einem Satz für die Meldung.
 */
export function nextTrainingSince(input: { trainingMode: boolean; startDay?: string | null; restart?: boolean | null }, stored: Date | string | null | undefined, now = new Date()): Date | null {
  if (input.restart) return now;
  const current = stored ? new Date(stored) : null;
  const day = input.startDay?.trim() || "";
  if (day && (!current || berlinDayOf(current) !== day)) { const start = trainingStartOfDay(day, now); if ("error" in start) throw new Error(start.error); return start.at; }
  if (current) return current;
  return input.trainingMode ? now : null;
}

/* ─────────────── v493: Stufen der Einarbeitung ─────────────── */
/**
 * v493 (Wunsch vom 11.12.: „In der Einarbeitung ein neues Level: Stufe 1 – 100 % abhören wie jetzt bei der Qualitätskontrolle. Stufe 2 – nicht alles
 * abhören, sondern nur noch die roten und orangen Stellen, damit man die Prüfung und die Zurückweisung noch einmal überprüft. Die grünen sollen dann
 * automatisch freigegeben werden.“) – je Kampagne der Einarbeitung:
 * - Stufe 1 (wie bisher): Jedes Gespräch wartet auf einen Menschen, auch die grünen. Wer nicht vorspulen darf, hört die ganze Aufnahme.
 * - Stufe 2: Grüne Gespräche gibt die KI selbst frei – nur Gespräche, die nach dem Umschalten ankommen (nichts rückwirkend). Orange und rote warten
 *   weiter; wer sie prüft, hört nur die roten und orangen Stellen an (je Stelle kurz davor bis gut 20 Sekunden danach).
 */
export type TrainingLevel = 1 | 2;
export const TRAINING_LEVELS: TrainingLevel[] = [1, 2];
export const TRAINING_LEVEL_TITLE: Record<TrainingLevel, string> = { 1: "Stufe 1 – alles anhören", 2: "Stufe 2 – nur rote und orange Stellen" };
export const TRAINING_LEVEL_HINT: Record<TrainingLevel, string> = {
  1: "Jedes Gespräch wartet auf einen Menschen, auch die grünen. Wer nicht vorspulen darf, hört die ganze Aufnahme.",
  2: "Grüne Gespräche gibt die KI selbst frei. Orange und rote prüft ein Mensch – dafür hört er nur die roten und orangen Stellen an.",
};
export const readTrainingLevel = (value: unknown): TrainingLevel => (Number(value) === 2 ? 2 : 1);
/** Geht ein grünes Gespräch dieser Kampagne in Stufe 2 von selbst raus? Nur, wenn es nach dem Umschalten auf Stufe 2 angekommen ist. */
export function greenGoesAlone(level: TrainingLevel, since: Date | string | null | undefined, arrived: Date | string | null | undefined): boolean {
  if (level !== 2 || !since) return false;
  const from = new Date(since).getTime(); const at = arrived ? new Date(arrived).getTime() : Number.NaN;
  return Number.isFinite(from) && Number.isFinite(at) && at >= from;
}

/** Eine Stelle, die in Stufe 2 angehört werden muss: Zeit in der Aufnahme (Sekunden), Farbe und wofür. */
export type FlaggedPassage = { id: string; at: number; tone: "rot" | "gelb"; label: string; result: string };
/** Um eine Stelle herum wird angehört: kurz davor bis gut 20 Sekunden danach – der Satz und die Antwort darauf. */
export const PASSAGE_BEFORE = 3;
export const PASSAGE_AFTER = 22;
/** Ab diesem Anteil gilt eine Stelle als angehört (eine kleine Lücke beim Hineinspringen zählt nicht dagegen). */
export const PASSAGE_SHARE = 0.9;
/** Das Fenster einer Stelle: von 3 Sekunden davor bis 22 Sekunden danach, auf die Aufnahme begrenzt. */
export function passageWindow(at: number, duration?: number | null): HeardRange {
  const end = duration && duration > 0 ? duration : Number.POSITIVE_INFINITY; const from = Math.max(0, Math.min(at, end) - PASSAGE_BEFORE);
  return [from, Math.max(from, Math.min(end, at + PASSAGE_AFTER))];
}
/** Ist die Stelle angehört? Mindestens 90 % ihres Fensters sind gelaufen. */
export function passageHeard(ranges: ReadonlyArray<readonly [number, number]>, at: number, duration?: number | null): boolean {
  const [from, to] = passageWindow(at, duration); const length = to - from; if (length <= 0) return true;
  const covered = ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);
  return covered >= length * PASSAGE_SHARE - 0.05;
}
/**
 * Die roten und orangen Stellen eines Gesprächs: entscheidende Prüffragen (nicht „nur Info“) mit Nein (rot) oder unklar (orange) und Kriterien unter
 * 7 von 10 Punkten (unter 4 rot, sonst orange) – so färbt sie auch der Balken des Abspielers. Nur mit einer Zeit in der Aufnahme; gleiche Zeiten zählen einmal.
 */
export function flaggedPassages(input: { questions: ReadonlyArray<{ key: string; label: string; rule?: string | null }>; answers: Record<string, { answer: string; note?: string | null }> | null | undefined; criteria: ReadonlyArray<{ key: string; label: string }>; scores: ReadonlyArray<{ key: string; score: number | null }>; marks: Record<string, number> | null | undefined }): FlaggedPassage[] {
  const marks = input.marks ?? {}; const out: FlaggedPassage[] = []; const seen = new Set<number>();
  const add = (passage: FlaggedPassage) => { const second = Math.round(passage.at); if (seen.has(second)) return; seen.add(second); out.push(passage); };
  for (const question of input.questions) {
    const rule = question.rule ?? "info"; const given = input.answers?.[question.key]; const at = marks[`q:${question.key}`];
    if (rule === "info" || !given || given.answer === "ja" || /^Entfällt/i.test(given.note ?? "") || typeof at !== "number" || !Number.isFinite(at)) continue;
    add({ id: `q:${question.key}`, at, tone: given.answer === "nein" ? "rot" : "gelb", label: question.label, result: given.answer === "nein" ? "Nein" : "Unklar" });
  }
  for (const criterion of input.criteria) {
    const score = input.scores.find((item) => item.key === criterion.key)?.score; const at = marks[`c:${criterion.key}`];
    if (typeof score !== "number" || score >= 7 || typeof at !== "number" || !Number.isFinite(at)) continue;
    add({ id: `c:${criterion.key}`, at, tone: score < 4 ? "rot" : "gelb", label: criterion.label, result: `${score} von 10 Punkten` });
  }
  return out.sort((a, b) => a.at - b.at);
}
/**
 * Was angehört werden muss, bevor jemand (nicht Inhaber/Admin, ohne „darf vorspulen“) entscheidet:
 * - „voll“: die ganze Aufnahme (Stufe 1, außerhalb der Einarbeitung – und in Stufe 2, wenn die KI nicht grün sagt, das Gespräch aber keine Zeiten hat).
 * - „stellen“: nur die roten und orangen Stellen (Stufe 2).
 * - „keine“: Stufe 2 und die KI sagt grün, nichts ist rot oder orange – z. B. ein grünes Gespräch, das schon vor dem Umschalten wartete.
 */
export type ListenNeed = { kind: "voll" } | { kind: "stellen"; passages: FlaggedPassage[] } | { kind: "keine" };
export const FULL_LISTEN: ListenNeed = { kind: "voll" };
export function listenNeedOf(level: TrainingLevel, passages: FlaggedPassage[], aiChoice: CallChoice | null | undefined): ListenNeed {
  if (level !== 2) return FULL_LISTEN;
  if (passages.length) return { kind: "stellen", passages };
  return aiChoice === "freigegeben" ? { kind: "keine" } : FULL_LISTEN;
}
/** Ist genug angehört, um zu entscheiden? */
export function listenNeedMet(need: ListenNeed | null | undefined, ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined): boolean {
  if (!need || need.kind === "voll") return isHeard(ranges, duration);
  if (need.kind === "keine") return true;
  return need.passages.every((passage) => passageHeard(ranges, passage.at, duration));
}
/** Wie viele der roten und orangen Stellen schon angehört sind. */
export function passagesDone(need: ListenNeed | null | undefined, ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined): number {
  return need?.kind === "stellen" ? need.passages.filter((passage) => passageHeard(ranges, passage.at, duration)).length : 0;
}
/** Zählt das Gespräch für die Erfolge („Angehört ✓“)? Nur, wenn wirklich etwas angehört werden musste und es geschafft ist. */
export const listenCounts = (need: ListenNeed | null | undefined, ranges: ReadonlyArray<readonly [number, number]>, duration: number | null | undefined) => need?.kind !== "keine" && listenNeedMet(need, ranges, duration);
/** v493: Was noch fehlt, bevor jemand entscheidet – ganz anhören (wie seit v413) oder in Stufe 2 die roten und orangen Stellen. */
export function listenMissingText(need: ListenNeed | null | undefined, what: string): string {
  if (need?.kind === "stellen") return `Bitte erst die roten und orangen Stellen anhören (${need.passages.length === 1 ? "eine Stelle" : `${need.passages.length} Stellen`}). Danach kannst du ${what}.`;
  return `Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du ${what}.`;
}
