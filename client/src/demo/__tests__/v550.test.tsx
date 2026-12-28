import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { leadStreetMissing } from "../../../../shared/api-errors";

/**
 * Version 550 – Wunsch vom 23.12., 12:24: „Es muss eigentlich immer auf die Menge, die ich im Dashboard einstelle … die muss auch mit der Auslieferung
 * synchronisiert werden … Wenn wir dann mehr als 100 zum Beispiel schicken, dann soll der Lead gespeichert werden … Sobald mehr Kontingent frei ist, soll
 * dieser Lead dann rausgehen.“ (Rückfragen: so bauen; wartende Leads ab 8 Uhr morgens). Alle Namen und Zahlen sind erfundene der Vorschau.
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

/**
 * Ein Käufer, der für eine Kategorie genau eine Auslieferung hat und sonst niemand: Die anderen Lieferketten der Kategorie sind aus.
 * Er bekommt einen Lead (zählt aufs Kontingent), dann bekommt er im Dashboard ein Kontingent von 1 je Woche – damit ist es voll.
 */
async function fullBuyer() {
  await call("auth.me");
  // eine Kategorie mit genug freien Leads: Der erste geht über eine Auslieferung mit Käufer raus – deren Lieferkette bleibt, die anderen sind aus
  for (const categoryId of Array.from(new Set(table("leads").map((row) => row.categoryId as number)))) {
    if (free(categoryId).length < 3) continue;
    const first = free(categoryId)[0]; const out = await call("leadops.deliverLead", { publicId: first.publicId }).catch(() => null);
    const row = out && out.result !== "abgelehnt" ? sentTo(first.id).find((item) => item.orderId) : undefined; if (!row) continue;
    const buyerUserId = table("orderOperationalConfigs").find((config) => config.orderId === row.orderId)?.buyerUserId as number | undefined; if (!buyerUserId) continue;
    const chain = table("deliveryChains").find((item) => item.id === row.chainId)!;
    const same = free(categoryId).filter((lead) => (lead.supplierId ?? null) === (first.supplierId ?? null)); if (same.length < 2) continue;
    for (const other of table("deliveryChains")) if (other.categoryId === categoryId && other.id !== chain.id) other.status = "pausiert";
    const saved = await call("leadops.setPartnerQuota", { accountId: -buyerUserId, quotas: [{ amount: 1, period: "week", categoryIds: [categoryId] }] }); expect(saved.success).toBe(true);
    const account = table("partnerAccounts").find((item) => item.buyerUserId === buyerUserId)!; expect(account).toBeTruthy();
    const buyer = table("users").find((item) => item.id === buyerUserId)!; const who = String(buyer.company ?? buyer.name);
    return { chain, buyerUserId, categoryId, second: same[0], third: same[1], account, who, orderId: row.orderId as number };
  }
  throw new Error("Die Beispieldaten haben keine passende Auslieferung.");
}

