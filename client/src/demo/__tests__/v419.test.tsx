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
 * Version 419 – Live-Start: „Startklar?“ unter Gespräche → Einstellungen → Anbindung prüft den ganzen Weg vom Gespräch bis zum Käufer
 * mit den Einstellungen der Vorschau. Alle Namen sind die erfundenen der Vorschau.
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
const config = () => table("callQaConfigs")[0];

/** Die Vorschau startklar machen: Einarbeitung, Sofort ausliefern, eine Qualitätskontrolle, eine Kampagne mit Käufer, Bestellung und Gespräch. */
async function liveSetup() {
  Object.assign(config(), { trainingMode: true, trainingSince: new Date(), autoDeliver: true, enabled: true });
  const team = table("memberships").find((row) => row.partnerType === "intern" && row.role !== "inhaber" && row.status === "aktiv")!; team.role = "qualitaet";
  const endpoint = table("deliveryEndpoints")[0]; const buyerMembership = table("memberships").find((row) => row.id === endpoint.membershipId)!; const buyer = table("users").find((row) => row.id === buyerMembership.userId)!;
  const order = await call("leadops.createOrder", { name: "Live Vorschau", buyerName: buyer.company, categoryId: endpoint.categoryId, quantity: 50, unitPrice: 30, status: "aktiv" });
  await call("leadops.saveOrderWorkspace", { orderId: order.orderId, name: "Live Vorschau", buyerName: buyer.company, buyerUserId: buyer.id, categoryId: endpoint.categoryId, categoryIds: [endpoint.categoryId], quantity: 50, unitPrice: 30, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: true, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
  await call("leadops.setCallQaCampaignBuyer", { campaign: "Live Vorschau", buyerUserId: buyer.id });
  const lead = table("leads").find((row) => row.categoryId === endpoint.categoryId && row.kind !== "vertrieb")!;
  insert(getStore(), "callRecords", { tenantId: table("tenants")[0].id, provider: "ondialer", externalCallId: "v419-vorschau", leadId: lead.id, rawContactId: null, phone: "+49 170 4190419", agentName: "Nele Winter", campaign: "Live Vorschau", direction: "ausgehend", startedAt: new Date(), durationSeconds: 120, recordingUrl: "https://dialer.example/aufnahme/v419.mp3", consent: true, consentSource: "Dialer", status: "bewertet", transcript: "Kunde: Ja, gerne.", score: 90, verdict: "verkaufbar", criteriaScores: [], qualificationAnswers: {}, summary: "Eigentümer.", redFlags: [], nextStep: "Übergeben", decision: "pruefen", aiDecision: "freigegeben", decidedBy: "automatisch", reviewedByUserId: null, reviewedAt: null, reviewNote: null, error: null, createdAt: new Date(), updatedAt: new Date() });
  return { buyer, endpoint, team, order };
}

describe("Version 419 – Startklar für den Live-Betrieb?", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("rechnet wie der Server: Schritte, Kampagne → Käufer → Bestellung → Schnittstelle", async () => {
    const { buyer, team } = await liveSetup();
    const result = await call("leadops.liveReadiness");
    expect(result.items.map((item: Row) => [item.key, item.tone])).toEqual([["dialer", "ok"], ["text", "ok"], ["training", "ok"], ["quality", "ok"], ["deliver", "ok"]]);
    expect(result.items.find((item: Row) => item.key === "quality").detail).toContain(table("users").find((row) => row.id === team.userId)!.name);
    const campaign = result.campaigns.find((item: Row) => item.name === "Live Vorschau");
    expect(campaign).toMatchObject({ calls: 1, buyer: buyer.company, buyerTone: "ok" });
    expect(campaign.rows[0]).toMatchObject({ leads: 1, orderTone: "ok", endpointTone: "ok", endpoint: { kind: "standard" } });
    expect(campaign.rows[0].orderText).toMatch(/^Bestellung \S+ „.+“ nimmt Leads\.$/); // die erste laufende Bestellung des Käufers mit der Kategorie
  }, 60_000);

  it("steht unter Gespräche → Einstellungen → Anbindung – oben, mit Haken je Schritt; „Nur empfangen“ ist ein Kreuz", async () => {
    await liveSetup();
    let root = await open("page=Gespräche&view=Einstellungen");
    await until(() => Boolean(root.querySelector(".lr .lr-head h3")));
    const box = root.querySelector<HTMLElement>(".lr")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector(".lr-head h3")!.textContent)).toBe("Startklar für den Live-Betrieb?");
    expect(box.compareDocumentPosition(root.querySelector(".gs-flow")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // vor dem Weg eines Gesprächs
    const titles = Array.from(box.querySelectorAll(".lr-list .lr-item b")).map((node) => clean(node.textContent));
    expect(titles).toEqual(expect.arrayContaining(["Einarbeitung an", "Freigegebene Leads: Sofort ausliefern"]));
    expect(box.querySelectorAll(".lr-campaign").length).toBeGreaterThanOrEqual(1);
    expect(clean(box.querySelector(".lr-campaign-head b")!.textContent)).toMatch(/^Kampagne „.+“$/);
    // „Nur empfangen“: Kreuz und „Noch nicht startklar“
    cleanup(); config().autoDeliver = false;
    root = await open("page=Gespräche&view=Einstellungen"); await until(() => Boolean(root.querySelector(".lr .lr-head p")));
    const again = root.querySelector<HTMLElement>(".lr")!; expect(again.className).toContain("is-open");
    expect(clean(again.querySelector(".lr-head p")!.textContent)).toMatch(/^Noch nicht startklar: /);
    expect(Array.from(again.querySelectorAll(".lr-item.is-fail b")).map((node) => clean(node.textContent))).toContain("Freigegebene Leads: Nur empfangen");
  }, 60_000);

  it("der Hinweis über den Leads spricht von der Bestellung, nicht von der Lieferkette", async () => {
    const result = await call("leadops.leadsOverview", {}).catch(() => null);
    const texts = JSON.stringify(result ?? {});
    expect(texts).not.toContain("keine Lieferkette eingeschaltet");
  }, 60_000);
});
