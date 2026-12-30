import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 580 – Wunsch vom 30.12., 12:40: „bei den Massenaktionen … die Möglichkeit hinzufügen, die Lead-Kategorie zu ändern, weil wenn die unklar ist, macht das
 * keinen Sinn. Ich muss sie ändern können, dann entsprechend ausliefern.“ Alle Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const pick = async (node: Element | null | undefined, value: string, wait = 400) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 580 – Massenaktion „Lead-Kategorie ändern“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Leads mit „unklar“ auswählen → Kategorie ändern → danach steht die Aktion auf „Ausliefern“; „unklar“ steht nicht zur Wahl", async () => {
    // eine Kategorie wie die alte „unklar“ und zwei freigegebene Leads darin
    const unclear = insert(getStore(), "leadCategories", { tenantId: table("leadCategories")[0].tenantId, shortcode: "UNKLAR", name: "unklar", status: "aktiv", isTemplate: false, geocodingRequired: false, marketplaceEnabled: false, color: null, emoji: null });
    const target = table("leadCategories").find((row) => row.status !== "inaktiv" && !row.isTemplate && row.id !== unclear.id)!;
    window.history.replaceState(null, "", "/?page=Leads"); const root = mount().container; await until(() => root.querySelectorAll(".lt-row[data-lead]").length > 0);
    // zwei sichtbare freigegebene Leads – sie bekommen die Kategorie „unklar“
    const visible = Array.from(root.querySelectorAll<HTMLElement>(".lt-row[data-lead]")).map((row) => table("leads").find((lead) => lead.publicId === row.dataset.lead)).filter((lead): lead is Row => Boolean(lead) && lead!.status === "genehmigt");
    const moved = visible.slice(0, 2); expect(moved).toHaveLength(2);
    for (const lead of moved) lead.categoryId = unclear.id;
    for (const lead of moved) await click(root.querySelector(`.lt-row[data-lead="${lead.publicId}"] .lt-select input`), 200);
    const bar = root.querySelector<HTMLElement>(".lt-bulk")!; expect(bar.querySelector("strong")?.textContent).toBe("2 Leads ausgewählt");
    const action = bar.querySelector<HTMLSelectElement>('select[aria-label="Lead-Aktion auswählen"]')!;
    expect(Array.from(action.options).map((option) => option.textContent)).toEqual(expect.arrayContaining(["Ausliefern", "Lead-Kategorie ändern"]));
    expect(Array.from(action.options).map((option) => option.value).slice(0, 4)).toEqual(["", "deliver", "category", "buyer"]);
    await pick(action, "category", 500);
    const choose = () => bar.querySelector<HTMLSelectElement>('select[aria-label="Neue Lead-Kategorie"]');
    await until(() => Boolean(choose()?.querySelector(`option[value="${target.id}"]`)));
    expect(Array.from(choose()!.options).map((option) => option.textContent)).not.toContain("unklar"); // „unklar“ steht nicht zur Wahl
    // ohne Wahl: Hinweis, nichts geändert
    await click(Array.from(bar.querySelectorAll("button")).find((button) => button.textContent === "Ausführen"), 400);
    expect(moved.every((lead) => lead.categoryId === unclear.id)).toBe(true);
    await pick(choose(), String(target.id), 300);
    await click(Array.from(bar.querySelectorAll("button")).find((button) => button.textContent === "Ausführen"), 1200);
    await until(() => moved.every((lead) => lead.categoryId === target.id));
    expect(moved.every((lead) => lead.categoryId === target.id && lead.status === "genehmigt")).toBe(true); // nur die Kategorie – ausgeliefert wird danach
    for (const lead of moved) expect(table("leadStatusEvents").some((row) => row.leadId === lead.id && row.note === `Lead-Kategorie geändert: „unklar“ → „${target.name}“ (Massenaktion)`)).toBe(true);
    // danach steht die Aktion gleich auf „Ausliefern“ – die Auswahl bleibt
    await until(() => root.querySelector<HTMLSelectElement>('.lt-bulk select[aria-label="Lead-Aktion auswählen"]')?.value === "deliver");
    expect(root.querySelector<HTMLSelectElement>('.lt-bulk select[aria-label="Lead-Aktion auswählen"]')?.value).toBe("deliver");
    expect(root.querySelector(".lt-bulk strong")?.textContent).toBe("2 Leads ausgewählt");
  }, 60_000);
});
