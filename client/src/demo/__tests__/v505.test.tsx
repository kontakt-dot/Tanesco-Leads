import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 505 – Wunsch vom 14.12., 11:11: „ich will, dass die Korrektur direkt dabei steht“. Auf „API-Fehler“ steht bei jedem Lead, was zu ändern
 * oder zu prüfen ist; „Korrektur übernehmen“ trägt die Vorschläge ins Formular ein. Alle Namen und Werte sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 1500) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const until = async (check: () => boolean, max = 20_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim());
const button = (scope: ParentNode, label: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").trim() === label);
const rowOf = (root: ParentNode, name: string) => Array.from(root.querySelectorAll<HTMLElement>(".af-row")).find((row) => row.querySelector(".af-name")?.textContent === name);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const leadByName = (first: string, last: string) => table("leads").find((row) => row.firstName === first && row.lastName === last)!;
const notesOf = (lead: Row) => table("leadStatusEvents").filter((row) => row.leadId === lead.id).map((row) => String(row.note ?? ""));

describe("Version 505 – Korrektur direkt beim Lead", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Wärmepumpen-Lead, von Aroundhome abgelehnt: Vorschläge stehen in der Zeile, „Korrektur übernehmen“ trägt sie ein, gespeichert wird von Hand", async () => {
    // so, wie es am 14.12. aussah: „Neubau: Ja“ trotz Gasheizung, künftige Heizung „Holz/Pellets“, Absage „no partner due to response criteria“
    const lead = leadByName("Karin", "Wolff");
    lead.metadata = { ...(lead.metadata ?? {}), wp_ist_neubau: "Ja", wp_aktuelle_heizsystem: "Erdgas", wp_geplantes_heizsystem: "Holz/Pellets", wp_bevorzugte_waermepumpe: "Luftwärmepumpe", wp_ist_eigentuemer: "Ja" };
    Object.assign(table("integrationEvents").find((row) => row.leadId === lead.id)!, { responseStatus: 422, responseBody: '{"code":4,"error":"no partner due to response criteria"}' });
    const root = await open("page=API-Fehler", 2500); await until(() => Boolean(rowOf(root, "Karin Wolff")?.querySelector(".af-fix")));
    const row = rowOf(root, "Karin Wolff")!;
    expect(texts(row, ".af-fix-head")).toEqual(["Korrektur"]);
    expect(texts(row, ".af-fix-what")).toEqual(["WP Neubau Ja → Nein", "WP Geplantes Heizsystem Holz/Pellets → Wärmepumpe"]);
    expect(texts(row, ".af-fix-why")[0]).toBe("Im Haus ist schon eine Heizung („Erdgas“) – ein Neubau hat noch keine. Mit „Ja“ geht der Lead als Neubau raus.");
    expect(texts(row, ".af-fix-why")[1]).toContain("(gewünscht: „Luftwärmepumpe“)");
    // vorn steht „Korrektur übernehmen“ – „Korrigieren“ öffnet das Formular ohne Vorschläge
    expect(row.querySelector(".af-actions button")!.textContent!.trim()).toBe("Korrektur übernehmen");
    await click(button(row, "Korrektur übernehmen"), 600);
    const form = () => row.querySelector<HTMLFormElement>("form.af-edit")!;
    const group = form().querySelector<HTMLElement>(".af-edit-fix")!;
    expect(group.getAttribute("aria-label")).toBe("Vorgeschlagene Korrektur"); expect(group.querySelector(".af-edit-sub")!.textContent).toContain("schon eingetragen. Bitte prüfen und speichern.");
    const fieldOf = (label: string) => Array.from(group.querySelectorAll<HTMLLabelElement>(".af-field")).find((node) => node.querySelector("span")?.textContent === label)!;
    expect(fieldOf("WP Neubau").querySelector("select")!.value).toBe("Nein"); expect(fieldOf("WP Neubau").querySelector("small")!.textContent).toBe("Vorher: „Ja“");
    expect(fieldOf("WP Geplantes Heizsystem").querySelector("input")!.value).toBe("Wärmepumpe");
    expect((lead.metadata as Row).wp_ist_neubau).toBe("Ja"); // noch nichts gespeichert
    await click(button(form(), "Nur speichern"), 1000);
    await until(() => (lead.metadata as Row).wp_ist_neubau === "Nein");
    expect(lead.metadata).toMatchObject({ wp_ist_neubau: "Nein", wp_geplantes_heizsystem: "Wärmepumpe", wp_aktuelle_heizsystem: "Erdgas", wp_ist_eigentuemer: "Ja" });
    expect(notesOf(lead).some((note) => note.includes("WP Neubau: „Ja“ → „Nein“ · WP Geplantes Heizsystem: „Holz/Pellets“ → „Wärmepumpe“"))).toBe(true);
    // danach gibt es nichts mehr zu korrigieren
    const after = await callProcedure("leadops.apiErrorOverview", { days: 30 }) as { problems: Array<{ name: string; fixes?: unknown[] }> };
    expect(after.problems.find((problem) => problem.name === "Karin Wolff")?.fixes ?? []).toEqual([]);
  }, 60_000);

  it("Eigentümer „Nein“: nur „erst prüfen“ – kein Wert zum Übernehmen; vertippter Anbieter der E-Mail: neben dem Knopf der Lieferkette", async () => {
    const ilse = leadByName("Ilse", "Brenner"); ilse.metadata = { ...(ilse.metadata ?? {}), pv_ist_eigentuemer: "Nein" };
    const sophie = leadByName("Sophie", "Arndt"); sophie.email = "sophie.arndt@gmai.com";
    const root = await open("page=API-Fehler", 2500); await until(() => Boolean(rowOf(root, "Ilse Brenner")?.querySelector(".af-fix")) && Boolean(rowOf(root, "Sophie Arndt")?.querySelector(".af-fix")));
    const owner = rowOf(root, "Ilse Brenner")!;
    expect(texts(owner, ".af-fix li.is-pruefen .af-fix-what")).toEqual(["PV Eigentümer Nein – erst prüfen"]);
    expect(button(owner, "Korrektur übernehmen")).toBeUndefined();
    await click(button(owner, "Korrigieren"), 600);
    const ownerField = owner.querySelector<HTMLElement>("form.af-edit .af-edit-fix .af-field.is-pruefen")!;
    expect(ownerField.querySelector("select")!.value).toBe("Nein"); expect(ownerField.querySelector("small")!.textContent).toBe("Nur ändern, wenn du es im Gespräch gehört hast.");
    const mail = rowOf(root, "Sophie Arndt")!;
    expect(texts(mail, ".af-fix-what")).toEqual(["E-Mail-Adresse sophie.arndt@gmai.com → sophie.arndt@gmail.com"]);
    expect(mail.querySelector(".af-actions a.af-button")?.textContent).toContain("Auslieferung öffnen"); // Kein Abnehmer: die Lieferkette bleibt vorn
    await click(button(mail, "Korrektur übernehmen"), 600);
    const email = mail.querySelector<HTMLInputElement>("form.af-edit .af-field.is-email input")!; expect(email.value).toBe("sophie.arndt@gmail.com");
    expect(mail.querySelector("form.af-edit .af-edit-fix")).toBeNull(); // nur die E-Mail – sie steht oben bei den Kontaktdaten
  }, 60_000);
});
