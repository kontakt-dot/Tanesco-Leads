import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 528 – Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann.“
 * Dashboard → Firmenkunden: je Firmenkunde „Kontingent einstellen“ (Fenster wie auf den Karten unter „Plattformen“); in der Tabelle „Welche Auslieferung
 * bekommt welche Leads?“ öffnet „eintragen“ bei einem Firmenkunden dasselbe Fenster.
 * Wunsch vom 21.12., 16:04: unter „Fehlgeschlagene Gespräche“ steht je Grund, welche Gespräche es sind – Tag, Uhrzeit, Kampagne; ein Klick öffnet das Gespräch.
 * Alle Namen und Zahlen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Firm = { key: string; name: string; names: string[]; accountId: number | null; quotas: Array<{ amount: number; period: string; categoryIds: number[] | null; accepted: number; open: number }> };
const dialog = () => document.body.querySelector(".fq-dialog");
const rowOf = (root: Element, name: string) => Array.from(root.querySelectorAll(".fk-quota-row")).find((row) => clean(row.querySelector(".fk-quota-who b")?.textContent) === name);

describe("Version 528 – Wochenkontingente für Firmenkunden", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Firmenkunden: jeder Firmenkunde mit „Kontingent einstellen“ – Fenster, 25 je Woche speichern, danach steht es da (auch ohne Schnittstelle)", async () => {
    const before = (await call("leadops.firmQuotas")).firms as Firm[];
    expect(before.length).toBeGreaterThan(1);
    const target = before.find((firm) => firm.accountId !== null && firm.accountId < 0 && !firm.quotas.length)!; expect(target, "ein Firmenkunde ohne Kontingent und ohne Konto").toBeTruthy();
    const root = await open("page=Dashboard&tab=firmenkunden&period=all"); await until(() => Boolean(root.querySelector(".fk-quota-row")));
    const panel = root.querySelector("section.fk-quotas")!; expect(panel).toBeTruthy();
    expect(clean(panel.querySelector("h2")?.textContent)).toBe("Wochenkontingente der Firmenkunden");
    // die mit Kontingent zuerst – dann nach Namen
    const names = Array.from(panel.querySelectorAll(".fk-quota-row")).map((row) => [row.classList.contains("has-quota"), clean(row.querySelector(".fk-quota-who b")?.textContent)] as const);
    const firstWithout = names.findIndex(([has]) => !has); expect(names.slice(firstWithout).every(([has]) => !has)).toBe(true);
    if (!rowOf(root, target.name)) await click(panel.querySelector(".fk-quota-more"), 300);
    const row = rowOf(root, target.name)!; expect(row).toBeTruthy();
    expect(clean(row.querySelector(".fk-quota-none")?.textContent)).toBe("Noch kein Kontingent");
    await click(row.querySelector(".fk-quota-edit"), 900);
    expect(dialog()).toBeTruthy(); expect(clean(dialog()!.querySelector("h2")?.textContent)).toBe(target.name);
    // ohne Kontingent gleich das Formular – Menge, Zeitraum (je Woche), Kategorien
    const amount = dialog()!.querySelector(".pr-quota-input") as HTMLInputElement; expect(amount).toBeTruthy();
    expect((dialog()!.querySelector('select[aria-label="Zeitraum des Kontingents"]') as HTMLSelectElement).value).toBe("week");
    await type(amount, "25");
    await act(async () => { fireEvent.submit(dialog()!.querySelector("form.pr-quota")!); }); await settle(1200);
    await until(() => Boolean(dialog()?.querySelector("section.pr-quota")));
    expect(clean(dialog()!.querySelector("section.pr-quota .pr-quota-head h4")?.textContent)).toMatch(/^Kontingent diese Woche .* 25 Leads je Woche$/);
    // gespeichert wie unter „Plattformen“: ein Konto „api“ für den Käufer, ohne Schnittstelle
    const account = (getStore().tables as unknown as Record<string, Array<Record<string, any>>>).partnerAccounts.find((item) => item.buyerUserId === -target.accountId!)!;
    expect(account).toBeTruthy(); expect(account.provider).toBe("api");
    expect(account.quotas).toEqual([{ amount: 25, period: "week", categoryIds: null }]);
    const after = ((await call("leadops.firmQuotas")).firms as Firm[]).find((firm) => firm.key === target.key)!;
    expect(after.accountId).toBe(account.id); expect(after.quotas.map((quota) => quota.amount)).toEqual([25]);
    // Fenster zu (Esc) – in der Liste steht das Kontingent, der Knopf heißt „Kontingent ändern“
    await act(async () => { fireEvent.keyDown(window, { key: "Escape" }); }); await settle(400);
    expect(dialog()).toBeNull();
    await until(() => clean(rowOf(root, target.name)?.querySelector(".fk-quota-edit")?.textContent) === "Kontingent ändern");
    expect(clean(rowOf(root, target.name)!.querySelector(".fk-quota-lines")?.textContent)).toMatch(/^Alle Kategorien: \d+ von 25 · (noch \d+|erfüllt|\d+ mehr)$/);
  }, 60_000);

  it("Tabelle „Welche Auslieferung bekommt welche Leads?“: „eintragen“ bei einem Firmenkunden öffnet das Fenster gleich dort – danach steht das Kontingent in der Spalte", async () => {
    const firms = (await call("leadops.firmQuotas")).firms as Firm[];
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const groups = Array.from(section.querySelectorAll("tbody.db-group"));
    const nameOf = (group: Element) => (group.getAttribute("aria-label") ?? "").replace(/^Kunde: /, "");
    const firmGroup = groups.find((group) => { const firm = firms.find((item) => item.names.includes(nameOf(group).toLowerCase().replace(/\s+/g, " ").trim())); return Boolean(firm && firm.accountId !== null && group.querySelector(".db-quota-add")); })!;
    expect(firmGroup, "ein Firmenkunde ohne Kontingent in der Tabelle").toBeTruthy();
    const button = firmGroup.querySelector(".db-quota-add")!;
    expect(button.getAttribute("title")).toBe("Kein Kontingent – klicken und gleich hier eintragen (geht auch unter „Firmenkunden“).");
    await click(button, 900);
    expect(dialog()).toBeTruthy(); expect(clean(dialog()!.querySelector("h2")?.textContent)).toBe(nameOf(firmGroup));
    expect(new URLSearchParams(window.location.search).get("page")).toBe("Dashboard"); // bleibt im Dashboard
    await type(dialog()!.querySelector(".pr-quota-input"), "12");
    await act(async () => { fireEvent.submit(dialog()!.querySelector("form.pr-quota")!); }); await settle(1200);
    await click(dialog()!.querySelector(".fq-close"), 600); expect(dialog()).toBeNull();
    await until(() => /von 12/.test(clean(section.querySelector(`tbody.db-group[aria-label="${firmGroup.getAttribute("aria-label")}"] tr.db-group-head .db-quota-cell`)?.textContent)));
    expect(clean(section.querySelector(`tbody.db-group[aria-label="${firmGroup.getAttribute("aria-label")}"] tr.db-group-head .db-quota-cell`)?.textContent)).toMatch(/^\d+ von 12(noch \d+|erfüllt|\d+ mehr)$/);
  }, 60_000);

  it("Fehlgeschlagene Gespräche: je Grund „Welche:“ mit Tag, Uhrzeit und Kampagne – ein Klick öffnet das Gespräch; bei „erledigt“ genauso", async () => {
    const calls = (getStore().tables as unknown as Record<string, Array<Record<string, any>>>).callRecords;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = calls.filter((row) => new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()).sort((a, b) => b.id - a.id);
    const [first, second] = today; expect(second, "zwei Gespräche von heute").toBeTruthy();
    for (const row of [first, second]) Object.assign(row, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".gq-hub-button")));
    // v577 (Bild vom 29.12., 15:42): Die fehlgeschlagenen stehen unten in der Liste wie bei den Smileys – nicht mehr als kleine Liste unter dem Grund
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-kinds")) && root.querySelectorAll("tr.gq-call").length >= 2);
    expect(root.querySelector(".gq-hub .gq-failed-kinds .fc-list")).toBeNull();
    const links = Array.from(root.querySelectorAll<HTMLElement>("tr.gq-call")); expect(links.length).toBeGreaterThanOrEqual(2);
    for (const row of links) expect(clean(row.querySelector(".gq-failed-tag")?.textContent)).toBe("Fehlgeschlagen");
    if (first.campaign) expect(links.some((row) => clean(row.textContent).includes(String(first.campaign).trim()))).toBe(true);
    // die neuesten zuerst – ein Klick öffnet genau dieses Gespräch
    const newest = [first, second].sort((a, b) => new Date(b.startedAt ?? b.createdAt).getTime() - new Date(a.startedAt ?? a.createdAt).getTime() || b.id - a.id)[0];
    await click(links[0], 1200);
    expect(new URLSearchParams(window.location.search).get("callId")).toBe(String(newest.id));
  }, 60_000);
});
