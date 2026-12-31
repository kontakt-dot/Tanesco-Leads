import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 396 – Produkte und Lead-Shop: Produkte anlegen (mit Prüfung, Vorschau und Käufern), im Shop wie in einem Online-Shop buchen –
 * die Buchung wird Bestellung mit Lieferkette und Rechnung –, wartende Buchungen freigeben. Dazu: Dashboard mit Zeitraum und Sparten als
 * schlanke Auswahl (mehrere Sparten zugleich) und drei Kacheln, „Vorab abgelehnt“ statt „PrePing abgelehnt“, Menüpunkt „Bestellung“,
 * Leads mit Sparten, Käufer und Lieferant in der ersten Zeile (der Filter-Knopf wiederholt sie nicht) und API-Fehler mit Zeitraum und Sparten.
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
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const button = (root: ParentNode, label: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => typeof label === "string" ? clean(node.textContent) === label : label.test(clean(node.textContent)));
const confirmOk = async (wait = 900) => { await until(() => Boolean(document.querySelector(".app-confirm"))); await click(document.querySelector(".app-confirm-ok"), wait); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const memberOf = (company: string) => { const user = table("users").find((row) => row.company === company)!; return { user, membership: table("memberships").find((row) => row.userId === user.id)! }; };
const field = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>("label.pd-field")).find((node) => clean(node.querySelector(":scope > span")?.textContent) === label)!.querySelector<HTMLInputElement>("input,select,textarea")!;

