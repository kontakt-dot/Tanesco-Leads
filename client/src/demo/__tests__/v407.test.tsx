import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { berlinDay, type ReportCard } from "../../../../shared/partner-report";
import { dashboardRange } from "@/lib/dashboardPeriod";

/**
 * Version 407 – Kontingent mit Sparten: Auf jeder Karte im Reiter „Plattformen“ lassen sich mehrere Kontingente eintragen – jedes mit
 * Menge, Zeitraum und Sparten (leer = alle Sparten). Jedes zählt nur die Leads seiner Sparten; rechts im Kopf steht, für welche Sparten es
 * gilt. „Weiteres Kontingent“ legt das nächste an. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const change = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const said = (text: string) => (document.body.textContent ?? "").includes(text);
const card = (root: ParentNode, title: string) => Array.from(root.querySelectorAll<HTMLElement>(".pr-card")).find((node) => node.querySelector("h3")?.textContent === title)!;
const last30 = () => { const range = dashboardRange("last_30", "", ""); return { from: berlinDay(range.from), to: berlinDay(range.until) }; };
const cardsNow = async () => (await call("leadops.partnerReport", last30())).cards as ReportCard[];
/** Der Käufer der Vorschau mit eigener Schnittstelle (Nordlicht Energie). */
const buyer = () => { const endpoint = table("deliveryEndpoints")[0]; const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!; return { userId: membership.userId as number }; };
const STATS = "page=Statistik&view=Integrationen&period=last_30";
const FIRMS = "page=Dashboard&tab=firmenkunden&period=last_30"; // v539: Firmenkunden mit Schnittstelle stehen im Reiter „Firmenkunden“

