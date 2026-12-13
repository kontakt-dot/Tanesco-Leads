import { trpc } from "@/lib/trpc";
import { COMPANY_HINTS } from "@/components/CompanyCustomers";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { timelineWindow } from "@/components/LeadTimeline";

/**
 * Version 409 – Dashboard: neuer Reiter „Firmenkunden“ (Kennzahlen, Verlauf, je Firmenkunde eine Zeile, was an wen ging, letzte Auslieferungen),
 * Stundenverlauf und der kleine Verlauf in „Ausgelieferte Leads“ als Graph statt Balken; unter „Leads“ steht in „Preis“, was eine Plattform zahlt.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const money = (value: number) => clean(new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(value));
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const forget = () => { try { for (const key of ["tanesco.dashboard-categories", "tanesco.dashboard-period", "tanesco.dashboard-custom-range"]) localStorage.removeItem(key); } catch { /* egal */ } };

describe("Version 409 – Reiter „Firmenkunden“", () => {
  beforeEach(() => { cleanup(); resetStore(); forget(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); forget(); });

  it("drei Reiter; „Firmenkunden“ zeigt Kennzahlen, Verlauf, Kategorien, je Kunde eine Zeile, was an wen ging und die letzten Auslieferungen – passend zur Übersicht", async () => {
    const before = new Date(); const root = await open("page=Dashboard&period=all");
    const tabs = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".dashboard-tabs button"));
    expect(tabs().map((node) => clean(node.textContent))).toEqual(["Übersicht", "Plattformen", "Firmenkunden"]); // seit v482 Plattformen vor Firmenkunden
    await click(tabs()[2], 1500); await until(() => root.querySelectorAll(".fk-rail .fk-kpi").length === 6); // v482: Firmenkunden an dritter Stelle
    expect(param("page")).toBe("Dashboard"); expect(param("tab")).toBe("firmenkunden"); expect(tabs()[2].getAttribute("aria-selected")).toBe("true");
    expect(clean(root.querySelector(".page-intro h1")?.textContent)).toBe("Firmenkunden");
    const report = await call("leadops.companyReport", { from: new Date(0), until: before }); const split = await call("leadops.revenueSplit", { from: new Date(0), until: before });
    expect([report.totals.revenue, report.totals.leads]).toEqual([split.companies, split.companyLeads]); // dieselben Zahlen wie „Umsatz aus Firmenkunden“
    const kpis = Array.from(root.querySelectorAll<HTMLElement>(".fk-rail .fk-kpi"));
    expect(kpis.map((node) => clean(node.querySelector(".fk-kpi-label")?.textContent))).toEqual(["Aktive Firmenkunden", "Ausgelieferte Leads", "Umsatz", "Reklamationsquote", "Annahme", "Offene Leadmengen"]);
    expect(kpis.slice(0, 3).map((node) => clean(node.querySelector("strong")?.textContent))).toEqual([String(report.totals.customers), report.totals.leads.toLocaleString("de-DE"), money(report.totals.revenue)]);
    expect(clean(kpis[0].querySelector("small")?.textContent)).toContain(`von ${report.totals.known} Firmenkunden`);
    expect(root.querySelector(".fk-caption")).toBeNull(); // v493: kein Satz, der Kunden, Leads und Umsatz noch einmal sagt – die stehen in den Kennzahlen
    expect(Array.from(root.querySelectorAll(".fk-head-note")).filter((note) => /\d/.test(note.textContent ?? ""))).toHaveLength(0); // v493: keine Zahlen rechts über Verlauf, Kategorien und Kundenliste („an Firmenkunden“ bei den letzten Auslieferungen bleibt)
    // ⓘ erklärt die Kennzahl
    await click(kpis[3].querySelector(".info-tip-trigger"), 400); expect(clean(document.querySelector('[data-slot="popover-content"].info-tip span')?.textContent)).toBe(COMPANY_HINTS.claims); await click(kpis[3].querySelector(".info-tip-trigger"), 300);
    // Verlauf als Graph: ein Abschnitt je Tag; Drüberfahren zeigt die Zahlen
    const hits = Array.from(root.querySelectorAll<HTMLButtonElement>(".fk-graph .lg-hit")); expect(hits).toHaveLength(report.timeline.length); expect(report.unit).toBe("day");
    const busiest = report.timeline.reduce((best: number, bucket: { leads: number }, index: number) => (bucket.leads > report.timeline[best].leads ? index : best), 0);
    await act(async () => { fireEvent.mouseEnter(hits[busiest]); }); await settle(100);
    const top = report.timeline[busiest]; expect(clean(root.querySelector(".fk-graph .lg-tip strong")?.textContent)).toBe(clean(`${top.title} · ${top.leads === 1 ? "1 Lead" : `${top.leads} Leads`} · ${money(top.revenue)}`));
    expect(root.querySelector(".fk-graph .lg-cross")).toBeTruthy(); expect(clean(root.querySelector(".fk-graph .lg-mark")?.textContent)).toBe(String(report.timeline[busiest].leads));
    await act(async () => { fireEvent.mouseLeave(root.querySelector(".fk-graph .lg-plot")!); }); await settle(100); expect(root.querySelector(".fk-graph .lg-tip")).toBeNull();
    // Sparten, je Firmenkunde eine Zeile (der stärkste oben, Name öffnet den Kunden), was an wen ging, die letzten Auslieferungen
    expect(root.querySelectorAll(".fk-cats li")).toHaveLength(report.categories.length);
    const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>(".fk-table tbody tr")); expect(rows).toHaveLength(report.customers.length);
    expect(rows.map((tr) => clean(tr.querySelector(".fk-who-text a, .fk-who-text b")?.textContent))).toEqual(report.customers.map((row: { name: string }) => row.name));
    const first = report.customers[0]; expect(rows[0].querySelector(".fk-who-text a")?.getAttribute("href")).toBe(`/?page=Kunden&member=${first.membershipId}`);
    expect(clean(rows[0].querySelector(".fk-leads b")?.textContent)).toBe(String(first.leads)); expect(clean(rows[0].querySelector(".fk-money b")?.textContent)).toBe(money(first.revenue));
    expect(rows[0].querySelector(".fk-spark")).toBeNull(); expect(rows[0].className).toContain("is-top"); // v493: ohne Spalte „Verlauf“
    expect(root.querySelector(".fk-matrix")).toBeNull(); expect(root.querySelector(".fk-panel-matrix")).toBeNull(); // v493: „Was an wen ging“ ist weg – die Kategorien je Kunde stehen in der Kundenliste
    const recent = Array.from(root.querySelectorAll(".fk-recent li")); expect(recent).toHaveLength(report.recent.length); expect(recent.length).toBeLessThanOrEqual(10);
    expect(clean(recent[0].querySelector(".fk-recent-to")?.textContent)).toBe(`an ${report.recent[0].buyerName}`);
    // zurück zur Übersicht: die Adresse vergisst den Reiter
    await click(tabs()[0], 1200); expect(param("tab")).toBeNull(); expect(root.querySelector(".fk-rail")).toBeNull();
  }, 60_000);

  it("die Adresse öffnet den Reiter direkt; mit Kategorie in der Leiste zählen nur diese Leads", async () => {
    localStorage.setItem("tanesco.dashboard-categories", JSON.stringify([1]));
    const before = new Date(); const root = await open("page=Dashboard&tab=firmenkunden&period=all"); await until(() => root.querySelectorAll(".fk-rail .fk-kpi").length === 6);
    expect(clean(root.querySelector(".page-intro h1")?.textContent)).toBe("Firmenkunden");
    const report = await call("leadops.companyReport", { from: new Date(0), until: before, categoryIds: [1] });
    expect(report.categories.every((row: { categoryId: number }) => row.categoryId === 1)).toBe(true);
    expect(clean(root.querySelectorAll(".fk-rail .fk-kpi strong")[1]?.textContent)).toBe(report.totals.leads.toLocaleString("de-DE"));
    expect(root.querySelectorAll(".fk-cats li")).toHaveLength(1);
  }, 60_000);
});

