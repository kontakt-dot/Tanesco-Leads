import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 424 (02.12.) – Vorschau:
 *  1. Opt-in-Angaben („Opt In Kind“, „Opt In Proof URL“ …) stehen nicht unter „Fachfelder“ – auch nicht bei älteren Leads, bei denen sie gespeichert sind.
 *  2. „Zurück“ auf der Lead-Seite: aus der Liste zurück zur Liste (vorher sprang der Browser eine Seite zu weit, z. B. zu „Gespräche“);
 *     aus einem Gespräch heißt der Knopf „Zurück zum Gespräch“ und führt dorthin.
 *  3. Im Gespräch steht hinter der Lead-Kategorie, woher sie kommt – und die Kategorie des Leads vorn, wenn sie anders ist.
 *  4. Ein Käufer mit Bestellung bekommt die Leads der Sparte nur über die Bestellung – eine Kette ohne Bestellung überspringt ihn (wie am Server).
 * Alle Namen und Links sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").includes(text));
const address = () => new URLSearchParams(window.location.search);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 424 – Opt-in-Angaben, Zurück und die Lead-Kategorie im Gespräch", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Lead-Seite: keine „Opt In …“-Felder unter „Fachfelder“ – die Angaben des Kunden bleiben", async () => {
    const lead = table("leads").find((row) => row.kind !== "vertrieb" && row.firstName) ?? table("leads")[0];
    lead.metadata = { ...(lead.metadata ?? {}), optInNumber: "OPT-2026-000424", optInKind: "sprache", optInStatus: "unvollstaendig", optInGivenAt: "2026-12-02T08:34:07.000Z", optInProofUrl: "https://leads.example/api/opt-in/nachweis/erfunden424.pdf", pv_dachart: "Satteldach" };
    const root = await open(`page=Leads&lead=${encodeURIComponent(lead.publicId)}`);
    await until(() => clean(root.textContent).includes("Fachfelder"));
    const text = clean(root.textContent);
    expect(text).toContain("Satteldach"); expect(text).not.toMatch(/Opt In (Kind|Number|Status|Given At|Proof URL)/); expect(text).not.toContain("erfunden424");
  }, 60_000);

  it("aus der Liste: eigener Eintrag im Verlauf – „Zurück zu den Leads“ (und der Browser) führt wieder zur Liste", async () => {
    const root = await open("page=Leads");
    await until(() => root.querySelectorAll(".lt-row .lt-name").length > 0);
    await click(root.querySelector(".lt-row .lt-name"), 900);
    expect(address().get("lead")).toBeTruthy(); expect((window.history.state ?? {})["tanesco-lead"]).toBe(true);
    const back = button(root, "Zurück zu den Leads"); expect(back).toBeTruthy();
    await click(back, 900); await until(() => !address().get("lead") && root.querySelectorAll(".lt-row:not(.lt-skeleton)").length > 0);
    expect(address().get("page")).toBe("Leads"); expect(address().get("lead")).toBeNull(); expect(root.querySelectorAll(".lt-row").length).toBeGreaterThan(0);
    // derselbe Weg mit dem Zurück-Knopf des Browsers
    await click(root.querySelector(".lt-row .lt-name"), 900); expect(address().get("lead")).toBeTruthy();
    await act(async () => { window.history.back(); }); await until(() => !address().get("lead") && root.querySelectorAll(".lt-row:not(.lt-skeleton)").length > 0);
    expect(address().get("page")).toBe("Leads"); expect(root.querySelectorAll(".lt-row").length).toBeGreaterThan(0);
  }, 60_000);

  it("aus einem Gespräch („Lead öffnen“): Der Knopf heißt „Zurück zum Gespräch“ und führt dorthin", async () => {
    const call = table("callRecords").find((item) => item.leadId && table("leads").some((lead) => lead.id === item.leadId))!; expect(call).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(root.querySelector(".gq-lead-line .gq-link")));
    await click(root.querySelector(".gq-lead-line .gq-link"), 1500);
    expect(address().get("page")).toBe("Leads"); await until(() => Boolean(button(root, "Zurück zum Gespräch")));
    expect(button(root, "Zurück zum Gespräch")).toBeTruthy(); expect(button(root, "Zurück zu den Leads")).toBeUndefined();
    await click(button(root, "Zurück zum Gespräch"), 1200); await until(() => address().get("page") === "Gespräche" && Boolean(root.querySelector(".gq-lead-line")));
    expect(address().get("page")).toBe("Gespräche"); expect(address().get("callId")).toBe(String(call.id)); expect(root.querySelector(".gq-lead-line .gq-lead-id")).toBeTruthy();
  }, 60_000);

  it("Gespräch: hinter der Kategorie steht, woher sie kommt – hat der Lead eine andere, steht seine vorn", async () => {
    const pv = table("leadCategories").find((row) => /photovoltaik/i.test(row.name) && !/&/.test(row.name))!; const wp = table("leadCategories").find((row) => /w(ä|ae)rmepumpe/i.test(row.name) && !/&/.test(row.name))!;
    expect(pv && wp).toBeTruthy();
    const call = table("callRecords").find((item) => item.leadId && table("leads").some((lead) => lead.id === item.leadId))!;
    Object.assign(call, { leadCategoryId: pv.id, payload: { ...(call.payload ?? {}), category: "PV" } });
    const lead = table("leads").find((row) => row.id === call.leadId)!; lead.categoryId = pv.id;
    let root = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(root.querySelector(".gq-cat-fact")));
    expect(clean(root.querySelector(".gq-cat-fact")!.textContent)).toBe(`${pv.emoji ? `${pv.emoji} ` : ""}${pv.name} (laut Dialer)`);
    // der Lead hat eine andere Kategorie (den Kunden gab es schon): seine steht vorn, die des Gesprächs darunter
    cleanup(); lead.categoryId = wp.id;
    root = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(root.querySelector(".gq-cat-fact small")));
    const fact = root.querySelector(".gq-cat-fact")!;
    expect(clean(fact.firstChild?.textContent)).toBe(`${wp.emoji ? `${wp.emoji} ` : ""}${wp.name}`);
    expect(clean(fact.querySelector("small")!.textContent)).toBe(`im Gespräch: ${pv.emoji ? `${pv.emoji} ` : ""}${pv.name} (laut Dialer)`);
  }, 60_000);
  it("Vorschau wie Server: Ein Käufer mit Bestellung bekommt die Leads der Kategorie nur über die Bestellung – eine Kette ohne Bestellung (sogar vorn) überspringt ihn", async () => {
    const config = table("orderOperationalConfigs").find((row) => row.buyerUserId && table("deliveryChains").some((chain) => chain.orderId === row.orderId && chain.status === "aktiv"))!; expect(config).toBeTruthy();
    const order = table("orders").find((row) => row.id === config.orderId)!; const orderChain = table("deliveryChains").find((chain) => chain.orderId === order.id && chain.status === "aktiv")!;
    const created = await call("leadops.createDeliveryChain", { categoryId: orderChain.categoryId, name: "V424 Alte Kette", priority: 0, sellTarget: 1, status: "aktiv" });
    await call("leadops.addChainStop", { chainId: created.chainId, buyerUserId: config.buyerUserId, buyerName: order.buyerName, unitPrice: 10, reclamationWindowHours: 0 });
    const lead = table("leads").find((row) => row.categoryId === orderChain.categoryId && row.kind !== "vertrieb" && ["neu", "genehmigt"].includes(String(row.status)) && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id))!; expect(lead).toBeTruthy();
    const outcome = await call("leadops.deliverLead", { publicId: lead.publicId }).catch((error: Error) => ({ error: error.message }));
    expect(table("leadDeliveries").filter((row) => row.leadId === lead.id && row.chainId === created.chainId)).toEqual([]); // nie über die alte Kette
    if (!("error" in outcome)) expect(outcome.chainId).not.toBe(created.chainId); else expect(String(outcome.error)).toContain("bekommt Leads dieser Kategorie nur über die Auslieferung");
  }, 60_000);
});
