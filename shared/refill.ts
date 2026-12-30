/**
 * v560 – „Nachliefern“: wann Leads, die auf ein volles Kontingent im Dashboard warten (v550), von selbst nachgeliefert werden.
 *
 * Wunsch vom 26.12., 16:19: „40 Dienstag, Mittwoch 40 und der Rest am Donnerstag – montags sollen keine Leads extra rausgehen, die warten – und zwei Wochen
 * sind zu lang: die müssen alle ausgeliefert werden in der nächsten Woche, also spätestens bis Donnerstag.“ 16:23: „… bei der Auslieferung einfach einstellen
 * … wann wir was nochmal ausliefern, die Menge, Wochentage, Wartezeit“ und „3. c – bei API Controlling eine extra Anzeige für diese volles-Kontingent-Operation,
 * damit ich es von da aus perfekt steuern kann“. 16:27: „… alles in einer Auslieferung einstellen und steuern … simpel, selbsterklärend.“
 *
 * So gilt es:
 *  - Jede Auslieferung hat den Kasten „Nachliefern“ (gespeichert in advancedFilters.refill). Voreingestellt: an – Dienstag 40, Mittwoch 40, Donnerstag der Rest, je ab 8 Uhr.
 *  - Montag ist nie ein Tag zum Nachliefern: Montags laufen nur die neuen Leads.
 *  - Ein wartender Lead geht an einem Tag des Plans raus, sobald sein Kontingent Platz hat – je Auslieferung und Tag höchstens die Menge („der Rest“ = ohne Grenze).
 *  - Spätestens am letzten Tag des Plans in der Woche, nachdem er zu warten begann (voreingestellt: Donnerstag der nächsten Woche). Wartet er dann noch,
 *    wartet er nicht mehr von selbst: Er bleibt liegen und steht unter API Controlling → „Nachlieferung“ (bis v580 „Kontingent voll“) zum Entscheiden.
 *  - Das Kontingent im Dashboard bleibt die Obergrenze; nachgeliefert wird nur, was hineinpasst.
 */
import { shiftDay } from "./berlin-days";
import { berlinBound, berlinDay } from "./partner-report";

/** day: 1 = Montag … 7 = Sonntag; amount: so viele Leads an diesem Tag – null = „der Rest“ (alle übrigen) */
export type RefillDay = { day: number; amount: number | null };
export type RefillPlan = { on: boolean; days: RefillDay[]; /** v562: Kombi-Leads mitliefern (Haken im Kasten) – ohne Angabe: nein */ kombi?: boolean };

export const REFILL_HOUR = 8;
export const REFILL_DAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;
export const REFILL_DAY_SHORT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] as const;
/** Wählbare Tage: Dienstag bis Sonntag – Montag bleibt für die neuen Leads */
export const REFILL_CHOOSABLE_DAYS = [2, 3, 4, 5, 6, 7] as const;
export const REFILL_MAX_AMOUNT = 100000;
export const REFILL_DEFAULT: RefillPlan = { on: true, days: [{ day: 2, amount: 40 }, { day: 3, amount: 40 }, { day: 4, amount: null }] };
/** Vermerk im Lead-Log, wenn ein wartender Lead nachgeliefert wird */
export const REFILL_NOTE_PREFIX = "Nachgeliefert nach Plan";
/** Vermerk, wenn ein Lead bis zum letzten Tag keinen Platz bekam */
export const REFILL_STOPPED_PREFIX = "Wartet nicht mehr von selbst";

const validDay = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 7;

/** Plan der Auslieferung – ohne Eintrag gilt der voreingestellte (an, Di 40 · Mi 40 · Do der Rest) */
export function readRefill(advancedFilters: unknown): RefillPlan {
  const raw = advancedFilters && typeof advancedFilters === "object" && !Array.isArray(advancedFilters) ? (advancedFilters as Record<string, unknown>).refill : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { on: REFILL_DEFAULT.on, days: REFILL_DEFAULT.days.map((day) => ({ ...day })) };
  const row = raw as Record<string, unknown>;
  const seen = new Set<number>(); const days: RefillDay[] = [];
  for (const item of Array.isArray(row.days) ? row.days : []) {
    const entry = item && typeof item === "object" ? (item as Record<string, unknown>) : {}; const day = Number(entry.day);
    if (!validDay(day) || seen.has(day)) continue; seen.add(day);
    const amount = entry.amount === null || entry.amount === undefined || entry.amount === "" ? null : Math.round(Number(entry.amount));
    days.push({ day, amount: amount === null || !Number.isFinite(amount) || amount < 1 ? null : Math.min(REFILL_MAX_AMOUNT, amount) });
  }
  days.sort((a, b) => a.day - b.day);
  return { on: row.on !== false, days: days.length ? days : REFILL_DEFAULT.days.map((day) => ({ ...day })), ...(row.kombi === true ? { kombi: true } : {}) };
}

