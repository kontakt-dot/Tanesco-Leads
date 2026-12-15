import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 452 – Wunsch vom 08.12.: die Punkte für Aroundhome „als Kriterien“ – dazu „einmal bei Nein nachbohren, mehr als zweimal muss man individuell
 * prüfen“ als neue Regel „Prüfen“ (Nein = zur Prüfung). Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const NINE = ["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]; // seit v459 elf Punkte (Asbest-Dach, Satz bei unsicherem Kunden)

describe("Version 452 – Aroundhome mit neun Punkten und der Regel „Prüfen“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Prüffragen der Kampagne: neun Punkte, „Nachhaken“ mit der Regel „Prüfen“ – auswählbar wie die anderen Regeln", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    expect(table("callQaCampaigns").find((row) => row.name === "Aroundhome")!.questions.map((question: Row) => question.key)).toEqual(NINE);
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const select = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement;
    await act(async () => { fireEvent.change(select, { target: { value: "Aroundhome" } }); }); await settle(1200);
    await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    expect(clean(dialog.querySelector(".cq-questions-box p")?.textContent)).toContain("Prüfen Nein = zur Prüfung");
    const rows = Array.from(dialog.querySelectorAll(".cq-question-row:not(.cq-builtin)"));
    expect(rows).toHaveLength(11);
    const last = rows[10]; expect(last.classList.contains("is-review")).toBe(true);
    const rule = last.querySelector('select[aria-label="Regel"]') as HTMLSelectElement;
    expect(rule.value).toBe("review");
    expect(Array.from(rule.options).map((option) => option.textContent)).toEqual(["K.-o. (Nein = zurückgewiesen)", "Pflicht (Ja für Freigabe)", "Prüfen (Nein = zur Prüfung)", "Nur Auswertung"]);
    expect(clean(dialog.querySelector(".cq-fact.is-active small, .cq-fact small:not(:empty)")?.textContent ?? "")).toBeTruthy();
    expect(Array.from(dialog.querySelectorAll(".cq-fact small")).map((node) => clean(node.textContent)).join(" | ")).toContain("3 K.-o. · 3 Pflicht · 2 Prüfen · 3 Info"); // v459: Asbest-Dach (K.-o.) und der Satz bei einem unsicheren Kunden (Prüfen) dazu; v513: „Nach der Wärmepumpe gefragt“ nur noch Info
  }, 60_000);

  it("Nachhaken = Nein → zur Prüfung (nicht zurückgewiesen); ein Nein bei einer K.-o.-Frage geht vor", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    const config = table("callQaConfigs")[0]; config.trainingMode = false;
    const call = table("callRecords").find((row) => row.status === "bewertet" && !["test", "datei", "link"].includes(row.provider))!;
    Object.assign(call, { campaign: "Aroundhome", decidedBy: "automatisch", decision: "freigegeben", qualificationAnswers: Object.fromEntries(NINE.map((key) => [key, { answer: "ja" }])) });
    const result = await callProcedure("leadops.setCallQualificationAnswer", { callId: call.id, key: "nachhaken", answer: "nein" }) as Row;
    expect(result.decision).toBe("pruefen");
    expect(result.reason).toBe("Prüffrage „Hat der Mitarbeiter nach einem Nein des Kunden höchstens zweimal nachgehakt?“ = Nein – bitte reinhören");
    const again = await callProcedure("leadops.setCallQualificationAnswer", { callId: call.id, key: "eigentuemer", answer: "nein" }) as Row;
    expect(again.decision).toBe("zurueckgewiesen");
  }, 60_000);
});
