import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { notDeliveredLabel, type NotDeliveredOverview } from "../../../../shared/not-delivered";

/**
 * Version 542 – „API Controlling“ (Wünsche vom 22.12., 15:10 und 15:14). Drei Reiter wie im Dashboard: API-Fehler · Nicht ausgeliefert · Fehlgeschlagene Gespräche –
 * überall mit dem Grund, warum es nicht rausgeht. Alle Namen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();

describe("Version 542 – API Controlling", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Menüpunkt „API Controlling“; oben drei Reiter wie im Dashboard – „API-Fehler“ zeigt die Seite wie bisher, die Reiter stehen in der Adresse", async () => {
    window.history.replaceState(null, "", "/?page=API-Fehler");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".ac-areas")) && Boolean(view.container.querySelector(".af-tiles .af-tile")));
    const nav = Array.from(view.container.querySelectorAll(".nav-item")).map((node) => clean(node.textContent)); expect(nav.some((text) => text.startsWith("API Controlling"))).toBe(true); expect(nav.some((text) => text.startsWith("API-Fehler"))).toBe(false);
    expect(clean(view.container.querySelector(".af h1")?.textContent)).toBe("API Controlling");
    const tabs = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".ac-areas [role=tab]"));
    expect(tabs.map((tab) => clean(tab.querySelector("span")?.textContent))).toEqual(["API-Fehler", "Nicht ausgeliefert", "Nachlieferung" /* v581: „Kontingent voll“ (v560) + „Tracking“ (v576) */, "Fehlgeschlagene Gespräche"]); // v568: Kästen mit Zahl, Name und Zeile darunter
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(Array.from(view.container.querySelectorAll(".af .page-intro button")).some((node) => clean(node.textContent) === "Absagen auswerten")).toBe(true); // die Knöpfe der Seite stehen weiter oben
    // die Zahl am Reiter „Nicht ausgeliefert“ ist die der Kachel unter „Leads“
    const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number };
    await until(() => clean(tabs[1].querySelector(".ac-area-count")?.textContent) === overview.ready.toLocaleString("de-DE"));
    expect(clean(tabs[1].querySelector(".ac-area-count")?.textContent)).toBe(overview.ready.toLocaleString("de-DE"));
    await act(async () => { fireEvent.click(tabs[3] /* v560: davor „Kontingent voll“ */); }); await settle(400);
    expect(window.location.search).toContain("reiter=gespraeche");
    await until(() => Boolean(view.container.querySelector(".ac-failed .ac-periods")));
    expect(clean(view.container.querySelector(".ac-failed h2")?.textContent)).toBe("Fehlgeschlagene Gespräche");
    expect(Array.from(view.container.querySelectorAll(".ac-periods button")).map((node) => clean(node.textContent))).toEqual(["Heute", "Gestern", "7 Tage", "30 Tage", "Gesamt"]);
    await act(async () => { fireEvent.click(Array.from(view.container.querySelectorAll<HTMLButtonElement>(".ac-areas [role=tab]"))[0]); }); await settle(300);
    expect(window.location.search).not.toContain("reiter=");
  }, 60_000);

  it("Nicht ausgeliefert: dieselben Leads wie die Kachel – bei jedem der Grund und was hilft; nach Grund filtern; „Jetzt ausliefern“ schickt einen los", async () => {
    const data = await callProcedure("leadops.notDeliveredLeads", undefined) as NotDeliveredOverview; const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number };
    expect(data.total).toBe(overview.ready); expect(data.total).toBeGreaterThan(0);
    for (const row of data.rows) { expect(row.reason.title.length).toBeGreaterThan(5); expect(row.reason.todo.length).toBeGreaterThan(5); }
    expect(data.rows.map((row) => row.approvedAt)).toEqual(data.rows.map((row) => row.approvedAt).slice().sort()); // die ältesten zuerst
    window.history.replaceState(null, "", "/?page=API-Fehler&reiter=nicht_ausgeliefert");
    const view = renderApp();
    await until(() => view.container.querySelectorAll(".ac-list .ac-row").length > 0);
    expect(Array.from(view.container.querySelectorAll(".ac-areas [role=tab]"))[1].getAttribute("aria-selected")).toBe("true");
    const rows = () => Array.from(view.container.querySelectorAll<HTMLElement>(".ac-list .ac-row"));
    expect(rows()).toHaveLength(Math.min(50, data.rows.length));
    const first = rows()[0]; const want = data.rows[0];
    expect(clean(first.querySelector(".ac-name")?.textContent)).toBe(want.name);
    expect(clean(first.querySelector(".ac-why")?.textContent)).toBe(`${notDeliveredLabel(want.reason.kind)}${want.reason.title}`);
    expect(clean(first.querySelector(".ac-todo")?.textContent)).toContain(want.reason.todo);
    expect(first.querySelector(".ac-name")?.getAttribute("href")).toBe(`/?page=Leads&lead=${encodeURIComponent(want.publicId)}`);
    // nach Grund filtern: die Kachel des Grundes zeigt nur diese
    const kind = data.rows[0].reason.kind; const amount = data.counts[kind] ?? 0;
    const tile = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".ac-kinds .ac-kind-tile")).find((node) => node.classList.contains(`is-${kind}`))!; expect(tile).toBeTruthy();
    expect(clean(tile.querySelector("strong")?.textContent)).toBe(amount.toLocaleString("de-DE"));
    await act(async () => { fireEvent.click(tile); }); await settle(200);
    expect(rows().length).toBe(Math.min(50, amount)); expect(rows().every((row) => row.classList.contains(`is-${kind}`))).toBe(true);
    // „Jetzt ausliefern“ für einen Lead, der nur freigegeben ist
    const plain = data.rows.find((row) => row.reason.kind === "nur_freigegeben");
    if (plain) {
      await act(async () => { fireEvent.click(tile); }); await settle(200); // wieder alle
      const row = rows().find((node) => clean(node.querySelector(".ac-name")?.textContent) === plain.name && clean(node.querySelector(".ac-meta")?.textContent).startsWith(plain.publicId))!; expect(row).toBeTruthy();
      await act(async () => { fireEvent.click(Array.from(row.querySelectorAll("button")).find((node) => clean(node.textContent) === "Jetzt ausliefern")!); }); await settle(800);
      await until(() => Boolean(view.container.querySelector(".af-results")));
      const after = await callProcedure("leadops.notDeliveredLeads", undefined) as NotDeliveredOverview; const ok = clean(view.container.querySelector(".af-results li b")?.textContent) === "Ausgeliefert";
      expect(after.rows.some((item) => item.publicId === plain.publicId)).toBe(!ok); // ausgeliefert → nicht mehr in der Liste; sonst steht der Grund oben
    }
  }, 60_000);
});
