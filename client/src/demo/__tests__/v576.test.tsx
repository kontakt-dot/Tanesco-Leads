import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { QUOTA_WAIT_PREFIX } from "../../../../shared/quota-gate";
import { REFILL_NOTE_PREFIX } from "../../../../shared/refill";
import type { DeliveryTracking } from "../../../../shared/delivery-tracking";

/**
 * Version 576 – API Controlling → „Tracking“. Wunsch vom 29.12., 14:21: „Ich brauch eine Tracking-Ansicht, die ich sehe, wann die Leads mit Kontingent voll
 * ausgeliefert wurden und wann die Kombi-Leads ausgeliefert wurden – wie kann man das filtern?“ Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };

describe("Version 576 – API Controlling → Tracking", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("fünfter Kasten „Tracking“ öffnet je Tag die nachgelieferten Leads und Kombi-Leads – mit Uhrzeit, Kunde, wie und Wartezeit; Art, Kunde und Suche filtern", async () => {
    window.history.replaceState(null, "", "/?page=API-Fehler");
    const view = mount(); const root = view.container;
    // v581: „Tracking“ ist jetzt der Teil „Nachgeliefert“ im Kasten „Nachlieferung“ (zusammen mit „Kontingent voll“ = „Wartet noch“)
    await until(() => root.querySelectorAll(".ac-areas .ac-area").length === 4);
    const box = root.querySelector<HTMLButtonElement>(".ac-areas .ac-area.is-nachlieferung")!; expect(clean(box.querySelector("span")?.textContent)).toBe("Nachlieferung");
    await click(box, 1200); expect(new URLSearchParams(window.location.search).get("reiter")).toBe("nachlieferung");
    const part = () => root.querySelector<HTMLButtonElement>(".nl-parts .nl-part.is-nachgeliefert")!;
    await until(() => Boolean(root.querySelector(".nl-parts .nl-part.is-nachgeliefert"))); await click(part(), 1200);
    expect(new URLSearchParams(window.location.search).get("teil")).toBe("nachgeliefert"); expect(part().getAttribute("aria-selected")).toBe("true");
    await until(() => root.querySelectorAll(".tr-row").length > 0);
    const data = await callProcedure("leadops.deliveryTracking", { period: "7" }) as DeliveryTracking;
    await until(() => clean(part().querySelector(".nl-part-count")?.textContent) !== "–"); // die Zahl kommt aus einer eigenen Abfrage – unter Last etwas später
    expect(data.total).toBeGreaterThan(0); expect(clean(part().querySelector(".nl-part-count")?.textContent)).toBe(data.total.toLocaleString("de-DE"));
    expect(root.querySelectorAll(".tr-row").length).toBe(Math.min(data.total, 300));
    // je Tag eine Überschrift mit Zahl; je Zeile Uhrzeit, Lead (Link), Kunde, Art, wie
    const first = root.querySelector(".tr-day h3"); expect(clean(first?.textContent)).toMatch(/^[A-Za-zÄÖÜäöüß]+, \d{2}\.\d{2}\.\d+ Leads?$/);
    const row = root.querySelector(".tr-row")!; expect(clean(row.querySelector(".tr-time")?.textContent)).toMatch(/^\d{2}:\d{2}$/);
    expect(row.querySelector("a.ac-name")?.getAttribute("href")).toMatch(/^\/\?page=Leads&lead=/); expect(clean(row.querySelector(".tr-to")?.textContent)).toMatch(/^an /);
    expect(row.querySelector(".tr-kind")).toBeTruthy(); expect(clean(row.querySelector(".tr-how")?.textContent)).toBeTruthy();
    // Art: nur Kombi-Leads
    const tiles = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".tr-kinds .af-tile"));
    expect(tiles().map((tile) => clean(tile.querySelector("span")?.textContent))).toEqual(["Alle", "Kontingent voll", "Kombi-Leads"]);
    await click(tiles()[2]); const kombi = data.rows.filter((item) => item.kinds.includes("kombi")).length;
    expect(root.querySelectorAll(".tr-row").length).toBe(Math.min(kombi, 300)); expect(Array.from(root.querySelectorAll(".tr-row")).every((item) => item.className.includes("is-kombi"))).toBe(true);
    if (kombi) expect(clean(root.querySelector(".tr-row .tr-from")?.textContent)).toMatch(/^aus PV-Lead /);
    await click(tiles()[0]);
    // Kunde
    const buyer = root.querySelector<HTMLSelectElement>('select[aria-label="Kunde"]')!; const name = data.buyers[0];
    await act(async () => { fireEvent.change(buyer, { target: { value: name } }); }); await settle(500);
    expect(root.querySelectorAll(".tr-row").length).toBe(Math.min(data.rows.filter((item) => item.buyerName === name).length, 300));
    await act(async () => { fireEvent.change(buyer, { target: { value: "" } }); }); await settle(400);
    // Suche nach einer Nummer
    const search = root.querySelector<HTMLInputElement>('input[aria-label="Nachgeliefert durchsuchen"]')!;
    await act(async () => { fireEvent.change(search, { target: { value: data.rows[0].publicId } }); }); await settle(400);
    expect(root.querySelectorAll(".tr-row").length).toBe(1);
    // Liste herunterladen ist da
    expect(Array.from(root.querySelectorAll("button")).some((node) => /Liste herunterladen/.test(node.textContent ?? ""))).toBe(true);
  }, 60_000);

  it("Zeitraum: „Gesamt“ zeigt mindestens so viele wie „7 Tage“; „Heute“ höchstens so viele", async () => {
    const week = await callProcedure("leadops.deliveryTracking", { period: "7" }) as DeliveryTracking;
    const all = await callProcedure("leadops.deliveryTracking", { period: "alle" }) as DeliveryTracking;
    const today = await callProcedure("leadops.deliveryTracking", { period: "heute" }) as DeliveryTracking;
    expect(all.total).toBeGreaterThanOrEqual(week.total); expect(today.total).toBeLessThanOrEqual(week.total);
    expect(all.rows.every((row, index) => index === 0 || new Date(all.rows[index - 1].deliveredAt).getTime() >= new Date(row.deliveredAt).getTime())).toBe(true);
  }, 30_000);

  it("echte Daten der Vorschau gehen vor die Beispiele: ein Lead, der auf ein Kontingent wartete und nach Plan nachgeliefert wurde", async () => {
    const lead = table("leads").find((row) => table("leadDeliveries").some((delivery) => delivery.leadId === row.id && ["angeboten", "angenommen", "reklamiert"].includes(String(delivery.result))))!;
    const delivery = table("leadDeliveries").filter((row) => row.leadId === lead.id && ["angeboten", "angenommen", "reklamiert"].includes(String(row.result))).sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())[0];
    const at = new Date(Date.now() - 3_600_000); delivery.occurredAt = at;
    const events = table("leadStatusEvents"); const next = Math.max(0, ...events.map((row) => Number(row.id))) + 1;
    events.push({ id: next, tenantId: lead.tenantId, leadId: lead.id, previousStatus: "genehmigt", nextStatus: "genehmigt", note: `${QUOTA_WAIT_PREFIX} von ${delivery.buyerName} (erfunden).`, actorUserId: null, occurredAt: new Date(at.getTime() - 3 * 86_400_000) });
    events.push({ id: next + 1, tenantId: lead.tenantId, leadId: lead.id, previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: `${REFILL_NOTE_PREFIX} (Dienstag 40)`, actorUserId: null, occurredAt: at });
    const data = await callProcedure("leadops.deliveryTracking", { period: "7" }) as DeliveryTracking;
    expect(data.rows).toHaveLength(1); // nur die echte Zeile – keine Beispiele mehr
    expect(data.rows[0]).toMatchObject({ publicId: lead.publicId, kinds: ["kontingent"], how: "nach Plan · Dienstag 40", buyerName: delivery.buyerName, fromLead: null });
    expect(Math.round(data.rows[0].waitedHours ?? 0)).toBe(72);
    // die Datei: dieselbe Zeile mit den Spalten des Trackings
    const file = await callProcedure("leadops.exportControllingLeads", { area: "tracking", period: "7" }) as { columns: string[]; rows: string[][] };
    expect(file.columns.slice(-6)).toEqual(["Ausgeliefert am", "An", "Art", "Wie", "Gewartet seit", "Wartezeit"]); expect(file.rows).toHaveLength(1);
    expect(file.rows[0].slice(-4)).toEqual(["Kontingent voll", "nach Plan · Dienstag 40", file.rows[0][file.columns.length - 2], "3 Tage"]);
  }, 30_000);
});
