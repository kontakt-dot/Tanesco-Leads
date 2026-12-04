import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 412 – Wünsche vom 01.12.: Dashboard mit dem Stundenverlauf vor der Karte; im Kundenbereich unter „Bestellungen“ alle
 * Lead-Kategorien der Bestellung; „Personen & Partner“ mit Zurück-Knopf. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 412 – Wünsche vom 01.12.", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Dashboard: der Stundenverlauf steht vor der Karte „Wo fließen die Leads?“", async () => {
    const root = await open("page=Dashboard", 3000);
    await until(() => Boolean(root.querySelector("#dashboard-stundenverlauf") && root.querySelector("#dashboard-karte")));
    const ids = Array.from(root.querySelectorAll<HTMLElement>("[id^='dashboard-']")).map((node) => node.id).filter((id) => ["dashboard-bestellverteilung", "dashboard-stundenverlauf", "dashboard-karte", "dashboard-lead-puls"].includes(id));
    expect(ids).toEqual(["dashboard-bestellverteilung", "dashboard-stundenverlauf", "dashboard-karte", "dashboard-lead-puls"]);
  }, 30_000);

  it("Kundenbereich → Bestellungen: alle Lead-Kategorien der Bestellung, nicht nur die erste", async () => {
    // ein Käufer mit Bestellung: die Bestellung bekommt eine zweite Lead-Kategorie (wie unter „Bestellung“ mit mehreren Sparten)
    const config = table("orderOperationalConfigs").find((row) => row.buyerUserId && table("memberships").some((member) => member.userId === row.buyerUserId && member.partnerType === "käufer" && member.status === "aktiv"))!; expect(config).toBeTruthy();
    const order = table("orders").find((row) => row.id === config.orderId)!;
    const first = table("leadCategories").find((row) => row.id === order.categoryId)!; const second = table("leadCategories").find((row) => row.id !== order.categoryId && !row.isTemplate)!;
    config.categoryIds = [order.categoryId, second.id];
    const membership = table("memberships").find((member) => member.userId === config.buyerUserId)!;
    const settings = table("memberOperationalSettings").find((row) => row.membershipId === membership.id); if (settings) settings.visibleAreas = null; // Standard-Seiten (mit „Bestellungen“)
    await call("auth.impersonate", { membershipId: membership.id });
    expect((await call("leadops.customerAccess")).pages).toContain("Bestellungen");
    const mine = (await call("leadops.customerOrders")).find((row: Row) => row.id === order.id);
    expect(mine.categories.map((category: Row) => category.name)).toEqual([first.name, second.name]); expect(mine.categoryName).toBe(`${first.name}, ${second.name}`);
    const root = await open("page=Bestellungen");
    await until(() => Boolean(root.querySelector(".cw-orders tbody tr")));
    expect(Array.from(root.querySelectorAll(".cw-orders thead th")).map((node) => clean(node.textContent))).toContain("Lead-Kategorien");
    const row = Array.from(root.querySelectorAll<HTMLElement>(".cw-orders tbody tr")).find((node) => clean(node.textContent).includes(order.orderNumber))!; expect(row).toBeTruthy();
    expect(Array.from(row.querySelectorAll(".cw-cats .cw-cat")).map((node) => clean(node.lastChild?.textContent))).toEqual([first.name, second.name]);
  }, 30_000);

  it("„Personen & Partner“: oben links „Zurück zu den Kunden“ (vom Team aus „Zurück zum Team“) – den Knopf „Kundenliste“ gibt es nicht mehr", async () => {
    const root = await open("page=Kunden&view=Partnerprofile");
    expect(clean(root.querySelector("h1")!.textContent)).toBe("Personen & Partner");
    const back = root.querySelector<HTMLButtonElement>("button.pp-back")!; expect(back).toBeTruthy(); expect(clean(back.textContent)).toBe("Zurück zu den Kunden");
    expect(back.compareDocumentPosition(root.querySelector("header.page-intro")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // über dem Kopf
    expect(Array.from(root.querySelectorAll("button")).some((node) => clean(node.textContent) === "Kundenliste")).toBe(false);
    cleanup(); const team = await open("page=Team&view=Partnerprofile");
    expect(clean(team.querySelector("button.pp-back")!.textContent)).toBe("Zurück zum Team");
  }, 30_000);

  it("Team: die Texte nennen die Qualitätskontrolle", async () => {
    const root = await open("page=Team");
    expect(clean(root.querySelector(".page-intro p")!.textContent)).toBe("Owner, Admins, Vertriebler, Qualitätskontrolle und Agenten – wer bei dir mitarbeitet und Zugang zur Plattform hat."); // v438: Agenten
    expect(clean(root.querySelector(".bn-section-head p")!.textContent)).toBe("Owner, Admins, Vertriebler, Qualitätskontrolle und Agenten mit Zugang zur Plattform.");
  }, 30_000);
});
