import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { resetStore } from "../backend";

/**
 * Version 589 – Wochenstand aus dem Meeting zugeklappt (Wünsche vom 31.12.): 21:55 „Das soll aber auch mobil der Fall sein.“ – 21:57 „… ich meinte jetzt nicht die
 * Notiz, sondern generell der Wochenstand aus dem Meeting mit Around Home. Dieser ganze Bereich soll eingeklappt sein.“ Die Vorschau zeigt erfundene Meetings.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 100) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const weeks = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(".pr-week")).filter((node) => !node.classList.contains("is-loading"));
const heading = (node: HTMLElement) => clean(node.querySelector(".pr-week-head h4")?.textContent);
const toggleOf = (node: HTMLElement) => node.querySelector<HTMLButtonElement>(".pr-week-head h4 > button.pr-week-toggle")!;
const bodyOf = (node: HTMLElement) => node.querySelector<HTMLElement>(".pr-week-body")!;
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };

/** Jeder Wochenstand ist zu: nur die Überschrift, Werte und Knöpfe verborgen */
function expectAllClosed(root: ParentNode) {
  const all = weeks(root); expect(all.length).toBeGreaterThanOrEqual(2);
  expect(all.some((node) => /mit WattFox/.test(heading(node)))).toBe(true); expect(all.some((node) => /mit Aroundhome/.test(heading(node)))).toBe(true);
  for (const week of all) {
    const toggle = toggleOf(week); expect(toggle, heading(week)).toBeTruthy();
    expect(toggle.getAttribute("aria-expanded"), heading(week)).toBe("false"); expect(week.classList.contains("is-open")).toBe(false);
    expect(bodyOf(week).hidden, heading(week)).toBe(true); expect(toggle.getAttribute("aria-controls")).toBe(bodyOf(week).id);
    const actions = week.querySelector<HTMLElement>(".pr-week-actions"); if (actions) expect(actions.hidden, heading(week)).toBe(true);
  }
}

describe("Version 589 – Wochenstand aus dem Meeting zugeklappt", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("jeder Wochenstand (WattFox und Aroundhome) ist zu – nur die Überschrift mit dem Tag des Meetings; ein Klick klappt ihn auf und wieder zu, die anderen bleiben zu", async () => {
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => weeks(view.container).length >= 2 && weeks(view.container).every((node) => Boolean(node.querySelector(".pr-week-toggle"))) && weeks(view.container).some((node) => /mit WattFox/.test(heading(node))));
    expectAllClosed(view.container);
    const wattfox = weeks(view.container).find((node) => /mit WattFox/.test(heading(node)))!;
    expect(clean(toggleOf(wattfox).textContent)).toMatch(/^Wochenstand aus dem Meeting mit WattFox Meeting am .+ · KW \d+ · gestern$/);

    await act(async () => { fireEvent.click(toggleOf(wattfox)); }); await settle(100);
    expect(toggleOf(wattfox).getAttribute("aria-expanded")).toBe("true"); expect(wattfox.classList.contains("is-open")).toBe(true);
    expect(bodyOf(wattfox).hidden).toBe(false); expect(wattfox.querySelector<HTMLElement>(".pr-week-actions")!.hidden).toBe(false);
    expect(Array.from(wattfox.querySelectorAll(".pr-week-value > span")).map((node) => clean(node.textContent))).toEqual(["CPL Photovoltaik", "CPL Wärmepumpe", "Umsatz", "Dublettenquote automatisch"]);
    // die Notiz steht im aufgeklappten Wochenstand direkt da (bis Version 588 hatte sie einen eigenen Bereich zum Aufklappen)
    expect(wattfox.querySelector("details.pr-week-note-fold")).toBeNull(); expect(clean(wattfox.querySelector(".pr-week-note")?.textContent)).toContain("Notiz: Mehr Wärmepumpen-Leads gewünscht");
    expect(clean(wattfox.querySelector(".pr-week-history summary span")?.textContent)).toBe("Frühere Meetings");
    for (const week of weeks(view.container).filter((node) => node !== wattfox)) expect(toggleOf(week).getAttribute("aria-expanded"), heading(week)).toBe("false");

    await act(async () => { fireEvent.click(toggleOf(wattfox)); }); await settle(100);
    expect(toggleOf(wattfox).getAttribute("aria-expanded")).toBe("false"); expect(bodyOf(wattfox).hidden).toBe(true);
  }, 40_000);

  it("„Neuer Wochenstand“ im aufgeklappten Wochenstand von Aroundhome: das Formular steht da; „Abbrechen“ – der Wochenstand bleibt offen", async () => {
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => weeks(view.container).some((node) => /mit Aroundhome/.test(heading(node)) && Boolean(node.querySelector(".pr-week-toggle"))));
    const aroundhome = () => weeks(view.container).find((node) => /mit Aroundhome/.test(heading(node)))!;
    await act(async () => { fireEvent.click(toggleOf(aroundhome())); }); await settle(100);
    const button = (text: string) => Array.from(aroundhome().querySelectorAll("button")).find((node) => clean(node.textContent) === text) as HTMLButtonElement;
    await act(async () => { fireEvent.click(button("Neuer Wochenstand")); }); await settle(200);
    expect(aroundhome().querySelector(".pr-week-body .pr-week-form")).toBeTruthy(); expect(bodyOf(aroundhome()).hidden).toBe(false);
    expect(aroundhome().querySelector(".pr-week-actions")).toBeNull(); // während des Eintragens keine Knöpfe oben
    await act(async () => { fireEvent.click(button("Abbrechen")); }); await settle(100);
    expect(aroundhome().querySelector(".pr-week-form")).toBeNull(); expect(toggleOf(aroundhome()).getAttribute("aria-expanded")).toBe("true"); expect(bodyOf(aroundhome()).hidden).toBe(false);
  }, 40_000);

  it("am Handy genauso: zu, bis man auf die Überschrift tippt", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Statistik&period=last_30"); const view = renderApp();
    await until(() => weeks(view.container).length >= 2 && weeks(view.container).every((node) => Boolean(node.querySelector(".pr-week-toggle"))) && weeks(view.container).some((node) => /mit Aroundhome/.test(heading(node))));
    expectAllClosed(view.container);
    const aroundhome = weeks(view.container).find((node) => /mit Aroundhome/.test(heading(node)))!;
    await act(async () => { fireEvent.click(toggleOf(aroundhome)); }); await settle(100);
    expect(toggleOf(aroundhome).getAttribute("aria-expanded")).toBe("true"); expect(bodyOf(aroundhome).hidden).toBe(false);
    expect(clean(aroundhome.querySelector(".pr-week-note")?.textContent)).toContain("Notiz:");
  }, 40_000);
});
