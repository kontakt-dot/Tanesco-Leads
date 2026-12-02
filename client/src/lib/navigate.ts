/**
 * Innerhalb der Software auf eine andere Seite wechseln, ohne neu zu laden: Adresse setzen und der Oberfläche Bescheid sagen
 * (die Seitenleiste und die Seiten hören auf „popstate“). Geht das nicht, wird die Adresse normal geladen.
 */
export function openInApp(url: string) {
  let from: string | null = null; try { from = new URLSearchParams(window.location.search).get("page"); } catch { /* ohne Herkunft */ }
  try { window.history.pushState(from ? { [CAME_FROM]: from } : null, "", url); window.dispatchEvent(new PopStateEvent("popstate")); } catch { window.location.assign(url); }
}

/**
 * v424: Merker im Browser-Verlauf – von welcher Seite der Software ein Link kam (z. B. „Gespräche“ bei „Lead öffnen“). So führt „Zurück“ auf der
 * Lead-Seite genau dorthin und heißt auch so („Zurück zum Gespräch“).
 */
export const CAME_FROM = "tanesco-from";
/** Von welcher Seite kam der aktuelle Eintrag im Verlauf (über einen Link in der Software)? `null`: Adresse direkt aufgerufen oder neu geladen. */
export function cameFrom(): string | null {
  try { const value = ((window.history.state ?? {}) as Record<string, unknown>)[CAME_FROM]; return typeof value === "string" && value.trim() ? value : null; } catch { return null; }
}

/**
 * Adresse der Lead-Seite. Die Leads-Seite liest den Parameter „lead“ – ein Link mit „leadId“ (so stand es bis v376 im Gespräch
 * und bei den Rohdaten) landete nur auf der Liste, ohne den Lead zu öffnen.
 */
export const leadUrl = (publicId: string) => `/?page=Leads&lead=${encodeURIComponent(publicId)}`;