describe("Version 550 – das Kontingent im Dashboard steuert die Auslieferung", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); resetStore(); });

  it("Kontingent voll: der Lead geht nicht raus, er wartet (Vermerk, Karte, „Nicht ausgeliefert“, kein API-Fehler); neue Leads stellen sich hinten an; ab 8 Uhr gehen sie von selbst raus – der älteste zuerst", async () => {
    const setup = await fullBuyer(); const { second, third } = setup;
    // voll → er geht nicht raus und wartet
    await expect(call("leadops.deliverLead", { publicId: second.publicId })).rejects.toThrow(/Kontingent im Dashboard erreicht \(\d+\/1 diese Woche\) – geht ab Montag, \d\d\.\d\d\., 8 Uhr wieder/);
    expect(sentTo(second.id)).toEqual([]); expect(leadById(second.id).status).toBe("genehmigt");
    expect(leadById(second.id).metadata.quotaWait).toMatchObject({ accountId: setup.account.id, buyerUserId: setup.buyerUserId, categoryId: setup.categoryId, who: setup.who });
    expect(notesOf(second.id).some((note) => /^Wartet auf das Kontingent von .+ \(Kontingent im Dashboard erreicht \(\d+\/1 diese Woche\)/.test(note) && note.includes(setup.who) && note.includes("Die Software liefert ihn nach dem Plan der Auslieferung") /* v560: Nachliefern nach Plan */ && note.includes("je ab 8 Uhr, nie montags) – spätestens "))).toBe(true);
    // an der Karte im Dashboard, unter „Kontingent voll“ (seit v571 nicht mehr unter „Nicht ausgeliefert“) – kein API-Fehler
    const card = (await call("leadops.partnerReport", {})).cards.find((item: Row) => item.account.id === setup.account.id);
    expect(card.quotas[0]).toMatchObject({ amount: 1, waiting: 1 }); expect(card.quotas[0].accepted).toBeGreaterThanOrEqual(1); const used = card.quotas[0].accepted as number;
    const firms = await call("leadops.firmQuotas"); const firm = [...(firms.firms ?? []), ...(firms.platforms ?? [])].find((item: Row) => item.accountId === setup.account.id);
    if (firm) expect(firm.quotas[0].waiting).toBe(1); // „Kontingent einstellen“ bei Firmenkunden (nur wenn der Käufer dort steht)
    // v571 („Freigeben und Kontingent voll überschneidet sich“): der wartende Lead steht nur unter „Kontingent voll“ – unter „Nicht ausgeliefert“ zählt er als „wartet auf Kontingent“
    const notDelivered = await call("leadops.notDeliveredLeads"); expect(notDelivered.rows.some((item: Row) => item.publicId === second.publicId)).toBe(false); expect(notDelivered.quotaWaiting).toBeGreaterThanOrEqual(1);
    const full = await call("leadops.quotaFullOverview"); expect(full.groups.some((group: Row) => group.leads.some((item: Row) => item.publicId === second.publicId && item.state === "wartet"))).toBe(true);
    expect((await call("leadops.apiErrorOverview", { days: 30 })).problems.some((item: Row) => item.leadId === second.id)).toBe(false);
    // die Auslieferung: Leadmenge kommt aus dem Dashboard
    const workspace = await call("leadops.getOrderWorkspace", { orderId: setup.orderId });
    expect(workspace.dashboardQuotas).toMatchObject({ accountId: setup.account.id, who: setup.who, rules: [{ amount: 1, period: "week", categoryIds: [setup.categoryId], used, waiting: 1, full: true }] });
    // direkt an den Käufer geht auch nichts darüber hinaus
    const direct = await call("leadops.deliverLeadsToBuyer", { publicIds: [third.publicId], buyerUserId: setup.buyerUserId });
    expect(direct.sent).toBe(0); expect(direct.results[0].message).toMatch(/^Kontingent im Dashboard erreicht \(\d+\/1 diese Woche\)/); expect(sentTo(third.id)).toEqual([]);

    // Kontingent erhöht – v560: neue Leads stellen sich nicht mehr hinten an (montags laufen die neuen Leads), der neue geht gleich raus
    await call("leadops.setPartnerQuota", { accountId: setup.account.id, quotas: [{ amount: used + 5, period: "week", categoryIds: [setup.categoryId] }] });
    await call("leadops.deliverLead", { publicId: third.publicId });
    expect(sentTo(third.id)).toHaveLength(1); expect(leadById(third.id).metadata.quotaWait).toBeUndefined();
    expect(leadById(second.id).metadata.quotaWait).toMatchObject({ accountId: setup.account.id }); // der wartende wird nach Plan nachgeliefert

    // vor 8 Uhr geht nichts raus – ab 8 Uhr der älteste zuerst
    vi.useFakeTimers({ toFake: ["Date"] }); const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
    const berlinHour = (value: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(value).find((part) => part.type === "hour")?.value);
    const at = (hour: number) => [1, 2].map((offset) => new Date(`${day}T${String(hour).padStart(2, "0")}:30:00+0${offset}:00`)).find((value) => berlinHour(value) === hour)!; // Winter- und Sommerzeit
    vi.setSystemTime(at(6)); await call("leadops.runScheduledDeliveries", {});
    expect(sentTo(second.id)).toEqual([]);
    // v560: nachgeliefert wird an einem Tag des Plans (voreingestellt Di 40 · Mi 40 · Do der Rest) ab 8 Uhr – der nächste Dienstag, 9:30 Uhr
    const tuesday = (() => { for (let offset = 1; offset <= 8; offset += 1) { const value = new Date(at(9).getTime() + offset * 86_400_000); if (new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Berlin" }).format(value) === "Tue") return value; } throw new Error("kein Dienstag"); })();
    vi.setSystemTime(tuesday); const run = await call("leadops.runScheduledDeliveries", {}); expect(run.quota.released).toBeGreaterThanOrEqual(1);
    expect(sentTo(second.id)).toHaveLength(1); expect(leadById(second.id).metadata.quotaWait).toBeUndefined();
    expect(notesOf(second.id)).toContain("Nachgeliefert nach Plan (Dienstag 40)");
    vi.useRealTimers();
    // die Auslieferung zählt ihre eigene Leadmenge für diese Kategorie nicht mehr und wird nicht „erfüllt“
    expect(table("orders").find((row) => row.id === setup.orderId)!.status).not.toBe("erfüllt");
  });

  it("Ein anderer Käufer kann den Lead nehmen: Er geht dorthin statt zu warten; Ohne Kontingent bleibt alles wie bisher", async () => {
    await call("auth.me");
    // ohne Kontingent: die Auslieferung zeigt keinen Hinweis, nichts wartet
    expect((await call("leadops.getOrderWorkspace", { orderId: table("orders")[0].id })).dashboardQuotas).toBeNull();
    // Kategorie mit zwei Käufern über Auslieferungen: einer voll, der andere nimmt ihn
    const chains = table("deliveryChains").filter((row) => row.status === "aktiv" && row.orderId);
    const pair = chains.flatMap((one) => chains.filter((two) => two.id !== one.id && two.categoryId === one.categoryId).map((two) => [one, two] as const)).find(([one, two]) => {
      const a = table("orderOperationalConfigs").find((config) => config.orderId === one.orderId)?.buyerUserId; const b = table("orderOperationalConfigs").find((config) => config.orderId === two.orderId)?.buyerUserId;
      return a && b && a !== b && free(one.categoryId).length >= 2;
    });
    if (!pair) return; // die Beispieldaten haben keine solche Kategorie – dann nichts zu prüfen
    const [one, two] = pair; const categoryId = one.categoryId as number;
    for (const other of table("deliveryChains")) if (other.categoryId === categoryId && other.id !== one.id && other.id !== two.id) other.status = "pausiert";
    const buyerA = table("orderOperationalConfigs").find((config) => config.orderId === one.orderId)!.buyerUserId as number; const buyerB = table("orderOperationalConfigs").find((config) => config.orderId === two.orderId)!.buyerUserId as number;
    await call("leadops.setPartnerQuota", { accountId: -buyerA, quotas: [{ amount: 1, period: "week", categoryIds: [categoryId] }] });
    // A ist voll (eine Lieferung diese Woche) – zuerst bekommt A einen Lead, dann ist Schluss
    two.status = "pausiert"; const first = free(categoryId).find((lead) => sentTo(lead.id).length === 0)!;
    const probe = await call("leadops.deliverLead", { publicId: first.publicId }).catch(() => null); two.status = "aktiv";
    if (!probe || probe.result === "abgelehnt") return; // die Auslieferung von A nimmt diese Leads nicht (z. B. Lieferant) – dann nichts zu prüfen
    const second = free(categoryId).find((lead) => (lead.supplierId ?? null) === (first.supplierId ?? null)); if (!second) return;
    const out = await call("leadops.deliverLead", { publicId: second.publicId }).catch(() => null); if (!out) return; // B nimmt ihn aus einem anderen Grund nicht
    expect(out.result).not.toBe("abgelehnt"); expect(sentTo(second.id)).toHaveLength(1);
    const to = sentTo(second.id)[0]; expect(table("orderOperationalConfigs").find((config) => config.orderId === to.orderId)?.buyerUserId ?? table("deliveryStops").find((stop) => stop.id === to.stopId)?.buyerUserId).toBe(buyerB);
    expect(leadById(second.id).metadata.quotaWait).toBeUndefined();
  });

  it("Dashboard und Auslieferung zeigen es: „1 Lead wartet …“ an der Karte, „Leadmenge kommt aus dem Kontingent im Dashboard“ in der Auslieferung", async () => {
    const setup = await fullBuyer();
    await expect(call("leadops.deliverLead", { publicId: setup.second.publicId })).rejects.toThrow("Kontingent im Dashboard erreicht");
    window.history.replaceState(null, "", `/?page=Bestellungen&orderId=${setup.orderId}`);
    const view = mount(); await until(() => Boolean(view.container.querySelector(".of-dash-quota")));
    const notice = view.container.querySelector(".of-dash-quota")!; expect(notice).toBeTruthy();
    expect(clean(notice.querySelector(".of-dash-quota-title")?.textContent)).toBe("Leadmenge kommt aus dem Kontingent im Dashboard");
    expect(clean(notice.querySelector("li")?.textContent)).toMatch(/: 1 Leads je Wochediese Woche: \d+ von 1 ausgeliefert – voll, geht ab Montag, \d\d\.\d\d\., 8 Uhr wieder · 1 Lead wartet$/);
    expect(clean(notice.textContent)).toContain(`Eingestellt im Dashboard für ${setup.who} – es gilt für alle Auslieferungen an ${setup.who} zusammen.`);
    const orderCategories = (table("orderOperationalConfigs").find((config) => config.orderId === setup.orderId)?.categoryIds as number[] | undefined) ?? [setup.categoryId];
    if (orderCategories.length > 1) { expect(clean(notice.textContent)).toMatch(/Die Leadmenge unten gilt nur noch für: .+\.$/); expect(view.container.querySelector("#of-qty-label")).toBeTruthy(); }
    cleanup();
    // ein Kontingent für alle Kategorien: Die Auslieferung braucht keine eigene Leadmenge – sie steht rechts als „aus dem Kontingent im Dashboard“
    await call("leadops.setPartnerQuota", { accountId: setup.account.id, quotas: [{ amount: 1, period: "week", categoryIds: null }] });
    const again = mount(); await until(() => Boolean(again.container.querySelector(".of-dash-quota")));
    expect(clean(again.container.querySelector(".of-dash-quota")?.textContent)).toContain("Eine eigene Leadmenge braucht diese Auslieferung nicht.");
    expect(again.container.querySelector("#of-qty-label")).toBeNull();
    expect(clean(again.container.textContent)).toContain("Alle Kategorien: 1 Leads je Wocheaus dem Kontingent im Dashboard");
    cleanup();
    // die Übersicht der Auslieferungen: der Stand des Kontingents statt der eigenen Leadmenge
    const listed = (await call("leadops.listOrders", {})).find((row: Row) => row.id === setup.orderId);
    expect(listed.dashboardQuota).toMatchObject({ who: setup.who, allCovered: true, rules: [{ amount: 1, period: "week", categoryIds: null, full: true, waiting: 1 }] });
    window.history.replaceState(null, "", "/?page=Bestellungen&overview=1");
    const overview = mount(); await until(() => Boolean(overview.container.querySelector(".order-progress.is-dashboard")));
    const box = overview.container.querySelector(".order-progress.is-dashboard")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector(".order-progress-line")?.textContent)).toMatch(/^\d+\/ 1 diese Woche100 %$/);
    expect(clean(box.querySelector(".order-progress-foot")?.textContent)).toMatch(/^Voll – weiter ab Montag, \d\d\.\d\d\., 8 Uhr · 1 wartet$/);
    cleanup();
    window.history.replaceState(null, "", "/?page=Dashboard&tab=firmenkunden&period=all");
    const dash = mount(); await until(() => Boolean(dash.container.querySelector("button")) && clean(dash.container.textContent).includes(setup.who));
    // die Karte mit dem Kontingent („Kontingent einstellen“ öffnet es) zeigt die wartenden Leads
    const opener = Array.from(dash.container.querySelectorAll("button")).find((button) => clean(button.closest("li, tr, article, section")?.textContent).includes(setup.who) && /Kontingent/.test(clean(button.textContent)));
    if (opener) { await act(async () => { opener.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); await until(() => Boolean(document.querySelector(".pr-quota-waiting")), 6000);
      expect(clean(document.querySelector(".pr-quota-waiting")?.textContent)).toBe("1Lead wartet – geht von selbst raus, sobald Platz ist (ab 8 Uhr)"); }
  });
});
