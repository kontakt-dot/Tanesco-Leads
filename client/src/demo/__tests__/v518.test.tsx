import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 518 (16.12., Bild der Karte „Integrationsgesundheit“: „Ich will, dass wir hier alle API-Schnittstellen sehen“) – Vorschau:
 * Die Karte zeigt jede eingeschaltete Schnittstelle, auch bei neun – kein „und … weitere“ mehr. Alle Adressen sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 3000) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;

describe("Version 518 – alle Schnittstellen in der Karte „Integrationsgesundheit“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v518.1 Dashboard: jede eingeschaltete Schnittstelle steht in der Liste – auch über vier und über sechs", async () => {
    const endpoints = table("deliveryEndpoints"); const base = endpoints.find((row) => row.enabled) ?? endpoints[0]; expect(base).toBeTruthy();
    for (let index = 0; index < 6; index += 1) endpoints.push({ ...base, id: nextId("deliveryEndpoints"), url: `https://api.beispiel-${index}.invalid/leads`, enabled: true });
    const summary = await callProcedure("leadops.interfaceHealth", undefined) as { total: number; rows: Array<{ name: string; state: string }> };
    expect(summary.total).toBeGreaterThanOrEqual(7); expect(summary.rows).toHaveLength(summary.total);
    const root = await open("page=Dashboard"); await until(() => root.querySelectorAll(".focus-panel .db-apis li").length >= summary.total);
    const card = root.querySelector<HTMLElement>(".focus-panel")!;
    expect(card.querySelectorAll(".db-apis li")).toHaveLength(summary.total);
    expect(card.querySelector(".db-apis-more")).toBeNull();
    expect(card.querySelector("h2")!.textContent).toContain(`/${summary.total} stabil`);
  }, 60_000);
});