/** Prüfung beim Speichern – null = in Ordnung, sonst der Satz für die Meldung */
export function refillProblem(plan: RefillPlan): string | null {
  if (!plan.days.length) return "Bitte mindestens einen Tag zum Nachliefern wählen.";
  if (plan.days.some((day) => day.day === 1)) return "Montags wird nicht nachgeliefert – montags laufen die neuen Leads. Bitte einen anderen Tag wählen.";
  if (plan.days.some((day) => !validDay(day.day))) return "Bitte einen Wochentag von Dienstag bis Sonntag wählen.";
  if (new Set(plan.days.map((day) => day.day)).size !== plan.days.length) return "Jeder Tag darf nur einmal vorkommen.";
  if (plan.days.some((day) => day.amount !== null && (!Number.isInteger(day.amount) || day.amount < 1 || day.amount > REFILL_MAX_AMOUNT))) return "Die Menge je Tag muss eine ganze Zahl ab 1 sein – oder leer für „der Rest“.";
  return null;
}

/** Wochentag in deutscher Zeit (1 = Montag … 7 = Sonntag) – für einen Tag „JJJJ-MM-TT“ */
export const weekdayOf = (day: string): number => { const value = new Date(`${day}T12:00:00Z`).getUTCDay(); return value === 0 ? 7 : value; };
/** Stunde in deutscher Zeit */
export function berlinHour(now: Date): number {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(now).find((part) => part.type === "hour")?.value);
  return Number.isFinite(hour) ? hour : 0;
}
/** Montag der Woche eines Tages (deutsche Zeit) */
export const mondayOf = (day: string): string => shiftDay(day, 1 - weekdayOf(day));

/** Heute ein Tag zum Nachliefern (und schon 8 Uhr)? Dann der Eintrag des Plans – sonst null */
export function refillToday(plan: RefillPlan, now: Date): RefillDay | null {
  if (!plan.on || berlinHour(now) < REFILL_HOUR) return null;
  return plan.days.find((entry) => entry.day === weekdayOf(berlinDay(now))) ?? null;
}

/** Bis wann ein Lead nachgeliefert werden muss: Ende des letzten Tags im Plan in der Woche, nachdem er zu warten begann (voreingestellt Donnerstag der nächsten Woche) */
export function refillDeadline(plan: Pick<RefillPlan, "days">, since: Date | string): Date {
  const last = Math.max(...(plan.days.length ? plan.days : REFILL_DEFAULT.days).map((entry) => entry.day));
  const day = shiftDay(mondayOf(berlinDay(since)), 7 + last - 1);
  return berlinBound(day, true);
}
/** Ist die Zeit zum Nachliefern vorbei? */
export const refillOver = (plan: Pick<RefillPlan, "days">, since: Date | string, now: Date): boolean => now.getTime() > refillDeadline(plan, since).getTime();

/** Der nächste Tag zum Nachliefern ab jetzt (8 Uhr) – bis zum letzten Tag; null, wenn keiner mehr kommt oder Nachliefern aus ist */
export function nextRefillAt(plan: RefillPlan, since: Date | string, now: Date): Date | null {
  if (!plan.on || !plan.days.length) return null;
  const deadline = refillDeadline(plan, since); const today = berlinDay(now);
  for (let offset = 0; offset < 15; offset += 1) {
    const day = shiftDay(today, offset); const entry = plan.days.find((item) => item.day === weekdayOf(day)); if (!entry) continue;
    let start = new Date(berlinBound(day).getTime() + REFILL_HOUR * 3_600_000); const shift = REFILL_HOUR - berlinHour(start); if (shift) start = new Date(start.getTime() + shift * 3_600_000); // 8 Uhr deutscher Zeit (auch am Tag der Zeitumstellung)
    if (offset === 0 && berlinHour(now) >= REFILL_HOUR) return now.getTime() <= deadline.getTime() ? now : null; // heute schon ab 8 Uhr
    if (start.getTime() > deadline.getTime()) return null;
    return start;
  }
  return null;
}

