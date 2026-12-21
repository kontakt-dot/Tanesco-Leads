/**
 * v527 (Wunsch vom 21.12.: „Ich möchte, dass wir zusätzlich dazuschreiben, bezüglich den Wochenkontingenten, wie es da aussieht … bei den Plattformen
 * will ich das reinschreiben, die Kontingente, und die sollen aber hier übernommen werden“): Die Tabelle „Lead-Auslieferung“ im Dashboard zeigt je Kunde,
 * wie weit er mit seinem Kontingent ist. Eingetragen wird das Kontingent wie bisher auf seiner Karte unter „Plattformen“ (seit v407: Menge, Zeitraum,
 * Kategorien) – hier wird es nur übernommen, mit derselben Zählung wie auf der Karte (`buildQuota`: angenommene Leads im laufenden Zeitraum).
 *
 *  • Ein Kontingent für bestimmte Kategorien steht in der Zeile seiner Kategorie (bei mehreren Zeilen derselben Kategorie nur in der ersten).
 *  • Ein Kontingent für alle Kategorien steht beim Kunden oben. Hat er nur Kontingente je Kategorie, steht oben ihre Summe („zusammen“) – wenn alle
 *    denselben Zeitraum haben.
 *  • Der Kunde der Tabelle und die Karte finden sich wie im Filter „Kunden“: über den Namen, sonst über das Konto des Käufers.
 */
import { accountBuyer, customerKey, type CustomerOption } from "./customer-scope";
import { providerName, quotaPeriod, quotaSentence, type QuotaPeriod, type ReportQuota } from "./partner-report";

/** Kontingente einer Karte unter „Plattformen“ – mit allen Namen, unter denen ihr Kunde in der Tabelle stehen kann. */
export type QuotaItem = { accountId: number; title: string; names: string[]; quotas: ReportQuota[] };
/** Was in einer Zelle steht: ein Kontingent oder die Summe mehrerer (gleicher Zeitraum). */
export type QuotaView = { amount: number; accepted: number; open: number; over: number; period: QuotaPeriod; from: string; to: string; parts: number; title: string };

const validUser = (id: number | null | undefined): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;

/** Karten mit Kontingent → je Karte die Namen ihres Kunden (wie im Filter „Kunden“: erst über den Namen, dann über das Konto). */
export function quotaItems(cards: QuotaCard[], options: CustomerOption[]): QuotaItem[] { return cardItems(cards, options, false); }
/** v530: alle Karten unter „Plattformen“ – auch ohne Kontingent –, je Karte die Namen ihres Kunden: So findet „eintragen“ bei einer Plattform ihre Karte. */
export function accountItems(cards: QuotaCard[], options: CustomerOption[]): QuotaItem[] { return cardItems(cards, options, true); }
type QuotaCard = { account: { id: number; provider: string; buyerName: string | null; buyerUserId?: number | null }; title: string; quotas?: ReportQuota[] | null; quota?: ReportQuota | null };
function cardItems(cards: QuotaCard[], options: CustomerOption[], withoutQuota: boolean): QuotaItem[] {
  const byUser = new Map<number, CustomerOption>(); const byAlias = new Map<string, CustomerOption>();
  for (const option of options) { for (const id of option.userIds) if (!byUser.has(id)) byUser.set(id, option); for (const alias of option.aliases) if (!byAlias.has(alias)) byAlias.set(alias, option); }
  const out: QuotaItem[] = [];
  for (const card of cards) {
    const quotas = card.quotas?.length ? card.quotas : card.quota ? [card.quota] : []; if (!quotas.length && !withoutQuota) continue;
    const buyer = accountBuyer({ buyerUserId: card.account.buyerUserId ?? null, buyerName: card.account.buyerName, providerName: providerName(card.account.provider) });
    const option = byAlias.get(customerKey(buyer.buyerName)) ?? (validUser(buyer.buyerUserId) ? byUser.get(buyer.buyerUserId) : undefined);
    const names = Array.from(new Set([...(option?.aliases ?? []), option?.name, card.account.buyerName, buyer.buyerName].map(customerKey).filter(Boolean)));
    out.push({ accountId: card.account.id, title: card.title, names, quotas });
  }
  return out;
}

/** Alle Kontingente eines Kunden der Tabelle (Name wie in der Tabelle) – auch von mehreren Karten. */
export function customerQuotas(items: QuotaItem[], customerName: string | null | undefined): Array<{ quota: ReportQuota; title: string }> {
  const key = customerKey(customerName); if (!key) return [];
  return items.filter((item) => item.names.includes(key)).flatMap((item) => item.quotas.map((quota) => ({ quota, title: item.title })));
}

