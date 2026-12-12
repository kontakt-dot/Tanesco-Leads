import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 454 – Wunsch vom 08.12.: „Bei Aroundhome darf der Agent einmal nachhaken, wenn er fragt, woher die Daten sind – bei Wattfox nicht.“
 * Dazu: „Rückgabe an den Lieferanten“ bleibt zugeklappt, solange nichts eingerichtet ist. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const ASKED = "Agent: Guten Tag, hier ist HausKompass. Kunde: Moment, woher haben Sie meine Daten? Agent: Sie hatten sich bei uns über Photovoltaik informiert. Kunde: Ach ja, stimmt. Ich bin Eigentümer und habe Interesse.";

describe("Version 454 – „Woher haben Sie meine Daten?“ je Kampagne", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Bewertung: Aroundhome – nach einem Nachhaken zählt das Urteil (ohne KI: bitte reinhören); Wattfox – seit v496 einmal gefragt: bitte reinhören, noch einmal gefragt: Nein", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    await callProcedure("leadops.applyPresetToCampaign", { preset: "wattfox-pv-wp", campaign: "Wattfox PV und WP" });
    const origin = async (campaign: string, transcript = ASKED) => {
      const created = await callProcedure("leadops.simulateCall", { transcript, publicId: null }) as { callId?: number; id?: number };
      const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
      Object.assign(row, { campaign, qualificationAnswers: null }); // wie ein neues Gespräch dieser Kampagne
      await callProcedure("leadops.reevaluateCall", { callId: id });
      return (table("callRecords").find((item) => item.id === id)!.qualificationAnswers as Record<string, { answer: string; note?: string }>)._datenherkunft;
    };
    expect(await origin("Aroundhome")).toEqual({ answer: "unklar", note: "Der Kunde fragt, woher wir seine Daten haben: „woher haben Sie meine Daten“. Ob das eine Nachhaken gereicht hat, bitte reinhören." });
    expect(await origin("Wattfox PV und WP")).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („woher haben Sie meine Daten“), und macht danach weiter – bitte reinhören." }); // v496: einmal gefragt und freundlich weiter
    expect(await origin("Wattfox PV und WP", `${ASKED} Agent: Schön. Kunde: Aber noch mal: Woher haben Sie meine Nummer?`)).toEqual({ answer: "nein", note: "Der Kunde fragt mehr als einmal, woher wir seine Daten haben: „woher haben Sie meine Daten“ und später „Woher haben Sie meine Nummer“." }); // noch einmal gefragt
  }, 60_000);

  it("Prüffragen: Häkchen „Mitarbeiter darf einmal nachhaken“ – bei Aroundhome an, bei Wattfox aus; umschalten und speichern", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    await callProcedure("leadops.applyPresetToCampaign", { preset: "wattfox-pv-wp", campaign: "Wattfox PV und WP" });
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const pick = async (name: string) => { const select = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement; await act(async () => { fireEvent.change(select, { target: { value: name } }); }); await settle(1200); };
    await pick("Aroundhome");
    await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    const builtIn = () => dialog.querySelector(".cq-builtin")!;
    const box = () => builtIn().querySelector(".cq-builtin-followup input") as HTMLInputElement;
    expect(clean(builtIn().querySelector(".cq-builtin-followup")?.textContent)).toBe("Mitarbeiter darf einmal nachhaken");
    expect(box().checked).toBe(true);
    expect(clean(builtIn().querySelector(".cq-builtin-hint")?.textContent)).toBe("In dieser Kampagne darf der Mitarbeiter einmal nachhaken: Fragt der Kunde „Woher haben Sie meine Daten?“, erklärt er einmal, woher die Anfrage kommt. Weiß der Kunde dann Bescheid und ist einverstanden, geht es normal weiter. Sonst – oder wenn er öfter als einmal nachhaken muss – wird das Gespräch zurückgewiesen. Gilt für Gespräche, die ab Version 454 bewertet werden.");
    await pick("Wattfox PV und WP");
    expect(box().checked).toBe(false);
    expect(clean(builtIn().querySelector(".cq-builtin-hint")?.textContent)).toContain("wird das Gespräch zurückgewiesen. Gilt in jeder Kampagne – für Gespräche, die ab Version 496 bewertet werden"); // v496: einmal gefragt = Zur Prüfung
    expect(clean(builtIn().querySelector(".cq-builtin-hint")?.textContent)).toContain("und macht danach freundlich weiter, hört ein Mensch rein (Zur Prüfung)");
    const save = () => dialog.querySelector(".cq-save-questions") as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    await click(box(), 300); expect(box().checked).toBe(true);
    expect(clean(builtIn().querySelector(".cq-builtin-hint")?.textContent)).toContain("In dieser Kampagne darf der Mitarbeiter einmal nachhaken");
    expect(save().disabled).toBe(false); // ungespeicherte Änderung
    await click(save(), 1200);
    expect(table("callQaCampaigns").find((row) => row.name === "Wattfox PV und WP")!.dataOriginFollowUp).toBe(true);
    expect(table("callQaCampaigns").find((row) => row.name === "Aroundhome")!.dataOriginFollowUp ?? null).toBeNull(); // nicht angefasst → weiter wie die Vorlage
    expect(((await callProcedure("leadops.callQaCampaignSummary", { campaign: "Wattfox PV und WP" })) as Row).dataOriginFollowUp).toBe(true);
    // „Vorlage übernehmen“ → wieder wie die Vorlage (Wattfox: aus)
    await callProcedure("leadops.applyPresetToCampaign", { preset: "wattfox-pv-wp", campaign: "Wattfox PV und WP" });
    expect(((await callProcedure("leadops.callQaCampaignSummary", { campaign: "Wattfox PV und WP" })) as Row).dataOriginFollowUp).toBe(false);
  }, 60_000);

  it("Standard-Prüffragen (ohne Kampagne): kein Häkchen – einmal gefragt: Zur Prüfung, noch einmal: K.-o. (seit v496)", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!;
    const select = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement;
    await act(async () => { fireEvent.change(select, { target: { value: "" } }); }); await settle(1000);
    await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    expect(dialog.querySelector(".cq-builtin .cq-builtin-followup")).toBeNull();
    expect(clean(dialog.querySelector(".cq-builtin .cq-builtin-hint")?.textContent)).toContain("Gilt in jeder Kampagne – für Gespräche, die ab Version 496 bewertet werden");
  }, 60_000);

  it("Integration: „Rückgabe an den Lieferanten“ ist zugeklappt, solange nichts eingerichtet ist – die Schnittstelle zum Käufer steht offen", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    const section = root.querySelector('section[aria-label="Rückgabe an den Lieferanten"]')!; expect(section).toBeTruthy();
    expect(clean(section.querySelector("h3.fx-h")?.textContent)).toBe("Rückgabe an den Lieferanten");
    expect(byText(section, "button", /^Photovoltaik/)).toBeUndefined(); // keine Kategorien, die wie die Schnittstelle aussehen
    expect(clean(section.querySelector(".it-intro")?.textContent)).toContain("Bei Käufern wie Aroundhome oder Wattfox bleibt das leer – deren Schnittstelle steht oben unter „Schnittstelle zu diesem Käufer“.");
    const toggle = section.querySelector(".it-return-toggle")!; expect(clean(toggle.textContent)).toBe("Aufklappen");
    await click(toggle, 400);
    expect(clean(toggle.textContent)).toBe("Zuklappen"); expect(byText(section, "button", /^Photovoltaik/)).toBeTruthy();
    const outgoing = root.querySelector('section[aria-label="Schnittstelle zu diesem Käufer"]')!; expect(byText(outgoing, "button", /^Photovoltaik/)).toBeTruthy();
  }, 30_000);
});
