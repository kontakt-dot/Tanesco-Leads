import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 418 – „Wieso steht einmal der Name einer Person und einmal Wattfox GmbH?“: In der Spalte „Käufer“ heißt ein Käufer überall gleich
 * (Firmenname). Nach einer Absage über die Bestellung ist eine Zuordnung aus „Käufer zuordnen“ weg. Alle Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const type = async (node: Element | null | undefined, value: string, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

/** Der Käufer der Vorschau mit Schnittstelle (Photovoltaik) – ein Konto mit Personennamen und Firma. */
function buyer() {
  const endpoint = table("deliveryEndpoints")[0];
  const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!;
  const user = table("users").find((row) => row.id === membership.userId)!;
  return { endpoint, user };
}
const freshLead = (categoryId: number) => table("leads").find((row) => row.status === "genehmigt" && row.kind !== "vertrieb" && row.categoryId === categoryId && !row.assignedUserId && !table("leadDeliveries").some((item) => item.leadId === row.id))!;

describe("Version 418 – Spalte „Käufer“ mit Firmennamen; nach einer Absage keine Zuordnung mehr", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Käufer zuordnen“: in der Liste steht der Firmenname – nicht der Name der Person hinter dem Konto", async () => {
    const { endpoint, user } = buyer(); expect(user.company).toBeTruthy(); expect(user.name).toBeTruthy();
    const lead = freshLead(endpoint.categoryId); expect(lead).toBeTruthy();
    await call("leadops.assignLeadsToMember", { publicIds: [lead.publicId], userId: user.id });
    const listed = await call("leadops.listLeadsPaged", { query: lead.publicId, pageSize: -1 });
    expect(listed.rows.find((item: Row) => item.publicId === lead.publicId)?.buyerName).toBe(user.company);
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    await type(root.querySelector(".lt-search input"), String(lead.publicId));
    await until(() => root.querySelectorAll(".lt-row[data-lead]").length === 1 && Boolean(root.querySelector(`.lt-row[data-lead="${lead.publicId}"]`)));
    const cell = clean(root.querySelector(`.lt-row[data-lead="${lead.publicId}"] .lt-c.lt-buyer`)?.textContent);
    expect(cell).toContain(user.company); expect(cell).not.toContain(user.name);
  }, 60_000);

  it("Absage über die Bestellung („duplicate“): „Dublette“, die Zuordnung aus „Käufer zuordnen“ ist weg – der Name bleibt der Firmenname", async () => {
    const { endpoint, user } = buyer();
    const lead = freshLead(endpoint.categoryId); lead.postcode = "01067"; // die Vorschau lehnt Postleitzahlen mit 0 vorn ab („duplicate“)
    await call("leadops.assignLeadsToMember", { publicIds: [lead.publicId], userId: user.id });
    expect(table("leads").find((row) => row.id === lead.id)!.assignedUserId).toBe(user.id);
    const order = await call("leadops.createOrder", { name: "Zuordnung weg", buyerName: user.company, categoryId: endpoint.categoryId, quantity: 5, unitPrice: 30, status: "aktiv" });
    await call("leadops.saveOrderWorkspace", { orderId: order.orderId, name: "Zuordnung weg", buyerName: user.company, buyerUserId: user.id, categoryId: endpoint.categoryId, categoryIds: [endpoint.categoryId], quantity: 5, unitPrice: 30, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: true, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
    const result = await call("leadops.deliverLead", { publicId: lead.publicId, orderId: order.orderId });
    expect(result.result).toBe("abgelehnt");
    const after = table("leads").find((row) => row.id === lead.id)!;
    expect(after.status).toBe("dublette"); expect(after.assignedUserId ?? null).toBeNull();
    expect(table("leadStatusEvents").some((row) => row.leadId === lead.id && row.note === `Zuordnung zu ${user.company} aufgehoben – der Lead liegt bei keinem Käufer.`)).toBe(true);
    const listed = await call("leadops.listLeadsPaged", { query: lead.publicId, pageSize: -1 });
    expect(listed.rows.find((item: Row) => item.publicId === lead.publicId)?.buyerName).toBe(user.company);
  }, 60_000);

  it("die Zuständigkeit eines Teammitglieds bleibt – auch nach einer Absage", async () => {
    const { endpoint, user } = buyer();
    const teamMembership = table("memberships").find((row) => row.partnerType === "intern" && row.status === "aktiv")!; expect(teamMembership).toBeTruthy();
    const lead = freshLead(endpoint.categoryId); lead.postcode = "01069";
    await call("leadops.assignLeadsToMember", { publicIds: [lead.publicId], userId: teamMembership.userId });
    expect(table("leads").find((row) => row.id === lead.id)!.status).toBe("genehmigt");
    const order = await call("leadops.createOrder", { name: "Team bleibt", buyerName: user.company, categoryId: endpoint.categoryId, quantity: 5, unitPrice: 30, status: "aktiv" });
    await call("leadops.saveOrderWorkspace", { orderId: order.orderId, name: "Team bleibt", buyerName: user.company, buyerUserId: user.id, categoryId: endpoint.categoryId, categoryIds: [endpoint.categoryId], quantity: 5, unitPrice: 30, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: true, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
    await call("leadops.deliverLead", { publicId: lead.publicId, orderId: order.orderId });
    const after = table("leads").find((row) => row.id === lead.id)!;
    expect(after.status).toBe("dublette"); expect(after.assignedUserId).toBe(teamMembership.userId);
  }, 60_000);
});
