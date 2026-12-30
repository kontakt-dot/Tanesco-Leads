import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { leadStreetMissing } from "../../../../shared/api-errors";

/**
 * Version 560 – „Nachliefern“. Wunsch vom 26.12., 16:19: „40 Dienstag, Mittwoch 40 und der Rest am Donnerstag – montags sollen keine Leads extra rausgehen … spätestens
 * bis Donnerstag“; 16:23: „… bei der Auslieferung einfach einstellen …“ und „… bei API Controlling eine extra Anzeige für diese volles-Kontingent-Operation“.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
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
const leadById = (id: number) => table("leads").find((row) => row.id === id)!;
const notesOf = (id: number) => table("leadStatusEvents").filter((row) => row.leadId === id).map((row) => String(row.note ?? ""));
const free = (categoryId: number) => table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb" && row.categoryId === categoryId && !leadStreetMissing(row.metadata) && !table("leadDeliveries").some((delivery) => delivery.leadId === row.id));
const sentTo = (leadId: number) => table("leadDeliveries").filter((row) => row.leadId === leadId && (row.result === "angenommen" || row.result === "angeboten"));

/** Wie in v550: ein Käufer mit einer Auslieferung für eine Kategorie – nach einem Lead ist sein Kontingent (1 je Woche) voll. */
async function fullBuyer() {
  await call("auth.me");
  for (const categoryId of Array.from(new Set(table("leads").map((row) => row.categoryId as number)))) {
    if (free(categoryId).length < 3) continue;
    const first = free(categoryId)[0]; const out = await call("leadops.deliverLead", { publicId: first.publicId }).catch(() => null);
    const row = out && out.result !== "abgelehnt" ? sentTo(first.id).find((item) => item.orderId) : undefined; if (!row) continue;
    const buyerUserId = table("orderOperationalConfigs").find((config) => config.orderId === row.orderId)?.buyerUserId as number | undefined; if (!buyerUserId) continue;
    const chain = table("deliveryChains").find((item) => item.id === row.chainId)!;
    const same = free(categoryId).filter((lead) => (lead.supplierId ?? null) === (first.supplierId ?? null)); if (same.length < 2) continue;
    for (const other of table("deliveryChains")) if (other.categoryId === categoryId && other.id !== chain.id) other.status = "pausiert";
    await call("leadops.setPartnerQuota", { accountId: -buyerUserId, quotas: [{ amount: 1, period: "week", categoryIds: [categoryId] }] });
    const account = table("partnerAccounts").find((item) => item.buyerUserId === buyerUserId)!;
    const buyer = table("users").find((item) => item.id === buyerUserId)!; const who = String(buyer.company ?? buyer.name);
    return { buyerUserId, categoryId, second: same[0], third: same[1], account, who, orderId: row.orderId as number };
  }
  throw new Error("Die Beispieldaten haben keine passende Auslieferung.");
}

