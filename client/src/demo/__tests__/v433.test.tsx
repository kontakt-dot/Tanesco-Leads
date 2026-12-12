import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 433 – Vorschau: „eine Kontrolle: wenn jemand den Satz nennt ‚Woher haben Sie meine Daten?‘ oder ‚Ich weiß nicht, woher Sie das haben,
 * meine Daten‘, dann soll es auch als K.-o.-Kriterium markiert werden“. Alle Namen der Vorschau sind erfunden.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 50) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const LABEL = "Weiß der Kunde, woher wir seine Daten haben?";

describe("Version 433 – K.-o. „Woher haben Sie meine Daten?“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("die Vorschau rechnet wie der Server: Satz des Kunden → zurückgewiesen mit Beleg; ohne den Satz keine Zurückweisung; ältere Gespräche ohne die Frage", async () => {
    // v496 (Punkt 7 der Auswertung vom 11.12.): ohne Nachhaken – einmal gefragt und freundlich weiter = bitte reinhören; noch einmal gefragt = zurückgewiesen
    const once = await call("leadops.simulateCall", { transcript: "Agent: Guten Tag, es geht um Ihre Photovoltaik-Anfrage. Kunde: Moment, woher haben Sie meine Daten? Ich bin Eigentümer und habe Interesse.", publicId: null });
    expect(once.decision).toBe("pruefen");
    expect((await call("leadops.getCall", { callId: once.callId })).qualificationAnswers._datenherkunft).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („woher haben Sie meine Daten“), und macht danach weiter – bitte reinhören." });
    const asked = await call("leadops.simulateCall", { transcript: "Agent: Guten Tag, es geht um Ihre Photovoltaik-Anfrage. Kunde: Moment, woher haben Sie meine Daten? Agent: Sie hatten bei uns angefragt. Kunde: Das glaube ich nicht. Woher haben Sie meine Nummer? Ich bin Eigentümer und habe Interesse.", publicId: null });
    expect(asked.decision).toBe("zurueckgewiesen");
    const detail = await call("leadops.getCall", { callId: asked.callId });
    expect(detail.questions.find((question: { key: string }) => question.key === "_datenherkunft")).toMatchObject({ key: "_datenherkunft", rule: "ko", label: LABEL }); // v484: danach Kontakt, Reetdach, Stimmung
    expect(detail.qualificationAnswers._datenherkunft).toEqual({ answer: "nein", note: "Der Kunde fragt mehr als einmal, woher wir seine Daten haben: „woher haben Sie meine Daten“ und später „Woher haben Sie meine Nummer“." });
    const doubt = await call("leadops.simulateCall", { transcript: "Agent: Hallo. Kunde: Ich habe Interesse, aber ich weiß nicht woher sie das haben meine daten.", publicId: null });
    expect(doubt.decision).not.toBe("freigegeben"); expect((await call("leadops.getCall", { callId: doubt.callId })).qualificationAnswers._datenherkunft.answer).toBe("unklar"); // einmal gesagt: bitte reinhören
    const plain = await call("leadops.simulateCall", { transcript: "Agent: Sie fragen sich vielleicht, woher wir Ihre Daten haben – Sie hatten angefragt. Kunde: Ach ja. Ich bin Eigentümer und habe Interesse.", publicId: null });
    expect(plain.decision).not.toBe("zurueckgewiesen"); expect((await call("leadops.getCall", { callId: plain.callId })).qualificationAnswers._datenherkunft.answer).toBe("ja");
    // die Gespräche der Vorschau sind älter: ohne die Frage – auch in der Liste
    const listed = (await call("leadops.listCalls", {})) as Array<{ id: number; qualificationAnswers: Record<string, unknown> | null; fulfilment: { failed?: string[] } | null }>;
    expect(listed.find((row) => row.id === asked.callId)?.fulfilment?.failed).toContain(LABEL);
    const older = listed.filter((row) => ![once.callId, asked.callId, doubt.callId, plain.callId].includes(row.id) && row.qualificationAnswers && Object.keys(row.qualificationAnswers).length);
    expect(older.length).toBeGreaterThan(0); expect(older.every((row) => !("_datenherkunft" in (row.qualificationAnswers ?? {})))).toBe(true);
  }, 30_000);

  it("Prüffragen einer Kampagne: die eingebaute Frage steht unten als „immer dabei“ und lässt sich dort nicht ändern", async () => {
    window.history.replaceState(null, "", "/?page=Gespräche"); const root = mount().container; await settle(600);
    // v466: Die Kampagne wählt man in der Leiste oben (Auswahl statt Knopfreihe)
    const campaignSelect = () => root.querySelector<HTMLSelectElement>(".db-bar-host select[aria-label='Kampagne']")!;
    await until(() => (campaignSelect()?.options.length ?? 0) > 1);
    await act(async () => { fireEvent.change(campaignSelect(), { target: { value: campaignSelect().options[1].value } }); }); await settle(300);
    await act(async () => { fireEvent.click(Array.from(root.querySelectorAll<HTMLButtonElement>(".cq-tool")).find((node) => /Einstellen/.test(node.textContent ?? ""))!); }); await settle(400);
    const dialog = () => Array.from(document.querySelectorAll<HTMLElement>(".cq-dialog")).pop()!;
    await act(async () => { fireEvent.click(Array.from(dialog().querySelectorAll<HTMLButtonElement>(".cq-tabs button")).find((node) => /Prüffragen/.test(node.textContent ?? ""))!); }); await settle(300);
    const rows = Array.from(dialog().querySelectorAll(".cq-question-row")); const builtIn = rows.at(-1)!;
    expect(builtIn.classList.contains("cq-builtin")).toBe(true); expect(builtIn.classList.contains("is-ko")).toBe(true);
    expect(clean(builtIn.querySelector(".cq-builtin-label")?.textContent)).toBe(LABEL); expect(clean(builtIn.querySelector(".cq-builtin-tag")?.textContent)).toBe("immer dabei");
    expect(clean(builtIn.querySelector(".cq-builtin-hint")?.textContent)).toContain("für Gespräche, die ab Version 496 bewertet werden"); // v496: neuer Hinweis (vorher „für Gespräche ab Version 433“)
    expect(builtIn.querySelector("input:not(.cq-builtin-followup input), select, textarea, button")).toBeNull(); // nichts zum Ändern oder Entfernen – seit v454 nur das Häkchen „Mitarbeiter darf einmal nachhaken“ (je Kampagne)
    expect(rows.filter((row) => row.classList.contains("cq-builtin"))).toHaveLength(1);
  }, 45_000);
});
