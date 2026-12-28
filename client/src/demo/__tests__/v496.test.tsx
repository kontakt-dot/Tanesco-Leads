import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 496 – KI-Gespräche nach der Auswertung der KI-Abweichungen vom 11.12. (Go des Nutzers am 12.12.: alle 13 Vorschläge).
 * Hier in der Vorschau: Kasten mit Vorschlag und Hinweis bei „Sonstiges“, Warnung ohne HausKompass, Kachel „Unsicher oder falsch“,
 * „Erster Teil fehlt“ statt Zurückweisen. Alle Namen sind erfundene der Vorschau.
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
const config = () => table("callQaConfigs")[0];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const write = async (field: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement | null, value: string) => { expect(field).toBeTruthy(); await act(async () => { fireEvent.change(field!, { target: { value } }); }); await settle(150); };
const autoCall = (decision: string, skip: number[] = []) => table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === decision && !skip.includes(row.id) && !["test", "datei", "link"].includes(row.provider) && row.transcript)!;
const feedback = (callId: number) => table("callAiFeedback").filter((row) => row.callId === callId);
const release = (root: ParentNode) => root.querySelector<HTMLButtonElement>(".gq-choices .gq-choice.is-gruen")!;
const TIME_KO = "K.-o.: „Ist die Umsetzung innerhalb von höchstens 6 Monaten geplant?“ = Nein · Kunde will erst später umsetzen.";

