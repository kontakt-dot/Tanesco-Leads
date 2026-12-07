import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { orderRoutes, passOnOverview, type PassOn } from "../../../../shared/order-route";

/**
 * Version 448 – Wünsche vom 07.12.:
 * 1. „Du musst unten die Felder der Einarbeitung und die Aufnahme zusammen machen – wenn der Agent die Maske öffnet, muss er sonst immer runter
 *    scrollen. Das ist nicht gut von der Haptik her.“ → rechts oben ein Kasten: „Aufnahme anhören“ und direkt darunter „Entscheidung“.
 * 2. „Ich hab hier die Kette ausgemacht, aber unten erscheinen noch Dinge.“ → ohne zweite Station keine Übersicht „Wann ein Lead weitergeht“.
 * Alle Namen sind erfundene der Vorschau.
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
const config = () => table("callQaConfigs")[0];
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const autoCall = (decision: string) => table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === decision && !["test", "datei", "link"].includes(row.provider))!;
const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const busiestAgent = () => { const counts = new Map<string, number>(); for (const row of table("callRecords")) if (row.agentName) counts.set(String(row.agentName), (counts.get(String(row.agentName)) ?? 0) + 1); return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0]; };

describe("Version 448 – Aufnahme und Entscheidung zusammen", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("rechts oben ein Kasten: „Aufnahme anhören“, direkt darunter „Entscheidung“ mit Einarbeitung, Knöpfen und Notiz – links Ergebnis und Angaben", async () => {
    config().trainingMode = true; config().trainingSince = new Date(); config().autoDeliver = false;
    const target = autoCall("freigegeben"); expect(target).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-side .gq-decide")));
    const stage = root.querySelector(".gq-call-stage")!; const top = stage.querySelector(":scope > .gq-call-top")!;
    // im Raster: Ergebnis, Kasten, Angaben, Zusammenfassung – auf schmalen Bildschirmen steht der Kasten so direkt unter dem Ergebnis
    expect(Array.from(top.children).map((node) => node.className).slice(0, 3)).toEqual(["gq-call-main", "gq-call-side", "gq-call-facts"]);
    const side = top.querySelector(":scope > .gq-call-side")!; const player = side.querySelector(":scope > .gq-player")!; const decide = side.querySelector(":scope > .gq-decide")!;
    expect(player.nextElementSibling).toBe(decide); expect(clean(player.querySelector(":scope > b")?.textContent)).toBe("Aufnahme anhören");
    expect(decide.getAttribute("aria-label")).toBe("Entscheidung"); expect(clean(decide.querySelector(":scope > .gq-decide-title")?.textContent)).toBe("Entscheidung");
    // Einarbeitung mit dem Vorschlag der KI, darunter die Knöpfe und die Notiz – alles im Kasten bei der Aufnahme
    const advice = decide.querySelector(".tr-advice")!; const row = decide.querySelector(".gq-decide-row")!; const note = decide.querySelector<HTMLInputElement>('input[aria-label="Notiz zur Entscheidung"]')!;
    expect(clean(advice.textContent)).toContain("Einarbeitung:"); expect(clean(advice.textContent)).toContain("Vorschlag der KI: Freigeben");
    expect(follows(advice, row)).toBe(true); expect(follows(row, note)).toBe(true);
    expect(Array.from(row.querySelectorAll(".gq-choices .gq-choice")).map((node) => clean(node.textContent))).toEqual(["Freigeben", "Freigeben & verkaufen", "Zur Prüfung", "Zurückweisen"]);
    // darunter „Lead zu diesem Gespräch“: was die Entscheidung bewirkt, der Lead, die Werkzeuge – vor Prüffragen und Kriterien
    const lead = root.querySelector<HTMLElement>("section.gq-lead-panel")!; expect(lead).toBeTruthy();
    expect(clean(lead.querySelector("h2")?.textContent)).toBe("Lead zu diesem Gespräch"); expect(clean(lead.querySelector(".gq-panel-head p")?.textContent)).toContain("Leads werden gerade nur empfangen");
    expect(lead.querySelector(".gq-lead-line")).toBeTruthy(); expect(lead.querySelector(".gq-decide-foot")).toBeTruthy(); expect(lead.querySelector(".gq-choices")).toBeNull();
    expect(follows(stage, lead)).toBe(true); expect(follows(lead, root.querySelector('section[aria-label="Prüffragen"]')!)).toBe(true);
    // anders als die KI: der Kasten für die Notiz öffnet sich gleich dort – bei der Aufnahme
    await click(choice(root, "Zurückweisen"), 500);
    expect(side.querySelector(".ka-box")).toBeTruthy(); expect(follows(row, side.querySelector(".ka-box")!)).toBe(true);
    await click(Array.from(side.querySelectorAll<HTMLButtonElement>(".ka-box button")).find((node) => clean(node.textContent) === "Abbrechen"), 400);
    expect(side.querySelector(".ka-box")).toBeNull();
    // wie die KI: gleich gespeichert
    await click(choice(root, "Freigeben"), 1200);
    const saved = table("callRecords").find((item) => item.id === target.id)!; expect(saved.decision).toBe("freigegeben"); expect(saved.decidedBy).toBe("manuell");
    await until(() => Boolean(root.querySelector(".gq-call-side .gq-decided-at")));
    expect(clean(root.querySelector(".gq-call-side .gq-decided-at")?.textContent)).toMatch(/^Freigegeben am /);
  }, 60_000);

  it("beim Öffnen steht das Gespräch oben im Fenster – „Alle Gespräche“ darüber; einmal je Gespräch, nicht bei jedem Neuladen", async () => {
    const seen: Array<{ node: Element; options: unknown }> = [];
    const proto = Element.prototype as unknown as { scrollIntoView?: (options?: unknown) => void }; const original = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element, options?: unknown) { seen.push({ node: this, options }); };
    try {
      const target = autoCall("freigegeben");
      const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-side")));
      await settle(1200); // Angaben werden nachgeladen (z. B. die Zeiten) – das Fenster springt dabei nicht noch einmal
      const detail = root.querySelector(".gq-detail")!; expect(detail.firstElementChild?.classList.contains("gq-detail-bar")).toBe(true); // „Alle Gespräche“ steht ganz oben
      expect(seen.filter((item) => item.node === detail)).toEqual([{ node: detail, options: { block: "start" } }]);
    } finally { proto.scrollIntoView = original; }
  }, 60_000);

  it("ohne Einarbeitung genauso: die Knöpfe stehen im Kasten bei der Aufnahme – ein Agent sieht dort nur die Aufnahme", async () => {
    config().trainingMode = false;
    const target = autoCall("pruefen") ?? autoCall("freigegeben");
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-side .gq-decide")));
    expect(root.querySelector(".gq-call-side .tr-advice")).toBeNull(); expect(root.querySelectorAll(".gq-call-side .gq-choices .gq-choice").length).toBeGreaterThanOrEqual(3);
    expect(root.querySelectorAll(".gq-choices").length).toBe(1); // nur einmal – nicht noch unten
    cleanup();
    // Agent: anhören ja, entscheiden nein – im Kasten nur die Aufnahme
    const name = busiestAgent();
    const created = await call("leadops.createMember", { firstName: "Ada", lastName: "Agentin", email: "ada.agentin@tanesco-demo.de", password: "Agentin-2026!x", kind: "agent", agentName: name, status: "aktiv" });
    await call("auth.impersonate", { membershipId: created.membershipId });
    const own = table("callRecords").find((row) => row.agentName === name)!;
    const detail = await open(`page=Gespräche&callId=${own.id}`, 3000); await until(() => Boolean(detail.querySelector(".gq-call-side")));
    expect(detail.querySelector(".gq-call-side .gq-player")).toBeTruthy(); expect(detail.querySelector(".gq-call-side .gq-decide")).toBeNull();
    expect(detail.querySelector('[aria-label="Entscheidung treffen"]')).toBeNull(); expect(detail.querySelector(".gq-lead-panel")).toBeNull();
  }, 60_000);

  it("Auslieferungen: hat keine Kette eine zweite Station, steht keine Übersicht „Wann ein Lead weitergeht“", async () => {
    type Chain = { id: number; orderId: number | null; categoryId: number; status: string; stops: Array<{ id: number; position: number; buyerName: string; buyerUserId: number | null; unitPrice: string | number; active: boolean; orderStop: boolean; maxLeads: number | null; passOn: PassOn[] }> };
    const chains = await call("leadops.listDeliveryChains") as Chain[];
    const categoriesOf = (order: Row) => Array.isArray(order.categoryIds) ? order.categoryIds.filter((id: unknown): id is number => typeof id === "number") : [order.categoryId];
    const single = table("orders").find((order) => { const own = chains.filter((chain) => chain.orderId === order.id); return own.length > 0 && own.every((chain) => chain.stops.filter((stop) => stop.active).length === 1); });
    const multi = table("orders").find((order) => chains.some((chain) => chain.orderId === order.id && chain.status === "aktiv" && chain.stops.filter((stop) => stop.active).length >= 2));
    expect(single).toBeTruthy(); expect(multi).toBeTruthy();
    expect(passOnOverview(orderRoutes(chains.filter((chain) => chain.orderId === single!.id), categoriesOf(single!)))).toEqual([]);
    const root = await open("page=Bestellungen&overview=1"); await until(() => root.querySelectorAll(".order-route").length > 0);
    const rowOf = (order: Row) => Array.from(root.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes(String(order.orderNumber)));
    expect(rowOf(single!)?.querySelector(".order-route")).toBeTruthy(); expect(rowOf(single!)?.querySelector(".order-route-rules")).toBeNull();
    expect(rowOf(multi!)?.querySelector(".order-route-rules")).toBeTruthy();
  }, 60_000);
});
