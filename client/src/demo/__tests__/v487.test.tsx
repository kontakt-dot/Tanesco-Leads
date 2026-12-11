import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 487 – Abholen per Schnittstelle (Wunsch vom 11.12., Wärmekraft: „… dass ich ihm eine Endpoint-URL schicke mit API-Token, und er macht den Rest“):
 * Beim Käufer unter „Integration“ stehen die Adresse zum Abholen und sein Käufer-Token. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);

const buyer = () => { const endpoint = table("deliveryEndpoints")[0]; const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!; return { membershipId: membership.id as number }; };

describe("Version 487 – Abholen per Schnittstelle", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v487.1 Kunden → Käufer → „Integration“: Adresse zum Abholen und Käufer-Token – erzeugen, anzeigen; der Lieferanten-Token bleibt", async () => {
    const who = buyer();
    const supplierToken = await call("leadops.issueSupplierToken", { membershipId: who.membershipId });
    const root = await open(`page=Kunden&member=${who.membershipId}&tab=tools`, 2800);
    await until(() => Boolean(root.querySelector('section[aria-label="Abholen per Schnittstelle"]')));
    const section = root.querySelector<HTMLElement>('section[aria-label="Abholen per Schnittstelle"]')!; expect(section).toBeTruthy();
    expect(clean(section.querySelector(".fx-h")?.textContent)).toBe("Abholen per Schnittstelle");
    const rows = Array.from(section.querySelectorAll(".it-pull-row")).map((node) => clean(node.querySelector("dt")?.textContent));
    expect(rows).toEqual(["Leads abholen", "Dublette melden", "Testleads", "Token"]); // v488: „Testleads“ (?test=1)
    expect(clean(section.querySelector(".it-pull-row code")?.textContent)).toMatch(/^GET .*\/api\/v1\/buyer\/leads$/);
    expect(section.querySelector(".it-pull-token.is-hidden")).toBeTruthy();
    // noch kein Käufer-Token: „Anzeigen“ sagt es; erzeugen → Rückfrage → Token steht da
    await click(buttonWith(section, "Neuen Token erzeugen"), 300);
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]'); expect(dialog).toBeTruthy();
    expect(clean(dialog!.textContent)).toContain("Ein früherer Token gilt dann nicht mehr");
    await click(Array.from(dialog!.querySelectorAll("button")).find((node) => clean(node.textContent) === "Erzeugen"), 900);
    const shown = clean(section.querySelector(".it-pull-token")?.textContent);
    expect(shown.startsWith("fxb_")).toBe(true);
    expect(table("apiTokens").filter((row) => row.membershipId === who.membershipId && !row.revokedAt).map((row) => row.scopes).sort()).toEqual([["buyer:leads"], ["leads:write"]]);
    expect((await call("leadops.revealSupplierToken", { membershipId: who.membershipId })).token).toBe(supplierToken.token);
    expect((await call("leadops.revealBuyerToken", { membershipId: who.membershipId })).token).toBe(shown);
    // neu geladen: verborgen, „Anzeigen“ holt ihn
    cleanup(); const again = await open(`page=Kunden&member=${who.membershipId}&tab=tools`, 2800);
    await until(() => Boolean(again.querySelector('section[aria-label="Abholen per Schnittstelle"]')));
    const box = again.querySelector<HTMLElement>('section[aria-label="Abholen per Schnittstelle"]')!;
    await click(buttonWith(box, "Anzeigen"), 600);
    expect(clean(box.querySelector(".it-pull-token")?.textContent)).toBe(shown);
  }, 60_000);
});
