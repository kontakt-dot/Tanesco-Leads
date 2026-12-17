import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";
import { outageWaitNote } from "../../../../shared/call-outage";

/**
 * Version 507 – 14.12., 13:01: „Transkription (OpenAI) fehlgeschlagen: HTTP 429 … no credits remaining“ – „habs aufgeladen, ich will, dass diese Leads nochmal
 * kontrolliert werden“. Rote Warnung, solange der KI-Dienst ausfällt; „Fehlgeschlagene neu bewerten“ auf einen Klick. Alle Werte sind die erfundenen der Vorschau.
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
const NO_CREDITS = 'Transkription (OpenAI) fehlgeschlagen: HTTP 429 {"error":{"message":"You have no credits remaining.","type":"insufficient_quota"}}';
/** Gespräche von heute mit Text – die stehen in der Liste (Zeitraum wie beim Öffnen) */
const todaysCalls = () => { const start = new Date(); start.setHours(0, 0, 0, 0); return table("callRecords").filter((row) => row.transcript && row.status === "bewertet" && new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()); };

describe("Version 507 – KI-Dienst fällt aus", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Fehlgeschlagene neu bewerten“: ein Klick bewertet alle fehlgeschlagenen Gespräche der Liste neu", async () => {
    const [failed] = todaysCalls(); expect(failed).toBeTruthy();
    Object.assign(failed, { status: "fehlgeschlagen", error: NO_CREDITS, decision: "offen", score: null });
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button"))); await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-failed-line"))); // v523: steht in der Zentrale
    const line = root.querySelector(".gq-failed-line")!;
    expect(clean(line.querySelector("b")?.textContent)).toMatch(/^\d+ Gespräche? (ist|sind) fehlgeschlagen$/);
    const button = Array.from(line.querySelectorAll("button")).find((node) => clean(node.textContent) === "Fehlgeschlagene neu bewerten");
    await click(button, 1500);
    await until(() => table("callRecords").find((row) => row.id === failed.id)?.status === "bewertet");
    expect(table("callRecords").find((row) => row.id === failed.id)).toMatchObject({ status: "bewertet", error: null });
  }, 60_000);

  it("rote Warnung im Dashboard und über der Liste, solange Gespräche auf den KI-Dienst warten; der Knopf „KI heute“ sagt es auch", async () => {
    const [waiting] = todaysCalls(); expect(waiting).toBeTruthy();
    Object.assign(waiting, { status: "transkribiert", error: `${outageWaitNote("guthaben", "OpenAI")} (${NO_CREDITS})`, decision: "offen", score: null });
    const list = await open("page=Gespräche", 3000); await until(() => Boolean(list.querySelector(".cq-outage-warning")));
    expect(clean(list.querySelector(".cq-outage-warning strong")?.textContent)).toBe("Die KI kann gerade keine Gespräche bewerten: Guthaben bei OpenAI leer.");
    expect(clean(list.querySelector(".cq-outage-warning p")?.textContent)).toContain("1 Gespräch wartet – es geht nichts verloren. Beim Dienst Guthaben aufladen – danach geht es von selbst weiter");
    expect(clean(list.querySelector(".cq-ai.is-outage")?.textContent)).toBe("Guthaben bei OpenAI leer · 1 Gespräch wartet");
    cleanup();
    const board = await open("page=Dashboard", 3000); await until(() => Boolean(board.querySelector(".cq-outage-warning")));
    expect(clean(board.querySelector(".cq-outage-warning strong")?.textContent)).toBe("Die KI kann gerade keine Gespräche bewerten: Guthaben bei OpenAI leer.");
  }, 60_000);
});
