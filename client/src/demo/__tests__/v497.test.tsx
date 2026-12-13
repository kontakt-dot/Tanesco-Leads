import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { API_EXPORT_HEAD, API_EXPORT_TAIL } from "../../../../shared/api-error-export";
import { aroundhomeTemplateOptions } from "../../../../shared/aroundhome";

/**
 * Version 497 – Vorschau: Download auf „API-Fehler“ (Wunsch vom 13.12.: „ich will, dass ich hier die Absagen auch runterladen kann … den Lead
 * mit allen Infos, alle Antworten … als Excel oder CSV“). Alle Namen sind erfunden.
 *  • Über der Liste „Herunterladen“: so gefiltert wie die Liste – oder nur die ausgewählten Leads.
 *  • Im Fenster „Absagen auswerten“: „Absagen herunterladen“ – jede Absage im Zeitraum, je Lead und Käufer.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const textOf = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });

type Saved = { name: string; type: string; blob: Blob };
function catchDownloads(): Saved[] {
  const saved: Saved[] = []; const realCreate = document.createElement.bind(document);
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => { saved.push({ name: "", type: (blob as Blob).type, blob: blob as Blob }); return "blob:probe"; }); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => { const node = realCreate(tag, options); if (tag === "a") (node as HTMLAnchorElement).click = function clickLink(this: HTMLAnchorElement) { if (saved.length) saved[saved.length - 1].name = this.download; }; return node; }) as typeof document.createElement);
  return saved;
}
type Table = { columns: string[]; rows: string[][]; count: number };

describe("Version 497 – Download auf „API-Fehler“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Herunterladen“ über der Liste: Excel oder CSV, so gefiltert wie die Liste – oder nur die Auswahl", async () => {
    const saved = catchDownloads();
    const root = await open("page=API-Fehler", 3200); await until(() => root.querySelectorAll(".af-list > li").length > 0);
    const panel = root.querySelector('.af-panel[aria-label="Leads, die nicht rausgegangen sind"]')!; const shown = root.querySelectorAll(".af-list > li").length;
    const total = Number(clean(panel.querySelector(".af-head p")?.textContent).replace(/\./g, "").match(/^(\d+)/)?.[1]); expect(total).toBeGreaterThan(0);
    const button = panel.querySelector<HTMLButtonElement>(".af-head .af-download > button")!; expect(clean(button.textContent)).toBe("Herunterladen"); expect(button.disabled).toBe(false);
    await click(button, 300);
    expect(clean(panel.querySelector(".lt-export-menu p")?.textContent)).toBe(`Alle ${total} ${total === 1 ? "Lead" : "Leads"} der Liste – mit allen Angaben, Antworten, der Antwort des Empfängers und dem Verlauf`);
    expect(Array.from(panel.querySelectorAll(".lt-export-menu button b")).map((node) => node.textContent)).toEqual(["Excel", "CSV"]);
    await click(panel.querySelectorAll(".lt-export-menu button")[1], 1500); await until(() => saved.length > 0);
    expect(saved).toHaveLength(1); expect(saved[0].type).toContain("text/csv"); expect(saved[0].name).toMatch(/^API-Fehler \d{4}-\d{2}-\d{2}\.csv$/); expect(panel.querySelector(".lt-export-menu")).toBeNull();
    const lines = (await textOf(saved[0].blob)).replace(/^﻿/, "").split("\r\n");
    expect(lines[0].startsWith([...API_EXPORT_HEAD].join(";"))).toBe(true); expect(lines[0].endsWith([...API_EXPORT_TAIL].join(";"))).toBe(true);
    expect(lines).toHaveLength(total + 1); // jede Zeile der Liste – auch die, die erst mit „Weitere anzeigen“ kämen
    expect(shown).toBeLessThanOrEqual(total);
    // ein Lead angehakt → nur dieser
    await click(root.querySelector(".af-list > li input[type=checkbox]"), 300); await click(button, 300);
    expect(clean(panel.querySelector(".lt-export-menu p")?.textContent)).toBe("Der ausgewählte Lead – mit allen Angaben, Antworten, der Antwort des Empfängers und dem Verlauf");
    await click(panel.querySelectorAll(".lt-export-menu button")[0], 2500); await until(() => saved.length > 1);
    expect(saved).toHaveLength(2); expect(saved[1].type).toContain("spreadsheetml"); expect(saved[1].name).toMatch(/^API-Fehler \d{4}-\d{2}-\d{2}\.xlsx$/);
  }, 60_000);

  it("die Rechnung der Vorschau: je Lead der Fehler, alle Angaben, die Daten an den Empfänger – ohne Gespräch, Opt-in und Projekt-ID", async () => {
    const overview = await callProcedure("leadops.apiErrorOverview", { days: 30 }) as { problems: Array<{ publicId: string; title: string }>; refusals?: { buyers: Array<{ refused: number; duplicates: number; faults: number }> } };
    const table = await callProcedure("leadops.exportApiErrors", { scope: "probleme" }) as Table;
    expect(table.columns.slice(0, API_EXPORT_HEAD.length)).toEqual([...API_EXPORT_HEAD]); expect(table.columns.slice(-API_EXPORT_TAIL.length)).toEqual([...API_EXPORT_TAIL]);
    expect(table.rows.map((row) => row[0])).toEqual(overview.problems.map((problem) => problem.publicId)); expect(table.rows.map((row) => row[2])).toEqual(overview.problems.map((problem) => problem.title));
    expect(table.columns).toEqual(expect.arrayContaining(["Vorname", "Nachname", "E-Mail", "Telefon", "PLZ", "Ort", "Lieferant"]));
    for (const column of table.columns) expect(column).not.toMatch(/aufnahme|recording|transkript|abschrift|agent|opt[\s_-]?in/i);
    const picked = await callProcedure("leadops.exportApiErrors", { scope: "probleme", publicIds: [overview.problems[0].publicId] }) as Table;
    expect(picked.rows.map((row) => row[0])).toEqual([overview.problems[0].publicId]); expect(picked.count).toBe(1);
    // Absagen: so viele Zeilen, wie „Absagen auswerten“ Absagen, Dubletten und technische Fehler zählt – je Lead und Käufer einmal
    const refusals = await callProcedure("leadops.exportApiErrors", { scope: "absagen" }) as Table;
    const counted = (overview.refusals?.buyers ?? []).reduce((sum, buyer) => sum + buyer.refused + buyer.duplicates + buyer.faults, 0);
    expect(refusals.rows.length).toBe(counted); expect(refusals.rows.length).toBeGreaterThan(0);
    const art = refusals.columns.indexOf("Art"); for (const row of refusals.rows) expect(["Abgelehnt", "Dublette", "Technischer Fehler"]).toContain(row[art]);
    const secrets = (getStore().tables.deliveryEndpoints as Array<{ bodyTemplate?: string | null }>).map((row) => (aroundhomeTemplateOptions(row.bodyTemplate ?? null)?.partner_id ?? "").replace(/\D/g, "")).filter((value) => value.length >= 4);
    const everything = [...table.rows, ...refusals.rows].map((row) => row.join(" ")).join(" ");
    for (const secret of secrets) expect(everything).not.toMatch(new RegExp(`(^|\\D)${secret}(\\D|$)`));
    expect(everything).not.toMatch(/fxb_[A-Za-z0-9]/);
  }, 60_000);

  it("Fenster „Absagen auswerten“: „Absagen herunterladen“ – Excel oder CSV", async () => {
    const saved = catchDownloads();
    const root = await open("page=API-Fehler&fenster=absagen", 3200); await until(() => Boolean(root.querySelector(".af-window .af-rf-buyer")));
    const button = root.querySelector<HTMLButtonElement>(".af-window .af-head-actions .af-download > button")!; expect(clean(button.textContent)).toBe("Absagen herunterladen"); expect(button.disabled).toBe(false);
    expect(root.querySelector(".af-window .af-head-actions .af-window-close")).toBeTruthy(); // Schließen bleibt daneben
    await click(button, 300);
    expect(clean(root.querySelector(".af-window .lt-export-menu p")?.textContent)).toBe("Jede Absage in den letzten 30 Tagen – je Lead und Käufer, mit allen Angaben des Leads, der Antwort des Käufers und dem Verlauf");
    await click(root.querySelectorAll(".af-window .lt-export-menu button")[0], 2500); await until(() => saved.length > 0);
    expect(saved).toHaveLength(1); expect(saved[0].type).toContain("spreadsheetml"); expect(saved[0].name).toMatch(/^Absagen \d{4}-\d{2}-\d{2}\.xlsx$/);
  }, 60_000);
});
