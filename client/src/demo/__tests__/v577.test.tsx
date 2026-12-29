import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 577 – Bild vom 29.12., 15:42: „ich will das hier als Liste haben, wo ich alle Leads so sehe wie die bei Freigegeben etc. – die Fehlgeschlagenen
 * genau so anzeigen“. Der Knopf „Fehlgeschlagene Gespräche“ filtert die Liste wie ein Smiley: darunter die fehlgeschlagenen Gespräche in derselben Tabelle,
 * darüber die Übersicht ohne die kleine Liste der offenen. Alle Namen sind erfundene der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
/** die Zeile über der Liste („Die Liste zeigt nur …“) – nicht die Zeile in der Übersicht */
const listLine = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(".gq-result-line")).find((node) => !node.closest(".gq-hub") && clean(node.textContent).startsWith("Die Liste zeigt nur")) ?? null;
/** die neuesten Gespräche von heute: drei fehlgeschlagen, eins fehlgeschlagen und als erledigt markiert */
function prepare(): { failed: Row[]; done: Row } {
  const calls = (getStore().tables as unknown as Record<string, Row[]>).callRecords; const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = calls.filter((row) => new Date(row.startedAt ?? row.createdAt).getTime() >= start.getTime()).sort((a, b) => b.id - a.id).slice(0, 4);
  expect(today.length, "vier Gespräche von heute").toBe(4);
  for (const row of today) Object.assign(row, { status: "fehlgeschlagen", error: "Aufzeichnung konnte nicht geladen werden (HTTP 404).", decision: "offen", score: null, failedDoneAt: null });
  today[3].failedDoneAt = new Date();
  return { failed: today.slice(0, 3), done: today[3] };
}

describe("Version 577 – fehlgeschlagene Gespräche als Liste wie bei „Freigegeben“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Knopf „Fehlgeschlagene Gespräche“: die Liste zeigt nur die fehlgeschlagenen – dieselbe Tabelle wie bei den Smileys; darüber die Übersicht; noch ein Klick zeigt wieder alle", async () => {
    await callProcedure("auth.me", undefined);
    const { failed, done } = prepare();
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-hub-button")) && root.querySelectorAll("tr.gq-call").length > 4);
    const all = root.querySelectorAll("tr.gq-call").length; expect(all).toBeGreaterThan(4);
    const button = () => root.querySelector<HTMLButtonElement>(".gq-hub-button")!;
    expect(button().getAttribute("aria-pressed")).toBe("false");
    await click(button(), 900); await until(() => root.querySelectorAll("tr.gq-call").length === 3);
    // an wie ein Smiley – die anderen blass
    expect(button().classList.contains("is-on")).toBe(true); expect(button().getAttribute("aria-pressed")).toBe("true"); expect(button().getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".gq-tally")?.classList.contains("has-filter")).toBe(true);
    // die Liste: dieselben Spalten, die drei offenen fehlgeschlagenen – das erledigte nicht
    expect(Array.from(root.querySelectorAll(".gq-table thead th")).map((node) => clean(node.textContent)).filter(Boolean)).toEqual(expect.arrayContaining(["Uhrzeit", "Gespräch", "Agent, Kampagne", "Ergebnis"]));
    const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>("tr.gq-call"));
    for (const row of rows) { expect(clean(row.querySelector(".gq-failed-tag")?.textContent)).toBe("Fehlgeschlagen"); expect(clean(row.querySelector(".gq-summary")?.textContent)).toBe("Aufzeichnung konnte nicht geladen werden (HTTP 404)."); }
    expect(clean(listLine(root)?.querySelector("span")?.textContent)).toBe("Die Liste zeigt nur fehlgeschlagene Gespräche – 3 Gespräche. Als erledigt markierte stehen nicht dabei."); expect(clean(listLine(root)?.querySelector(".gq-link")?.textContent)).toBe("Alle zeigen");
    // die Übersicht darüber: Grund, Hinweis auf die Liste – keine kleine Liste der offenen, die erledigten weiter klein
    await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-below")));
    expect(root.querySelector(".gq-hub .gq-failed-kinds .fc-list")).toBeNull();
    expect(clean(root.querySelector(".gq-hub .gq-failed-below")?.textContent)).toBe("Die 3 Gespräche stehen unten in der Liste – wie bei „Freigegeben“. Ein Klick öffnet eins.");
    await until(() => Boolean(root.querySelector(".gq-hub .gq-failed-done .fc-list")));
    expect(clean(root.querySelector(".gq-hub .gq-failed-done .fc-list-head")?.textContent)).toBe("Welches:");
    // ein Klick auf eine Zeile öffnet das Gespräch
    const ids = failed.map((row) => String(row.id));
    await click(rows[0], 1200); expect(ids).toContain(new URLSearchParams(window.location.search).get("callId")); expect(new URLSearchParams(window.location.search).get("callId")).not.toBe(String(done.id));
  }, 60_000);

  it("noch ein Klick hebt den Filter auf und schließt die Übersicht; ein anderer Smiley schließt sie auch", async () => {
    await callProcedure("auth.me", undefined);
    prepare();
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-hub-button")) && root.querySelectorAll("tr.gq-call").length > 4);
    const all = root.querySelectorAll("tr.gq-call").length;
    const button = () => root.querySelector<HTMLButtonElement>(".gq-hub-button")!;
    await click(button(), 900); await until(() => root.querySelectorAll("tr.gq-call").length === 3);
    await click(button(), 900); await until(() => root.querySelectorAll("tr.gq-call").length === all);
    expect(root.querySelector(".gq-hub")).toBeNull(); expect(button().classList.contains("is-on")).toBe(false); expect(root.querySelector(".gq-tally")?.classList.contains("has-filter")).toBe(false);
    // an – dann „Zur Prüfung“: Filter „Zur Prüfung“, die Übersicht der fehlgeschlagenen zu
    await click(button(), 900); await until(() => Boolean(root.querySelector(".gq-hub")));
    const review = Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-tally-item")).find((node) => clean(node.querySelector("b")?.textContent) === "Zur Prüfung")!;
    await click(review, 900); await until(() => !root.querySelector(".gq-hub"));
    expect(review.classList.contains("is-on")).toBe(true); expect(button().classList.contains("is-on")).toBe(false);
    expect(clean(listLine(root)?.textContent)).toMatch(/^Die Liste zeigt nur Gespräche mit dem Ergebnis „Zur Prüfung“/);
    // „Alle zeigen“ in der Zeile über der Liste
    await click(button(), 900); await until(() => root.querySelectorAll("tr.gq-call").length === 3);
    await click(listLine(root)?.querySelector(".gq-link"), 900); await until(() => root.querySelectorAll("tr.gq-call").length === all);
    expect(root.querySelector(".gq-hub")).toBeNull();
  }, 60_000);

  it("ohne fehlgeschlagene: „Keine fehlgeschlagenen Gespräche“", async () => {
    await callProcedure("auth.me", undefined);
    for (const row of (getStore().tables as unknown as Record<string, Row[]>).callRecords) if (row.status === "fehlgeschlagen") row.failedDoneAt = new Date();
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const root = mount().container; await until(() => Boolean(root.querySelector(".gq-hub-button")) && root.querySelectorAll("tr.gq-call").length > 0);
    await click(root.querySelector(".gq-hub-button"), 900); await until(() => !root.querySelector("tr.gq-call"));
    expect(clean(root.querySelector(".gq-empty")?.textContent)).toMatch(/^Keine fehlgeschlagenen Gespräche/);
  }, 60_000);
});
