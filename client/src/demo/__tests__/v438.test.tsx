import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AGENT_FORBIDDEN, AGENT_NOT_OWN } from "../../../../shared/agent-role";

/**
 * Version 438 – Rolle „Agent“: Team → „Neues Teammitglied“ → Agent mit Namen im Dialer. Der Agent sieht nur „Meine Gespräche“ (anhören,
 * Bewertung sehen, nichts entscheiden) und die „Bestenliste“ (seine Zeile mit „Du“, nichts löschen). Die Vorschau sperrt alles andere mit derselben
 * Liste wie der Server. Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const fieldIn = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>("form label")).find((node) => clean(node.textContent).startsWith(label))?.querySelector<HTMLInputElement | HTMLSelectElement>("input, select") ?? null;
const type = async (input: HTMLInputElement | HTMLSelectElement | null, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); };
/** Was die Seite abgefragt hat und gesperrt war – muss leer bleiben: Die Oberfläche fragt nur, was die Rolle darf. */
const forbidden = () => [...queryClient.getQueryCache().getAll().filter((query) => String((query.state.error as Error | null)?.message ?? "").includes(AGENT_FORBIDDEN)).map((query) => JSON.stringify(query.queryKey)), ...queryClient.getMutationCache().getAll().filter((mutation) => String((mutation.state.error as Error | null)?.message ?? "").includes(AGENT_FORBIDDEN)).map((mutation) => String(mutation.options.mutationKey))];
/** Der Agent mit den meisten Gesprächen der Vorschau – sein Name im Dialer */
const busiestAgent = () => { const counts = new Map<string, number>(); for (const row of table("callRecords")) if (row.agentName) counts.set(String(row.agentName), (counts.get(String(row.agentName)) ?? 0) + 1); return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0]; };
async function asAgent(agentName: string) {
  const created = await call("leadops.createMember", { firstName: "Ada", lastName: "Agentin", email: "ada.agentin@tanesco-demo.de", password: "Agentin-2026!x", kind: "agent", agentName, status: "aktiv" });
  await call("auth.impersonate", { membershipId: created.membershipId });
  return created as { membershipId: number; userId: number };
}

