import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 485 – neuer Kunde Wärmekraft GmbH (11.12.): eine eigene Vorlage „Wärmekraft – Wärmepumpe“ nach den Filterkriterien des Kunden.
 * Alle Namen und Gespräche sind erfundene der Vorschau.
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
const SEVEN = ["hauskompass_genannt", "interesse_waermepumpe", "eigentuemer", "umsetzung_6_monate", "angaben_haus", "angaben_heizung", "angaben_wunsch", "uebergabe_fachbetrieb", "waermekraft_genannt"]; // v498: dazu HausKompass am Anfang und Wärmekraft am Ende
const LABEL = "Wärmekraft – Wärmepumpe"; const CAMPAIGN = "Wärmekraft";
const GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Lena Berg von HausKompass. Sie hatten sich für eine Wärmepumpe interessiert – besteht noch Interesse?", // v498: Pflicht
  "Kunde: Ja, gerne.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, das Haus gehört uns.",
  "Mitarbeiter: Ist es ein Einfamilienhaus, freistehend?",
  "Kunde: Ja, ein freistehendes Einfamilienhaus, Baujahr 1985, etwa 140 Quadratmeter.",
  "Mitarbeiter: Womit heizen Sie heute, und wie alt ist die Heizung?",
  "Kunde: Mit Gas, die Heizung ist 20 Jahre alt.",
  "Mitarbeiter: Wie viele Personen leben im Haushalt, und soll Solar dazukommen?",
  "Kunde: Vier Personen. Solar weiß ich noch nicht.",
  "Mitarbeiter: Wann möchten Sie starten?",
  "Kunde: So schnell wie möglich.",
  "Mitarbeiter: Ein Fachbetrieb für Wärmepumpen, die Firma Wärmekraft, meldet sich dann telefonisch bei Ihnen. Ist das in Ordnung?", // v498: Pflicht
  "Kunde: Ja, okay.",
].join("\n");

