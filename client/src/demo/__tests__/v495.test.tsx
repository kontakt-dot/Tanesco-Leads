import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 495 – Wünsche vom 11.12.:
 * - „Überall, wo wir den Zeitraum filtern können … zusätzlich … einen einzelnen Tag auswählen. Einfach im Kalender dann.“ → „Einzelner Tag …“
 * - „Beim Dashboard … ‚Eigener Zeitraum‘ … Ich will dann ‚Erstellt zwischen‘ haben, genau wie bei Leads.“
 * Alle Namen und Angaben sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const change = async (node: Element | null | undefined, value: string, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const pad = (value: number) => String(value).padStart(2, "0");
const dayInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = () => dayInput(new Date());
const daysAgo = (days: number) => dayInput(new Date(Date.now() - days * 86_400_000));
const weekday = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("de-DE", { weekday: "long" });

describe("Version 495 – „Einzelner Tag“ in jedem Zeitraum, „Erstellt zwischen“ statt „Eigener Zeitraum“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v495.1 Dashboard: „Einzelner Tag …“ öffnet ein Feld mit Kalender (heute vorbelegt), daneben der Wochentag – „Erstellt zwischen …“ statt „Eigener Zeitraum …“", async () => {
    const root = await open("page=Dashboard", 3000); await until(() => Boolean(root.querySelector('select[aria-label="Dashboard-Zeitraum"]')));
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Dashboard-Zeitraum"]')!;
    const own = Array.from(select.querySelectorAll("optgroup")).find((group) => group.label === "Selbst wählen")!;
    expect(Array.from(own.querySelectorAll("option")).map((option) => option.textContent)).toEqual(["Einzelner Tag …", "Erstellt zwischen …", "Erstellt ab …", "Erstellt vor …"]);
    expect(root.textContent).not.toContain("Eigener Zeitraum");
    await change(select, "day", 1500);
    const field = root.querySelector<HTMLInputElement>('.db-days[aria-label="Einzelner Tag"] input[aria-label="Dashboard: einzelner Tag"]')!;
    expect(field.type).toBe("date"); expect(field.value).toBe(today());
    expect(clean(root.querySelector(".db-filterbar .db-seg-period b")?.textContent)).toBe("Einzelner Tag");
    expect(clean(root.querySelector(".db-filterbar .db-range")?.textContent)).toBe(weekday(today()));
    await change(field, daysAgo(3), 1500);
    expect(clean(root.querySelector(".db-filterbar .db-range")?.textContent)).toBe(weekday(daysAgo(3)));
    await change(root.querySelector('.db-days[aria-label="Einzelner Tag"] input'), "", 900);
    expect(clean(root.querySelector(".db-filterbar .db-range.is-invalid")?.textContent)).toBe("Bitte Tag wählen");
  }, 60_000);

  it("v495.2 Leads: „Einzelner Tag …“ – ein Feld „Einzelner Tag“, die Liste zeigt nur die Leads dieses Tages", async () => {
    const root = await open("page=Leads", 3200); await until(() => root.querySelectorAll(".lt-row").length > 0);
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Zeitraum auswählen"]')!;
    expect(Array.from(select.options).map((option) => option.textContent).slice(-4)).toEqual(["Einzelner Tag …", "Erstellt zwischen …", "Erstellt ab …", "Erstellt vor …"]);
    await change(select, "day", 1500);
    const field = root.querySelector<HTMLInputElement>('.lt-custom input[aria-label="Einzelner Tag"]')!;
    expect(field.value).toBe(today()); expect(root.querySelectorAll('.lt-custom input[type="date"]')).toHaveLength(1);
    expect(clean(root.querySelector(".lt-custom-note")?.textContent)).toMatch(/^Nur die Leads vom /);
    await change(field, "2031-01-15", 1500); // ein Tag ohne Leads
    expect(root.querySelectorAll(".lt-row").length).toBe(0); expect(select.value).toBe("day");
  }, 60_000);

  it("v495.3 API-Fehler und Gespräche: „Einzelner Tag …“ mit einem Kalenderfeld", async () => {
    let root = await open("page=API-Fehler", 3200); await until(() => Boolean(root.querySelector('select[aria-label="Zeitraum auswählen"]')));
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Zeitraum auswählen"]')!;
    expect(Array.from(select.options).map((option) => option.textContent)).toContain("Einzelner Tag …");
    await change(select, "day", 1200);
    expect(root.querySelector<HTMLInputElement>('.af-custom input[aria-label="Einzelner Tag"]')!.value).toBe(today());
    cleanup(); root = await open("page=Gespräche", 3200); await until(() => Boolean(root.querySelector("select[aria-label='Gespräche-Zeitraum']")));
    await change(root.querySelector("select[aria-label='Gespräche-Zeitraum']"), "day", 1500);
    const field = root.querySelector<HTMLInputElement>("input[aria-label='Gespräche: einzelner Tag']")!; expect(field.value).toBe(today());
    await change(field, "2031-01-15", 1500);
    expect(root.querySelectorAll(".flux-table tbody tr.gq-call").length).toBe(0);
  }, 60_000);
});
