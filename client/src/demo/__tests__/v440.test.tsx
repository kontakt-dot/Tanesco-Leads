import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AGENT_FORBIDDEN } from "../../../../shared/agent-role";

/**
 * Version 440 – Bestenliste als Agent: die Rangliste hat Platz für „Meine Gespräche“ (eigene Breite nur in dieser Ansicht), die eigene Zeile ist
 * markiert und trägt das Abzeichen „Du“. Admins sehen die Rangliste wie bisher. Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
/** Was die Seite abgefragt hat und gesperrt war – muss leer bleiben: Die Oberfläche fragt nur, was die Rolle darf. */
const forbidden = () => [...queryClient.getQueryCache().getAll().filter((query) => String((query.state.error as Error | null)?.message ?? "").includes(AGENT_FORBIDDEN)).map((query) => JSON.stringify(query.queryKey)), ...queryClient.getMutationCache().getAll().filter((mutation) => String((mutation.state.error as Error | null)?.message ?? "").includes(AGENT_FORBIDDEN)).map((mutation) => String(mutation.options.mutationKey))];
/** Der Agent mit den meisten Gesprächen der Vorschau – sein Name im Dialer */
const busiestAgent = () => { const counts = new Map<string, number>(); for (const row of table("callRecords")) if (row.agentName) counts.set(String(row.agentName), (counts.get(String(row.agentName)) ?? 0) + 1); return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0]; };
async function asAgent(agentName: string) {
  const created = await call("leadops.createMember", { firstName: "Ada", lastName: "Agentin", email: "ada.agentin@tanesco-demo.de", password: "Agentin-2026!x", kind: "agent", agentName, status: "aktiv" });
  await call("auth.impersonate", { membershipId: created.membershipId });
  return created as { membershipId: number; userId: number };
}

describe("Version 440 – eigene Zeile in der Bestenliste", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("als Agent: Rangliste mit eigener Breite, genau eine eigene Zeile mit „Du“ und „Meine Gespräche“", async () => {
    const name = busiestAgent(); await asAgent(name);
    const board = await open("page=Bestenliste", 3000);
    await until(() => board.querySelectorAll(".bl-row:not(.is-head)").length > 0);
    expect(board.querySelector(".bl-list")!.classList.contains("is-readonly")).toBe(true);
    const mine = board.querySelectorAll(".bl-row.is-me"); expect(mine).toHaveLength(1);
    expect(clean(mine[0].querySelector(".bl-me")?.textContent)).toBe("Du"); expect(mine[0].querySelector(".bl-open")).toBeNull(); // seit v443 ohne Knopf (steht im Menü)
    expect(forbidden()).toEqual([]);
  }, 60_000);

  it("als Admin: Rangliste wie bisher – ohne eigene Breite, ohne „Du“", async () => {
    const board = await open("page=Gespräche&view=Agenten", 3000);
    await until(() => board.querySelectorAll(".bl-row:not(.is-head)").length > 0);
    expect(board.querySelector(".bl-list")!.classList.contains("is-readonly")).toBe(false);
    expect(board.querySelectorAll(".bl-row.is-me")).toHaveLength(0); expect(board.querySelector(".bl-me")).toBeNull();
  }, 60_000);
});
