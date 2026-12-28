import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { localDayKey, shiftAnchor, timelineWindow, viewForRange, type TimelineView } from "@/components/LeadTimeline";

/**
 * Version 503 – Wunsch vom 13.12.: „die Stunden der einzelnen Tage wie jetzt – aber auch die gesamte Woche, den gesamten Monat, das gesamte Jahr …
 * filtern und entsprechend die Graphen sehen“ und „benenne den Stundenverlauf sinnvoll um“ → „Lead-Verlauf“. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 3000) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const number = (value: string | null | undefined) => Number(clean(value).replace(/\D/g, "")) || 0;
const forget = () => { try { for (const key of ["tanesco.dashboard-categories", "tanesco.dashboard-period", "tanesco.dashboard-custom-range", "tanesco.dashboard-open-range"]) window.localStorage.removeItem(key); } catch { /* egal */ } };
type Bucket = { key: string; delivered: number; rejected: number };
const series = async (view: TimelineView, anchor: string) => { const frame = timelineWindow(view, anchor); return await callProcedure("leadops.deliverySeries", { from: frame.from, until: frame.until, unit: frame.unit }) as Bucket[]; };

describe("Version 503 – Lead-Verlauf: Tag, Woche, Monat, Jahr", () => {
  beforeEach(() => { cleanup(); resetStore(); forget(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); forget(); });

  it("heißt „Lead-Verlauf“; bei „Gesamt“ zuerst das Jahr je Monat – ins nächste Jahr geht es nicht, die Summe ist die des Jahres", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".lead-timeline .hourly-graph .lg-hit")));
    const panel = root.querySelector<HTMLElement>("#dashboard-stundenverlauf .lead-timeline")!;
    expect(clean(panel.querySelector("h2")?.textContent)).toBe("Lead-Verlauf"); expect(panel.textContent).not.toContain("Stundenverlauf");
    const views = Array.from(panel.querySelectorAll<HTMLButtonElement>(".ltl-views button"));
    expect(views.map((node) => clean(node.textContent))).toEqual(["Tag", "Woche", "Monat", "Jahr"]); expect(views.map((node) => node.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "true"]);
    const today = localDayKey(new Date());
    expect(clean(panel.querySelector(".ltl-nav strong")?.textContent)).toBe(today.slice(0, 4));
    const graph = panel.querySelector<HTMLElement>(".hourly-graph")!; expect(graph.getAttribute("aria-label")).toBe("Auslieferungen je Monat");
    expect(graph.querySelectorAll(".lg-hit")).toHaveLength(12);
    expect(Array.from(graph.querySelectorAll(".lg-ticks span")).map((node) => node.textContent)).toEqual(["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"]);
    expect(panel.querySelector<HTMLButtonElement>('.ltl-nav button[aria-label="Jahr danach"]')!.disabled).toBe(true); expect(panel.querySelector(".ltl-today")).toBeNull();
    const year = await series("jahr", today); const sums = Array.from(panel.querySelectorAll(".hourly-sum b")).map((node) => number(node.textContent));
    expect(sums[0]).toBe(year.reduce((sum, bucket) => sum + bucket.delivered, 0)); expect(sums[0]).toBeGreaterThan(0);
    // Jahr davor: in der Vorschau gibt es da keine Leads – das steht in Worten da, „Heute“ führt zurück
    await click(panel.querySelector('.ltl-nav button[aria-label="Jahr davor"]'), 900); await until(() => clean(panel.querySelector(".ltl-nav strong")?.textContent) === String(Number(today.slice(0, 4)) - 1));
    const before = await series("jahr", shiftAnchor("jahr", today, -1));
    if (before.every((bucket) => !bucket.delivered && !bucket.rejected)) expect(clean(panel.textContent)).toContain("In diesem Jahr ist kein Lead an einen Käufer gegangen.");
    expect(panel.querySelector<HTMLButtonElement>('.ltl-nav button[aria-label="Jahr danach"]')!.disabled).toBe(false);
    await click(panel.querySelector(".ltl-today"), 900); await until(() => Boolean(panel.querySelector(".hourly-graph")));
    expect(clean(panel.querySelector(".ltl-nav strong")?.textContent)).toBe(today.slice(0, 4)); expect(panel.querySelector(".ltl-today")).toBeNull();
  }, 90_000);

  it("Woche: je Tag Montag bis Sonntag, mit Pfeilen eine Woche zurück und wieder vor – die Summe passt zur gezeigten Woche", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".lead-timeline .hourly-graph .lg-hit")));
    const panel = root.querySelector<HTMLElement>("#dashboard-stundenverlauf .lead-timeline")!; const today = localDayKey(new Date());
    await click(Array.from(panel.querySelectorAll(".ltl-views button")).find((node) => clean(node.textContent) === "Woche"), 900); await until(() => clean(panel.querySelector(".ltl-nav strong")?.textContent).startsWith("KW "));
    const label = clean(panel.querySelector(".ltl-nav strong")?.textContent); expect(label).toMatch(/^KW \d{1,2} · \d{2}\.\d{2}\. – \d{2}\.\d{2}\.\d{4}$/);
    const check = async (anchor: string) => {
      const week = await series("woche", anchor); expect(week).toHaveLength(7);
      const delivered = week.reduce((sum, bucket) => sum + bucket.delivered, 0); const rejected = week.reduce((sum, bucket) => sum + bucket.rejected, 0);
      if (!delivered && !rejected) { expect(clean(panel.textContent)).toMatch(/In dieser Woche ist (noch )?kein Lead an einen Käufer gegangen\./); return; }
      const graph = panel.querySelector<HTMLElement>(".hourly-graph")!; expect(graph.getAttribute("aria-label")).toBe("Auslieferungen je Tag");
      const ticks = Array.from(graph.querySelectorAll(".lg-ticks span")).map((node) => clean(node.textContent)); expect(ticks).toHaveLength(7);
      expect(ticks[0]).toMatch(/^Mo\.?, \d{2}\.\d{2}\.?$/); expect(ticks[6]).toMatch(/^So\.?, \d{2}\.\d{2}\.?$/);
      expect(clean(panel.querySelector(".hourly-sum")?.textContent)).toMatch(/^In dieser Woche: /); expect(number(panel.querySelector(".hourly-sum b")?.textContent)).toBe(delivered);
    };
    await check(today); expect(panel.querySelector<HTMLButtonElement>('.ltl-nav button[aria-label="Woche danach"]')!.disabled).toBe(true);
    await click(panel.querySelector('.ltl-nav button[aria-label="Woche davor"]'), 1200); await until(() => clean(panel.querySelector(".ltl-nav strong")?.textContent) !== label);
    expect(clean(panel.querySelector(".ltl-nav strong")?.textContent)).toMatch(/^KW \d{1,2} · /); await check(shiftAnchor("woche", today, -1));
    expect(panel.querySelector(".ltl-today")).toBeTruthy();
    await click(panel.querySelector('.ltl-nav button[aria-label="Woche danach"]'), 1200); await until(() => clean(panel.querySelector(".ltl-nav strong")?.textContent) === label);
    expect(panel.querySelector(".ltl-today")).toBeNull();
  }, 90_000);

  it("Tag: 24 Stunden; Monat: jeder Tag des Monats – die Ansicht oben passt zum Zeitraum (Letzter Monat → Monat)", async () => {
    expect(viewForRange(new Date(2026, 11, 13), new Date(2026, 11, 13, 23, 59))).toBe("tag"); expect(viewForRange(new Date(2026, 11, 7), new Date(2026, 11, 13, 23, 59))).toBe("woche");
    expect(viewForRange(new Date(2026, 10, 1), new Date(2026, 10, 30, 23, 59))).toBe("monat"); expect(viewForRange(new Date(0), new Date(2026, 11, 13))).toBe("jahr");
    expect(viewForRange(new Date(2026, 11, 7), new Date(2026, 11, 7, 9), "week")).toBe("woche"); expect(viewForRange(new Date(2026, 11, 1), new Date(2026, 11, 2, 9), "month")).toBe("monat"); // Montagmorgen, Monatsanfang: die Art zählt
    const root = await open("page=Dashboard&period=last_month"); await until(() => Boolean(root.querySelector(".lead-timeline .ltl-views button.is-on")));
    const panel = root.querySelector<HTMLElement>("#dashboard-stundenverlauf .lead-timeline")!;
    expect(clean(panel.querySelector(".ltl-views button.is-on")?.textContent)).toBe("Monat");
    const now = new Date(); const last = new Date(now.getFullYear(), now.getMonth(), 0); // letzter Tag des Vormonats
    expect(clean(panel.querySelector(".ltl-nav strong")?.textContent)).toBe(last.toLocaleDateString("de-DE", { month: "long", year: "numeric" }));
    const month = await series("monat", localDayKey(last)); expect(month).toHaveLength(last.getDate());
    if (month.some((bucket) => bucket.delivered || bucket.rejected)) { await until(() => Boolean(panel.querySelector(".hourly-graph .lg-hit"))); expect(panel.querySelectorAll(".hourly-graph .lg-hit")).toHaveLength(last.getDate()); expect(panel.querySelector(".lg-future")).toBeNull(); }
    // „Tag“ – der letzte Tag des Vormonats: 24 Stunden, nichts „kommt noch“
    await click(Array.from(panel.querySelectorAll(".ltl-views button")).find((node) => clean(node.textContent) === "Tag"), 900);
    expect(clean(panel.querySelector(".ltl-nav strong")?.textContent)).toBe(last.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }));
    const day = await series("tag", localDayKey(last)); expect(day).toHaveLength(24);
    if (day.some((bucket) => bucket.delivered || bucket.rejected)) { await until(() => Boolean(panel.querySelector(".hourly-graph .lg-hit"))); expect(panel.querySelectorAll(".hourly-graph .lg-hit")).toHaveLength(24); expect(panel.querySelector(".hourly-graph")?.getAttribute("aria-label")).toBe("Stündliche Auslieferungsereignisse"); }
    else expect(clean(panel.textContent)).toContain("An diesem Tag ist kein Lead an einen Käufer gegangen.");
  }, 90_000);

  it("der kleine Graph in „Ausgelieferte Leads“ folgt dem Zeitraum: „Gesamt“ in der Vorschau je Tag (alle Leads aus den letzten Wochen), ein Tag je Stunde", async () => {
    const auto = await callProcedure("leadops.deliverySeries", { from: new Date(0), until: new Date(), unit: "auto" }) as Bucket[];
    expect(auto[0].key).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(auto.length).toBeGreaterThan(5); expect(auto.length).toBeLessThan(63);
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".db-rail .db-stat .db-spark")));
    expect(root.querySelector(".db-rail .db-stat .db-spark")?.getAttribute("aria-label")).toBe("Je Tag im Zeitraum"); // v570: als Name des Graphen (der Hinweis beim Drüberfahren zeigt jetzt je Punkt Zeit und Anzahl)
    cleanup(); const busiest = [...auto].sort((a, b) => b.delivered - a.delivered)[0].key;
    try { window.localStorage.setItem("tanesco.dashboard-open-range", JSON.stringify({ since: busiest, before: busiest, day: busiest })); } catch { /* egal */ }
    const day = await open("page=Dashboard&period=day"); await until(() => Boolean(day.querySelector(".db-rail .db-stat .db-spark")));
    expect(day.querySelector(".db-rail .db-stat .db-spark")?.getAttribute("aria-label")).toBe("Verteilung über den Tag (0–23 Uhr)");
    expect(clean(day.querySelector(".lead-timeline .ltl-views button.is-on")?.textContent)).toBe("Tag");
  }, 90_000);
});
