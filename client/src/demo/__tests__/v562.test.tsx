import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { REFILL_KOMBI_NOT_READY } from "../../../../shared/refill";

/**
 * Version 562 – Wunsch vom 26.12., 16:27: „Bei den wartenden Leads mit Kombi-Leads will ich keine extra Auslieferung dafür haben – ich will, dass man das alles in
 * einer Auslieferung einstellen und steuern kann … simpel, selbsterklärend.“ Haken „Kombi-Leads mitliefern“ im Kasten „Nachliefern“. Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 562 – Kombi-Leads in der Auslieferung mitliefern", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("nicht eingerichtet: der Haken ist gesperrt und sagt, was zu tun ist", async () => {
    await call("auth.me"); for (const row of table("tenantSettings")) row.kombiLeads = null;
    const orderId = table("orders")[0].id as number;
    window.history.replaceState(null, "", `/?page=Bestellungen&orderId=${orderId}`);
    const view = mount(); await until(() => Boolean(view.container.querySelector(".of-refill-kombi")));
    const box = view.container.querySelector<HTMLElement>(".of-refill-kombi")!;
    const check = box.querySelector<HTMLButtonElement>('button[role="checkbox"]')!;
    expect(check.getAttribute("aria-label")).toBe("Kombi-Leads mitliefern"); expect(check.disabled).toBe(true); expect(check.getAttribute("aria-checked")).toBe("false");
    expect(clean(box.querySelector("small")?.textContent)).toBe(REFILL_KOMBI_NOT_READY);
    await expect(call("leadops.saveOrderWorkspace", { ...(await call("leadops.getOrderWorkspace", { orderId })).config, orderId, name: "x", buyerName: "x", categoryId: table("orders")[0].categoryId, categoryIds: [table("orders")[0].categoryId], advancedFilters: { refill: { on: true, days: [{ day: 2, amount: null }], kombi: true } } })).rejects.toThrow("Kombi-Leads sind noch nicht eingerichtet");
  }, 60_000);

  it("eingerichtet: Haken setzen → Kategorie „Kombi-Leads“ kommt dazu, Satz sagt wann und wie; speichern; Karte „Kombi-Leads“ zeigt die Auslieferung; Haken weg → heraus", async () => {
    await call("auth.me"); const kombiId = (await call("leadops.kombiSetup")).categoryId as number;
    const order = table("orders").find((row) => ["offen", "aktiv"].includes(String(row.status)) && table("orderOperationalConfigs").some((config) => config.orderId === row.id && config.active !== false))!; const orderId = order.id as number;
    window.history.replaceState(null, "", `/?page=Bestellungen&orderId=${orderId}`);
    const view = mount(); await until(() => Boolean(view.container.querySelector(".of-refill-kombi button[role='checkbox']:not([disabled])")));
    const box = () => view.container.querySelector<HTMLElement>(".of-refill-kombi")!;
    const kombiChip = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>(".of-cats button")).find((button) => /Kombi-Leads/.test(button.textContent ?? ""));
    expect(kombiChip()?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => { fireEvent.click(box().querySelector('button[role="checkbox"]')!); }); await settle(150);
    expect(box().querySelector('button[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true"); expect(box().classList.contains("is-on")).toBe(true);
    expect(kombiChip()?.getAttribute("aria-pressed")).toBe("true"); // gleich sichtbar: die Auslieferung nimmt jetzt auch Kombi-Leads
    expect(clean(box().querySelector("small")?.textContent)).toBe("Kunden, die zusätzlich eine Wärmepumpe wollen, gehen in der Woche nach ihrem PV-Lead an diesen Käufer – an denselben Tagen (Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr), je Tag bis zur selben Menge, für Kombi-Leads extra gezählt. Sie gehen als Wärmepumpe raus (bei Aroundhome Produkt 586). Eine eigene Auslieferung für Kombi-Leads braucht es nicht.");
    const save = () => Array.from(view.container.querySelectorAll("button")).find((button) => clean(button.textContent) === "Auslieferung speichern")!;
    await act(async () => { fireEvent.click(save()); }); await settle(900);
    const saved = await call("leadops.getOrderWorkspace", { orderId });
    expect(saved.config.advancedFilters.refill).toEqual({ on: true, days: [{ day: 2, amount: 40 }, { day: 3, amount: 40 }, { day: 4, amount: null }], kombi: true });
    expect(saved.config.categoryIds).toContain(kombiId); expect(saved.kombi).toMatchObject({ ready: true, categoryId: kombiId, others: [] });
    // Lead-Kategorien → Karte „Kombi-Leads“: mit welcher Auslieferung sie mitgehen
    cleanup(); window.history.replaceState(null, "", "/?page=Lead-Kategorien");
    const cards = mount(); await until(() => Boolean(cards.container.querySelector(".kb-with")));
    const name = String((order.name as string | null)?.trim() || order.orderNumber);
    expect(clean(cards.container.querySelector(".kb-with strong")?.textContent)).toBe(`Mitgeliefert mit der Auslieferung „${name}“ (${order.buyerName})`);
    expect(clean(cards.container.querySelector(".kb-with span")?.textContent)).toBe("Tage und Mengen stehen dort unter „Nachliefern“: Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr – in der Woche nach dem PV-Lead. Sie gehen als Wärmepumpe an den Käufer. Die Verteilung hier gilt dann nicht.");
    expect(cards.container.querySelector(".kb-plan")?.classList.contains("is-replaced")).toBe(true);
    // Haken weg und speichern: die Kategorie fällt wieder heraus
    cleanup(); window.history.replaceState(null, "", `/?page=Bestellungen&orderId=${orderId}`);
    const again = mount(); await until(() => again.container.querySelector(".of-refill-kombi button[role='checkbox']")?.getAttribute("aria-checked") === "true");
    await act(async () => { fireEvent.click(again.container.querySelector('.of-refill-kombi button[role="checkbox"]')!); }); await settle(150);
    const saveAgain = Array.from(again.container.querySelectorAll("button")).find((button) => clean(button.textContent) === "Auslieferung speichern")!;
    await act(async () => { fireEvent.click(saveAgain); }); await settle(900);
    const after = await call("leadops.getOrderWorkspace", { orderId });
    expect(after.config.advancedFilters.refill.kombi).toBe(false); expect(after.config.categoryIds).not.toContain(kombiId);
    expect((await call("leadops.kombiOverview")).withOrders).toEqual([]);
  }, 60_000);

  it("Aroundhome: im Endpoint der Kategorie „Kombi-Leads“ steht, dass sie als Heizung (586) rausgehen; Hilfe kennt den Haken; Gestaltung nur mit Farben der Bausteine", async () => {
    const { KOMBI_AROUNDHOME_HINT, aroundhomeProduct } = await import("../../../../shared/aroundhome");
    expect(aroundhomeProduct({ lead_type: "Kombi-Leads", lead_type_shortcode: "KOMBI" }, { product_id: "" })).toBe(586); expect(KOMBI_AROUNDHOME_HINT).toContain("Heizung (586)");
    const { helpAnswer } = await import("../../../../shared/help-knowledge");
    expect(helpAnswer("Kann ich Kombi-Leads in der Auslieferung mitliefern?")).toContain("Haken „Kombi-Leads mitliefern“");
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    const block = css.slice(css.indexOf("/* ─────────────────────────── Version 562 ─────────────────────────── */"));
    expect(block).toContain(".of-refill-kombi{"); expect(block).toContain(".kb-with{"); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  }, 30_000);
});