describe("Version 396 – Produkte, Lead-Shop und Filter", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco-lead-saved-views"); } catch { /* egal */ } });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Produkte: Liste mit Kacheln; neues Produkt mit Prüfung, Vorschau und Käufer – speichern; Kopie ist inaktiv; Löschen nur ohne Buchungen", async () => {
    const root = await open("page=Produkte", 2000); await until(() => root.querySelectorAll(".pd-row").length > 0);
    expect(root.querySelector(".flux-sidebar nav .nav-item.active span")!.textContent).toBe("Produkte");
    expect(texts(root, ".pd-hero .em-kpi small")).toEqual(["Produkte im Shop", "Buchungen im Monat", "Gebuchter Wert im Monat", "Wartet auf Freigabe"]);
    expect(root.querySelectorAll(".pd-row")).toHaveLength(table("products").length); expect(texts(root, ".pd-row.is-inactive .pd-name b")).toEqual(["Altpaket Solarthermie"]);
    // ein Produkt mit Buchungen lässt sich nicht löschen
    const standard = Array.from(root.querySelectorAll<HTMLElement>(".pd-row")).find((row) => row.querySelector(".pd-name b")?.textContent === "PV-Lead Standard")!;
    await click(standard.querySelector('button[aria-label="Löschen"]'), 300); await confirmOk(900);
    expect(table("products").some((row) => row.name === "PV-Lead Standard")).toBe(true);
    // neues Produkt: ohne Namen geht es nicht – mit Namen, Preis, Menge und einem Käufer schon
    await click(button(root, /Neues Produkt/), 900); await until(() => Boolean(root.querySelector(".pd-editor")));
    expect(root.querySelector(".pd-editor h1")!.textContent).toBe("Neues Produkt erstellen");
    await click(button(root, "Erstellen"), 500);
    expect(texts(root, ".pd-field.is-bad small[role=alert]")[0]).toBe("Bitte einen Namen eingeben."); expect(table("products").some((row) => row.name === "Solar Kompakt")).toBe(false);
    await type(field(root, "Name"), "Solar Kompakt"); await type(field(root, "Lead-Preis (EUR je Lead)"), "35,5"); await type(field(root, "Mindestbestellmenge"), "10"); await type(field(root, "Maximalbestellmenge"), "200");
    expect(clean(root.querySelector(".pd-preview .sp-card h3")?.textContent)).toBe("Solar Kompakt"); expect(clean(root.querySelector(".pd-preview .sp-price b")?.textContent)).toBe("35,50 €");
    expect(clean(root.querySelector(".pd-preview .pd-preview-note")?.textContent)).toBe("Noch sieht es niemand – weise Käufer zu.");
    await click(button(root, /Käufer zuweisen/), 300); await type(root.querySelector('input[aria-label="Käufer suchen"]'), "Vektor", 300);
    expect(texts(root, ".pd-picker li b")).toEqual(["Vektor Klima"]); await click(button(root.querySelector(".pd-picker")!, /Zuweisen/), 300);
    expect(texts(root, ".pd-buyers li b")).toEqual(["Vektor Klima"]); expect(clean(root.querySelector(".pd-preview-note")?.textContent)).toBe("1 Käufer sieht das Produkt.");
    await click(button(root, "Erstellen"), 1200); await until(() => Boolean(param("productId")));
    const created = table("products").find((row) => row.name === "Solar Kompakt")!;
    expect(created).toMatchObject({ price: "35.50", minQuantity: 10, maxQuantity: 200, paymentModel: "prepaid", selfServiceGeo: false, geoScope: "nationwide", status: "aktiv" });
    expect(param("productId")).toBe(String(created.id)); await until(() => root.querySelector(".pd-editor h1")?.textContent === "Produkt bearbeiten");
    expect(table("productBuyers").filter((row) => row.productId === created.id).map((row) => row.membershipId)).toEqual([memberOf("Vektor Klima").membership.id]);
    // Kopie: inaktiv, mit denselben Käufern – und ohne Buchungen löschbar
    await click(button(root, /Zurück zur Liste/), 900); await until(() => root.querySelectorAll(".pd-row").length > 0);
    const row = () => Array.from(root.querySelectorAll<HTMLElement>(".pd-row")).find((item) => item.querySelector(".pd-name b")?.textContent === "Solar Kompakt")!;
    await click(row().querySelector('button[aria-label="Duplizieren"]'), 1200);
    const copy = table("products").find((item) => item.name === "Kopie von Solar Kompakt")!; expect(copy.status).toBe("inaktiv");
    expect(table("productBuyers").filter((item) => item.productId === copy.id)).toHaveLength(1); expect(param("productId")).toBe(String(copy.id));
    await click(button(root, /Zurück zur Liste/), 900); await until(() => root.querySelectorAll(".pd-row").length > 0);
    const copyRow = Array.from(root.querySelectorAll<HTMLElement>(".pd-row")).find((item) => item.querySelector(".pd-name b")?.textContent === "Kopie von Solar Kompakt")!;
    expect(copyRow.classList.contains("is-inactive")).toBe(true);
    await click(copyRow.querySelector('button[aria-label="Löschen"]'), 300); await confirmOk(1200);
    expect(table("products").some((item) => item.id === copy.id)).toBe(false); expect(table("productBuyers").some((item) => item.productId === copy.id)).toBe(false);
  }, 60_000);

  it("Shop als Käufer: nur seine freigeschalteten Produkte; Konfigurieren & buchen mit Menge, Gebiet, Zahlungsart und Zusammenfassung – daraus werden Bestellung und Rechnung; Meine Käufe", async () => {
    const { membership } = memberOf("Nordlicht Energie"); await callProcedure("auth.impersonate", { membershipId: membership.id });
    const root = await open("page=Shop", 2200); await until(() => root.querySelectorAll(".sp-grid .sp-card").length > 0);
    expect(texts(root, ".flux-sidebar .nav-item, .cw-nav button, nav a").join(" ")).toContain("Shop");
    const assigned = new Set(table("productBuyers").filter((row) => row.membershipId === membership.id).map((row) => row.productId));
    const visible = table("products").filter((row) => assigned.has(row.id) && (row.status ?? "aktiv") === "aktiv").map((row) => String(row.name)).sort((a, b) => a.localeCompare(b, "de"));
    expect(texts(root, ".sp-grid .sp-card h3")).toEqual(visible); expect(visible).not.toContain("Altpaket Solarthermie");
    expect(texts(root, ".sp-hero .em-kpi small")).toEqual(["Für dich im Shop", "Laufende Käufe", "Wartet auf Freigabe", "Guthaben"]);
    // Fenster-Lead: festes Gebiet, 50 bis 400 Leads, 25 € je Lead
    const card = Array.from(root.querySelectorAll<HTMLElement>(".sp-grid .sp-card")).find((item) => item.querySelector("h3")?.textContent === "Fenster-Lead")!;
    expect(texts(card, ".sp-facts li")).toEqual(["Umkreis 80 km um 20457", "ab 50 Leads · höchstens 400", "Reklamierte Leads werden ersetzt"]);
    await click(card.querySelector(".sp-buy"), 900); await until(() => Boolean(root.querySelector(".sp-checkout")));
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Anzahl Leads"]')!.value).toBe("50"); expect(texts(root, ".sp-fixed b")).toEqual(["Umkreis 80 km um 20457"]);
    await type(root.querySelector('input[aria-label="Anzahl Leads"]'), "20", 300); expect(texts(root, ".sp-sum-error")).toEqual(["Mindestens 50 Leads."]);
    expect(button(root, /Verbindlich buchen/)!.disabled).toBe(true);
    await type(root.querySelector('input[aria-label="Anzahl Leads"]'), "60", 300); expect(root.querySelector(".sp-sum-error")).toBeNull();
    const guthaben = Array.from(root.querySelectorAll<HTMLElement>(".sp-pay-option")).find((item) => item.textContent?.includes("Guthaben"))!;
    expect(guthaben.classList.contains("is-disabled")).toBe(true); expect(clean(guthaben.querySelector("small")?.textContent)).toBe("Verfügbar: 0,00 € – es fehlen 1.785,00 €");
    await click(Array.from(root.querySelectorAll<HTMLElement>(".sp-pay-option")).find((item) => item.textContent?.includes("Auf Rechnung"))!.querySelector("input"), 300);
    expect(Object.fromEntries(Array.from(root.querySelectorAll(".sp-summary dl > div")).map((item) => [clean(item.querySelector("dt")?.textContent), clean(item.querySelector("dd")?.textContent)]))).toMatchObject({ "Preis je Lead": "25,00 €", Menge: "60 Leads", Gebiet: "Umkreis 80 km um 20457", Zahlung: "Auf Rechnung", Netto: "1.500,00 €", "USt. 19 %": "285,00 €", Gesamt: "1.785,00 €" });
    await type(root.querySelector(".sp-note textarea"), "Bitte erst ab Montag", 200);
    await click(button(root, /Verbindlich buchen/), 1500); await until(() => Boolean(root.querySelector(".sp-done")));
    const shop = table("shopOrders").find((row) => row.membershipId === membership.id && row.productName === "Fenster-Lead")!;
    expect(shop).toMatchObject({ status: "aktiv", quantity: 60, unitPrice: "25.00", netAmount: "1500.00", paymentModel: "prepaid", paymentMethod: "rechnung", geoLabel: "Umkreis 80 km um 20457", note: "Bitte erst ab Montag" });
    const order = table("orders").find((row) => row.id === shop.orderId)!; expect(order).toMatchObject({ name: "Fenster-Lead", buyerName: "Nordlicht Energie", quantity: 60, unitPrice: "25.00", status: "aktiv" });
    const config = table("orderOperationalConfigs").find((row) => row.orderId === order.id)!; expect(config).toMatchObject({ buyerUserId: memberOf("Nordlicht Energie").user.id, requestedQuantity: 60, compensateClaims: true, deliveryArea: "postleitzahlen" });
    expect(config.advancedFilters.areaLabel).toBe("Umkreis 80 km um 20457"); expect(config.orderNote).toContain("Hinweis des Käufers: Bitte erst ab Montag");
    expect(table("deliveryChains").some((chain) => chain.orderId === order.id)).toBe(true); // Station 1 = die Bestellung
    const invoice = table("invoices").find((row) => row.id === shop.invoiceId)!; expect(invoice).toMatchObject({ source: "shop", status: "offen", amount: "1785.00", membershipId: membership.id });
    expect(clean(root.querySelector(".sp-done")!.textContent)).toContain(`als Bestellung ${order.orderNumber}`); expect(clean(root.querySelector(".sp-done-invoice")!.textContent)).toContain(`Rechnung ${invoice.invoiceNumber}`);
    // Meine Käufe: die neue Buchung steht oben
    await click(button(root.querySelector(".sp-done")!, /Meine Käufe/), 900); await until(() => root.querySelectorAll(".sp-table tbody tr").length > 0);
    const own = table("shopOrders").filter((row) => row.membershipId === membership.id); expect(root.querySelectorAll(".sp-table tbody tr")).toHaveLength(own.length);
    const first = root.querySelector(".sp-table tbody tr")!; expect(clean(first.textContent)).toContain("Fenster-Lead"); expect(clean(first.querySelector(".lp-status")?.textContent)).toBe("Läuft – 0 von 60");
    expect(clean(first.textContent)).toContain("Zahlung offen"); expect(first.querySelector("button[title^='Rechnung']")).toBeTruthy();
  }, 60_000);

  it("Buchungen: wartende Buchung freigeben – Bestellung mit Gebiet und Rechnung entstehen, die Zahl am Menüpunkt geht weg; manuelle Freigabe einschalten", async () => {
    const root = await open("page=Produkte&view=buchungen", 2000); await until(() => root.querySelectorAll(".pd-bookings tbody tr").length > 0);
    expect(root.querySelectorAll(".pd-bookings tbody tr")).toHaveLength(table("shopOrders").length);
    expect(root.querySelector('.nav-badge[aria-label="1 Buchungen warten auf Freigabe"]')).toBeTruthy();
    const waiting = root.querySelector<HTMLElement>(".pd-bookings tr.pd-wait")!; expect(clean(waiting.textContent)).toContain("Aurora Home"); expect(clean(waiting.textContent)).toContain("Umkreis 50 km um 80802"); expect(clean(waiting.textContent)).toContain("„Bitte erst ab Montag liefern.“");
    await click(button(waiting, /Freigeben/), 1500); await until(() => !root.querySelector(".pd-bookings tr.pd-wait"));
    const shop = table("shopOrders").find((row) => row.productName === "PV-Lead Premium (exklusiv)")!; expect(shop).toMatchObject({ status: "aktiv" }); expect(shop.orderId).toBeTruthy(); expect(shop.invoiceId).toBeTruthy();
    const config = table("orderOperationalConfigs").find((row) => row.orderId === shop.orderId)!; expect(config.deliveryArea).toBe("postleitzahlen"); expect(config.advancedFilters.areaLabel).toBe("Umkreis 50 km um 80802");
    expect(table("invoices").find((row) => row.id === shop.invoiceId)).toMatchObject({ source: "shop", status: "offen", amount: "2118.20" });
    await until(() => !root.querySelector(".nav-badge[aria-label$='warten auf Freigabe']")); expect(root.querySelector(".nav-badge[aria-label$='warten auf Freigabe']")).toBeNull();
    const done = Array.from(root.querySelectorAll<HTMLElement>(".pd-bookings tbody tr")).find((row) => row.textContent?.includes("Aurora Home"))!; expect(done.querySelector(`a[href="/?page=Bestellungen&orderId=${shop.orderId}"]`)).toBeTruthy();
    // Einstellungen: manuelle Freigabe
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((tab) => tab.textContent?.includes("Einstellungen")), 600);
    await click(root.querySelector('.pd-settings button[role="switch"]'), 700);
    expect(table("tenantSettings")[0].shopManualApproval).toBe(true);
  }, 45_000);

  it("Dashboard: Zeitraum und Kategorien als schlanke Auswahl in einer Zeile – mehrere Kategorien zugleich, sofort geladen; oben nur Ausgeliefert, Umsatz und Vorab abgelehnt (mit Erklärung)", async () => {
    const root = await open("page=Dashboard", 2500); await until(() => Boolean(root.querySelector(".db-filterbar.is-compact")));
    const bar = root.querySelector<HTMLElement>(".db-filterbar")!; expect(bar.querySelectorAll("select")).toHaveLength(1); expect(bar.querySelector(".cms-trigger")).toBeTruthy(); expect(bar.querySelectorAll(".segment-tab, .dashboard-segments")).toHaveLength(0);
    expect(Array.from(bar.querySelector<HTMLSelectElement>('select[aria-label="Dashboard-Zeitraum"]')!.options).map((option) => option.textContent)).toEqual(["Heute", "Gestern", "Letzte 7 Tage", "Letzte 30 Tage", "Diese Woche", "Letzte Woche", "Letzte 2 Wochen", "Dieser Monat", "Letzter Monat", "Gesamt", "Einzelner Tag …", "Erstellt zwischen …", "Erstellt ab …", "Erstellt vor …"] /* v495 */ /* seit v400 dieselbe Auswahl wie bei den Plattformen, in Gruppen */);
    expect(texts(root, ".db-rail .db-stat-label")).toEqual(["Ausgelieferte Leads", "Umsatz aus Firmenkunden", "Umsatz aus Plattformen", "Gesamtumsatz"]); // seit v400 Umsatz in zwei Kacheln, „Vorab abgelehnt“ nur noch in der Bestellverteilung; seit v408 dazu „Gesamtumsatz“
    await type(bar.querySelector('select[aria-label="Dashboard-Zeitraum"]'), "all", 1200); await until(() => root.querySelectorAll("#dashboard-bestellverteilung thead th").length > 0);
    const rejectedHead = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung thead th")).find((th) => clean(th.textContent) === "Ausgeliefert")!; // v472: hier erklärt sich die Spalte „Ausgeliefert“ (seit v476 stehen „Dublette“ und „Abgelehnt“ wieder daneben)
    await click(rejectedHead.querySelector(".info-tip-trigger"), 400); // seit v400 erklärt sich die Spalte per Klick auf ⓘ
    expect(clean(document.querySelector('[data-slot="popover-content"].info-tip')?.textContent)).toMatch(/^Ausgeliefert\s*Beim Käufer angekommen\. Dubletten und Absagen stecken nicht darin: Die hat der Käufer nicht genommen, sie stehen rechts unter „Nicht genommen“\./); // v481: ohne „reklamiert“ – die Spalte „Reklamiert“ ist raus // v422: Dubletten stehen in der eigenen Spalte daneben (v476: wieder; v480: im Block „Nicht genommen“)
    await click(rejectedHead.querySelector(".info-tip-trigger"), 300);
    expect(clean(root.querySelector(".db-rail")?.textContent)).not.toContain("PrePing");
    // Gesamt, dann zwei Sparten – es lädt sofort, ohne „Anwenden“
    await type(bar.querySelector('select[aria-label="Dashboard-Zeitraum"]'), "all", 1200);
    await click(bar.querySelector(".cms-trigger"), 300);
    const options = Array.from(root.querySelectorAll<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)")); expect(options.length).toBeGreaterThan(2);
    const picked = options.slice(0, 2).map((option) => table("leadCategories").find((category) => clean(option.querySelector(".cms-name")?.textContent).endsWith(String(category.name)))!);
    await click(options[0], 500); await click(root.querySelectorAll(".cms-pop .cms-option:not(.is-all)")[1], 1500);
    expect(bar.querySelector(".cms-trigger")!.getAttribute("aria-label")).toBe(`Kategorien wählen: ${picked[0].name}, ${picked[1].name}`);
    const expected = (await callProcedure("leadops.dashboard", { categoryIds: picked.map((category) => category.id) })) as { leadTotal: number };
    await until(() => clean(root.querySelector(".pulse-head h2")?.textContent).includes(" · "));
    expect(clean(root.querySelector(".pulse-head h2")?.textContent)).toBe(`Neueste Leads · ${picked[0].name}, ${picked[1].name}`);
    expect(clean(root.querySelector(".pulse-live")?.textContent)).toMatch(new RegExp(`^${expected.leadTotal.toLocaleString("de-DE").replace(".", "\\.")} Leads? · Gesamte Zeitspanne, nur diese Kategorien`));
    expect(JSON.parse(localStorage.getItem("tanesco.dashboard-categories") ?? "[]")).toEqual(picked.map((category) => category.id)); // die Wahl wird gemerkt
    // „Alle Sparten“ hebt die Auswahl auf
    await click(root.querySelector(".cms-pop .cms-option.is-all"), 1200); expect(bar.querySelector(".cms-trigger")!.getAttribute("aria-label")).toBe("Kategorien wählen: Alle Kategorien");
    // Bestellverteilung: „Lieferweg“ statt „Weg“ (seit v399 zusammen mit dem Lieferanten in einer Spalte)
    expect(texts(root, "#dashboard-bestellverteilung th")).toEqual(expect.arrayContaining(["Lieferant", "Auslieferung", "Lead-Kategorie"])); /* v492: getrennt */ // v483: die Kategorie steht links unter dem Kunden // seit v400 kurz – Lieferweg und Erklärung beim ⓘ; v422: mit der Sparte in einer Spalte
  }, 45_000);

  it("Leads: Kategorien (mehrere), Käufer und Lieferant stehen in der ersten Zeile – „Filter“ zeigt nur, was oben nicht steht, dazu Preis von/bis", async () => {
    const root = await open("page=Leads", 2200); await until(() => Boolean(root.querySelector(".lt-foot-count b")));
    const found = () => Number(clean(root.querySelector(".lt-foot-count b")?.textContent).replace(/\./g, ""));
    const toolbar = root.querySelector<HTMLElement>(".lt-toolbar")!;
    expect(Array.from(toolbar.children).map((node) => node.getAttribute("aria-label") ?? node.querySelector("[aria-label]")?.getAttribute("aria-label") ?? clean(node.textContent))).toEqual(["Leads durchsuchen", "Zeitraum auswählen", "Lead-Kategorien wählen: Alle Lead-Kategorien", "Käufer wählen", "Kampagne wählen" /* v470: Kampagne des Gesprächs */, "Lieferant wählen", "Filter", "Spalten ein- und ausblenden"]);
    const all = found();
    // Käufer oben: dieselbe Zahl wie die Abfrage
    const buyerSelect = toolbar.querySelector<HTMLSelectElement>('select[aria-label="Käufer wählen"]')!; const buyerOption = Array.from(buyerSelect.options).find((option) => option.value)!;
    await type(buyerSelect, buyerOption.value, 1200);
    const byBuyer = (await callProcedure("leadops.listLeadsPaged", { buyerId: Number(buyerOption.value), page: 1, pageSize: 25 })) as { total: number };
    expect(found()).toBe(byBuyer.total); expect(found()).toBeLessThan(all); expect(clean(button(toolbar, /^Filter/)?.textContent)).toBe("Filter"); // oben gewählt – zählt nicht beim Filter-Knopf
    await type(buyerSelect, "", 1200); expect(found()).toBe(all);
    // zwei Sparten zugleich
    await click(toolbar.querySelector(".cms-trigger"), 300);
    const options = Array.from(root.querySelectorAll<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)"));
    const picked = options.slice(0, 2).map((option) => table("leadCategories").find((category) => clean(option.querySelector(".cms-name")?.textContent).endsWith(String(category.name)))!);
    await click(options[0], 500); await click(root.querySelectorAll(".cms-pop .cms-option:not(.is-all)")[1], 1200);
    const both = (await callProcedure("leadops.listLeadsPaged", { categoryIds: picked.map((category) => category.id), page: 1, pageSize: 25 })) as { total: number };
    const single = (await callProcedure("leadops.listLeadsPaged", { categoryId: picked[0].id, page: 1, pageSize: 25 })) as { total: number };
    expect(found()).toBe(both.total); expect(both.total).toBeGreaterThan(single.total);
    // Der Bereich „Filter“: keine Wiederholung von Sparte, Käufer, Lieferant und Zeitraum – dafür der Preis
    await click(button(toolbar, /^Filter/), 500);
    const panel = root.querySelector<HTMLElement>('.lt-filters[aria-label="Erweiterte Filter"]')!;
    expect(texts(panel, ".lt-field > span")).toEqual(["Ausgeliefert ab", "Ausgeliefert bis" /* v585: vorn */, "Preis von (€)", "Preis bis (€)", "Zuordnung", "Auslieferung", "Land", "Bundesland", "PLZ-Gebiet", "Sortierung"]); // seit v397 mit Bundesland und PLZ-Gebiet
    await type(panel.querySelector('input[aria-label="Preis von"]'), "30", 1200);
    expect(clean(button(toolbar, /^Filter/)?.textContent)).toBe("Filter (1)"); expect(found()).toBeLessThanOrEqual(both.total);
  }, 45_000);

  it("API-Fehler: Zeitraum wie bei Leads und eine oder mehrere Lead-Kategorien – die Liste zeigt nur noch diese", async () => {
    const all = (await callProcedure("leadops.apiErrorOverview", {})) as { problems: Array<{ publicId: string; categoryName: string }> };
    expect(all.problems.length).toBeGreaterThan(0);
    const root = await open("page=API-Fehler", 2200); await until(() => Boolean(root.querySelector(".af-toolbar")));
    const bar = root.querySelector<HTMLElement>('.af-toolbar[aria-label="Probleme filtern"]')!;
    expect(Array.from(bar.querySelector<HTMLSelectElement>('select[aria-label="Zeitraum auswählen"]')!.options).map((option) => option.textContent)).toEqual(["Letzte 30 Tage", "Heute", "Gestern", "Diese Woche", "Letzte Woche", "Letzte 2 Wochen", "Dieser Monat", "Letzter Monat", "Gesamter Zeitraum", "Einzelner Tag …", "Zwischen …", "Ab …", "Vor …"]); // v476: vorgewählt sind die letzten 30 Tage – wie die Zahl am Menüpunkt; v495: „Einzelner Tag …“
    expect(bar.querySelector(".cms-trigger")!.getAttribute("aria-label")).toBe("Lead-Kategorien wählen: Alle Lead-Kategorien");
    const target = all.problems[0].categoryName; const count = all.problems.filter((problem) => problem.categoryName === target).length;
    await click(bar.querySelector(".cms-trigger"), 300);
    // genau diese Kategorie – „Wärmepumpe“ darf nicht „Photovoltaik & Wärmepumpe“ treffen (Name ohne Zeichen davor)
    const nameOf = (option: Element) => { const name = clean(option.querySelector(".cms-name")?.textContent); return name === target ? name : name.split(" ").slice(1).join(" "); };
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)")).find((option) => nameOf(option) === target), 1500);
    await until(() => texts(root, ".af-meta").every((meta) => meta.startsWith(`${target} ·`)));
    expect(texts(root, ".af-meta").length).toBeGreaterThan(0); expect(texts(root, ".af-meta").every((meta) => meta.startsWith(`${target} ·`))).toBe(true); expect(texts(root, ".af-meta").length).toBeLessThanOrEqual(count);
    // „Ab …“ zeigt ein Feld für den Tag
    await type(bar.querySelector('select[aria-label="Zeitraum auswählen"]'), "since", 600); expect(bar.querySelector('.af-custom input[type="date"]')).toBeTruthy();
  }, 40_000);

  it("Menü und Begriffe: „Bestellung“ statt „Auslieferung“ (die Adresse bleibt), „Vorab abgelehnt“ statt „PrePing abgelehnt“", async () => {
    const root = await open("page=Bestellungen", 2200); await until(() => Boolean(root.querySelector(".flux-sidebar nav .nav-item.active")));
    expect(root.querySelector(".flux-sidebar nav .nav-item.active span")!.textContent).toBe("Auslieferung"); // seit v429
    const items = texts(root, ".flux-sidebar nav .nav-item span"); expect(items).toContain("Auslieferung"); expect(items).not.toContain("Bestellung"); expect(items).toContain("Produkte"); // seit v429 wieder „Auslieferung“
    expect(root.querySelector(".page-intro h1")!.textContent).toBe("Auslieferung"); // seit v429
    cleanup(); const stats = await open("page=Statistik&view=Integrationen", 2500); await until(() => stats.querySelectorAll(".pr-card").length > 0);
    const card = stats.querySelector<HTMLElement>(".pr-card")!; expect(texts(card, 'section[aria-label="Gesendet"] .pr-tile span')).toContain("Nicht genommen"); /* v481: wie im Dashboard – bis v480 „Vorab abgelehnt“ */ /* seit v406 „Gesendet“ statt „Zustellung“ */ expect(card.textContent).not.toContain("PrePing");
  }, 40_000);
});
