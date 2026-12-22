import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { QUESTION_SINCE } from "../../../../shared/call-qualification";

/**
 * Version 460 – Prüfung vor dem Live-Start am 09.12. („Überprüfe dann alles … das muss sitzen“). Über den Prüffragen steht „Jede Antwort lässt sich
 * von Hand ändern – die Entscheidung folgt sofort“. Bis Version 459 folgte nur das Gespräch: Wurde es durch eine Antwort grün, blieb der Lead liegen.
 * Jetzt geht der Lead mit – und weil Ausliefern sich nicht zurücknehmen lässt, fragt die Oberfläche vorher nach. Alle Namen sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const CAMPAIGN = "Aroundhome";
const KEYS = ["hauskompass_genannt", "eigentuemer", "kein_asbest", "umsetzung_6_monate", "satz_bei_unsicherheit", "waermepumpe_gefragt", "photovoltaik_gefragt", "vor_ort_termin", "anruf_aroundhome", "herzensfrage", "nachhaken", "_datenherkunft"];
const answer = (callId: number, key: string, value: "ja" | "nein" | "unklar") => callProcedure("leadops.setCallQualificationAnswer", { callId, key, answer: value }) as Promise<Row>;
const callRow = (id: number) => table("callRecords").find((row) => row.id === id)!;
const leadRow = (id: number) => table("leads").find((row) => row.id === id)!;
/** Ein bewertetes Gespräch der Kampagne mit Lead: alle Fragen Ja – bis auf die genannten. Die KI hat selbst entschieden. */
let used: number[] = [];
const prepared = (other: Record<string, "nein" | "unklar">, decision: string, leadStatus: string) => {
  const row = table("callRecords").find((item) => item.status === "bewertet" && !used.includes(item.id) && !["test", "datei", "link"].includes(item.provider))!;
  const lead = table("leads").find((item) => item.kind !== "vertrieb" && !used.includes(-item.id) && ["neu", "genehmigt", "hängend", "fehlerhaft"].includes(item.status))!;
  used.push(row.id, -lead.id);
  Object.assign(lead, { status: leadStatus });
  Object.assign(row, { campaign: CAMPAIGN, leadId: lead.id, rawContactId: null, recordingUrl: null, decision, aiDecision: decision, aiFirstDecision: decision, decidedBy: "automatisch", recheckFrom: null, plannedReleaseAt: null, createdAt: new Date(Date.parse(QUESTION_SINCE.kein_asbest) + 3_600_000), qualificationAnswers: Object.fromEntries(KEYS.map((key) => [key, { answer: other[key] ?? "ja" }])) });
  return { callId: row.id as number, leadId: lead.id as number };
};

