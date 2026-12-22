import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { berlinDay } from "../../../../shared/partner-report";
import { revenuePeriodText, weekWindow, type PartnerWeekEntry } from "../../../../shared/partner-week";

/**
 * Version 543 – Wünsche vom 22.12., 15:12 und 15:16: bei WattFox der Zeitraum, in dem der Umsatz entstanden ist; derselbe Wochenstand bei Aroundhome (wie im Bild
 * von WattFox, ohne Zeitraum). Die Vorschau zeigt erfundene Meetings.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const shift = (day: string, count: number) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };
const blocks = (root: ParentNode, who: RegExp) => Array.from(root.querySelectorAll<HTMLElement>(".pr-week")).filter((node) => who.test(node.querySelector("h4")?.textContent ?? ""));
const input = (root: ParentNode, label: string) => root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
type Card = { account: { id: number; provider: string } };

describe("Version 543 – Wochenstand: Zeitraum des Umsatzes (WattFox), derselbe Wochenstand bei Aroundhome", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Plattformen: jede Karte von Aroundhome hat den Wochenstand wie WattFox (ohne Zeitraum) – bei WattFox steht beim Umsatz, wann er entstanden ist", async () => {
    const today = berlinDay(new Date()); const cards = ((await callProcedure("leadops.partnerReport", {})) as { cards: Card[] }).cards;
    const aroundhome = cards.filter((card) => card.account.provider === "aroundhome" && card.account.id > 0); expect(aroundhome.length).toBeGreaterThan(0);
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30");
    const view = renderApp();
    await until(() => blocks(view.container, /mit Aroundhome/).filter((node) => node.querySelector(".pr-week-values")).length === aroundhome.length && Boolean(blocks(view.container, /mit WattFox/)[0]?.querySelector(".pr-week-values")));
    const ah = blocks(view.container, /mit Aroundhome/); expect(ah).toHaveLength(aroundhome.length);
    const values = Array.from(ah[0].querySelectorAll(".pr-week-value")).map((node) => clean(node.textContent));
    expect(Array.from(ah[0].querySelectorAll(".pr-week-value > span")).map((node) => clean(node.textContent))).toEqual(["CPL Photovoltaik", "CPL Wärmepumpe", "Umsatz", "Dublettenquote automatisch"]);
    expect(values[0]).toContain("36,50 €"); expect(values[0]).toContain("vorher 35,00 €"); expect(values[2]).toContain("8.150,00 €"); expect(values[2]).not.toContain("entstanden");
    const wattfox = blocks(view.container, /mit WattFox/)[0]; const umsatz = clean(wattfox.querySelectorAll(".pr-week-value")[2].textContent);
    expect(umsatz).toContain(`entstanden ${revenuePeriodText(shift(today, -14), shift(today, -1))}`); expect(umsatz).toContain("vorher 11.200,00 €");
    await act(async () => { (wattfox.querySelector(".pr-week-history") as HTMLDetailsElement).open = true; }); await settle(100);
    expect(clean(wattfox.querySelector(".pr-week-row .pr-week-period")?.textContent)).toBe(revenuePeriodText(shift(today, -14), shift(today, -8)));
  }, 60_000);

  it("WattFox: „Zeitraum des Umsatzes“ – vorgewählt die 7 Tage bis zum Meeting, wandert mit dem Tag mit, eigener Zeitraum wird gespeichert; bei Aroundhome gibt es das Feld nicht", async () => {
    const today = berlinDay(new Date()); const wattfoxId = ((await callProcedure("leadops.partnerReport", {})) as { cards: Card[] }).cards.find((card) => card.account.provider === "wattfox")!.account.id;
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30");
    const view = renderApp();
    await until(() => Boolean(blocks(view.container, /mit WattFox/)[0]?.querySelector(".pr-week-values")) && Boolean(blocks(view.container, /mit Aroundhome/)[0]?.querySelector(".pr-week-values")));
    const wattfox = () => blocks(view.container, /mit WattFox/)[0]; const aroundhome = () => blocks(view.container, /mit Aroundhome/)[0];
    const button = (root: HTMLElement, text: string) => Array.from(root.querySelectorAll("button")).find((node) => clean(node.textContent) === text) as HTMLButtonElement;
    await act(async () => { fireEvent.click(button(aroundhome(), "Neuer Wochenstand")); }); await settle(200);
    expect(aroundhome().querySelector(".pr-week-form")).toBeTruthy(); expect(input(aroundhome(), "Umsatz von")).toBeNull();
    await act(async () => { fireEvent.click(button(aroundhome(), "Abbrechen")); }); await settle(100);
    await act(async () => { fireEvent.click(button(wattfox(), "Neuer Wochenstand")); }); await settle(200);
    const form = () => wattfox().querySelector(".pr-week-form") as HTMLFormElement;
    expect(input(form(), "Umsatz von").value).toBe(weekWindow(today).from); expect(input(form(), "Umsatz bis").value).toBe(today);
    // der Tag des Meetings ändert sich → der Zeitraum wandert mit (solange er nicht von Hand geändert wurde)
    await act(async () => { fireEvent.change(input(form(), "Tag des Meetings"), { target: { value: shift(today, -1) } }); }); await settle(100);
    expect(input(form(), "Umsatz von").value).toBe(weekWindow(shift(today, -1)).from); expect(input(form(), "Umsatz bis").value).toBe(shift(today, -1));
    await act(async () => { fireEvent.change(input(form(), "Tag des Meetings"), { target: { value: today } }); }); await settle(100);
    // eigener Zeitraum: 20 Tage bis gestern
    await act(async () => { fireEvent.change(input(form(), "Umsatz von"), { target: { value: shift(today, -20) } }); fireEvent.change(input(form(), "Umsatz bis"), { target: { value: shift(today, -1) } }); fireEvent.change(input(form(), "Umsatz in Euro"), { target: { value: "13.100" } }); });
    await act(async () => { fireEvent.change(input(form(), "Tag des Meetings"), { target: { value: today } }); }); await settle(50); // bleibt – von Hand geändert
    expect(input(form(), "Umsatz von").value).toBe(shift(today, -20));
    await act(async () => { fireEvent.submit(form()); }); await settle(500);
    await until(() => !wattfox().querySelector(".pr-week-form") && clean(wattfox().querySelector(".pr-week-head h4")?.textContent).endsWith("heute"));
    expect(clean(wattfox().querySelectorAll(".pr-week-value")[2].textContent)).toContain(`entstanden ${revenuePeriodText(shift(today, -20), shift(today, -1))}`);
    const saved = ((await callProcedure("leadops.partnerWeeks", { accountId: wattfoxId })) as { entries: PartnerWeekEntry[] }).entries[0];
    expect(saved).toMatchObject({ meetingDate: today, revenue: 13100, revenueFrom: shift(today, -20), revenueTo: shift(today, -1) });
    // falscher Zeitraum: Von nach Bis → Satz, nichts gespeichert
    await act(async () => { fireEvent.click(wattfox().querySelector(".pr-week-head .pr-week-edit") as HTMLElement); }); await settle(200);
    await act(async () => { fireEvent.change(input(form(), "Umsatz von"), { target: { value: shift(today, -1) } }); fireEvent.change(input(form(), "Umsatz bis"), { target: { value: shift(today, -5) } }); });
    await act(async () => { fireEvent.submit(form()); }); await settle(200);
    expect(clean(form().querySelector(".pr-week-error")?.textContent)).toBe("Zeitraum des Umsatzes: „Von“ muss vor „Bis“ liegen.");
  }, 60_000);
});
