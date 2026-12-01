import { berlinDay } from "./agent-ranking";

/**
 * v422 (Wunsch vom 01.12.: „Hier steht zweimal unbegrenzt … und dieses Unendlich-Balken-Symbol: mach was Besseres, Moderneres, Professionelleres“):
 * Bei einer Bestellung ohne Mengengrenze gibt es kein „wie weit“ – statt eines gestreiften Balkens zeigt die Bestellübersicht den Verlauf
 * der Lieferungen der letzten 14 Tage als Linie, rechts der heutige Tag. Server, Vorschau und Seite rechnen mit diesen Funktionen.
 */
export const PULSE_DAYS = 14;
/** Was als Lieferung zählt: beim Käufer angekommen (angeboten, angenommen – auch wenn später reklamiert). */
export const PULSE_RESULTS = ["angeboten", "angenommen", "reklamiert"] as const;

/** Die letzten `days` Kalendertage in Berlin, der älteste zuerst, heute zuletzt (Sommer- und Winterzeit stimmen: gerechnet wird mit Mittag). */
export function pulseDays(now: Date, days = PULSE_DAYS): string[] {
  const [y, m, d] = berlinDay(now).split("-").map(Number);
  return Array.from({ length: days }, (_, index) => new Date(Date.UTC(y, m - 1, d - (days - 1 - index), 12)).toISOString().slice(0, 10));
}

/** Lieferungen je Bestellung und Tag – `null`-Bestellungen und andere Ergebnisse zählen nicht. */
export function orderPulse(events: Array<{ orderId: number | null; occurredAt: Date | string; result: string }>, now: Date, days = PULSE_DAYS): Map<number, number[]> {
  const list = pulseDays(now, days); const index = new Map(list.map((day, position) => [day, position]));
  const out = new Map<number, number[]>();
  for (const event of events) {
    if (!event.orderId || !(PULSE_RESULTS as readonly string[]).includes(event.result)) continue;
    const position = index.get(berlinDay(event.occurredAt)); if (position === undefined) continue;
    const values = out.get(event.orderId) ?? Array.from({ length: days }, () => 0); values[position] += 1; out.set(event.orderId, values);
  }
  return out;
}

/**
 * Die Linie für die Seite: Fläche und Linie im Rahmen 100 × 24 (oben 4, unten 22 – so bleibt Luft für den Punkt). Die Linie geht durch jeden
 * Tageswert und ist dazwischen sanft gerundet (monotone Kurve nach Fritsch–Carlson): Sie schwingt nie über einen Spitzenwert hinaus und nie
 * unter die Grundlinie. `lastTop` ist der Endpunkt (heute) in Prozent der Höhe.
 */
export function pulseShape(values: number[]): { line: string; area: string; lastTop: number; max: number; total: number } {
  const points = values.length ? values : [0];
  const max = Math.max(0, ...points); const top = 4; const bottom = 22;
  const xy = points.map((value, index) => ({ x: points.length === 1 ? 100 : (index / (points.length - 1)) * 100, y: max > 0 ? bottom - (value / max) * (bottom - top) : bottom }));
  const r = (value: number) => Math.round(value * 100) / 100;
  // Steigungen je Punkt (Fritsch–Carlson): an Spitzen und Tälern waagerecht, sonst gedämpft – so bleibt die Kurve zwischen den Werten
  const n = xy.length; const delta = xy.slice(0, -1).map((point, index) => (xy[index + 1].y - point.y) / (xy[index + 1].x - point.x));
  const slope = xy.map((_, index) => index === 0 ? delta[0] ?? 0 : index === n - 1 ? delta[n - 2] ?? 0 : delta[index - 1] * delta[index] <= 0 ? 0 : (delta[index - 1] + delta[index]) / 2);
  for (let index = 0; index < n - 1; index += 1) {
    if (delta[index] === 0) { slope[index] = 0; slope[index + 1] = 0; continue; }
    const a = slope[index] / delta[index]; const b = slope[index + 1] / delta[index]; const length = a * a + b * b;
    if (length > 9) { const t = 3 / Math.sqrt(length); slope[index] = t * a * delta[index]; slope[index + 1] = t * b * delta[index]; }
  }
  let line = `M ${r(xy[0].x)} ${r(xy[0].y)}`;
  for (let index = 0; index < n - 1; index += 1) {
    const from = xy[index]; const to = xy[index + 1]; const h = (to.x - from.x) / 3;
    const c1y = Math.min(bottom, Math.max(top, from.y + slope[index] * h)); const c2y = Math.min(bottom, Math.max(top, to.y - slope[index + 1] * h));
    line += ` C ${r(from.x + h)} ${r(c1y)} ${r(to.x - h)} ${r(c2y)} ${r(to.x)} ${r(to.y)}`;
  }
  const area = `${line} L 100 24 L ${r(xy[0].x)} 24 Z`;
  return { line, area, lastTop: r((xy[xy.length - 1].y / 24) * 100), max, total: points.reduce((sum, value) => sum + value, 0) };
}

/** Text beim Drüberfahren: Summe, stärkster Tag, heute. */
export function pulseTitle(values: number[], now: Date): string {
  const days = pulseDays(now, values.length || PULSE_DAYS); const total = values.reduce((sum, value) => sum + value, 0);
  if (!total) return `Letzte ${values.length || PULSE_DAYS} Tage: noch keine Lieferung`;
  const best = values.reduce((at, value, index) => value > values[at] ? index : at, 0);
  const [y, m, d] = days[best].split("-");
  return `Letzte ${values.length} Tage: ${total.toLocaleString("de-DE")} ${total === 1 ? "Lead" : "Leads"} · stärkster Tag ${d}.${m}.${y.slice(2)} mit ${values[best].toLocaleString("de-DE")} · heute ${(values[values.length - 1] ?? 0).toLocaleString("de-DE")}`;
}
