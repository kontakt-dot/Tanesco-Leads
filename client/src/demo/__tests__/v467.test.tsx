import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 467 – Frage vom 09.12.: „Wenn ich jetzt beispielsweise noch Energieberatung, Wintergarten für Aroundhome einfügen möchte – wie mache ich das?“
 * und danach: „Ja, von Golden Leads kommen die – bereite das extra vor.“ Eine eigene Vorlage „Aroundhome – Energieberatung & Wintergarten“, „Gilt für“
 * mit den zwei Produkten und das Produkt bei Aroundhome aus dem Namen der Lead-Kategorie. Alle Namen und Nummern sind erfundene der Vorschau.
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
const ELEVEN = ["hauskompass_genannt", "eigentuemer", "interesse_produkt", "bedarf_energieberatung", "bedarf_wintergarten", "umsetzung_6_monate", "satz_bei_unsicherheit", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"];
const LABEL = "Aroundhome – Energieberatung & Wintergarten"; const CAMPAIGN = "Aroundhome Energieberatung und Wintergarten";
const talk = (ask: string, need: string) => ["Mitarbeiter: Guten Tag, hier ist Maya Becker von HausKompass. " + ask, "Kunde: Ja, gerne.", "Mitarbeiter: Sind Sie Eigentümer des Hauses?", "Kunde: Ja, ich bin Eigentümer.", ...need.split("|"), "Mitarbeiter: Wann möchten Sie umsetzen?", "Kunde: In zwei Monaten.", "Mitarbeiter: Passt ein Termin bei Ihnen vor Ort?", "Kunde: Ja, gerne, nächste Woche.", "Mitarbeiter: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden.", "Kunde: Passt.", "Mitarbeiter: Liegt Ihnen noch etwas am Herzen?", "Kunde: Nein, alles gut."].join("\n");
const WINTER = talk("Sie hatten sich für einen Wintergarten interessiert – besteht noch Interesse?", "Mitarbeiter: Was planen Sie?|Kunde: Einen Warmwintergarten, etwa zwanzig Quadratmeter.");
const ENERGY = talk("Sie hatten sich für eine Energieberatung interessiert – besteht noch Interesse?", "Mitarbeiter: Worum geht es Ihnen dabei?|Kunde: Wir wollen das Haus sanieren und brauchen dafür Fördermittel.");

describe("Version 467 – Aroundhome: Energieberatung und Wintergarten", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Vorlagen: eine vierte Karte – „Als Kampagne anlegen“ legt eine eigene Kampagne an, alle anderen Kampagnen bleiben, wie sie sind", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000);
    expect(clean(byText(root, ".gs-nav", /^Vorlagen/)?.textContent)).toContain("7 fertige Vorlagen"); // v485: dazu Wärmekraft; v498: dazu Hyper Energie Solutions; v526: dazu Alarmanlage & Treppenlift
    await click(byText(root, ".gs-nav", /^Vorlagen/));
    const cards = () => Array.from(root.querySelectorAll<HTMLElement>(".gs-preset"));
    expect(cards().map((card) => clean(card.querySelector(".gs-preset-text > b")?.textContent))).toEqual(["Photovoltaik & Wärmepumpe – HausKompass", "Wattfox – Photovoltaik & Wärmepumpe", "Aroundhome – Photovoltaik & Wärmepumpe", LABEL, "Aroundhome – Alarmanlage & Treppenlift" /* v526 */, "Wärmekraft – Wärmepumpe" /* v485 */, "Hyper Energie Solutions – Photovoltaik" /* v498 */]);
    const text = clean(cards()[3].textContent);
    expect(text).toContain("Für eine eigene Kampagne – die Leads gehen an Aroundhome.");
    for (const point of ["HausKompass genannt", "Eigentümer", "Interesse an einer Energieberatung oder einem Wintergarten (eines reicht, K.-o.)", "Energieberatung: Anlass geklärt", "Wintergarten: Vorhaben geklärt", "Umsetzung in höchstens 6 Monaten, am besten in 1 bis 3", "Einverstanden mit einem Vor-Ort-Termin", "Aroundhome meldet sich telefonisch („telefonisch“, „ruft Sie an“ oder „Anruf“, Stelle egal)" /* v484, v513 */, "„Liegt Ihnen noch etwas am Herzen?“", "Nach einem Nein höchstens zweimal nachgehakt"]) expect(text, point).toContain(point);
    expect(text).toContain("11 Kriterien, 11 Prüffragen");
    expect(byText(cards()[3], "button", "Vorlage übernehmen")).toBeUndefined(); // nie für alles – nur als eigene Kampagne
    expect(clean(cards()[3].querySelector(".gs-preset-campaign")?.textContent)).toBe("Als Kampagne anlegen");
    const before = JSON.stringify(table("callQaCampaigns")); const settingsBefore = JSON.stringify(table("callQaConfigs"));
    await click(cards()[3].querySelector(".gs-preset-campaign"));
    await confirm("Anlegen");
    expect(keysOf(CAMPAIGN)).toEqual(ELEVEN); expect(campaignOf(CAMPAIGN)).toMatchObject({ presetKey: "aroundhome-energie-wintergarten" });
    expect(campaignOf(CAMPAIGN)!.criteria.map((item: Row) => item.weight).reduce((sum: number, weight: number) => sum + weight, 0)).toBe(100);
    // an den laufenden Kampagnen und am Standard hat sich nichts geändert
    expect(JSON.stringify(table("callQaCampaigns").filter((row) => row.name !== CAMPAIGN))).toBe(before); expect(JSON.stringify(table("callQaConfigs"))).toBe(settingsBefore);
    await until(() => clean(cards()[3]?.querySelector(".gs-preset-campaign")?.textContent) === `Kampagne „${CAMPAIGN}“ gibt es schon`);
    expect((cards()[3].querySelector(".gs-preset-campaign") as HTMLButtonElement).disabled).toBe(true);
    expect(clean(cards()[2].querySelector(".gs-preset-campaign")?.textContent)).toBe("Als Kampagne anlegen"); // die Karte für Photovoltaik & Wärmepumpe bleibt, wie sie ist
  }, 60_000);

  it("Neue Kampagne: Ein Name mit „Wintergarten“ oder „Energieberatung“ startet mit der neuen Vorlage – „Wattfox …“ und „Aroundhome …“ wie bisher; „Gilt für“ kennt die zwei Produkte", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    const name = () => dialog.querySelector('input[aria-label="Name der neuen Kampagne"]');
    const offered = () => clean(dialog.querySelector(".cq-new-preset")?.textContent);
    await type(name(), "Golden Leads Wintergarten"); expect(offered()).toBe(`Startet mit der Vorlage „${LABEL}“`);
    await type(name(), "Wattfox Wintergarten"); expect(offered()).toBe("Startet mit der Vorlage „Wattfox – Photovoltaik & Wärmepumpe“");
    await type(name(), "Aroundhome Süd"); expect(offered()).toBe("Startet mit der Vorlage „Aroundhome – Photovoltaik & Wärmepumpe“");
    await type(name(), "Herbst Test"); expect(dialog.querySelector(".cq-new-preset")).toBeNull();
    await type(name(), "Golden Leads Energieberatung"); expect(offered()).toBe(`Startet mit der Vorlage „${LABEL}“`);
    await click(byText(dialog, "button", "Anlegen"), 1200);
    expect(keysOf("Golden Leads Energieberatung")).toEqual(ELEVEN); expect(campaignOf("Golden Leads Energieberatung")?.presetKey).toBe("aroundhome-energie-wintergarten");
    // Prüffragen der neuen Kampagne: „Gilt für“ mit allen vier Produkten; die zwei Fragen je Produkt sind schon richtig eingestellt
    await until(() => /^11Prüffragen/.test(clean(byText(dialog, ".cq-fact", /Prüffragen/)?.textContent)));
    expect(clean(byText(dialog, ".cq-fact", /Prüffragen/)?.textContent)).toBe("11Prüffragen3 K.-o. · 3 Pflicht · 2 Prüfen · 3 Info");
    await click(byText(dialog, ".cq-tabs button", /^Prüffragen/));
    await until(() => dialog.querySelectorAll('select[aria-label="Gilt für"]').length === 11);
    const scopes = () => Array.from(dialog.querySelectorAll<HTMLSelectElement>('select[aria-label="Gilt für"]'));
    expect(scopes()).toHaveLength(11);
    expect(Array.from(scopes()[0].options).map((option) => clean(option.textContent))).toEqual(["gilt immer", "nur Photovoltaik", "nur Wärmepumpe", "nur Energieberatung", "nur Wintergarten", "nur Alarmanlage", "nur Treppenlift" /* v526 */]);
    expect(scopes().map((select) => select.value)).toEqual(["", "", "", "energieberatung", "wintergarten", "", "", "", "", "", ""]);
    expect(clean(dialog.querySelector(".cq-preset-now")?.textContent)).toBe(`Diese Kampagne nutzt die Vorlage „${LABEL}“.`);
    expect((dialog.querySelector(".cq-preset-pick") as HTMLSelectElement).value).toBe("aroundhome-energie-wintergarten");
    expect(Array.from((dialog.querySelector(".cq-preset-pick") as HTMLSelectElement).options).map((option) => clean(option.textContent))).toContain(LABEL);
    // eine Frage auf „nur Wintergarten“ stellen und speichern – der Wert bleibt
    await act(async () => { fireEvent.change(scopes()[9], { target: { value: "wintergarten" } }); }); await settle(300);
    await click(dialog.querySelector(".cq-save-questions"), 1200);
    expect(campaignOf("Golden Leads Energieberatung")!.questions.map((question: Row) => question.onlyFor ?? null)).toEqual([null, null, null, "energieberatung", "wintergarten", null, null, null, null, "wintergarten", null]);
  }, 90_000);

  it("Bewertung in der Vorschau: je Produkt wird ein gutes Gespräch grün – die Frage zum anderen Produkt entfällt", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-energie-wintergarten", campaign: CAMPAIGN });
    const config = table("callQaConfigs")[0]; config.trainingMode = false; config.autoDeliver = false;
    const evaluate = async (transcript: string) => {
      const made = await callProcedure("leadops.simulateCall", { transcript, publicId: null, agentName: "Maya Becker" }) as { callId: number };
      const row = table("callRecords").find((call) => call.id === made.callId)!;
      Object.assign(row, { campaign: CAMPAIGN, qualificationAnswers: null, provider: "ondialer" });
      await callProcedure("leadops.reevaluateCall", { callId: row.id });
      return table("callRecords").find((call) => call.id === made.callId)!;
    };
    const winter = await evaluate(WINTER);
    expect(Object.keys(winter.qualificationAnswers).filter((key) => !key.startsWith("_")).sort()).toEqual([...ELEVEN].sort());
    expect(winter.qualificationAnswers.bedarf_energieberatung).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Energieberatung." });
    expect(winter.qualificationAnswers.bedarf_wintergarten.answer).toBe("ja"); expect(winter.qualificationAnswers.bedarf_wintergarten.note ?? "").not.toContain("Entfällt");
    expect(winter).toMatchObject({ decision: "freigegeben", status: "bewertet" });
    const energy = await evaluate(ENERGY);
    expect(energy.qualificationAnswers.bedarf_wintergarten).toEqual({ answer: "ja", note: "Entfällt – im Gespräch geht es nicht um Wintergarten." });
    expect(energy.qualificationAnswers.bedarf_energieberatung).toEqual({ answer: "ja", note: "Der Anlass für die Energieberatung wurde besprochen" });
    expect(energy.decision).toBe("freigegeben");
    // ohne das Wort „telefonisch“ am Ende wird nichts freigegeben
    const noWord = await evaluate(WINTER.replace("wird sich telefonisch bei Ihnen melden", "wird sich bei Ihnen melden"));
    expect(noWord.qualificationAnswers.anruf_aroundhome.answer).not.toBe("ja"); expect(noWord.decision).not.toBe("freigegeben");
    // das Gespräch zeigt bei den zwei Fragen, für welches Produkt sie gelten
    const detail = await callProcedure("leadops.getCall", { callId: winter.id }) as { questions?: Array<{ key: string; onlyFor?: string | null }> };
    expect((detail.questions ?? []).filter((item) => item.onlyFor).map((item) => [item.key, item.onlyFor])).toEqual([["bedarf_energieberatung", "energieberatung"], ["bedarf_wintergarten", "wintergarten"], ["_reetdach", "photovoltaik"] /* v484: eingebaute Frage, entfällt ohne Photovoltaik */]);
  }, 60_000);

  it("Schnittstelle: Unter „Produkt bei Aroundhome“ steht für die Kategorie, was die Software nimmt – Wintergärten als Wintergarten (538); kennt sie kein Produkt, sagt sie es", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    const buttons = () => Array.from(root.querySelectorAll("button"));
    const hintFor = async (category: RegExp) => {
      await click(byText(root, "button", category));
      // der Knopf „Endpoint hinzufügen“ gleich unter dieser Kategorie
      const at = buttons().findIndex((button) => category.test(clean(button.textContent))); expect(at).toBeGreaterThanOrEqual(0);
      await click(buttons().slice(at + 1).find((button) => clean(button.textContent) === "Endpoint hinzufügen"));
      const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
      expect(clean(editor.querySelector("h2")?.textContent)).toMatch(new RegExp(`^Neuer Endpoint · ${category.source.replace(/^\^/, "")}`));
      await click(editor.querySelector(".ig-aroundhome-template"));
      const product = editor.querySelector(".ig-aroundhome-product") as HTMLSelectElement;
      expect(product.value).toBe(""); expect(clean(product.options[0].textContent)).toBe("aus der Lead-Kategorie");
      const text = clean(editor.querySelector(".ig-aroundhome-product-hint")?.textContent);
      const fieldmap = clean(editor.querySelector(".ig-aroundhome-fieldmap")?.textContent);
      await click(byText(editor, "button", "Schließen"));
      await click(byText(root, "button", category)); // wieder zuklappen
      return { text, fieldmap };
    };
    const winter = await hintFor(/^Wintergärten/);
    expect(winter.text).toBe("Aus der Lead-Kategorie: „Wintergärten“ geht als Wintergarten (538) an Aroundhome.");
    expect(winter.fieldmap).toContain("Für „Wintergarten“ gibt es bei Aroundhome keinen Fragebogen – es gehen Kontaktdaten, URL und Notiz mit");
    expect((await hintFor(/^Photovoltaik(?! Gewerbe)/)).text).toBe("Aus der Lead-Kategorie: Photovoltaik geht als Solaranlagen (30), Wärmepumpe als Heizung (586), beides als Solaranlagen.");
    const windows = await hintFor(/^Fenster/);
    expect(windows.text).toBe("Aus der Lead-Kategorie: Photovoltaik geht als Solaranlagen (30), Wärmepumpe als Heizung (586), beides als Solaranlagen. Für „Fenster“ kennt die Software kein Produkt von Aroundhome – bitte oben eines wählen, sonst geht kein Lead raus.");
    expect(windows.fieldmap).toBe("");
  }, 90_000);
});
