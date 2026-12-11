import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 488 – Testleads zum Abholen (Wunsch vom 11.12.: „Wir brauchen da Testleads auch für die“): Beim Käufer unter „Integration“ →
 * „Abholen per Schnittstelle“ steht die Adresse mit „?test=1“ zum Kopieren und ein Satz, was der Testmodus macht. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buyer = () => { const endpoint = table("deliveryEndpoints")[0]; const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!; return { membershipId: membership.id as number }; };

describe("Version 488 – Testleads zum Abholen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v488.1 „Abholen per Schnittstelle“: Zeile „Testleads“ mit der Adresse und „?test=1“ zum Kopieren, dazu der Hinweis", async () => {
    const who = buyer();
    const root = await open(`page=Kunden&member=${who.membershipId}&tab=tools`, 2800);
    await until(() => Boolean(root.querySelector('section[aria-label="Abholen per Schnittstelle"]')));
    const section = root.querySelector<HTMLElement>('section[aria-label="Abholen per Schnittstelle"]')!; expect(section).toBeTruthy();
    const row = section.querySelector<HTMLElement>(".it-pull-row.it-pull-test")!; expect(row).toBeTruthy();
    expect(clean(row.querySelector("dt")?.textContent)).toBe("Testleads");
    expect(clean(row.querySelector("code")?.textContent)).toMatch(/^GET .*\/api\/v1\/buyer\/leads\?test=1$/);
    expect(Array.from(row.querySelectorAll("button")).map((node) => clean(node.textContent))).toEqual(["Kopieren"]);
    const note = clean(section.querySelector(".it-pull-test-note")?.textContent);
    expect(note).toContain("Mit „?test=1“ am Ende bekommt der Käufer 3 erfundene Leads");
    expect(note).toContain("Nichts wird berechnet oder gespeichert");
    expect(note).toContain("Lead 3 ist schon gemeldet");
  });
});
