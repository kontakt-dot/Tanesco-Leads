import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 584 – Neue Gestaltung (Bilder vom 31.12.): Kontingent ganz rechts in der Auslieferungsverteilung (15:31), Stücke statt Punkte bei den Kunden in den
 * Umsatz-Kacheln (15:23). Zahlen und Namen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };

describe("Version 584 – Auslieferungsverteilung und Kunden in den Umsatz-Kacheln", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("das Kontingent ist die letzte Spalte – im Kopf, in jeder Zeile und im Band „Gesamt“", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll(".db-orders tbody tr").length > 1 && Boolean(root.querySelector(".db-orders tfoot")));
    const groups = Array.from(root.querySelectorAll(".db-orders thead .db-head-groups th.db-gh")).map((node) => clean(node.textContent));
    expect(groups).toEqual(["Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent"]);
    const heads = Array.from(root.querySelectorAll(".db-orders thead tr:nth-child(2) th")).map((node) => clean(node.textContent));
    expect(heads[heads.length - 1].startsWith("diese Woche")).toBe(true); expect(heads[0].startsWith("Ausgeliefert")).toBe(true);
    for (const row of Array.from(root.querySelectorAll<HTMLTableRowElement>(".db-orders tbody tr"))) {
      if (!row.querySelector("td.num")) continue; // die Kopfzeile eines Kunden mit mehreren Zeilen trägt die Summe – auch sie endet mit dem Kontingent
      const cells = Array.from(row.querySelectorAll("td.num")); expect(cells[cells.length - 1].className).toContain("db-quota-cell");
    }
    const band = Array.from(root.querySelectorAll(".db-orders tfoot td[data-label]")).map((node) => node.getAttribute("data-label"));
    expect(band).toEqual(["Beim Käufer angekommen", "Dubletten", "Abgelehnt", "Storno", "Umsatz", "Kontingent diese Woche"]);
  }, 60_000);

  it("Kunden: „… % angekommen“ ist ein eigenes Stück; der Text für Vorleser bleibt gleich", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".db-rail .db-cust-meta .db-whom-ok")));
    const meta = root.querySelector<HTMLElement>(".db-rail .db-cust-meta")!; expect(meta).toBeTruthy();
    const ok = meta.querySelector(".db-whom-ok")!; expect(clean(ok.textContent)).toMatch(/^[\d.,]+ % angekommen$/);
    const open = root.querySelector(".db-rail .db-cust-meta .db-cust-open"); if (open) expect(clean(open.textContent)).toMatch(/^[\d.]+ offen$/);
  }, 60_000);

  it("Handy-Karten: das Kontingent steht zuletzt – nach den drei Kästchen und dem Umsatz", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .oc-quota")));
    const cards = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung .order-cards > li")).filter((card) => card.querySelector(":scope > .oc-quota"));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const parts = Array.from(card.children).map((node) => node.className.split(" ")[0]);
      const quota = parts.indexOf("oc-quota"); const chips = parts.indexOf("oc-chips"); const cash = parts.indexOf("oc-cash");
      expect(chips, parts.join(",")).toBeGreaterThan(-1); expect(quota, parts.join(",")).toBeGreaterThan(chips);
      if (cash > -1) expect(quota, parts.join(",")).toBeGreaterThan(cash);
    }
  }, 60_000);
});
