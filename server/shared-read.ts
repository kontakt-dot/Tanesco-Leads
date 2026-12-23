/**
 * v555 (Wunsch vom 23.12., 22:48: „Desto mehr Leads es werden desto länger läd die Software kann man das beschleunigen die Ladezeit?“):
 * Das Dashboard fragt beim Öffnen alles auf einmal (ein Paket). Mehrere Kacheln brauchen dieselben großen Daten – die Daten der Plattformen
 * (Konten, Rückmeldungen, alle Lieferungen) und die Auslieferungen – und haben sie bis v554 jede für sich geladen (die Plattform-Daten bis zu viermal).
 * Jetzt wartet, wer gleichzeitig fragt, auf dieselbe Abfrage.
 *
 * Kein Zwischenspeicher: geteilt wird nur, solange die Abfrage läuft. Und nur beim Anzeigen (Abfragen der Oberfläche) – nie bei Aktionen
 * (Speichern, Ausliefern …), bei der Auslieferung selbst oder bei Hintergrund-Aufgaben: dort lädt jede Stelle wie bisher selbst.
 * Nach jeder Aktion über die Oberfläche beginnt eine neue Abfrage – wer danach fragt, wartet nie auf eine, die vor dem Speichern begonnen hat.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const showing = new AsyncLocalStorage<true>();
let generation = 0;
const running = new Map<string, Promise<unknown>>();

/** Eine Abfrage der Oberfläche: darin dürfen gleichzeitige Abfragen dieselben Daten teilen. */
export const whileShowing = <T>(work: () => T): T => showing.run(true, work);

/** Nach jeder Aktion über die Oberfläche: wer danach fragt, bekommt eine neue Abfrage. */
export const afterAction = () => { generation += 1; };

/** Läuft dieselbe Abfrage (gleicher Schlüssel) gerade für eine andere Kachel, warten beide auf sie – sonst wird neu geladen. */
export function sharedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (showing.getStore() !== true) return load();
  const id = `${generation}|${key}`;
  const existing = running.get(id) as Promise<T> | undefined; if (existing) return existing;
  const work = load().finally(() => { if (running.get(id) === work) running.delete(id); });
  running.set(id, work);
  return work;
}

/** Für die Tests: wie viele Abfragen gerade geteilt werden können. */
export const sharedReadsRunning = () => running.size;
