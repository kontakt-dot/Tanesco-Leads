import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 430 (02.12.) – Vorschau:
 *  1. „das Anklicken der Zahlen wie Dubletten etc. bei der Bestellverteilung?“ – jede Zahl zeigt ihre Leads.
 *  2. „nur die Felder, die fehlen, sollen im Opt-in stehen“ – ohne Abschrift „Nicht prüfbar“ statt alles „fehlt“.
 *  3. „mach bei Team auch die Kacheln- und Listen-Funktion“.
 *  4. „liefer alle Leads, die über 140 kg wiegen, an Around, wenn nicht, dann an Wattfox – er wählt nichts aus“ und „beide Builder sollen gleich starten“.
 *  5. „entferne hier das (Ausliefern) in Klammern“.
 * Alle Namen sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 430 – Zahlen anklickbar, Opt-in nur mit Fehlendem, Team als Kacheln, Builder", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Dashboard: Zahlen der Auslieferungsverteilung sind Knöpfe – das Fenster zeigt genau so viele Leads, Klick öffnet den Lead", async () => {
    const root = await open("page=Dashboard", 2800);
    await until(() => root.querySelectorAll("#dashboard-bestellverteilung .db-pick").length > 0);
    const picks = Array.from(root.querySelectorAll<HTMLButtonElement>("#dashboard-bestellverteilung tbody .db-pick")); expect(picks.length).toBeGreaterThan(0);
    const first = picks[0]; const shown = Number(clean(first.textContent).replace(/\D/g, "")); expect(shown).toBeGreaterThan(0);
    expect(first.getAttribute("aria-label")).toMatch(/^(Ausgeliefert|Reklamiert|Übrig nach Reklamationen|Storniert): \d+ Leads? ansehen$/); // v472: Gepusht, Dublette und Abgelehnt stehen unter „API-Fehler“
    await click(first, 900);
    await until(() => Boolean(document.querySelector(".db-pick-dialog .db-pick-list li")));
    const dialog = document.querySelector(".db-pick-dialog")!; expect(dialog).toBeTruthy();
    expect(dialog.querySelectorAll(".db-pick-list li")).toHaveLength(shown); expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toBe(`· ${shown} ${shown === 1 ? "Lead" : "Leads"}`);
    expect(clean(dialog.textContent)).toContain("Zeitraum:");
    const lead = dialog.querySelector<HTMLButtonElement>(".db-pick-list li button:not(:disabled)")!; const publicId = clean(lead.querySelector(".db-pick-name small")?.textContent).split(" · ")[0];
    await click(lead, 1200);
    expect(document.querySelector(".db-pick-dialog")).toBeNull(); expect(window.location.search).toContain("page=Leads"); expect(decodeURIComponent(window.location.search)).toContain(publicId);
  }, 60_000);

  it("„Gesamt“ zeigt die Leads aller Auslieferungen; die Vorschau zählt wie die Tabelle", async () => {
    const until2 = new Date(); const from = new Date(until2.getTime() - 30 * 86_400_000);
    const stats = await call("leadops.orderDeliveryStatistics", { from, until: until2 }); const row = stats.rows.find((item: Row) => item.pushed > 0)!; expect(row).toBeTruthy();
    expect((await call("leadops.orderDistributionLeads", { from, until: until2, rowKey: row.key, figure: "pushed" })).total).toBe(row.pushed);
    expect((await call("leadops.orderDistributionLeads", { from, until: until2, rowKey: null, figure: "pushed" })).total).toBe(stats.totals.pushed);
    expect((await call("leadops.orderDistributionLeads", { from, until: until2, rowKey: row.key, figure: "accepted" })).total).toBe(row.accepted);
  }, 30_000);

  it("Opt-in aus einem Gespräch ohne Abschrift: „offen“ und „Nicht prüfbar“ – keine Liste mit allem als „fehlt“", async () => {
    const callRow = table("callRecords").find((item) => item.leadId && table("leads").some((lead) => lead.id === item.leadId && lead.kind !== "vertrieb") && !table("optIns").some((optIn) => optIn.leadId === item.leadId))!; expect(callRow).toBeTruthy();
    callRow.transcript = null;
    const created = await call("leadops.optInFromCall", { callId: callRow.id }); expect(created).toMatchObject({ status: "offen", created: true });
    const lead = table("leads").find((row) => row.id === callRow.leadId)!; const list = await call("leadops.listOptIns", { publicId: lead.publicId });
    expect(list[0]).toMatchObject({ status: "offen", missing: [], warning: "Bitte die Aufnahme anhören oder per SMS bestätigen lassen." });
    const root = await open(`page=Leads&lead=${encodeURIComponent(lead.publicId)}`);
    await until(() => Boolean(root.querySelector(".lead-optin-card .opt-in-row")));
    const card = root.querySelector(".lead-optin-card")!; expect(clean(card.querySelector(".opt-in-check")?.textContent)).toBe("Nicht prüfbar – keine Abschrift des Gesprächs");
    expect(card.querySelector(".opt-in-checks")).toBeNull(); expect(clean(card.textContent)).not.toContain("Fehlt:");
  }, 60_000);

  it("Team: Liste oder Kacheln wie bei den Kunden – die Wahl bleibt gemerkt", async () => {
    let root = await open("page=Team", 2400);
    await until(() => Boolean(root.querySelector('.bn-view[aria-label="Ansicht des Teams"]')));
    const view = root.querySelector('.bn-view[aria-label="Ansicht des Teams"]')!; expect(root.querySelector('section[aria-label="Team"] ul.bn-rows')).toBeTruthy(); // Start wie bisher: Liste
    const team = root.querySelectorAll('section[aria-label="Team"] ul.bn-rows > li').length; expect(team).toBeGreaterThan(0);
    await click(Array.from(view.querySelectorAll("button")).find((node) => clean(node.textContent) === "Kacheln"), 500);
    const cards = root.querySelectorAll(".bn-cards.is-team .bn-card"); expect(cards).toHaveLength(team);
    expect(Array.from(cards[0].querySelectorAll(".bn-facts dt")).map((node) => clean(node.textContent))).toEqual(["Rolle", "Anmeldung", "Dabei seit"]);
    expect(window.localStorage.getItem("tanesco-team-view")).toBe("kacheln"); expect(window.localStorage.getItem("tanesco-customer-view")).toBeNull(); // eigene Merkstelle
    cleanup(); root = await open("page=Team", 2400); await until(() => Boolean(root.querySelector(".bn-cards.is-team")));
    expect(root.querySelector(".bn-cards.is-team")).toBeTruthy(); expect(root.querySelector('section[aria-label="Team"] ul.bn-rows')).toBeNull();
  }, 60_000);

  it("Automatisierungsbuilder startet wie der Kategorien-Builder und trägt Auslieferung und Sonst-Zweig ein („über 140 kg an Rundum…, sonst an Wattstrom“)", async () => {
    const category = table("leadCategories")[0]; const now = new Date();
    const fieldId = Math.max(0, ...table("categoryFields").map((row) => Number(row.id) || 0)) + 1;
    table("categoryFields").push({ id: fieldId, tenantId: category.tenantId, categoryId: category.id, label: "Gewicht (kg)", fieldKey: "gewicht_kg", fieldType: "zahl", options: [], required: false, visible: true, sortOrder: 99, createdAt: now, updatedAt: now });
    const nextOrder = () => Math.max(0, ...table("orders").map((row) => Number(row.id) || 0)) + 1;
    const orderA = nextOrder(); table("orders").push({ id: orderA, tenantId: category.tenantId, orderNumber: "ORD-2026-9430", name: "Rundumhaus Treppenlift", buyerName: "Rundumhaus Demo GmbH", categoryId: category.id, status: "aktiv", quantity: null, deliveredCount: 0, unitPrice: "30.00", createdAt: now, updatedAt: now });
    const orderB = nextOrder(); table("orders").push({ id: orderB, tenantId: category.tenantId, orderNumber: "ORD-2026-9431", name: "Wattstrom Treppenlift", buyerName: "Wattstrom Demo GmbH", categoryId: category.id, status: "aktiv", quantity: null, deliveredCount: 0, unitPrice: "30.00", createdAt: now, updatedAt: now });
    const root = await open("page=Automatisierung", 2400);
    const teaser = await (async () => { await until(() => Boolean(root.querySelector(".builder-teaser"))); return root.querySelector(".builder-teaser")!; })();
    const start = Array.from(teaser.querySelectorAll("button")).find((node) => clean(node.textContent) === "Automatisierungsbuilder")!; expect(start.querySelector(".inline-builder-chevron")).toBeNull();
    await click(start, 600);
    const shell = root.querySelector(".builder-shell")!; expect(shell).toBeTruthy(); expect(root.querySelector(".builder-teaser")).toBeNull();
    expect(clean(shell.querySelector(".category-builder-head h2")?.textContent)).toBe("Automatisierungsbuilder"); expect(Array.from(shell.querySelectorAll("button")).map((node) => clean(node.textContent))).toContain("Schließen");
    await type(shell.querySelector("textarea"), "Liefer alle Leads, die über 140 kg wiegen, an Rundum – wenn nicht, dann an Wattstrom");
    await type(shell.querySelectorAll("select")[0], String(category.id));
    const rulesBefore = table("automationRules").length;
    await click(Array.from(shell.querySelectorAll("button")).find((node) => /Automatisierung automatisch erstellen/.test(node.textContent ?? "")), 1800);
    await until(() => table("automationRules").length > rulesBefore);
    const rule = table("automationRules").at(-1)!;
    expect(rule).toMatchObject({ status: "pausiert", actionType: "lead_bestellung_zuordnen", actionConfig: { orderId: String(orderA) }, falseActionType: "lead_bestellung_zuordnen", falseActionConfig: { orderId: String(orderB) } });
    expect(rule.conditions).toEqual([{ field: "gewicht_kg", operator: "größer_als", value: "140" }]);
    // die Regel öffnet sich danach zum Prüfen – beide Auslieferungen sind gewählt
    await until(() => root.querySelectorAll('.automation-config-field select').length >= 2);
    const chosen = Array.from(root.querySelectorAll<HTMLSelectElement>(".automation-config-field select")).map((node) => node.value); expect(chosen).toContain(String(orderA)); expect(chosen).toContain(String(orderB));
    // die Bedingung steht mit dem Fachfeld in der Auswahl – nicht als freier Text
    await until(() => (root.querySelector<HTMLSelectElement>(".automation-condition select")?.value ?? "") === "gewicht_kg");
    const fieldSelect = root.querySelector<HTMLSelectElement>(".automation-condition select")!; expect(fieldSelect.value).toBe("gewicht_kg"); expect(clean(fieldSelect.selectedOptions[0]?.textContent)).toBe("Fachfeld · Gewicht (kg)");
  }, 60_000);

  it("Leads: Aktion „Auslieferung zuordnen“ ohne „(Ausliefern)“", async () => {
    const root = await open("page=Leads", 2600);
    await until(() => Boolean(root.querySelector('select[aria-label="Lead-Aktion auswählen"]')), 40);
    const options = Array.from(document.querySelectorAll<HTMLOptionElement>('select[aria-label="Lead-Aktion auswählen"] option')).map((node) => clean(node.textContent));
    if (options.length) { expect(options).toContain("Auslieferung zuordnen"); expect(options.join(" ")).not.toContain("(Ausliefern)"); }
  }, 60_000);
});