describe("Version 560 – Nachliefern nach Plan und „Kontingent voll“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); resetStore(); });

  it("Auslieferung → Schritt 5 „Nachliefern“: voreingestellt Di 40 · Mi 40 · Do der Rest; ändern und speichern", async () => {
    await call("auth.me"); const orderId = table("orders")[0].id as number;
    window.history.replaceState(null, "", `/?page=Bestellungen&orderId=${orderId}`);
    const view = mount(); await until(() => Boolean(view.container.querySelector(".of-refill")));
    const box = view.container.querySelector<HTMLElement>(".of-refill")!; const card = box.closest(".of-card")!;
    expect(clean(card.querySelector("h2")?.textContent)).toBe("Nachliefern"); expect(clean(card.querySelector("header em")?.textContent)).toBe("5");
    const rows = () => Array.from(box.querySelectorAll<HTMLLIElement>(".of-refill-days li"));
    expect(rows().map((row) => [row.querySelector("select")!.selectedOptions[0].textContent, (row.querySelector("input") as HTMLInputElement).value || "der Rest"])).toEqual([["Dienstag", "40"], ["Mittwoch", "40"], ["Donnerstag", "der Rest"]]);
    expect(Array.from(rows()[0].querySelectorAll("option")).map((option) => option.textContent)).not.toContain("Montag"); // montags laufen die neuen Leads
    expect(clean(box.querySelector(".of-refill-summary")?.textContent)).toBe("Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr – spätestens bis Donnerstag der Woche danach. Was dann noch wartet, steht unter API Controlling → „Nachlieferung“.");
    // Dienstag 10 statt 40, Mittwoch raus – speichern
    await act(async () => { fireEvent.change(rows()[0].querySelector("input")!, { target: { value: "10" } }); }); await settle(100);
    await act(async () => { fireEvent.click(rows()[1].querySelector(".of-refill-remove")!); }); await settle(100);
    expect(clean(box.querySelector(".of-refill-summary")?.textContent)).toMatch(/^Di 10 · Do der Rest, je ab 8 Uhr/);
    const save = Array.from(view.container.querySelectorAll("button")).find((button) => clean(button.textContent) === "Auslieferung speichern")!;
    await act(async () => { fireEvent.click(save); }); await settle(800);
    const saved = await call("leadops.getOrderWorkspace", { orderId });
    expect(saved.config.advancedFilters.refill).toEqual({ on: true, days: [{ day: 2, amount: 10 }, { day: 4, amount: null }] });
  }, 60_000);

  it("Kontingent voll: wartet nach Plan – montags nichts, Dienstag ab 8 Uhr; neue stellen sich nicht hinten an", async () => {
    const setup = await fullBuyer(); const { second, third } = setup;
    await expect(call("leadops.deliverLead", { publicId: second.publicId })).rejects.toThrow("Kontingent im Dashboard erreicht");
    expect(notesOf(second.id).some((note) => note.includes("Die Software liefert ihn nach dem Plan der Auslieferung") && note.includes("(Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags) – spätestens "))).toBe(true);
    // Kontingent erhöhen: der dritte geht gleich raus (keine Warteschlange mehr), der zweite wartet weiter
    await call("leadops.setPartnerQuota", { accountId: setup.account.id, quotas: [{ amount: 50, period: "week", categoryIds: [setup.categoryId] }] });
    await call("leadops.deliverLead", { publicId: third.publicId }); expect(sentTo(third.id)).toHaveLength(1);
    // Montag 10 Uhr: nichts; Dienstag 9 Uhr: nachgeliefert
    vi.useFakeTimers({ toFake: ["Date"] });
    const next = (weekday: string) => { for (let offset = 1; offset <= 8; offset += 1) { const value = new Date(Date.now() + offset * 86_400_000); value.setUTCHours(9, 0, 0, 0); if (new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Berlin" }).format(value) === weekday) return value; } throw new Error("kein Tag"); };
    const monday = next("Mon"); const tuesday = new Date(monday.getTime() + 86_400_000);
    vi.setSystemTime(monday); await call("leadops.runScheduledDeliveries", {}); expect(sentTo(second.id)).toEqual([]);
    vi.setSystemTime(tuesday); await call("leadops.runScheduledDeliveries", {});
    expect(sentTo(second.id)).toHaveLength(1); expect(leadById(second.id).metadata.quotaWait).toBeUndefined(); expect(notesOf(second.id)).toContain("Nachgeliefert nach Plan (Dienstag 40)");
    vi.useRealTimers();
  }, 60_000);

  it("API Controlling → Reiter „Kontingent voll“: je Kunde sein Kontingent und die Leads – liegende oben; „Nicht mehr ausliefern“", async () => {
    const setup = await fullBuyer(); const { second, third } = setup;
    await expect(call("leadops.deliverLead", { publicId: second.publicId })).rejects.toThrow("Kontingent im Dashboard erreicht");
    // ein zweiter Lead lag schon zu lange (der letzte Tag ist vorbei) – er liegt
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    leadById(third.id).metadata = { ...leadById(third.id).metadata, quotaWait: { accountId: setup.account.id, buyerUserId: setup.buyerUserId, categoryId: setup.categoryId, since: old, who: setup.who } };
    await call("leadops.runScheduledDeliveries", {}); expect(leadById(third.id).metadata.quotaWait.stopped).toBeTruthy();
    expect(notesOf(third.id).some((note) => note.startsWith(`Wartet nicht mehr von selbst: bis `) && note.includes(`kein Platz bei ${setup.who}`))).toBe(true);
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=kontingent");
    const view = mount(); await until(() => Boolean(view.container.querySelector(".qf-group")));
    const tab = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".ac-areas button")).find((button) => clean(button.querySelector("span")?.textContent) === "Nachlieferung")!; // v568: Kästen statt Reiter; v581: „Nachlieferung“ (die alte Adresse öffnet „Wartet noch“)
    expect(tab.getAttribute("aria-selected")).toBe("true"); expect(clean(tab.querySelector(".ac-area-count")?.textContent)).toBe("2");
    const group = Array.from(view.container.querySelectorAll<HTMLElement>(".qf-group")).find((node) => clean(node.querySelector("h3")?.textContent) === setup.who)!; expect(group).toBeTruthy();
    expect(clean(group.querySelector(".qf-rules li")?.textContent)).toMatch(/: \d+ \/ 1 diese Woche · voll$/);
    const rows = Array.from(group.querySelectorAll<HTMLElement>(".qf-row"));
    expect(rows.map((row) => clean(row.querySelector(".qf-state")?.textContent))).toEqual(["Liegt", "Wartet"]);
    expect(clean(rows[0].querySelector(".ac-why b")?.textContent)).toMatch(/^Bis \w+, \d\d\.\d\d\. kein Platz – bitte entscheiden$/);
    expect(clean(rows[1].querySelector(".ac-why b")?.textContent)).toMatch(/^Geht (heute, sobald Platz ist|\w\w, \d\d\.\d\d\. ab 8 Uhr)$/);
    expect(clean(rows[1].querySelector(".ac-detail")?.textContent)).toMatch(/^Spätestens \w+, \d\d\.\d\d\. · Plan: Di 40 · Mi 40 · Do der Rest \(Auslieferung „.+“\)$/);
    expect(Array.from(rows[1].querySelectorAll(".ac-actions button")).map((button) => clean(button.textContent))).toEqual(["Jetzt ausliefern", "Nicht mehr ausliefern"]);
    // „Nicht mehr ausliefern“: er wartet nicht mehr – und steht nicht mehr hier
    const done = await call("leadops.quotaFullAction", { publicIds: [third.publicId], action: "stopp" }); expect(done).toMatchObject({ done: 1, failed: 0 });
    expect(leadById(third.id).metadata.quotaWait).toBeUndefined(); expect(notesOf(third.id)).toContain("Wird nicht mehr nachgeliefert – von Hand unter API Controlling → „Kontingent voll“. Er bleibt in seinem Status; ausliefern geht weiter von Hand.");
    // „Jetzt ausliefern“: an den wartenden Kunden – auch über das volle Kontingent hinaus
    const now = await call("leadops.quotaFullAction", { publicIds: [second.publicId], action: "jetzt" });
    expect(now.results[0]).toMatchObject({ ok: true }); expect(sentTo(second.id)).toHaveLength(1); expect(leadById(second.id).metadata.quotaWait).toBeUndefined();
    expect(notesOf(second.id)).toContain("Von Hand nachgeliefert unter API Controlling → „Kontingent voll“ (auch über das Kontingent hinaus)");
    expect((await call("leadops.quotaFullOverview")).total).toBe(0);
  }, 60_000);

  it("Gestaltung: nur Farben der Bausteine", async () => {
    const css = (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");
    const block = css.slice(css.indexOf("Version 560 ─"));
    expect(block).toContain(".of-refill{"); expect(block).toContain(".qf-group{"); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
