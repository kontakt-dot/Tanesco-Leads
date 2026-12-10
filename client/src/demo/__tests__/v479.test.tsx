import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";
import { berlinDayOf } from "../../../../shared/call-training";
import { berlinDayStart, shiftDay } from "../../../../shared/call-period";

/**
 * Version 479 – Vorschau: Einarbeitung zählen (Wunsch vom 10.12.: „Ich hab einmal den Einarbeitungsmodus ein- und ausgeschaltet – jetzt fängt er
 * wieder an, von vorne zu zählen … ich will alles sehen, was abgehört wurde seit dieser Woche“). Zeitraum über der Team-Tabelle, Beginn
 * selbst einstellen, Aus- und Einschalten behält den Beginn. Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(250); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string) => Array.from(root.querySelectorAll(selector)).find((node) => clean(node.textContent) === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const owner = () => table("users")[0];
const rowOf = (root: ParentNode, name: string) => Array.from(root.querySelectorAll(".tr-team tbody tr")).find((row) => clean(row.querySelector("th")?.textContent).startsWith(name));

describe("Version 479 – Einarbeitung zählen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Team-Tabelle: Heute · Gestern · Diese Woche · Dieser Monat · Seit Beginn – „Diese Woche“ zeigt alles ab Montag, auch vor dem Wiedereinschalten; die Wahl bleibt gemerkt", async () => {
    // Einarbeitung gerade wieder eingeschaltet („seit“ = jetzt) – angehört wurde schon vorher in dieser Woche
    config().trainingMode = true; config().trainingSince = new Date();
    const today = berlinDayOf(new Date()); const monday = shiftDay(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    const earlier = new Date(Math.max(berlinDayStart(monday).getTime() + 60_000, Date.now() - 5 * 60_000)); // in dieser Woche, vor dem Einschalten
    const heardOf = async (input: Row) => (await callProcedure("leadops.callTraining", input) as { team: Array<{ userId: number; heard: number }> }).team.find((row) => row.userId === owner().id)?.heard ?? 0;
    const weekBefore = await heardOf({ teamPeriod: "woche" }); const startBefore = await heardOf({});
    for (let index = 0; index < 3; index += 1) insert(getStore(), "callListens", { tenantId: table("tenants")[0].id, callId: 9_479_000 + index, userId: owner().id, ranges: [[0, 60]], heardSeconds: 60, durationSeconds: 60, heardAt: earlier });
    const inWeek = await heardOf({ teamPeriod: "woche" }); expect(inWeek).toBe(weekBefore + 3);
    expect(await heardOf({})).toBe(startBefore); // seit dem Wiedereinschalten: die drei von vorhin zählen nicht

    let root = await open("page=Gespräche", 3200); await until(() => Boolean(root.querySelector(".tr-team-periods")));
    const periods = root.querySelector(".tr-team-periods")!;
    expect(Array.from(periods.querySelectorAll("button")).map((node) => clean(node.textContent))).toEqual(["Heute", "Gestern", "Diese Woche", "Dieser Monat", "Seit Beginn"]);
    expect(byText(periods, "button", "Seit Beginn")!.getAttribute("aria-pressed")).toBe("true");
    expect(clean(root.querySelector(".tr-team h3")?.textContent)).toBe("Team seit Beginn der Einarbeitung");
    await click(byText(periods, "button", "Diese Woche"), 900);
    await until(() => clean(root.querySelector(".tr-team h3")?.textContent) === "Team diese Woche");
    expect(clean(rowOf(root, owner().name ?? "")?.querySelectorAll("td")[0]?.textContent)).toBe(String(inWeek));
    expect(window.localStorage.getItem("tanesco.einarbeitung.team-zeitraum")).toBe("woche");
    // neu geladen: die Wahl bleibt
    cleanup(); root = await open("page=Gespräche", 3200); await until(() => Boolean(root.querySelector(".tr-team-periods")));
    expect(byText(root.querySelector(".tr-team-periods")!, "button", "Diese Woche")!.getAttribute("aria-pressed")).toBe("true");
    // ein Zeitraum ohne Einträge: die Tabelle verschwindet nicht, der Zeitraum lässt sich weiter wechseln
    for (const row of table("callListens")) row.heardAt = row.heardAt ? new Date(Date.now() - 400 * 86_400_000) : row.heardAt;
    await click(byText(root.querySelector(".tr-team-periods")!, "button", "Gestern"), 900);
    await until(() => clean(root.querySelector(".tr-team h3")?.textContent) === "Team gestern");
    if (!root.querySelector(".tr-team tbody tr")) expect(clean(root.querySelector(".tr-team-empty")?.textContent)).toBe("In diesem Zeitraum hat niemand ein Gespräch ganz angehört oder entschieden.");
    expect(root.querySelector(".tr-team-periods")).toBeTruthy();
  }, 90_000);

  it("Beginn einstellen: ein früherer Tag gilt ab 0 Uhr; Aus- und wieder Einschalten behält ihn; „Ab jetzt neu beginnen“ beginnt neu", async () => {
    const start = new Date(); config().trainingMode = true; config().trainingSince = start;
    const today = berlinDayOf(start); const earlier = shiftDay(today, -3);
    let root = await open("page=Gespräche&view=Einstellungen", 3000);
    const box = root.querySelector('[aria-label="Beginn der Einarbeitung"]')!; expect(box).toBeTruthy();
    const field = box.querySelector<HTMLInputElement>('input[type="date"]')!; expect(field.value).toBe(today); expect(field.max).toBe(today);
    expect(clean(box.querySelector(".gs-start-hint")?.textContent)).toContain("Läuft seit");
    await type(field, earlier);
    expect(clean(box.querySelector(".gs-start-hint")?.textContent)).toContain(", 0 Uhr: Das Team („Seit Beginn“) zählt ab dann");
    await click(byText(root, "button", "Änderungen speichern"), 1200);
    expect(new Date(config().trainingSince).getTime()).toBe(berlinDayStart(earlier).getTime());
    // aus und wieder an: Der Beginn bleibt (bis v478: aus = gelöscht, wieder an = ab jetzt)
    const kept = new Date(config().trainingSince).getTime();
    const settings = await callProcedure("leadops.getCallQaSettings", undefined) as Row;
    await callProcedure("leadops.saveCallQaSettings", { ...settings, instructions: settings.instructions ?? "", trainingMode: false });
    expect(new Date(config().trainingSince).getTime()).toBe(kept);
    await callProcedure("leadops.saveCallQaSettings", { ...settings, instructions: settings.instructions ?? "", trainingMode: true });
    expect(new Date(config().trainingSince).getTime()).toBe(kept);
    // „Ab jetzt neu beginnen“
    cleanup(); root = await open("page=Gespräche&view=Einstellungen", 3000);
    const again = root.querySelector('[aria-label="Beginn der Einarbeitung"]')!;
    await click(byText(again, "button", "Ab jetzt neu beginnen"), 300);
    expect(byText(again, "button", "Ab jetzt neu beginnen")!.getAttribute("aria-pressed")).toBe("true");
    expect(clean(again.querySelector(".gs-start-hint")?.textContent)).toContain("Beim Speichern beginnt die Einarbeitung neu");
    const before = Date.now();
    await click(byText(root, "button", "Änderungen speichern"), 1200);
    expect(new Date(config().trainingSince).getTime()).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    // ein Tag in der Zukunft geht nicht
    const fresh = await callProcedure("leadops.getCallQaSettings", undefined) as Row;
    await expect(callProcedure("leadops.saveCallQaSettings", { ...fresh, instructions: fresh.instructions ?? "", trainingMode: true, trainingStartDay: shiftDay(today, 2) })).rejects.toThrow("Der Beginn der Einarbeitung kann nicht in der Zukunft liegen.");
  }, 90_000);
});
