import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { DELIVERY_REPORT_MENU_NOTE } from "../../../../shared/delivery-report";

/**
 * Version 563 – Lieferbericht zum Herunterladen. Wunsch vom 26.12., 16:05: „Lieferbericht download – Excel/CSV, Kunde, Leads, wann, Gebiete, Geld, KPIs, Kategorie,
 * Auslieferzeit“; 16:08: „A – Angekommen“. Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const textOf = (blob: Blob) => new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
const bytesOf = (blob: Blob) => new Promise<ArrayBuffer>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.readAsArrayBuffer(blob); });
type Saved = { name: string; type: string; blob: Blob };
function catchDownloads(): Saved[] {
  const saved: Saved[] = []; const realCreate = document.createElement.bind(document);
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => { saved.push({ name: "", type: (blob as Blob).type, blob: blob as Blob }); return "blob:probe"; }); vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => { const node = realCreate(tag, options); if (tag === "a") (node as HTMLAnchorElement).click = function clickLink(this: HTMLAnchorElement) { if (saved.length) saved[saved.length - 1].name = this.download; }; return node; }) as typeof document.createElement);
  return saved;
}
const euroNumber = (text: string) => Number(clean(text).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));

describe("Version 563 – Lieferbericht", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Knopf „Lieferbericht“ über der Auslieferungsverteilung: CSV = alle angekommenen Leads; Excel = „Übersicht“ (je Kunde, „Gesamt“ = Gesamtumsatz) und „Leads“", async () => {
    const saved = catchDownloads();
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = mount();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot .db-cash.is-total")) && Boolean(root.querySelector("#dashboard-bestellverteilung .db-orders-actions .lt-export > button")));
    const section = root.querySelector<HTMLElement>("#dashboard-bestellverteilung")!;
    const button = section.querySelector<HTMLButtonElement>(".db-orders-actions .lt-export > button")!; expect(clean(button.textContent)).toBe("Lieferbericht"); expect(button.disabled).toBe(false);
    const delivered = ((await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })) as { totals: { accepted: number } }).totals.accepted; expect(delivered).toBeGreaterThan(0); // „Ausgeliefert“ in „Gesamt“
    await act(async () => { fireEvent.click(button); }); await settle(200);
    expect(clean(section.querySelector(".lt-export-menu p")?.textContent)).toBe(DELIVERY_REPORT_MENU_NOTE);
    expect(Array.from(section.querySelectorAll(".lt-export-menu button b")).map((node) => node.textContent)).toEqual(["Excel", "CSV"]);
    // CSV: je angekommenem Lead eine Zeile
    await act(async () => { fireEvent.click(section.querySelectorAll(".lt-export-menu button")[1]); }); await until(() => saved.length > 0);
    expect(saved[0].type).toContain("text/csv"); expect(saved[0].name).toMatch(/^Lieferbericht( bis \d{4}-\d{2}-\d{2}| gesamt| \d{4}-\d{2}-\d{2} bis \d{4}-\d{2}-\d{2})\.csv$/);
    const lines = (await textOf(saved[0].blob)).replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("Geliefert am;Lead-Nummer;Name;Kunde;Art;Auslieferung;Kategorie;Lieferant;PLZ;Ort;Gebiet;Preis (€);Ergebnis;Auslieferzeit;Lead angelegt");
    expect(lines).toHaveLength(delivered + 1);
    expect(lines.slice(1).every((line) => !/@|\+49/.test(line))).toBe(true); // keine E-Mail, kein Telefon
    // Excel: zwei Blätter
    await act(async () => { fireEvent.click(button); }); await settle(200);
    await act(async () => { fireEvent.click(section.querySelectorAll(".lt-export-menu button")[0]); }); await until(() => saved.length > 1, 120);
    expect(saved[1].type).toContain("spreadsheetml"); expect(saved[1].name).toMatch(/\.xlsx$/);
    const XLSX = await import("xlsx"); const book = XLSX.read(new Uint8Array(await bytesOf(saved[1].blob)), { type: "array", cellNF: true });
    expect(book.SheetNames).toEqual(["Übersicht", "Leads"]);
    const overview = XLSX.utils.sheet_to_json<Array<string | number>>(book.Sheets["Übersicht"], { header: 1, raw: true });
    expect(overview[0].slice(0, 3)).toEqual(["Kunde", "Art", "Leads angekommen"]);
    const total = overview[overview.length - 1]; expect(total[0]).toBe("Gesamt"); expect(total[2]).toBe(delivered);
    const umsatz = overview[0].indexOf("Umsatz (€)"); const top = Array.from(root.querySelectorAll<HTMLElement>(".db-stat")).find((node) => clean(node.querySelector(".db-stat-label")?.textContent).startsWith("Gesamtumsatz"))!;
    expect(total[umsatz]).toBe(euroNumber(top.querySelector("strong")?.textContent ?? "")); // „Gesamt“ = Gesamtumsatz oben
    const cell = book.Sheets["Übersicht"][XLSX.utils.encode_cell({ r: overview.length - 1, c: umsatz })]; expect(cell.t).toBe("n"); expect(String(cell.z)).toContain("€");
    const leadsSheet = XLSX.utils.sheet_to_json<Array<string | number>>(book.Sheets["Leads"], { header: 1, raw: true }); expect(leadsSheet).toHaveLength(delivered + 1);
    expect(leadsSheet.slice(1).every((row) => typeof row[8] === "string" || row[8] === undefined)).toBe(true); // PLZ bleibt Text (auch mit 0 vorn)
  }, 90_000);
});
