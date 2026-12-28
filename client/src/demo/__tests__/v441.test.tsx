import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 441 – Wünsche vom 04.12.: „Der Automatisierungsbuilder funktioniert nicht“ (→ „Die Regel greift nicht“) und bei den Gesprächen die Entscheidung
 * direkt unter der Memo des Agenten, der Zeitpunkt der Entscheidung und „Freigabe planen“. Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const type = async (input: HTMLInputElement | HTMLSelectElement | null, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); };

describe("Version 441 – Regel greift, Memo, Freigabe planen", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Automatisierungsbuilder: ohne Kategorie kein Anlegen (Hinweis), nennt der Satz genau eine, ist sie vorausgewählt", async () => {
    const root = await open("page=Automatisierung", 2500);
    await click(buttonWith(root, "Automatisierungsbuilder"), 700);
    const text = root.querySelector(".automation-builder-form textarea") as HTMLTextAreaElement; const create = buttonWith(root, "Automatisierung automatisch erstellen")!;
    await type(text as never, "Alle Leads über 140 kg an Aroundhome, sonst an Wattfox"); await settle(300);
    expect(create.disabled).toBe(true); expect(clean(root.querySelector(".ab-need")?.textContent)).toBe("Für welche Leads? Bitte die Ausgangs-Kategorie wählen – die Regel gilt nur für Leads dieser Kategorie.");
    await type(text as never, "Alle Treppenlifte-Leads über 140 kg an Aroundhome, sonst an Wattfox"); await settle(300);
    const lift = (table("leadCategories")).find((row) => row.name === "Treppenlifte")!;
    expect((root.querySelector(".automation-builder-form select") as HTMLSelectElement).value).toBe(String(lift.id)); expect(create.disabled).toBe(false); expect(root.querySelector(".ab-need")).toBeNull();
  }, 60_000);

  it("Regel-Check in der Liste und im Editor; die Kategorie einer Regel wird gespeichert, „Speichern & einschalten“", async () => {
    const [pv, wp] = ["Photovoltaik", "Wärmepumpe"].map((name) => table("leadCategories").find((row) => row.name === name)!);
    await call("leadops.createAutomationRule", { name: "V441 Prüfregel", triggerType: "lead_erstellt", sourceCategoryId: wp.id, targetCategoryId: wp.id, conditionMode: "alle", conditions: [{ field: "gibtsnicht", operator: "gleich", value: "x" }], actionType: "lead_freigeben", actionConfig: {}, status: "pausiert" });
    const rule = table("automationRules").find((row) => row.name === "V441 Prüfregel")!;
    const root = await open("page=Automatisierung", 2500);
    const item = Array.from(root.querySelectorAll(".activity")).find((node) => clean(node.textContent).includes("V441 Prüfregel"))!;
    expect(clean(item.textContent)).toContain("Kategorie: Wärmepumpe");
    expect(clean(item.querySelector(".rc-line.is-problem")?.textContent)).toBe("Greift nicht: Pausiert – die Regel läuft erst, wenn du sie einschaltest. (+1 weitere – unter „Bearbeiten“)");
    await click(buttonWith(item, "Bearbeiten"), 900);
    const box = root.querySelector('[aria-label="Regel-Check"]')!; expect(box).toBeTruthy();
    const problems = Array.from(box.querySelectorAll("li.is-problem")).map((node) => clean(node.textContent)); expect(problems[0]).toBe("Pausiert – die Regel läuft erst, wenn du sie einschaltest.");
    expect(problems[1]).toMatch(/^Das Feld „gibtsnicht“ gibt es in „Wärmepumpe“ nicht, und es stand bei keinem der letzten \d+ Leads in den Angaben – diese Bedingung trifft nie zu\.$/); // seit v442 mit Blick in die Angaben der Leads
    // Kategorie ändern (bis v440 nicht übernommen) und gleich einschalten
    const categorySelect = Array.from(root.querySelectorAll<HTMLSelectElement>(".trigger-node select")).find((node) => Array.from(node.options).some((option) => clean(option.textContent).startsWith("Kategorie:")))!;
    await type(categorySelect, String(pv.id)); await settle(200);
    await click(buttonWith(root, "Speichern & einschalten"), 1200);
    expect(table("automationRules").find((row) => row.id === rule.id)).toMatchObject({ sourceCategoryId: pv.id, status: "aktiv" });
  }, 60_000);

  it("Gespräch: Memo des Agenten direkt über Freigeben / Zur Prüfung / Zurückweisen, Zeitpunkt der Entscheidung, Freigabe planen und aufheben, fällig → freigegeben", async () => {
    const pending = table("callRecords").find((row) => row.decision === "pruefen" && (row.payload as { note?: string } | null)?.note)!; expect(pending).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${pending.id}`, 3000);
    await until(() => Boolean(root.querySelector(".gq-decide")));
    const memo = root.querySelector(".gq-memo")!; expect(clean(memo.textContent)).toBe(`Memo des Agenten${(pending.payload as { note: string }).note}`);
    expect(memo.nextElementSibling?.classList.contains("gq-decide-row")).toBe(true); // die drei Knöpfe direkt darunter
    expect(Array.from(memo.nextElementSibling!.querySelectorAll(".gq-choice")).map((node) => clean(node.textContent))).toEqual(["Freigeben & verkaufen", "Zur Prüfung", "Zurückweisen"]);
    expect(root.querySelector(".gq-dialer-note")).toBeNull(); // nicht doppelt unten
    expect(clean(root.querySelector(".gq-decided-at")?.textContent)).toMatch(/^Zur Prüfung am \S+, \d{1,2}\. \S+ \d{4} um \d\d:\d\d Uhr · automatisch$/);
    // Freigabe planen: Vorschlag morgen 08:00
    await click(buttonWith(root, "Freigabe planen"), 500);
    const form = root.querySelector('[aria-label="Freigabe planen"]')!; expect((form.querySelector('input[type="time"]') as HTMLInputElement).value).toBe("08:00");
    if (form.querySelector(".ka-check-btn.is-wrong")) { // v573 (E3): gegen die KI („Zur Prüfung“) – erst ein Klick, ob ihr Grund stimmt
      expect(clean(form.querySelector("small")?.textContent)).toContain("sagen, ob der Grund der KI stimmt"); await click(form.querySelector(".ka-check-btn.is-wrong"), 200);
    }
    expect(clean(form.querySelector("small")?.textContent)).toMatch(/^Freigabe am \S+, .* um 08:00 Uhr \(in .+\) – bis dahin bleibt der Lead stehen/);
    await click(Array.from(form.querySelectorAll("button")).find((node) => clean(node.textContent) === "Freigabe planen"), 1200);
    expect(table("callRecords").find((row) => row.id === pending.id)!.plannedReleaseAt).toBeTruthy();
    await until(() => Boolean(root.querySelector(".gq-plan.is-set")));
    expect(clean(root.querySelector(".gq-plan.is-set")?.textContent)).toMatch(/^Freigabe geplant: \S+, .* um 08:00 Uhr \(in .+\) – von .+\. Bis dahin bleibt der Lead stehen\.Planung aufheben$/);
    // Liste: „geplant · Sa 08:00“
    const listed = await call("leadops.listCalls", { decision: "pruefen", campaign: pending.campaign, agentName: pending.agentName }) as Array<{ id: number; plannedReleaseAt: unknown }>; expect(listed.find((row) => row.id === pending.id)?.plannedReleaseAt).toBeTruthy();
    // aufheben
    await click(buttonWith(root, "Planung aufheben"), 1200);
    expect(table("callRecords").find((row) => row.id === pending.id)!.plannedReleaseAt).toBeNull();
    // fällig: beim nächsten Lesen gibt die Vorschau frei (wie der Takt am Server)
    await call("leadops.planCallRelease", { callId: pending.id, at: new Date(Date.now() + 2 * 3_600_000).toISOString() });
    const row = table("callRecords").find((item) => item.id === pending.id)!; row.plannedReleaseAt = new Date(Date.now() - 1000);
    await call("leadops.listCalls", {});
    expect(table("callRecords").find((item) => item.id === pending.id)).toMatchObject({ decision: "freigegeben", decidedBy: "manuell", plannedReleaseAt: null });
  }, 60_000);
});
