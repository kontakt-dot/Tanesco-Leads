import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 484 – KI-Gespräche optimiert (Go vom 10.12.: „Macht die ganzen Änderungen … baut es so um, dass es anhand des Wortklangs erkannt wird“ –
 * „ok optimier die KI-Gespräche“). In der Vorschau entscheiden die Stichwort-Regeln wie am Server ohne KI. Alle Namen und Sätze sind erfunden.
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
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const CAMPAIGN = "Aroundhome";
const GOOD = "Agent: Guten Tag, hier ist Lena von Haus Campus. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Agent: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Agent: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Agent: Passt ein Termin vor Ort? Kunde: Ja, gerne, nächste Woche. Agent: Wir tragen Ihre Anfrage im System ein und Auer und Horn wird sich telefonisch bei Ihnen melden. Kunde: Passt. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein, danke.";
const evaluated = async (transcript: string) => {
  const created = await callProcedure("leadops.simulateCall", { transcript, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign: CAMPAIGN, qualificationAnswers: null });
  await callProcedure("leadops.reevaluateCall", { callId: id });
  return table("callRecords").find((item) => item.id === id)!;
};
const answer = (row: Row, key: string) => (row.qualificationAnswers as Record<string, { answer: string; note?: string }>)[key];
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;

describe("Version 484 – KI-Gespräche optimiert", () => {
  beforeEach(async () => {
    cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {});
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: CAMPAIGN });
    table("callQaConfigs")[0].trainingMode = false;
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v484.1 nach dem Klang: „Auer und Horn“ und „Haus Campus“ zählen; neue eingebaute Fragen – Löschung oder Reetdach weisen zurück, „genervt“ ist nur ein Hinweis", async () => {
    const good = await evaluated(GOOD);
    expect(answer(good, "anruf_aroundhome").answer).toBe("ja"); expect(answer(good, "hauskompass_genannt").answer).toBe("ja");
    expect(Object.keys(good.qualificationAnswers)).toEqual(expect.arrayContaining(["_datenherkunft", "_kontakt", "_reetdach", "_genervt"]));
    expect(good.decision).toBe("freigegeben");
    const deletion = await evaluated(GOOD.replace("Kunde: Nein, danke.", "Kunde: Nein. Und löschen Sie bitte danach meine Daten."));
    expect(answer(deletion, "_kontakt").answer).toBe("nein"); expect(deletion.decision).toBe("zurueckgewiesen");
    const thatch = await evaluated(GOOD.replace("das Dach hat Ziegel.", "wir haben ein Reetdach."));
    expect(answer(thatch, "_reetdach").answer).toBe("nein"); expect(thatch.decision).toBe("zurueckgewiesen");
    const annoyed = await evaluated(GOOD.replace("Kunde: Ja. Ich bin Eigentümer", "Kunde: Das ist schon der dritte Anruf heute. Ja. Ich bin Eigentümer"));
    expect(answer(annoyed, "_genervt").answer).toBe("nein"); expect(annoyed.decision).toBe("pruefen"); // kein K.-o. – seit v573 (A8, Auswertung vom 28.12.): verärgert über Anrufe → nie von selbst freigeben, ein Mensch hört rein
    expect(String(annoyed.nextStep)).toMatch(/^Widerspruch: /);
  }, 60_000);

  it("v484.2 Freigeben, obwohl laut KI der Aroundhome-Satz fehlt: der Kasten fragt vorher nach – mit Warnung und dem Hinweis, auch die Prüffrage zu korrigieren", async () => {
    const missing = await evaluated(GOOD.replace("telefonisch ", ""));
    expect(answer(missing, "anruf_aroundhome").answer).toBe("nein"); expect(missing.decision).toBe("zurueckgewiesen");
    const root = await open(`page=Gespräche&callId=${missing.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(choice(root, "Freigeben & verkaufen") ?? choice(root, "Freigeben"), 600);
    const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy();
    expect(table("callRecords").find((row) => row.id === missing.id)!.decision).toBe("zurueckgewiesen"); // noch nichts gespeichert
    expect(clean(box.querySelector(".ka-warn")?.textContent)).toContain("Ohne Zustimmung zum Anruf bitte nicht freigeben und den Agenten schulen.");
    expect(clean(box.querySelector(".ka-fix-hint")?.textContent)).toContain("„Aroundhome meldet sich telefonisch“");
    // v496: der Grund aus der Begründung der KI ist vorgewählt und trägt den Zusatz „Vorschlag“
    expect(Array.from(box.querySelectorAll("button")).map((node) => clean(node.textContent).replace(/Vorschlag$/, ""))).toEqual(expect.arrayContaining(["Firmenname nicht erkannt (Aroundhome, HausKompass)", "Zeitrahmen falsch erkannt (6 Monate)", "Mit Notiz bestätigen"]));
  }, 60_000);

  it("v484.3 KI-Abweichungen: Grund von selbst, „KI: …“ mit der Begründung der KI und die Kachel „Storno gegen die KI“", async () => {
    const call = await evaluated(GOOD); const kiNote = answer(call, "hauskompass_genannt").note;
    await callProcedure("leadops.setCallQualificationAnswer", { callId: call.id, key: "hauskompass_genannt", answer: "nein", note: "Der Name fiel wirklich nicht." });
    expect(table("callAiFeedback").find((row) => row.callId === call.id && row.kind === "prueffrage")).toMatchObject({ reason: "name", aiNote: kiNote });
    const root = await open("page=Gespräche&view=KI-Abweichungen", 3000); await until(() => Boolean(root.querySelector(".ka-page .ka-stats")));
    expect(clean(root.querySelector(".ka-stats .ka-storno dt")?.textContent)).toBe("Storno gegen die KI");
    expect(clean(root.querySelector(".ka-stats .ka-storno small")?.textContent)).toContain("Gegen die KI freigegeben:");
    await until(() => Boolean(root.querySelector(".ka-ai-note")));
    expect(clean(root.querySelector(".ka-ai-note")?.textContent)).toBe(`KI: ${kiNote}`);
    expect(clean(root.querySelector(".ka-reason b")?.textContent)).toBe("Firmenname nicht erkannt (Aroundhome, HausKompass)");
  }, 60_000);
});

describe("Version 484 – Dashboard: gewählte Kategorie oben links", () => {
  const forget = () => { try { for (const key of ["tanesco.dashboard-categories", "tanesco.dashboard-period", "tanesco.dashboard-custom-range"]) window.localStorage.removeItem(key); } catch { /* ohne Speicher */ } };
  beforeEach(() => { cleanup(); resetStore(); forget(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); forget(); });

  it("v484.4 eine Kategorie gewählt: ihr Schild steht in „Ausgelieferte Leads“, hinter den Kunden kein doppeltes „151 PV“; ohne Wahl kein Schild", async () => {
    // Wunsch vom 10.12.: „Wenn ich hier Photovoltaik auswähle, dann will ich, dass auch oben links nur Photovoltaik angezeigt wird“
    const categories = await callProcedure("leadops.listCategories", undefined) as Array<{ id: number; name: string }>;
    expect(categories.length).toBeGreaterThan(1);
    const first = categories[0];
    window.localStorage.setItem("tanesco.dashboard-categories", JSON.stringify([first.id]));
    let root = await open("page=Dashboard&period=all", 3500); await until(() => Boolean(root.querySelector(".db-rail .db-split")));
    let tile = root.querySelector(".db-rail .db-stat")!;
    expect(clean(tile.querySelector(".db-stat-label")?.textContent)).toContain("Ausgelieferte Leads");
    const scope = tile.querySelector(".db-stat-scope")!; expect(scope).toBeTruthy();
    expect(Array.from(scope.querySelectorAll(".dash-pill")).map((node) => clean(node.textContent))).toEqual([first.name]);
    expect(scope.getAttribute("title")).toBe(`Nur ${first.name}`);
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – dort weiter da, nur ohne „151 PV“ dahinter
    expect(root.querySelectorAll(".db-rail .db-cust-row").length).toBeGreaterThan(0);
    expect(root.querySelectorAll(".db-rail .db-split-whom-cats")).toHaveLength(0);
    expect(root.querySelectorAll(".db-rail .db-stat-scope")).toHaveLength(1); // nur oben links
    cleanup(); forget();
    root = await open("page=Dashboard&period=all", 3500); await until(() => Boolean(root.querySelector(".db-rail .db-split")));
    tile = root.querySelector(".db-rail .db-stat")!;
    expect(tile.querySelector(".db-stat-scope")).toBeNull(); // alle Kategorien: kein Schild
    expect(root.querySelectorAll(".db-rail .db-split-whom-cats").length).toBeGreaterThan(0); // und hinter den Kunden wieder „100 PV · 51 WP“ (seit v570 in den Umsatz-Kacheln)
    if (categories.length > 2) { // zwei von mehreren: beide Schilder, die Aufteilung bleibt
      cleanup(); window.localStorage.setItem("tanesco.dashboard-categories", JSON.stringify([categories[0].id, categories[1].id]));
      root = await open("page=Dashboard&period=all", 3500); await until(() => Boolean(root.querySelector(".db-rail .db-split")));
      tile = root.querySelector(".db-rail .db-stat")!;
      expect(Array.from(tile.querySelectorAll(".db-stat-scope .dash-pill")).map((node) => clean(node.textContent))).toEqual([categories[0].name, categories[1].name]);
    }
  }, 90_000);
});