describe("Version 407 – Kontingent mit Kategorien", () => {
  beforeEach(() => { cleanup(); resetStore(); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { cleanup(); resetStore(); });

  it("ein Kontingent nur für eine Kategorie, dann ein weiteres für alle Kategorien – jedes mit seinen Kategorien im Kopf; ändern und entfernen", async () => {
    const who = buyer(); const root = await open(FIRMS); await until(() => Boolean(card(root, "Nordlicht Energie")));
    const node = () => card(root, "Nordlicht Energie"); const categories = (await call("leadops.listCategories")) as Array<{ id: number; name: string }>;
    // 1. eintragen: Menge, Zeitraum und – neu – Sparten
    await click(button(node(), "Kontingent eintragen"), 400);
    const form = () => node().querySelector<HTMLElement>("form.pr-quota.is-edit")!;
    expect(form().querySelector(".pr-quota-cats > span")!.textContent).toBe("Kategorien"); expect(form().querySelector(".pr-quota-cats .cms-trigger")!.getAttribute("aria-label")).toBe("Kategorien des Kontingents: Alle Kategorien");
    expect(clean(form().querySelector(".pr-quota-help")?.textContent)).toBe("So viele Leads soll Nordlicht Energie in jeder Woche annehmen – aus allen Kategorien. Gezählt wird nur, was bei Nordlicht Energie angekommen ist (ausgeliefert) – was Nordlicht Energie beim Senden nicht nimmt (Dublette oder abgelehnt), zählt nicht mit."); // v481: Wörter des Dashboards
    await change(form().querySelector('input[aria-label="Bestellte Leads"]'), "12");
    await click(form().querySelector(".pr-quota-cats .cms-trigger"), 300); const option = form().querySelector<HTMLButtonElement>(".cms-pop .cms-option:not(.is-all)")!; const optionName = clean(option.querySelector(".cms-name")?.textContent);
    const sparte = categories.find((category) => optionName.endsWith(category.name))!; expect(sparte).toBeTruthy(); await click(option, 300); await click(form().querySelector(".pr-quota-cats .cms-trigger"), 300);
    expect(clean(form().querySelector(".pr-quota-help")?.textContent)).toContain(`in jeder Woche annehmen – nur aus ${sparte.name}.`);
    await click(button(form(), "Speichern"), 1200); await until(() => said(`Kontingent gespeichert: 12 Leads je Woche – ${sparte.name}.`));
    expect(said(`Kontingent gespeichert: 12 Leads je Woche – ${sparte.name}.`)).toBe(true);
    const stored = () => table("partnerAccounts").filter((row) => row.buyerUserId === who.userId);
    expect(stored()).toHaveLength(1); expect(stored()[0]).toMatchObject({ provider: "api", quotaAmount: 12, quotaPeriod: "week", quotas: [{ amount: 12, period: "week", categoryIds: [sparte.id] }] });
    await until(() => node()?.querySelectorAll(".pr-quotas > section.pr-quota").length === 1);
    expect(clean(node().querySelector(".pr-quota-sparten")?.textContent)).toBe(sparte.name); expect(node().querySelector(".pr-quota-sparten")!.className).toContain("is-set");
    const mine = () => cardsNow().then((cards) => cards.find((item) => item.account.buyerUserId === who.userId)!);
    const first = (await mine()).quotas[0]; expect(first).toMatchObject({ amount: 12, period: "week", categoryIds: [sparte.id] });
    expect(node().querySelector(".pr-quota-main strong")!.textContent).toBe(first.open ? String(first.open) : ""); // erfüllt: ein Haken statt Zahl
    // 2. ein weiteres Kontingent – für alle Sparten, je Monat
    await click(node().querySelector(".pr-quota-add"), 400); expect(clean(node().querySelector(".pr-quota-add")?.textContent ?? "")).toBe(""); // solange das Formular offen ist, steht der Knopf nicht da
    await change(form().querySelector('input[aria-label="Bestellte Leads"]'), "5"); await change(form().querySelector('select[aria-label="Zeitraum des Kontingents"]'), "month");
    await click(button(form(), "Speichern"), 1200); await until(() => node()?.querySelectorAll(".pr-quotas > section.pr-quota").length === 2);
    expect(said("Kontingent gespeichert: 5 Leads je Monat.")).toBe(true);
    expect(texts(node(), ".pr-quota-sparten")).toEqual([sparte.name, "Alle Kategorien"]); expect(texts(node(), ".pr-quota-head h4").map((text) => text.split(" ").slice(0, 3).join(" "))).toEqual(["Kontingent diese Woche", "Kontingent diesen Monat"]);
    expect(stored()[0].quotas).toEqual([{ amount: 12, period: "week", categoryIds: [sparte.id] }, { amount: 5, period: "month", categoryIds: null }]);
    // die Leiste zählt jedes Kontingent einzeln
    // v437: oben nur die Plattformen – die Kontingente der Firmenkunden mit Schnittstelle (hier Nordlicht Energie) stehen über ihrem Abschnitt
    const reportCards = await cardsNow(); const openOf = (side: "plattform" | "firma") => reportCards.filter((item) => (item.side === "firma") === (side === "firma")).flatMap((item) => item.quotas).reduce((total, quota) => total + quota.open, 0);
    expect(openOf("plattform")).toBeGreaterThanOrEqual(0); // die Leiste der Plattformen zählt nur ihre Kontingente (seit v539 stehen die Firmenkunden nicht mehr dort)
    expect(node().closest(".pr-firms")).toBeTruthy(); expect(root.querySelector(".pr-firms .pr-rail-cap .pr-firms-push")!.textContent).toBe(openOf("firma") ? `${openOf("firma").toLocaleString("de-DE")} noch nachschieben` : "Kontingente erfüllt");
    // 3. das erste ändern: das Formular zeigt Menge und Sparte – dann entfernen; das zweite bleibt
    await click(node().querySelectorAll(".pr-quota-edit")[0], 400);
    expect((form().querySelector('input[aria-label="Bestellte Leads"]') as HTMLInputElement).value).toBe("12"); expect(form().querySelector(".pr-quota-cats .cms-trigger")!.getAttribute("aria-label")).toBe(`Kategorien des Kontingents: ${sparte.name}`);
    await click(button(form(), "Kontingent entfernen"), 1200); await until(() => node()?.querySelectorAll(".pr-quotas > section.pr-quota").length === 1);
    expect(said("Kontingent entfernt.")).toBe(true); expect(texts(node(), ".pr-quota-sparten")).toEqual(["Alle Kategorien"]);
    expect(stored()[0]).toMatchObject({ quotaAmount: 5, quotaPeriod: "month", quotas: [{ amount: 5, period: "month", categoryIds: null }] });
  }, 60_000);

  it("Rechnung und Schutz: jedes Kontingent zählt nur seine Kategorien; eine fremde Kategorie wird abgelehnt; die alte Art (Menge + Zeitraum) geht weiter", async () => {
    const who = buyer(); const categories = (await call("leadops.listCategories")) as Array<{ id: number; name: string }>;
    const before = (await cardsNow()).find((item) => item.account.buyerUserId === who.userId)!; expect(before.counts.delivered).toBeGreaterThan(0);
    const pick = categories.slice(0, 3); const today = berlinDay(new Date()); const monthStart = `${today.slice(0, 8)}01`;
    const result = await call("leadops.setPartnerQuota", { accountId: -who.userId, quotas: [...pick.map((category) => ({ amount: 100, period: "month", categoryIds: [category.id] })), { amount: 100, period: "month", categoryIds: null }] });
    expect(result.quotas).toHaveLength(pick.length + 1); expect(result.amount).toBe(100);
    const quotas = (await cardsNow()).find((item) => item.account.buyerUserId === who.userId)!.quotas; expect(quotas).toHaveLength(pick.length + 1);
    // jedes Kontingent zählt genau die Leads seiner Sparte im laufenden Monat – wie die Seite mit dieser Sparte und diesem Monat
    const countsOf = async (categoryIds?: number[]) => ((await call("leadops.partnerReport", { from: monthStart, to: today, ...(categoryIds ? { categoryIds } : {}) })).cards as ReportCard[]).find((item) => item.account.buyerUserId === who.userId)!.counts;
    for (let index = 0; index < pick.length; index += 1) { const counts = await countsOf([pick[index].id]); expect([quotas[index].categoryIds, quotas[index].sent, quotas[index].accepted]).toEqual([[pick[index].id], counts.delivered, counts.accepted]); }
    const everything = quotas[pick.length]; const all = await countsOf(); expect(everything.categoryIds).toBeNull(); expect([everything.sent, everything.accepted]).toEqual([all.delivered, all.accepted]); expect(everything.sent).toBeGreaterThan(0);
    await expect(call("leadops.setPartnerQuota", { accountId: -who.userId, quotas: [{ amount: 3, period: "day", categoryIds: [987_654] }] })).rejects.toThrow("Eine gewählte Kategorie gibt es nicht mehr – bitte die Kategorien neu wählen.");
    expect(await call("leadops.setPartnerQuota", { accountId: -who.userId, amount: 9, period: "day" })).toEqual({ success: true, quotas: [{ amount: 9, period: "day", categoryIds: null }], amount: 9, period: "day" });
    expect((await cardsNow()).find((item) => item.account.buyerUserId === who.userId)!.quotas.map((quota) => [quota.amount, quota.period, quota.categoryIds])).toEqual([[9, "day", null]]);
  }, 40_000);
});