const shortDate = (value: Date) => value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", timeZone: "Europe/Berlin" });
const weekdayName = (value: Date) => REFILL_DAY_NAMES[weekdayOf(berlinDay(value)) - 1];
/** „Di 40 · Mi 40 · Do der Rest“ */
export const refillDaysText = (plan: Pick<RefillPlan, "days">): string => plan.days.map((entry) => `${REFILL_DAY_SHORT[entry.day - 1]} ${entry.amount === null ? "der Rest" : entry.amount.toLocaleString("de-DE")}`).join(" · ");
/** „Donnerstag, 31.12.“ */
export const refillDayText = (value: Date): string => `${weekdayName(value)}, ${shortDate(value)}`;
/** Wann geht er raus? „Di, 29.12. ab 8 Uhr“ / „heute“ / „liegt seit …“ */
export function refillWhenText(plan: RefillPlan, since: Date | string, now: Date): string {
  if (!plan.on) return "Nachliefern ist in der Auslieferung aus – bitte selbst entscheiden";
  const next = nextRefillAt(plan, since, now); if (!next) return `bis ${refillDayText(refillDeadline(plan, since))} kein Platz mehr`;
  if (next.getTime() === now.getTime()) return "heute, sobald Platz ist";
  return `${REFILL_DAY_SHORT[weekdayOf(berlinDay(next)) - 1]}, ${shortDate(next)} ab ${REFILL_HOUR} Uhr`;
}
/** Der Satz unter dem Kasten in der Auslieferung */
export function refillSummary(plan: RefillPlan): string {
  if (!plan.on) return "Aus: Wartende Leads gehen nicht von selbst raus – du entscheidest unter API Controlling → „Nachlieferung“.";
  const last = REFILL_DAY_NAMES[Math.max(...plan.days.map((entry) => entry.day)) - 1];
  return `${refillDaysText(plan)}, je ab ${REFILL_HOUR} Uhr – spätestens bis ${last} der Woche danach. Was dann noch wartet, steht unter API Controlling → „Nachlieferung“.`;
}
/** Vermerk im Lead-Log beim Nachliefern */
export const refillNote = (plan: RefillPlan, day: RefillDay): string => `${REFILL_NOTE_PREFIX} (${REFILL_DAY_NAMES[day.day - 1]} ${day.amount === null ? "der Rest" : day.amount.toLocaleString("de-DE")})`;
/** Vermerk, wenn bis zum letzten Tag kein Platz war */
export const refillStoppedNote = (who: string, deadline: Date): string => `${REFILL_STOPPED_PREFIX}: bis ${refillDayText(deadline)} kein Platz bei ${who}. Bitte unter API Controlling → „Nachlieferung“ entscheiden – jetzt ausliefern, an einen anderen Kunden, Kontingent erhöhen oder nicht mehr ausliefern.`.slice(0, 900);