describe("Version 485 – Vorlage „Wärmekraft – Wärmepumpe“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v485.1 Vorlagen: eine fünfte Karte – „Als Kampagne anlegen“ legt die Kampagne „Wärmekraft“ an, alle anderen Kampagnen bleiben, wie sie sind", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000);
    expect(clean(byText(root, ".gs-nav", /^Vorlagen/)?.textContent)).toContain("7 fertige Vorlagen"); // v498: dazu Hyper Energie Solutions; v526: dazu Alarmanlage & Treppenlift
    await click(byText(root, ".gs-nav", /^Vorlagen/));
    const cards = () => Array.from(root.querySelectorAll<HTMLElement>(".gs-preset"));
    expect(cards()).toHaveLength(7); // v526: dazu „Aroundhome – Alarmanlage & Treppenlift“
    const card = () => cards()[5]; // v526: davor „Aroundhome – Alarmanlage & Treppenlift“
    expect(clean(card().querySelector(".gs-preset-text > b")?.textContent)).toBe(LABEL);
    const text = clean(card().textContent);
    expect(text).toContain("Für eine eigene Kampagne – die Leads gehen an die Wärmekraft GmbH.");
    for (const point of ["Interesse an einer Wärmepumpe (welche, ist egal)", "Eigentümer", "Projektstart in höchstens 6 Monaten (so schnell wie möglich, in 1 bis 3 oder 3 bis 6 Monaten)", "Abgefragt: aktuelle Heizung und ihr Alter", "Ein Fachbetrieb meldet sich – Kunde einverstanden (erst nur zur Auswertung)"]) expect(text, point).toContain(point);
    expect(text).toContain("9 Kriterien, 9 Prüffragen"); // v498: HausKompass am Anfang, Wärmekraft am Ende
    expect(byText(card(), "button", "Vorlage übernehmen")).toBeUndefined(); // nur als eigene Kampagne
    const before = JSON.stringify(table("callQaCampaigns")); const settingsBefore = JSON.stringify(table("callQaConfigs"));
    await click(card().querySelector(".gs-preset-campaign"));
    await confirm("Anlegen");
    expect(keysOf(CAMPAIGN)).toEqual(SEVEN); expect(campaignOf(CAMPAIGN)).toMatchObject({ presetKey: "waermekraft-wp" });
    expect(campaignOf(CAMPAIGN)!.criteria.map((item: Row) => item.weight).reduce((sum: number, weight: number) => sum + weight, 0)).toBe(100);
    expect(JSON.stringify(table("callQaCampaigns").filter((row) => row.name !== CAMPAIGN))).toBe(before); expect(JSON.stringify(table("callQaConfigs"))).toBe(settingsBefore);
    await until(() => clean(card()?.querySelector(".gs-preset-campaign")?.textContent) === `Kampagne „${CAMPAIGN}“ gibt es schon`);
    expect((card().querySelector(".gs-preset-campaign") as HTMLButtonElement).disabled).toBe(true);
  }, 90_000);

  it("v485.2 Neue Kampagne mit „Wärmekraft“ im Namen startet mit der Vorlage; die Bewertung: gutes Gespräch grün, Mieter zurückgewiesen", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    await type(dialog.querySelector('input[aria-label="Name der neuen Kampagne"]'), "Wärmekraft Süd");
    expect(clean(dialog.querySelector(".cq-new-preset")?.textContent)).toBe(`Startet mit der Vorlage „${LABEL}“`);
    cleanup();
    await callProcedure("leadops.applyPresetToCampaign", { preset: "waermekraft-wp", campaign: CAMPAIGN });
    const config = table("callQaConfigs")[0]; config.trainingMode = false; config.autoDeliver = false;
    const evaluate = async (transcript: string) => {
      const made = await callProcedure("leadops.simulateCall", { transcript, publicId: null, agentName: "Lena Berg" }) as { callId: number };
      const row = table("callRecords").find((call) => call.id === made.callId)!;
      Object.assign(row, { campaign: CAMPAIGN, qualificationAnswers: null, provider: "ondialer" });
      await callProcedure("leadops.reevaluateCall", { callId: row.id });
      return table("callRecords").find((call) => call.id === made.callId)!;
    };
    const good = await evaluate(GOOD);
    expect(Object.keys(good.qualificationAnswers).filter((key) => !key.startsWith("_")).sort()).toEqual([...SEVEN].sort());
    expect(good).toMatchObject({ decision: "freigegeben", status: "bewertet" });
    const renter = await evaluate(GOOD.replace("Ja, das Haus gehört uns.", "Nein, ich bin Mieter."));
    expect(renter.decision).toBe("zurueckgewiesen"); expect(renter.qualificationAnswers.eigentuemer.answer).toBe("nein");
    const late = await evaluate(GOOD.replace("So schnell wie möglich.", "In mehr als 12 Monaten."));
    expect(late.decision).toBe("zurueckgewiesen"); expect(late.qualificationAnswers.umsetzung_6_monate.answer).toBe("nein");
  }, 90_000);

  it("v485.3 Auslieferungsverteilung: „Kunde“ und „Lieferant & Auslieferung“ oben wie die Blöcke; ein Kunde mit einer Zeile hat Lieferant und Auslieferung in der Mittelspalte", async () => {
    // Wünsche vom 11.12.: „unten bei Around Home, OnDialer und Around Home so weit links – das verwirrt mich“ und „Kunde, Lieferant und Auslieferung sollen oben so aussehen wie rechts“
    const categories = await callProcedure("leadops.listCategories", undefined) as Array<{ id: number; name: string }>;
    const alarm = categories.find((category) => category.name === "Alarmanlagen"); expect(alarm).toBeTruthy();
    window.localStorage.setItem("tanesco.dashboard-categories", JSON.stringify([alarm!.id]));
    const root = await open("page=Dashboard&period=all", 3500); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const top = Array.from(section.querySelectorAll("thead tr.db-head-groups th"));
    expect(top.map((th) => [clean(th.textContent), th.className])).toEqual([["Kunde", "db-th-top"], ["Lieferant", "db-th-top"], ["Auslieferung", "db-th-top"], ["Lead-Kategorie", "db-th-top"] /* v492: getrennt */, ["Beim Käufer angekommen", "db-gh is-angekommen"], ["Nicht genommen", "db-gh is-nicht db-g-start"], ["Rückmeldung und Geld", "db-gh is-geld db-g-start"], ["Kontingent", "db-gh is-kontingent db-g-start"] /* v527; v584: ganz rechts */]);
    expect(top.slice(0, 4).map((th) => th.getAttribute("rowspan"))).toEqual(["2", "2", "2", "2"]);
    const only = Array.from(section.querySelectorAll("tbody tr.db-group-only")); expect(only.length).toBeGreaterThan(0);
    for (const row of only) {
      const cells = row.querySelectorAll("td"); expect(cells[0].getAttribute("colspan")).toBeNull();
      expect(clean(cells[3].querySelector(".db-cat .dash-pill")?.textContent)).toBe("Alarmanlagen"); expect(cells[0].querySelector(".dash-pill")).toBeNull(); // v492: die Kategorie direkt vor den Zahlen
      expect(cells[0].querySelector(".db-supply-name")).toBeNull();
      expect(clean(cells[1].querySelector(".db-supply-name")?.textContent)).not.toBe(""); expect(clean(cells[2].querySelector(".db-order-name")?.textContent)).not.toBe(""); // v492: Lieferant und Auslieferung nebeneinander
      expect(row.querySelectorAll("td.num:not(.db-quota-cell)" /* v527: dazu „Kontingent“ */)).toHaveLength(5);
    }
  }, 60_000);
});
