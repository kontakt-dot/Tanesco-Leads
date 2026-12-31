import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { payoutMonths, type WattfoxPayout } from "../../../../shared/wattfox-payout";

/**
 * Version 586 – „Auszahlung von WattFox“ (Wunsch vom 31.12., 15:21: „den eigentlichen Betrag, den WattFox uns auszahlt … Moderationszeitraum, Datum auswählen
 * und nur die bestätigten“). Die Vorschau rechnet mit den Beispiel-Transaktionen und erfundenen Bestellungen aus einer anderen Software.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const euro = (value: number) => clean(value.toLocaleString("de-DE", { style: "currency", currency: "EUR" }));
const payoutOf = async (from: string, to: string) => (await callProcedure("leadops.wattfoxPayout", { accountId: 9003, from, to })) as WattfoxPayout;
const tiles = (box: HTMLElement) => Array.from(box.querySelectorAll(".pr-payout-value")).map((node) => Array.from(node.children).map((part) => clean(part.textContent)).join(" "));

describe("Version 586 – Auszahlung von WattFox", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("nur auf der Karte von WattFox: Summe, Anzahl, über uns und nicht über uns wie die Rechnung – Monat wechseln, eigener Zeitraum, Liste", async () => {
    const months = payoutMonths(new Date(), 2); const now = await payoutOf(months[0].from, months[0].to);
    expect(now.foreign.count).toBeGreaterThan(0); expect(now.count).toBe(now.ours.count + now.foreign.count);
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".pr-payout .pr-payout-values")));
    expect(view.container.querySelectorAll(".pr-payout")).toHaveLength(1); // nur WattFox
    const box = view.container.querySelector<HTMLElement>(".pr-payout")!;
    expect(clean(box.querySelector(".pr-payout-head h4")?.textContent)).toContain("Auszahlung von WattFox");
    let values = tiles(box); expect(values).toHaveLength(4);
    expect(values[0]).toContain("Summe der Provision"); expect(values[0]).toContain(euro(now.total)); expect(values[0]).toContain(months[0].label);
    expect(values[1]).toContain(`Bestätigte Bestellungen ${now.count.toLocaleString("de-DE")}`);
    expect(values[2]).toContain(`davon über Tanesco Leads ${euro(now.ours.total)}`); expect(values[3]).toContain(`davon nicht über uns ${euro(now.foreign.total)}`);
    expect(Boolean(box.querySelector(".pr-payout-gap"))).toBe(now.missingForeign);
    // die Liste: eine Zeile je Bestellung, unten die Summe
    const list = box.querySelector<HTMLDetailsElement>("details.pr-payout-list")!; expect(list).toBeTruthy();
    expect(list.querySelectorAll("tbody tr")).toHaveLength(now.rows.length); expect(Array.from(list.querySelectorAll("tfoot th, tfoot td")).map((cell) => clean(cell.textContent))).toEqual(["Summe", euro(now.total)]);
    expect(Array.from(list.querySelectorAll("tbody tr")).filter((row) => clean(row.textContent).includes("nicht über uns"))).toHaveLength(now.foreign.count);
    // der Monat davor
    const before = await payoutOf(months[1].from, months[1].to);
    await act(async () => { fireEvent.change(box.querySelector("select")!, { target: { value: months[1].key } }); });
    await until(() => tiles(box)[0]?.includes(months[1].label) && tiles(box)[0]?.includes(euro(before.total)));
    values = tiles(box); expect(values[0]).toContain(euro(before.total)); expect(values[0]).toContain(months[1].label);
    // eigener Zeitraum: beide Monate zusammen
    await act(async () => { fireEvent.change(box.querySelector("select")!, { target: { value: "custom" } }); }); await settle(200);
    const from = box.querySelector<HTMLInputElement>('input[aria-label="Bestätigt ab"]')!; const to = box.querySelector<HTMLInputElement>('input[aria-label="Bestätigt bis"]')!;
    expect(from).toBeTruthy(); expect(to).toBeTruthy();
    await act(async () => { fireEvent.change(from, { target: { value: months[1].from } }); }); await act(async () => { fireEvent.change(to, { target: { value: months[0].to } }); });
    const both = await payoutOf(months[1].from, months[0].to); expect(both.total).toBeCloseTo(now.total + before.total, 2);
    await until(() => tiles(box)[0]?.includes(euro(both.total)));
    expect(tiles(box)[0]).toContain(euro(both.total)); expect(tiles(box)[1]).toContain(`Bestätigte Bestellungen ${both.count.toLocaleString("de-DE")}`);
  }, 60_000);
});
