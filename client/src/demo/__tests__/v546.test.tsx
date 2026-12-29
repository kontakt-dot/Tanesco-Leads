import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 546 – Wunsch vom 22.12., 19:33: „Das will ich als Liste angezeigt bekommen.“ Die Gespräche hinter „Welche:“ bei den fehlgeschlagenen
 * Gesprächen stehen als Liste – je Gespräch eine Zeile; die ersten 10, „Alle … zeigen“ klappt die übrigen auf. Alle Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
/** n Gespräche von heute fehlgeschlagen lassen (die neuesten zuerst) */
function failToday(count: number): Row[] {
  const calls = (getStore().tables as unknown as Record<string, Row[]>).callRecords; const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = calls.filter((row) => new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()).sort((a, b) => b.id - a.id).slice(0, count);
  for (const row of today) Object.assign(row, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
  // so sortiert wie die Liste: die neuesten (nach Zeit) zuerst
  return today.slice().sort((a, b) => new Date(b.startedAt ?? b.createdAt).getTime() - new Date(a.startedAt ?? a.createdAt).getTime() || b.id - a.id);
}

describe("Version 546 – fehlgeschlagene Gespräche als Liste", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Gespräche: je Gespräch eine Zeile – die ersten 10, „Alle … zeigen“ klappt auf, ein Klick öffnet", async () => {
    await callProcedure("auth.me", undefined);
    const failed = failToday(12); expect(failed.length).toBe(12);
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-hub-button")));
    // v577 (Bild vom 29.12., 15:42): In der Qualitätskontrolle stehen die offenen fehlgeschlagenen unten in der Liste – wie bei den Smileys, ohne „Alle … zeigen“
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-kinds")) && root.querySelectorAll("tr.gq-call").length >= 12);
    expect(root.querySelector(".gq-hub .gq-failed-kinds .fc-list")).toBeNull();
    const rows = Array.from(root.querySelectorAll<HTMLElement>("tr.gq-call"));
    expect(rows.length).toBeGreaterThanOrEqual(12); for (const row of rows.slice(0, 12)) expect(clean(row.querySelector(".gq-failed-tag")?.textContent)).toBe("Fehlgeschlagen");
    await click(rows[0], 1200);
    expect(failed.map((row) => String(row.id))).toContain(new URLSearchParams(window.location.search).get("callId")); // ein Klick öffnet das Gespräch (Reihenfolge wie in der Liste sonst)
  }, 60_000);

  it("API Controlling → „Fehlgeschlagene Gespräche“: dieselbe Liste mit Links", async () => {
    await callProcedure("auth.me", undefined);
    const failed = failToday(3);
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=gespraeche");
    const root = mount().container; await until(() => Boolean(root.querySelector(".ac-failed .fc-list")));
    const list = root.querySelector(".ac-failed .fc-list")!;
    expect(clean(list.querySelector(".fc-list-head")?.textContent)).toBe("Welche (3):");
    const links = Array.from(list.querySelectorAll<HTMLAnchorElement>("a.fc-row")); expect(links.length).toBe(3);
    expect(links[0].getAttribute("href")).toContain(`callId=${failed[0].id}`); expect(list.querySelector(".fc-more")).toBeNull();
  }, 60_000);
});