describe("Version 409 – Graphen statt Balken in der Übersicht", () => {
  beforeEach(() => { cleanup(); resetStore(); forget(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); forget(); });

  it("„Ausgelieferte Leads“ hat oben rechts einen kleinen Graphen; der Lead-Verlauf (bis v502 „Stundenverlauf“) zeigt an einem Tag 24 Stunden – Klick wählt eine Stunde", async () => {
    // v503: „Tag“ zeigt genau einen Tag (bis v502 alle Tage des Zeitraums zusammen) – genommen wird ein Tag der Vorschau mit Leads in mehreren Stunden („Einzelner Tag“ oben)
    const days = (await call("leadops.deliverySeries", { from: new Date(0), until: new Date(), unit: "day" }) as Array<{ key: string; delivered: number }>).filter((day) => day.delivered > 0).sort((a, b) => b.delivered - a.delivered);
    let picked = ""; let values: number[] = [];
    for (const day of days) { const frame = timelineWindow("tag", day.key); const hours = (await call("leadops.deliverySeries", { from: frame.from, until: frame.until, unit: "hour" }) as Array<{ delivered: number }>).map((bucket) => bucket.delivered); if (hours.filter((value) => value > 0).length >= 2) { picked = day.key; values = hours; break; } }
    expect(picked).not.toBe("");
    try { localStorage.setItem("tanesco.dashboard-open-range", JSON.stringify({ since: picked, before: picked, day: picked })); } catch { /* egal */ }
    const root = await open("page=Dashboard&period=day"); await until(() => Boolean(root.querySelector(".hourly-graph .lg-hit")));
    expect(root.querySelector(".ltl-views button.is-on")?.textContent).toBe("Tag");
    expect(root.querySelector(".db-rail .db-stat .db-spark svg .lg-line")).toBeTruthy(); expect(root.querySelectorAll(".db-spark > i:not(.lg-spark-peak)")).toHaveLength(0);
    const graph = root.querySelector<HTMLElement>(".hourly-graph")!; expect(graph.getAttribute("aria-label")).toBe("Stündliche Auslieferungsereignisse");
    const hits = Array.from(graph.querySelectorAll<HTMLButtonElement>(".lg-hit")); expect(hits).toHaveLength(24);
    expect(Array.from(graph.querySelectorAll(".lg-ticks span")).map((node) => node.textContent)).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00"]);
    expect(Array.from(graph.querySelectorAll(".lg-key span")).map((node) => clean(node.textContent))).toEqual(["geliefert", "vorab abgelehnt"].slice(0, graph.querySelector(".lg-line.is-second") ? 2 : 1));
    const peak = Math.max(...values); // v476: „geliefert“ zählt wie „Ausgeliefert“ (auch später reklamierte)
    expect(clean(graph.querySelector(".lg-mark")?.textContent)).toBe(String(peak)); // nur der höchste Punkt trägt seine Zahl
    const hour = values.findIndex((value, index) => value > 0 && index !== values.indexOf(peak));
    await click(hits[hour], 400); expect(hits[hour].getAttribute("aria-pressed")).toBe("true");
    expect(clean(root.querySelector(".hourly-detail strong")?.textContent)).toMatch(new RegExp(`^${String(hour).padStart(2, "0")}:00–${String(hour + 1).padStart(2, "0")}:00 Uhr`));
    expect(clean(root.querySelector(".hourly-detail")?.textContent)).toContain("Eine andere Stunde im Graphen anklicken");
    await click(hits[hour], 400); expect(hits[hour].getAttribute("aria-pressed")).toBe("false"); // zweiter Klick: wieder die stärkste Stunde
    try { localStorage.removeItem("tanesco.dashboard-open-range"); } catch { /* egal */ }
  }, 90_000);
});

