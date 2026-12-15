import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AROUNDHOME } from "../../../../shared/aroundhome";

/**
 * Version 451 – Wünsche vom 08.12.: „Bau bei Gespräche eine neue Kampagne bzw. einen neuen Kunden ein – es geht um Aroundhome“, die Punkte dafür,
 * „wir müssen es trennen – bei der Einarbeitung will ich beide Kampagnen auswählen können oder nur eine“ und die Schnittstelle zu Aroundhome
 * (Doku „Inquiry API“, Heizung 586 = Wärmepumpe). Alle Namen und Nummern sind erfundene der Vorschau.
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
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(200); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
const confirm = async (label: string) => { const dialog = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]'); expect(dialog).toBeTruthy(); await click(Array.from(dialog!.querySelectorAll("button")).find((button) => clean(button.textContent) === label), 900); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const keysOf = (campaign: string) => (table("callQaCampaigns").find((row) => row.name === campaign)?.questions ?? []).map((question: Row) => question.key);
const FIVE = ["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken"]; // seit v452 neun, seit v459 elf Punkte

describe("Version 451 – Kampagne Aroundhome, Einarbeitung je Kampagne, Schnittstelle", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Vorlagen: „Aroundhome“ mit den fünf Punkten – „Als Kampagne anlegen“ legt sie an, danach steht „gibt es schon“", async () => {
    const root = await open("page=Gespräche&view=Einstellungen", 3000);
    await click(byText(root, ".gs-nav", /^Vorlagen/));
    const card = Array.from(root.querySelectorAll(".gs-preset")).find((node) => clean(node.textContent).includes("Aroundhome – Photovoltaik & Wärmepumpe"))!;
    expect(card).toBeTruthy();
    const text = clean(card.textContent);
    for (const point of ["Umsetzung in höchstens 6 Monaten", "Aroundhome meldet sich", "Einverstanden mit einem Vor-Ort-Termin", "Eigentümer", "HausKompass genannt", "Nach der Wärmepumpe gefragt (Hinweis für die Schulung)" /* v513, Entscheidung C */, "„Liegt Ihnen noch etwas am Herzen?“", "Nach einem Nein höchstens zweimal nachgehakt"]) expect(text).toContain(point);
    expect(text).toContain("11 Kriterien, 11 Prüffragen"); // seit v459 (v452: neun)
    expect(byText(card, "button", "Vorlage übernehmen")).toBeUndefined(); // nie für alles – nur als eigene Kampagne
    await click(card.querySelector(".gs-preset-campaign"));
    await confirm("Anlegen");
    expect(keysOf("Aroundhome")).toEqual(FIVE);
    await until(() => clean(root.querySelector(".gs-preset-campaign")?.textContent) === "Kampagne „Aroundhome“ gibt es schon");
    expect((root.querySelector(".gs-preset-campaign") as HTMLButtonElement).disabled).toBe(true);
  }, 60_000);

  it("Neue Kampagne mit „Aroundhome“ im Namen startet gleich mit der Vorlage – andere wie bisher", async () => {
    const root = await open("page=Gespräche", 3000);
    await click(byText(root, "button.cq-tool", /Einstellen/), 1200);
    const dialog = document.querySelector(".cq-dialog")!; expect(dialog).toBeTruthy();
    await type(dialog.querySelector('input[aria-label="Name der neuen Kampagne"]'), "Aroundhome Süd");
    expect(clean(dialog.querySelector(".cq-new-preset")?.textContent)).toBe("Startet mit der Vorlage „Aroundhome – Photovoltaik & Wärmepumpe“");
    await click(byText(dialog, "button", "Anlegen"), 1200);
    expect(keysOf("Aroundhome Süd")).toEqual(FIVE);
    expect(table("callQaCampaigns").find((row) => row.name === "Aroundhome Süd")?.presetKey).toBe("aroundhome-pv-wp");
    await type(dialog.querySelector('input[aria-label="Name der neuen Kampagne"]'), "Herbst Test");
    expect(dialog.querySelector(".cq-new-preset")).toBeNull();
  }, 60_000);

  it("Einarbeitung: „Gilt für“ – nur eine Kampagne anklicken, speichern; die Karte nennt sie und wählt „Beide“ oder eine", async () => {
    const config = table("callQaConfigs")[0]; config.trainingMode = true; config.trainingSince = new Date(Date.now() - 3_600_000);
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    // genau zwei Gespräche warten: eins aus Aroundhome, eins aus einer anderen Kampagne (was sonst wartet, ist für den Test schon entschieden)
    for (const row of table("callRecords")) if (row.decision === "pruefen" && row.decidedBy === "automatisch") row.decidedBy = "manuell";
    const waiting = table("callRecords").filter((row) => row.status === "bewertet" && !["test", "datei", "link"].includes(row.provider)).slice(0, 2);
    expect(waiting).toHaveLength(2);
    waiting.forEach((row, index) => Object.assign(row, { campaign: index === 0 ? "Aroundhome" : "Wattfox PV und WP", decision: "pruefen", decidedBy: "automatisch", aiDecision: "freigegeben", createdAt: new Date(), reviewedAt: null, reviewedByUserId: null }));
    let root = await open("page=Gespräche", 3000);
    await until(() => Boolean(root.querySelector(".tr-campaigns")));
    const chips = () => Array.from(root.querySelectorAll(".tr-campaigns button")).map((node) => clean(node.textContent));
    expect(chips()[0]).toBe("Beide"); expect(chips()).toContain("Aroundhome1");
    await click(byText(root, ".tr-campaigns button", /^Aroundhome/), 1200);
    expect(window.localStorage.getItem("tanesco.einarbeitung.kampagne")).toBe("Aroundhome");
    expect(clean(root.querySelector(".tr-lead")?.textContent)).toContain("1 Gespräch wartet");
    cleanup();
    // Einstellungen: nur Aroundhome
    root = await open("page=Gespräche&view=Einstellungen", 3000);
    const scope = root.querySelector('[aria-label="Für welche Kampagnen gilt die Einarbeitung?"]')!; expect(scope).toBeTruthy();
    expect((byText(scope, "label", "Alle Kampagnen")!.querySelector("input") as HTMLInputElement).checked).toBe(true);
    await click(byText(scope, "label", "Aroundhome")!.querySelector("input"), 300);
    expect((byText(scope, "label", "Alle Kampagnen")!.querySelector("input") as HTMLInputElement).checked).toBe(false);
    await click(byText(root, "button", "Änderungen speichern"), 1200);
    expect(table("callQaConfigs")[0].trainingCampaigns).toEqual(["Aroundhome"]);
    cleanup();
    root = await open("page=Gespräche", 3000);
    await until(() => Boolean(root.querySelector(".tr-scope")));
    expect(clean(root.querySelector(".tr-scope")?.textContent)).toBe("nur für „Aroundhome“");
  }, 90_000);

  it("Schnittstelle: „Vorlage Aroundhome“ mit Projekt-ID, Produkt und Schlüssel – „Zugang prüfen“ schickt keinen Lead", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
    await click(editor.querySelector(".ig-aroundhome-template"));
    expect((editor.querySelector('input[placeholder="https://api.dein-system.de/leads"]') as HTMLInputElement).value).toBe(AROUNDHOME.inquiriesUrl);
    const note = editor.querySelector(".ig-aroundhome-note")!; expect(clean(note.textContent)).toContain("Die Anfrage baut die Software selbst");
    expect(clean(note.querySelector(".ig-aroundhome-missing")?.textContent)).toBe("Ohne Projekt-ID geht kein Lead an Aroundhome.");
    await type(note.querySelector(".ig-aroundhome-partner"), "98765");
    const product = note.querySelector(".ig-aroundhome-product") as HTMLSelectElement;
    expect(Array.from(product.options).map((option) => option.textContent)).toContain("Heizung (Wärmepumpe) (586)");
    await type(note.querySelector(".ig-aroundhome-key"), "geheim-451");
    await click(byText(editor, "button", "Speichern"), 1000);
    const saved = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    expect(JSON.parse(saved.bodyTemplate)).toMatchObject({ vorlage: "aroundhome", partner_id: "98765", product_id: "", subid: "{{lead_id}}" });
    expect(saved.headers).toEqual([{ name: "Authorization", value: "Bearer geheim-451" }]);
    expect(saved.omitAutoFields).toBe(true);
    // wieder öffnen: Schlüssel nur verdeckt, unten „Zugang prüfen“
    await click(byText(root, "button", "Bearbeiten"));
    const again = document.body.querySelector(".fixed.inset-0")!;
    expect((again.querySelector(".ig-aroundhome-key") as HTMLInputElement).placeholder).toBe("gespeichert");
    expect(clean(again.querySelector(".ig-aroundhome-product-hint")?.textContent)).toBe("Aus der Lead-Kategorie: Photovoltaik geht als Solaranlagen (30), Wärmepumpe als Heizung (586), beides als Solaranlagen.");
    expect(clean(again.querySelector(".ig-test-send")?.textContent)).toBe("Zugang prüfen");
    await click(again.querySelector(".ig-test-send"), 1000);
    expect(clean(again.querySelector(".ig-test-title")?.textContent)).toBe("Zugang zu Aroundhome: klappt");
    await click(byText(again, "button", "Speichern"), 1000);
    expect(table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!.headers).toEqual([{ name: "Authorization", value: "Bearer geheim-451" }]); // nicht neu eingetippt → bleibt
  }, 60_000);
});
