import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { getStore, resetStore } from "../backend";

/**
 * Version 394 – in der Agenten-Ansicht gelöschte Agenten verschwinden auch aus der Agenten-Auswahl der Gespräche;
 * Felder der Lead-Kategorie mit kompakten Aktionen; Bestellkarte mit umbrechender Lieferkette; farbiger Kopf der Automatisierung.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 1800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const confirmOk = async () => { await until(() => Boolean(document.querySelector(".app-confirm-ok"))); await click(document.querySelector(".app-confirm-ok"), 900); };
const pickerNames = (root: ParentNode) => Array.from(root.querySelectorAll(".gq-pick-option .gq-pick-name b")).map((node) => node.textContent ?? "").filter((name) => name !== "Alle Agenten");
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 394", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Gespräche: wer in der Agenten-Ansicht gelöscht wird, fehlt danach auch in der Agenten-Auswahl – seine Gespräche bleiben", async () => {
    const root = await open("page=Gespräche&view=Agenten", 2000); await until(() => root.querySelectorAll(".gq-agents-panel .bl-rows > li").length > 0);
    const row = root.querySelector<HTMLElement>(".gq-agents-panel .bl-rows > li")!; const victim = row.querySelector(".bl-agent-lines b")!.textContent!;
    const calls = table("callRecords").length;
    await click(row.querySelector(".bl-remove"), 300); await confirmOk();
    // zurück zur Gesprächsliste – ohne neu zu laden
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".page-intro button")).find((node) => node.textContent?.trim() === "Gespräche"), 1500);
    await until(() => Boolean(root.querySelector(".gq-pick-button")));
    await click(root.querySelector(".gq-pick-button"), 400); await until(() => root.querySelectorAll(".gq-pick-option").length > 1);
    const names = pickerNames(root); expect(names.length).toBeGreaterThan(0); expect(names).not.toContain(victim);
    expect(root.querySelector(".gq-pick-search input")!.getAttribute("placeholder")).toBe(`Agent suchen … (${names.length})`);
    expect(table("callRecords").length).toBe(calls); // Gespräche bleiben erhalten
    // die Beschriftungen bleiben für Vorleser im Text, die Filter stehen in einer Fläche
    expect(Array.from(root.querySelectorAll(".gq-toolbar .gq-label")).map((node) => node.textContent)).toEqual(["Ergebnis"]); // Zeitraum und Kategorie seit v429 in der Leiste darüber – seit v466 auch Kampagne, Agent und (rechts daneben) die Suche
  }, 60_000);

  it("Lead-Kategorien → Felder: Aktionen als Symbole – bearbeiten öffnet das Feld, die Tonne löscht es", async () => {
    const root = await open("page=Lead-Kategorien&category=pv&tab=fields", 2200); await until(() => root.querySelectorAll(".lc-fields-table tbody tr").length > 0);
    const rows = () => Array.from(root.querySelectorAll<HTMLTableRowElement>(".lc-fields-table tbody tr")); const count = rows().length;
    const first = rows()[0]; const label = first.querySelector("strong")!.textContent!;
    expect(Array.from(first.querySelectorAll(".lc-field-actions button")).map((node) => node.getAttribute("aria-label"))).toEqual(["Nach oben", "Nach unten", `Feld „${label}“ bearbeiten`, `Feld „${label}“ löschen`]);
    expect(first.textContent).not.toContain("Antwortart:"); // steht in der eigenen Spalte
    await click(first.querySelector(`button[aria-label="Feld „${label}“ bearbeiten"]`), 400);
    expect(root.textContent).toContain("Feld bearbeiten"); expect((Array.from(root.querySelectorAll<HTMLInputElement>("input")).find((node) => node.value === label))).toBeTruthy();
    await click(rows()[count - 1].querySelector(".lc-field-delete"), 1200); await until(() => rows().length === count - 1); expect(rows().length).toBe(count - 1);
  }, 60_000);

  it("Bestellkarte: die Lieferkette steht in einer eigenen Zeile, die umbrechen darf; Automatisierung mit farbigem Kopf", async () => {
    const root = await open("page=Bestellungen", 2000);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => node.textContent?.includes("Kacheln")), 900); await until(() => root.querySelectorAll(".order-card").length > 0);
    const facts = root.querySelector(".order-card .order-card-facts")!; expect(Array.from(facts.querySelectorAll("dt")).map((node) => node.textContent)).toEqual(["Preis", "Wert", "Lieferkette"]);
    expect(facts.querySelector(".is-route dt")!.textContent).toBe("Lieferkette");
    cleanup(); const automation = await open("page=Automatisierung", 1400);
    expect(automation.querySelector(".content-area")!.classList.contains("ph-heads")).toBe(true); expect(automation.querySelector(".page-intro h1")!.textContent).toBe("Automatisierung");
  }, 60_000);
});
