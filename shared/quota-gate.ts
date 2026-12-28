/**
 * v550 (Wunsch vom 23.12., 12:24: „… Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle, wöchentlich nochmal neu, die muss auch mit der
 * Auslieferung synchronisiert werden … Wenn wir dann mehr als 100 zum Beispiel schicken, dann soll der Lead gespeichert werden … Sobald mehr Kontingent frei
 * ist, soll dieser Lead dann rausgehen.“ Antworten auf die Rückfragen: so bauen; wartende Leads ab 8 Uhr morgens) – das Kontingent im Dashboard steuert die
 * Auslieferung.
 *
 *  • Das Kontingent einer Karte unter „Plattformen“ (oder eines Firmenkunden) gilt für alle Auslieferungen ihres Käufers zusammen – für die Kategorien des
 *    Kontingents (leer = alle). Für diese Kategorien zählt die Leadmenge der Auslieferung nicht mehr: Die Menge kommt aus dem Dashboard.
 *  • Gezählt wird wie im Dashboard (shared/partner-report.ts, buildQuota): was beim Käufer angekommen ist (angeboten, angenommen, reklamiert) im laufenden
 *    Zeitraum des Kontingents – je Woche Montag bis Sonntag, deutsche Zeit. Dubletten und Absagen zählen nicht.
 *  • Ist es voll, geht der Lead nicht an diesen Käufer. Kann ein anderer Käufer ihn nehmen, bekommt der ihn – sonst wartet er (`metadata.quotaWait`).
 *  • Wartende Leads schickt der Zeitplaner von selbst los, sobald wieder Platz ist – erst ab 8 Uhr morgens, der älteste zuerst, höchstens 14 Tage nach
 *    dem Eingang. Solange Leads warten, stellt sich jeder neue Lead für dieses Kontingent hinten an.
 *  • v560 („Nachliefern“, shared/refill.ts): Wartende Leads gehen nach dem Plan ihrer Auslieferung raus (voreingestellt Di 40 · Mi 40 · Do der Rest, je ab
 *    8 Uhr, nie montags), spätestens am letzten Tag des Plans in der Woche danach – danach wartet er nicht mehr von selbst (`quotaWait.stopped`) und steht unter
 *    API Controlling → „Kontingent voll“. Neue Leads stellen sich nicht mehr hinten an: Sie laufen normal, solange das Kontingent Platz hat.
 */
import { kombiMarkOf } from "./kombi-leads"; // v552
import { berlinBound, berlinDay, buildQuota, endpointAccount, providerName, quotaPeriod, quotaWindow, readQuotaRules, type QuotaPeriod, type ReportDelivery } from "./partner-report";

export const QUOTA_FULL_PREFIX = "Kontingent im Dashboard erreicht";
export const QUOTA_QUEUE_PREFIX = "Es warten schon Leads auf das Kontingent";
export const QUOTA_WAIT_PREFIX = "Wartet auf das Kontingent";
/** Ab dieser Stunde (deutsche Zeit) gehen wartende Leads raus (Antwort vom 23.12.: „Ab 8 Uhr morgens“). */
export const QUOTA_RELEASE_HOUR = 8;
/** So lange wartet ein Lead höchstens (Tage nach dem Eingang) – wie beim Nachholen der Auslieferung (NACHHOLEN_TAGE). */
export const QUOTA_WAIT_DAYS = 14;
/** Was auf das Kontingent zählt – wie im Dashboard: alles, was beim Käufer angekommen ist. */
export const QUOTA_COUNTED_RESULTS: ReadonlySet<string> = new Set(["angeboten", "angenommen", "reklamiert"]);

export type GateAccount = { id: number; provider: string; buyerUserId: number | null; label?: string | null; quotas?: unknown; quotaAmount?: number | null; quotaPeriod?: string | null };
export type GateEndpoint = { url: string; bodyTemplate: string | null; buyerUserId: number | null };
export type GateRule = { accountId: number; amount: number; period: QuotaPeriod; categoryIds: number[] | null };
/** Eine Lieferung an eine Karte – genau wie im Dashboard (assembleReport): je Versuch, die Karte über den Käufer der Lieferung */
export type GateDelivery = ReportDelivery;
export type QuotaWait = { accountId: number; buyerUserId: number; categoryId: number; since: string; who: string; /** v560: seit wann er nicht mehr von selbst wartet (letzter Tag zum Nachliefern vorbei) */ stopped?: string | null };
export type QuotaState = { rule: GateRule; used: number; full: boolean };
export type BuyerGate = { accountId: number; who: string; covered: boolean; states: QuotaState[]; waiting: number; block: string | null };
/** Alles, was die Prüfung braucht (Server: server/quota-gate.ts, Vorschau: client/src/demo/quota-gate.ts). `used`: wie viele Leads im laufenden Zeitraum schon zählen – dieselbe Zahl wie auf der Karte. */
export type GateData = { accounts: GateAccount[]; endpoints: GateEndpoint[]; used: (rule: GateRule) => number; waiting: Array<{ id: number; categoryId: number; createdAt: Date | string; wait: QuotaWait }>; names: Map<number, string> };

