import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 429 (02.12.) – Vorschau:
 *  1. „bau hier den Filter ein wie beim Dashboard mit Zeitraum und Lead-Kategorien – 1 zu 1 gleich“ (Gesprächsliste und Bestenliste).
 *  2. „ich kann die Rohdaten hier nicht löschen, wieso?“ – Löschen nimmt jetzt die ganze Liste weg, die Leads bleiben.
 *  3. „passe hier alles an, nicht mehr Bestellung, sondern das Wort Auslieferung soll überall stehen“.
 *  4. „hier nochmal updaten – Lieferketten gibt es ja nicht mehr“ (Automatisierung).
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
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 429 – Filterleiste der Gespräche, Rohdaten löschen, „Auslieferung“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Gesprächsliste: dieselbe Leiste wie im Dashboard – Zeitraum zum Aufklappen, Kategorien als Schilder, „Zurücksetzen“", async () => {
    const [pv, wp] = table("leadCategories"); expect(wp).toBeTruthy();
    const records = table("callRecords"); records.splice(40); // weniger als eine Seite der Liste (200) – so zeigt die Zahl der Zeilen, was der Filter tut
    const calls = records.filter((row) => row.status === "bewertet").slice(0, 2); expect(calls).toHaveLength(2);
    const now = new Date(); Object.assign(calls[0], { leadCategoryId: pv.id, startedAt: now, createdAt: now }); Object.assign(calls[1], { leadCategoryId: wp.id, startedAt: new Date(now.getTime() - 40 * 86_400_000), createdAt: new Date(now.getTime() - 40 * 86_400_000) });
    const root = await open("page=Gespräche", 2600);
    await until(() => Boolean(root.querySelector(".db-bar-host .db-filterbar.is-hero")) && root.querySelectorAll("tr.gq-call").length > 0);
    const bar = root.querySelector<HTMLElement>(".db-bar-host .db-filterbar.is-hero")!; expect(bar.getAttribute("aria-label")).toBe("Filter");
    expect(clean(bar.querySelector(".db-seg-period small")?.textContent)).toBe("Zeitraum"); expect(clean(bar.querySelector(".db-seg-period b")?.textContent)).toBe("Gesamt");
    expect(Array.from(bar.querySelectorAll("select[aria-label='Gespräche-Zeitraum'] optgroup")).map((node) => node.getAttribute("label"))).toEqual(["Tage", "Wochen", "Monate", "Alles", "Selbst wählen"]);
    expect(clean(bar.querySelector(".cms-trigger small")?.textContent)).toBe("Kategorie"); // v466: in den Gesprächen „Kategorie“ (im Dashboard weiter „Sparten“)
    expect(root.querySelector("select[aria-label='Nach Lead-Kategorie filtern']")).toBeNull(); expect(root.querySelector(".gq-periods")).toBeNull(); // die alten Knöpfe und die alte Auswahl sind weg
    expect(bar.querySelector(".db-reset")).toBeNull();
    const before = root.querySelectorAll("tr.gq-call").length;
    // Zeitraum „Letzte 30 Tage“: das Gespräch von vor 40 Tagen fällt weg
    await act(async () => { fireEvent.change(bar.querySelector("select[aria-label='Gespräche-Zeitraum']")!, { target: { value: "last_30" } }); }); await settle(900);
    await until(() => root.querySelectorAll("tr.gq-call").length < before);
    expect(root.querySelectorAll("tr.gq-call").length).toBeLessThan(before); expect(clean(root.querySelector(".db-bar-host .db-seg-period b")?.textContent)).toBe("Letzte 30 Tage");
    expect(root.querySelector(".db-bar-host .db-reset")).toBeTruthy();
    // Sparten: nur Photovoltaik – als Schild im Feld
    await click(root.querySelector(".db-bar-host .cms-trigger"), 300);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".db-bar-host .cms-option")).find((node) => clean(node.textContent).includes(pv.name)), 900);
    expect(Array.from(root.querySelectorAll(".db-bar-host .cms-pills [role=listitem]")).map((node) => node.getAttribute("title"))).toEqual([pv.name]);
    const shown = table("callRecords").filter((row) => row.leadCategoryId === pv.id).length; await until(() => root.querySelectorAll("tr.gq-call").length <= shown);
    expect(root.querySelectorAll("tr.gq-call").length).toBeLessThanOrEqual(shown); expect(root.querySelectorAll("tr.gq-call").length).toBeGreaterThan(0);
    // Zurücksetzen: Gesamt, alle Sparten
    await click(root.querySelector(".db-bar-host .db-reset"), 1000);
    expect(clean(root.querySelector(".db-bar-host .db-seg-period b")?.textContent)).toBe("Gesamt"); expect(root.querySelectorAll(".db-bar-host .cms-pills [role=listitem]").length).toBe(0);
    await until(() => root.querySelectorAll("tr.gq-call").length === before); expect(root.querySelectorAll("tr.gq-call").length).toBe(before);
  }, 90_000);

  it("Bestenliste: dieselbe Leiste, Start „Letzte 30 Tage“ – Kategorien gehen an den Server", async () => {
    const root = await open("page=Gespräche&view=Agenten", 2800);
    await until(() => Boolean(root.querySelector(".db-bar-host .db-filterbar.is-hero")));
    expect(clean(root.querySelector(".db-bar-host .db-seg-period b")?.textContent)).toBe("Letzte 30 Tage"); expect(root.querySelector(".db-bar-host .db-reset")).toBeNull();
    expect(root.querySelector(".bl-toolbar .gq-periods")).toBeNull(); expect(root.querySelector(".bl-toolbar select[aria-label='Kampagne']")).toBeTruthy(); // Kampagne bleibt in der Zeile darunter
    const [pv] = table("leadCategories"); const report = await call("leadops.dialerAgentReport", { period: "30", categoryIds: [pv.id] }); expect(report).toBeTruthy();
    const all = await call("leadops.dialerAgentReport", { period: "30" }); expect(report.totals.calls).toBeLessThanOrEqual(all.totals.calls);
  }, 60_000);

  it("Rohdaten: eine Liste, deren Kontakte alle Leads sind, lässt sich löschen – die Leads bleiben", async () => {
    const [category] = table("leadCategories"); const now = new Date();
    const batchId = Math.max(0, ...table("rawBatches").map((row) => Number(row.id) || 0)) + 1;
    table("rawBatches").push({ id: batchId, tenantId: table("rawBatches")[0]?.tenantId ?? 1, name: "Kontakte vom Dialer", categoryId: category.id, categoryIds: [category.id], sourceName: "OnDialer", mapping: { auto: "dialer" }, rowCount: 2, supplierId: null, createdByUserId: null, createdAt: now, updatedAt: now });
    const leadIds = table("leads").filter((row) => row.kind !== "vertrieb").slice(0, 2).map((row) => row.id); expect(leadIds).toHaveLength(2);
    let contactId = Math.max(0, ...table("rawContacts").map((row) => Number(row.id) || 0));
    for (const leadId of leadIds) table("rawContacts").push({ id: ++contactId, tenantId: table("rawBatches")[0]?.tenantId ?? 1, batchId, categoryId: category.id, firstName: "Erik", lastName: `Erfunden${contactId}`, company: null, phone: `+4930555${contactId}`, email: null, postcode: null, city: null, country: "DE", data: {}, status: "konvertiert", leadId, note: null, createdAt: now, updatedAt: now });
    const root = await open("page=Rohdaten", 2600);
    await until(() => Array.from(root.querySelectorAll(".rd-batch")).some((node) => node.getAttribute("aria-label") === "Liste Kontakte vom Dialer"));
    const card = Array.from(root.querySelectorAll<HTMLElement>(".rd-batch")).find((node) => node.getAttribute("aria-label") === "Liste Kontakte vom Dialer")!;
    await click(card.querySelector(".rd-drop"), 500);
    const dialog = document.querySelector(".app-confirm"); expect(clean(dialog?.textContent)).toContain("Liste „Kontakte vom Dialer“ mit 2 Kontakten löschen? 2 Kontakte sind schon Leads – diese Leads bleiben unverändert"); // v430: Mehrzahl „Leads“
    expect(clean(dialog?.textContent)).toContain("legt die Software die Liste von selbst neu an");
    await click(document.querySelector(".app-confirm-ok"), 1200);
    await until(() => !Array.from(root.querySelectorAll(".rd-batch")).some((node) => node.getAttribute("aria-label") === "Liste Kontakte vom Dialer"));
    expect(table("rawBatches").some((row) => row.id === batchId)).toBe(false); expect(table("rawContacts").some((row) => row.batchId === batchId)).toBe(false);
    for (const leadId of leadIds) expect(table("leads").some((row) => row.id === leadId)).toBe(true);
  }, 60_000);

  it("„Auslieferung“ überall: Menü, Formular, Übersicht – die Adresse bleibt", async () => {
    const root = await open("page=Bestellungen&overview=1", 2600);
    await until(() => root.querySelectorAll(".nav-item").length > 3 && Boolean(root.querySelector(".order-stream-row, .order-card")));
    const menu = Array.from(root.querySelectorAll(".nav-item")).map((node) => clean(node.textContent)); expect(menu).toContain("Auslieferung"); expect(menu).not.toContain("Bestellung");
    expect(clean(root.textContent)).toContain("Alle Auslieferungen"); expect(clean(root.textContent)).not.toMatch(new RegExp(["Alle Bestell", "ungen|Neue Bestell", "ung"].join("")));
    cleanup(); const order = table("orders")[0]; const form = await open(`page=Bestellungen&orderId=${order.id}`, 2600);
    await until(() => Array.from(form.querySelectorAll("button")).some((node) => clean(node.textContent) === "Auslieferung speichern"));
    expect(Array.from(form.querySelectorAll("button")).some((node) => clean(node.textContent) === "Auslieferung speichern")).toBe(true);
    expect(Array.from(form.querySelectorAll("button")).some((node) => clean(node.textContent) === ["Bestellung", "speichern"].join(" "))).toBe(false);
  }, 60_000);

  it("Automatisierung: „Lieferkette zuordnen“ steht nicht mehr zur Wahl – „Auslieferung zuordnen“ schon", async () => {
    const root = await open("page=Automatisierung", 2600);
    await until(() => Array.from(root.querySelectorAll("button")).some((node) => /Neue Automatisierung|Neue Regel/.test(clean(node.textContent))));
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => /Neue Automatisierung|Neue Regel/.test(clean(node.textContent))), 1200);
    await until(() => root.querySelectorAll("button[role=radio] strong").length > 0);
    const options = Array.from(root.querySelectorAll("button[role=radio] strong")).map((node) => clean(node.textContent));
    expect(options).toContain("Auslieferung zuordnen"); expect(options).not.toContain("Lieferkette zuordnen"); expect(options).not.toContain("Bestellung zuordnen");
  }, 60_000);
});
