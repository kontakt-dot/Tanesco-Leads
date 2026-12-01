import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 420 – „Startklar?“ urteilt je Kampagne: Die Kampagne mit festem Käufer steht oben mit „Startklar“, andere Kampagnen der Vorschau
 * (ohne Bestellung) stehen mit „Fehlt etwas“ darunter – das Urteil oben ist dann orange, nicht rot. Gespräche des eigenen Vertriebs
 * (Kaltakquise, Leads „vertrieb“) zählen nicht. Alle Namen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

async function liveSetup() {
  Object.assign(table("callQaConfigs")[0], { trainingMode: true, trainingSince: new Date(), autoDeliver: true, enabled: true });
  const team = table("memberships").find((row) => row.partnerType === "intern" && row.role !== "inhaber" && row.status === "aktiv")!; team.role = "qualitaet";
  const endpoint = table("deliveryEndpoints")[0]; const buyerMembership = table("memberships").find((row) => row.id === endpoint.membershipId)!; const buyer = table("users").find((row) => row.id === buyerMembership.userId)!;
  const order = await call("leadops.createOrder", { name: "Live Vorschau", buyerName: buyer.company, categoryId: endpoint.categoryId, quantity: 50, unitPrice: 30, status: "aktiv" });
  await call("leadops.saveOrderWorkspace", { orderId: order.orderId, name: "Live Vorschau", buyerName: buyer.company, buyerUserId: buyer.id, categoryId: endpoint.categoryId, categoryIds: [endpoint.categoryId], quantity: 50, unitPrice: 30, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: true, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
  await call("leadops.setCallQaCampaignBuyer", { campaign: "Live Vorschau", buyerUserId: buyer.id });
  const lead = table("leads").find((row) => row.categoryId === endpoint.categoryId && row.kind !== "vertrieb")!;
  const tenantId = table("tenants")[0].id;
  const callRow = (campaign: string, leadId: number, id: string) => ({ tenantId, provider: "ondialer", externalCallId: id, leadId, rawContactId: null, phone: "+49 170 4200420", agentName: "Nele Winter", campaign, direction: "ausgehend", startedAt: new Date(), durationSeconds: 120, recordingUrl: "https://dialer.example/aufnahme/v420.mp3", consent: true, consentSource: "Dialer", status: "bewertet", transcript: "Kunde: Ja, gerne.", score: 90, verdict: "verkaufbar", criteriaScores: [], qualificationAnswers: {}, summary: "Eigentümer.", redFlags: [], nextStep: "Übergeben", decision: "pruefen", aiDecision: "freigegeben", decidedBy: "automatisch", reviewedByUserId: null, reviewedAt: null, reviewNote: null, error: null, createdAt: new Date(), updatedAt: new Date() });
  insert(getStore(), "callRecords", callRow("Live Vorschau", lead.id, "v420-vorschau"));
  // eigener Vertrieb: ein Lead „vertrieb“ mit Gespräch in einer Kaltakquise-Kampagne
  const own = insert(getStore(), "leads", { ...lead, id: undefined, publicId: "KA420VORSCHAU", kind: "vertrieb", status: "neu", metadata: {} }) as Row;
  insert(getStore(), "callRecords", callRow("Kaltakquise: Vorschau 420", own.id, "v420-kalt"));
  return { buyer };
}

describe("Version 420 – „Startklar?“ je Kampagne", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("rechnet wie der Server: Kampagne mit Käufer zuerst und „Startklar“; Kaltakquise zählt nicht; oben orange, wenn eine andere Kampagne nicht passt", async () => {
    await liveSetup();
    const result = await call("leadops.liveReadiness");
    expect(result.campaigns[0]).toMatchObject({ name: "Live Vorschau", state: "ok", stateText: "Startklar" });
    expect(result.campaigns.some((item: Row) => item.name === "Kaltakquise: Vorschau 420")).toBe(false);
    if (result.campaigns.some((item: Row) => item.state === "fail")) expect(result).toMatchObject({ ready: true, state: "warn" });
    expect(result.summary).toMatch(/^Startklar/);
  }, 60_000);

  it("in der Oberfläche: Urteil je Kampagne als Etikett, oben orange statt rot", async () => {
    await liveSetup();
    const root = await open("page=Gespräche&view=Einstellungen");
    await until(() => Boolean(root.querySelector(".lr .lr-chip")));
    const box = root.querySelector<HTMLElement>(".lr")!;
    const first = box.querySelector(".lr-campaign")!;
    expect(clean(first.querySelector(".lr-campaign-head b")!.textContent)).toBe("Kampagne „Live Vorschau“");
    expect(clean(first.querySelector(".lr-chip")!.textContent)).toBe("Startklar");
    const chips = Array.from(box.querySelectorAll(".lr-chip")).map((node) => clean(node.textContent));
    if (chips.includes("Fehlt etwas")) { expect(box.className).toContain("is-partial"); expect(box.querySelector(".lr-state.is-warn")).toBeTruthy(); }
    expect(clean(box.querySelector(".lr-head p")!.textContent)).toMatch(/^Startklar/);
  }, 60_000);
});
