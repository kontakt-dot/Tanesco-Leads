import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AGENT_FORBIDDEN } from "../../../../shared/agent-role";

/**
 * Version 439 – die Ansicht des Agenten ohne die Admin-Reiter „Agenten“ und „Dialer & Bewertung“ (in der Liste und im Gespräch); die Suche nennt
 * keinen „Agent“. Admins sehen die Reiter wie bisher. Alle Namen sind erfundene der Vorschau.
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

describe("Version 439 – Agent ohne Admin-Reiter", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("als Agent: „Meine Gespräche“ ohne „Agenten“ und „Dialer & Bewertung“ – auch im geöffneten Gespräch; nichts Gesperrtes wird abgefragt", async () => {
    const name = busiestAgent(); await asAgent(name);
    const root = await open("page=Gespräche", 3000);
    expect(clean(root.querySelector(".page-intro h1")?.textContent)).toBe("Meine Gespräche");
    expect(root.querySelector(".people-header-actions")).toBeNull();
    expect(buttonWith(root, "Controlling" /* v528 */)).toBeUndefined(); /* v524: vorher „Dialer & Bewertung“ */ expect(buttonWith(root, "Agenten")).toBeUndefined();
    expect((root.querySelector("#gq-search") as HTMLInputElement).placeholder).toBe("Name, Rufnummer, Kampagne oder ein Wort aus dem Gespräch …");
    // ein Link mit „view=Einstellungen“ führt trotzdem nur zur Liste
    cleanup(); const settings = await open("page=Gespräche&view=Einstellungen", 3000);
    expect(clean(settings.querySelector(".page-intro h1")?.textContent)).toBe("Meine Gespräche"); expect(settings.querySelector(".people-header-actions")).toBeNull();
    const own = table("callRecords").find((row) => row.agentName === name)!;
    cleanup(); const detail = await open(`page=Gespräche&callId=${own.id}`, 3000);
    await until(() => Boolean(detail.querySelector(".gq-call-stage")));
    expect(detail.querySelector(".people-header-actions")).toBeNull();
    expect(buttonWith(detail, "Controlling" /* v528 */)).toBeUndefined();
    expect(forbidden()).toEqual([]);
  }, 60_000);

  it("als Admin: die Reiter stehen wie bisher da, die Suche nennt auch den Agenten", async () => {
    const root = await open("page=Gespräche", 3000);
    expect(Array.from(root.querySelectorAll(".people-header-actions button")).map((node) => clean(node.textContent).replace(/\d+$/, ""))).toEqual(["Gespräche", "Agenten", "Controlling" /* v528; v524: vorher „Dialer & Bewertung“ – v473: „KI-Abweichungen“ steht wieder dort als Abschnitt (am Knopf ggf. die Zahl der offenen) */]);
    expect((root.querySelector("#gq-search") as HTMLInputElement).placeholder).toBe("Name, Rufnummer, Agent, Kampagne oder ein Wort aus dem Gespräch …");
  }, 60_000);
});
