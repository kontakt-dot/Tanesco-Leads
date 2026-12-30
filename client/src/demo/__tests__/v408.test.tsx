import { trpc } from "@/lib/trpc";
import { REVENUE_HINTS } from "@/components/LiveDashboard";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 408 – Dashboard: vierte Kachel „Gesamtumsatz“; unter den Umsätzen jeder Firmenkunde und jede Plattform als eigene Zeile
 * (die Zahl oben ist ihre Summe); in „Ausgelieferte Leads“ je Seite in Worten, an wen, und welche Sparten.
 * Aroundhome wie im Partnerbereich von Aroundhome (easy Marketing): Publisher-ID und „Zugangstoken oder Link aus der Daten-API“.
 * Alle Namen, Nummern und Zugänge sind erfunden.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const submit = async (form: Element | null | undefined, wait = 1000) => { expect(form).toBeTruthy(); await act(async () => { fireEvent.submit(form!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const money = (value: number) => clean(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value));
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const said = (text: string) => (document.body.textContent ?? "").includes(text);
const forget = () => { try { for (const key of ["tanesco.dashboard-categories", "tanesco.dashboard-period", "tanesco.dashboard-custom-range"]) localStorage.removeItem(key); } catch { /* egal */ } };
/** v570: je Kunde eine Zeile in seiner Umsatz-Kachel – Name, Zahl der Leads, Geld */
const rowsOf = (tile: Element) => Array.from(tile.querySelectorAll(".db-cust-row")).map((li) => [clean(li.querySelector(".db-cust-name")?.textContent), clean(li.querySelector(".db-cust-leads > b")?.textContent), clean(li.querySelector(".db-cust-money")?.textContent)]);
const leadsWord = (count: number) => `${count.toLocaleString("de-DE")} ${count === 1 ? "Lead" : "Leads"}`;
/** Der Käufer der Vorschau mit eigener Schnittstelle (Nordlicht Energie). */
const buyer = () => { const endpoint = table("deliveryEndpoints")[0]; const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!; return { membershipId: membership.id as number, userId: membership.userId as number }; };
const accountsOf = (userId: number) => table("partnerAccounts").filter((row) => row.buyerUserId === userId);
const feedback = (root: ParentNode) => root.querySelector<HTMLElement>("section.bf")!;
const setup = (root: ParentNode) => feedback(root).querySelector<HTMLFormElement>("form.bf-setup")!;
const kinds = (root: ParentNode) => Array.from(setup(root).querySelectorAll<HTMLLabelElement>(".bf-kinds label"));
const account = (root: ParentNode) => feedback(root).querySelector<HTMLElement>(".bf-account")!;

describe("Version 408 – Dashboard: Gesamtumsatz, Zeilen je Kunde, Kategorien je Seite", () => {
  beforeEach(() => { cleanup(); resetStore(); forget(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); forget(); });

  it("viele Firmenkunden: die ersten fünf als Zeilen, der Rest auf Klick („+ n weitere anzeigen“, seit v570) – zusammen genau die Zahl oben; Gesamtumsatz = beide Teile", async () => {
    // fünf erfundene Firmenkunden mehr (Lieferungen ohne Bestellung): so stehen mehr als sechs Zeilen an
    const base = table("leadDeliveries").find((row) => row.result === "angenommen")!; const at = new Date(Date.now() - 2 * 3_600_000);
    for (let index = 1; index <= 5; index += 1) table("leadDeliveries").push({ ...base, id: 990_000 + index, buyerName: `Testkunde ${index}`, result: "angenommen", unitPrice: 10 * index, occurredAt: at, createdAt: at, stopId: null, orderId: null });
    const before = new Date(); const root = await open("page=Dashboard&period=all"); await until(() => root.querySelectorAll(".db-rail .db-stat").length === 4 && root.querySelectorAll(".db-rail .db-cust").length === 2); // v493: der Gesamtumsatz ohne Zeilen
    const split = await call("leadops.revenueSplit", { from: new Date(0), until: before });
    const firms = (split.byCompany as Array<{ name: string; revenue: number; leads: number }>).filter((row) => row.leads > 0 || row.revenue > 0); expect(firms.length).toBeGreaterThan(6);
    expect(firms.filter((row) => row.name.startsWith("Testkunde")).map((row) => row.revenue).sort((a, b) => a - b)).toEqual([10, 20, 30, 40, 50]);
    const tiles = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat"));
    const sorted = [...firms].sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.name.localeCompare(b.name, "de")); const line = (row: { name: string; revenue: number; leads: number }) => [row.name, row.leads ? row.leads.toLocaleString("de-DE") : "", money(row.revenue)];
    expect(rowsOf(tiles[1])).toEqual(sorted.slice(0, 5).map(line)); // die stärksten fünf
    const more = tiles[1].querySelector<HTMLButtonElement>(".db-cust .db-whom-more")!; expect(clean(more.textContent)).toBe(`+ ${sorted.length - 5} weitere anzeigen`);
    await click(more, 200); expect(rowsOf(tiles[1])).toEqual(sorted.map(line)); expect(clean(tiles[1].querySelector(".db-cust .db-whom-more")?.textContent)).toBe("Weniger anzeigen");
    expect(clean(tiles[1].querySelector("strong")?.textContent)).toBe(money(split.companies));
    // Gesamtumsatz: oben die Summe – seit v493 ohne die beiden Teile darunter (sie stehen in den Kacheln links daneben)
    expect(clean(tiles[3].querySelector(".db-stat-label")?.textContent)).toBe("Gesamtumsatz"); expect(clean(tiles[3].querySelector("strong")?.textContent)).toBe(money(split.total));
    expect(split.total).toBeCloseTo(split.companies + split.platforms, 2);
    expect(rowsOf(tiles[3])).toEqual([]);
    await click(tiles[3].querySelector(".info-tip-trigger"), 400); expect(clean(document.querySelector('[data-slot="popover-content"].info-tip span')?.textContent)).toBe(REVENUE_HINTS.total);
    // v570: in „Ausgelieferte Leads“ keine Kunden mehr – sie stehen in ihren Umsatz-Kacheln, jeder mit „n Leads“ (seit v464), dahinter seine Sparten (v481)
    expect(tiles[0].querySelectorAll(".db-split-who")).toHaveLength(0);
    // v581: „n Leads“ und darunter die Kategorien als eigene Zeile der Kunden-Zeile
    const lines = Array.from(tiles[1].querySelectorAll(".db-cust-row")).filter((row) => row.querySelector(".db-cust-leads > b")).map((row) => `${clean(row.querySelector(".db-cust-leads")?.textContent)}${clean(row.querySelector(".db-split-whom-cats")?.textContent)}`);
    expect(lines.length).toBeGreaterThan(1); expect(lines.every((line) => /^[\d.]+ Leads?/.test(line))).toBe(true); expect(lines.some((line) => /^[\d.]+ Leads?\d/.test(line))).toBe(true);
  }, 60_000);

  it("mit Kategorie in der Leiste: je Seite nur diese Kategorie – und alle Zahlen nur für sie", async () => {
    localStorage.setItem("tanesco.dashboard-categories", JSON.stringify([1])); // Photovoltaik
    const before = new Date(); const root = await open("page=Dashboard&period=all"); await until(() => root.querySelectorAll(".db-rail .db-stat").length === 4 && Boolean(root.querySelector(".db-rail .db-split")));
    const split = await call("leadops.revenueSplit", { from: new Date(0), until: before, categoryIds: [1] });
    expect(split.companyByCategory.every((row: { categoryId: number }) => row.categoryId === 1)).toBe(true); expect(split.platformByCategory.every((row: { categoryId: number }) => row.categoryId === 1)).toBe(true);
    const tile = root.querySelector(".db-rail .db-stat")!;
    // v481: keine Sparten-Schilder mehr unter den Seiten – je Kunde hinter seiner Zahl nur diese Sparte
    expect(tile.querySelectorAll(".db-split-cats")).toHaveLength(0);
    const name = table("leadCategories").find((row) => row.id === 1)!.name as string;
    // v484: bei genau einer Kategorie steht sie oben in der Kachel – hinter den Kunden nicht noch einmal („151 PV“ wäre dieselbe Zahl)
    expect(tile.querySelectorAll(".db-split-whom-cats")).toHaveLength(0); expect(clean(tile.querySelector(".db-stat-scope")?.textContent)).toBe(name);
    expect([...split.companyByCategory, ...split.platformByCategory].map((row: { leads: number }) => `${name}: ${leadsWord(row.leads)}`).length).toBeGreaterThan(0);
    expect(Array.from(tile.querySelectorAll(".db-split-part > b")).map((node) => clean(node.textContent))).toEqual([split.companyLeads, split.platformDelivered].map((value: number) => value.toLocaleString("de-DE")));
    expect(clean(root.querySelectorAll(".db-rail .db-stat strong")[3]?.textContent)).toBe(money(split.total));
  }, 60_000);
});

describe("Version 408 – Aroundhome wie im Partnerbereich von Aroundhome", () => {
  beforeEach(() => { cleanup(); resetStore(); });
  afterEach(() => { vi.restoreAllMocks(); cleanup(); resetStore(); });

  it("den Link aus der Daten-API einfügen: die Publisher-ID setzt sich von selbst, gespeichert wird der Token – angezeigt nur gekürzt; ein neuer Token ersetzt den alten", async () => {
    const who = buyer(); const root = await open(`page=Benutzer&member=${who.membershipId}&tab=tools`, 2400); await until(() => Boolean(setup(root)));
    await click(kinds(root)[1].querySelector("input"), 300);
    const inputs = () => Array.from(setup(root).querySelectorAll<HTMLInputElement>(".bf-fields input"));
    expect(Array.from(setup(root).querySelectorAll(".bf-fields .rd-field > span")).map((node) => clean(node.textContent))).toEqual(["Publisher-ID", "Zugangstoken oder Link aus der Daten-API"]);
    expect(inputs().map((node) => node.placeholder)).toEqual(["z. B. 1234", "Zugangstoken oder https://aaa.aroundhome.de/api/…"]);
    expect(clean(setup(root).querySelector(".bf-fields label.bf-wide small")?.textContent)).toBe("Im Partnerbereich von Aroundhome unter „Daten-API“ – ganz unten steht der Zugangstoken. Nur hier eintragen, nirgends sonst.");
    expect(clean(setup(root).querySelector(".bf-foot small")?.textContent)).toBe("Danach gleicht die Software von selbst ab – alle 15 Minuten, die letzten 180 Tage.");
    // der Link bringt die Publisher-ID mit
    await type(inputs()[1], "https://aaa.aroundhome.de/api/DemoToken7788/publisher/314159/get-orders.csv"); expect(inputs()[0].value).toBe("314159");
    await submit(setup(root), 1200); await until(() => accountsOf(who.userId).length === 1 && Boolean(account(root)));
    expect(accountsOf(who.userId)[0]).toMatchObject({ provider: "aroundhome", publisherId: "314159", accessToken: "DemoToken7788", exportUrl: "" });
    expect(account(root).textContent).not.toContain("DemoToken7788"); expect(clean(account(root).querySelector(".bf-fields label.bf-wide small")?.textContent)).toBe("Hinterlegt: ••••••••7788. Feld leer lassen, um es unverändert zu behalten.");
    const id = accountsOf(who.userId)[0].id; const listed = await call("leadops.listPartnerAccounts");
    expect(listed.aroundhome.find((row: Row) => row.id === id)).toMatchObject({ publisherId: "314159", accessToken: "••••••••7788", exportUrl: "" }); expect(JSON.stringify(listed)).not.toContain("DemoToken7788");
    // abgleichen (in der Vorschau nachgestellt)
    await click(button(account(root), "Jetzt abgleichen"), 1200); await until(() => Boolean(accountsOf(who.userId)[0].lastSyncAt)); expect(said("Vorgänge gelesen")).toBe(true);
    // ein neuer Token ersetzt den alten – die Publisher-ID bleibt; erst speichern, dann abgleichen
    const fields = () => Array.from(account(root).querySelectorAll<HTMLInputElement>(".bf-fields input"));
    await type(fields()[1], "NeuerToken4455"); expect(button(account(root), "Jetzt abgleichen")!.disabled).toBe(true); expect(button(account(root), "Zugang speichern")!.disabled).toBe(false);
    await submit(account(root).querySelector("form.bf-fields"), 1200); await until(() => accountsOf(who.userId)[0].accessToken === "NeuerToken4455");
    expect(accountsOf(who.userId)[0]).toMatchObject({ publisherId: "314159", accessToken: "NeuerToken4455", exportUrl: "" }); expect(said("Zugang gespeichert.")).toBe(true);
    await until(() => clean(account(root).querySelector(".bf-fields label.bf-wide small")?.textContent).includes("4455"));
    expect(clean(account(root).querySelector(".bf-fields label.bf-wide small")?.textContent)).toBe("Hinterlegt: ••••••••4455. Feld leer lassen, um es unverändert zu behalten."); expect(fields()[1].value).toBe("");
    // ohne Publisher-ID und ohne Link: ein Hinweis statt eines kaputten Zugangs
    await expect(call("leadops.syncAroundhomeAccount", { id: (await call("leadops.saveAroundhomeAccount", { label: "Ohne ID", publisherId: "", accessToken: "nur-token", exportUrl: "", reclaimOnCancel: false, reclaimReasonId: null, enabled: true })).id })).rejects.toThrow("Für dieses Konto fehlen Publisher-ID und Zugangstoken");
  }, 60_000);
});
