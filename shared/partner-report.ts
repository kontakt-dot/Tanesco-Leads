/**
 * Statistik „Integrationen“ – was aus den gelieferten Leads beim Partner wurde.
 *
 * Zwei Mengen je Partnerkonto: unsere Zustellungen (ein Push eines Leads an das Konto) und die Transaktionen des Partners
 * (sein Datensatz zum Lead: Status, Provision, Zeitpunkte). Daraus entstehen je Konto acht Kennzahlen in zwei Blöcken
 * („Zustellung“ und „Bewertung durch den Partner“ – seit v406 in einfachen Worten „Was wir an … geschickt haben“ und „Was … daraus
 * gemacht hat“), eine Zeile je Käufer und bis zu sechs Bereiche zum Aufklappen.
 *
 * Die Zeitbasis legt fest, welches Datum im Zeitraum liegen muss – und damit, welche Zustellungen überhaupt zählen:
 *  - Zustelldatum: alle Zustellungen · Transaktionsdatum: nur die mit Transaktion · Bearbeitungsdatum: nur entschiedene · Auszahlungsdatum: nur ausgezahlte.
 * Maßgeblich ist immer der Stand der Transaktion von heute. Bewusst ohne Datenbank: Server, Vorschau und Tests rechnen gleich.
 *
 * Seit v383 braucht es kein Partnerkonto mehr, damit ein Käufer erscheint: Jeder Käufer mit eigener Schnittstelle bekommt von selbst
 * eine Karte (geliefert, PrePing abgelehnt, angenommen). Die Rückmeldung des Partners – und damit der zweite Block – kommt dazu,
 * sobald sie beim Käufer eingerichtet ist (`assembleReport`).
 *
 * Seit v481 (Frage vom 10.12.: „Vergleich das mal – stimmt das? … WattFox stimmt, Aroundhome nicht, oder? Korrigier das“) zählen die Karten aus den
 * Auslieferungen – genau wie das Dashboard (Auslieferungsverteilung): je Versuch eine Zeile, dieselbe Zuordnung zum Kunden, dieselbe Sparte (die des
 * Leads), dieselbe Zeit. Absagen stehen getrennt als Dublette und Abgelehnt, „Angenommen“ heißt wie im Dashboard „Ausgeliefert“. Bis v480 kamen die
 * Zahlen aus dem Protokoll der Schnittstelle (je Lead die letzte Übergabe) – dort zählte auch ein Lead mit, der in keiner Auslieferung mehr steht
 * (zum Beispiel nach dem Löschen einer Auslieferung). So eine Übergabe zählt jetzt nicht mehr; die Karte nennt sie in einem Hinweis (`outside`).
 */
import { isWattfoxTemplate } from "./wattfox";
import { refusalSettled } from "./api-errors"; // v509

export type ReportBasis = "delivery" | "transaction" | "processed" | "paid";
export const REPORT_BASES: Array<{ key: ReportBasis; label: string; note: string }> = [
  { key: "delivery", label: "Zustelldatum", note: "" },
  { key: "transaction", label: "Transaktionsdatum", note: "Gezählt werden nur Leads, zu denen der Partner im Zeitraum eine Transaktion angelegt hat. Abgelehnte und Leads ohne Rückmeldung fehlen deshalb." },
  { key: "processed", label: "Bearbeitungsdatum", note: "Gezählt werden nur Leads, die der Partner im Zeitraum entschieden hat (validiert oder storniert). Offene fehlen deshalb." },
  { key: "paid", label: "Auszahlungsdatum (Gutschrift)", note: "Gezählt werden nur Leads, die der Partner im Zeitraum ausgezahlt hat. Mit dem Tag einer Gutschrift als Zeitraum ergibt das deren Inhalt." },
];
/** Wie der Status zurückkommt: „pull“ = wir rufen ab · „push“ = der Partner ruft uns auf · „none“ = noch kein Rückkanal */
export type PartnerMode = "pull" | "push" | "none";
export type PartnerProvider = "aroundhome" | "wattfox" | "leadnodes" | "enpal" | "gohighlevel" | "api";
export const PARTNER_PROVIDERS: Array<{ key: PartnerProvider; name: string; mode: PartnerMode; about: string }> = [
  { key: "aroundhome", name: "Aroundhome", mode: "pull", about: "Wir rufen die Transaktionen aus dem Partnerbereich von Aroundhome ab (Daten-API: Publisher-ID und Zugangstoken – oder der Link aus der Daten-API)." },
  { key: "wattfox", name: "WattFox", mode: "push", about: "WattFox ruft bei jeder Statusänderung unsere Adresse auf (Webhook im WattFox-Partnerportal). Es gibt nichts abzurufen." },
  { key: "leadnodes", name: "Leadnodes", mode: "none", about: "Abruf per API-Token des Leadnodes-Kontos – die Anbindung folgt, sobald die Beschreibung der Schnittstelle vorliegt." },
  { key: "enpal", name: "Enpal", mode: "none", about: "Die Anbindung folgt, sobald Enpal einen Zugang zum Partner-Portal bereitstellt." },
  { key: "gohighlevel", name: "GoHighLevel", mode: "none", about: "Status aus der Pipeline eines GoHighLevel-Kontos – die Anbindung folgt." },
  // „api“ (seit v383): ein Käufer mit eigener Schnittstelle, dessen Partner wir nicht kennen – es gibt keine Rückmeldung zum Lead
  { key: "api", name: "Eigene Schnittstelle", mode: "none", about: "Der Käufer bekommt die Leads über seine eigene Schnittstelle. Eine Rückmeldung zum Lead gibt es nicht – die Statistik zeigt, was gesendet, nicht genommen und ausgeliefert wurde." },
];
export const providerName = (provider: string): string => PARTNER_PROVIDERS.find((item) => item.key === provider)?.name ?? provider;
export const providerMode = (provider: string): PartnerMode => PARTNER_PROVIDERS.find((item) => item.key === provider)?.mode ?? "none";

/** Wege der Rückmeldung, die sich beim Käufer einrichten lassen (seit v383, Benutzer → Käufer → Reiter „Integration“). */
export type FeedbackKind = "wattfox" | "aroundhome" | "plattform";
export const FEEDBACK_KINDS: Array<{ key: FeedbackKind; title: string; text: string; action: string; next: string }> = [
  { key: "wattfox", title: "WattFox", text: "WattFox ruft unsere Adresse auf, sobald sich bei einem Lead etwas ändert.", action: "Adresse für WattFox erzeugen", next: "Du bekommst eine Adresse, die du im WattFox-Partnerportal unter Integrationen → Webhooks als Tracking-URL einer Ziel-Konfiguration einträgst – die Schritte stehen im Dashboard unter „Plattformen“ auf der Karte von WattFox." },
  { key: "aroundhome", title: "Aroundhome", text: "Wir rufen den Stand der Leads bei Aroundhome ab – alle 15 Minuten.", action: "Zugang speichern", next: "Danach gleicht die Software von selbst ab – alle 15 Minuten, die letzten 180 Tage." },
  { key: "plattform", title: "Leadnodes, Enpal oder GoHighLevel", text: "Der Zugang wird hinterlegt. Die Rückmeldung selbst folgt, sobald die Anbindung fertig ist.", action: "Zugang speichern", next: "Bis dahin zeigt die Statistik gesendet, nicht genommen und ausgeliefert." },
];
/** Der Weg der Rückmeldung zu einem Partner – „Eigene Schnittstelle“ und Unbekanntes haben keinen. */
export const feedbackKind = (provider: string | null | undefined): FeedbackKind | null => (provider === "wattfox" || provider === "aroundhome" ? provider : provider === "leadnodes" || provider === "enpal" || provider === "gohighlevel" ? "plattform" : null);

export type ReportAccount = {
  id: number; provider: string; label: string | null; buyerName: string | null; mode: PartnerMode; hasAccess: boolean; lastSyncAt: Date | string | null; lastSyncNote: string | null;
  /** Kontingent (seit v378): so viele angenommene Leads je Tag, Woche oder Monat – leer = keins */ quotaAmount?: number | null; quotaPeriod?: QuotaPeriod | null;
  /** seit v407: mehrere Kontingente, jedes mit eigenen Sparten (leer = alle Sparten). Fehlt die Liste, gilt das eine Kontingent von oben. */ quotas?: QuotaRule[] | null;
  /** seit v383: der Käufer, über den geliefert wird – mit der Nummer seines Benutzer-Eintrags für den Link „Beim Käufer einrichten“ */ buyerUserId?: number | null; membershipId?: number | null;
  /** seit v383: Karte ohne gespeichertes Konto – der Käufer hat eine Schnittstelle, mehr ist nicht eingerichtet. Ihre Nummer ist die negative Nummer des Käufers. */ virtual?: boolean;
};
/**
 * Eine Zustellung: ein Lead an ein Konto. `pending` = noch kein Ergebnis. Seit v481 eine Zeile je Versuch aus den Auslieferungen (wie im Dashboard);
 * `duplicate`: die Absage war eine Dublette (der Käufer hatte den Kontakt schon) – sonst „Abgelehnt“. `key`: eindeutig je Versuch (Liste der Leads).
 */
