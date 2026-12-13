import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 478 – Vorschau: der Speicher der Datenbank in Gespräche direkt neben „KI heute“, ein Klick öffnet das Fenster (nach dem 10.12.: Speicher bei Railway voll).
 * In der Vorschau kommen die Zahlen aus den Tabellen im Browser – winzig, also keine Warnung im Dashboard.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

describe("Version 478 – Speicher der Datenbank", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  // v501 (Wunsch vom 13.12., 22:09): „Dialer & Bewertung“ → eigener Punkt „Verbrauch & Speicher“ – der Inhalt des Fensters steht dort gleich da (v478–v500: Knopf „Speicher“)
  it("Gespräche zeigt den Speicher bei den Kosten der Gespräche – wie voll, was braucht Platz, „Neu messen“", async () => {
    const report = await callProcedure("leadops.databaseStorage", {}) as { state: string; parts: Array<{ label: string }>; volumeGb: number };
    expect(report).toMatchObject({ state: "gut", volumeGb: 50 }); expect(report.parts.length).toBeGreaterThan(0);
    const root = await open(`page=Gespräche&view=Einstellungen&bereich=${encodeURIComponent("Verbrauch & Speicher")}`, 3000); await until(() => Boolean(root.querySelector(".gs-usage-db .af-storage-meter")));
    const nav = Array.from(root.querySelectorAll<HTMLElement>(".gs-rail .gs-nav")).find((node) => node.querySelector("b")?.textContent === "Verbrauch & Speicher")!; expect(nav.getAttribute("aria-current")).toBe("true");
    expect(clean(nav.querySelector("small")?.textContent)).toMatch(/^KI [\d,]+ € · [\d,]+ % belegt$/); expect(nav.querySelector("small")!.className).not.toContain("is-warn");
    expect(root.querySelector(".gs-usage-db")!.previousElementSibling?.className).toContain("gs-usage-ai"); // gleich neben den Kosten der Gespräche
    const panel = root.querySelector(".gs-usage-db")!; expect(clean(panel.querySelector("h3")?.textContent)).toBe("Speicher der Datenbank");
    expect(clean(panel.querySelector(".af-storage-top strong")?.textContent)).toMatch(/^[\d,]+ MB von 50 GB belegt$/);
    expect(clean(panel.querySelector(".af-storage-top span")?.textContent)).toMatch(/ % · genug Platz$/);
    expect(panel.querySelectorAll(".af-storage-parts li").length).toBe(report.parts.length);
    expect(clean(panel.querySelector(".af-storage-advice li")?.textContent)).toBe("Alles im grünen Bereich. Ab 80 % erscheint im Dashboard eine Warnung.");
    expect(clean(panel.querySelector(".af-storage-note")?.textContent)).toContain("Die Größe (50 GB) ist bei Railway eingestellt");
    await click(Array.from(panel.querySelectorAll("button")).find((node) => clean(node.textContent) === "Neu messen"), 600);
    expect(panel.querySelector(".af-storage-meter")).toBeTruthy();
    cleanup(); const errors = await open("page=API-Fehler", 3000); await until(() => Boolean(errors.querySelector('section[aria-label="API-Gesundheit"]')));
    expect(errors.querySelector('section[aria-label="Speicher der Datenbank"]')).toBeNull(); // nicht mehr auf API-Fehler
  }, 60_000);

  it("im Dashboard keine Warnung, solange genug Platz ist", async () => {
    const root = await open("page=Dashboard&period=all", 3000); await until(() => Boolean(root.querySelector(".db-rail")));
    expect(root.querySelector(".db-storage-warning")).toBeNull();
  }, 60_000);
});
