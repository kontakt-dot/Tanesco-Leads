import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 493 – Wünsche vom 11.12.:
 * - „ein neues Level in der Einarbeitung … nur noch die roten und die orangen Stellen … die grünen sollen dann automatisch freigegeben werden“ → Stufe 1 / Stufe 2 je Kampagne.
 * - „Hier steht, dass wir 84 Leads abgelehnt haben, aber bei API-Fehler steht 26“ → Dublette und Abgelehnt zählen jeden Lead einmal; „gesamt“ unter der Summe eines Kunden.
 * - „dass man auch nach Fehler filtern kann“ → API-Fehler: „Alle Fehler“.
 * - Handy: unten „Gespräche“ statt „Reklamationen“. Alle Namen und Angaben sind erfundene der Vorschau.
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
const owner = () => table("users")[0];
const membership = () => table("memberships").find((row) => row.userId === owner().id)!;
const confirmBox = () => document.querySelector<HTMLElement>(".app-confirm");
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const ONE = "Kampagne Stufe";
const GOOD = "Agent: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Agent: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Agent: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Agent: Passt ein Termin vor Ort? Kunde: Ja, gerne, nächste Woche. Agent: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
const stored = () => table("callQaCampaigns").find((row) => row.name === ONE)!;
/** Ein neues Gespräch dieser Kampagne (vom Dialer, mit Aufnahme) – bewertet wie am Server (in der Vorschau mit den Stichwort-Regeln). */
const evaluated = async (transcript: string) => {
  const created = await call("leadops.simulateCall", { transcript, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign: ONE, leadId: null, provider: "ondialer", qualificationAnswers: null, recordingUrl: "https://aufnahme.example/v493.mp3", durationSeconds: 180, createdAt: new Date(), startedAt: new Date() });
  await call("leadops.reevaluateCall", { callId: id });
  return table("callRecords").find((item) => item.id === id)!;
};
/** Ein fertig bewertetes Gespräch, das in der Einarbeitung wartet – alle Prüffragen beantwortet (sonst holt die Nachprüfung sie nach). */
async function heldCall(values: Row, answers: Record<string, { answer: string; note?: string }> = {}): Promise<Row> {
  const row = insert(getStore(), "callRecords", { tenantId: table("tenants")[0].id, provider: "ondialer", externalCallId: `v493-${Math.random().toString(36).slice(2, 8)}`, leadId: null, rawContactId: null, phone: "+49 170 4930493", agentName: "Nele Winter", campaign: ONE, direction: "ausgehend", startedAt: new Date(), durationSeconds: 180, recordingUrl: "https://dialer.example/aufnahme/v493.mp3", consent: true, consentSource: "Dialer", status: "bewertet", transcript: GOOD, score: 90, verdict: "verkaufbar", criteriaScores: [], qualificationAnswers: {}, summary: "Eigentümer, möchte ein Angebot.", redFlags: [], nextStep: "Übergeben", decision: "pruefen", aiDecision: "freigegeben", aiFirstDecision: "freigegeben", decidedBy: "automatisch", createdAt: new Date(), updatedAt: new Date(), ...values } as Row) as Row;
  const questions = (await call("leadops.getCall", { callId: row.id })).questions as Array<{ key: string }>;
  row.qualificationAnswers = { ...Object.fromEntries(questions.map((question) => [question.key, { answer: "ja", note: "Laut Gespräch erfüllt." }])), ...answers };
  return row;
}