const valid = (id: unknown): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;
const count = (value: number) => value.toLocaleString("de-DE");

/** Das Konto (die Karte) eines Käufers – wie im Dashboard (cardFor): sein eigenes (eins mit Rückmeldung vor einer Zeile „api“), sonst das, wohin seine Schnittstelle führt. */
export function accountOfBuyer(buyerUserId: number, accounts: GateAccount[], endpoints: GateEndpoint[]): GateAccount | null {
  const own = accounts.filter((account) => account.buyerUserId === buyerUserId); const byBuyer = own.find((account) => account.provider !== "api") ?? own[0]; if (byBuyer) return byBuyer;
  for (const endpoint of endpoints) { if (endpoint.buyerUserId !== buyerUserId) continue; const id = endpointAccount(endpoint, accounts); if (id) return accounts.find((account) => account.id === id) ?? null; }
  return null;
}
/** Alle Kontingente des Kontos, die für diese Kategorie gelten (eins nur für sie und/oder eins für alle Kategorien – wie im Dashboard zählt ein Lead in beiden). */
export function rulesFor(account: GateAccount | null, categoryId: number | null | undefined): GateRule[] {
  if (!account) return [];
  return readQuotaRules(account).filter((rule) => !rule.categoryIds || (valid(categoryId) && rule.categoryIds.includes(categoryId))).map((rule) => ({ accountId: account.id, amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds }));
}
/** Der laufende Zeitraum eines Kontingents (deutsche Zeit) */
export function ruleWindow(period: QuotaPeriod, now: Date): { from: Date; until: Date; next: Date } {
  const window = quotaWindow(period, berlinDay(now)); const until = berlinBound(window.to, true);
  return { from: berlinBound(window.from), until, next: new Date(until.getTime() + 1) };
}
/** Wie viele Leads im laufenden Zeitraum schon zählen – genau die Zahl „angenommen“ der Karte im Dashboard (buildQuota), nur die Kategorien des Kontingents. */
export function ruleUsed(rule: GateRule, deliveries: GateDelivery[], now: Date): number {
  return buildQuota({ accountId: rule.accountId, amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds, deliveries, today: berlinDay(now) })?.accepted ?? 0;
}
/** „ab Montag, 28.12., 8 Uhr“ – wann ein volles Kontingent wieder Platz hat */
export function quotaResumeText(period: QuotaPeriod, now: Date): string {
  const next = ruleWindow(period, now).next; const day = next.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });
  if (period === "day") return `ab morgen, ${QUOTA_RELEASE_HOUR} Uhr`;
  return period === "week" ? `ab Montag, ${day}, ${QUOTA_RELEASE_HOUR} Uhr` : `ab ${day}, ${QUOTA_RELEASE_HOUR} Uhr`;
}
/** Der Grund, wenn das Kontingent voll ist – steht beim übersprungenen Käufer und im Lead-Log */
export function quotaFullText(state: QuotaState, now: Date): string {
  return `${QUOTA_FULL_PREFIX} (${count(state.used)}/${count(state.rule.amount)} ${quotaPeriod(state.rule.period).now}) – geht ${quotaResumeText(state.rule.period, now)} wieder`;
}
export const quotaQueueText = (waiting: number) => `${QUOTA_QUEUE_PREFIX} (${count(waiting)}) – dieser stellt sich hinten an`;
export const isQuotaReason = (reason: string | null | undefined): boolean => { const text = String(reason ?? ""); return text.includes(QUOTA_FULL_PREFIX) || text.includes(QUOTA_QUEUE_PREFIX); };

/**
 * Für einen Käufer und die Kategorie des Leads: gilt ein Kontingent – ist es voll, oder warten schon Leads darauf?
 * `waitingOthers`: wie viele andere Leads auf dieses Kontingent warten (der Lead selbst nicht). `releasing`: Der Zeitplaner schickt gerade wartende Leads los –
 * dann zählt nur, ob Platz ist (die Reihenfolge hält er selbst ein).
 */