describe("Version 460 – Antwort von Hand: der Lead folgt der Entscheidung", () => {
  beforeEach(async () => {
    cleanup(); resetStore(); used = []; try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {});
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: CAMPAIGN });
    config().trainingMode = false; // die KI entscheidet selbst
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); });

  it("„Nur empfangen“: grün → Lead „Freigegeben“; unklar → „Hängend“; Nein → „Fehlerhaft“; ein ausgelieferter Lead bleibt", async () => {
    config().autoDeliver = false;
    const first = prepared({ eigentuemer: "nein" }, "zurueckgewiesen", "fehlerhaft");
    expect(await answer(first.callId, "eigentuemer", "ja")).toMatchObject({ decision: "freigegeben", training: false, lead: "freigegeben" });
    expect(callRow(first.callId)).toMatchObject({ decision: "freigegeben", decidedBy: "automatisch" }); expect(leadRow(first.leadId).status).toBe("genehmigt");
    expect((await answer(first.callId, "eigentuemer", "ja")).lead).toBeNull(); // dieselbe Antwort noch einmal: nichts ändert sich
    expect(await answer(first.callId, "vor_ort_termin", "unklar")).toMatchObject({ decision: "pruefen", lead: "angehalten" }); expect(leadRow(first.leadId).status).toBe("hängend");
    expect(await answer(first.callId, "vor_ort_termin", "nein")).toMatchObject({ decision: "zurueckgewiesen", lead: "angehalten" }); expect(leadRow(first.leadId).status).toBe("fehlerhaft");
    const events = table("leadStatusEvents").filter((event) => event.leadId === first.leadId).map((event) => String(event.note ?? ""));
    expect(events.some((note) => note.includes("Prüffrage von Hand geändert: Pflichtfrage") && note.includes("→ zurückgewiesen – Lead jetzt „Fehlerhaft“"))).toBe(true);
    // schon beim Käufer: Der Lead bleibt, wie er ist
    const sold = prepared({}, "freigegeben", "genehmigt"); leadRow(sold.leadId).status = "zugewiesen";
    expect(await answer(sold.callId, "eigentuemer", "nein")).toMatchObject({ decision: "zurueckgewiesen", lead: "schon_ausgeliefert" }); expect(leadRow(sold.leadId).status).toBe("zugewiesen");
  }, 60_000);

  it("Einarbeitung und Entscheidungen von Hand: Eine Antwort ändert am Lead nichts", async () => {
    config().autoDeliver = true; config().trainingMode = true; config().trainingSince = new Date(); config().trainingCampaigns = null;
    const waiting = prepared({ eigentuemer: "nein" }, "pruefen", "hängend"); callRow(waiting.callId).aiDecision = "zurueckgewiesen";
    expect(await answer(waiting.callId, "eigentuemer", "ja")).toMatchObject({ training: true, decision: "pruefen", aiDecision: "freigegeben", lead: null });
    expect(leadRow(waiting.leadId).status).toBe("hängend");
    config().trainingMode = false;
    const manual = prepared({ eigentuemer: "nein" }, "zurueckgewiesen", "fehlerhaft"); callRow(manual.callId).decidedBy = "manuell";
    expect(await answer(manual.callId, "eigentuemer", "ja")).toMatchObject({ decision: "zurueckgewiesen", lead: null }); expect(leadRow(manual.leadId).status).toBe("fehlerhaft");
  }, 60_000);

  it("Gespräch: Gibt eine Antwort das Gespräch frei, fragt die Oberfläche vorher nach – Abbrechen ändert nichts, Bestätigen gibt frei und nimmt den Lead mit", async () => {
    config().autoDeliver = true;
    const target = prepared({ eigentuemer: "nein" }, "zurueckgewiesen", "fehlerhaft");
    const root = await open(`page=Gespräche&callId=${target.callId}`, 3000); await until(() => Boolean(root.querySelector(".gq-qlist")));
    expect(clean(root.querySelector('section[aria-label="Prüffragen"] .gq-panel-head p')?.textContent)).toContain("Jede Antwort lässt sich von Hand ändern – die Entscheidung folgt sofort, und der Lead geht mit.");
    const item = () => Array.from(root.querySelectorAll(".gq-qlist .gq-q")).find((node) => node.querySelector(".gq-answer.is-nein.is-on"))!;
    expect(item()).toBeTruthy();
    // eine Antwort, die nichts freigibt (eine andere Frage auf „Unklar“), geht ohne Rückfrage durch
    const other = Array.from(root.querySelectorAll(".gq-qlist .gq-q")).find((node) => node !== item() && node.querySelector(".gq-rule.is-required") && node.querySelector(".gq-answer.is-ja.is-on"))!;
    await click(other.querySelector(".gq-answer.is-unklar"), 1200); expect(document.querySelector(".app-confirm")).toBeNull();
    await click(other.querySelector(".gq-answer.is-ja"), 1200); expect(document.querySelector(".app-confirm")).toBeNull(); // der K.-o. steht noch auf Nein
    expect(callRow(target.callId).decision).toBe("zurueckgewiesen");
    // „Ja“ auf die Frage mit Nein: Damit wären alle Fragen erfüllt → Rückfrage
    await click(item().querySelector(".gq-answer.is-ja"), 500);
    let question = document.querySelector<HTMLElement>(".app-confirm")!; expect(question).toBeTruthy();
    expect(clean(question.querySelector(".app-confirm-text")?.textContent)).toBe("Mit dieser Antwort sind alle entscheidenden Fragen erfüllt: Das Gespräch wird freigegeben, und der Lead geht gleich an die passende Auslieferung.");
    expect(byText(question, "button", "Freigeben & ausliefern")).toBeTruthy();
    await click(byText(question, "button", "Abbrechen"), 600);
    expect(document.querySelector(".app-confirm")).toBeNull(); expect(callRow(target.callId).decision).toBe("zurueckgewiesen"); expect(callRow(target.callId).qualificationAnswers.eigentuemer.answer).toBe("nein"); expect(leadRow(target.leadId).status).toBe("fehlerhaft");
    await click(item().querySelector(".gq-answer.is-ja"), 500);
    question = document.querySelector<HTMLElement>(".app-confirm")!; expect(question).toBeTruthy();
    await click(byText(question, "button", "Freigeben & ausliefern"), 1800);
    expect(document.querySelector(".app-confirm")).toBeNull();
    expect(callRow(target.callId)).toMatchObject({ decision: "freigegeben", decidedBy: "automatisch" }); expect(callRow(target.callId).qualificationAnswers.eigentuemer).toMatchObject({ answer: "ja", by: "hand" });
    expect(["zugewiesen", "genehmigt"]).toContain(leadRow(target.leadId).status); // freigegeben – und an die passende Bestellung, wenn es eine gibt
    // ist das Gespräch schon grün, fragt eine weitere Antwort nicht noch einmal
    await until(() => Boolean(root.querySelector(".gq-pill.is-freigegeben")));
    const info = Array.from(root.querySelectorAll(".gq-qlist .gq-q")).find((node) => node.querySelector(".gq-rule.is-info") && node.querySelector(".gq-answer.is-ja.is-on"));
    if (info) { await click(info.querySelector(".gq-answer.is-unklar"), 1000); expect(document.querySelector(".app-confirm")).toBeNull(); }
  }, 90_000);

  it("Gespräch in der Einarbeitung: keine Rückfrage – die Antwort ändert nur den Vorschlag der KI", async () => {
    config().autoDeliver = true; config().trainingMode = true; config().trainingSince = new Date(); config().trainingCampaigns = null;
    const target = prepared({ eigentuemer: "nein" }, "pruefen", "hängend"); callRow(target.callId).aiDecision = "zurueckgewiesen";
    const root = await open(`page=Gespräche&callId=${target.callId}`, 3000); await until(() => Boolean(root.querySelector(".gq-qlist")));
    const item = Array.from(root.querySelectorAll(".gq-qlist .gq-q")).find((node) => node.querySelector(".gq-answer.is-nein.is-on"))!; expect(item).toBeTruthy();
    await click(item.querySelector(".gq-answer.is-ja"), 1500);
    expect(document.querySelector(".app-confirm")).toBeNull();
    expect(callRow(target.callId)).toMatchObject({ decision: "pruefen", aiDecision: "freigegeben" }); expect(leadRow(target.leadId).status).toBe("hängend");
  }, 60_000);

  it("Käufer mit Schnittstelle: Ohne Endpoint für die Kategorie gilt der Lead nicht mehr als ausgeliefert – mit Endpoint geht er raus; ohne Schnittstelle wie bisher im Portal", async () => {
    const categories = table("leadCategories").filter((row) => !row.isTemplate && row.status !== "archiviert"); const [first, second] = categories; expect(second).toBeTruthy();
    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv" && !row.integrationId && !table("deliveryEndpoints").some((endpoint) => endpoint.membershipId === row.id))!; expect(buyer).toBeTruthy();
    const user = table("users").find((row) => row.id === buyer.userId)!; const buyerName = String(user.company ?? user.name ?? "Beispielkäufer");
    const order = await callProcedure("leadops.createOrder", { name: "V460 Beispiel", buyerName, categoryId: first.id, quantity: 9, unitPrice: 40, status: "aktiv" }) as Row;
    await callProcedure("leadops.saveOrderWorkspace", { orderId: order.orderId, name: "V460 Beispiel", buyerName, buyerUserId: buyer.userId, categoryId: first.id, categoryIds: [first.id], quantity: 9, unitPrice: 40, supplierId: null, supplierMode: "alle", supplierIds: [], deliveryInterval: "sofort", compensateClaims: false, priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"], deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
    let count = 0;
    const lead = async () => { count += 1; const made = await callProcedure("leadops.importLead", { categoryId: first.id, firstName: "Erika", lastName: `Beispiel ${count}`, city: "Kiel", postcode: "24103", phone: `+49 151 5550060${count}`, email: `v460-kundin-${count}@beispiel.example`, metadata: { street: `Beispielweg ${count}` } }) as Row; return table("leads").find((row) => row.publicId === made.publicId)!; };
    const assign = (publicId: string) => callProcedure("leadops.assignLeadsToOrder", { publicIds: [publicId], orderId: order.orderId }) as Promise<Row>;
    const deliveries = (leadId: number) => table("leadDeliveries").filter((row) => row.leadId === leadId).map((row) => ({ result: String(row.result), reason: String(row.skipReason ?? "") }));
    const endpoint = (categoryId: number, extra: Row = {}) => callProcedure("leadops.saveDeliveryEndpoint", { membershipId: buyer.id, categoryId, enabled: true, method: "POST", url: "https://kundin-crm.example/api/leads", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: "", omitAutoFields: false, rotate: false, valueMappings: [], ...extra }) as Promise<Row>;
    // ohne Schnittstelle: wie bisher im Portal („angeboten“)
    const portal = await lead();
    expect(await assign(portal.publicId)).toMatchObject({ updated: 1, delivered: 1, open: 0 }); expect(leadRow(portal.id).status).toBe("zugewiesen");
    expect(deliveries(portal.id)).toContainEqual({ result: "angeboten", reason: "" });
    // der Käufer bekommt eine Schnittstelle – aber nur für eine andere Sparte: Ein Lead dieser Sparte geht nicht mehr „von Hand“ raus
    await endpoint(second.id);
    const held = await lead();
    expect(await assign(held.publicId)).toMatchObject({ updated: 1, delivered: 0, open: 1 }); expect(leadRow(held.id).status).not.toBe("zugewiesen");
    expect(deliveries(held.id).filter((row) => row.result === "angeboten" || row.result === "angenommen")).toEqual([]);
    expect(deliveries(held.id).some((row) => row.result === "übersprungen" && row.reason === `Für „${first.name}“ ist bei ${buyerName} keine Schnittstelle eingerichtet – nicht gesendet`)).toBe(true);
    // Endpoint für die Sparte, aber ausgeschaltet → der Grund sagt es
    const own = await endpoint(first.id, { enabled: false });
    expect(await assign(held.publicId)).toMatchObject({ updated: 1, delivered: 0, open: 1 });
    expect(deliveries(held.id).some((row) => row.result === "übersprungen" && row.reason === `Die Schnittstelle von ${buyerName} für „${first.name}“ ist ausgeschaltet – nicht gesendet`)).toBe(true);
    // eingeschaltet → derselbe Lead geht über die Schnittstelle raus
    await endpoint(first.id, { id: own.id, enabled: true });
    expect(await assign(held.publicId)).toMatchObject({ updated: 1, delivered: 1, open: 0 }); expect(leadRow(held.id).status).toBe("zugewiesen");
    expect(deliveries(held.id).some((row) => row.result === "angenommen")).toBe(true);
  }, 60_000);
});
