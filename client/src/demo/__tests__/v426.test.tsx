import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { countTowardsQuantity } from "../../../../shared/order-quantity";

/**
 * Version 426 (02.12.) – Vorschau:
 *  1. „Bau hier wöchentliche, monatliche und einmalige Mengen ein – und wieder unbegrenzt“: vier Knöpfe bei der Leadmenge, gespeichert mit Zeitraum,
 *     Übersicht „/ 3 diese Woche“, Auslieferung stoppt bei erreichter Wochenmenge (wie am Server).
 *  2. „Wieso wiederholt sich hier der Lead-Log?“: Lehnt der Käufer ab, steht kein „Ausgeliefert“ im Lead-Log (wie am Server).
 *  3. „Wo sind jetzt die Opt-in-Infos hin?“: Karte „Opt-in-Nachweise“ auf der Lead-Seite.
 * Alle Namen und Adressen sind erfunden.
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
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").trim() === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const orderWithBuyer = () => { const config = table("orderOperationalConfigs").find((row) => row.buyerUserId && table("deliveryChains").some((chain) => chain.orderId === row.orderId && chain.status === "aktiv"))!; const order = table("orders").find((row) => row.id === config.orderId)!; const chain = table("deliveryChains").find((row) => row.orderId === order.id && row.status === "aktiv")!; return { config, order, chain }; };
const freshLead = (categoryId: number) => table("leads").find((row) => row.categoryId === categoryId && row.kind !== "vertrieb" && ["neu", "genehmigt"].includes(String(row.status)) && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id));

describe("Version 426 – Leadmenge je Woche/Monat, Lead-Log ohne frühes „Ausgeliefert“, Opt-in-Karte auf der Lead-Seite", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Leadmenge: Einmalig, Wöchentlich, Monatlich, Unbegrenzt zum Anklicken – „Wöchentlich“ mit 3 gespeichert, die Übersicht zeigt „/ 3 diese Woche“", async () => {
    const created = await call("leadops.createOrder", { name: "V426 Menge", buyerName: "V426 Käufer", categoryId: table("leadCategories")[0].id, quantity: null, unitPrice: 30, status: "offen" }) as { orderId: number };
    const root = await open(`page=Bestellungen&orderId=${created.orderId}`);
    await until(() => root.querySelectorAll(".of-qty-modes button").length === 5); // seit v428 mit „Täglich“
    const modes = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".of-qty-modes button"));
    expect(modes().map((node) => clean(node.textContent))).toEqual(["Einmalig", "Täglich", "Wöchentlich", "Monatlich", "Unbegrenzt"]);
    expect(clean(modes().find((node) => node.getAttribute("aria-checked") === "true")?.textContent)).toBe("Unbegrenzt"); expect(root.querySelector(".of-qty-amount")).toBeNull();
    expect(clean(root.querySelector("#order-quantity-hint")?.textContent)).toBe("Keine Obergrenze – jeder passende Lead geht raus.");
    await click(modes()[2], 300);
    expect(clean(root.querySelector(".of-qty-amount span")?.textContent)).toBe("Leads je Woche"); expect(clean(root.querySelector("#order-quantity-hint")?.textContent)).toContain("pausiert die Auslieferung bis Montag");
    const summaryLine = (name: string) => clean(Array.from(root.querySelectorAll(".of-summary dl > div")).find((node) => node.querySelector("dt")?.textContent === name)?.querySelector("dd")?.textContent);
    expect(Array.from(root.querySelectorAll(".of-warn li")).map((node) => node.textContent)).toContain("Es ist keine Leadmenge eingetragen – Zahl eintragen oder „Unbegrenzt“ wählen.");
    // ohne Zahl wird nicht gespeichert
    await click(button(root, "Auslieferung speichern"), 900); expect(table("orders").find((row) => row.id === created.orderId)!.quantity).toBeNull();
    await act(async () => { fireEvent.change(root.querySelector<HTMLInputElement>(".of-qty-amount input")!, { target: { value: "3" } }); }); await settle(200);
    expect(summaryLine("Menge")).toBe("3 Leads je Woche · danach Pause bis Montag");
    await click(button(root, "Auslieferung speichern"), 1200);
    expect(table("orders").find((row) => row.id === created.orderId)!.quantity).toBe(3);
    expect(table("orderOperationalConfigs").find((row) => row.orderId === created.orderId)).toMatchObject({ quantityPeriod: "woche", requestedQuantity: 3 });
    // neu geöffnet: „Wöchentlich“ ist gewählt, die 3 steht da
    cleanup(); const again = await open(`page=Bestellungen&orderId=${created.orderId}`); await until(() => Boolean(again.querySelector(".of-qty-amount input")));
    expect(clean(Array.from(again.querySelectorAll(".of-qty-modes button")).find((node) => node.getAttribute("aria-checked") === "true")?.textContent)).toBe("Wöchentlich"); expect(again.querySelector<HTMLInputElement>(".of-qty-amount input")!.value).toBe("3");
    // Übersicht: diese Woche
    cleanup(); const overview = await open(`page=Bestellungen&orderId=${created.orderId}&overview=1`, 2200);
    await until(() => Array.from(overview.querySelectorAll(".order-stream-row")).some((node) => node.textContent?.includes("V426 Menge")));
    const row = Array.from(overview.querySelectorAll<HTMLElement>(".order-stream-row")).find((node) => node.textContent?.includes("V426 Menge"))!;
    expect(clean(row.querySelector(".order-progress-line")!.textContent)).toBe("0/ 3 diese Woche0 %"); expect(clean(row.querySelector(".order-progress-foot")!.textContent)).toBe("3 offen bis Sonntag · in Echtzeit");
  }, 60_000);

  it("Vorschau wie Server: Ist die Wochenmenge erreicht, nimmt die Bestellung bis Montag keine Leads – sie bleibt aktiv", async () => {
    const { config, order, chain } = orderWithBuyer();
    // diese Woche mindestens eine Lieferung (jetzt) – die Wochenmenge ist genau das, was diese Woche schon da ist
    const now = new Date();
    table("leadDeliveries").push({ id: Math.max(...table("leadDeliveries").map((row) => Number(row.id) || 0)) + 1, tenantId: order.tenantId, leadId: table("leads")[0].id, chainId: chain.id, stopId: null, orderId: order.id, buyerName: order.buyerName, unitPrice: order.unitPrice, result: "angenommen", skipReason: null, windowEndsAt: null, acceptedAt: now, claimId: null, occurredAt: now });
    const thisWeek = countTowardsQuantity(table("leadDeliveries").filter((row) => row.orderId === order.id && ["angeboten", "angenommen"].includes(String(row.result))) as Array<{ occurredAt: Date }>, "woche", now); expect(thisWeek).toBeGreaterThan(0);
    Object.assign(config, { quantityPeriod: "woche", requestedQuantity: thisWeek }); Object.assign(order, { quantity: thisWeek, status: "aktiv" }); config.active = true;
    const lead = freshLead(chain.categoryId)!; expect(lead).toBeTruthy();
    const outcome = await call("leadops.deliverLead", { publicId: lead.publicId, orderId: order.id }).catch((error: Error) => ({ error: error.message }));
    expect(JSON.stringify(outcome)).toMatch(new RegExp(`Wochenmenge erreicht \\(${thisWeek}/${thisWeek}\\) – ab Montag, \\d\\d\\.\\d\\d\\. wieder`));
    expect(table("orders").find((row) => row.id === order.id)!.status).toBe("aktiv");
  }, 60_000);

  it("Vorschau wie Server: Lehnt der Käufer ab, steht kein „Ausgeliefert“ im Lead-Log und kein Vermerk „Auslieferung an …“ – die Antwort steht einmal da", async () => {
    const { config, order, chain } = orderWithBuyer();
    // die Bestellung nimmt jeden Lead (alle Lieferanten, jeden Tag, ohne Menge) – geprüft wird nur die Antwort des Käufers
    Object.assign(config, { quantityPeriod: "einmalig", requestedQuantity: 0, active: true, startsAt: null, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], pauses: [], supplierRestrictions: { mode: "alle", allowedSupplierIds: [], blockUnknownSuppliers: false } }); Object.assign(order, { quantity: null, status: "aktiv" });
    Object.assign(chain, { supplierFilterMode: "all", supplierIds: [] }); for (const stop of table("deliveryStops").filter((row) => row.chainId === chain.id && !row.orderStop)) stop.active = false; // nur Station 1 (der Käufer der Bestellung)
    const membership = table("memberships").find((row) => row.userId === config.buyerUserId)!;
    await call("leadops.saveDeliveryEndpoint", { membershipId: membership.id, categoryId: chain.categoryId, enabled: true, method: "POST", url: "https://absage-crm.example/v426/reject", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: "", omitAutoFields: false, rotate: false, valueMappings: [] });
    const lead = freshLead(chain.categoryId)!; expect(lead).toBeTruthy();
    await call("leadops.deliverLead", { publicId: lead.publicId, orderId: order.id }).catch((error: Error) => ({ error: error.message }));
    const delivery = table("leadDeliveries").find((row) => row.leadId === lead.id && row.orderId === order.id && row.result !== "übersprungen"); expect(delivery?.result).toBe("abgelehnt");
    expect(table("leadStatusEvents").filter((row) => row.leadId === lead.id).some((row) => String(row.note ?? "").startsWith(`Auslieferung an ${delivery!.buyerName} (`))).toBe(false);
    const log = await call("leadops.getLeadAuditLog", { publicId: lead.publicId }) as Array<{ title: string }>;
    expect(log.some((item) => item.title === "Lead-Status: Ausgeliefert")).toBe(false); expect(log.some((item) => item.title.startsWith("API-Übergabe an "))).toBe(false);
    expect(log.filter((item) => item.title === "API-Übergabe abgelehnt").length).toBeGreaterThan(0);
  }, 60_000);

  it("Lead-Seite: Karte „Opt-in-Nachweise“ mit Art, Status, Nummer und „Nachweis (PDF)“ – ohne SMS und Widerruf; ohne Nachweis ein kurzer Satz", async () => {
    // ein Opt-in aus einem Gespräch anlegen (wie „Opt-in aus Gespräch“)
    const callRow = table("callRecords").find((item) => item.leadId && table("leads").some((lead) => lead.id === item.leadId && lead.kind !== "vertrieb"))!; expect(callRow).toBeTruthy();
    const created = await call("leadops.optInFromCall", { callId: callRow.id }); expect(created?.number).toBeTruthy();
    const optIn = table("optIns").find((row) => row.number === created.number)!; const lead = table("leads").find((row) => row.id === optIn.leadId)!;
    let root = await open(`page=Leads&lead=${encodeURIComponent(lead.publicId)}`);
    await until(() => Boolean(root.querySelector(".lead-optin-card .opt-in-row")));
    const card = root.querySelector(".lead-optin-card")!; expect(clean(card.querySelector("header")?.textContent)).toContain("Opt-in-Nachweise");
    expect(clean(card.textContent)).toContain("Bleibt bei euch – Opt-in-Angaben gehen nie an Käufer."); expect(clean(card.textContent)).toContain(String(optIn.number));
    expect(Array.from(card.querySelectorAll("button")).map((node) => clean(node.textContent))).toContain("Nachweis (PDF)");
    expect(clean(card.textContent)).not.toContain("Widerruf erfassen"); expect(clean(card.textContent)).not.toContain("SMS-Bestätigung senden");
    // ein Lead ohne Nachweis
    cleanup();
    const without = table("leads").find((row) => row.kind !== "vertrieb" && row.firstName && !table("optIns").some((item) => item.leadId === row.id))!;
    root = await open(`page=Leads&lead=${encodeURIComponent(without.publicId)}`);
    await until(() => Boolean(root.querySelector(".lead-optin-card .opt-in-empty")));
    expect(clean(root.querySelector(".lead-optin-card .opt-in-empty")?.textContent)).toBe("Zu diesem Lead gibt es noch keinen Opt-in-Nachweis.");
  }, 60_000);
});