const viewOf = (quota: ReportQuota, title: string): QuotaView => ({ amount: quota.amount, accepted: quota.accepted, open: quota.open, over: quota.over, period: quota.period, from: quota.from, to: quota.to, parts: 1, title: quotaSentence(quota, title) });
/** Summe mehrerer Kontingente – nur bei gleichem Zeitraum, sonst keine. */
function sumOf(list: Array<{ quota: ReportQuota; title: string }>): QuotaView | null {
  if (!list.length) return null; if (list.length === 1) return viewOf(list[0].quota, list[0].title);
  const period = list[0].quota.period; if (list.some((item) => item.quota.period !== period)) return null;
  const amount = list.reduce((total, item) => total + item.quota.amount, 0); const accepted = list.reduce((total, item) => total + item.quota.accepted, 0);
  const open = list.reduce((total, item) => total + item.quota.open, 0); const over = list.reduce((total, item) => total + item.quota.over, 0);
  const word = quotaPeriod(period).now;
  return { amount, accepted, open, over, period, from: list[0].quota.from, to: list[0].quota.to, parts: list.length, title: `${list.length} Kontingente zusammen: ${accepted.toLocaleString("de-DE")} von ${amount.toLocaleString("de-DE")} ${word} ausgeliefert${open ? ` – noch ${open.toLocaleString("de-DE")} nachschieben` : ""}.` };
}
/** Zeile einer Kategorie: das Kontingent genau dieser Kategorie. */
export function rowQuota(list: Array<{ quota: ReportQuota; title: string }>, categoryId: number | null): QuotaView | null {
  if (categoryId === null) return null; const hit = list.find((item) => item.quota.categoryIds?.includes(categoryId)); return hit ? viewOf(hit.quota, hit.title) : null;
}
/** Nur die Kontingente für alle Kategorien – z. B. für die einzige Zeile eines Kunden, wenn ihre Kategorie kein eigenes hat. */
export function allCategoriesQuota(list: Array<{ quota: ReportQuota; title: string }>): QuotaView | null {
  return sumOf(list.filter((item) => !item.quota.categoryIds?.length));
}
/** Kunde oben: das Kontingent für alle Kategorien – sonst die Summe der Kontingente je Kategorie. */
export function customerQuota(list: Array<{ quota: ReportQuota; title: string }>): QuotaView | null {
  const all = list.filter((item) => !item.quota.categoryIds?.length); if (all.length) return sumOf(all);
  return sumOf(list);
}
/** „Gesamt“: die Kontingente aller Kunden zusammen (je Kunde wie oben) – nur bei gleichem Zeitraum. */
export function totalQuota(perCustomer: Array<QuotaView | null>): QuotaView | null {
  const list = perCustomer.filter((item): item is QuotaView => item !== null); if (!list.length) return null;
  const period = list[0].period; if (list.some((item) => item.period !== period)) return null;
  const amount = list.reduce((total, item) => total + item.amount, 0); const accepted = list.reduce((total, item) => total + item.accepted, 0);
  const open = list.reduce((total, item) => total + item.open, 0); const over = list.reduce((total, item) => total + item.over, 0);
  return { amount, accepted, open, over, period, from: list[0].from, to: list[0].to, parts: list.reduce((total, item) => total + item.parts, 0), title: `Alle Kontingente zusammen: ${accepted.toLocaleString("de-DE")} von ${amount.toLocaleString("de-DE")} ${quotaPeriod(period).now} ausgeliefert${open ? ` – noch ${open.toLocaleString("de-DE")} nachschieben` : ""}.` };
}
/** Die zwei Zeilen der Zelle: „61 von 100“ und „noch 39“ (bzw. „erfüllt“, „3 mehr“) – bei anderem Zeitraum als der Woche mit dem Zeitraum. */
export function quotaLines(view: QuotaView): { main: string; note: string; share: number } {
  const number = (value: number) => value.toLocaleString("de-DE");
  const state = view.open ? `noch ${number(view.open)}` : view.over ? `${number(view.over)} mehr` : "erfüllt";
  return { main: `${number(view.accepted)} von ${number(view.amount)}`, note: view.period === "week" ? state : `${state} · ${quotaPeriod(view.period).now}`, share: view.amount ? Math.min(100, Math.round((view.accepted / view.amount) * 100)) : 0 };
}
/** Kurz für die Karten am Handy: „61 von 100 · noch 39“. */
export const quotaText = (view: QuotaView) => { const lines = quotaLines(view); return `${lines.main} · ${lines.note}`; };
export const QUOTA_HEAD_HINT = "So weit ist der Kunde mit seinem Kontingent: ausgelieferte Leads im laufenden Zeitraum des Kontingents – bei „je Woche“ von Montag bis Sonntag, unabhängig vom Zeitraum oben. Eintragen und ändern: hier mit „eintragen“ – Plattformen auch unter „Plattformen“ auf ihrer Karte, Firmenkunden auch unter „Firmenkunden“. Gilt ein Kontingent für eine Kategorie, steht es in ihrer Zeile; gilt es für alle Kategorien, steht es beim Kunden oben. Hat ein Kunde nur Kontingente je Kategorie, steht oben ihre Summe.";
export const QUOTA_NONE_HINT = "Kein Kontingent – eintragen unter „Plattformen“ auf der Karte des Kunden.";
/** v530: „eintragen“ bei einem Kunden, den die Liste (noch) nicht kennt – das Fenster sucht ihn über seinen Namen. */
export const QUOTA_NONE_ADD_HINT = "Kein Kontingent – klicken und gleich hier eintragen.";
/** v530: Plattform ohne Kontingent – „eintragen“ öffnet das Fenster gleich hier, gespeichert auf ihrer Karte unter „Plattformen“. */
export const QUOTA_NONE_PLATFORM_HINT = "Kein Kontingent – klicken und gleich hier eintragen (steht dann auch auf der Karte unter „Plattformen“).";
/** v528: Firmenkunde ohne Kontingent – „eintragen“ öffnet das Fenster gleich hier. */
export const QUOTA_NONE_FIRM_HINT = "Kein Kontingent – klicken und gleich hier eintragen (geht auch unter „Firmenkunden“).";

