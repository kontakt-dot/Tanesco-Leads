import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";
import { lastRhythmPeriod, periodLabel } from "../../../../shared/invoices";

/**
 * Version 397 – „Je Lead“ auch wöchentlich und alle 2 Wochen bezahlen (im Produkt freigeben, beim Buchen wählen, die Software rechnet
 * montags selbst ab) und Leads nach Bundesland und PLZ-Gebiet filtern.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 1800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const button = (root: ParentNode, label: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => typeof label === "string" ? clean(node.textContent) === label : label.test(clean(node.textContent)));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const memberOf = (company: string) => { const user = table("users").find((row) => row.company === company)!; return { user, membership: table("memberships").find((row) => row.userId === user.id)! }; };
const summary = (root: ParentNode) => Object.fromEntries(Array.from(root.querySelectorAll(".sp-summary dl > div")).map((item) => [clean(item.querySelector("dt")?.textContent), clean(item.querySelector("dd")?.textContent)]));

describe("Version 397 – Zahlungsrhythmus und Filter nach Bundesland / PLZ-Gebiet", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { localStorage.removeItem("tanesco-lead-saved-views"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Produkt: Zahlungsrhythmus nur bei „Je Lead“ – Häkchen je Rhythmus, mindestens einer; die Liste und die Vorschau zeigen, was der Käufer wählen kann", async () => {
    const product = table("products").find((row) => row.name === "Wärmepumpen-Lead")!;
    const root = await open(`page=Produkte&productId=${product.id}`, 2200); await until(() => Boolean(root.querySelector(".pd-rhythm")));
    const options = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".pd-rhythm-option"));
    expect(root.querySelector('.pd-rhythm-options[role="group"]')?.getAttribute("aria-label")).toBe("Zahlungsrhythmus");
    expect(options().map((node) => [clean(node.querySelector("b")?.textContent), clean(node.querySelector("small")?.textContent), node.getAttribute("aria-pressed")])).toEqual([["Monatlich", "Rechnung am Monatsende", "true"], ["Alle 2 Wochen", "Rechnung jeden zweiten Montag", "true"], ["Wöchentlich", "Rechnung jeden Montag", "true"]]);
    expect(clean(root.querySelector(".pd-rhythm-note")?.textContent)).toContain("Wöchentlich und alle 2 Wochen schreibt die Software die Rechnung selbst");
    expect(texts(root, ".pd-preview .sp-facts li")).toContain("Bezahlt wird, was geliefert wird – monatlich, alle 2 Wochen oder wöchentlich");
    // alle ab → speichern geht nicht
    for (const label of ["Monatlich", "Alle 2 Wochen", "Wöchentlich"]) await click(options().find((node) => node.querySelector("b")?.textContent === label), 150);
    expect(options().every((node) => node.getAttribute("aria-pressed") === "false")).toBe(true);
    await click(button(root, "Speichern"), 600);
    expect(clean(root.querySelector(".pd-rhythm .pd-error[role=alert]")?.textContent)).toBe("Bitte mindestens einen Zahlungsrhythmus wählen."); expect(table("products").find((row) => row.id === product.id)!.billingIntervals).toEqual(["monthly", "biweekly", "weekly"]);
    // Wöchentlich und Monatlich (in dieser Reihenfolge angeklickt) – gespeichert in fester Reihenfolge
    await click(options().find((node) => node.querySelector("b")?.textContent === "Wöchentlich"), 150); await click(options().find((node) => node.querySelector("b")?.textContent === "Monatlich"), 150);
    expect(texts(root, ".pd-preview .sp-facts li")).toContain("Bezahlt wird, was geliefert wird – monatlich oder wöchentlich");
    await click(button(root, "Speichern"), 1200); await until(() => String(table("products").find((row) => row.id === product.id)!.billingIntervals) === "monthly,weekly");
    expect(table("products").find((row) => row.id === product.id)!.billingIntervals).toEqual(["monthly", "weekly"]);
    // Paket: kein Zahlungsrhythmus
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".pd-model")).find((node) => node.textContent?.includes("Paket (vorab bezahlt)")), 300); expect(root.querySelector(".pd-rhythm")).toBeNull();
    // Liste: unter dem Preis, was der Käufer wählen kann
    await click(button(root, /Zurück zur Liste/), 900); await until(() => root.querySelectorAll(".pd-row").length > 0);
    const row = Array.from(root.querySelectorAll<HTMLElement>(".pd-row")).find((item) => item.querySelector(".pd-name b")?.textContent === "Wärmepumpen-Lead")!;
    expect(clean(row.querySelector(".pd-rhythm-short")?.textContent)).toBe("monatlich oder wöchentlich");
    expect(Array.from(root.querySelectorAll<HTMLElement>(".pd-row")).filter((item) => item.querySelector(".pd-rhythm-short")).length).toBe(table("products").filter((item) => item.paymentModel === "per_lead").length);
  }, 60_000);

  it("Shop: „Wie oft bezahlst du?“ – wöchentlich gewählt, steht in Zusammenfassung, Zahlungsart und Buchung; die Software schreibt montags die Rechnung der Vorwoche (nur einmal)", async () => {
    const { membership } = memberOf("Nordlicht Energie"); await callProcedure("auth.impersonate", { membershipId: membership.id });
    const root = await open("page=Shop", 2200); await until(() => root.querySelectorAll(".sp-grid .sp-card").length > 0);
    const card = Array.from(root.querySelectorAll<HTMLElement>(".sp-grid .sp-card")).find((item) => item.querySelector("h3")?.textContent === "Wärmepumpen-Lead")!;
    expect(texts(card, ".sp-facts li")).toContain("Bezahlt wird, was geliefert wird – monatlich, alle 2 Wochen oder wöchentlich");
    await click(card.querySelector(".sp-buy"), 900); await until(() => Boolean(root.querySelector(".sp-checkout")));
    const rhythms = () => Array.from(root.querySelectorAll<HTMLLabelElement>(".sp-rhythm-option"));
    expect(clean(root.querySelector(".sp-rhythm-title")?.textContent)).toBe("Wie oft bezahlst du?"); expect(root.querySelector('.sp-rhythm-options[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Zahlungsrhythmus");
    expect(rhythms().map((node) => clean(node.querySelector("b")?.textContent))).toEqual(["Monatlich", "Alle 2 Wochen", "Wöchentlich"]); expect(rhythms()[0].classList.contains("is-on")).toBe(true);
    expect(summary(root)).toMatchObject({ Abrechnung: "Monatlich" });
    await click(rhythms()[2].querySelector("input"), 400);
    expect(rhythms()[2].classList.contains("is-on")).toBe(true); expect(summary(root)).toMatchObject({ Abrechnung: "Wöchentlich", Zahlung: "Auf Rechnung" });
    const invoiceOption = Array.from(root.querySelectorAll<HTMLElement>(".sp-pay-option")).find((item) => item.textContent?.includes("Auf Rechnung"))!;
    expect(clean(invoiceOption.querySelector("small")?.textContent)).toBe("Jeden Montag für die Leads der Woche davor");
    expect(clean(root.querySelector(".sp-summary .sp-small")?.textContent)).toContain("Jeden Montag kommt die Rechnung für die Leads der Woche davor.");
    const before = table("shopOrders").length;
    await click(button(root, /Verbindlich buchen/), 1500); await until(() => Boolean(root.querySelector(".sp-done")));
    expect(table("shopOrders")).toHaveLength(before + 1);
    const shop = table("shopOrders")[table("shopOrders").length - 1]; expect(shop).toMatchObject({ membershipId: membership.id, productName: "Wärmepumpen-Lead" });
    expect(shop).toMatchObject({ status: "aktiv", paymentModel: "per_lead", paymentMethod: "rechnung", billingInterval: "weekly", invoiceId: null });
    expect(table("orderOperationalConfigs").find((row) => row.orderId === shop.orderId)!.orderNote).toContain("· Abrechnung wöchentlich");
    expect(clean(root.querySelector(".sp-done-invoice")?.textContent)).toBe("Jeden Montag kommt die Rechnung für die Leads der Woche davor.");
    // Meine Käufe: „wöchentlich je Lead“
    await click(button(root.querySelector(".sp-done")!, /Meine Käufe/), 900); await until(() => root.querySelectorAll(".sp-table tbody tr").length > 0);
    expect(clean(root.querySelector(".sp-table tbody tr")?.textContent)).toContain("wöchentlich je Lead");
    // geliefert in der abgeschlossenen Woche → beim nächsten Öffnen steht die Rechnung da – mit Zeitraum, einmal
    const week = lastRhythmPeriod("weekly", new Date()); const lead = table("leads").find((row) => row.categoryId === shop.categoryId)!;
    const previewLeads = async () => ((await callProcedure("leadops.billingPreview", { start: week.start, end: week.end })) as { rows: Array<{ membershipId: number; leads: number }> }).rows.find((row) => row.membershipId === membership.id)?.leads ?? 0;
    const runBefore = await previewLeads();
    const delivery = insert(getStore(), "leadDeliveries", { tenantId: shop.tenantId, leadId: lead.id, orderId: shop.orderId, buyerUserId: memberOf("Nordlicht Energie").user.id, buyerName: "Nordlicht Energie", result: "angenommen", unitPrice: "38.00", occurredAt: new Date(week.start.getTime() + 10 * 3_600_000), invoiceId: null, creditInvoiceId: null });
    expect(await previewLeads()).toBe(runBefore); // der Abrechnungslauf lässt die wöchentliche Buchung aus
    const invoicesBefore = table("invoices").length;
    await callProcedure("leadops.myShopOrders", {});
    expect(table("invoices")).toHaveLength(invoicesBefore + 1);
    const invoice = table("invoices")[table("invoices").length - 1];
    expect(invoice).toMatchObject({ source: "shop", status: "offen", membershipId: membership.id, netAmount: "38.00", amount: "45.22", remark: `Abrechnung wöchentlich aus dem Lead-Shop (${periodLabel(week.start, week.end)}).` });
    expect(table("leadDeliveries").find((row) => row.id === delivery.id)!.invoiceId).toBe(invoice.id);
    expect(table("invoiceEvents").filter((row) => row.invoiceId === invoice.id).map((row) => row.title)).toContain("Abrechnung wöchentlich aus dem Lead-Shop angelegt");
    await callProcedure("leadops.myShopOrders", {}); expect(table("invoices")).toHaveLength(invoicesBefore + 1); // nichts doppelt
  }, 60_000);

  it("Buchungen: Zahlung zeigt den Rhythmus – wöchentlich automatisch, monatlich im Abrechnungslauf; der Lauf sagt, dass er sie auslässt", async () => {
    const root = await open("page=Produkte&view=buchungen", 2000); await until(() => root.querySelectorAll(".pd-bookings tbody tr").length > 0);
    const rowOf = (orderNumber: string) => { const order = table("orders").find((item) => item.orderNumber === orderNumber)!; const shop = table("shopOrders").find((item) => item.orderId === order.id)!; return Array.from(root.querySelectorAll<HTMLElement>(".pd-bookings tbody tr")).find((row) => row.querySelector(`a[href="/?page=Bestellungen&orderId=${shop.orderId}"]`))!; };
    expect(clean(rowOf("ORD-SHOP0002").textContent)).toContain("wöchentlich, automatisch");
    expect(texts(root, ".pd-bookings tbody tr").filter((text) => text.includes("Abrechnungslauf"))).toEqual([]); // in der Vorschau gibt es nur Pakete und die wöchentliche Buchung
    // die Rechnung der Vorwoche ist schon da (Beispieldaten)
    expect(table("invoices").find((row) => row.invoiceNumber === "RE-2026-0147")).toMatchObject({ source: "shop", status: "offen", remark: expect.stringMatching(/^Abrechnung wöchentlich aus dem Lead-Shop \(/) });
    cleanup(); const run = await open("page=Rechnungen&view=abrechnungslauf", 2200); await until(() => Boolean(run.querySelector(".iv-run")));
    expect(clean(run.querySelector(".iv-run .em-log-head p")?.textContent)).toContain("Shop-Buchungen, die wöchentlich oder alle 2 Wochen zahlen, rechnet die Software selbst ab – sie stehen hier nicht.");
  }, 45_000);

  it("Leads: neben „Land“ auch „Bundesland“ (genau nach PLZ) und „PLZ-Gebiet“ – die Zahl stimmt mit der Abfrage; Österreich und Schweiz haben kein Bundesland", async () => {
    const root = await open("page=Leads", 2200); await until(() => root.querySelectorAll(".lt-row:not(.lt-skeleton)").length > 0);
    const found = () => Number(clean(root.querySelector(".lt-foot-count b")?.textContent).replace(/\./g, ""));
    const all = found();
    await click(Array.from(root.querySelectorAll("button")).find((node) => node.textContent?.trim().startsWith("Filter")), 500);
    const panel = root.querySelector<HTMLElement>('.lt-filters[aria-label="Erweiterte Filter"]')!;
    const state = panel.querySelector<HTMLSelectElement>('select[aria-label="Bundesland filtern"]')!; const prefix = panel.querySelector<HTMLInputElement>('input[aria-label="PLZ-Gebiet filtern"]')!;
    expect(Array.from(state.options).map((option) => option.textContent)).toEqual(["Alle Bundesländer", "Baden-Württemberg", "Bayern", "Berlin", "Brandenburg", "Bremen", "Hamburg", "Hessen", "Mecklenburg-Vorpommern", "Niedersachsen", "Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland", "Sachsen", "Sachsen-Anhalt", "Schleswig-Holstein", "Thüringen"]);
    expect(prefix.placeholder).toBe("z. B. 60, 61, 635");
    // Bundesland Bayern
    await type(state, "Bayern", 1500); await until(() => found() !== all);
    const bayern = (await callProcedure("leadops.listLeadsPaged", { state: "Bayern", page: 1, pageSize: 25 })) as { total: number; rows: Array<{ postcode: string | null }> };
    expect(bayern.total).toBeGreaterThan(0); expect(found()).toBe(bayern.total); expect(found()).toBeLessThan(all);
    expect(bayern.rows.every((row) => /^(63|8|9)/.test(String(row.postcode)))).toBe(true);
    expect(clean(button(root, /^Filter/)?.textContent)).toBe("Filter (1)");
    // dazu ein PLZ-Gebiet: beides zusammen
    await type(prefix, "80, 81", 1500);
    const both = (await callProcedure("leadops.listLeadsPaged", { state: "Bayern", postcodePrefixes: ["80", "81"], page: 1, pageSize: 25 })) as { total: number };
    await until(() => found() === both.total); expect(found()).toBe(both.total); expect(clean(button(root, /^Filter/)?.textContent)).toBe("Filter (2)");
    // nur PLZ-Gebiet
    await type(state, "", 1200); await type(prefix, "1", 1500);
    const berlinZone = (await callProcedure("leadops.listLeadsPaged", { postcodePrefixes: ["1"], page: 1, pageSize: 25 })) as { total: number; rows: Array<{ postcode: string | null }> };
    await until(() => found() === berlinZone.total); expect(found()).toBe(berlinZone.total); expect(berlinZone.rows.every((row) => String(row.postcode).startsWith("1"))).toBe(true);
    // Österreich: kein Bundesland – die Auswahl ist gesperrt und leer
    await type(prefix, "", 600); await type(state, "Hessen", 900);
    await type(panel.querySelector('select[aria-label="Land filtern"]'), "AT", 1200);
    expect(state.disabled).toBe(true); expect(state.value).toBe(""); expect(state.title).toBe("Bundesländer gibt es hier nur für Deutschland");
    await click(Array.from(panel.querySelectorAll("button")).find((node) => node.textContent === "Alle zurücksetzen"), 1200); await until(() => found() === all); expect(found()).toBe(all);
  }, 60_000);
});
