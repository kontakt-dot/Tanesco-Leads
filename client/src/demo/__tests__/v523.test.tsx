import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 523 – 17.12.: „Diese Anzeige mit den 108 fehlgeschlagenen funktioniert irgendwie auch nicht“ – „so 'n Knopf … wie so 'ne Art Zentrale … nicht einfach
 * so random oben eingeblendet“. Über der Liste steht nichts mehr; der Knopf „Zentrale“ zeigt die Zahl, ein Klick die Übersicht mit Gründen. Werte erfunden.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
/** Gespräche von heute mit Text – die stehen in der Liste (Zeitraum wie beim Öffnen) */
const todaysCalls = () => { const start = new Date(); start.setHours(0, 0, 0, 0); return table("callRecords").filter((row) => row.transcript && row.status === "bewertet" && new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()); };

describe("Version 523 – Zentrale", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("über der Liste steht nichts; der Knopf zeigt die Zahl; die Zentrale nennt die Gründe und was gerade von selbst neu versucht wird", async () => {
    const [gone, stuck, fresh] = todaysCalls(); expect(fresh).toBeTruthy();
    Object.assign(gone, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null });
    // bis v522 für immer übersprungen: „Neuer Versuch folgt automatisch“, aber der Eingang ist älter als 24 Stunden – kein automatischer Versuch mehr
    Object.assign(stuck, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404). Neuer Versuch folgt automatisch (Versuch 2/8).", createdAt: new Date(Date.now() - 30 * 3_600_000), decision: "offen", score: null });
    Object.assign(fresh, { status: "fehlgeschlagen", error: "Die Aufnahme ist unter dem Link noch nicht abrufbar: Die Seite enthält (noch) keine Audio-Datei. Neuer Versuch folgt automatisch (Versuch 1/8).", createdAt: new Date(), decision: "offen", score: null });
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button")));
    expect(root.querySelector(".gq-failed-line")).toBeNull(); expect(root.querySelector(".gq-outcome-line")).toBeNull(); expect(root.querySelector(".gq-hub")).toBeNull();
    const button = root.querySelector(".gq-hub-button")!;
    expect(clean(button.textContent)).toMatch(/^Fehlgeschlagene Gespräche\d+$/) /* v527: bis Version 526 „Zentrale“ */; expect(button.getAttribute("aria-expanded")).toBe("false");
    await click(button, 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-kinds")));
    const hub = root.querySelector(".gq-hub")!;
    expect(clean(hub.querySelector(".gq-hub-head b")?.textContent)).toBe("Fehlgeschlagene Gespräche"); // v527
    expect(Array.from(hub.querySelectorAll("h3")).map((node) => clean(node.textContent))).toEqual(["Freigegebene Gespräche", "Fehlgeschlagene Gespräche"]);
    expect(clean(hub.querySelector(".gq-failed-line b")?.textContent)).toMatch(/^\d+ Gespräche? (ist|sind) fehlgeschlagen$/);
    expect(clean(hub.querySelector(".gq-failed-kinds")?.textContent)).toContain("Aufnahme beim Dialer nicht abrufbar – „Neu bewerten“ holt die Aufnahme noch einmal.");
    expect(clean(hub.querySelector(".gq-failed-note")?.textContent)).toMatch(/^1 wird gerade von selbst neu versucht \(die Aufnahme war noch nicht fertig\) – dafür musst du nichts tun\.( ?Welches:.+)?$/); // v528: dahinter welches; v546: als Liste
    expect(clean(hub.textContent)).not.toContain("1000");
    await click(hub.querySelector(".gq-hub-close"), 500);
    expect(root.querySelector(".gq-hub")).toBeNull(); expect(root.querySelector(".gq-hub-button")?.getAttribute("aria-expanded")).toBe("false");
  }, 60_000);
});
