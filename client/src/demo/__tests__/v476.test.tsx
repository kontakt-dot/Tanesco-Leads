import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { localDayKey, timelineWindow } from "@/components/LeadTimeline";
import { LineGraph, type GraphPoint } from "@/components/LineGraph";

/**
 * Version 476 – Vorschau, Wünsche vom 10.12. (alle Namen erfunden):
 *  • Stundenverlauf: gezählt wie „Ausgeliefert“, „Dublette“ und „Abgelehnt“ der Auslieferungsverteilung, Stunden, die heute noch kommen, ohne „0 geliefert“.
 *  • „API-Fehler“: die Zahl am Menüpunkt passt zur Seite; „Absagen auswerten“ als eigenes Fenster; keine Push-Versuche mehr.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const number = (value: string | null | undefined) => Number(clean(value).replace(/\D/g, "")) || 0;

describe("Version 476 – Stundenverlauf und API-Fehler", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Lead-Verlauf (bis v502 „Stundenverlauf“): gezählt wie „Ausgeliefert“ bzw. „Dublette“ + „Abgelehnt“ – über den ganzen Zeitraum genau „Gesamt“ der Auslieferungsverteilung", async () => {
    const root = await open("page=Dashboard&period=all", 3500); await until(() => Boolean(root.querySelector("#dashboard-stundenverlauf .hourly-sum")) && Boolean(root.querySelector(".db-orders tfoot")));
    const total = Array.from(root.querySelectorAll(".db-orders tfoot td:not(.db-quota-cell)" /* v527: ohne „Kontingent“ */)).map((node) => number(node.querySelector("b")?.textContent ?? node.textContent)); // seit v481: Ausgeliefert, Dublette, Abgelehnt … – je die Zahl, darunter ihr Anteil
    // v503: über den ganzen Zeitraum gezählt (je Monat) ist es genau „Gesamt“ der Tabelle …
    type Bucket = { delivered: number; rejected: number };
    const add = (rows: Bucket[]) => rows.reduce((sum, row) => ({ delivered: sum.delivered + row.delivered, rejected: sum.rejected + row.rejected }), { delivered: 0, rejected: 0 });
    const all = add(await callProcedure("leadops.deliverySeries", { from: new Date(0), until: new Date(), unit: "month" }) as Bucket[]);
    expect(all.delivered).toBeGreaterThan(0); expect(all.delivered).toBe(total[0]); expect(all.rejected).toBe(total[1] + total[2]);
    // … und unter dem Graphen steht die Summe der gezeigten Ansicht – bei „Gesamt“ das laufende Jahr
    const frame = timelineWindow("jahr", localDayKey(new Date())); const year = add(await callProcedure("leadops.deliverySeries", { from: frame.from, until: frame.until, unit: "month" }) as Bucket[]);
    const sum = Array.from(root.querySelectorAll("#dashboard-stundenverlauf .hourly-sum b")).map((node) => number(node.textContent));
    expect(clean(root.querySelector("#dashboard-stundenverlauf .hourly-sum")?.textContent)).toMatch(/^In diesem Jahr: /); expect(sum[0]).toBe(year.delivered); expect(sum[1] ?? 0).toBe(year.rejected);
    expect(clean(root.querySelector("#dashboard-stundenverlauf .panel-title p")?.textContent)).toContain("in deutscher Zeit und gezählt wie „Ausgeliefert“, „Dublette“ und „Abgelehnt“ in der Auslieferungsverteilung oben.");
    const detail = clean(root.querySelector("#dashboard-stundenverlauf .hourly-detail strong")?.textContent); expect(detail).toMatch(/^[A-ZÄÖÜ][a-zäöü]{2} \d{4} · \d+ geliefert/); expect(detail).not.toMatch(/ Leads?\b/); // der stärkste Monat; nicht „12 Leads“ samt Absagen
    expect(Boolean(root.querySelector("#dashboard-stundenverlauf .lg-future"))).toBe(new Date().getMonth() < 11); // Monate nach dem laufenden „kommen noch“
  }, 60_000);

  it("Graph: Stunden, die noch kommen, haben keine Linie, keinen Punkt und keine „0 geliefert“ – nur „kommt noch“", async () => {
    const points: GraphPoint[] = Array.from({ length: 24 }, (_, hour) => ({ key: hour, tick: hour % 3 === 0 ? `${String(hour).padStart(2, "0")}:00` : undefined, value: hour >= 8 && hour <= 10 ? [9, 10, 7][hour - 8] : 0, second: hour === 9 ? 2 : 0, pending: hour > 10, title: hour > 10 ? `${hour}:00 · diese Stunde kommt noch` : `${hour}:00 · geliefert` }));
    const picked: Array<string | number> = [];
    const view = render(<LineGraph points={points} label="Probe" mainName="geliefert" secondName="vorab abgelehnt" onSelect={(key) => picked.push(key)} />);
    const future = view.container.querySelector<HTMLElement>(".lg-future")!; expect(future).toBeTruthy(); expect(future.style.left).toBe(`${(11 / 24) * 100}%`); expect(clean(future.textContent)).toBe("kommt noch");
    expect(view.container.querySelectorAll(".lg-dot:not(.is-second)")).toHaveLength(3); expect(view.container.querySelectorAll(".lg-ticks span")).toHaveLength(8);
    const hits = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".lg-hit")); expect(hits).toHaveLength(24);
    expect(hits[18].getAttribute("aria-disabled")).toBe("true"); expect(hits[18].getAttribute("aria-label")).toBe("18:00 · diese Stunde kommt noch"); expect(hits[9].getAttribute("aria-disabled")).toBeNull();
    await act(async () => { fireEvent.click(hits[18]); fireEvent.click(hits[9]); }); expect(picked).toEqual([9]);
    expect(clean(view.container.querySelector(".lg-mark")?.textContent)).toBe("10");
    const area = view.container.querySelector(".lg-area")!.getAttribute("d")!; expect(area).toContain(`L${Math.round(((10 + 0.5) / 24) * 1000 * 10) / 10},200`); // die Fläche endet bei der laufenden Stunde
  });

  it("API-Fehler: vorgewählt „Letzte 30 Tage“ – die Kachel ist die Zahl am Menüpunkt; bei einem Filter sagt ein Hinweis, wie viele es ohne Filter sind", async () => {
    const root = await open("page=API-Fehler", 3200); await until(() => Boolean(root.querySelector(".af-tile strong")) && number(root.querySelector(".af-tile strong")?.textContent) > 0);
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Zeitraum auswählen"]')!; expect(select.value).toBe(""); expect(clean(select.selectedOptions[0]?.textContent)).toBe("Letzte 30 Tage");
    const tile = number(root.querySelector(".af-tile strong")?.textContent);
    const badge = () => Array.from(root.querySelectorAll(".nav-item")).find((node) => clean(node.querySelector("span")?.textContent) === "API Controlling")?.querySelector(".nav-badge"); // v542: Menüpunkt umbenannt
    await until(() => number(badge()?.textContent) === tile);
    expect(number(badge()?.textContent)).toBe(tile); // Zahl am Menüpunkt = „Offene Probleme“
    expect(root.querySelector(".af-badge-note")).toBeNull();
    // die Liste steht direkt unter den Kacheln, die API-Gesundheit darunter
    const sections = Array.from(root.querySelectorAll(".af > section")).map((node) => node.getAttribute("aria-label")); expect(sections.indexOf("Leads, die nicht rausgegangen sind")).toBeLessThan(sections.indexOf("API-Gesundheit"));
    // ein Filter – der Hinweis nennt die Zahl am Menüpunkt, „Alle … anzeigen“ setzt zurück
    await type(root.querySelector('input[aria-label="Probleme durchsuchen"]'), "zz-niemand-heisst-so", 900);
    const note = root.querySelector(".af-badge-note")!; expect(note).toBeTruthy();
    expect(clean(note.querySelector("p")?.textContent)).toBe(`Am Menüpunkt „API Controlling“ steht ${tile.toLocaleString("de-DE")} – alle offenen Probleme der letzten 30 Tage. Hier stehen 0, weil ein Filter gesetzt ist.`);
    await click(Array.from(note.querySelectorAll("button")).find((node) => clean(node.textContent) === `Alle ${tile.toLocaleString("de-DE")} anzeigen`), 900);
    expect(root.querySelector(".af-badge-note")).toBeNull(); expect(root.querySelector<HTMLInputElement>('input[aria-label="Probleme durchsuchen"]')!.value).toBe("");
    // „Gesamter Zeitraum“ gibt es weiter
    expect(Array.from(select.options).map((option) => clean(option.textContent))).toContain("Gesamter Zeitraum");
  }, 60_000);

  it("API-Fehler: „Absagen auswerten“ ist ein eigenes Fenster – Knopf oben, Esc und X schließen, aus dem Dashboard mit ?fenster=absagen; keine Push-Versuche", async () => {
    const root = await open("page=API-Fehler", 3000); await until(() => Boolean(root.querySelector(".af .page-intro")));
    expect(root.querySelector(".af-rf")).toBeNull(); expect(root.querySelector('section[aria-label="Push-Versuche"]')).toBeNull();
    const button = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".af .page-intro button")).find((node) => clean(node.textContent) === "Absagen auswerten");
    await click(button(), 600);
    const dialog = root.querySelector('.af-window[role="dialog"]')!; expect(dialog).toBeTruthy(); expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(clean(dialog.querySelector("h2")?.textContent)).toBe("Absagen auswerten"); expect(clean(dialog.querySelector(".af-head p")?.textContent)).toContain("in den letzten 30 Tagen");
    await act(async () => { fireEvent.keyDown(window, { key: "Escape" }); }); await settle(300); expect(root.querySelector(".af-window")).toBeNull();
    await click(button(), 600); await click(root.querySelector(".af-window-close"), 300); expect(root.querySelector(".af-window")).toBeNull();
    cleanup(); const again = await open("page=API-Fehler&fenster=absagen", 3000);
    expect(again.querySelector('.af-window section[aria-label="Absagen auswerten"]')).toBeTruthy();
    await click(again.querySelector(".af-overlay"), 300); expect(again.querySelector(".af-window")).toBeNull(); expect(window.location.search).not.toContain("fenster="); // Klick daneben schließt – und die Adresse öffnet es nicht noch einmal
  }, 60_000);
});