/*
 * v528 (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“): Wo das Kontingent eines Firmenkunden
 * steht – die Karte mit seinen Kontingenten (wie unter „Plattformen“), sonst ein neuer Platz für seinen Käufer: die negative Nummer des Käufers. Beim ersten
 * Speichern legt der Server dafür ein Konto „api“ an (setPartnerQuota, seit v383) – auch ohne Schnittstelle. Gezählt wird wie bei den Plattformen.
 */
export type FirmQuota = { key: string; name: string; names: string[]; /** null: kein Käufer-Konto bei uns – dann geht kein Kontingent */ accountId: number | null; quotas: ReportQuota[]; /** v530: nur bei Plattformen gesetzt */ kind?: "plattform"; /** v530: Titel ihrer Karte unter „Plattformen“ */ title?: string | null };
export function firmQuotaTargets(options: CustomerOption[], items: QuotaItem[]): FirmQuota[] {
  return options.filter((option) => option.kind === "firma").map((option) => {
    const names = Array.from(new Set([option.key, option.name, ...option.aliases].map(customerKey).filter(Boolean)));
    const item = items.find((entry) => entry.names.some((name) => names.includes(name)));
    const userId = option.userIds.find(validUser);
    return { key: option.key, name: option.name, names, accountId: item ? item.accountId : userId ? -userId : null, quotas: item ? item.quotas : [] };
  });
}
/**
 * v530 (Wunsch vom 21.12., 17:55: „wenn ich auf eintragen klicke, komm ich zu den Plattformen – korrigier das“): „eintragen“ öffnet bei jedem Kunden das
 * Fenster gleich in der Tabelle – auch bei Plattformen. Gespeichert wird auf ihrer Karte unter „Plattformen“ (zuerst eine mit Kontingent); hat sie dort
 * keine Karte, aber einen Käufer, wie bei Firmenkunden über die negative Nummer des Käufers.
 */
export function platformQuotaTargets(options: CustomerOption[], cards: QuotaItem[]): FirmQuota[] {
  return options.filter((option) => option.kind === "plattform").map((option) => {
    const own = [option.key, option.name, ...option.aliases].map(customerKey).filter(Boolean);
    const mine = cards.filter((entry) => entry.names.some((name) => own.includes(name)));
    const item = mine.find((entry) => entry.quotas.length) ?? mine[0];
    const names = Array.from(new Set([...own, ...mine.flatMap((entry) => entry.names)]));
    const userId = option.userIds.find(validUser);
    return { key: option.key, name: option.name, names, accountId: item ? item.accountId : userId ? -userId : null, quotas: item ? item.quotas : [], kind: "plattform" as const, title: item?.title ?? null };
  });
}
/** v528: der Firmenkunde einer Zeile der Tabelle (Name wie in der Tabelle). */
export function firmOf(firms: FirmQuota[], customerName: string | null | undefined): FirmQuota | null {
  const key = customerKey(customerName); return key ? firms.find((firm) => firm.names.includes(key)) ?? null : null;
}