describe("Version 438 – Rolle Agent", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Team → „Neues Teammitglied“: Rolle „Agent“ mit Hinweis und „Name im Dialer“ (Namen aus der Bestenliste zur Auswahl) – angelegt mit Abzeichen „Agent“", async () => {
    const root = await open("page=Team");
    await click(buttonWith(root, "Neues Teammitglied"), 600);
    const role = fieldIn(root, "Rolle") as HTMLSelectElement;
    expect(Array.from(role.options).map((option) => clean(option.textContent))).toEqual(["Vertriebler (Pipeline & Haustür)", "Qualitätskontrolle (Gespräche & Leads)", "Agent (eigene Gespräche & Bestenliste)", "Admin"]);
    expect(fieldIn(root, "Name im Dialer")).toBeNull();
    await type(role, "agent"); await settle(600);
    expect(clean(root.querySelector(".bn-role-hint")!.textContent)).toBe("Sieht nur seine eigenen Gespräche – anhören und die Bewertung sehen – und die Bestenliste. Keine Leads, keine Kunden, keine Preise, keine Entscheidungen.");
    const name = busiestAgent();
    await until(() => Array.from(root.querySelectorAll("#bn-agent-names option")).some((option) => (option as HTMLOptionElement).value === name));
    expect(Array.from(root.querySelectorAll("#bn-agent-names option")).map((option) => (option as HTMLOptionElement).value)).toContain(name);
    await type(fieldIn(root, "Vorname"), "Ada"); await type(fieldIn(root, "Nachname"), "Agentin"); await type(fieldIn(root, "Name im Dialer"), name);
    await type(fieldIn(root, "E-Mail"), "ada.agentin@tanesco-demo.de"); await type(fieldIn(root, "Passwort"), "Agentin-2026!x");
    await click(buttonWith(root, "Anlegen"), 1400);
    const user = table("users").find((row) => row.email === "ada.agentin@tanesco-demo.de")!; expect(user).toBeTruthy();
    const membership = table("memberships").find((row) => row.userId === user.id)!; expect(membership).toMatchObject({ role: "agent", partnerType: "intern" });
    expect(table("memberOperationalSettings").find((row) => row.membershipId === membership.id)!.agentName).toBe(name);
  }, 60_000);

  it("als Agent: nur „Meine Gespräche“ und „Bestenliste“ – nur eigene Gespräche, nichts entscheiden; die eigene Zeile ist markiert, nichts zu löschen", async () => {
    const name = busiestAgent(); await asAgent(name);
    const root = await open("page=Dashboard", 3000);
    expect(Array.from(root.querySelectorAll(".flux-sidebar nav .nav-item span")).map((node) => clean(node.textContent))).toEqual(["Meine Gespräche", "Bestenliste"]);
    expect(new URLSearchParams(window.location.search).get("page")).toBe("Gespräche");
    expect(clean(root.querySelector(".page-intro h1")?.textContent)).toBe("Meine Gespräche");
    await until(() => root.querySelectorAll(".gq-table tbody tr[data-call-id], .gq-table tbody tr.gq-row").length > 0 || root.querySelectorAll(".gq-table tbody tr").length > 1);
    // nur eigene Gespräche – wie am Server
    const listed = await call("leadops.listCalls", {}) as Array<{ agentName: string | null }>; expect(listed.length).toBeGreaterThan(0); expect(listed.every((item) => item.agentName === name)).toBe(true);
    expect(root.querySelector('[aria-label="Nach Agent filtern"]')).toBeNull();
    // ein eigenes Gespräch öffnen: anhören ja, entscheiden nein
    const own = table("callRecords").find((row) => row.agentName === name)!; const foreign = table("callRecords").find((row) => row.agentName && row.agentName !== name)!;
    cleanup(); const detail = await open(`page=Gespräche&callId=${own.id}`, 3000);
    await until(() => Boolean(detail.querySelector(".gq-call-stage")));
    expect(detail.querySelector('[aria-label="Entscheidung treffen"]')).toBeNull(); expect(detail.querySelector('input[aria-label="Notiz zur Entscheidung"]')).toBeNull();
    expect(Array.from(detail.querySelectorAll(".gq-answers button")).every((node) => (node as HTMLButtonElement).disabled)).toBe(true);
    expect(clean(detail.querySelector(".gq-back")?.textContent)).toBe("Meine Gespräche");
    // ein fremdes Gespräch: gesperrt
    await expect(call("leadops.getCall", { callId: foreign.id })).rejects.toThrow(AGENT_NOT_OWN);
    await expect(call("leadops.listLeadsPaged", { page: 1, pageSize: 10 })).rejects.toThrow(AGENT_FORBIDDEN);
    await expect(call("leadops.reviewCall", { callId: own.id, decision: "zurueckgewiesen" })).rejects.toThrow(AGENT_FORBIDDEN);
    // Bestenliste: eigene Zeile mit „Du“, kein Löschen, „Meine Gespräche“ nur in der eigenen Zeile
    cleanup(); const board = await open("page=Bestenliste", 3000);
    await until(() => board.querySelectorAll(".bl-row:not(.is-head)").length > 0);
    expect(clean(board.querySelector(".page-intro h1")?.textContent)).toBe("Bestenliste");
    const mine = board.querySelector(".bl-row.is-me")!; expect(mine).toBeTruthy(); expect(clean(mine.querySelector(".bl-me")?.textContent)).toBe("Du"); expect(clean(mine.querySelector(".bl-name b")?.textContent)).toBe(name);
    expect(board.querySelectorAll(".bl-remove")).toHaveLength(0); expect(board.querySelector(".bl-gone")).toBeNull();
    expect(board.querySelectorAll(".bl-open")).toHaveLength(0); expect(board.querySelector(".bl-actions")).toBeNull(); // seit v443: „Meine Gespräche“ steht im Menü, die Rangliste hat keine Knopf-Spalte
    await settle(400); expect(forbidden()).toEqual([]);
  }, 90_000);

  it("Willkommensmail: Agenten bekommen ihre eigene Mail im Du; unter E-Mails → Vorlagen steht „Agenten“", async () => {
    const created = await call("leadops.createMember", { firstName: "Timo", lastName: "Telefon", email: "timo.telefon@tanesco-demo.de", password: "Agent-2026!x", kind: "agent", agentName: "Timo Telefon", status: "aktiv", welcomeMail: true });
    expect(table("emailEvents").filter((row) => row.membershipId === created.membershipId).sort((a, b) => a.id - b.id).map((row) => String(row.subject))[0]).toBe("Dein Zugang zu deinen Gesprächen, Timo");
    const root = await open("page=E-Mails", 2600);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".em-tabs[role=tablist] button")).find((node) => clean(node.textContent).startsWith("Vorlagen")), 900);
    const group = root.querySelector('.em-aud [role="group"]')!;
    expect(Array.from(group.querySelectorAll("button")).map((node) => clean(node.textContent))).toEqual(["Kunden", "Vertriebler", "Admin", "Qualitätskontrolle", "Agenten"]);
    await click(buttonWith(group, "Agenten"), 500);
    expect(clean(root.querySelector(".em-tpl .em-tpl-title small")?.textContent)).toBe("Willkommensmail für Agenten");
    expect(clean(root.querySelector(".em-tpl .email-preview")?.textContent)).toContain("Meine Gespräche");
  }, 60_000);
});
