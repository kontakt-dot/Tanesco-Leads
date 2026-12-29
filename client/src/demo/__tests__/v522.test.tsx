import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 522 – Wunsch vom 17.12., 13:41: „das mit Wärmekraft passt, ich will auch dass man es als erledigt markieren kann“.
 * Ein Gespräch der zweiten Kampagne hängt am Lead, der beim ersten Käufer liegt → „Erledigt“ lässt ihn dort, nichts wird geschickt;
 * am Gespräch „zurücknehmen“. Alle Namen erfunden.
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
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;

/** Zwei Käufer mit je einer Kampagne; ein Lead liegt beim ersten; ein Gespräch jeder Kampagne hängt an ihm (so stand es bis v519). */
function scene() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const calls = table("callRecords").filter((row) => row.transcript && row.status === "bewertet" && new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime());
  const lead = table("leads").find((row) => row.kind !== "vertrieb" && row.phone && row.status !== "deaktiviert");
  expect(calls.length).toBeGreaterThanOrEqual(2); expect(lead).toBeTruthy();
  const firstId = nextId("users"); table("users").push({ id: firstId, name: "Erika Erst", company: "Erster Käufer V520", email: "erst@kunde.example", role: "user", createdAt: new Date() });
  const secondId = firstId + 1; table("users").push({ id: secondId, name: "Willi Zweit", company: "Zweiter Käufer V520", email: "zweit@kunde.example", role: "user", createdAt: new Date() });
  const tenantId = lead!.tenantId;
  table("callQaCampaigns").push({ id: nextId("callQaCampaigns"), tenantId, name: "Erste V520", buyerUserId: firstId, createdAt: new Date() }, { id: nextId("callQaCampaigns") + 1, tenantId, name: "Zweite V520", buyerUserId: secondId, createdAt: new Date() });
  Object.assign(lead!, { status: "zugewiesen", assignedUserId: firstId });
  const deliveries = table("leadDeliveries"); for (let index = deliveries.length - 1; index >= 0; index -= 1) if (deliveries[index].leadId === lead!.id) deliveries.splice(index, 1); // nur die eine Lieferung an den ersten Käufer
  for (const call of table("callRecords")) if (call.leadId === lead!.id) call.leadId = null; // keine weiteren Gespräche an diesem Lead
  table("leadDeliveries").push({ id: nextId("leadDeliveries"), tenantId, leadId: lead!.id, buyerName: "Erster Käufer V520", unitPrice: 0, result: "angenommen", occurredAt: new Date(Date.now() - 3_600_000), chainId: null, stopId: null, orderId: null });
  const [firstCall, secondCall] = [...calls].sort((a, b) => a.id - b.id);
  Object.assign(firstCall, { campaign: "Erste V520", decision: "freigegeben", leadId: lead!.id, rawContactId: null, phone: lead!.phone });
  Object.assign(secondCall, { campaign: "Zweite V520", decision: "freigegeben", leadId: lead!.id, rawContactId: null, phone: lead!.phone });
  return { lead: lead!, firstCall, secondCall };
}

describe("Version 522 – Erledigt", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Erledigt“ lässt den Lead beim anderen Käufer – Zeile „Bleibt bei … (erledigt)“, „zurücknehmen“ macht es rückgängig", async () => {
    const { lead, secondCall } = scene();
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button"))); await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-outcome-missing"))); // v523: steht in der Zentrale
    const line = root.querySelector(".gq-outcome-line")!;
    const done = Array.from(line.querySelectorAll(".gq-outcome-missing button")).find((node) => clean(node.textContent) === "Erledigt");
    await click(done, 900);
    expect(clean(document.querySelector(".app-confirm")?.textContent)).toContain("Dieses Gespräch als erledigt markieren? Der Lead bleibt bei Erster Käufer V520 – an Zweiter Käufer V520 geht nichts.");
    await click(document.querySelector(".app-confirm .app-confirm-ok"), 1500);
    await until(() => !root.querySelector(".gq-outcome-missing"));
    expect(root.querySelector(".gq-outcome-missing")).toBeNull();
    expect(clean(root.querySelector(".gq-outcome-line")?.textContent)).toMatch(/Erledigt: 1/);
    expect(table("leads").find((row) => row.id === lead.id)?.metadata).toMatchObject({ otherCampaignCallsDone: [secondCall.id] });
    expect(table("callRecords").find((row) => row.id === secondCall.id)?.leadId).toBe(lead.id); // nichts geschickt, kein neuer Lead
    expect(await callProcedure("leadops.callOutcomeSummary", { campaign: "Zweite V520" })).toMatchObject({ otherBuyer: 0, done: 1 });
    // v577: der Knopf filtert die Liste auf die fehlgeschlagenen – für die Zeile des freigegebenen Gesprächs den Filter wieder aus (noch ein Klick)
    await click(root.querySelector(".gq-hub-button"), 900); expect(root.querySelector(".gq-hub")).toBeNull();
    await until(() => Array.from(root.querySelectorAll(".gq-outcome")).some((node) => clean(node.textContent).startsWith("Bleibt bei Erster Käufer V520 (erledigt)")));
    const row = Array.from(root.querySelectorAll(".gq-outcome")).find((node) => clean(node.textContent).startsWith("Bleibt bei Erster Käufer V520 (erledigt)"));
    expect(row).toBeTruthy();
    await click(row!.querySelector(".gq-outcome-undo"), 1500);
    await click(root.querySelector(".gq-hub-button"), 900); // die Übersicht wieder auf
    await until(() => Boolean(root.querySelector(".gq-outcome-missing")));
    expect(clean(root.querySelector(".gq-outcome-missing")?.textContent)).toContain("1 Gespräch für Zweiter Käufer V520 ging an Erster Käufer V520.");
    expect((table("leads").find((row) => row.id === lead.id)?.metadata as Record<string, unknown>).otherCampaignCallsDone).toBeUndefined();
  }, 60_000);
});