export type ReportDelivery = { accountId: number; leadId: number; buyerName: string; categoryId: number | null; deliveredAt: Date | string; result: "accepted" | "rejected" | "pending"; /** v481 */ duplicate?: boolean; /** v481 */ key?: string; /** v509: die Absage ist unter „API-Fehler“ erledigt (abgehakt oder Lead nicht mehr offen) – zählt nicht bei „Abgelehnt“ */ settled?: boolean };
/** v481: eine Übergabe an die Schnittstelle eines Käufers, zu der es keine Auslieferung gibt (zum Beispiel nach dem Löschen einer Auslieferung) – zählt nicht, steht im Hinweis der Karte. */
export type ReportOutside = { accountId: number; leadId: number; categoryId: number | null; at: Date | string; result: "accepted" | "rejected" | "pending" };
export type ReportTransaction = {
  id: number; accountId: number; leadId: number | null; status: "open" | "confirmed" | "cancelled";
  transactionAt: Date | string | null; processedAt: Date | string | null; paidAt: Date | string | null; commission: number;
  campaignId: string | null; campaignName: string | null; partnerCategory: string | null; subId: string | null; cancelReason: string | null;
};
export type ReportLead = { id: number; publicId: string; name: string; city: string | null; categoryId: number | null };
export type ReportFilter = { from: Date; until: Date; basis: ReportBasis; categoryId?: number | null; /** v400: mehrere Sparten aus der Leiste des Dashboards – Vorrang vor categoryId */ categoryIds?: number[] | null };
/** Passt die Sparte zum Filter? Mehrere gewählt (categoryIds) oder eine (categoryId) – sonst alle. */
const inReportCategories = (categoryId: number | null, filter: ReportFilter): boolean => (filter.categoryIds?.length ? categoryId !== null && filter.categoryIds.includes(categoryId) : !filter.categoryId || categoryId === filter.categoryId);

export type ContactStatus = "rejected" | "duplicate" | "none" | "open" | "confirmed" | "paid" | "cancelled" | "pending";
export const CONTACT_STATUS: Record<ContactStatus, { label: string; tone: "good" | "bad" | "calm" }> = {
  // v481: Absagen wie im Dashboard getrennt – „Dublette“ (hatte der Käufer schon) und „Abgelehnt“ (anderer Grund); bis v480 beides „Vorab abgelehnt“
  rejected: { label: "Abgelehnt", tone: "bad" }, duplicate: { label: "Dublette", tone: "calm" }, none: { label: "Ohne Rückmeldung", tone: "calm" }, open: { label: "Offen", tone: "calm" },
  // v406: dieselben Wörter wie auf der Karte – „Anerkannt“ (nicht „Bestätigt“), „Noch ohne Antwort“ (nicht „Ausstehend“)
  // v559 (Wunsch vom 26.12., 16:17: „benutze nur das Wort validiert – ersetze anerkannt durch validiert“)
  confirmed: { label: "Validiert", tone: "good" }, paid: { label: "Ausgezahlt", tone: "good" }, cancelled: { label: "Storniert", tone: "bad" }, pending: { label: "Noch ohne Antwort", tone: "calm" },
};
/**
 * v559: „Nur validiert“ = alle validierten Leads, auch die schon ausgezahlten – genau die Zahl der Kachel „Validiert“ und das Geld in „Umsatz aus Plattformen“.
 * Die validierten, noch nicht ausgezahlten stehen unter „Validiert, nicht ausgezahlt“.
 */
export type ContactFilter = "all" | ContactStatus | "validated";
export const contactMatches = (status: ContactStatus, wanted: ContactFilter | null | undefined): boolean => !wanted || wanted === "all" || (wanted === "validated" ? status === "confirmed" || status === "paid" : status === wanted);
export const CONTACT_FILTERS: Array<{ key: ContactFilter; label: string }> = [
  { key: "all", label: "Alle" }, { key: "validated", label: "Nur validiert" }, { key: "confirmed", label: "Validiert, nicht ausgezahlt" }, { key: "paid", label: "Nur ausgezahlt" }, { key: "cancelled", label: "Nur storniert" },
  { key: "open", label: "Nur offen" }, { key: "none", label: "Ohne Rückmeldung" }, { key: "duplicate", label: "Nur Dubletten" }, { key: "rejected", label: "Nur abgelehnt" },
];

export type ReportCounts = {
  /** gesendet (je Versuch) · nicht genommen (Dublette + Abgelehnt) · davon Dubletten (v481) · ausgeliefert · noch ohne Ergebnis */
  delivered: number; rejected: number; duplicates: number; accepted: number; pending: number;
  open: number; confirmed: number; paid: number; cancelled: number;
  /** Bewertet = Offen + Anerkannt + Storniert · Ohne Rückmeldung = Angenommen − Bewertet */
  rated: number; silent: number; commission: number;
};
export type ReportBuyerRow = ReportCounts & { buyerName: string };
export type ReportCard = {
  /** v437: gesetzt von der Abfrage „partnerReport“ – Käufer ist eine Plattform oder ein Firmenkunde (dieselbe Erkennung wie das Feld „Kunden“) */
  side?: "plattform" | "firma";
  account: ReportAccount; title: string; counts: ReportCounts;
  /** Kontingent des laufenden Tages, der laufenden Woche oder des laufenden Monats – unabhängig vom Zeitraum und von der Sparte der Seite (seit v407 das erste der Liste) */
  quota: ReportQuota | null;
  /** seit v407: alle Kontingente der Karte – jedes mit seinen Sparten */
  quotas: ReportQuota[];
  /* v502 (Wunsch vom 13.12., 22:12: „Es soll nur noch das getrackt werden bei Plattformen, was tatsächlich über unsere Plattform rausgeht“): keine Zahlen
     mehr zu Meldungen ohne unseren Lead – „Bestellungen ohne Lead bei uns“ (WattFox) und „Direkt bei … eingeliefert“ (z. B. Haustür bei Aroundhome) samt
     ihrer Provision sind weg (bis v501: `unmatched`, `unmatchedCommission`, `direct`). */
  /** v481: Leads, die über die Schnittstelle an den Käufer gingen, aber in keiner Auslieferung stehen – sie zählen nicht (wie im Dashboard). Höchstens 20 Nummern. */
  outside: { count: number; leadIds: number[] };
  /** v481: Nummer und Name dieser Leads – setzt die Abfrage (Server bzw. Vorschau) */
  outsideLeads?: Array<{ publicId: string; name: string }>;
  buyers: ReportBuyerRow[];
  categories: Array<{ name: string; accepted: number; confirmed: number; cancelled: number; open: number; commission: number }>;
  campaigns: Array<{ name: string; confirmed: number; paid: number; commission: number }>;
  cancelReasons: Array<{ reason: string; count: number }>;
};

const time = (value: Date | string | null | undefined): number => (value ? (value instanceof Date ? value : new Date(value)).getTime() : NaN);
const inRange = (value: Date | string | null | undefined, filter: ReportFilter): boolean => { const at = time(value); return Number.isFinite(at) && at >= filter.from.getTime() && at <= filter.until.getTime(); };
const blank = (): ReportCounts => ({ delivered: 0, rejected: 0, duplicates: 0, accepted: 0, pending: 0, open: 0, confirmed: 0, paid: 0, cancelled: 0, rated: 0, silent: 0, commission: 0 });
const cents = (value: number) => Math.round(value * 100) / 100;

/** Zählt die Zustellung in der gewählten Zeitbasis? */
function counts(delivery: ReportDelivery, tx: ReportTransaction | undefined, filter: ReportFilter): boolean {
  if (!inReportCategories(delivery.categoryId, filter)) return false;
  if (filter.basis === "delivery") return inRange(delivery.deliveredAt, filter);
  if (!tx) return false;
  if (filter.basis === "transaction") return inRange(tx.transactionAt, filter);
  if (filter.basis === "processed") return tx.status !== "open" && inRange(tx.processedAt, filter);
  return tx.status === "confirmed" && inRange(tx.paidAt, filter);
}
/** Status eines Kontakts: Ergebnis der Zustellung, dann der Stand beim Partner. */
export function contactStatus(delivery: Pick<ReportDelivery, "result" | "duplicate">, tx: Pick<ReportTransaction, "status" | "paidAt"> | undefined): ContactStatus {
  if (delivery.result === "rejected") return delivery.duplicate ? "duplicate" : "rejected"; if (delivery.result === "pending") return "pending"; if (!tx) return "none";
  return tx.status === "open" ? "open" : tx.status === "cancelled" ? "cancelled" : tx.paidAt ? "paid" : "confirmed";
}
function add(target: ReportCounts, delivery: ReportDelivery, tx: ReportTransaction | undefined) {
  target.delivered += 1;
  if (delivery.result === "rejected") { target.rejected += 1; if (delivery.duplicate) target.duplicates += 1; return; }
  if (delivery.result === "pending") { target.pending += 1; return; }
  target.accepted += 1; if (!tx) return;
  if (tx.status === "open") target.open += 1;
  else if (tx.status === "cancelled") target.cancelled += 1;
  else { target.confirmed += 1; if (tx.paidAt) target.paid += 1; target.commission += tx.commission; }
}
/**
 * v493 (Frage vom 11.12.: „Hier steht, dass wir 84 Leads abgelehnt haben, aber bei API-Fehler steht 26 – wo ist der Bruch?“): je Konto, Kunde und Lead zählt eine
 * Absage nur einmal – die letzte im Zeitraum – und gar nicht, wenn der Lead bei diesem Kunden im Zeitraum doch noch ankam (angenommen oder angeboten).
 * Dieselbe Regel wie die Auslieferungsverteilung (server/statistics.ts) und „API-Fehler“. Bis v492 zählte jeder Versuch.
 */
