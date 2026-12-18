import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 526 – Wunsch vom 18.12.: „Bei Aroundhome … Alarmanlage, Treppenlifts – diese Leads will ich jetzt auch ausliefern über die Software.“
 * Eine eigene Vorlage „Aroundhome – Alarmanlage & Treppenlift“, „Gilt für“ mit den zwei Produkten, Eigentümer „Prüfen“ statt K.-o.
 * Alle Namen und Nummern sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
const confirm = async (label: string) => { const dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]'); expect(dialog).toBeTruthy(); await click(Array.from(dialog!.querySelectorAll("button")).find((button) => clean(button.textContent) === label), 900); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const campaignOf = (name: string) => table("callQaCampaigns").find((row) => row.name === name);
const keysOf = (campaign: string) => (campaignOf(campaign)?.questions ?? []).map((question: Row) => question.key);
const ELEVEN = ["hauskompass_genannt", "eigentuemer", "interesse_produkt", "bedarf_alarmanlage", "bedarf_treppenlift", "umsetzung_6_monate", "satz_bei_unsicherheit", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"];
const LABEL = "Aroundhome – Alarmanlage & Treppenlift"; const CAMPAIGN = "Aroundhome Alarmanlage und Treppenlift";
const talk = (ask: string, owner: string, need: string) => ["Mitarbeiter: Guten Tag, hier ist Maya Becker von HausKompass. " + ask, "Kunde: Ja, gerne.", "Mitarbeiter: Sind Sie Eigentümer des Hauses?", owner, ...need.split("|"), "Mitarbeiter: Wann möchten Sie umsetzen?", "Kunde: In zwei Monaten.", "Mitarbeiter: Passt ein Termin bei Ihnen vor Ort?", "Kunde: Ja, gerne, nächste Woche.", "Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.", "Kunde: Passt.", "Mitarbeiter: Liegt Ihnen noch etwas am Herzen?", "Kunde: Nein, alles gut."].join("\n");
const OWNER = "Kunde: Ja, ich bin Eigentümer."; const RENTER = "Kunde: Nein, wir wohnen zur Miete. Der Vermieter ist aber einverstanden.";
const LIFT_NEED = "Mitarbeiter: Für wen soll der Lift sein?|Kunde: Für meine Mutter, die Treppe ist kurvig.";
const LIFT = talk("Sie hatten sich für einen Treppenlift interessiert – besteht noch Interesse?", OWNER, LIFT_NEED);
const ALARM = talk("Sie hatten sich für eine Alarmanlage interessiert – besteht noch Interesse?", OWNER, "Mitarbeiter: Wo soll die Anlage hin?|Kunde: Ins Einfamilienhaus, am liebsten per Funk.");
const TENANT = talk("Sie hatten sich für einen Treppenlift interessiert – besteht noch Interesse?", RENTER, LIFT_NEED);

describe("Version 526 – Aroundhome: Alarmanlage und Treppenlift", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Einrichtung → Vorlagen: eine Karte neben den anderen Aroundhome-Vorlagen – „Als Kampagne anlegen“ legt eine eigene Kampagne an, alles andere bleibt", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000);
    expect(clean(byText(root, ".gs-nav", /^Vorlagen/)?.textContent)).toContain("7 fertige Vorlagen");
    await click(byText(root, ".gs-nav", /^Vorlagen/));
    const cards = () => Array.from(root.querySelectorAll<HTMLElement>(".gs-preset"));
    expect(cards().map((card) => clean(card.querySelector(".gs-preset-text > b")?.textContent))).toEqual(["Photovoltaik & Wärmepumpe – HausKompass", "Wattfox – Photovoltaik & Wärmepumpe", "Aroundhome – Photovoltaik & Wärmepumpe", "Aroundhome – Energieberatung & Wintergarten", LABEL, "Wärmekraft – Wärmepumpe", "Hyper Energie Solutions – Photovoltaik"]);
    const card = () => cards()[4];
    const text = clean(card().textContent);
    expect(text).toContain("Für eine eigene Kampagne – die Leads gehen an Aroundhome.");
    for (const point of ["HausKompass genannt", "Eigentümer oder Zustimmung des Eigentümers (Prüfen – bei Treppenlift und Alarmanlage geht es auch zur Miete)", "Interesse an einer Alarmanlage oder einem Treppenlift (eines reicht, K.-o.)", "Alarmanlage: Vorhaben geklärt", "Treppenlift: Bedarf geklärt", "Umsetzung in höchstens 6 Monaten, am besten in 1 bis 3", "Aroundhome meldet sich telefonisch"]) expect(text, point).toContain(point);
    expect(text).toContain("11 Kriterien, 11 Prüffragen");
    expect(byText(card(), "button", "Vorlage übernehmen")).toBeUndefined(); // nie für alles – nur als eigene Kampagne
    expect(clean(card().querySelector(".gs-preset-campaign")?.textContent)).toBe("Als Kampagne anlegen");
    const before = JSON.stringify(table("callQaCampaigns")); const settingsBefore = JSON.stringify(table("callQaConfigs"));
    await click(card().querySelector(".gs-preset-campaign"));
    await confirm("Anlegen");
    expect(keysOf(CAMPAIGN)).toEqual(ELEVEN); expect(campaignOf(CAMPAIGN)).toMatchObject({ presetKey: "aroundhome-alarmanlage-treppenlift" });
    expect(campaignOf(CAMPAIGN)!.criteria.map((item: Row) => item.weight).reduce((sum: number, weight: number) => sum + weight, 0)).toBe(100);
    expect(JSON.stringify(table("callQaCampaigns").filter((row) => row.name !== CAMPAIGN))).toBe(before); expect(JSON.stringify(table("callQaConfigs"))).toBe(settingsBefore);
    await until(() => clean(card()?.querySelector(".gs-preset-campaign")?.textContent) === `Kampagne „${CAMPAIGN}“ gibt es schon`);
    expect((card().querySelector(".gs-preset-campaign") as HTMLButtonElement).disabled).toBe(true);
    expect(clean(cards()[3].querySelector(".gs-preset-campaign")?.textContent)).toBe("Als Kampagne anlegen"); // Energieberatung & Wintergarten bleibt, wie sie ist
  }, 60_000);

  it("Neue Kampagne: Ein Name mit „Treppenlift“ oder „Alarmanlage“ startet mit der neuen Vorlage – „Gilt für“ kennt die zwei Produkte", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const name = () => dialog.querySelector('input[aria-label="Name der neuen Kampagne"]');
    const offered = () => clean(dialog.querySelector(".cq-new-preset")?.textContent);
    await type(name(), "Aroundhome Alarmanlage"); expect(offered()).toBe(`Startet mit der Vorlage „${LABEL}“`);
    await type(name(), "Wattfox Treppenlift"); expect(offered()).toBe("Startet mit der Vorlage „Wattfox – Photovoltaik & Wärmepumpe“");
    await type(name(), "Aroundhome Wintergarten"); expect(offered()).toBe("Startet mit der Vorlage „Aroundhome – Energieberatung & Wintergarten“");
    await type(name(), "Golden Leads Treppenlift"); expect(offered()).toBe(`Startet mit der Vorlage „${LABEL}“`);
    await click(byText(dialog, "button", "Anlegen"), 1200);
    expect(keysOf("Golden Leads Treppenlift")).toEqual(ELEVEN); expect(campaignOf("Golden Leads Treppenlift")?.presetKey).toBe("aroundhome-alarmanlage-treppenlift");
    // Prüffragen: Eigentümer ist „Prüfen“ – also 2 K.-o., 3 Pflicht, 3 Prüfen, 3 Info
    await until(() => /^11Prüffragen/.test(clean(byText(dialog, ".cq-fact", /Prüffragen/)?.textContent)));
    expect(clean(byText(dialog, ".cq-fact", /Prüffragen/)?.textContent)).toBe("11Prüffragen2 K.-o. · 3 Pflicht · 3 Prüfen · 3 Info");
    await click(byText(dialog, ".cq-tabs button", /^Prüffragen/));
    await until(() => dialog.querySelectorAll('select[aria-label="Gilt für"]').length === 11);
    const scopes = () => Array.from(dialog.querySelectorAll<HTMLSelectElement>('select[aria-label="Gilt für"]'));
    expect(Array.from(scopes()[0].options).map((option) => clean(option.textContent))).toEqual(["gilt immer", "nur Photovoltaik", "nur Wärmepumpe", "nur Energieberatung", "nur Wintergarten", "nur Alarmanlage", "nur Treppenlift"]);
    expect(scopes().map((select) => select.value)).toEqual(["", "", "", "alarmanlage", "treppenlift", "", "", "", "", "", ""]);
    expect(clean(dialog.querySelector(".cq-preset-now")?.textContent)).toBe(`Diese Kampagne nutzt die Vorlage „${LABEL}“.`);
    // eine Frage auf „nur Treppenlift“ stellen und speichern – der Wert bleibt
    await act(async () => { fireEvent.change(scopes()[9], { target: { value: "treppenlift" } }); }); await settle(300);
    await click(dialog.querySelector(".cq-save-questions"), 1200);
    expect(campaignOf("Golden Leads Treppenlift")!.questions.map((question: Row) => question.onlyFor ?? null)).toEqual([null, null, null, "alarmanlage", "treppenlift", null, null, null, null, "treppenlift", null]);
  }, 90_000);

  it("Bewertung in der Vorschau: je Produkt wird ein gutes Gespräch grün; ein Mieter geht zur Prüfung statt in die Zurückweisung", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-alarmanlage-treppenlift", campaign: CAMPAIGN });
    const config = table("callQaConfigs")[0]; config.trainingMode = false; config.autoDeliver = false;
    const evaluate = async (transcript: string) => {
      const made = await callProcedure("leadops.simulateCall", { transcript, publicId: null, agentName: "Maya Becker" }) as { callId: number };
      const row = table("callRecords").find((call) => call.id === made.callId)!;
      Object.assign(row, { campaign: CAMPAIGN, qualificationAnswers: null, provider: "ondialer" });
      await callProcedure("leadops.reevaluateCall", { callId: row.id });
      return table("callRecords").find((call) => call.id === made.callId)!;
    };
    const lift = await evaluate(LIFT);
    expect(Object.keys(lift.qualificationAnswers).filter((key) => !key.startsWith("_")).sort()).toEqual([...ELEVEN].sort());
    expect(lift.qualificationAnswers.bedarf_alarmanlage).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Alarmanlage." });
    expect(lift.qualificationAnswers.bedarf_treppenlift).toEqual({ answer: "ja", note: "Der Bedarf für den Treppenlift wurde besprochen" });
    expect(lift).toMatchObject({ decision: "freigegeben", status: "bewertet" });
    const alarm = await evaluate(ALARM);
    expect(alarm.qualificationAnswers.bedarf_treppenlift).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Treppenlift." });
    expect(alarm.qualificationAnswers.bedarf_alarmanlage).toEqual({ answer: "ja", note: "Das Vorhaben für die Alarmanlage wurde besprochen" });
    expect(alarm.decision).toBe("freigegeben");
    const tenant = await evaluate(TENANT);
    expect(tenant.qualificationAnswers.eigentuemer.answer).toBe("nein"); expect(tenant.decision).toBe("pruefen"); // bei Photovoltaik & Wärmepumpe wäre das ein K.-o.
    // ohne das Wort „telefonisch“ am Ende wird nichts freigegeben
    const noWord = await evaluate(LIFT.replace("wird sich telefonisch bei Ihnen melden", "wird sich bei Ihnen melden"));
    expect(noWord.decision).not.toBe("freigegeben");
  }, 60_000);
});
