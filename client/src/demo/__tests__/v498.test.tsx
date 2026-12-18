import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { HYPER_PRESET, WAERMEKRAFT_PRESET } from "../../../../shared/call-qa-presets";

/**
 * Version 498 – die Wünsche vom 13.12. in der Vorschau: Wärmekraft mit HausKompass am Anfang und Wärmekraft am Ende, die neue Vorlage
 * „Hyper Energie Solutions – Photovoltaik“, die Plattform-Karten in der Farbe ihres Logos. Alle Namen und Gespräche sind erfunden.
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
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
const confirm = async (label: string) => { const dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]'); expect(dialog).toBeTruthy(); await click(Array.from(dialog!.querySelectorAll("button")).find((button) => clean(button.textContent) === label), 900); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const campaignOf = (name: string) => table("callQaCampaigns").find((row) => row.name === name);

const WK_GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Lena Berg von Haus Campus. Sie hatten sich für eine Wärmepumpe interessiert – besteht noch Interesse?",
  "Kunde: Ja, gerne.",
  "Mitarbeiter: Sind Sie Eigentümer des Hauses?",
  "Kunde: Ja, das Haus gehört uns.",
  "Mitarbeiter: Ist es ein Einfamilienhaus, freistehend?",
  "Kunde: Ja, ein freistehendes Einfamilienhaus, Baujahr 1985, etwa 140 Quadratmeter.",
  "Mitarbeiter: Womit heizen Sie heute, und wie alt ist die Heizung?",
  "Kunde: Mit Gas, die Heizung ist 20 Jahre alt.",
  "Mitarbeiter: Wann möchten Sie starten?",
  "Kunde: So schnell wie möglich.",
  "Mitarbeiter: Die Firma Werme Kraft meldet sich dann telefonisch bei Ihnen. Ist das in Ordnung?",
  "Kunde: Ja, okay.",
].join("\n");
const HY_GOOD = [
  "Mitarbeiter: Guten Tag, hier ist Tom Weber. Sie hatten sich für eine Photovoltaikanlage interessiert.",
  "Kunde: Ja, genau.",
  "Mitarbeiter: Wie hoch ist Ihr Stromverbrauch im Jahr ungefähr?",
  "Kunde: So etwa 4.000 Kilowattstunden.",
  "Mitarbeiter: Was für ein Dach haben Sie, und ist das Haus freistehend?",
  "Kunde: Ein Satteldach, freistehend, ein Einfamilienhaus.",
  "Mitarbeiter: Gibt es schon eine Photovoltaikanlage? Und sind Sie Eigentümer?",
  "Kunde: Noch keine Anlage. Ja, ich bin Eigentümer.",
  "Mitarbeiter: Wann möchten Sie umsetzen, und wie viele Angebote möchten Sie?",
  "Kunde: So schnell wie möglich, gerne drei Angebote.",
].join("\n");

describe("Version 498 – Wärmekraft, Hyper Energie Solutions und die Plattform-Karten", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v498.1 Vorlagen: eine sechste Karte „Hyper Energie Solutions – Photovoltaik“ – „Als Kampagne anlegen“ legt die Kampagne mit den acht Fragen an", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000);
    expect(clean(byText(root, ".gs-nav", /^Vorlagen/)?.textContent)).toContain("7 fertige Vorlagen"); // v526: dazu Alarmanlage & Treppenlift
    await click(byText(root, ".gs-nav", /^Vorlagen/));
    const cards = () => Array.from(root.querySelectorAll<HTMLElement>(".gs-preset"));
    expect(cards()).toHaveLength(7); // v526: dazu „Aroundhome – Alarmanlage & Treppenlift“
    const card = () => cards()[6]; // v526: davor „Aroundhome – Alarmanlage & Treppenlift“
    expect(clean(card().querySelector(".gs-preset-text > b")?.textContent)).toBe("Hyper Energie Solutions – Photovoltaik");
    const text = clean(card().textContent);
    expect(text).toContain("Für eine eigene Kampagne – die Leads gehen an Hyper Energie Solutions.");
    for (const point of ["Stromverbrauch mindestens 2.500 kWh im Jahr", "Entscheider", "Abgefragt: Dachart, Hausart, Gebäudetyp"]) expect(text, point).toContain(point);
    expect(text).toContain("8 Kriterien, 8 Prüffragen");
    expect(clean(cards()[5].textContent)).toContain("9 Kriterien, 9 Prüffragen"); // Wärmekraft: dazu HausKompass am Anfang und Wärmekraft am Ende
    const before = JSON.stringify(table("callQaCampaigns"));
    await click(card().querySelector(".gs-preset-campaign"));
    await confirm("Anlegen");
    expect((campaignOf("Hyper Energie Solutions")?.questions ?? []).map((question: Row) => question.key)).toEqual(HYPER_PRESET.questions.map((question) => question.key));
    expect(campaignOf("Hyper Energie Solutions")).toMatchObject({ presetKey: "hyper-energie-pv" });
    expect(JSON.stringify(table("callQaCampaigns").filter((row) => row.name !== "Hyper Energie Solutions"))).toBe(before);
  }, 90_000);

  it("v498.2 Bewertung: Wärmekraft – „Haus Campus“ am Anfang und „Werme Kraft“ am Ende zählen; ohne Wärmekraft am Ende zurückgewiesen. Hyper – 4.000 kWh grün, 2.000 kWh zurückgewiesen", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "waermekraft-wp", campaign: "Wärmekraft" });
    await callProcedure("leadops.applyPresetToCampaign", { preset: "hyper-energie-pv", campaign: "Hyper Energie Solutions" });
    const config = table("callQaConfigs")[0]; config.trainingMode = false; config.autoDeliver = false;
    const evaluate = async (campaign: string, transcript: string) => {
      const made = await callProcedure("leadops.simulateCall", { transcript, publicId: null, agentName: "Lena Berg" }) as { callId: number };
      const row = table("callRecords").find((call) => call.id === made.callId)!;
      Object.assign(row, { campaign, qualificationAnswers: null, provider: "ondialer" });
      await callProcedure("leadops.reevaluateCall", { callId: row.id });
      return table("callRecords").find((call) => call.id === made.callId)!;
    };
    const good = await evaluate("Wärmekraft", WK_GOOD);
    expect(Object.keys(good.qualificationAnswers).filter((key) => !key.startsWith("_")).sort()).toEqual(WAERMEKRAFT_PRESET.questions.map((question) => question.key).sort());
    expect(good.qualificationAnswers.hauskompass_genannt.answer).toBe("ja"); expect(good.qualificationAnswers.waermekraft_genannt.answer).toBe("ja");
    expect(good).toMatchObject({ decision: "freigegeben", status: "bewertet" });
    const missing = await evaluate("Wärmekraft", WK_GOOD.replace("Die Firma Werme Kraft meldet sich", "Ein Fachbetrieb meldet sich"));
    expect(missing.decision).toBe("zurueckgewiesen"); expect(missing.qualificationAnswers.waermekraft_genannt.answer).toBe("nein");
    const pv = await evaluate("Hyper Energie Solutions", HY_GOOD);
    expect(pv.decision).toBe("freigegeben"); expect(pv.qualificationAnswers.stromverbrauch_2500.answer).toBe("ja");
    const small = await evaluate("Hyper Energie Solutions", HY_GOOD.replace("So etwa 4.000 Kilowattstunden.", "Nur etwa 2.000 Kilowattstunden."));
    expect(small.decision).toBe("zurueckgewiesen"); expect(small.qualificationAnswers.stromverbrauch_2500.answer).toBe("nein");
  }, 90_000);

  it("v498.3 Plattformen: die Karte von Aroundhome hat die Farbe ihres Logos (ohne lesbares Profilbild das Grün von aroundhome.de); oben links das Logo oder die zwei Buchstaben", async () => {
    const root = await open("page=Statistik&view=Integrationen&period=last_30"); await until(() => root.querySelectorAll(".pr-card").length > 0);
    const cards = Array.from(root.querySelectorAll<HTMLElement>(".pr-card"));
    const aroundhome = cards.find((card) => /aroundhome/i.test(card.getAttribute("aria-label") ?? ""));
    if (aroundhome) {
      expect(aroundhome.className).toContain("has-brand"); expect(aroundhome.dataset.brand).toBe("#028062"); // in der Testumgebung lässt sich kein Bild lesen – dann gilt die Farbe aus dem Netz
      const mark = aroundhome.querySelector(".pr-card-head .pr-mark")!;
      expect(mark.querySelector("img.avatar-img") ? mark.className : clean(mark.textContent)).toMatch(/has-picture|^Ar$/);
    }
    for (const card of cards.filter((item) => item.classList.contains("is-own"))) expect(card.querySelector(".pr-card-head .pr-mark svg")).toBeTruthy(); // eigene Schnittstelle: Zeichen bleibt
  }, 90_000);
});