describe("Version 496 – KI-Gespräche nach der Auswertung vom 11.12.", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Kasten: der Grund aus der Begründung der KI ist vorgewählt („Vorschlag“); bei „Sonstiges“ ein Hinweis; gespeichert wird der gewählte Grund", async () => {
    config().trainingMode = true; config().trainingSince = new Date();
    const target = autoCall("zurueckgewiesen"); target.nextStep = TIME_KO; target.aiFirstDecision = "zurueckgewiesen";
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(release(root), 500);
    const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy();
    const on = box.querySelector<HTMLButtonElement>(".ka-chip.is-on")!;
    expect(clean(on.textContent)).toBe("Zeitrahmen falsch erkannt (6 Monate)Vorschlag"); expect(on.getAttribute("aria-pressed")).toBe("true");
    expect(clean(box.querySelector(".ka-suggest-hint")?.textContent)).toBe("Vorgeschlagen aus der Begründung der KI – passt er nicht, wähl einen anderen.");
    expect(clean(box.querySelector("small")?.textContent)).toContain("kurz schreiben, warum."); expect(clean(box.querySelector("small")?.textContent)).not.toContain("Grund wählen"); // der Grund ist schon da (v573: davor „sagen, ob der Grund der KI stimmt“)
    await click(buttonWith(box, "Sonstiges"), 200);
    expect(clean(box.querySelector(".ka-other-hint")?.textContent)).toBe("„Sonstiges“ bitte nur, wenn wirklich kein anderer Grund passt – und im Satz genau sagen, woran es lag.");
    expect(clean(box.querySelector(".ka-chip.is-on")?.textContent)).toBe("Sonstiges");
    await click(Array.from(box.querySelectorAll<HTMLButtonElement>(".ka-chip")).find((node) => clean(node.textContent).startsWith("Zeitrahmen")), 200);
    await write(box.querySelector("textarea"), "Der Kunde sagt zuletzt: in drei Monaten.");
    if (box.querySelector(".ka-check-btn.is-wrong")) await click(box.querySelector(".ka-check-btn.is-wrong"), 150); // v573 (E3)
    await click(buttonWith(box, "Mit Notiz bestätigen"), 1200);
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "zeitrahmen" }]);
  }, 60_000);

  it("ohne Einarbeitung: ohne gewählten Grund steht der Grund aus der Begründung der KI von selbst da", async () => {
    config().trainingMode = false;
    const target = autoCall("zurueckgewiesen"); target.nextStep = TIME_KO;
    await call("leadops.reviewCall", { callId: target.id, decision: "freigegeben" });
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", humanValue: "freigegeben", reason: "zeitrahmen", note: null }]);
  }, 30_000);

  it("HausKompass nicht genannt: beim Freigeben kommt der Kasten mit Warnung – auch ohne Einarbeitung", async () => {
    config().trainingMode = false;
    const campaign = table("callQaCampaigns").find((row) => row.name === "PV Q4")!;
    campaign.questions = [{ key: "hauskompass_genannt", label: "Hat der Mitarbeiter HausKompass genannt?", rule: "required" }, ...campaign.questions];
    const target = autoCall("zurueckgewiesen");
    Object.assign(target, { campaign: "PV Q4", aiDecision: "zurueckgewiesen", aiFirstDecision: "zurueckgewiesen", nextStep: "Pflichtfrage „Hat der Mitarbeiter HausKompass genannt?“ = Nein", qualificationAnswers: { ...(target.qualificationAnswers ?? {}), hauskompass_genannt: { answer: "nein", note: "HausKompass fällt nicht." } } });
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(release(root), 500);
    const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector(".ka-warn")?.textContent)).toBe("Laut KI wurde HausKompass nicht genannt. Ohne HausKompass bitte nicht freigeben und den Agenten schulen. Ist der Name doch gefallen, setz die Prüffrage auf „Ja“.");
    expect(clean(box.querySelector(".ka-chip.is-on")?.textContent)).toBe("Firmenname nicht erkannt (Aroundhome, HausKompass)Vorschlag");
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("zurueckgewiesen"); // noch nichts gespeichert
    await click(buttonWith(box, "Abbrechen"), 300); expect(root.querySelector(".ka-box")).toBeNull();
  }, 60_000);

  it("Übersicht: Kachel „Unsicher oder falsch“ und in der Liste „KI unsicher“ bzw. „KI falsch“", async () => {
    config().trainingMode = true; config().trainingSince = new Date();
    const unsure = autoCall("pruefen"); unsure.aiFirstDecision = "pruefen";
    const wrong = autoCall("zurueckgewiesen"); wrong.aiFirstDecision = "zurueckgewiesen";
    await call("leadops.reviewCall", { callId: unsure.id, decision: "freigegeben", disagreement: { reason: "schlusssatz", note: "Schlusssatz war da, nur verzerrt." } });
    await call("leadops.reviewCall", { callId: wrong.id, decision: "freigegeben", disagreement: { reason: "zeitrahmen", note: "Zuletzt in drei Monaten." } });
    const root = await open("page=Gespräche&view=Einstellungen&bereich=KI-Abweichungen", 3000); await until(() => Boolean(root.querySelector(".ka-page .ka-table")));
    const page = root.querySelector(".ka-page")!;
    const stats = Array.from(page.querySelectorAll(".ka-stats > div")).map((node) => clean(node.textContent));
    expect(stats).toHaveLength(7); // seit v513 mit „Gegen die Regel freigegeben“
    expect(stats[4]).toBe("Unsicher oder falsch1 KI unsicher1 KI falschunsicher: Die KI wollte „Zur Prüfung“ · falsch: Freigeben statt Zurückweisen oder umgekehrt");
    const tags = Array.from(page.querySelectorAll(".ka-table .ka-cert")).map((node) => clean(node.textContent)).sort();
    expect(tags).toEqual(["· KI falsch", "· KI unsicher"]);
    expect(Array.from(page.querySelectorAll(".ka-bars .ka-bar-label")).map((node) => clean(node.textContent)).sort()).toEqual(["Schlusssatz oder Übergabe nicht erkannt", "Zeitrahmen falsch erkannt (6 Monate)"]);
  }, 60_000);

  it("klingt ein Gespräch wie eine Fortsetzung und weist es sonst zurück: Zur Prüfung mit „Fortsetzung: …“ – am Smiley „Erster Teil fehlt“", async () => {
    config().trainingMode = false;
    const target = autoCall("zurueckgewiesen");
    target.transcript = "Agent: Hallo, da bin ich wieder – die Leitung war eben weg. Kunde: Ach so. Agent: Haben Sie noch Interesse an Photovoltaik? Kunde: Nein, kein Interesse.";
    const result = await call("leadops.reevaluateCall", { callId: target.id });
    expect(result.decision).toBe("pruefen");
    const row = table("callRecords").find((item) => item.id === target.id)!;
    expect(row.nextStep).toMatch(/^Fortsetzung: Das Gespräch klingt wie die Fortsetzung eines anderen \(„da bin ich wieder“\), der erste Teil fehlt – bitte reinhören/);
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-call-next")));
    expect(clean(root.querySelector(".gq-call-next")?.textContent)).toContain("Fortsetzung: Das Gespräch klingt wie die Fortsetzung eines anderen");
  }, 60_000);
});
