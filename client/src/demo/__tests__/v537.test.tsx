import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";
import { groupOrderRows, type OrderGroupRow } from "../../../../shared/order-groups";

/**
 * Version 537 – Wunsch vom 21.12., 22:39: „Ich möchte noch, dass man beim Dashboard, bei der mobilen Ansicht, auch die gesamtprozentuale Anzahl der Dubletten
 * sieht.“ Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
const de = (value: number) => value.toLocaleString("de-DE");
const pct = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const withShare = (part: number, whole: number) => part ? `${de(part)} · ${pct(part, whole)}` : "0";

describe("Version 537 – Dashboard auf dem Handy: Anteil der Dubletten insgesamt", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); });

  it("Karte „Gesamt“: hinter „angekommen“ der Anteil der Dubletten über alle Kunden; im Kopf jedes Kunden mit mehreren Zeilen Dubletten und Abgelehnt insgesamt", async () => {
    // eine neue Absage als Dublette – genau wie in Version 422 (der Käufer kennt den Kontakt schon)
    const tables = getStore().tables as unknown as Record<string, Array<Record<string, any>>>;
    const order = tables.orders.find((row) => !row.quantity) ?? tables.orders[0]; order.quantity = null; order.status = "aktiv";
    const lead = tables.leads.find((row) => row.categoryId === order.categoryId) ?? tables.leads[0];
    lead.metadata = { ...(lead.metadata ?? {}), partnerDuplicate: { buyerName: order.buyerName, at: new Date().toISOString(), status: 400, message: "Beispiel: Kontakt schon vorhanden" } };
    insert(getStore(), "leadDeliveries", { tenantId: tables.tenants[0].id, leadId: lead.id, chainId: null, stopId: null, orderId: order.id, buyerName: order.buyerName, unitPrice: "25.00", result: "abgelehnt", skipReason: null, occurredAt: new Date(), acceptedAt: null, windowEndsAt: null, claimId: null });
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number>; rows: OrderGroupRow[] }; // v555: derselbe Zeitraum wie „Gesamt“ im Dashboard (bis jetzt) – geplante Lieferungen später am Tag zählen dort noch nicht (bis v554 hing der Test an der Uhrzeit)
    const totals = data.totals; const sent = totals.accepted + totals.rejected; const duplicates = Math.min(totals.rejected, totals.duplicates ?? 0); expect(duplicates).toBeGreaterThan(0);
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .order-card-total")));
    expect(clean(root.querySelector("#dashboard-bestellverteilung .order-card-total .order-card-head small")?.textContent)).toBe(`alle ${de(groupOrderRows(data.rows).length)} Kunden · ${pct(totals.accepted, sent)} angekommen · ${pct(duplicates, sent)} Dubletten`);
    // v569: im Kopf jedes Kunden die drei Kästchen Dubletten · Abgelehnt · Storno – mit Anteil (bis v568 nur bei Kunden mit mehreren Zeilen eine Zeile darunter)
    const groups = groupOrderRows(data.rows); let checked = 0; let several = 0;
    for (const head of Array.from(root.querySelectorAll("#dashboard-bestellverteilung .order-cards .order-group-head"))) {
      const name = clean(head.querySelector(".db-customer strong")?.textContent); const group = groups.find((item) => item.buyerName === name); if (!group) continue;
      expect(head.querySelector(".order-group-facts")).toBeNull();
      // je Kästchen groß die Zahl, klein darunter der Anteil („0“ ohne Anteil)
      const chip = (label: string) => { const node = Array.from(head.querySelectorAll(".oc-chip")).find((item) => clean(item.querySelector("small")?.textContent) === label); const share = clean(node?.querySelector("em")?.textContent); return share ? `${clean(node?.querySelector("b")?.textContent)} · ${share}` : clean(node?.querySelector("b")?.textContent); };
      const groupSent = group.totals.accepted + group.totals.rejected; const dups = Math.min(group.totals.rejected, group.totals.duplicates ?? 0); const refusedCount = Math.max(0, group.totals.rejected - dups);
      expect(chip("Dubletten")).toBe(withShare(dups, groupSent)); expect(chip("Abgelehnt")).toBe(withShare(refusedCount, groupSent)); checked += 1; if (group.rows.length > 1) several += 1;
    }
    expect(checked, "mindestens ein Kunde").toBeGreaterThan(0); expect(several, "mindestens ein Kunde mit mehreren Zeilen").toBeGreaterThan(0);
  }, 60_000);
});
