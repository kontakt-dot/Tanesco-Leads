import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { QUALITY_FORBIDDEN } from "../../../../shared/quality-role";
import { clock } from "../../../../shared/call-timeline";

/**
 * Version 544 – Wunsch vom 22.12., 17:52: Die Qualitätskontrolle sieht auch „Fehlgeschlagene“ und „Für später geplant“; der Fortschritt beim Anhören bleibt,
 * wenn sie kurz die Seite verlässt (weiter bei der Stelle, bis zu der schon angehört wurde). Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const forbidden = () => queryClient.getQueryCache().getAll().filter((query) => String((query.state.error as Error | null)?.message ?? "").includes(QUALITY_FORBIDDEN)).map((query) => JSON.stringify(query.queryKey));
async function asQuality() {
  const created = await call("leadops.createMember", { firstName: "Sophie", lastName: "Brandner", email: "sophie.brandner@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" });
  await call("auth.impersonate", { membershipId: created.membershipId });
}

describe("Version 544 – Qualitätskontrolle", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Qualitätskontrolle: „Für später geplant“ und „Fehlgeschlagene“ stehen bei den Smileys – sie sieht die Listen, aber nicht „Neu bewerten“/„Erledigt“ und nicht, was an welche Käufer ging", async () => {
    const failed = await call("leadops.failedCallsOverview", { period: "all" }); const planned = await call("leadops.plannedCallsList");
    await asQuality();
    window.history.replaceState(null, "", "/?page=Gespr%C3%A4che");
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".gq-planned-button")) && Boolean(view.container.querySelector(".gq-hub-button")));
    expect(clean(view.container.querySelector(".gq-planned-button")?.textContent)).toContain("Für später geplant");
    expect(clean(view.container.querySelector(".gq-planned-count")?.textContent)).toBe((planned.total as number).toLocaleString("de-DE"));
    await click(view.container.querySelector(".gq-planned-button"));
    await until(() => Boolean(view.container.querySelector("#gq-planned .gq-hub-head")));
    expect(view.container.querySelector("#gq-planned")).toBeTruthy();
    expect(view.container.querySelectorAll("#gq-planned .gq-planned-list li").length).toBe(Math.min(planned.calls.length, 50));
    await click(view.container.querySelector(".gq-hub-button"));
    await until(() => Boolean(view.container.querySelector("#gq-hub .gq-hub-block")));
    const hub = view.container.querySelector("#gq-hub") as HTMLElement;
    expect(Array.from(hub.querySelectorAll("h3")).map((node) => clean(node.textContent))).toEqual(["Fehlgeschlagene Gespräche"]); // „Freigegebene Gespräche“ (Käufer) nur für Inhaber und Admins
    expect(Array.from(hub.querySelectorAll("button")).some((node) => /neu bewerten|Erledigt|zurücknehmen/i.test(clean(node.textContent)))).toBe(false);
    if (failed.total > 0) expect(clean(hub.textContent)).toContain("Neu bewerten oder als erledigt markieren kann ein Admin.");
    expect(forbidden()).toEqual([]); // nichts Gesperrtes gefragt
  }, 60_000);

  it("Weiter anhören: bis 25 % gehört, Seite verlassen, zurück – der Abspieler steht bei 25 % („Weiter bei …“); „Von vorne“ springt auf 0:00", async () => {
    const list = await call("leadops.listCalls", { limit: 50 });
    const rows = (list.calls ?? list.rows ?? list) as Array<{ id: number; durationSeconds?: number | null }>;
    // ein Gespräch mit Aufnahme (sonst gibt es keinen Abspieler) – welches oben steht, hängt vom Tag ab (am 23.12. stand oben eines ohne Aufnahme; die Liste nennt die Aufnahme nicht)
    let target: { id: number } | undefined; let detail: any = null;
    for (const row of rows.filter((item) => (item.durationSeconds ?? 0) >= 60)) { const found = await call("leadops.getCall", { callId: row.id }); if (found.recordingUrl) { target = row; detail = found; break; } }
    expect(target).toBeTruthy(); if (!target) return; const length = Number(detail.durationSeconds || 120);
    const quarter = Math.round(length * 0.25);
    await call("leadops.reportCallListening", { callId: target.id, ranges: [[0, quarter]], duration: length }); // wie der Abspieler es meldet, bevor die Seite verlassen wird
    window.history.replaceState(null, "", `/?page=Gespr%C3%A4che&callId=${target.id}`);
    const view = renderApp();
    await until(() => Boolean(view.container.querySelector(".gq-resume")));
    const note = clean(view.container.querySelector(".gq-resume")?.textContent);
    expect(note).toContain(`Weiter bei ${clock(quarter)}`); expect(note).toContain("bis dorthin schon angehört"); expect(note).toContain("Von vorne");
    expect(clean(view.container.querySelector(".gq-clock b")?.textContent)).toBe(clock(quarter));
    await click(Array.from(view.container.querySelectorAll<HTMLButtonElement>(".gq-resume button")).find((node) => clean(node.textContent) === "Von vorne"), 300);
    expect(view.container.querySelector(".gq-resume")).toBeNull(); expect(clean(view.container.querySelector(".gq-clock b")?.textContent)).toBe("0:00");
  }, 60_000);
});
