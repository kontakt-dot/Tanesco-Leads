/**
 * v476 (Wunsch vom 10.12.: „der Stundenverlauf ist auch nicht akkurat mit dem, was wir tatsächlich ausliefern“): Uhrzeit und Tag in deutscher Zeit
 * (Europe/Berlin) – egal, in welcher Zeitzone der Server oder der Browser läuft. Der Server läuft in UTC; bis v475 lag der Stundenverlauf deshalb
 * eine Stunde (im Sommer zwei) zu früh: Ein Lead, der um 9:15 Uhr rausging, stand bei 8 Uhr.
 */
const HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" });
const DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });

/** Stunde (0–23) eines Zeitpunkts in deutscher Zeit. */
export function berlinHour(at: Date): number {
  const hour = Number(HOUR.formatToParts(at).find((part) => part.type === "hour")?.value);
  return Number.isFinite(hour) ? hour % 24 : at.getHours();
}

/** Tag eines Zeitpunkts in deutscher Zeit – JJJJ-MM-TT. */
export const berlinDayKey = (at: Date): string => DAY.format(at);

/**
 * Liegt der Zeitraum ganz auf dem heutigen Tag, ist das die laufende Stunde (deutsche Zeit) – die Stunden danach kommen erst noch.
 * Sonst `null`: Über mehrere Tage stehen alle Tage zusammen, da gibt es keine „noch kommenden“ Stunden.
 */
export function liveHourOf(range: { from: Date; until: Date }, now: Date = new Date()): number | null {
  const today = berlinDayKey(now);
  return berlinDayKey(range.from) === today && berlinDayKey(range.until) === today ? berlinHour(now) : null;
}
