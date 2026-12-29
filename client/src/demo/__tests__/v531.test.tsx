import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 531 – Wunsch vom 21.12., 17:56: „mach Fehlgeschlagene oben, wo wir die Smileys haben, mit Freigegeben, Prüfung etc.“
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };

describe("Version 531 – „Fehlgeschlagene Gespräche“ oben bei den Smileys", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("der Knopf steht am Ende der Smiley-Reihe, zeigt die Zahl und öffnet die Übersicht – unten bei „Einstellen“ steht er nicht mehr", async () => {
    // zwei Gespräche von heute fehlgeschlagen (Aufnahme nicht abrufbar)
    const calls = (getStore().tables as unknown as Record<string, Array<Record<string, any>>>).callRecords;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = calls.filter((row) => new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()).sort((a, b) => b.id - a.id).slice(0, 2);
    expect(today.length).toBe(2);
    for (const row of today) Object.assign(row, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
    window.history.replaceState(null, "", "/?page=Gespräche"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".gq-tally .gq-hub-button")));
    const tally = root.querySelector(".gq-tally")!;
    const items = Array.from(tally.querySelectorAll(".gq-tally-item")).map((node) => clean(node.querySelector("b")?.textContent));
    expect(items).toEqual(["Freigegeben", "Zur Prüfung", "Zurückgewiesen", "Offen", "Von Hand freigegeben", "Für später geplant" /* v533 */, "Fehlgeschlagene Gespräche"]);
    const button = tally.querySelector<HTMLButtonElement>(".gq-hub-button")!;
    await until(() => Number(clean(button.querySelector(".gq-hub-count")?.textContent)) >= 2); // die Zahl kommt mit den Daten
    expect(button.previousElementSibling?.classList.contains("gq-planned-button")).toBe(true); // v533: davor „Für später geplant“ …
    expect(button.previousElementSibling?.previousElementSibling?.classList.contains("gq-tally-sep")).toBe(true); // … und davor ein Strich wie bei „Von Hand freigegeben“
    expect(clean(button.textContent)).toMatch(/^Fehlgeschlagene Gespräche\d+$/); expect(Number(clean(button.querySelector(".gq-hub-count")?.textContent))).toBeGreaterThanOrEqual(2);
    expect(button.classList.contains("has-items")).toBe(true);
    expect(root.querySelector(".gq-tools .gq-hub-button")).toBeNull(); expect(root.querySelectorAll(".gq-hub-button").length).toBe(1);
    // öffnet die Übersicht darunter – seit v577 filtert er auch die Liste (wie die Smileys); noch ein Klick schließt sie und hebt den Filter auf
    await click(button, 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-kinds")));
    expect(button.getAttribute("aria-expanded")).toBe("true"); expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(clean(root.querySelector(".gq-hub .gq-failed-line b")?.textContent)).toMatch(/^\d+ Gespräche? (ist|sind) fehlgeschlagen$/);
    expect(tally.classList.contains("has-filter")).toBe(true);
    await click(button, 600); expect(root.querySelector(".gq-hub")).toBeNull(); expect(tally.classList.contains("has-filter")).toBe(false); expect(button.getAttribute("aria-pressed")).toBe("false");
  }, 60_000);
});