/** Eine laufende Auslieferung mit ihrem Plan (Server: server/quota-gate.ts, Vorschau: client/src/demo/quota-gate.ts) */
export type RefillOrder = { orderId: number; orderNumber: string; name: string | null; buyerUserId: number | null; categoryIds: number[]; plan: RefillPlan };
/** Welcher Plan gilt für einen wartenden Lead? Der der ersten laufenden Auslieferung seines Käufers mit seiner Kategorie – sonst der voreingestellte. */
export function refillPlanFor(orders: RefillOrder[], buyerUserId: number, categoryId: number): { plan: RefillPlan; order: RefillOrder | null } {
  const order = orders.find((row) => row.buyerUserId === buyerUserId && row.categoryIds.includes(categoryId)) ?? null;
  return { plan: order ? order.plan : readRefill(null), order };
}
/** Der Satz im Lead-Log, wenn ein Lead anfängt zu warten */
export function refillWaitText(plan: RefillPlan, since: Date | string, order: Pick<RefillOrder, "name" | "orderNumber"> | null): string {
  const where = order ? `der Auslieferung „${order.name?.trim() || order.orderNumber}“` : "für alle Auslieferungen";
  if (!plan.on) return `Nachliefern ist in ${order ? where : "der Auslieferung"} aus – er geht nicht von selbst raus. Entscheiden unter API Controlling → „Nachlieferung“.`;
  return `Die Software liefert ihn nach dem Plan ${where} nach (${refillDaysText(plan)}, je ab ${REFILL_HOUR} Uhr, nie montags) – spätestens ${refillDayText(refillDeadline(plan, since))}`; // das Datum endet schon mit Punkt
}
/** Beim Speichern einer Auslieferung ohne Angabe zum Nachliefern (ältere Seite): der bisherige Plan bleibt */
export function keepRefill<T extends { refill?: unknown }>(next: T, previous: unknown): T {
  if (next.refill !== undefined) return next;
  const before = previous && typeof previous === "object" && !Array.isArray(previous) ? (previous as Record<string, unknown>).refill : undefined;
  return before === undefined ? next : { ...next, refill: before };
}

/* ------------------------------------------------------------------ v562: Kombi-Leads mitliefern */
/**
 * v562 – Wunsch vom 26.12., 16:27: „Bei den wartenden Leads mit Kombi-Leads will ich keine extra Auslieferung dafür haben – ich will, dass man das alles in einer
 * Auslieferung einstellen und steuern kann … es muss simpel sein, selbsterklärend.“ Haken „Kombi-Leads mitliefern“ im Kasten „Nachliefern“: Kunden, die zusätzlich eine
 * Wärmepumpe wollen (Kombi-Leads, v538), gehen in der Woche nach ihrem PV-Lead an den Käufer dieser Auslieferung – als Wärmepumpe, an den Tagen dieses Plans
 * (je Tag bis zur Menge, für Kombi-Leads extra gezählt). Die Auslieferung nimmt dafür die Kategorie „Kombi-Leads“ dazu. Ohne Haken bleibt alles wie bisher.
 */
export const refillKombi = (plan: Pick<RefillPlan, "kombi"> | null | undefined): boolean => plan?.kombi === true;
/** Der Satz unter dem Haken (waitDays: Wartezeit der Kombi-Leads, wenn Nachliefern aus ist) */
export function refillKombiText(plan: RefillPlan, waitDays: number): string {
  const when = plan.on ? `in der Woche nach ihrem PV-Lead an diesen Käufer – an denselben Tagen (${refillDaysText(plan)}, je ab ${REFILL_HOUR} Uhr), je Tag bis zur selben Menge, für Kombi-Leads extra gezählt` : `${waitDays} ${waitDays === 1 ? "Tag" : "Tage"} nach ihrem PV-Lead an diesen Käufer (Nachliefern ist aus – deshalb nach der Wartezeit)`;
  return `Kunden, die zusätzlich eine Wärmepumpe wollen, gehen ${when}. Sie gehen als Wärmepumpe raus (bei Aroundhome Produkt 586). Eine eigene Auslieferung für Kombi-Leads braucht es nicht.`;
}
export const REFILL_KOMBI_NOT_READY = "Kombi-Leads sind noch nicht eingerichtet – zuerst unter Lead-Kategorien → „Kombi-Leads (PV + Wärmepumpe)“ auf „Kombi-Leads einrichten“ klicken.";
export const REFILL_KOMBI_OFF = "Achtung: „Kombi-Leads anlegen“ ist unter Lead-Kategorien aus – es entstehen gerade keine neuen Kombi-Leads.";
/** Im Lead-Log, wenn ein Kombi-Lead nach dem Plan einer Auslieferung mitgeliefert wird */
export const refillKombiReleaseNote = (ofPublicId: string, day: RefillDay | { weekday: number; amount: number | null }, order: string) =>
  `Kombi-Lead von ${ofPublicId} nach dem Plan der Auslieferung „${order}“ mitgeliefert (${REFILL_DAY_NAMES[("day" in day ? day.day : day.weekday) - 1]} ${day.amount === null ? "der Rest" : day.amount.toLocaleString("de-DE")}) – geht als Wärmepumpe an den Käufer.`.slice(0, 900);