export function supersededRefusals(deliveries: ReportDelivery[], inWindow: (delivery: ReportDelivery) => boolean): Set<ReportDelivery> {
  const keyOf = (row: ReportDelivery) => `${row.accountId}|${(row.buyerName ?? "").replace(/\s+/g, " ").trim().toLowerCase()}|${row.leadId}`;
  const arrived = new Set<string>(); const last = new Map<string, ReportDelivery>();
  for (const row of deliveries) {
    if (!inWindow(row)) continue; const key = keyOf(row);
    if (row.result !== "rejected") { arrived.add(key); continue; }
    const before = last.get(key); if (!before || time(before.deliveredAt) <= time(row.deliveredAt)) last.set(key, row);
  }
  // v506 (Wunsch vom 14.12.: „die Zahl bei Abgelehnt soll runtergehen, wenn wir korrigieren und ausliefern“): wie im Dashboard zählt eine Absage (keine Dublette)
  // auch dann nicht, wenn der Lead danach doch noch ankam – bei einem anderen Kunden oder erst nach dem Zeitraum. v509: auch nicht, wenn sie unter
  // „API-Fehler“ erledigt ist (`settled`: abgehakt oder Lead nicht mehr offen)
  const arrivedLast = new Map<number, number>();
  for (const row of deliveries) if (row.result !== "rejected") { const at = time(row.deliveredAt); if ((arrivedLast.get(row.leadId) ?? Number.NEGATIVE_INFINITY) < at) arrivedLast.set(row.leadId, at); }
  const skip = new Set<ReportDelivery>();
  for (const row of deliveries) if (row.result === "rejected" && inWindow(row)) { const key = keyOf(row); if (arrived.has(key) || last.get(key) !== row || (!row.duplicate && ((arrivedLast.get(row.leadId) ?? Number.NEGATIVE_INFINITY) >= time(row.deliveredAt) || row.settled === true))) skip.add(row); }
  return skip;
}
const finish = (target: ReportCounts): ReportCounts => ({ ...target, rated: target.open + target.confirmed + target.cancelled, silent: Math.max(0, target.accepted - (target.open + target.confirmed + target.cancelled)), commission: cents(target.commission) });

/**
 * Die Zuordnung Transaktion ↔ Zustellung: über den Lead im selben Konto. Je Lead und Konto gilt die neueste Transaktion.
 * v502: Transaktionen ohne Zustellung von uns (kein Lead oder ein Lead, den wir diesem Konto nie geschickt haben) zählen nirgends mehr.
 */
function link(deliveries: ReportDelivery[], transactions: ReportTransaction[]) {
  const key = (accountId: number, leadId: number) => `${accountId}:${leadId}`;
  const deliveryKeys = new Set(deliveries.map((row) => key(row.accountId, row.leadId)));
  const byDelivery = new Map<string, ReportTransaction>();
  for (const tx of transactions) {
    if (tx.leadId === null || !deliveryKeys.has(key(tx.accountId, tx.leadId))) continue;
    const at = key(tx.accountId, tx.leadId); const known = byDelivery.get(at);
    if (!known || (time(tx.transactionAt) || 0) >= (time(known.transactionAt) || 0)) byDelivery.set(at, tx);
  }
  return { txOf: (delivery: ReportDelivery) => byDelivery.get(key(delivery.accountId, delivery.leadId)) };
}

/* ------------------------------------------------------------------ Kontingent (seit v378) */

/**
 * Kontingent je Partnerkonto: „900 Leads je Woche“. Gezählt wird der laufende Zeitraum (heute · Montag bis Sonntag · Kalendermonat, deutsche Zeit).
 * Auf das Kontingent zählt nur, was der Partner ANGENOMMEN hat. Was er beim Senden ablehnt, weil er den Kontakt schon hat („PrePing abgelehnt“),
 * zählt nicht – genau so viele müssen nachgeschoben werden:  noch nachschieben = Kontingent − angenommen.
 */
export type QuotaPeriod = "day" | "week" | "month";
export const QUOTA_PERIODS: Array<{ key: QuotaPeriod; label: string; now: string; until: string; each: string }> = [
  { key: "week", label: "je Woche", now: "diese Woche", until: "bis Sonntag", each: "in jeder Woche" },
  { key: "day", label: "je Tag", now: "heute", until: "heute", each: "an jedem Tag" },
  { key: "month", label: "je Monat", now: "diesen Monat", until: "bis Monatsende", each: "in jedem Monat" },
];
export const quotaPeriod = (key: string | null | undefined) => QUOTA_PERIODS.find((item) => item.key === key) ?? QUOTA_PERIODS[0];
export type ReportQuota = {
  amount: number; period: QuotaPeriod;
  /** seit v407: nur Leads dieser Sparten (unsere Lead-Kategorien) – leer = alle Sparten */
  categoryIds: number[] | null;
  /** der laufende Zeitraum, beide Tage eingeschlossen (JJJJ-MM-TT) */
  from: string; to: string;
  /** an den Partner geschickt · davon beim Senden nicht genommen · angenommen (ausgeliefert) · noch ohne Ergebnis */
  sent: number; rejected: number; accepted: number; pending: number;
  /** v481: davon Dubletten (hatte der Partner schon) – der Rest von `rejected` hat er aus einem anderen Grund abgelehnt. Fehlt die Angabe, ist es nicht bekannt. */
  duplicates?: number;
  /** noch nachschieben = Kontingent − angenommen (nie unter 0) · darüber hinaus angenommen */
  open: number; over: number;
  /** Tage, die im Zeitraum noch bleiben (heute eingeschlossen) – und wie viele Leads je Tag dafür reichen (aufgerundet) */
  daysLeft: number; perDay: number;
  /** v550: so viele Leads warten gerade auf dieses Kontingent (gehen von selbst raus, sobald Platz ist) – setzt die Abfrage „partnerReport“ */
  waiting?: number;
};
/** v550: Wartende Leads an die Kontingente der Karten hängen – je Karte und Kontingent (Kategorie im Kontingent bzw. alle Kategorien) */
export function withWaiting<T extends { account: { id: number }; quota: ReportQuota | null; quotas: ReportQuota[] }>(cards: T[], waiting: Array<{ accountId: number; categoryId: number }>): T[] {
  const of = (accountId: number, quota: ReportQuota) => waiting.filter((row) => row.accountId === accountId && (!quota.categoryIds || quota.categoryIds.includes(row.categoryId))).length;
  return cards.map((card) => {
    if (!card.quotas.length && !card.quota) return card;
    // nur wenn welche warten – sonst bleibt das Kontingent, wie es war
    const add = (quota: ReportQuota): ReportQuota => { const waiting = of(card.account.id, quota); return waiting ? { ...quota, waiting } : quota; };
    return { ...card, quotas: card.quotas.map(add), quota: card.quota ? add(card.quota) : null };
  });
}
/** Der laufende Zeitraum eines Kontingents: heute, die Woche von Montag bis Sonntag oder der Kalendermonat. */
export function quotaWindow(period: QuotaPeriod, today: string): { from: string; to: string } {
  return quickRange(period === "day" ? "today" : period === "month" ? "month" : "week", today);
}
export function buildQuota(input: { accountId: number; amount: number | null | undefined; period: QuotaPeriod | null | undefined; /** seit v407 */ categoryIds?: number[] | null; deliveries: ReportDelivery[]; today: string }): ReportQuota | null {
  const amount = Math.floor(Number(input.amount) || 0); if (amount <= 0) return null;
  const period = quotaPeriod(input.period).key; const window = quotaWindow(period, input.today);
  const from = berlinBound(window.from).getTime(); const until = berlinBound(window.to, true).getTime();
  const categoryIds = input.categoryIds?.length ? Array.from(new Set(input.categoryIds)).sort((a, b) => a - b) : null; const only = categoryIds ? new Set(categoryIds) : null;
  let sent = 0; let rejected = 0; let duplicates = 0; let known = true; let accepted = 0; let pending = 0;
  const inQuota = (delivery: ReportDelivery) => { const at = time(delivery.deliveredAt); return delivery.accountId === input.accountId && at >= from && at <= until && !(only && (delivery.categoryId === null || !only.has(delivery.categoryId))); };
  const skip = supersededRefusals(input.deliveries, inQuota); // v493: je Lead eine Absage
  for (const delivery of input.deliveries) {
    if (!inQuota(delivery) || skip.has(delivery)) continue; // v407: nur die Sparten des Kontingents
    sent += 1; if (delivery.result === "rejected") { rejected += 1; if (delivery.duplicate) duplicates += 1; else if (delivery.duplicate === undefined) known = false; } else if (delivery.result === "pending") pending += 1; else accepted += 1;
  }
  const open = Math.max(0, amount - accepted); const daysLeft = Math.max(1, Math.round((Date.UTC(...dayParts(window.to)) - Date.UTC(...dayParts(input.today))) / 86_400_000) + 1);
  return { amount, period, categoryIds, from: window.from, to: window.to, sent, rejected, ...(known ? { duplicates } : {}), accepted, pending, open, over: Math.max(0, accepted - amount), daysLeft, perDay: open ? Math.ceil(open / daysLeft) : 0 };
}

/**
 * Kontingente je Karte (seit v407): mehrere, jedes mit Menge, Zeitraum und Sparten – „30 Leads je Woche Photovoltaik, 10 je Woche Wärmepumpe“.
 * Leere Sparten = alle Sparten. Höchstens zehn je Karte. Überschneiden sich die Sparten zweier Kontingente, zählt ein Lead in beiden.
 */