export function buyerGate(input: { buyerUserId: number; categoryId: number; accounts: GateAccount[]; endpoints: GateEndpoint[]; used: (rule: GateRule) => number; waitingOthers: (accountId: number, rules: GateRule[]) => number; now: Date; releasing?: boolean; who?: (account: GateAccount) => string }): BuyerGate | null {
  const account = accountOfBuyer(input.buyerUserId, input.accounts, input.endpoints); const rules = rulesFor(account, input.categoryId);
  if (!account || !rules.length) return null;
  const states = rules.map((rule) => { const used = input.used(rule); return { rule, used, full: used >= rule.amount }; });
  const full = states.find((state) => state.full); const waiting = input.waitingOthers(account.id, rules);
  // v560: Neue Leads stellen sich nicht mehr hinten an (Wunsch: montags laufen die neuen Leads normal) – gesperrt ist der Käufer nur, wenn das Kontingent voll ist
  const block = full ? quotaFullText(full, input.now) : null;
  return { accountId: account.id, who: input.who ? input.who(account) : account.label?.trim() || "Käufer", covered: true, states, waiting, block };
}

/** Name des Kontingents im Lead-Log: der Käufer der Karte, sonst der Partner („Aroundhome“) */
export const accountName = (data: Pick<GateData, "names">, account: GateAccount): string => (account.buyerUserId ? data.names.get(account.buyerUserId) : "") || (account.provider === "api" ? account.label?.trim() || "Käufer" : providerName(account.provider));
/** Für diese Käufer und die Kategorie des Leads: Kontingent voll – oder warten schon Leads? (`releasing`: der Zeitplaner schiebt gerade nach) */
export function gatesFor(data: GateData | null, buyerUserIds: number[], lead: { id: number; categoryId: number }, now: Date, releasing = false): Map<number, BuyerGate> {
  const out = new Map<number, BuyerGate>(); if (!data) return out;
  const waitingOthers = (accountId: number, rules: GateRule[]) => data.waiting.filter((row) => row.id !== lead.id && !row.wait.stopped && waitsFor(row.wait, accountId, rules)).length;
  for (const buyerUserId of Array.from(new Set(buyerUserIds))) {
    if (!valid(buyerUserId)) continue;
    const gate = buyerGate({ buyerUserId, categoryId: lead.categoryId, accounts: data.accounts, endpoints: data.endpoints, used: data.used, waitingOthers, now, releasing, who: (account) => accountName(data, account) });
    if (gate) out.set(buyerUserId, gate);
  }
  return out;
}
/** Ist das Kontingent eines Käufers für diese Kategorie gerade voll? (direkt an einen Käufer: die Reihenfolge der Wartenden zählt dort nicht) */
export function fullBlock(data: GateData | null, buyerUserId: number, lead: { id: number; categoryId: number }, now: Date): { gate: BuyerGate; text: string } | null {
  const gate = gatesFor(data, [buyerUserId], lead, now, true).get(buyerUserId); const full = gate?.states.find((state) => state.full);
  return gate && full ? { gate, text: quotaFullText(full, now) } : null;
}

/** Für die Auslieferung (Schritt „Preis und Menge“): die Kontingente im Dashboard für ihren Käufer – mit Stand und wartenden Leads */
export type OrderQuotaRule = { amount: number; period: QuotaPeriod; categoryIds: number[] | null; used: number; waiting: number; full: boolean; resume: string | null };
export type OrderQuotaInfo = { accountId: number; who: string; rules: OrderQuotaRule[] };
export function orderQuotaInfo(data: GateData | null, buyerUserId: number | null | undefined, now: Date): OrderQuotaInfo | null {
  if (!data || !valid(buyerUserId)) return null;
  const account = accountOfBuyer(buyerUserId, data.accounts, data.endpoints); if (!account) return null;
  const rules = readQuotaRules(account).map((rule) => ({ accountId: account.id, amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds })); if (!rules.length) return null;
  return { accountId: account.id, who: accountName(data, account), rules: rules.map((rule) => {
    const used = data.used(rule); const full = used >= rule.amount;
    const waiting = data.waiting.filter((row) => !row.wait.stopped && row.wait.accountId === account.id && (!rule.categoryIds || rule.categoryIds.includes(row.wait.categoryId))).length;
    return { amount: rule.amount, period: rule.period, categoryIds: rule.categoryIds, used, waiting, full, resume: full ? quotaResumeText(rule.period, now) : null };
  }) };
}
/** Welche Kategorien der Auslieferung ihre Menge aus dem Dashboard bekommen (ein Kontingent für alle Kategorien deckt alle) */
export function coveredCategoryIds(info: Pick<OrderQuotaInfo, "rules"> | null | undefined, categoryIds: number[]): number[] {
  if (!info?.rules.length) return [];
  return categoryIds.filter((id) => info.rules.some((rule) => !rule.categoryIds || rule.categoryIds.includes(id)));
}

