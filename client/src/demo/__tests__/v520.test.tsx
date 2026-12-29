import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 520 – Meldung vom 17.12., 09:49: „Wir haben gestern ungefähr 150 Gespräche freigegeben, aber es sind nur 80 ausgeliefert worden bei Wattfox.“
 * 10:12: „ja wir wollen die leads an aroundhome senden und an wattfox danach das soll so funktionieren“.
 * Ein Gespräch der zweiten Kampagne hängt am Lead, der schon beim ersten Käufer liegt → Zeile „Lead liegt bei … – nicht bei …“, Zahlen über der Liste,
 * „Jetzt an … senden“ gibt dem Gespräch einen eigenen Lead. Alle Namen erfunden.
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

describe("Version 520 – erst der eine Käufer, dann der andere", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Liste und Zahlen sagen, wo der Lead liegt; „Jetzt an … senden“ gibt dem Gespräch einen eigenen Lead – der erste Lead bleibt", async () => {
    const { lead, firstCall, secondCall } = scene();
    const rows = await callProcedure("leadops.listCalls", { campaign: "Zweite V520" }) as Row[];
    expect(rows.find((row) => row.id === secondCall.id)?.leadOutcome).toMatchObject({ kind: "anderer_kaeufer", otherBuyer: "Erster Käufer V520", buyerName: "Zweiter Käufer V520" });
    expect((await callProcedure("leadops.listCalls", { campaign: "Erste V520" }) as Row[]).find((row) => row.id === firstCall.id)?.leadOutcome).toMatchObject({ kind: "beim_kaeufer" });
    expect(await callProcedure("leadops.callOutcomeSummary", { campaign: "Zweite V520" })).toMatchObject({ approved: 1, otherBuyer: 1, missingFor: [{ name: "Zweiter Käufer V520", count: 1 }] });

    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button")));
    // v577: der Knopf filtert die Liste auf die fehlgeschlagenen Gespräche – die Zeile des freigegebenen Gesprächs in der Liste deshalb vorher
    await until(() => Array.from(root.querySelectorAll(".gq-outcome.is-warn")).some((node) => clean(node.textContent) === "Ging an Erster Käufer V520 statt an Zweiter Käufer V520"));
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-outcome-line"))); // v523: steht in der Zentrale
    const line = root.querySelector(".gq-outcome-line")!;
    expect(clean(line.textContent)).toMatch(/Falscher Käufer: \d+/); expect(clean(line.textContent)).toContain("1 Gespräch für Zweiter Käufer V520 ging an Erster Käufer V520."); // v521: je Käufer eine Zeile, v522: einfache Wörter
    const button = Array.from(line.querySelectorAll("button")).find((node) => clean(node.textContent) === "An Zweiter Käufer V520 schicken"); // v521: Knopf je Käufer
    await click(button, 900);
    const ok = document.querySelector<HTMLButtonElement>(".app-confirm .app-confirm-ok"); expect(clean(document.querySelector(".app-confirm")?.textContent)).toContain("Der Lead bei Erster Käufer V520 bleibt.");
    await click(ok, 1500);
    await until(() => table("callRecords").find((row) => row.id === secondCall.id)?.leadId !== lead.id);
    const moved = table("callRecords").find((row) => row.id === secondCall.id)!;
    expect(moved.leadId).not.toBe(lead.id);
    expect(table("leads").find((row) => row.id === moved.leadId)?.metadata).toMatchObject({ sameCustomerLeadId: lead.id });
    expect(table("leads").find((row) => row.id === lead.id)).toMatchObject({ status: "zugewiesen" });
    expect(table("callRecords").find((row) => row.id === firstCall.id)?.leadId).toBe(lead.id);
    expect(await callProcedure("leadops.callOutcomeSummary", { campaign: "Zweite V520" })).toMatchObject({ otherBuyer: 0, atBuyer: 1 });
  }, 60_000);
});