export type QuotaRule = { amount: number; period: QuotaPeriod; categoryIds: number[] | null };
export const MAX_QUOTAS = 10;
/** Eine Liste aus der Datenbank oder vom Browser aufräumen: ohne Menge fällt ein Eintrag weg; Sparten ohne Doppelte, aufsteigend; leer = alle. */
export function cleanQuotaRules(list: unknown): QuotaRule[] {
  if (!Array.isArray(list)) return [];
  const out: QuotaRule[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue; const row = item as Record<string, unknown>;
    const amount = Math.floor(Number(row.amount) || 0); if (amount <= 0) continue;
    const ids = Array.isArray(row.categoryIds) ? Array.from(new Set(row.categoryIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))).sort((a, b) => a - b) : [];
    out.push({ amount: Math.min(amount, 1_000_000), period: quotaPeriod(typeof row.period === "string" ? row.period : null).key, categoryIds: ids.length ? ids : null });
    if (out.length >= MAX_QUOTAS) break;
  }
  return out;
}
/** Die Kontingente eines Kontos: die Liste (seit v407) – sonst das eine Kontingent von früher (Menge und Zeitraum, alle Sparten). */
export function readQuotaRules(account: { quotas?: unknown; quotaAmount?: number | null; quotaPeriod?: string | null }): QuotaRule[] {
  if (Array.isArray(account.quotas)) return cleanQuotaRules(account.quotas);
  const amount = Math.floor(Number(account.quotaAmount) || 0);
  return amount > 0 ? [{ amount, period: quotaPeriod(account.quotaPeriod).key, categoryIds: null }] : [];
}
const dayParts = (day: string): [number, number, number] => { const [y, m, d] = day.split("-").map(Number); return [y, m - 1, d]; };
/** Der Satz zur Karte: was noch fehlt – in den Worten des Nutzers („noch nachschieben“). `who` (seit v407): der Partner beim Namen. */
export function quotaSentence(quota: ReportQuota, who = "der Partner"): string {
  const word = quotaPeriod(quota.period); const leads = (count: number) => `${count.toLocaleString("de-DE")} ${count === 1 ? "Lead" : "Leads"}`;
  if (!quota.open) return quota.over ? `Kontingent erfüllt – ${leads(quota.over)} mehr ausgeliefert als bestellt.` : `Kontingent erfüllt: ${quota.accepted.toLocaleString("de-DE")} von ${quota.amount.toLocaleString("de-DE")} ausgeliefert.`;
  // v512 (Wunsch vom 14.12.: „dieses 52 am Tag bis Sonntag verwirrt mich – mach das raus“): kein Tempo mehr im Satz („Das sind … am Tag bis Sonntag“)
  // v481: „hatte … schon“ stimmt nur für Dubletten – eine andere Absage heißt „abgelehnt“ (bis v480 stand für jede Absage „hatte … schon“)
  const counted = quota.rejected === 1 ? "er zählt" : "sie zählen";
  const dups = quota.duplicates; const refused = dups === undefined ? 0 : Math.max(0, quota.rejected - dups);
  const parts = dups === undefined ? (quota.rejected ? [`${leads(quota.rejected)} hat ${who} nicht genommen`] : []) : [dups ? `${leads(dups)} hatte ${who} schon (Dublette)` : "", refused ? `${leads(refused)} hat ${who} abgelehnt` : ""].filter(Boolean);
  const why = parts.length ? ` ${parts.join(", ")} – ${counted} nicht.` : "";
  return `Du musst ${word.now} noch ${leads(quota.open)} nachschieben.${why}`;
}

/* ------------------------------------------------------------------ Karten zusammenstellen (seit v383 auch je Käufer) */

/** Was die Statistik aus der Datenbank braucht – roh, noch ohne Rechnung. */
export type RawAccount = { id: number; provider: string; label: string | null; buyerUserId: number | null; hasAccess: boolean; lastSyncAt: Date | string | null; lastSyncNote: string | null; quotaAmount?: number | null; quotaPeriod?: QuotaPeriod | null; /** v407: Liste aus der Spalte „quotas“ (JSON) */ quotas?: unknown };
export type RawEndpoint = { id: number; url: string; bodyTemplate: string | null; enabled: boolean; buyerUserId: number | null; membershipId: number | null; buyerName: string | null };
export type RawEvent = { id: number; endpointId: number | null; leadId: number | null; categoryId: number | null; eventType: string; occurredAt: Date | string };
export type RawBuyer = { userId: number; membershipId: number | null; name: string | null };
/**
 * v481: eine Auslieferung (Tabelle der Lieferungen) – dieselben Angaben, aus denen das Dashboard die Auslieferungsverteilung rechnet.
 * `categoryId` ist die Sparte des Leads (wie im Dashboard), `stopBuyerUserId`/`orderBuyerUserId` der Käufer der Station bzw. der Auslieferung.
 */
export type RawDeliveryRow = { id?: number | null; leadId: number; orderId: number | null; orderBuyerName?: string | null; buyerName: string | null; categoryId: number | null; result: string; occurredAt: Date | string; skipReason?: string | null; duplicateBuyer?: string | null; stopBuyerUserId?: number | null; orderBuyerUserId?: number | null; /** v509 */ leadStatus?: string | null; dismissedAt?: string | null };
/** v481: Ergebnisse, die als „an den Käufer gesendet“ zählen (im Dashboard „Gepusht“) – und die davon angekommenen („Ausgeliefert“). */
export const SENT_DELIVERY_RESULTS: ReadonlySet<string> = new Set(["angeboten", "angenommen", "abgelehnt", "reklamiert"]);
export const SHIPPED_DELIVERY_RESULTS: ReadonlySet<string> = new Set(["angeboten", "angenommen", "reklamiert"]);
/** Eine Auslieferung ohne gewählten Käufer heißt so – dann zählt der Käufer der Lieferung. */
export const NO_BUYER_YET = "noch nicht gewählt";
const orderBuyerOf = (row: { orderId: number | null; orderBuyerName?: string | null }): string | null => { const name = row.orderId ? (row.orderBuyerName ?? "").trim() : ""; return name && name.toLowerCase() !== NO_BUYER_YET ? name : null; };
/** v481: der Kunde einer Lieferung – wie in der Auslieferungsverteilung: bei einer Auslieferung ihr Käufer, sonst der Käufer der Lieferung. */
export function deliveryCustomerName(row: { orderId: number | null; orderBuyerName?: string | null; buyerName: string | null }): string {
  return orderBuyerOf(row) ?? row.buyerName ?? "";
}
/**
 * Eine Absage, weil der Käufer den Kontakt schon hatte (Dublette) – sonst „Abgelehnt“. Dieselbe Regel im Dashboard und auf den Karten (seit v481 hier):
 * der Grund der Lieferung beginnt mit „Dublette“, oder der Lead ist bei genau diesem Käufer als Dublette vermerkt.
 */