describe("Version 493 – Einarbeitung in zwei Stufen, jeder Lead einmal, nach Fehler filtern, Handy-Menü", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v493.1 Einstellungen: Stufe 1 und Stufe 2 je Kampagne – Stufe 2 nur nach Rückfrage, dann mit „seit“; zurück auf Stufe 1 ohne Rückfrage", async () => {
    await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE });
    Object.assign(config(), { trainingMode: true, trainingSince: new Date(), trainingCampaigns: [ONE] });
    const root = await open("page=Gespräche&view=Einstellungen", 3200); await until(() => Boolean(root.querySelector(".gs-setup.is-covered .gs-levels")));
    const section = () => Array.from(root.querySelectorAll<HTMLElement>(".gs-setup")).find((node) => clean(node.querySelector(".gs-setup-head b")?.textContent) === ONE)!;
    const levels = () => Array.from(section().querySelectorAll<HTMLButtonElement>(".gs-level"));
    expect(levels().map((node) => clean(node.querySelector("b")?.textContent))).toEqual(["Stufe 1 – alles anhören", "Stufe 2 – nur rote und orange Stellen"]);
    expect(levels().map((node) => node.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(clean(section().querySelector(".gs-setup-state")?.textContent)).toBe("in der Einarbeitung – jedes Gespräch wartet auf einen Menschen");
    // Stufe 2 fragt vorher nach – „Abbrechen“ ändert nichts
    await click(levels()[1], 400); expect(clean(confirmBox()?.querySelector(".app-confirm-text")?.textContent)).toContain(`Stufe 2 für „${ONE}“? Ab jetzt gibt die KI grüne Gespräche selbst frei`);
    await click(confirmBox()!.querySelector(".app-confirm-cancel"), 600); expect(Number(stored().trainingLevel ?? 1)).toBe(1);
    await click(levels()[1], 400); expect(clean(confirmBox()?.querySelector(".app-confirm-ok")?.textContent)).toBe("Stufe 2 einschalten");
    await click(confirmBox()!.querySelector(".app-confirm-ok"), 1500);
    expect(stored().trainingLevel).toBe(2); expect(stored().trainingLevelSince).toBeInstanceOf(Date);
    await until(() => levels()[1]?.getAttribute("aria-checked") === "true");
    expect(clean(section().querySelector(".gs-setup-state")?.textContent)).toBe("in der Einarbeitung, Stufe 2 – grüne Gespräche gehen von selbst raus");
    expect(clean(section().querySelector(".gs-level-since")?.textContent)).toMatch(/^Stufe 2 seit \d\d\.\d\d\.\d{4}, \d\d:\d\d Uhr: Grüne Gespräche, die seitdem ankommen, gibt die KI selbst frei\. Was vorher schon wartete, bleibt bei euch\.$/);
    // zurück auf Stufe 1: ohne Rückfrage
    await click(levels()[0], 1500); expect(confirmBox()).toBeNull();
    expect(stored().trainingLevel).toBe(1); expect(stored().trainingLevelSince).toBeNull();
  }, 60_000);

  it("v493.2 Vorschau wie am Server: in Stufe 2 gibt die KI ein neues grünes Gespräch selbst frei, ein rotes wartet – nur seine markierte Stelle anhören", async () => {
    await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE });
    Object.assign(config(), { trainingMode: true, trainingSince: new Date(Date.now() - 60_000), trainingCampaigns: [ONE], autoDeliver: false });
    for (const row of table("callRecords")) if (row.decision === "pruefen" && row.decidedBy === "automatisch") row.decidedBy = "manuell"; // nichts Altes in der Warteschlange
    membership().role = "vertrieb"; // muss anhören (Inhaber und Admins entscheiden ohne)
    const waiting = await evaluated(GOOD); expect(waiting).toMatchObject({ decision: "pruefen", aiDecision: "freigegeben" }); // Stufe 1: auch das grüne wartet
    await expect(call("leadops.saveCallTrainingLevel", { campaign: "Gibt es nicht", level: 2 })).rejects.toThrow("Diese Kampagne gibt es nicht (mehr).");
    expect(await call("leadops.saveCallTrainingLevel", { campaign: ONE, level: 2 })).toMatchObject({ campaign: ONE, level: 2, changed: true });
    const green = await evaluated(GOOD); expect(green).toMatchObject({ decision: "freigegeben", aiDecision: "freigegeben" }); // Stufe 2: geht von selbst
    expect(table("callRecords").find((row) => row.id === waiting.id)!.decision).toBe("pruefen"); // was vorher wartete, bleibt
    expect((await call("leadops.getCall", { callId: waiting.id })).listenNeed).toEqual({ kind: "keine" });
    // ein rotes Gespräch mit Zeitmarke bei der Frage „Eigentümer“
    const red = await heldCall({ aiDecision: "zurueckgewiesen", aiFirstDecision: "zurueckgewiesen", verdict: "nicht_verkaufbar", score: 30, timeline: { segments: [], marks: { "q:eigentuemer": 40 } } }, { eigentuemer: { answer: "nein", note: "Mieter" } });
    expect(new Set([waiting.id, green.id, red.id]).size).toBe(3); // eigene Nummern
    let root = await open(`page=Gespräche&callId=${red.id}`, 3200); await until(() => Boolean(root.querySelector(".tr-passages li")));
    const items = Array.from(root.querySelectorAll<HTMLElement>(".tr-passages li")); expect(items).toHaveLength(1); expect(items[0].className).toContain("is-rot");
    expect(clean(items[0].querySelector("b")?.textContent)).toBe("0:40"); expect(clean(items[0].querySelector("span")?.textContent)).toBe("Ist der Kunde Eigentümer der Immobilie?"); expect(clean(items[0].querySelector("small")?.textContent)).toBe("Nein");
    expect(clean(root.querySelector(".tr-meter.is-level2 .tr-meter-text")?.textContent)).toBe("Stufe 2: 0 von 1 roten oder orangen Stelle angehört · danach kannst du entscheiden");
    expect(choice(root, "Zurückweisen").disabled).toBe(true); expect(choice(root, "Zurückweisen").title).toBe("Erst die roten und orangen Stellen anhören – danach kannst du entscheiden");
    await expect(call("leadops.reviewCall", { callId: red.id, decision: "zurueckgewiesen" })).rejects.toThrow("Bitte erst die roten und orangen Stellen anhören (eine Stelle). Danach kannst du entscheiden.");
    expect(await call("leadops.reportCallListening", { callId: red.id, ranges: [[37, 62]], duration: 180 })).toMatchObject({ heard: true });
    cleanup(); root = await open(`page=Gespräche&callId=${red.id}`, 3200); await until(() => Boolean(root.querySelector(".gq-choices")) && choice(root, "Zurückweisen")?.disabled === false);
    expect(choice(root, "Zurückweisen").disabled).toBe(false); expect(root.querySelector(".tr-passages li.is-heard")).toBeTruthy();
    // das grüne, das schon wartete – ohne rote oder orange Stelle: kein Anhören nötig (die Kriterien der Vorschau setzen wir fest, sonst bewertet sie nach)
    const waitingRow = table("callRecords").find((row) => row.id === waiting.id)!; waitingRow.criteriaScores = ((waitingRow.criteriaScores ?? []) as Row[]).map((item) => ({ ...item, score: 9 })); waitingRow.timeline = null;
    expect((await call("leadops.getCall", { callId: waiting.id })).listenNeed).toEqual({ kind: "keine" });
    cleanup(); root = await open(`page=Gespräche&callId=${waiting.id}`, 3200); await until(() => Boolean(root.querySelector(".tr-meter.is-level2")));
    expect(clean(root.querySelector(".tr-meter.is-level2 .tr-meter-text")?.textContent)).toBe("Stufe 2: Die KI sagt grün, nichts ist rot oder orange – du kannst gleich entscheiden.");
    expect(choice(root, "Zur Prüfung").disabled).toBe(false);
  }, 90_000);

  it("v493.3 Dashboard: Dublette und Abgelehnt je Lead einmal – „gesamt“ unter der Summe eines Kunden; der Klick auf „Abgelehnt“ bringt genauso viele Leads nach „API-Fehler“", async () => {
    const data = await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() });
    // ein Lead, der dreimal abgelehnt wurde, zählt einmal
    const refusedRow = (data.rows as Row[]).find((row) => row.rejected > (row.duplicates ?? 0));
    if (refusedRow) {
      const lead = table("leadDeliveries").find((row) => row.result === "abgelehnt" && !/dublette/i.test(String(row.skipReason ?? "")))!;
      const before = (await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })).totals;
      for (let index = 1; index <= 2; index += 1) table("leadDeliveries").push({ ...lead, id: 993_000 + index, occurredAt: new Date(new Date(lead.occurredAt).getTime() + index * 60_000) });
      const after = (await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })).totals;
      expect([after.rejected, after.duplicates, after.pushed]).toEqual([before.rejected, before.duplicates, before.pushed]); // bis v492: zwei mehr
    }
    const root = await open("page=Dashboard&period=all", 3000); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const heads = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung tbody.db-group:not(.is-single) tr.db-group-head"));
    expect(heads.length).toBeGreaterThan(0);
    for (const head of heads) expect(clean(head.querySelector("td.num .db-total-word")?.textContent)).toMatch(/^gesamt · \d+(,\d)? %$/);
    for (const row of Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group.is-single tr"))) expect(row.querySelector(".db-total-word")).toBeNull();
    const refused = (await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })).totals;
    const picked = await call("leadops.orderDistributionLeads", { from: new Date(0), until: new Date(), rowKey: null, figure: "refused" });
    expect(new Set((picked.items as Row[]).map((item) => item.publicId)).size).toBe(refused.rejected - refused.duplicates); // die Zahl = so viele Leads
  }, 60_000);

  it("v493.4 API-Fehler: „Alle Fehler“ – jeder Fehler in Worten mit seiner Zahl; die Auswahl filtert die Liste", async () => {
    const root = await open("page=API-Fehler&period=all", 3200); await until(() => root.querySelectorAll(".af-row").length > 0);
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Nach Fehler filtern"]')!; expect(select).toBeTruthy();
    const options = Array.from(select.options).map((option) => clean(option.textContent)); expect(options[0]).toMatch(/^Alle Fehler \(\d+\)$/);
    const titles = Array.from(root.querySelectorAll(".af-row .af-title")).map((node) => clean(node.firstChild?.textContent));
    const counts = new Map<string, number>(); for (const title of titles) counts.set(title, (counts.get(title) ?? 0) + 1);
    expect(options.length - 1).toBe(counts.size);
    const first = select.options[1]; const title = first.value; expect(clean(first.textContent)).toBe(`${title.replace(/[.!]+$/, "").slice(0, 70)} · ${counts.get(title)}`.replace(/^(.{68}).+ · /, "$1 … · ").replace(/ +…/, " …"));
    await change(select, title, 1200);
    const shown = Array.from(root.querySelectorAll(".af-row .af-title")).map((node) => clean(node.firstChild?.textContent)); expect(shown.length).toBe(counts.get(title)); expect(shown.every((item) => item === title)).toBe(true);
    expect(select.className).toContain("is-set");
    await change(select, "", 1200); expect(root.querySelectorAll(".af-row").length).toBe(titles.length);
  }, 60_000);

  it("v493.5 Handy-Menü: unten „Gespräche“ statt „Reklamationen“", async () => {
    const root = await open("page=Dashboard", 2600);
    const bar = root.querySelector(".mobile-tabbar") ?? document.querySelector(".mobile-tabbar"); expect(bar).toBeTruthy();
    const labels = Array.from(bar!.querySelectorAll("button span")).map((node) => clean(node.textContent).replace(/\u00ad/g, ""));
    expect(labels).toContain("Qualitätskontrolle"); expect(labels).not.toContain("Reklamationen"); // v569: „Gespräche“ heißt auch unten „Qualitätskontrolle“
  }, 30_000);
});
