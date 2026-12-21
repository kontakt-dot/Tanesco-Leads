import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 466 – Wünsche vom 09.12.:
 * 1. „Mach den Einarbeitungsmodus für Aroundhome getrennt … Ich will das den Leuten zuordnen können: Eine Person soll Wattfox hören, eine andere
 *    Aroundhome – mit Sonderrechten, dass sie auch vorspulen kann. Das 100-%-Anhören gilt nur für die erste.“ Nachgereicht: „Die Grünen müssen auch
 *    erst von ihr kontrolliert werden“ – in der Einarbeitung wartet also weiter jedes Gespräch auf einen Menschen.
 * 2. „Bau Kampagnen und Agenten oben neben Zeitraum, benenne Sparte um zu Kategorie – und die Suche rechts daneben. Die Smileys bleiben in der Reihe,
 *    ‚Von Hand freigegeben‘ muss dazukommen.“
 * Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const change = async (node: Element | null | undefined, value: string, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const ONE = "Kampagne Eins"; const TWO = "Kampagne Zwei";
const GOOD = "Agent: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Agent: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Agent: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Agent: Passt ein Termin vor Ort? Kunde: Ja, gerne, nächste Woche. Agent: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
const BAD = GOOD.replace("telefonisch ", ""); // ohne das Pflichtwort → zurückgewiesen
const used = new Set<number>();
/** Ein Lead, der noch nirgends hinging – als „Neu“. */
const freshLead = () => { const lead = table("leads").find((item) => item.kind !== "vertrieb" && !used.has(item.id) && !table("leadDeliveries").some((delivery) => delivery.leadId === item.id))!; used.add(lead.id); lead.status = "neu"; return lead; };
/** Ein neues Gespräch dieser Kampagne (vom Dialer, mit Aufnahme) – bewertet wie am Server (in der Vorschau mit den Stichwort-Regeln). */
const evaluated = async (campaign: string, transcript: string, leadId: number | null = null) => {
  const created = await call("leadops.simulateCall", { transcript, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign, leadId, provider: "ondialer", qualificationAnswers: null, recordingUrl: "https://aufnahme.example/v466.mp3", durationSeconds: 180, createdAt: new Date(), startedAt: new Date() });
  await call("leadops.reevaluateCall", { callId: id });
  return table("callRecords").find((item) => item.id === id)!;
};
/** Wurde versucht, den Lead auszuliefern? (Auslieferung angelegt – oder der Vermerk, dass es gerade nicht ging) */
const sellTried = (leadId: number) => table("leadDeliveries").some((item) => item.leadId === leadId) || table("leadStatusEvents").some((event) => event.leadId === leadId && String(event.note ?? "").includes("Auslieferung nach der Freigabe nicht möglich"));
const ownerId = () => Number(table("memberships").find((row) => row.role === "inhaber")!.userId);
const quality = async () => call("leadops.createMember", { firstName: "Quinn", lastName: "Beispiel", email: "quinn.beispiel@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" }) as Promise<{ membershipId: number; userId: number }>;

describe("Version 466 – eine Zeile für alle Filter, „Von Hand freigegeben“, Einarbeitung je Person", () => {
  beforeEach(() => { cleanup(); resetStore(); used.clear(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); });

  it("Liste: Zeitraum · Kategorie · Kampagne · Agent in einer Zeile (die Suche seit v469 wieder unter den Smileys) – „Zurücksetzen“ nimmt alles zurück", async () => {
    const root = await open("page=Gespräche", 3000); await until(() => root.querySelectorAll(".gq-call").length > 0);
    const host = root.querySelector<HTMLElement>(".gq-bar-host")!; expect(host).toBeTruthy(); const bar = host.querySelector<HTMLElement>(".db-filterbar")!;
    expect(texts(bar, ".db-seg-text small, .cms-text small")).toEqual(["Zeitraum", "Kategorie", "Kampagne", "Agent"]);
    expect(clean(bar.querySelector(".cms-sum")?.textContent)).toBe("Alle Kategorien"); expect(bar.querySelector(".cms-trigger")!.getAttribute("aria-label")).toBe("Kategorien wählen: Alle Kategorien");
    // v469 (Wunsch vom 09.12.: „Bau die Suche doch wieder unter den Smileys ein“): die Suche steht in der Tafel unter den Smileys – nicht mehr rechts neben der Leiste
    const panel = root.querySelector<HTMLElement>(".cq-list-panel")!;
    const search = panel.querySelector<HTMLInputElement>(".gq-tools-row .gq-tools-search #gq-search")!; expect(search).toBeTruthy(); expect(host.contains(search)).toBe(false); expect(host.querySelector("#gq-search")).toBeNull();
    expect(panel.querySelector(".gq-tally-row")!.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.querySelector(".cq-campaign-row")).toBeNull(); expect(panel.querySelector(".gq-pick")).toBeNull(); expect(panel.querySelector(".gq-search-row")).toBeNull();
    expect(texts(panel, ".gq-toolbar .gq-label")).toEqual(["Ergebnis"]);
    expect(texts(panel, ".gq-tools-row .cq-tool").map((label) => label.replace(/\d+$/, ""))).toEqual(["Einstellen" /* v531: „Fehlgeschlagene Gespräche“ steht seitdem oben bei den Smileys – davor: v499 „KI heute“ und „Speicher“ in „Dialer & Bewertung“, v523 Knopf „Zentrale“, v524 „Aufnahmen testen“ in „Einrichtung“ */]);
    expect(texts(panel, ".gq-tally-item b")).toEqual(["Freigegeben", "Zur Prüfung", "Zurückgewiesen", "Offen", "Von Hand freigegeben", "Für später geplant" /* v533 */, "Fehlgeschlagene Gespräche" /* v531: oben bei den Smileys */]);
    expect(bar.querySelector(".db-reset")).toBeNull();
    // Kampagne wählen: Auswahl wie beim Zeitraum – die Liste zeigt nur noch diese Kampagne
    const select = bar.querySelector<HTMLSelectElement>('select[aria-label="Kampagne"]')!; expect(clean(select.options[0].textContent)).toBe("Alle Kampagnen"); expect(select.value).toBe("");
    const counts = new Map<string, number>(); for (const row of table("callRecords")) if (row.campaign) counts.set(row.campaign, (counts.get(row.campaign) ?? 0) + 1);
    const campaign = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0]; expect(Array.from(select.options).map((option) => option.value)).toContain(campaign);
    await change(select, campaign, 1500);
    expect(clean(bar.querySelector(".db-seg-campaign b")?.textContent)).toBe(campaign);
    await until(() => texts(root, ".gq-call .gq-agent-lines small").every((name) => name === campaign));
    const shown = texts(root, ".gq-call .gq-agent-lines small"); expect(shown.length).toBeGreaterThan(0); expect(shown.every((name) => name === campaign)).toBe(true);
    expect(clean(bar.querySelector(".db-reset")?.textContent)).toBe("Zurücksetzen");
    // Agent wählen: dieselbe Auswahl mit Suche wie bisher, jetzt als Feld der Leiste
    const trigger = bar.querySelector<HTMLButtonElement>(".gq-agents .gq-pick.is-bar .gq-pick-button")!; expect(clean(trigger.querySelector(".db-seg-text b")?.textContent)).toBe("Alle Agenten");
    await click(trigger, 500); const options = Array.from(bar.querySelectorAll<HTMLElement>(".gq-pick-option")); expect(clean(options[0].querySelector("b")?.textContent)).toBe("Alle Agenten"); expect(options.length).toBeGreaterThan(1);
    const agent = clean(options[1].querySelector(".gq-pick-name b")?.textContent); await click(options[1], 1500);
    expect(clean(bar.querySelector(".gq-pick-button .db-seg-text b")?.textContent)).toBe(agent); expect(bar.querySelector(".gq-pick-button")!.getAttribute("aria-label")).toBe(`Agent: ${agent}`);
    await until(() => texts(root, ".gq-call .gq-agent-lines b").every((name) => name === agent));
    const byAgent = texts(root, ".gq-call .gq-agent-lines b"); expect(byAgent.length).toBeGreaterThan(0); expect(byAgent.every((name) => name === agent)).toBe(true);
    // Zurücksetzen: Kampagne und Agent sind wieder frei
    await click(bar.querySelector(".db-reset"), 1500);
    expect(clean(bar.querySelector(".db-seg-campaign b")?.textContent)).toBe("Alle Kampagnen"); expect(clean(bar.querySelector(".gq-pick-button .db-seg-text b")?.textContent)).toBe("Alle Agenten"); expect(bar.querySelector(".db-reset")).toBeNull();
    // Suche: die Treffer stehen über der Liste, „Suche leeren“ daneben
    await change(search, campaign, 1600); await until(() => /gefunden/.test(clean(root.querySelector(".gq-search-line .gq-search-hits")?.textContent)));
    expect(clean(root.querySelector(".gq-search-line")?.textContent)).toMatch(new RegExp(`^Suche nach „${campaign.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}“: \\d+\\+? Gespräche? gefunden ?Suche leeren$`));
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-search-line button")).find((node) => clean(node.textContent) === "Suche leeren"), 1200);
    expect(root.querySelector(".gq-search-line")).toBeNull(); expect((root.querySelector(".cq-list-panel #gq-search") as HTMLInputElement).value).toBe(""); // seit v469 steht die Suche in der Tafel unter den Smileys
  }, 90_000);

  it("Dashboard sagt weiter „Kategorien“, die Bestenliste in den Gesprächen „Kategorie“", async () => {
    const dashboard = await open("page=Dashboard", 3000); await until(() => Boolean(dashboard.querySelector(".db-filterbar .cms-text small")));
    expect(clean(dashboard.querySelector(".db-filterbar .cms-text small")?.textContent)).toBe("Kategorie"); /* v483: auch das Dashboard sagt „Kategorie“ (bis v482 „Sparten“) */ expect(clean(dashboard.querySelector(".db-filterbar .db-seg-cats .cms-sum")?.textContent)).toBe("Alle Kategorien");
    cleanup();
    const board = await open("page=Gespräche&view=Agenten", 2600); await until(() => Boolean(board.querySelector(".db-bar-host .cms-text small")));
    expect(clean(board.querySelector(".db-bar-host .cms-text small")?.textContent)).toBe("Kategorie"); expect(clean(board.querySelector(".db-bar-host .cms-sum")?.textContent)).toBe("Alle Kategorien");
  }, 60_000);

  it("„Von Hand freigegeben“: eigener Zähler in der Reihe der Smileys – filtert die Liste, noch einmal klicken hebt auf", async () => {
    const rows = table("callRecords").filter((row) => row.status === "bewertet"); for (const row of rows) if (row.decision === "freigegeben") row.decidedBy = "automatisch";
    const byHand = rows.filter((row) => row.decision === "freigegeben").slice(0, 2); expect(byHand).toHaveLength(2); for (const row of byHand) Object.assign(row, { decidedBy: "manuell", reviewedAt: new Date() });
    rows.find((row) => row.decision === "zurueckgewiesen")!.decidedBy = "manuell"; // von Hand zurückgewiesen zählt nicht dazu
    const overview = await call("leadops.callStatistics", {}); expect(overview.approvedByHand).toBe(2); expect(overview.approved).toBeGreaterThan(2);
    expect((await call("leadops.listCalls", { decision: "freigegeben", byHand: true })).map((row: Row) => row.id).sort()).toEqual(byHand.map((row) => row.id).sort());
    const root = await open("page=Gespräche", 3000); await until(() => root.querySelectorAll(".gq-call").length > 0);
    const item = () => root.querySelector<HTMLButtonElement>(".gq-tally-item.is-hand")!; expect(clean(item().querySelector("strong")?.textContent)).toBe("2"); expect(item().getAttribute("aria-pressed")).toBe("false");
    expect(item().previousElementSibling?.className).toBe("gq-tally-sep");
    await click(item(), 1500); await until(() => root.querySelectorAll(".gq-call").length === 2);
    expect(item().getAttribute("aria-pressed")).toBe("true"); expect(root.querySelectorAll(".gq-call")).toHaveLength(2);
    expect(texts(root, ".gq-call .gq-result .gq-pill")).toEqual(["Freigegeben · von Hand", "Freigegeben · von Hand"]);
    expect(texts(root, ".gq-result-line span").some((text) => text === "Die Liste zeigt nur Gespräche, die ein Mensch von Hand freigegeben hat – 2 Gespräche.")).toBe(true);
    expect(root.querySelector(".gq-tally")!.className).toContain("has-filter");
    await click(item(), 1500); await until(() => root.querySelectorAll(".gq-call").length > 2);
    expect(item().getAttribute("aria-pressed")).toBe("false"); expect(root.querySelectorAll(".gq-call").length).toBeGreaterThan(2);
  }, 60_000);

  it("Einstellungen: je Kampagne „Wer hört?“ und „darf vorspulen“ – sofort gespeichert; Kampagnen außerhalb der Einarbeitung nur als Zeile; Hinweis, solange „Gilt für“ nicht gespeichert ist", async () => {
    const quinn = await quality(); await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE }); await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: TWO });
    Object.assign(config(), { trainingMode: true, trainingSince: new Date(), trainingCampaigns: [ONE] });
    const root = await open("page=Gespräche&view=Einstellungen", 3200); await until(() => Boolean(root.querySelector(".gs-training .gs-setups .gs-setup")));
    const box = root.querySelector<HTMLElement>(".gs-training .gs-setups")!; expect(clean(box.querySelector(".gs-setups-head h4")?.textContent)).toBe("Wer hört welche Kampagne?");
    expect(texts(box, ".gs-setup-head b").sort()).toEqual(table("callQaCampaigns").map((row) => String(row.name)).sort());
    const section = (name: string) => Array.from(root.querySelectorAll<HTMLElement>(".gs-setup")).find((node) => clean(node.querySelector(".gs-setup-head b")?.textContent) === name)!;
    const stored = () => table("callQaCampaigns").find((row) => row.name === ONE)!;
    expect(clean(section(ONE).querySelector(".gs-setup-state")?.textContent)).toBe("in der Einarbeitung – jedes Gespräch wartet auf einen Menschen"); expect(section(ONE).className).toContain("is-covered");
    // es gibt keine Automatik für Grün mehr: keine Wahlknöpfe, keine Rückfrage
    expect(box.querySelector(".gs-mode")).toBeNull(); expect(clean(box.textContent)).not.toContain("Nur Orange und Rot");
    expect(clean(box.querySelector(".gs-setup-rules li")?.textContent)).toBe("Stufe 1: Jedes Gespräch wartet auf einen Menschen – auch die grünen. Freigegeben und verkauft wird erst, wenn ein Mensch entschieden hat."); // v493: Stufe 1 (Standard) – Stufe 2 nur mit Rückfrage
    // die zweite Kampagne ist nicht ausgewählt: nur eine Zeile, ohne Auswahl
    expect(section(TWO).className).toContain("is-idle"); expect(clean(section(TWO).querySelector(".gs-setup-state")?.textContent)).toBe("nicht ausgewählt – hier entscheidet die KI selbst");
    expect(section(TWO).querySelector(".gs-setup-people")).toBeNull(); expect(clean(section(TWO).querySelector(".gs-setup-note")?.textContent)).toBe("Oben unter „Gilt für“ anklicken – dann trägst du hier ein, wer hört.");
    // „Wer hört?“ – die Qualitätskontrolle eintragen: Sie hört erst ganz an; mit dem Haken darf sie vorspulen
    const person = (name: string) => Array.from(section(ONE).querySelectorAll<HTMLLabelElement>(".gs-setup-people .gs-person")).find((node) => clean(node.textContent).startsWith(name))!;
    expect(clean(person("Quinn Beispiel").textContent)).toBe("Quinn BeispielQualitätskontrolle"); expect(clean(section(ONE).querySelector(".gs-setup-note")?.textContent)).toContain("Niemand angeklickt");
    await click(person("Quinn Beispiel").querySelector("input"), 1500); await until(() => Array.isArray(stored().trainingListeners));
    expect(stored().trainingListeners).toEqual([{ id: quinn.userId, skip: false }]);
    const right = (name: string) => Array.from(section(ONE).querySelectorAll<HTMLElement>(".gs-setup-rights li")).find((node) => clean(node.querySelector(".gs-right-who b")?.textContent) === name)!;
    await until(() => Boolean(right("Quinn Beispiel"))); expect(right("Quinn Beispiel").className).toBe("is-full");
    expect(clean(right("Quinn Beispiel").querySelector("small")?.textContent)).toBe("Hört erst die ganze Aufnahme (100 %) – danach kann entschieden werden.");
    const skip = () => right("Quinn Beispiel").querySelector<HTMLInputElement>(".gs-right-skip input")!; expect(skip().checked).toBe(false); expect(skip().disabled).toBe(false);
    await click(skip(), 1500); await until(() => stored().trainingListeners?.[0]?.skip === true);
    expect(stored().trainingListeners).toEqual([{ id: quinn.userId, skip: true }]); await until(() => right("Quinn Beispiel").className === "is-free");
    expect(clean(right("Quinn Beispiel").querySelector("small")?.textContent)).toBe("Entscheidet auch, ohne die ganze Aufnahme zu hören.");
    // der Inhaber: darf immer vorspulen – der Haken sitzt fest
    const owner = String(table("users").find((row) => row.id === ownerId())!.name);
    await click(person(owner).querySelector("input"), 1500); await until(() => Boolean(right(owner)));
    const fixed = right(owner).querySelector<HTMLInputElement>(".gs-right-skip input")!; expect(fixed.checked).toBe(true); expect(fixed.disabled).toBe(true);
    expect(clean(right(owner).querySelector("small")?.textContent)).toBe("Inhaber – darf immer entscheiden, ohne alles zu hören.");
    expect(stored().trainingListeners).toEqual([{ id: quinn.userId, skip: true }, { id: ownerId(), skip: false }]);
    // die zweite Kampagne oben bei „Gilt für“ anklicken: Der Kasten klappt auf – und sagt, dass das Speichern noch fehlt
    const scope = Array.from(root.querySelectorAll<HTMLLabelElement>(".gs-training-scope .gs-scope")).find((node) => clean(node.textContent) === TWO)!;
    await click(scope.querySelector("input"), 600); await until(() => section(TWO).className.includes("is-covered"));
    expect(section(TWO).querySelector(".gs-setup-people")).toBeTruthy();
    expect(clean(section(TWO).querySelector(".gs-setup-pending")?.textContent)).toBe(`Noch nicht gespeichert: Für „${TWO}“ gilt die Einarbeitung erst, wenn du unten auf „Änderungen speichern“ drückst. Bis dahin entscheidet die KI hier wie gewohnt selbst.`);
    expect(section(ONE).querySelector(".gs-setup-pending")).toBeNull(); expect(config().trainingCampaigns).toEqual([ONE]); // noch nichts gespeichert
    // die alte Regel-Liste der Einarbeitung steht unverändert darunter
    expect(root.querySelectorAll(".gs-training .gs-training-rules li")).toHaveLength(4);
  }, 90_000);

  it("Vorschau wie am Server: in der Einarbeitung wartet jedes Gespräch – auch das grüne; jede Person bekommt ihre Kampagne; vorspulen nur mit Sonderrecht; verkauft wird erst nach der Freigabe von Hand", async () => {
    const quinn = await quality();
    await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE }); await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: TWO });
    Object.assign(config(), { trainingMode: true, trainingSince: new Date(Date.now() - 60_000), trainingCampaigns: [ONE, TWO], autoDeliver: true });
    for (const row of table("callRecords")) if (row.decision === "pruefen" && row.decidedBy === "automatisch") row.decidedBy = "manuell"; // nichts Altes in der Warteschlange
    expect(await call("leadops.saveCallTrainingSetup", { campaign: ONE, listeners: [ownerId()], skippers: [quinn.userId] })).toEqual({ campaign: ONE, listeners: [ownerId()], skippers: [] });
    expect(await call("leadops.saveCallTrainingSetup", { campaign: TWO, listeners: [quinn.userId, 999_999] })).toEqual({ campaign: TWO, listeners: [quinn.userId], skippers: [] });
    await expect(call("leadops.saveCallTrainingSetup", { campaign: "Gibt es nicht", listeners: [] })).rejects.toThrow("Diese Kampagne gibt es nicht (mehr).");
    const setups = await call("leadops.callTrainingSetups");
    expect(setups.campaigns.find((item: Row) => item.name === ONE)).toEqual({ name: ONE, listeners: [ownerId()], skippers: [], level: 1, levelSince: null }); // v493: mit Stufe (Standard 1)
    expect(setups.people.find((person: Row) => person.userId === quinn.userId)).toMatchObject({ role: "qualitaet", alwaysSkips: false }); expect(setups.people.find((person: Row) => person.userId === ownerId())).toMatchObject({ role: "inhaber", alwaysSkips: true });
    expect(setups.people.some((person: Row) => (table("memberships").find((row) => row.userId === person.userId)?.partnerType ?? "intern") !== "intern")).toBe(false); // keine Kunden-Zugänge
    // ein gutes Gespräch: Die KI schlägt „freigeben“ vor – es wartet trotzdem, am Lead geschieht nichts, nichts geht raus (obwohl „Sofort ausliefern“ an ist)
    const leadA = freshLead(); const green = await evaluated(ONE, GOOD, leadA.id);
    expect(green).toMatchObject({ decision: "pruefen", aiDecision: "freigegeben", decidedBy: "automatisch" }); expect(sellTried(leadA.id)).toBe(false); expect(table("leads").find((lead) => lead.id === leadA.id)!.status).not.toBe("genehmigt");
    const red = await evaluated(ONE, BAD); expect(red).toMatchObject({ decision: "pruefen", aiDecision: "zurueckgewiesen" });
    const leadB = freshLead(); const held = await evaluated(TWO, GOOD, leadB.id);
    expect(held).toMatchObject({ decision: "pruefen", aiDecision: "freigegeben" }); expect(sellTried(leadB.id)).toBe(false);
    // Karte: der Inhaber hört die erste Kampagne (zwei warten – auch das grüne), die Qualitätskontrolle die zweite
    const cardOwner = await call("leadops.callTraining");
    expect(cardOwner).toMatchObject({ on: true, assigned: true, campaigns: [ONE], waiting: 2 }); expect(cardOwner).not.toHaveProperty("greenByAi"); expect([green.id, red.id]).toContain(cardOwner.next.callId);
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    expect(await call("leadops.callTraining")).toMatchObject({ on: true, assigned: true, campaigns: [TWO], waiting: 1, next: { callId: held.id } });
    await expect(call("leadops.callTrainingSetups")).rejects.toThrow(); await expect(call("leadops.saveCallTrainingSetup", { campaign: TWO, listeners: [quinn.userId], skippers: [quinn.userId] })).rejects.toThrow(); // einstellen darf sie nicht
    // 100 %: ohne Sonderrecht erst ganz anhören
    expect((await call("leadops.getCall", { callId: held.id })).mayDecideUnheard).toBe(false);
    await expect(call("leadops.reviewCall", { callId: held.id, decision: "freigegeben" })).rejects.toThrow("Bitte das Gespräch erst anhören");
    await call("auth.stopImpersonation");
    // der Inhaber prüft das grüne Gespräch (er darf vorspulen) und gibt frei – erst jetzt geht der Lead in die Auslieferung
    expect((await call("leadops.getCall", { callId: green.id })).mayDecideUnheard).toBe(true);
    await call("leadops.reviewCall", { callId: green.id, decision: "freigegeben" });
    expect(table("callRecords").find((row) => row.id === green.id)).toMatchObject({ decision: "freigegeben", decidedBy: "manuell", reviewedByUserId: ownerId() }); expect(sellTried(leadA.id)).toBe(true);
    // Sonderrecht für die Qualitätskontrolle bei ihrer Kampagne
    config().autoDeliver = false; // ab hier „Nur empfangen“ – so bleibt eindeutig, was der Test selbst auslöst
    await call("leadops.saveCallTrainingSetup", { campaign: TWO, listeners: [quinn.userId], skippers: [quinn.userId] });
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    expect((await call("leadops.getCall", { callId: held.id })).mayDecideUnheard).toBe(true); await expect(call("leadops.getCall", { callId: red.id })).rejects.toThrow("Dieses Gespräch gehört zu einer Kampagne, die dir nicht zugeordnet ist."); // nur bei ihrer Kampagne – seit v468 sieht sie die andere gar nicht mehr
    await call("leadops.reviewCall", { callId: held.id, decision: "freigegeben" });
    expect(table("callRecords").find((row) => row.id === held.id)).toMatchObject({ decision: "freigegeben", decidedBy: "manuell", reviewedByUserId: quinn.userId });
    expect(table("leads").find((lead) => lead.id === leadB.id)!.status).toBe("genehmigt"); expect(sellTried(leadB.id)).toBe(false); // „Nur empfangen“: freigegeben, nicht verkauft
    await call("auth.stopImpersonation");
    // „Von Hand freigegeben“: beide von Menschen freigegebenen Gespräche – nicht, was die KI selbst freigibt (Kampagne ohne Einarbeitung)
    expect((await call("leadops.listCalls", { campaign: TWO, byHand: true })).map((row: Row) => row.id)).toEqual([held.id]); expect((await call("leadops.listCalls", { campaign: ONE, byHand: true })).map((row: Row) => row.id)).toEqual([green.id]);
    expect(await call("leadops.callStatistics", { campaign: TWO })).toMatchObject({ approved: 1, approvedByHand: 1 }); expect(await call("leadops.callStatistics", { campaign: ONE })).toMatchObject({ approved: 1, approvedByHand: 1, review: 1 });
    config().trainingCampaigns = [TWO];
    const leadD = freshLead(); const plain = await evaluated(ONE, GOOD, leadD.id);
    expect(plain).toMatchObject({ decision: "freigegeben", decidedBy: "automatisch" }); expect(table("leads").find((lead) => lead.id === leadD.id)!.status).toBe("genehmigt"); expect(sellTried(leadD.id)).toBe(false);
    expect((await call("leadops.listCalls", { campaign: ONE, byHand: true })).map((row: Row) => row.id)).toEqual([green.id]); expect(await call("leadops.callStatistics", { campaign: ONE })).toMatchObject({ approved: 2, approvedByHand: 1 });
  }, 90_000);

  it("Karte „Einarbeitung“: Wer eingetragen ist, liest „du hörst …“ – auch grüne Gespräche warten", async () => {
    await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE });
    Object.assign(config(), { trainingMode: true, trainingSince: new Date(Date.now() - 60_000), trainingCampaigns: null, autoDeliver: false });
    for (const row of table("callRecords")) if (row.decision === "pruefen" && row.decidedBy === "automatisch") row.decidedBy = "manuell";
    await call("leadops.saveCallTrainingSetup", { campaign: ONE, listeners: [ownerId()] });
    const green = await evaluated(ONE, GOOD); expect(green).toMatchObject({ decision: "pruefen", aiDecision: "freigegeben" }); const red = await evaluated(ONE, BAD); expect(red.decision).toBe("pruefen");
    const root = await open("page=Gespräche", 3000); await until(() => Boolean(root.querySelector(".tr-card .tr-scope")));
    expect(clean(root.querySelector(".tr-scope")?.textContent)).toBe(`du hörst „${ONE}“`); expect(root.querySelector(".tr-scope")!.className).toContain("is-mine");
    expect(clean(root.querySelector(".tr-lead")?.textContent)).toMatch(/^Die KI schlägt vor, ein Mensch entscheidet\. 2 Gespräche warten aufs Anhören/);
  }, 60_000);
});
