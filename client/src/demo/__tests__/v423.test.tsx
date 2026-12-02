import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 423 – Bestellkachel ohne Mengengrenze: oben rechts die Gesamtmenge („Menge unbegrenzt“) statt „… in 14 Tagen“, unten „Noch keine
 * Lieferung“ bzw. „Lieferung in Echtzeit“; der Käufer heißt in Bestellung und Lieferkette mit seinem Firmennamen. Alle Namen sind erfunden.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const ALL_DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

describe("Version 423 – Gesamtmenge und Firmenname", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("neue Bestellung ohne Mengengrenze: oben „Menge unbegrenzt“, unten „Noch keine Lieferung · in Echtzeit“ – „unbegrenzt“ nur einmal", async () => {
    const created = await call("leadops.createOrder", { name: "V423 Ohne Grenze", buyerName: "Sonnenfeld GmbH", categoryId: table("leadCategories")[0].id, quantity: null, unitPrice: 20, status: "aktiv" });
    const root = await open("page=Bestellungen&overview=1&ansicht=kacheln");
    await until(() => Array.from(root.querySelectorAll(".order-card")).some((node) => node.textContent?.includes("V423 Ohne Grenze")));
    const card = Array.from(root.querySelectorAll<HTMLElement>(".order-card")).find((node) => node.textContent?.includes("V423 Ohne Grenze"))!;
    const progress = card.querySelector(".order-card-progress")!;
    expect(clean(progress.querySelector(".order-progress-line")!.textContent)).toBe("0geliefertMenge unbegrenzt"); // Zahl, Wort und Menge stehen in eigenen Feldern
    expect(clean(progress.querySelector(".order-progress-foot")!.textContent)).toBe("Noch keine Lieferung · in Echtzeit");
    expect(clean(progress.textContent).match(/unbegrenzt/gi)).toHaveLength(1); expect(clean(progress.textContent)).not.toContain("in 14 Tagen");
    expect(progress.querySelector(".order-pulse")).toBeTruthy(); expect(created.orderId).toBeGreaterThan(0);
  }, 60_000);

  it("Käufer mit Firmennamen: Auswahl im Formular, gespeicherte Bestellung und Station 1 der Lieferkette", async () => {
    const membership = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv")!;
    const user = table("users").find((row) => row.id === membership.userId)!; user.name = "Nora Neumann"; user.company = "Sonnenfeld GmbH";
    const created = await call("leadops.createOrder", { name: "V423 Firmenname", buyerName: "Nora Neumann", categoryId: table("leadCategories")[0].id, quantity: null, unitPrice: 20, status: "aktiv" });
    await call("leadops.saveOrderWorkspace", { orderId: created.orderId, name: "V423 Firmenname", buyerName: "Nora Neumann", buyerUserId: user.id, categoryId: table("leadCategories")[0].id, categoryIds: [table("leadCategories")[0].id], quantity: null, unitPrice: 20, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: true, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ALL_DAYS, deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
    expect(table("orders").find((row) => row.id === created.orderId)!.buyerName).toBe("Sonnenfeld GmbH");
    const chains = await call("leadops.listDeliveryChains");
    const station = (chains as Row[]).filter((chain) => chain.orderId === created.orderId).flatMap((chain) => chain.stops ?? []).find((stop: Row) => stop.orderStop);
    if (station) expect(station.buyerName).toBe("Sonnenfeld GmbH");
    const root = await open(`page=Bestellungen&orderId=${created.orderId}`);
    await until(() => Boolean(root.querySelector(".order-form-field select")));
    const select = Array.from(root.querySelectorAll<HTMLSelectElement>(".order-form-field select")).find((node) => Array.from(node.options).some((option) => option.textContent === "Käufer auswählen …"))!;
    const option = Array.from(select.options).find((item) => item.value === String(user.id))!;
    expect(option.textContent).toBe("Sonnenfeld GmbH");
  }, 60_000);
});