/** Für die Übersicht der Auslieferungen: der Stand der Kontingente, die ihre Kategorien abdecken – null, wenn keins */
export type OrderDashboardQuota = { who: string; rules: OrderQuotaRule[]; coveredIds: number[]; allCovered: boolean };
export function orderDashboardQuota(info: OrderQuotaInfo | null, categoryIds: number[]): OrderDashboardQuota | null {
  if (!info) return null; const coveredIds = coveredCategoryIds(info, categoryIds); if (!coveredIds.length) return null;
  const rules = info.rules.filter((rule) => !rule.categoryIds || rule.categoryIds.some((id) => categoryIds.includes(id)));
  return { who: info.who, rules, coveredIds, allCovered: coveredIds.length === categoryIds.length };
}

/** v568: In diesen Status wartet ein Lead auf das Kontingent (wie WAITING_STATUSES in server/quota-gate.ts) – für den Reiter „Kontingent voll“ unter Leads */
export const QUOTA_WAITING_STATUSES = ["genehmigt", "neu"] as const;
/** Der Vermerk am Lead: wartet er auf ein Kontingent? */
export function quotaWaitOf(metadata: unknown): QuotaWait | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null; const wait = (metadata as Record<string, unknown>).quotaWait;
  if (!wait || typeof wait !== "object" || Array.isArray(wait)) return null; const row = wait as Record<string, unknown>;
  const accountId = Number(row.accountId); const buyerUserId = Number(row.buyerUserId); const categoryId = Number(row.categoryId);
  if (!Number.isInteger(accountId) || !valid(buyerUserId) || !valid(categoryId)) return null;
  const since = typeof row.since === "string" ? row.since : row.since instanceof Date ? row.since.toISOString() : new Date(0).toISOString();
  const stopped = typeof row.stopped === "string" && row.stopped ? row.stopped : null;
  return { accountId, buyerUserId, categoryId, since, who: typeof row.who === "string" ? row.who : "Käufer", ...(stopped ? { stopped } : {}) };
}
/** Gehört ein wartender Lead zu einem dieser Kontingente? (gleiche Karte, Kategorie im Kontingent) */
export const waitsFor = (wait: QuotaWait | null, accountId: number, rules: GateRule[]): boolean => Boolean(wait && wait.accountId === accountId && rules.some((rule) => !rule.categoryIds || rule.categoryIds.includes(wait.categoryId)));
/** Der Vermerk im Lead-Log, wenn ein Lead anfängt zu warten */
export function quotaWaitNote(wait: QuotaWait, reason: string | null, /** v560: wann er nachgeliefert wird – „nach dem Plan der Auslieferung (Di 40 · Mi 40 · Do der Rest), spätestens Donnerstag, 31.12.“ */ refill?: string | null): string {
  if (refill) return `${QUOTA_WAIT_PREFIX} von ${wait.who}${reason ? ` (${reason})` : ""}: ${refill}`.slice(0, 900);
  return `${QUOTA_WAIT_PREFIX} von ${wait.who}${reason ? ` (${reason})` : ""}: Die Software liefert ihn von selbst, sobald wieder Platz ist – ab ${QUOTA_RELEASE_HOUR} Uhr morgens, der älteste zuerst, höchstens ${QUOTA_WAIT_DAYS} Tage.`.slice(0, 900);
}
export const QUOTA_WAIT_EXPIRED = `${QUOTA_WAIT_PREFIX}: seit ${QUOTA_WAIT_DAYS} Tagen kein Platz – er wartet nicht mehr von selbst. Bitte von Hand ausliefern oder das Kontingent erhöhen.`;
/** Dürfen wartende Leads jetzt raus? Erst ab 8 Uhr morgens (deutsche Zeit). */
export function releaseHourReached(now: Date): boolean {
  // nur die Stunde („09 Uhr“ auf Deutsch – darum die Zahl aus den Teilen)
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(now).find((part) => part.type === "hour")?.value);
  return Number.isFinite(hour) && hour >= QUOTA_RELEASE_HOUR;
}
/** Wartet er schon zu lange (gezählt ab dem Eingang des Leads)? */
export const waitExpired = (createdAt: Date | string, now: Date): boolean => now.getTime() - new Date(createdAt).getTime() > QUOTA_WAIT_DAYS * 86_400_000;
/** v552: Ab wann die 14 Tage zählen – bei Kombi-Leads ab ihrer Freigabe (vorher warten sie absichtlich auf ihren Tag), sonst ab dem Eingang. */
export const quotaWaitSince = (lead: { createdAt: Date | string; metadata: unknown }): Date | string => kombiMarkOf(lead.metadata)?.releasedAt ?? lead.createdAt;
/** Für die Auslieferung: Was im Dashboard für ihren Käufer eingestellt ist – „Wärmepumpe 100 je Woche“ */
export function ruleText(rule: Pick<GateRule, "amount" | "period" | "categoryIds">, categoryName: (id: number) => string): string {
  return `${rule.categoryIds?.length ? rule.categoryIds.map(categoryName).join(", ") : "Alle Kategorien"}: ${count(rule.amount)} Leads ${quotaPeriod(rule.period).label}`;
}
