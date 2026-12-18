import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 456 – Frage vom 08.12.: „Wir bekommen jetzt Leads rein, die Golden Leads – die sollen mit der Aroundhome-Vorlage übereinstimmen.
 * Wo kann ich das einstellen?“ Die Vorlage einer Kampagne wählt man selbst – der Name ist egal. „Einmal nachhaken“ kommt mit und bleibt.
 * Alle Namen sind erfundene der Vorschau.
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
const campaignRow = (name: string) => table("callQaCampaigns").find((row) => row.name === name);
const keysOf = (name: string) => (campaignRow(name)?.questions ?? []).map((question: Row) => question.key);
const ELEVEN = ["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]; // seit v459 elf Punkte
const AROUNDHOME = "Aroundhome – Photovoltaik & Wärmepumpe";
const ASKED = "Agent: Guten Tag, hier ist HausKompass. Kunde: Moment, woher haben Sie meine Daten? Agent: Sie hatten sich bei uns über Photovoltaik informiert. Kunde: Ach ja, stimmt. Ich bin Eigentümer und habe Interesse.";
const OWN = [{ label: "Hat der Kunde generell Interesse?", rule: "ko" }];
const followUp = async (campaign: string) => (await callProcedure("leadops.callQaCampaignSummary", { campaign }) as { dataOriginFollowUp: boolean }).dataOriginFollowUp;
const originOf = async (campaign: string) => {
  const created = await callProcedure("leadops.simulateCall", { transcript: ASKED, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign, qualificationAnswers: null }); // wie ein neues Gespräch dieser Kampagne
  await callProcedure("leadops.reevaluateCall", { callId: id });
  return (table("callRecords").find((item) => item.id === id)!.qualificationAnswers as Record<string, { answer: string; note?: string }>)._datenherkunft;
};

describe("Version 456 – Vorlage je Kampagne wählen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); });

  it("Prüffragen: „Golden Leads“ bekommt über die Auswahl die Vorlage von Aroundhome – mit „einmal nachhaken“", async () => {
    await callProcedure("leadops.saveCallQaCampaign", { id: null, name: "Golden Leads", questions: OWN });
    expect(await followUp("Golden Leads")).toBe(false);
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const campaignSelect = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement;
    await act(async () => { fireEvent.change(campaignSelect, { target: { value: "Golden Leads" } }); }); await settle(1200);
    await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    const pick = () => dialog.querySelector(".cq-preset-pick") as HTMLSelectElement;
    expect(pick()).toBeTruthy(); expect(pick().getAttribute("aria-label")).toBe("Vorlage für diese Kampagne");
    expect(Array.from(pick().options).map((option) => clean(option.textContent))).toEqual(["Photovoltaik & Wärmepumpe – HausKompass", "Wattfox – Photovoltaik & Wärmepumpe", AROUNDHOME, "Aroundhome – Energieberatung & Wintergarten" /* v467 */, "Aroundhome – Alarmanlage & Treppenlift" /* v526 */, "Wärmekraft – Wärmepumpe" /* v485 */, "Hyper Energie Solutions – Photovoltaik" /* v498 */]);
    expect(pick().value).toBe("pv-hauskompass"); // der Name passt zu keiner Vorlage – vorbelegt ist die allgemeine
    expect(dialog.querySelector(".cq-preset-now")).toBeNull();
    expect(clean(pick().closest("label")?.textContent)).toMatch(/^Vorlage/);
    // Vorlage von Aroundhome wählen und übernehmen
    await act(async () => { fireEvent.change(pick(), { target: { value: "aroundhome-pv-wp" } }); }); await settle(300);
    expect(pick().value).toBe("aroundhome-pv-wp");
    await click(dialog.querySelector(".cq-preset-campaign"), 500);
    const question = document.querySelector<HTMLElement>(".app-confirm")!; expect(question).toBeTruthy();
    expect(clean(question.querySelector(".app-confirm-text")?.textContent)).toBe(`Prüffragen und Kriterien der Vorlage „${AROUNDHOME}“ für „Golden Leads“ übernehmen? Die jetzigen Fragen und Kriterien dieser Kampagne werden ersetzt. Bei „Woher haben Sie meine Daten?“ darf der Mitarbeiter dann einmal nachhaken.`);
    await click(byText(question, "button", "Übernehmen"), 1500);
    expect(keysOf("Golden Leads")).toEqual(ELEVEN);
    expect(campaignRow("Golden Leads")!.presetKey).toBe("aroundhome-pv-wp"); expect(campaignRow("Golden Leads")!.dataOriginFollowUp ?? null).toBeNull();
    expect((campaignRow("Golden Leads")!.criteria as Row[]).length).toBe(11); // seit v459 elf Kriterien
    expect(clean(dialog.querySelector(".cq-preset-now")?.textContent)).toBe(`Diese Kampagne nutzt die Vorlage „${AROUNDHOME}“.`);
    expect(pick().value).toBe("aroundhome-pv-wp");
    expect((dialog.querySelector(".cq-builtin-followup input") as HTMLInputElement).checked).toBe(true);
    expect(await followUp("Golden Leads")).toBe(true);
    // bewertet wird wie bei Aroundhome: nach dem einen Nachhaken nicht sofort K.-o. (ohne KI: bitte reinhören)
    expect(await originOf("Golden Leads")).toEqual({ answer: "unklar", note: "Der Kunde fragt, woher wir seine Daten haben: „woher haben Sie meine Daten“. Ob das eine Nachhaken gereicht hat, bitte reinhören." });
  }, 90_000);

  it("vorbelegt ist die Vorlage, die zum Namen passt – beim Wechsel der Kampagne neu; ohne Nachhaken steht kein Zusatz in der Rückfrage", async () => {
    await callProcedure("leadops.saveCallQaCampaign", { id: null, name: "Wattfox PV und WP", questions: OWN });
    await callProcedure("leadops.saveCallQaCampaign", { id: null, name: "Aroundhome Süd", questions: OWN });
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!;
    const choose = async (name: string) => { const select = dialog.querySelector('select[aria-label="Kampagne wählen"]') as HTMLSelectElement; await act(async () => { fireEvent.change(select, { target: { value: name } }); }); await settle(1200); };
    const pick = () => dialog.querySelector(".cq-preset-pick") as HTMLSelectElement;
    await choose("Wattfox PV und WP"); await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    expect(pick().value).toBe("wattfox-pv-wp");
    await act(async () => { fireEvent.change(pick(), { target: { value: "pv-hauskompass" } }); }); await settle(300);
    expect(pick().value).toBe("pv-hauskompass");
    await choose("Aroundhome Süd"); await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    expect(pick().value).toBe("aroundhome-pv-wp"); // die Wahl von eben gilt nicht für die nächste Kampagne
    await choose("Wattfox PV und WP"); await click(byText(dialog, "[role=tab]", /^Prüffragen/), 800);
    await click(dialog.querySelector(".cq-preset-campaign"), 500);
    const question = document.querySelector<HTMLElement>(".app-confirm")!;
    expect(clean(question.querySelector(".app-confirm-text")?.textContent)).toBe("Prüffragen und Kriterien der Vorlage „Wattfox – Photovoltaik & Wärmepumpe“ für „Wattfox PV und WP“ übernehmen? Die jetzigen Fragen und Kriterien dieser Kampagne werden ersetzt.");
    await click(byText(question, "button", "Abbrechen"), 400);
    expect(keysOf("Wattfox PV und WP").length).toBe(1); // abgebrochen: nichts geändert
  }, 90_000);

  it("„einmal nachhaken“ stellt sich nicht still um: Umbenennen und „Neue Kampagne“ vom Dialer", async () => {
    // Kampagne „Aroundhome“ ohne Vorlagen-Bezug: der Name trägt – nach dem Umbenennen hält die Kampagne es selbst fest
    await callProcedure("leadops.saveCallQaCampaign", { id: null, name: "Aroundhome", questions: OWN });
    expect(campaignRow("Aroundhome")!.dataOriginFollowUp ?? null).toBeNull(); expect(await followUp("Aroundhome")).toBe(true);
    await callProcedure("leadops.renameCallCampaign", { from: "Aroundhome", to: "Sommer Leads" });
    expect(campaignRow("Sommer Leads")!.dataOriginFollowUp).toBe(true); expect(await followUp("Sommer Leads")).toBe(true);
    // umgekehrt: ein Name mit „Aroundhome“ schaltet es nicht an
    await callProcedure("leadops.applyPresetToCampaign", { preset: "wattfox-pv-wp", campaign: "Wattfox Nord" });
    await callProcedure("leadops.renameCallCampaign", { from: "Wattfox Nord", to: "Aroundhome Nord" });
    expect(campaignRow("Aroundhome Nord")!.dataOriginFollowUp).toBe(false); expect(await followUp("Aroundhome Nord")).toBe(false);
    // Umbenennen über „Speichern“ mit neuem Namen
    const summer = campaignRow("Sommer Leads")!;
    await callProcedure("leadops.saveCallQaCampaign", { id: summer.id, name: "Herbst Leads", questions: OWN });
    expect(campaignRow("Herbst Leads")!.dataOriginFollowUp).toBe(true);
    // mit Vorlagen-Bezug braucht es keine eigene Einstellung – der Bezug zieht mit
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Golden Leads" });
    await callProcedure("leadops.renameCallCampaign", { from: "Golden Leads", to: "Gold Nord" });
    expect(campaignRow("Gold Nord")!.presetKey).toBe("aroundhome-pv-wp"); expect(campaignRow("Gold Nord")!.dataOriginFollowUp ?? null).toBeNull(); expect(await followUp("Gold Nord")).toBe(true);
    // eigene Fragen oder eigene Kriterien lösen den Vorlagen-Bezug – das Nachhaken bleibt als eigene Einstellung
    await callProcedure("leadops.saveCallQaCampaign", { id: null, name: "Gold Nord", questions: OWN });
    expect(campaignRow("Gold Nord")).toMatchObject({ presetKey: null, dataOriginFollowUp: true }); expect(await followUp("Gold Nord")).toBe(true);
    expect((await callProcedure("leadops.callQaCampaignSummary", { campaign: "Gold Nord" }) as { presetLabel: string | null }).presetLabel).toBeNull();
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Silber Leads" });
    expect((await callProcedure("leadops.callQaCampaignSummary", { campaign: "Silber Leads" }) as { presetLabel: string | null }).presetLabel).toBe(AROUNDHOME);
    const criteria = (campaignRow("Silber Leads")!.criteria as Row[]).map((criterion, index) => ({ ...criterion, weight: index === 0 ? criterion.weight + 1 : criterion.weight }));
    await callProcedure("leadops.saveCallQaCampaignCriteria", { name: "Silber Leads", criteria, instructions: null });
    expect(campaignRow("Silber Leads")).toMatchObject({ presetKey: null, dataOriginFollowUp: true }); expect(await followUp("Silber Leads")).toBe(true);
    // „Neue Kampagne“ unter „Kampagnen vom Dialer“ übernimmt die Regeln – auch das Nachhaken
    const call = table("callRecords").find((row) => row.status === "bewertet" && row.transcript)!;
    Object.assign(call, { campaign: "Herbst Leads", dialerCampaign: "Dialer Gold" });
    const assigned = await callProcedure("leadops.assignDialerCampaign", { dialerName: "Dialer Gold", campaign: "Gold Neu", moveExisting: true }) as { created: boolean; inheritedFrom: string | null };
    expect(assigned).toMatchObject({ created: true, inheritedFrom: "Herbst Leads" });
    expect(campaignRow("Gold Neu")!.dataOriginFollowUp).toBe(true); expect(await followUp("Gold Neu")).toBe(true);
    expect((await originOf("Gold Neu")).answer).toBe("unklar"); // einmal nachhaken erlaubt
    expect(await originOf("Aroundhome Nord")).toEqual({ answer: "unklar", note: "Der Kunde fragt einmal, woher wir seine Daten haben („woher haben Sie meine Daten“), und macht danach weiter – bitte reinhören." }); // ohne Nachhaken – seit v496: einmal gefragt = bitte reinhören (nicht mehr sofort K.-o.)
  }, 90_000);
});
