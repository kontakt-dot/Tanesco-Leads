import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 504 – Wunsch vom 14.12. (Aroundhome-Absagen korrigieren, Bild: „geht nicht“): Unter „API-Fehler“ → „Angaben korrigieren“ standen nur die
 * Felder der Kategorie (bei Wärmepumpe nur „test“) – die Antworten vom Dialer (künftige Heizung, Neubau, Eigentümer) ließen sich nirgends ändern.
 * Jetzt stehen sie darunter als „Weitere Angaben des Leads“. Alle Namen und Werte sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 200) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 1500) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const until = async (check: () => boolean, max = 20_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").trim());
const button = (scope: ParentNode, label: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").trim() === label);
const rowOf = (root: ParentNode, name: string) => Array.from(root.querySelectorAll<HTMLElement>(".af-row")).find((row) => row.querySelector(".af-name")?.textContent === name);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const leadBy = (publicId: string) => table("leads").find((row) => row.publicId === publicId)!;
const notesOf = (publicId: string) => table("leadStatusEvents").filter((row) => row.leadId === leadBy(publicId).id).sort((a, b) => a.id - b.id).map((row) => String(row.note ?? ""));
const overviewNow = async () => await callProcedure("leadops.apiErrorOverview", { days: 30 }) as { problems: Array<{ publicId: string; name: string }> };

describe("Version 504 – Angaben vom Dialer korrigieren", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("unter den Feldern der Kategorie stehen die Antworten vom Dialer – ändern, nur speichern, im Lead-Log mit altem und neuem Wert", async () => {
    const publicId = (await overviewNow()).problems.find((problem) => problem.name === "Ilse Brenner")!.publicId;
    // so, wie OnDialer die Antworten schickt: ohne eigenes Feld der Kategorie, dazu Gesprächsdaten und Vermerke, die dort nie stehen dürfen
    const lead = leadBy(publicId); lead.metadata = { ...(lead.metadata ?? {}), pv_eigentuemer: "Nein", pv_selbst_behownt: false, wp_geplantes_heizsystem: "Holz/pallets", recording_url: "https://aufnahmen.example/probe.mp3", callScore: 81, apiErrorsDismissedAt: null, pv_wunsch_liste: ["Speicher", "Wallbox"] };
    const root = await open("page=API-Fehler", 2500); await until(() => Boolean(rowOf(root, "Ilse Brenner")));
    await click(button(rowOf(root, "Ilse Brenner")!, "Korrigieren"), 300); const form = () => root.querySelector<HTMLFormElement>("form.af-edit")!;
    await click(button(form(), "Felder der Kategorie „Photovoltaik“ und Angaben vom Dialer bearbeiten"), 600); await until(() => Boolean(form().querySelector(".af-edit-extra")));
    const extra = form().querySelector<HTMLElement>(".af-edit-extra")!;
    expect(extra.getAttribute("aria-label")).toBe("Weitere Angaben des Leads"); expect(extra.querySelector(".af-edit-sub")!.textContent).toContain("Weitere Angaben des Leads – zum Beispiel die Antworten vom Dialer.");
    const labels = texts(extra, ".af-field > span");
    expect(labels.slice(0, 2)).toEqual(["PV Eigentümer", "PV Selbst Behownt"]); // die eigene Sparte zuerst
    expect(labels).toContain("WP Geplantes Heizsystem");
    for (const never of ["Recording URL", "Call Score", "Api Errors Dismissed At", "PV Wunsch Liste"]) expect(labels).not.toContain(never); // Gesprächsdaten, Vermerke und Listen nie
    expect(extra.textContent).not.toContain("aufnahmen.example");
    const fieldOf = (label: string) => Array.from(extra.querySelectorAll<HTMLLabelElement>(".af-field")).find((node) => node.querySelector("span")?.textContent === label)!;
    const owner = fieldOf("PV Eigentümer").querySelector<HTMLSelectElement>("select")!; expect(Array.from(owner.options).map((item) => item.value)).toEqual(["Ja", "Nein"]); expect(owner.value).toBe("Nein");
    expect(fieldOf("PV Selbst Behownt").querySelector<HTMLSelectElement>("select")!.value).toBe("Nein"); // Ja/Nein auch als echter Wahrheitswert
    const heating = fieldOf("WP Geplantes Heizsystem").querySelector<HTMLInputElement>("input")!; expect(heating.value).toBe("Holz/pallets");
    await type(owner, "Ja"); await type(heating, "Wärmepumpe");
    // Der Beispiel-Lead hat dazu eine zu kurze Rufnummer – solange etwas rot markiert ist, speichert das Formular nicht
    await type(form().querySelector(".af-field.is-phone input"), "0151 23456789");
    await click(button(form(), "Nur speichern"), 1000);
    await until(() => (leadBy(publicId).metadata as Row).pv_eigentuemer === "Ja");
    expect(leadBy(publicId).metadata).toMatchObject({ pv_eigentuemer: "Ja", pv_selbst_behownt: false, wp_geplantes_heizsystem: "Wärmepumpe", recording_url: "https://aufnahmen.example/probe.mp3", pv_wunsch_liste: ["Speicher", "Wallbox"] });
    expect(notesOf(publicId).some((note) => note.startsWith("Von Hand korrigiert:") && note.includes("PV Eigentümer: „Nein“ → „Ja“ · WP Geplantes Heizsystem: „Holz/pallets“ → „Wärmepumpe“"))).toBe(true);
  }, 60_000);

  it("dieselbe Prüfung wie der Server: nur Angaben, die der Lead schon hat; Ja/Nein bleibt ein Wahrheitswert", async () => {
    const publicId = (await overviewNow()).problems.find((problem) => problem.name === "Ilse Brenner")!.publicId;
    const lead = leadBy(publicId); lead.metadata = { ...(lead.metadata ?? {}), wp_ist_neubau: true, recording_url: "https://aufnahmen.example/probe.mp3" };
    await expect(callProcedure("leadops.correctLead", { publicId, changes: { fields: { recording_url: "x" } } })).rejects.toThrow(/gehört nicht zur Kategorie/);
    await expect(callProcedure("leadops.correctLead", { publicId, changes: { fields: { wp_neu_erfunden: "x" } } })).rejects.toThrow(/gehört nicht zur Kategorie/);
    const result = await callProcedure("leadops.correctLead", { publicId, changes: { fields: { wp_ist_neubau: "Nein" } } }) as { changed: string[] };
    expect(result.changed).toEqual(["WP Neubau"]); expect((leadBy(publicId).metadata as Row).wp_ist_neubau).toBe(false);
    expect(notesOf(publicId)).toContain("Von Hand korrigiert: WP Neubau: „Ja“ → „Nein“");
    expect(await callProcedure("leadops.correctLead", { publicId, changes: { fields: { wp_ist_neubau: "Nein" } } })).toMatchObject({ changed: [] }); // nichts geändert
  });
});
