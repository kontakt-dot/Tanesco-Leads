import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 501 – Vorschau (Wünsche vom 13.12., 22:09):
 *  - Dashboard: alle Zahlen-Spalten der Auslieferungsverteilung mittig (Dublette, Abgelehnt, Storno, Umsatz – wie „Ausgeliefert“).
 *  - Gespräche → „Dialer & Bewertung“: eigener Punkt „Verbrauch & Speicher“ mit den KI-Kosten von heute und dem Speicher der Datenbank.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (text: string | null | undefined) => String(text ?? "").replace(/\s+/g, " ").trim();

describe("Version 501", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v501.1 Dashboard: jede Zahlen-Spalte steht mittig – Kopf, Zeilen und „Gesamt“", async () => {
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")));
    const table = root.querySelector<HTMLElement>("#dashboard-bestellverteilung table")!;
    const heads = Array.from(table.querySelectorAll("thead tr:nth-child(2) th")); expect(heads.length).toBe(6); // v527: dazu „Kontingent“ for (const th of heads) expect(th.className).toContain("db-center");
    for (const tr of Array.from(table.querySelectorAll("tbody tr, tfoot tr"))) { const cells = Array.from(tr.querySelectorAll("td.num")); if (!cells.length) continue; expect(cells).toHaveLength(6); /* v527: dazu „Kontingent“ */ for (const td of cells) expect(td.className).toContain("db-center"); }
  }, 60_000);

  it("v501.2 „Dialer & Bewertung“: eigener Punkt „Verbrauch & Speicher“ – KI-Kosten von heute und Speicher; kein Speichern-Balken", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000); await until(() => Boolean(root.querySelector(".gs-rail")));
    const nav = Array.from(root.querySelectorAll<HTMLButtonElement>(".gs-rail .gs-nav")).find((node) => node.querySelector("b")?.textContent === "Verbrauch & Speicher")!;
    expect(nav).toBeTruthy(); expect(root.querySelector(".gs-usage-grid")).toBeNull(); // erst nach dem Klick
    await click(nav, 900); await until(() => Boolean(root.querySelector(".gs-usage-db .af-storage-meter")));
    expect(window.location.search).toContain(`bereich=${encodeURIComponent("Verbrauch & Speicher").replace(/%20/g, "+")}`); // „Zurück“ führt wieder hierher
    expect(clean(root.querySelector(".gs-card .gs-head h2")?.textContent)).toBe("Verbrauch & Speicher");
    expect(Array.from(root.querySelectorAll(".gs-usage-part h3")).map((node) => node.textContent)).toEqual(["KI bei Gesprächen heute", "Speicher der Datenbank"]);
    expect(root.querySelector(".gs-usage-ai .gs-usage-big strong")!.textContent).toMatch(/^[\d.,]+ €$/);
    expect(root.querySelector(".gs-savebar")).toBeNull(); // nichts zu speichern
    await click(root.querySelector(".gs-usage-more"), 900); expect(document.querySelector(".ai-usage")).toBeTruthy(); // „Verlauf und Obergrenze“ öffnet den KI-Verbrauch
  }, 60_000);
});
