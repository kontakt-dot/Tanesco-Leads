import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { REVENUE_HINTS } from "@/components/LiveDashboard";
import { dashboardRange } from "@/lib/dashboardPeriod";
import { berlinDay } from "../../../../shared/partner-report";

/**
 * Version 400 – Dashboard: Zeitraum und Sparten als EINE schlanke Leiste für Übersicht und Plattformen (kein doppeltes „Heute“, gewählte Sparten als Schilder),
 * Umsatz in zwei Kacheln (Firmenkunden: Lead-Preise · Plattformen: ihr Geld), ⓘ zeigt die Erklärung beim Klick, Reiter „Plattformen“.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const change = async (node: Element | null | undefined, value: string, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 2200) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (value: number) => clean(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const popover = () => document.querySelector<HTMLElement>('[data-slot="popover-content"].info-tip');

describe("Version 400 – Dashboard: eine Leiste für beide Reiter, Umsatz in zwei Kacheln, Erklärungen per Klick", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Leiste: dieselbe für Übersicht und Plattformen – links, schlank, kein doppeltes „Heute“; bei den Plattformen „Zeitraum nach“, ihre eigenen Filter sind weg; „Zurücksetzen“", async () => {
    const root = await open("page=Dashboard&period=today"); await until(() => Boolean(root.querySelector(".db-filterbar.is-hero")));
    const bar = () => root.querySelector<HTMLElement>(".db-filterbar.is-hero")!; const value = (segment = ".db-seg-period") => clean(bar().querySelector(`${segment} .db-seg-text b`)?.textContent);
    const defaultName = (window as { __demoSearch?: unknown }).__demoSearch ? "Gesamt" : "Heute"; // so startet das Dashboard ohne gemerkte Wahl
    expect(root.querySelector(".page-intro")!.nextElementSibling).toBe(bar()); // gleich unter dem Kopf
    expect(clean(bar().querySelector(".db-seg-period .db-seg-text small")?.textContent)).toBe("Zeitraum"); expect(value()).toBe("Heute");
    expect(Array.from(bar().children).map((node) => node.classList[0]).filter((name) => name !== "db-reset")).toEqual(["db-seg", "db-seg-line", "cms", "db-seg-line", "cms", "db-seg-line", "cms"]); // Felder mit Linie dazwischen – seit v432 dazu „Kunden“, seit v445 „Lieferanten“
    // bis v399 stand „Heute“ rechts noch einmal – jetzt nur im Feld (die Auswahlliste selbst nicht mitgezählt)
    expect(bar().querySelector(".db-range")).toBeNull(); expect(Array.from(bar().querySelectorAll("*")).filter((node) => !node.closest("select") && !node.children.length && clean(node.textContent) === "Heute")).toHaveLength(1);
    expect(clean(bar().querySelector(".db-seg-cats .cms-text small")?.textContent)).toBe("Kategorie"); /* v483: wie in den Gesprächen (bis v482 „Sparten“) */ expect(clean(bar().querySelector(".db-seg-cats .cms-sum")?.textContent)).toBe("Alle Kategorien");
    // eine Auswahl für beide Reiter, in Gruppen
    const select = () => bar().querySelector<HTMLSelectElement>('select[aria-label="Dashboard-Zeitraum"]')!;
    expect(Array.from(select().querySelectorAll("optgroup")).map((group) => `${group.label}: ${Array.from(group.querySelectorAll("option")).map((option) => option.textContent).join(", ")}`)).toEqual(["Tage: Heute, Gestern, Letzte 7 Tage, Letzte 30 Tage", "Wochen: Diese Woche, Letzte Woche, Letzte 2 Wochen", "Monate: Dieser Monat, Letzter Monat", "Alles: Gesamt", "Selbst wählen: Einzelner Tag …, Erstellt zwischen …, Erstellt ab …, Erstellt vor …"] /* v495 */);
    // andere Zeiträume: der Name steht im Feld (ohne „…“); bei „Erstellt ab“ der Tag gleich daneben und die Zahl der Tage; die Wahl steht in der Adresse
    await change(select(), "week"); expect(value()).toBe("Diese Woche"); expect(bar().querySelector(".db-range")).toBeNull(); expect(new URLSearchParams(window.location.search).get("period")).toBe("week");
    await change(select(), "since"); expect(value()).toBe("Erstellt ab");
    expect(bar().querySelector('.db-days input[aria-label="Dashboard: erstellt ab Tag"]')).toBeTruthy(); expect(clean(bar().querySelector(".db-range")?.textContent)).toMatch(/^\d+ Tage?$/);
    // „Zurücksetzen“ bringt alles auf den Anfang
    await change(select(), "last_30"); expect(value()).toBe("Letzte 30 Tage"); expect(bar().querySelector(".db-reset")).toBeTruthy();
    await click(bar().querySelector(".db-reset"), 900); expect(value()).toBe(defaultName); expect(bar().querySelector(".db-reset")).toBeNull();
    // Reiter „Plattformen“: dieselbe Leiste mit „Zeitraum nach“ – die Auswertung hat keine eigenen Filter mehr und rechnet mit dem Zeitraum oben
    await change(select(), "last_7", 600);
    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>(".dashboard-tabs button")); expect(tabs.map((node) => clean(node.textContent))).toEqual(["Übersicht", "Plattformen", "Firmenkunden"]); // seit v409, seit v482 Plattformen vor Firmenkunden dazu „Firmenkunden“
    await click(tabs[1], 1500); await until(() => root.querySelectorAll(".pr-card").length > 0); // v482: Plattformen an zweiter Stelle expect(clean(root.querySelector(".page-intro h1")?.textContent)).toBe("Plattformen");
    expect(value()).toBe("Letzte 7 Tage"); expect(root.querySelector(".pr-filter")).toBeNull(); expect(root.querySelector(".pr-quick")).toBeNull();
    expect(value(".db-seg-basis")).toBe("Zustelldatum"); expect(clean(bar().querySelector(".db-seg-basis .db-seg-text small")?.textContent)).toBe("Zeitraum nach");
    const week = dashboardRange("last_7", "", ""); const days = { from: berlinDay(week.from), to: berlinDay(week.until) };
    const cards = (await callProcedure("leadops.partnerReport", days) as { cards: Array<{ counts: { delivered: number } }> }).cards;
    await until(() => root.querySelector(".pr-card .pr-tile strong")?.textContent === String(cards[0].counts.delivered)); expect(root.querySelector(".pr-card .pr-tile strong")!.textContent).toBe(String(cards[0].counts.delivered));
    // „Zeitraum nach“: Bearbeitungsdatum – die Erklärung erscheint, die Wahl steht in der Adresse
    await change(bar().querySelector('select[aria-label="Zeitraum nach"]'), "processed", 900); expect(value(".db-seg-basis")).toBe("Bearbeitungsdatum");
    expect(clean(root.querySelector(".pr-basis-note")?.textContent)).toContain("Bearbeitungsdatum:"); expect(new URLSearchParams(window.location.search).get("basis")).toBe("processed");
    // Sparten aus der Leiste gelten auch hier (mehrere zugleich)
    await click(bar().querySelector(".db-seg-cats .cms-trigger"), 300); const option = root.querySelector<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)")!; await click(option, 900);
    const picked = table("leadCategories").find((category) => clean(option.querySelector(".cms-name")?.textContent).endsWith(String(category.name)))!;
    const narrowed = (await callProcedure("leadops.partnerReport", { ...days, basis: "processed", categoryIds: [picked.id] }) as { cards: Array<{ counts: { delivered: number } }> }).cards;
    await until(() => root.querySelector(".pr-card .pr-tile strong")?.textContent === String(narrowed[0].counts.delivered)); expect(root.querySelector(".pr-card .pr-tile strong")!.textContent).toBe(String(narrowed[0].counts.delivered));
  }, 60_000);

  it("Kategorien: die gewählten stehen als farbige Schilder im Feld – höchstens drei, dann „+ n“; die Ansage nennt alle beim Namen", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".db-seg-cats .cms-trigger")));
    const trigger = () => root.querySelector<HTMLButtonElement>(".db-seg-cats .cms-trigger")!;
    await click(trigger(), 300); const options = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)"));
    for (const index of [0, 1, 2, 3]) await click(options()[index], 300);
    const categories = table("leadCategories").filter((row) => row.tenantId === table("tenants")[0].id);
    const picked = options().filter((node) => node.classList.contains("is-on")).map((node) => categories.find((category) => clean(node.querySelector(".cms-name")?.textContent).endsWith(String(category.name)))!);
    expect(picked).toHaveLength(4);
    await act(async () => { fireEvent.pointerDown(root.querySelector("h1")!); }); await settle(600); // Klick daneben schließt die Liste
    const shown = picked; // Reihenfolge wie in der Liste
    expect(root.querySelector(".cms-pop")).toBeNull(); expect(clean(trigger().querySelector(".cms-text small")?.textContent)).toBe("Kategorie"); /* v483 */
    const pills = Array.from(trigger().querySelectorAll(".cms-pills .dash-pill.cat-strong"));
    expect(pills.map((pill) => clean(pill.textContent))).toEqual(shown.slice(0, 3).map((category) => String(category.name)));
    expect(pills.every((pill) => (pill as HTMLElement).style.getPropertyValue("--cat"))).toBe(true); // jede Sparte in ihrer Farbe
    expect(clean(trigger().querySelector(".cms-pills .cms-more")?.textContent)).toBe("+ 1");
    expect(trigger().getAttribute("aria-label")).toBe(`Kategorien wählen: ${shown.map((category) => category.name).join(", ")}`);
    expect(clean(trigger().querySelector(".cms-sum.has-pills")?.textContent)).toBe("4 Kategorien"); // auf dem Handy statt der Schilder
    // „Alle Sparten“: keine Schilder mehr
    await click(trigger(), 300); await click(root.querySelector(".cms-pop .cms-option.is-all"), 800);
    expect(trigger().querySelector(".cms-pills")).toBeNull(); expect(clean(trigger().querySelector(".cms-sum")?.textContent)).toBe("Alle Kategorien"); expect(clean(trigger().querySelector(".cms-text small")?.textContent)).toBe("Kategorie"); /* v483 */
  }, 60_000);

  it("Umsatz: Firmenkunden (Lead-Preise) und Plattformen (ihr Geld) – seit v408 je Kunde bzw. Plattform eine Zeile, dazu „Gesamtumsatz“; Erklärung per Klick auf ⓘ", async () => {
    const root = await open("page=Dashboard&period=all", 2500); await until(() => root.querySelectorAll(".db-rail .db-stat").length === 4 && !/–/.test(root.querySelectorAll(".db-rail .db-stat strong")[3]?.textContent ?? "–"));
    const range = { from: new Date(0), until: new Date() };
    const split = await callProcedure("leadops.revenueSplit", range) as { companies: number; companyLeads: number; byCompany: Array<{ name: string; revenue: number; leads: number }>; platforms: number; platformConfirmedLeads: number; platformOpenLeads: number; platformDelivered: number; byPlatform: Array<{ name: string; confirmed: number; confirmedLeads: number; openLeads: number }>; total: number };
    const figures = await callProcedure("leadops.statistics", range) as { revenue: number; delivered: number };
    const tiles = Array.from(root.querySelectorAll<HTMLElement>(".db-rail .db-stat"));
    expect(tiles.map((tile) => clean(tile.querySelector(".db-stat-label")?.textContent))).toEqual(["Ausgelieferte Leads", "Umsatz aus Firmenkunden", "Umsatz aus Plattformen", "Gesamtumsatz"]); // seit v400 ohne Kachel „Vorab abgelehnt“, seit v408 mit „Gesamtumsatz“
    // v570: je Kunde eine Zeile in seiner Umsatz-Kachel – Name, rechts das Geld, darunter seine Leads (ab sieben Kunden die ersten fünf, der Rest auf Klick)
    const rowsOf = (tile: Element) => Array.from(tile.querySelectorAll(".db-cust-row")).map((li) => [clean(li.querySelector(".db-cust-name")?.textContent), clean(li.querySelector(".db-cust-leads > b")?.textContent), clean(li.querySelector(".db-cust-money")?.textContent)]);
    const euros = (text: string | null | undefined) => Number(clean(text).replace(/[^\d,]/g, "").replace(",", "."));
    const leadsWord = (count: number) => `${count.toLocaleString("de-DE")} ${count === 1 ? "Lead" : "Leads"}`;
    const shown = <T,>(list: T[]) => (list.length >= 7 ? list.slice(0, 5) : list);
    // jeder Firmenkunde eine Zeile – die Zahl oben ist ihre Summe, der stärkste zuerst
    const firms = split.byCompany.filter((row) => row.leads > 0 || row.revenue > 0); expect(firms.length).toBeGreaterThan(1);
    expect(rowsOf(tiles[1])).toEqual(shown([...firms].sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || a.name.localeCompare(b.name, "de"))).map((row) => [row.name, row.leads ? row.leads.toLocaleString("de-DE") : "", money(row.revenue)]));
    expect(tiles[1].querySelector(".db-cust-list")!.getAttribute("aria-label")).toBe("Umsatz je Firmenkunde");
    expect(Math.round(firms.reduce((sum, row) => sum + row.revenue, 0) * 100) / 100).toBe(split.companies);
    expect(firms.map((row) => row.revenue)).toEqual([...firms.map((row) => row.revenue)].sort((a, b) => b - a)); // der stärkste zuerst
    expect(clean(tiles[1].querySelector("strong")?.textContent)).toBe(money(split.companies)); expect(clean(tiles[2].querySelector("strong")?.textContent)).toBe(money(split.platforms));
    expect(split.platformDelivered).toBeGreaterThan(0); expect(split.platforms).toBeGreaterThan(0); // die Vorschau liefert auch an Aroundhome – dort zählt, was Aroundhome zahlt
    expect(split.companies).toBeLessThan(figures.revenue); // die Lead-Preise der Plattform-Lieferungen stecken nicht mehr im Umsatz der Firmenkunden
    expect(clean(tiles[1].querySelector("small")?.textContent)).toBe(`Ø ${money(split.companies / split.companyLeads)} je Lead · ${split.companyLeads.toLocaleString("de-DE")} Leads`);
    expect(split.byPlatform.length).toBeGreaterThan(1);
    expect(clean(tiles[2].querySelector("small")?.textContent)).toBe(`${split.platformConfirmedLeads} Leads validiert${split.platformOpenLeads ? ` · ${split.platformOpenLeads} noch offen` : ""}`); // v559: „validiert“
    // jede Plattform eine Zeile – auch ohne Geld; zusammen die Zahl oben; darunter „… validiert · … offen“
    const platformRows = Array.from(tiles[2].querySelectorAll(".db-cust-row")); expect(platformRows.length).toBeGreaterThan(1); expect(tiles[2].querySelector(".db-cust-list")!.getAttribute("aria-label")).toBe("Geld je Plattform");
    for (const row of platformRows) expect(clean(row.querySelector(".db-cust-paid")?.textContent)).toMatch(/^([\d.]+ validiert|noch nichts validiert)( · [\d.]+ offen)?$/);
    if (platformRows.length < 7) expect(Math.round(platformRows.reduce((sum, row) => sum + euros(row.querySelector(".db-cust-money")?.textContent), 0) * 100) / 100).toBe(split.platforms);
    expect(Math.round(split.byPlatform.reduce((sum, row) => sum + row.confirmed, 0) * 100) / 100).toBe(split.platforms);
    // Gesamtumsatz: oben die Summe – seit v493 ohne die beiden Teile darunter (sie stehen in den Kacheln links daneben)
    expect(clean(tiles[3].querySelector("strong")?.textContent)).toBe(money(split.total)); expect(split.total).toBeCloseTo(split.companies + split.platforms, 2);
    expect(rowsOf(tiles[3])).toEqual([]); expect(tiles[3].querySelector(".db-cust")).toBeNull();
    // v566: statt „Ø … je ausgeliefertem Lead“ (über alle) der Durchschnitt getrennt für Firmenkunden und Plattformen
    expect(figures.delivered).toBeGreaterThan(0);
    expect(Array.from(tiles[3].querySelectorAll("small .db-avg")).map((line) => clean(line.textContent))).toEqual([`Ø ${money(split.companies / split.companyLeads)} je Lead an Firmenkunden`, split.platforms > 0 ? `Ø ${money(split.platforms / split.platformDelivered)} je Lead an Plattformen` : "Plattformen: noch nichts validiert"]);
    expect(tiles[3].className).toContain("is-good");
    // ⓘ: ein Klick zeigt die Erklärung, ein zweiter schließt sie
    await click(tiles[2].querySelector(".info-tip-trigger"), 400); expect(clean(popover()?.querySelector("strong")?.textContent)).toBe("Umsatz aus Plattformen"); expect(clean(popover()?.querySelector("span")?.textContent)).toBe(REVENUE_HINTS.platforms);
    await click(tiles[2].querySelector(".info-tip-trigger"), 400); expect(popover()).toBeNull();
    await click(tiles[1].querySelector(".info-tip-trigger"), 400); expect(clean(popover()?.querySelector("span")?.textContent)).toBe(REVENUE_HINTS.companies);
    await click(tiles[1].querySelector(".info-tip-trigger"), 400);
    await click(tiles[3].querySelector(".info-tip-trigger"), 400); expect(clean(popover()?.querySelector("strong")?.textContent)).toBe("Gesamtumsatz"); expect(clean(popover()?.querySelector("span")?.textContent)).toBe(REVENUE_HINTS.total);
    await click(tiles[3].querySelector(".info-tip-trigger"), 400);
  }, 60_000);

  it("Bestellverteilung: kurze Überschriften; Klick auf ⓘ zeigt den vollen Namen und die Erklärung, ein zweiter Klick schließt sie", async () => {
    const root = await open("page=Dashboard&period=all", 2500); await until(() => root.querySelectorAll("#dashboard-bestellverteilung thead th").length > 0);
    const heads = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung thead th"));
    const left = heads.find((th) => clean(th.textContent) === "Storno")!; expect(left).toBeTruthy(); // v481: „Reklamiert“ und „Übrig“ sind raus – Storno erklärt sich selbst
    await click(left.querySelector(".info-tip-trigger"), 400);
    expect(clean(popover()?.querySelector("strong")?.textContent)).toBe("Storno"); expect(clean(popover()?.querySelector("span")?.textContent)).toMatch(/^So viele ausgelieferte Leads hat die Plattform \(z\. B\. WattFox oder Aroundhome\) später storniert – für sie zahlt sie nicht\./); // v481
    await click(left.querySelector(".info-tip-trigger"), 400); expect(popover()).toBeNull();
    const revenue = heads.find((th) => clean(th.textContent) === "Umsatz")!; await click(revenue.querySelector(".info-tip-trigger"), 400);
    expect(clean(popover()?.querySelector("span")?.textContent)).toBe("Preise der ausgelieferten Leads laut Auslieferung. Was Plattformen wirklich zahlen, steht oben in der Kachel „Umsatz aus Plattformen“."); // v480: „ausgeliefert“ statt „angenommen“; v481: ohne „reklamiert“
    await click(revenue.querySelector(".info-tip-trigger"), 400); expect(popover()).toBeNull();
  }, 60_000);
});