describe("Version 409 – Leads: was die Plattform zahlt, steht in „Preis“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Leads an eine Plattform: Provision grün „von …“, storniert mit 0 € – der Preis beim Lead bleibt (Hinweis beim Drüberfahren)", async () => {
    const root = await open("page=Leads", 2500); await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    await click(Array.from(root.querySelectorAll("button")).find((node) => /^Ausgeliefert(\d|\s|$)/.test(clean(node.textContent))), 1200);
    const all = await call("leadops.listLeadsPaged", { status: "zugewiesen", page: 1, pageSize: -1 });
    const platformOf = new Map((all.rows as Array<{ publicId: string; platform: any; cost: string }>).map((row) => [row.publicId, row]));
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".lt-row[data-lead]")); expect(rows.length).toBeGreaterThan(5);
    let shown = 0;
    for (const row of rows) {
      const lead = platformOf.get(row.dataset.lead!)!; const cell = row.querySelector<HTMLElement>(".lt-price-platform");
      if (!lead.platform) { expect(cell).toBeNull(); continue; }
      shown += 1; expect(cell).toBeTruthy(); expect(clean(cell!.title)).toContain(`Der Preis beim Lead (${money(Number(lead.cost))}) bleibt unverändert.`);
      if (lead.platform.status === "confirmed") expect(clean(cell!.textContent)).toBe(`${money(lead.platform.commission)}${lead.platform.paid ? "ausgezahlt" : `von ${lead.platform.partner}`}`);
      if (lead.platform.status === "cancelled") expect(clean(cell!.textContent)).toBe(`${money(0)}storniert`);
    }
    expect(shown).toBeGreaterThan(0);
  }, 60_000);
});