export function isDuplicateDelivery(event: { result: string; buyerName: string | null; skipReason?: string | null; duplicateBuyer?: string | null }): boolean {
  if (event.result !== "abgelehnt") return false;
  if (event.skipReason && /^dublette\b/i.test(event.skipReason.trim())) return true;
  return Boolean(event.duplicateBuyer && event.duplicateBuyer.trim().toLowerCase() === String(event.buyerName ?? "").trim().toLowerCase());
}
const nameKey = (name: string | null | undefined): string => (name ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Den Partner an der Schnittstelle erkennen: an der Vorlage oder an der Adresse (WattFox-Vorlage, „aroundhome“ in der Adresse …) – sonst „api“. */
export function guessProvider(endpoint: { url: string; bodyTemplate: string | null }): PartnerProvider {
  const url = endpoint.url.toLowerCase();
  if (isWattfoxTemplate(endpoint.bodyTemplate) || /wattfox|photovoltaik-angebotsvergleich/.test(url)) return "wattfox";
  if (/gohighlevel|leadconnectorhq|msgsndr/.test(url)) return "gohighlevel";
  for (const key of ["aroundhome", "leadnodes", "enpal"] as const) if (url.includes(key)) return key;
  return "api";
}
/** Welche Schnittstelle gehört zu welchem Konto? Über den Käufer des Kontos – sonst erkennt ein Konto ohne Käufer „seine“ Schnittstelle am Partner. */
export function endpointAccount(endpoint: { url: string; bodyTemplate: string | null; buyerUserId: number | null }, accounts: Array<{ id: number; provider: string; buyerUserId: number | null }>): number | null {
  // der Käufer des Kontos entscheidet – ein Konto mit Rückmeldung geht dabei vor einer Zeile „api“, die nur ein Kontingent hält
  const own = endpoint.buyerUserId ? accounts.filter((account) => account.buyerUserId === endpoint.buyerUserId) : []; const byBuyer = own.find((account) => account.provider !== "api") ?? own[0]; if (byBuyer) return byBuyer.id;
  const partner = guessProvider(endpoint); if (partner === "api") return null;
  return accounts.find((account) => !account.buyerUserId && account.provider === partner)?.id ?? null;
}
/** Titel einer Karte: der Partner (mit Bezeichnung des Kontos) – bei einer eigenen Schnittstelle der Name des Käufers. */
export function reportTitle(account: Pick<ReportAccount, "provider" | "label" | "buyerName">): string {
  if (account.provider === "api") return account.buyerName?.trim() || account.label?.trim() || "Käufer";
  const name = providerName(account.provider); const label = account.label?.trim();
  return `${name}${label && label.toLowerCase() !== name.toLowerCase() ? ` (${label})` : ""}`;
}
/**
 * Konten und Zustellungen für die Statistik zusammenstellen.
 *  - Jedes gespeicherte Konto erscheint. Ein Konto „api“ (hält z. B. nur das Kontingent eines Käufers) zeigt den Partner, den seine Schnittstelle verrät.
 *  - Jeder Käufer mit Schnittstelle, zu dem es kein Konto gibt, bekommt eine Karte von selbst (`virtual`, Nummer = −Nummer des Käufers) –
 *    sobald eine seiner Schnittstellen eingeschaltet ist oder schon einmal geliefert hat.
 *  - Zustellungen: je Lead und Karte zählt die letzte Übergabe – angekommen = angenommen, abgelehnt oder storniert = abgelehnt.
 *  - v481: Mit `rows` (den Auslieferungen) zählen die Karten wie das Dashboard – je Versuch, die Karte über den Käufer der Lieferung (Station,
 *    Auslieferung oder – bei direkt gesendeten Leads – sein Name). Die Übergaben (`events`) zeigen dann nur noch, was in keiner Auslieferung steht (`outside`).
 */
export function assembleReport(input: { accounts: RawAccount[]; endpoints: RawEndpoint[]; events: RawEvent[]; buyers?: RawBuyer[]; /** v481 */ rows?: RawDeliveryRow[] }): { accounts: ReportAccount[]; deliveries: ReportDelivery[]; outside: ReportOutside[] } {
  const buyers = new Map((input.buyers ?? []).map((buyer) => [buyer.userId, buyer]));
  const ofBuyer = new Map<number, RawEndpoint[]>();
  for (const endpoint of input.endpoints) if (endpoint.buyerUserId) ofBuyer.set(endpoint.buyerUserId, [...(ofBuyer.get(endpoint.buyerUserId) ?? []), endpoint]);
  const partnerOf = (buyerUserId: number | null | undefined): PartnerProvider => (buyerUserId ? (ofBuyer.get(buyerUserId) ?? []).map(guessProvider).find((key) => key !== "api") ?? "api" : "api");
  const buyerName = (buyerUserId: number | null | undefined): string | null => (buyerUserId ? buyers.get(buyerUserId)?.name?.trim() || (ofBuyer.get(buyerUserId) ?? []).map((endpoint) => endpoint.buyerName?.trim()).find(Boolean) || null : null);
  const membershipOf = (buyerUserId: number | null | undefined): number | null => (buyerUserId ? buyers.get(buyerUserId)?.membershipId ?? (ofBuyer.get(buyerUserId) ?? []).map((endpoint) => endpoint.membershipId).find((id) => typeof id === "number") ?? null : null);
  // Schnittstelle → Karte (Konto oder Käufer ohne Konto)
  const cardOf = new Map<number, { accountId: number; buyerName: string }>(); const loose = new Set<number>();
  for (const endpoint of input.endpoints) {
    const accountId = endpointAccount(endpoint, input.accounts); const name = endpoint.buyerName?.trim() || buyerName(endpoint.buyerUserId) || "Käufer";
    if (accountId) cardOf.set(endpoint.id, { accountId, buyerName: name });
    else if (endpoint.buyerUserId) { cardOf.set(endpoint.id, { accountId: -endpoint.buyerUserId, buyerName: name }); loose.add(endpoint.buyerUserId); }
  }
  const latest = new Map<string, ReportDelivery & { at: number; eventId: number }>();
  for (const event of input.events) {
    const card = event.endpointId ? cardOf.get(event.endpointId) : undefined; if (!card || !event.leadId) continue;
    const at = time(event.occurredAt); const key = `${card.accountId}:${event.leadId}`; const known = latest.get(key);
    if (known && (known.at > at || (known.at === at && known.eventId > event.id))) continue;
    latest.set(key, { accountId: card.accountId, leadId: event.leadId, buyerName: card.buyerName, categoryId: event.categoryId ?? null, deliveredAt: event.occurredAt, result: event.eventType === "abgelehnt" || event.eventType === "storniert" ? "rejected" : "accepted", at, eventId: event.id });
  }
  const handedOver: ReportDelivery[] = Array.from(latest.values()).map(({ at: _at, eventId: _eventId, ...row }) => row);
  let deliveries = handedOver; let outside: ReportOutside[] = [];
  if (input.rows) {
    // v481: je Käufer eine Karte – sein Konto (eins mit Rückmeldung vor einer Zeile „api“), sonst die Karte seiner Schnittstelle (auch die eines Käufers ohne Konto)
    const names = new Map<string, number | null>(); // Name → Käufer (null = mehrdeutig)
    const addName = (name: string | null | undefined, userId: number | null | undefined) => { const key = nameKey(name); if (!key || !userId) return; const known = names.get(key); names.set(key, known === undefined || known === userId ? userId : null); };
    for (const buyer of input.buyers ?? []) addName(buyer.name, buyer.userId);
    for (const endpoint of input.endpoints) addName(endpoint.buyerName, endpoint.buyerUserId);
    const cardOfBuyer = new Map<number, number | null>();
    const cardFor = (buyerUserId: number): number | null => {
      if (cardOfBuyer.has(buyerUserId)) return cardOfBuyer.get(buyerUserId) ?? null;
      const own = input.accounts.filter((account) => account.buyerUserId === buyerUserId); let card = (own.find((account) => account.provider !== "api") ?? own[0])?.id ?? null;
      if (card === null) for (const endpoint of ofBuyer.get(buyerUserId) ?? []) { const known = cardOf.get(endpoint.id); if (known) { card = known.accountId; break; } }
      cardOfBuyer.set(buyerUserId, card); return card;
    };
    deliveries = [];
    for (const row of input.rows) {
      if (!SENT_DELIVERY_RESULTS.has(row.result)) continue;
      const customer = deliveryCustomerName(row); const orderBuyer = orderBuyerOf(row) !== null;
      const byId = orderBuyer ? row.orderBuyerUserId ?? null : row.stopBuyerUserId ?? row.orderBuyerUserId ?? null;
      const buyerUserId = byId ?? names.get(nameKey(customer)) ?? null; if (!buyerUserId) continue;
      const accountId = cardFor(buyerUserId); if (!accountId) continue;
      const refused = row.result === "abgelehnt"; const duplicate = refused ? isDuplicateDelivery(row) : false;
      const settled = refused && !duplicate && refusalSettled({ occurredAt: row.occurredAt, leadStatus: row.leadStatus, dismissedAt: row.dismissedAt }); // v509: wie im Dashboard
      deliveries.push({ accountId, leadId: row.leadId, buyerName: customer.trim() || buyerName(buyerUserId) || "Käufer", categoryId: row.categoryId ?? null, deliveredAt: row.occurredAt, result: refused ? "rejected" : "accepted", duplicate, ...(typeof row.id === "number" ? { key: `d${row.id}` } : {}), ...(settled ? { settled: true } : {}) });
    }
    const known = new Set(deliveries.map((row) => `${row.accountId}:${row.leadId}`));
    outside = handedOver.filter((row) => !known.has(`${row.accountId}:${row.leadId}`)).map((row) => ({ accountId: row.accountId, leadId: row.leadId, categoryId: row.categoryId, at: row.deliveredAt, result: row.result }));
  }
  const delivered = new Set(deliveries.map((row) => row.accountId));
  const accounts: ReportAccount[] = input.accounts.map((row) => {
    const provider = row.provider === "api" ? partnerOf(row.buyerUserId) : row.provider;
    return { id: row.id, provider, label: row.label, buyerName: buyerName(row.buyerUserId) ?? deliveries.find((delivery) => delivery.accountId === row.id)?.buyerName ?? null, mode: providerMode(provider), hasAccess: row.provider === "api" ? false : row.hasAccess, lastSyncAt: row.lastSyncAt, lastSyncNote: row.lastSyncNote, quotaAmount: row.quotaAmount ?? null, quotaPeriod: row.quotaPeriod ?? null, quotas: readQuotaRules(row), buyerUserId: row.buyerUserId, membershipId: membershipOf(row.buyerUserId) };
  });
  const own: ReportAccount[] = [];
  for (const buyerUserId of Array.from(loose)) {
    const endpoints = ofBuyer.get(buyerUserId) ?? []; if (!endpoints.some((endpoint) => endpoint.enabled) && !delivered.has(-buyerUserId)) continue;
    const provider = partnerOf(buyerUserId);
    own.push({ id: -buyerUserId, provider, label: null, buyerName: buyerName(buyerUserId) ?? "Käufer", mode: providerMode(provider), hasAccess: false, lastSyncAt: null, lastSyncNote: null, quotaAmount: null, quotaPeriod: null, quotas: [], buyerUserId, membershipId: membershipOf(buyerUserId), virtual: true });
  }
  own.sort((a, b) => (a.buyerName ?? "").localeCompare(b.buyerName ?? "", "de") || b.id - a.id);
  const shown = new Set([...accounts, ...own].map((account) => account.id));
  return { accounts: [...accounts, ...own], deliveries: deliveries.filter((row) => shown.has(row.accountId)), outside: outside.filter((row) => shown.has(row.accountId)) };
}

/** Eine Karte je Partnerkonto – jedes Konto erscheint, auch mit lauter Nullen. `today` (deutscher Tag) legt den laufenden Zeitraum der Kontingente fest. */
export function buildPartnerReport(input: { accounts: ReportAccount[]; deliveries: ReportDelivery[]; transactions: ReportTransaction[]; filter: ReportFilter; today?: string; /** v481: Übergaben ohne Auslieferung (nur für den Hinweis) */ outside?: ReportOutside[] }): ReportCard[] {
  const { filter } = input; const { txOf } = link(input.deliveries, input.transactions); const today = input.today ?? berlinDay(new Date());
  return input.accounts.map((account) => {
    const total = blank(); const buyers = new Map<string, ReportCounts>();
    const categories = new Map<string, { name: string; accepted: number; confirmed: number; cancelled: number; open: number; commission: number }>();
    const campaigns = new Map<string, { name: string; confirmed: number; paid: number; commission: number }>(); const reasons = new Map<string, number>();
    // v481: je Versuch eine Zeile – die Rückmeldung des Partners gehört zu einem Lead und zählt nur einmal (beim ersten ausgelieferten Versuch im Zeitraum);
    // eine Absage hat keine Rückmeldung (sonst stünde sie bei „Transaktionsdatum“ mit dem Datum der späteren Annahme)
    const used = new Set<number>(); const skip = supersededRefusals(input.deliveries, (row) => row.accountId === account.id && inReportCategories(row.categoryId, filter) && inRange(row.deliveredAt, filter)); // v493: je Lead eine Absage
    for (const delivery of input.deliveries) {
      if (delivery.accountId !== account.id || skip.has(delivery)) continue; let tx = delivery.result === "accepted" ? txOf(delivery) : undefined; if (tx && used.has(tx.id)) tx = undefined;
      if (!counts(delivery, tx, filter)) continue; if (tx) used.add(tx.id);
      add(total, delivery, tx); const buyer = buyers.get(delivery.buyerName) ?? blank(); add(buyer, delivery, tx); buyers.set(delivery.buyerName, buyer);
      if (!tx || delivery.result !== "accepted") continue;
      const name = tx.partnerCategory?.trim() || "ohne Angabe"; const category = categories.get(name) ?? { name, accepted: 0, confirmed: 0, cancelled: 0, open: 0, commission: 0 };
      category.accepted += 1; if (tx.status === "open") category.open += 1; else if (tx.status === "cancelled") category.cancelled += 1; else { category.confirmed += 1; category.commission += tx.commission; } categories.set(name, category);
      if (tx.status === "confirmed") { const label = [tx.campaignId, tx.campaignName].map((part) => (part ?? "").trim()).filter(Boolean).join(" · ") || "ohne Kampagne"; const campaign = campaigns.get(label) ?? { name: label, confirmed: 0, paid: 0, commission: 0 }; campaign.confirmed += 1; if (tx.paidAt) campaign.paid += 1; campaign.commission += tx.commission; campaigns.set(label, campaign); }
      if (tx.status === "cancelled") { const reason = tx.cancelReason?.trim() || "ohne Angabe"; reasons.set(reason, (reasons.get(reason) ?? 0) + 1); }
    }
    // v502: nur was über uns ging – Meldungen des Partners ohne unsere Zustellung zählen nicht (bis v501 „ohne Lead bei uns“ / „Direkt bei … eingeliefert“ mit Provision)
    const done = finish(total);
    // v481: Übergaben an die Schnittstelle, die in keiner Auslieferung stehen – nur nach Zustelldatum, mit den Sparten der Seite
    const away = filter.basis === "delivery" ? (input.outside ?? []).filter((row) => row.accountId === account.id && inRange(row.at, filter) && inReportCategories(row.categoryId, filter)) : [];
    // v407: jedes Kontingent mit seinen Sparten – das erste bleibt als `quota` (wie bis v406)
    const quotas = (account.quotas ? cleanQuotaRules(account.quotas) : readQuotaRules(account)).map((rule) => buildQuota({ accountId: account.id, amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds, deliveries: input.deliveries, today })).filter((quota): quota is ReportQuota => Boolean(quota));
    return {
      account, title: reportTitle(account), counts: done,
      outside: { count: away.length, leadIds: Array.from(new Set(away.map((row) => row.leadId))).slice(0, 20) },
      quota: quotas[0] ?? null, quotas,
      buyers: Array.from(buyers, ([buyerName, row]) => ({ buyerName, ...finish(row) })).sort((a, b) => b.delivered - a.delivered || a.buyerName.localeCompare(b.buyerName, "de")),
      categories: Array.from(categories.values()).map((row) => ({ ...row, commission: cents(row.commission) })).sort((a, b) => b.accepted - a.accepted || a.name.localeCompare(b.name, "de")),
      campaigns: Array.from(campaigns.values()).map((row) => ({ ...row, commission: cents(row.commission) })).sort((a, b) => b.confirmed - a.confirmed || a.name.localeCompare(b.name, "de")),
      cancelReasons: Array.from(reasons, ([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, "de")),
    };
  });
}

/* ------------------------------------------------------------------ Geld der Plattformen fürs Dashboard (seit v400) */

/** Was die Plattformen im Zeitraum zahlen – für die Kachel „Umsatz aus Plattformen“ im Dashboard. */
export type PlatformMoney = {
  /** validierte Leads mit ihrer Provision (auch schon ausgezahlte) · noch offene Leads (die Plattform hat noch nicht entschieden) */
  confirmed: number; confirmedLeads: number; open: number; openLeads: number;
  /** je Plattform (z. B. Aroundhome, WattFox) – die mit dem meisten Geld zuerst */
  byPlatform: Array<{ name: string; confirmed: number; confirmedLeads: number; openLeads: number }>;
  /** v559: dasselbe Geld je Käufer, wie er in der Auslieferung heißt (z. B. „Around Home GmbH“) – für die Auslieferungsverteilung („validiert“ je Kunde) */
  byBuyer?: Array<{ name: string; confirmed: number; confirmedLeads: number; open: number; openLeads: number }>;
  /** Käufer, die eine Plattform sind (Nummer des Käufer-Kontos und Name) – ihre Lieferungen zählen nicht beim „Umsatz aus Firmenkunden“ */
  buyerUserIds: number[]; buyerNames: string[];
};
/** Plattform = ein Partner, der zurückmeldet, was er für die Leads zahlt (Aroundhome, WattFox). Ohne Rückkanal gibt es kein Geld zu zählen – solche Käufer bleiben Firmenkunden. */
export const isPaidPlatform = (account: Pick<ReportAccount, "provider">): boolean => account.provider !== "api" && providerMode(account.provider) !== "none";
/**
 * Geld der Plattformen im Zeitraum (v400). Zeitbasis wie die Kachel „Provision“ der Plattformen mit „Zustelldatum“: Eine Transaktion zählt
 * am Tag der Zustellung ihres Leads. Geld bringen nur anerkannte Leads – stornierte nicht, offene stehen extra. Mit gewählten Sparten zählen nur
 * Leads dieser Sparten. v502: nur Leads, die über uns gingen – Transaktionen ohne unsere Zustellung (z. B. Haustür, andere Software) zählen nicht mehr.
 */
/** v559: ein validierter (oder noch offener) Lead einer Plattform – was computePlatformMoney zählt, Lead für Lead („Welche Leads werden ausbezahlt?“) */
export type PlatformMoneyEntry = { txId: number; accountId: number; platform: string; leadId: number; buyerName: string; categoryId: number | null; deliveredAt: Date | string; commission: number; status: "confirmed" | "open"; paidAt: Date | string | null };
/** Schlüssel für einen Käufer-Namen: ohne Groß-/Kleinschreibung und Leerzeichen am Rand (wie die Auslieferungsverteilung) */
const moneyBuyerKey = (name: string | null | undefined) => String(name ?? "").trim().toLowerCase();
export function platformMoneyEntries(input: { accounts: ReportAccount[]; deliveries: ReportDelivery[]; transactions: ReportTransaction[]; from: Date; until: Date; categoryIds?: number[] | null; /** v432: Geld nur dieser Konten (Kunden-Filter) – erkannt werden weiter alle Plattformen */ onlyAccountIds?: number[] | null; /** v445: Geld nur für diese Leads (Lieferanten-Filter) – erkannt werden weiter alle Plattformen */ onlyLeadIds?: ReadonlySet<number> | null; /** v434: eigene Wahl unter Kunden („Art des Kunden“) */ kinds?: CustomerKindChoice[] | null }): { entries: PlatformMoneyEntry[]; identity: ReturnType<typeof platformIdentityOf> } {
  const identity = platformIdentityOf(input); const only = input.onlyAccountIds ? new Set(input.onlyAccountIds) : null;
  const counted = new Set(identity.accounts.map((account) => account.id)); // v434: Konten eines Käufers, der als Firmenkunde eingestellt ist, bringen kein Plattform-Geld
  const platforms = new Map(input.accounts.filter((account) => counted.has(account.id) && (!only || only.has(account.id))).map((account) => [account.id, account]));
  const filter: ReportFilter = { from: input.from, until: input.until, basis: "delivery" }; const picked = input.categoryIds?.length ? new Set(input.categoryIds) : null;
  const deliveries = input.deliveries.filter((row) => platforms.has(row.accountId)); const { txOf } = link(deliveries, input.transactions.filter((tx) => platforms.has(tx.accountId)));
  const entries: PlatformMoneyEntry[] = [];
  const booked = new Set<number>(); // v481: je Versuch eine Zustellung – das Geld eines Leads zählt trotzdem nur einmal
  const leadsOnly = input.onlyLeadIds ?? null; // v445: Lieferanten-Filter
  for (const delivery of deliveries) {
    if (delivery.result !== "accepted" || !inRange(delivery.deliveredAt, filter) || (picked && (delivery.categoryId === null || !picked.has(delivery.categoryId))) || (leadsOnly && !leadsOnly.has(delivery.leadId))) continue;
    const tx = txOf(delivery); if (!tx || tx.status === "cancelled" || booked.has(tx.id)) continue; booked.add(tx.id);
    entries.push({ txId: tx.id, accountId: delivery.accountId, platform: providerName(platforms.get(delivery.accountId)!.provider), leadId: delivery.leadId, buyerName: delivery.buyerName, categoryId: delivery.categoryId, deliveredAt: delivery.deliveredAt, commission: tx.commission, status: tx.status === "confirmed" ? "confirmed" : "open", paidAt: tx.paidAt });
  }
  return { entries, identity };
}
/**
 * v559: die Summen aus den Einträgen – gleiche Reihenfolge, gleiche Rechnung wie bis v558. Dazu je Käufer (Name wie in der Auslieferung).
 */
export function computePlatformMoney(input: { accounts: ReportAccount[]; deliveries: ReportDelivery[]; transactions: ReportTransaction[]; from: Date; until: Date; categoryIds?: number[] | null; /** v432: Geld nur dieser Konten (Kunden-Filter) – erkannt werden weiter alle Plattformen */ onlyAccountIds?: number[] | null; /** v445: Geld nur für diese Leads (Lieferanten-Filter) – erkannt werden weiter alle Plattformen */ onlyLeadIds?: ReadonlySet<number> | null; /** v434: eigene Wahl unter Kunden („Art des Kunden“) */ kinds?: CustomerKindChoice[] | null }): PlatformMoney {
  const { entries, identity } = platformMoneyEntries(input);
  const total = { confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0 }; const groups = new Map<string, PlatformMoney["byPlatform"][number]>();
  const buyers = new Map<string, NonNullable<PlatformMoney["byBuyer"]>[number]>();
  for (const entry of entries) {
    const group = groups.get(entry.platform) ?? { name: entry.platform, confirmed: 0, confirmedLeads: 0, openLeads: 0 };
    const key = moneyBuyerKey(entry.buyerName); const buyer = buyers.get(key) ?? { name: entry.buyerName.trim() || entry.platform, confirmed: 0, confirmedLeads: 0, open: 0, openLeads: 0 };
    if (entry.status === "confirmed") { total.confirmed += entry.commission; total.confirmedLeads += 1; group.confirmed += entry.commission; group.confirmedLeads += 1; buyer.confirmed += entry.commission; buyer.confirmedLeads += 1; }
    else { total.open += entry.commission; total.openLeads += 1; group.openLeads += 1; buyer.open += entry.commission; buyer.openLeads += 1; }
    groups.set(entry.platform, group); buyers.set(key, buyer);
  }
  return {
    confirmed: cents(total.confirmed), confirmedLeads: total.confirmedLeads, open: cents(total.open), openLeads: total.openLeads,
    byPlatform: Array.from(groups.values()).map((row) => ({ ...row, confirmed: cents(row.confirmed) })).sort((a, b) => b.confirmed - a.confirmed || b.confirmedLeads - a.confirmedLeads || a.name.localeCompare(b.name, "de")),
    byBuyer: Array.from(buyers.values()).map((row) => ({ ...row, confirmed: cents(row.confirmed), open: cents(row.open) })).sort((a, b) => b.confirmed - a.confirmed || b.confirmedLeads - a.confirmedLeads || a.name.localeCompare(b.name, "de")),
    buyerUserIds: identity.buyerUserIds, buyerNames: identity.buyerNames,
  };
}
/**
 * v434: eigene Wahl unter Kunden → Stammdaten → „Art des Kunden“ (Wunsch vom 03.12.: „ich will, dass man bei den Kunden auswählen kann, um welche
 * Art von Kunden es sich handelt“). Sie schlägt die Erkennung: Ein Käufer als Plattform zählt dort – auch ohne Partnerkonto; ein Käufer als
 * Firmenkunde zählt dort – auch mit Partnerkonto (dessen Geld zählt dann nicht beim Umsatz aus Plattformen). Ohne Wahl gilt die Erkennung.
 */
export type CustomerKindChoice = { buyerUserId: number; kind: "firma" | "plattform"; /** so heißt der Käufer in seinen Auslieferungen */ names: Array<string | null | undefined> };
/**
 * Eine Wahl aus der Datenbank: Der Käufer heißt in seinen Auslieferungen wie seine Firma (seit v418) – nur ohne Firma wie die Person. Den Namen der
 * Person nicht dazu: Zwei Kunden können denselben Ansprechpartner-Namen haben, dann landete der andere sonst auf derselben Seite.
 */
export function customerKindChoice(row: { userId: number; kind: string | null | undefined; company: string | null | undefined; name: string | null | undefined }): CustomerKindChoice | null {
  if (row.kind !== "firma" && row.kind !== "plattform") return null;
  const company = (row.company ?? "").trim();
  return { buyerUserId: row.userId, kind: row.kind, names: [company || (row.name ?? "").trim() || null] };
}
/**
 * v432: Woran Plattformen zu erkennen sind (Nummer des Käufer-Kontos, Name) und wie sie heißen – dieselbe Liste wie beim Umsatz aus Plattformen.
 * Der Kunden-Filter des Dashboards baut daraus seine Plattformen. Seit v434 mit der eigenen Wahl unter Kunden (`kinds`).
 */
export function platformIdentityOf(input: { accounts: ReportAccount[]; deliveries: ReportDelivery[]; kinds?: CustomerKindChoice[] | null }): { buyerUserIds: number[]; buyerNames: string[]; accounts: Array<{ id: number; buyerUserId: number | null; buyerName: string | null; providerName: string }> } {
  const nameKey = (name: string | null | undefined) => (name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const chosen = input.kinds ?? []; const firms = chosen.filter((row) => row.kind === "firma"); const manual = chosen.filter((row) => row.kind === "plattform");
  const firmIds = new Set(firms.map((row) => row.buyerUserId)); const firmNames = new Set(firms.flatMap((row) => row.names.map(nameKey)).filter(Boolean));
  const platforms = input.accounts.filter((account) => isPaidPlatform(account) && !(typeof account.buyerUserId === "number" && firmIds.has(account.buyerUserId))); const ids = new Set(platforms.map((account) => account.id));
  const names = new Map<string, string>(); const addName = (name: string | null | undefined) => { const clean = (name ?? "").replace(/\s+/g, " ").trim(); const key = nameKey(clean); if (key && !firmNames.has(key) && !names.has(key)) names.set(key, clean); };
  for (const account of platforms) addName(account.buyerName); for (const row of input.deliveries) if (ids.has(row.accountId)) addName(row.buyerName);
  for (const row of manual) for (const name of row.names) addName(name);
  const buyerUserIds = new Set([...platforms.map((account) => account.buyerUserId), ...manual.map((row) => row.buyerUserId)].filter((id): id is number => typeof id === "number" && id > 0 && !firmIds.has(id)));
  return {
    buyerUserIds: Array.from(buyerUserIds), buyerNames: Array.from(names.values()),
    accounts: platforms.map((account) => ({ id: account.id, buyerUserId: account.buyerUserId ?? null, buyerName: account.buyerName ?? null, providerName: providerName(account.provider) })),
  };
}

export type ContactRow = { /** v481: eindeutig je Versuch */ key: string; leadId: number; publicId: string; name: string; city: string | null; categoryId: number | null; buyerName: string; deliveredAt: string; status: ContactStatus; cancelReason: string | null; commission: number | null };
/** Kontakte eines Kontos: folgen den Filtern der Seite; Statusfilter und Suche (Name, Ort, Lead-Nummer) laufen über alle Zeilen, geladen wird in Portionen. */
export function listPartnerContacts(input: { accountId: number; deliveries: ReportDelivery[]; transactions: ReportTransaction[]; leads: ReportLead[]; filter: ReportFilter; status?: ContactFilter; search?: string; offset?: number; limit?: number }): { total: number; rows: ContactRow[] } {
  const { txOf } = link(input.deliveries, input.transactions); const leadById = new Map(input.leads.map((lead) => [lead.id, lead]));
  const words = (input.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const rows: ContactRow[] = []; const skip = supersededRefusals(input.deliveries, (row) => row.accountId === input.accountId && inReportCategories(row.categoryId, input.filter) && inRange(row.deliveredAt, input.filter)); // v493: je Lead eine Absage
  for (const delivery of input.deliveries) {
    if (delivery.accountId !== input.accountId || skip.has(delivery)) continue; const tx = delivery.result === "accepted" ? txOf(delivery) : undefined; if (!counts(delivery, tx, input.filter)) continue; // v481: eine Absage hat keine Rückmeldung
    const status = contactStatus(delivery, tx); if (!contactMatches(status, input.status)) continue;
    const lead = leadById.get(delivery.leadId); const name = lead?.name || "Name unbekannt"; const publicId = lead?.publicId ?? String(delivery.leadId);
    if (words.length && !words.every((word) => `${name} ${lead?.city ?? ""} ${publicId} ${delivery.leadId}`.toLowerCase().includes(word))) continue;
    rows.push({ key: delivery.key ?? `${delivery.leadId}-${time(delivery.deliveredAt)}-${rows.length}`, leadId: delivery.leadId, publicId, name, city: lead?.city ?? null, categoryId: delivery.categoryId, buyerName: delivery.buyerName, deliveredAt: new Date(time(delivery.deliveredAt)).toISOString(), status, cancelReason: tx?.status === "cancelled" ? tx.cancelReason?.trim() || null : null, commission: tx?.status === "confirmed" ? tx.commission : null });
  }
  rows.sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt) || b.leadId - a.leadId);
  const offset = Math.max(0, input.offset ?? 0); const limit = Math.min(5000, Math.max(1, input.limit ?? 50));
  return { total: rows.length, rows: rows.slice(offset, offset + limit) };
}

/* ------------------------------------------------------------------ Stornos der Plattformen (seit v481, Menü „Reklamationen“) */

/**
 * v481 (Wunsch vom 10.12.: „Lass Reklamiert raus … ich will nicht Ja oder Nein sagen fürs Erste … mach die Stornos = Reklamation im Menü bei uns auch“):
 * die Leads, die eine Plattform nach der Auslieferung storniert hat – im Menü „Reklamationen“ unter „Stornos der Plattformen“. Nur zum Ansehen: Es wird nichts
 * entschieden und nichts geändert. Je Lead und Konto steht der neueste Storno; die neuesten zuerst. Dieselben Leads zählt das Dashboard unter „Storno“.
 */
export type PlatformCancellation = { key: string; leadId: number; publicId: string; name: string; city: string | null; categoryId: number | null; platform: string; buyerName: string | null; cancelledAt: string; reason: string | null };
export type RawCancellation = { id: number; accountId: number; leadId: number; provider: string; label: string | null; buyerName: string | null; publicId: string; name: string; city: string | null; categoryId: number | null; processedAt: Date | string | null; transactionAt: Date | string | null; reason: string | null };
export const MAX_CANCELLATIONS = 2000;
export function buildPlatformCancellations(rows: RawCancellation[]): PlatformCancellation[] {
  const newest = new Map<string, RawCancellation & { at: number }>();
  for (const row of rows) {
    const at = time(row.processedAt) || time(row.transactionAt) || 0; const key = `${row.accountId}:${row.leadId}`; const known = newest.get(key);
    if (!known || at > known.at || (at === known.at && row.id > known.id)) newest.set(key, { ...row, at });
  }
  return Array.from(newest.values()).sort((a, b) => b.at - a.at || b.id - a.id).slice(0, MAX_CANCELLATIONS).map((row) => {
    const name = providerName(row.provider === "api" ? "api" : row.provider); const label = row.label?.trim();
    return { key: `${row.accountId}-${row.leadId}`, leadId: row.leadId, publicId: row.publicId, name: row.name || row.publicId, city: row.city, categoryId: row.categoryId, platform: row.provider === "api" ? row.buyerName ?? "Käufer" : `${name}${label && label.toLowerCase() !== name.toLowerCase() ? ` (${label})` : ""}`, buyerName: row.buyerName, cancelledAt: new Date(row.at || Date.now()).toISOString(), reason: row.reason?.trim() || null };
  });
}

/* ------------------------------------------------------------------ Darstellung: Quoten, Geld, Zeitraum */

/** Anteil mit einer Nachkommastelle und deutschem Komma („16,7 %“). Nenner 0 → Gedankenstrich. */
export const share = (part: number, whole: number): string => (whole > 0 ? `${((Math.round((part / whole) * 1000) / 10)).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %` : "—");
export const euro = (value: number): string => `${value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Tag in deutscher Zeit als JJJJ-MM-TT. */
export function berlinDay(value: Date | string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value instanceof Date ? value : new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""; return `${get("year")}-${get("month")}-${get("day")}`;
}
const addDays = (day: string, count: number): string => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };
/** Beginn (oder Ende) eines Tages in deutscher Zeit als Zeitpunkt – Sommer- und Winterzeit zählen mit. */
export function berlinBound(day: string, end = false): Date {
  const [y, m, d] = day.split("-").map(Number); const guess = Date.UTC(y, m - 1, d, end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0);
  const offset = (at: number) => { const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at)); const get = (type: string) => Number(parts.find((part) => part.type === type)?.value); return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second")) - Math.floor(at / 1000) * 1000; };
  return new Date(guess - offset(guess - offset(guess)));
}
export const isDay = (value: string | null | undefined): value is string => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());

export type QuickRange = "today" | "yesterday" | "last7" | "last30" | "week" | "lastWeek" | "month" | "lastMonth" | "max";
export const QUICK_RANGES: Array<{ key: QuickRange; label: string }> = [
  { key: "today", label: "Heute" }, { key: "yesterday", label: "Gestern" }, { key: "last7", label: "Letzte 7 Tage" }, { key: "last30", label: "Letzte 30 Tage" },
  { key: "week", label: "Diese Woche" }, { key: "lastWeek", label: "Letzte Woche" }, { key: "month", label: "Dieser Monat" }, { key: "lastMonth", label: "Letzter Monat" }, { key: "max", label: "Maximal" },
];
/** Schnellwahl → Von und Bis (beide Tage eingeschlossen). Wochen laufen von Montag bis Sonntag, Monate über den ganzen Kalendermonat. */
export function quickRange(key: QuickRange, today: string): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number); const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; const monday = addDays(today, -weekday);
  const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10); const monthStart = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  switch (key) {
    case "today": return { from: today, to: today };
    case "yesterday": return { from: addDays(today, -1), to: addDays(today, -1) };
    case "last7": return { from: addDays(today, -6), to: today };
    case "last30": return { from: addDays(today, -29), to: today };
    case "week": return { from: monday, to: addDays(monday, 6) };
    case "lastWeek": return { from: addDays(monday, -7), to: addDays(monday, -1) };
    case "month": return { from: monthStart(y, m), to: monthEnd(y, m) };
    case "lastMonth": return { from: monthStart(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1), to: monthEnd(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1) };
    default: return { from: "2020-01-01", to: today };
  }
}
export const activeQuickRange = (from: string, to: string, today: string): QuickRange | null => QUICK_RANGES.find((item) => { const range = quickRange(item.key, today); return range.from === from && range.to === to; })?.key ?? null;

/**
 * Aroundhome (seit v408): Der Partnerbereich von Aroundhome (aaa.aroundhome.de) läuft auf der Partnerprogramm-Software „easy Marketing“
 * (betreut von der Agentur Artefact). Deren Daten-API liefert die Transaktionen je Publisher als CSV:
 *   https://aaa.aroundhome.de/api/<Zugangstoken>/publisher/<Publisher-ID>/get-orders.csv
 * Den Zugangstoken findet man im Portal unter „Daten-API“ (ganz unten); die Publisher-ID steht unten links. Der Token steckt im Link –
 * deshalb wird ein solcher Link nie ganz angezeigt.
 */
export const AROUNDHOME_API_BASE = "https://aaa.aroundhome.de";
/** So viele Tage holt der Abgleich (nach Transaktionsdatum), wenn der Link keinen eigenen Zeitraum hat – Prüfung und Auszahlung dauern Wochen. */
export const AROUNDHOME_DAYS = 180;
const DATEN_API = /\/api\/+([^/?#]+)\/publisher\/(\d+)(?=\/|$|\?)/i;
/** Aus einem Link der Daten-API Zugangstoken und Publisher-ID lesen – sonst null. */
export function readAroundhomeLink(value: string | null | undefined): { token: string; publisherId: string } | null {
  const text = String(value ?? "").trim(); if (!/^https?:\/\//i.test(text)) return null;
  const match = text.match(DATEN_API); if (!match) return null;
  let token = match[1]; try { token = decodeURIComponent(token); } catch { /* so lassen */ }
  return token && !token.includes("•") ? { token, publisherId: match[2] } : null;
}
/** Ein Link der Daten-API trägt den Zugangstoken – für die Anzeige gekürzt wie jeder Zugang („••••••••“ und die letzten vier Zeichen). */
export function maskAroundhomeLink(value: string | null | undefined): string {
  const text = String(value ?? ""); const link = readAroundhomeLink(text); if (!link) return text;
  return text.replace(DATEN_API, (all, token: string) => all.replace(token, `••••••••${link.token.slice(-4)}`));
}
/**
 * Die Adresse, die der Abgleich aufruft: der hinterlegte Link – oder aus Publisher-ID und Zugangstoken gebaut. Hat ein Link der Daten-API
 * keinen eigenen Zeitraum, holt er die letzten AROUNDHOME_DAYS Tage nach Transaktionsdatum (Datum wie in der Daten-API: TT.MM.JJJJ).
 */
export function aroundhomeExportUrl(input: { exportUrl?: string | null; publisherId?: string | null; accessToken?: string | null; today?: Date }): string | null {
  const token = String(input.accessToken ?? "").trim(); const publisher = String(input.publisherId ?? "").trim();
  const base = String(input.exportUrl ?? "").trim() || (token && /^\d+$/.test(publisher) ? `${AROUNDHOME_API_BASE}/api/${encodeURIComponent(token)}/publisher/${publisher}/get-orders.csv` : "");
  if (!base) return null;
  if (!/\/get-orders\.csv(?:$|[?#])/i.test(base) || /condition(?:%5B|\[)/i.test(base)) return base;
  const today = input.today ?? new Date(); const from = new Date(today.getTime() - AROUNDHOME_DAYS * 86_400_000);
  const day = (date: Date) => berlinDay(date).split("-").reverse().join(".");
  return `${base}${base.includes("?") ? "&" : "?"}condition[period][from]=${day(from)}&condition[period][to]=${day(today)}&condition[timetype]=0`;
}
/**
 * Was beim Speichern eines Aroundhome-Zugangs gilt (Server und Vorschau gleich). Ein Feld „Zugangstoken oder Link“ genügt:
 * - ein Link der Daten-API → Zugangstoken und Publisher-ID kommen aus dem Link (der Link selbst wird nicht gespeichert – der Abgleich baut ihn);
 * - ein anderer Link (z. B. ein Export, den Aroundhome geteilt hat) → wird als Export-Link gespeichert;
 * - ein Token → ersetzt den alten; leer oder gekürzt („••••…“) → der hinterlegte bleibt.
 * Das Feld „Export-Link“ (älter) leer = kein Export-Link mehr.
 */
export function aroundhomeCredentials(input: { publisherId: string; accessToken: string; exportUrl: string }, previous: { accessToken?: string | null; exportUrl?: string | null }): { publisherId: string; accessToken: string; exportUrl: string } {
  const typed = input.accessToken.trim(); const linkTyped = input.exportUrl.trim();
  const isUrl = (value: string) => /^https?:\/\//i.test(value); const masked = (value: string) => value.includes("•");
  let accessToken = String(previous.accessToken ?? ""); let exportUrl = String(previous.exportUrl ?? ""); let publisherId = input.publisherId.trim();
  const newToken = Boolean(typed) && !masked(typed) && !isUrl(typed);
  if (newToken) accessToken = typed;
  const pasted = [typed, linkTyped].find((value) => isUrl(value) && !masked(value)) ?? "";
  const link = pasted ? readAroundhomeLink(pasted) : null;
  if (link) { accessToken = link.token; publisherId = link.publisherId; exportUrl = ""; }
  else if (pasted) exportUrl = pasted;
  else if (!linkTyped) exportUrl = "";
  if (newToken && readAroundhomeLink(exportUrl)) exportUrl = ""; // ein älterer Link der Daten-API trüge noch den alten Token
  return { publisherId, accessToken, exportUrl };
}
