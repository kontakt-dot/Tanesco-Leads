import { nextSendSlot, zonedParts, type SendWindow } from "./email-campaigns";

/**
 * v494 (Wunsch vom 11.12.: „wenn es nicht zu den passenden Around-Zeiten ist, dann will ich, dass es noch mal am nächsten Tag versucht wird, wenn es normale
 * Arbeitszeiten sind. Ich stelle das auch so ein.“ – „bei jedem Kunden, wo das auftritt“): die Arbeitszeit des Kunden einer Auslieferung.
 * Gespeichert in `orderOperationalConfigs.advancedFilters` (workDays, workFrom, workTo) – ohne Angabe Mo–Fr 08:00–18:00 (deutsche Zeit).
 * Sagt der Kunde außerhalb dieser Zeit „gerade kein Platz“, geht der Lead am nächsten Arbeitstag zu Beginn der Arbeitszeit noch einmal an ihn – einmal.
 */
export const WEEKDAY_NAMES = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"] as const;
export const WORK_DAYS_DEFAULT = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
export const WORK_FROM_DEFAULT = "08:00";
export const WORK_TO_DEFAULT = "18:00";
export type WorkHours = { days: string[]; from: string; to: string; /** selbst eingestellt (sonst der Standard) */ custom: boolean };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const SHORT: Record<string, string> = { Montag: "Mo", Dienstag: "Di", Mittwoch: "Mi", Donnerstag: "Do", Freitag: "Fr", Samstag: "Sa", Sonntag: "So" };
/** Die Wochentage in der Reihenfolge der Woche (Montag zuerst). */
export const WORK_DAY_NAMES = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;
export type WorkDay = (typeof WORK_DAY_NAMES)[number];
export const isWorkDay = (value: string): value is WorkDay => (WORK_DAY_NAMES as readonly string[]).includes(value);
const ORDER: readonly string[] = WORK_DAY_NAMES;

/** Arbeitszeit aus den erweiterten Einstellungen einer Auslieferung – Unbrauchbares fällt auf den Standard zurück. */
export function readWorkHours(advanced: unknown): WorkHours {
  const raw = advanced && typeof advanced === "object" && !Array.isArray(advanced) ? (advanced as Record<string, unknown>) : {};
  const days = Array.isArray(raw.workDays) ? ORDER.filter((day) => (raw.workDays as unknown[]).map(String).includes(day)) : [];
  const from = typeof raw.workFrom === "string" && TIME.test(raw.workFrom) ? raw.workFrom : WORK_FROM_DEFAULT;
  const to = typeof raw.workTo === "string" && TIME.test(raw.workTo) ? raw.workTo : WORK_TO_DEFAULT;
  const custom = days.length > 0 || typeof raw.workFrom === "string" || typeof raw.workTo === "string";
  const valid = from < to;
  return { days: days.length ? days : [...WORK_DAYS_DEFAULT], from: valid ? from : WORK_FROM_DEFAULT, to: valid ? to : WORK_TO_DEFAULT, custom };
}
const windowOf = (hours: WorkHours): SendWindow => ({ enabled: true, weekdays: hours.days.map((day) => WEEKDAY_NAMES.indexOf(day as (typeof WEEKDAY_NAMES)[number])).filter((day) => day >= 0), from: hours.from, to: hours.to, timezone: "Europe/Berlin", days: null, pauseFrom: null, pauseTo: null });
const minutesOf = (time: string) => { const [hours, minutes] = time.split(":").map(Number); return (hours || 0) * 60 + (minutes || 0); };

/**
 * v510 (Wunsch vom 14.12., 15:56: „immer an den selben Kunden nochmal versuchen“): Beginn der Arbeitszeit am nächsten Arbeitstag – auch wenn der Zeitpunkt
 * selbst in der Arbeitszeit liegt (dann nicht „jetzt“, sondern morgen bzw. am nächsten Arbeitstag zur Anfangszeit, deutsche Zeit).
 */
export function nextDayWorkStart(at: Date, hours: WorkHours): Date {
  const { minutes } = zonedParts(at, "Europe/Berlin");
  const midnight = new Date(at.getTime() + (24 * 60 - minutes) * 60_000 - (at.getTime() % 60_000)); // 00:00 des nächsten Tages (deutsche Zeit, auf die Minute)
  return nextWorkStart(midnight, hours);
}
/** Liegt der Zeitpunkt in der Arbeitszeit (deutsche Zeit)? */
export const insideWorkHours = (at: Date, hours: WorkHours): boolean => nextSendSlot(at, windowOf(hours)) === null;
/** Nächster Beginn der Arbeitszeit ab diesem Zeitpunkt – genau zur vollen Anfangszeit (z. B. Montag 08:00). In der Arbeitszeit: der Zeitpunkt selbst. */
export function nextWorkStart(at: Date, hours: WorkHours): Date {
  const slot = nextSendSlot(at, windowOf(hours)); if (!slot) return at;
  const late = zonedParts(slot, "Europe/Berlin").minutes - minutesOf(hours.from); // das Raster läuft in Viertelstunden ab „jetzt“ – auf die Anfangszeit zurückstellen
  return late > 0 && late < 15 ? new Date(slot.getTime() - late * 60_000) : slot;
}
/** „Mo–Fr 08:00–18:00“ bzw. „Mo, Mi, Fr 09:00–17:00“. */
export function workHoursText(hours: Pick<WorkHours, "days" | "from" | "to">): string {
  const index = hours.days.map((day) => ORDER.indexOf(day)).filter((day) => day >= 0).sort((a, b) => a - b);
  const run = index.length > 2 && index.every((day, position) => position === 0 || day === index[position - 1] + 1);
  const days = !index.length ? "" : run ? `${SHORT[ORDER[index[0]]]}–${SHORT[ORDER[index[index.length - 1]]]}` : index.map((day) => SHORT[ORDER[day]]).join(", ");
  return `${days} ${hours.from}–${hours.to}`.trim();
}
/** „Mo, 14.12., 08:00“ – wann der nächste Versuch kommt (deutsche Zeit). */
export function retryStamp(at: Date | string): string {
  const date = new Date(at);
  const day = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short" }).format(date).replace(/\.$/, "");
  const rest = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
  return `${day}, ${rest}`; // „Mo, 14.12., 08:00“
}
