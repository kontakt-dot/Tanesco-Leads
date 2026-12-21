import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AROUNDHOME_TEMPLATE, aroundhomeTemplateWith } from "../../../../shared/aroundhome";
import type { RefusalAnalysis } from "../../../../shared/refusal-analysis";
import { berlinDaysBetween, shiftDay } from "../../../../shared/berlin-days";
import { berlinBound, berlinDay } from "../../../../shared/partner-report";

/**
 * Version 473 – Vorschau (alle Namen und Nummern sind erfunden), Aufträge und Bilder vom 09.12. abends:
 *  • „Mach KI-Abweichungen wieder als Feld bei Dialer und Bewertung rein.“
 *  • Zuordnung der Dialer-Kampagnen: Das Feld „Neue Gespräche vom Dialer landen in“ umstellen verschiebt nichts still.
 *  • Bilder der Seite „API-Fehler“: Derselbe Lead ging dreimal an denselben Käufer – „Absagen auswerten“ zählt jeden Lead einmal,
 *    und nach einem Nein fragt die Software nicht noch einmal von selbst.
 */
type Row = Record<string, any>;
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const nextId = (name: string) => Math.max(0, ...table(name).map((row) => Number(row.id) || 0)) + 1;
const dialog = () => Array.from(document.querySelectorAll<HTMLElement>(".cq-dialog")).pop()!;
const CRITERIA = '{"code":4,"error":"no partner due to response criteria"}';

describe("Version 473 – KI-Abweichungen unter „Dialer & Bewertung“, Dialer-Zuordnung, Absagen je Lead einmal, kein erneutes Senden nach einem Nein", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("KI-Abweichungen: ein Abschnitt in „Dialer & Bewertung“ – kein eigener Knopf mehr; ein alter Link führt hin", async () => {
    const root = await open("page=Gespräche&view=KI-Abweichungen", 3000); await until(() => Boolean(root.querySelector(".gs-rail")));
    expect(Array.from(root.querySelectorAll(".people-header-actions button")).map((node) => clean(node.textContent).replace(/\d+$/, ""))).toEqual(["Gespräche", "Agenten", "Controlling" /* v528 */]); // v524: vorher „Dialer & Bewertung“
    expect(clean(root.querySelector(".gs-rail .gs-nav.is-on b")?.textContent)).toBe("KI-Abweichungen");
    await until(() => Boolean(root.querySelector(".gs-main .ka-page"))); expect(root.querySelector(".gs-main .ka-page")).toBeTruthy(); expect(root.querySelector(".gs-savebar")).toBeNull();
    // ein anderer Abschnitt und zurück – die Adresse merkt sich den Abschnitt
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".gs-rail .gs-nav")).find((node) => clean(node.querySelector("b")?.textContent) === "Anbindung"), 600);
    expect(new URLSearchParams(window.location.search).get("bereich")).toBeNull(); expect(root.querySelector(".ka-page")).toBeNull();
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".gs-rail .gs-nav")).find((node) => clean(node.querySelector("b")?.textContent) === "KI-Abweichungen"), 800);
    expect(new URLSearchParams(window.location.search).get("bereich")).toBe("KI-Abweichungen"); expect(root.querySelector(".ka-page")).toBeTruthy();
  }, 60_000);

  it("Kampagnen vom Dialer: „nicht zugeordnet“ steht klar da – und das Umstellen des Feldes lässt die Kampagne, wo sie ist (fest zugeordnet)", async () => {
    await call("leadops.setCallQaDefaultCampaign", { campaign: "PV Q4" });
    const template = table("callRecords").find((row) => row.campaign === "PV Q4" && row.status === "bewertet") ?? table("callRecords")[0];
    table("callRecords").push({ ...template, id: nextId("callRecords"), externalCallId: "v473-dialer-1", campaign: "PV Q4", dialerCampaign: "V473 Dialer Nord", leadId: null, createdAt: new Date(), startedAt: new Date() });
    const names = async () => (await call("leadops.listDialerCampaignNames")) as Array<{ name: string; target: string | null; via: string }>;
    expect((await names()).find((row) => row.name === "V473 Dialer Nord")).toMatchObject({ target: "PV Q4", via: "standard" });
    const root = await open("page=Gespräche", 900);
    await act(async () => { fireEvent.change(root.querySelector<HTMLSelectElement>(".db-bar-host select[aria-label='Kampagne']")!, { target: { value: "PV Q4" } }); }); await settle(400);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".cq-tool")).find((node) => /Einstellen/.test(node.textContent ?? "")), 800);
    const rowOf = (name: string) => Array.from(dialog().querySelectorAll<HTMLElement>(".cq-dialer-row")).find((row) => row.querySelector(".cq-dialer-name b")?.textContent === name)!;
    await until(() => Boolean(rowOf("V473 Dialer Nord")));
    const state = rowOf("V473 Dialer Nord").querySelector(".cq-dialer-state")!; expect(clean(state.textContent)).toBe("nicht zugeordnet"); expect(state.classList.contains("is-open")).toBe(true);
    expect(clean(rowOf("V473 Dialer Nord").querySelector(".cq-dialer-warn")?.textContent)).toBe("Nur über das Feld „Neue Gespräche vom Dialer landen in“. Wähle im Auswahlfeld die Kampagne, dann ist es fest.");
    expect(clean(rowOf("V473 Dialer Nord").querySelector<HTMLSelectElement>(".cq-dialer-target")!.options[0].textContent)).toBe("Nicht zugeordnet – landet in „PV Q4“");
    expect(rowOf("WP Herbst Nord").querySelector(".cq-dialer-state")?.classList.contains("is-open")).toBe(false); expect(rowOf("WP Herbst Nord").querySelector(".cq-dialer-warn")).toBeNull();
    // Feld umstellen auf „Kampagne laut Dialer“ → die Kampagne bleibt bei „PV Q4“, jetzt fest; die Liste lädt neu
    const field = dialog().querySelector<HTMLSelectElement>(".cq-default-campaign")!; expect(field.value).toBe("PV Q4");
    await act(async () => { fireEvent.change(field, { target: { value: "" } }); }); await settle(900);
    expect(table("callQaConfigs")[0].defaultCampaign ?? null).toBeNull();
    expect((await names()).find((row) => row.name === "V473 Dialer Nord")).toMatchObject({ target: "PV Q4", via: "zuordnung" });
    await until(() => clean(rowOf("V473 Dialer Nord")?.querySelector(".cq-dialer-state")?.textContent) === "zugeordnet");
    expect(clean(rowOf("V473 Dialer Nord").querySelector(".cq-dialer-state")?.textContent)).toBe("zugeordnet"); expect(rowOf("V473 Dialer Nord").querySelector(".cq-dialer-warn")).toBeNull();
    expect(clean(document.body.textContent)).toContain("„V473 Dialer Nord“ bleibt bei „PV Q4“"); expect(clean(document.body.textContent)).toContain("– jetzt fest zugeordnet."); // jede Dialer-Kampagne, die nur am Feld hing, wird genannt
    // noch einmal umstellen: nichts hing mehr nur am Feld
    expect((await call("leadops.setCallQaDefaultCampaign", { campaign: "PV Q4" })).kept).toEqual([]);
  }, 60_000);

  it("API-Fehler → „Absagen auswerten“: Ein Lead, der dreimal gesendet wurde, zählt einmal – wie oft gesendet wurde, steht dabei", async () => {
    const created = await call("leadops.createMember", { firstName: "Hanna", lastName: "Portal", company: "V473 Haus Portal GmbH", email: "v473-portal@kunde.example", password: "Sicher!Passwort2026", kind: "benutzer", status: "aktiv" });
    const membership = table("memberships").find((row) => row.userId === created.userId)!;
    await call("leadops.createCategory", { shortcode: "V473PV", name: "V473 Photovoltaik", defaultLeadPrice: "40.00" }); const category = table("leadCategories").find((row) => row.shortcode === "V473PV")!;
    const endpointId = nextId("deliveryEndpoints");
    table("deliveryEndpoints").push({ ...table("deliveryEndpoints")[0], id: endpointId, membershipId: membership.id, categoryId: category.id, url: "https://partner.hausportal.example/api/v2/inquiries", enabled: true, bodyTemplate: aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "12345", product_id: "30" }), valueMappings: [], sentCount: 0 });
    const template = table("leads").find((row) => row.kind !== "vertrieb")!;
    const lead = (index: number, status: string) => { const row = { ...template, id: nextId("leads"), publicId: `V473A${index}`, categoryId: category.id, firstName: "Lea", lastName: `Absage${index}`, email: `v473a-${index}@example.de`, phone: `+49 30 47310${String(index).padStart(2, "0")}`, postcode: "48249", city: "Dülmen", country: "DE", status, supplierId: null, supplierName: null, assignedUserId: null, assignedAt: null, metadata: { hausart: "Ein-/Zweifamilienhaus", entscheider: "Ja" }, createdAt: new Date(Date.now() - 3 * 3_600_000) }; table("leads").push(row); return row; };
    const event = (leadId: number, minutesAgo: number, ok: boolean, body: string) => table("integrationEvents").push({ id: nextId("integrationEvents"), tenantId: template.tenantId, leadId, endpointId, integrationId: null, categoryId: category.id, eventType: ok ? "geliefert" : "abgelehnt", responseStatus: ok ? 200 : 422, responseBody: body, externalReference: `V473-${leadId}`, occurredAt: new Date(Date.now() - minutesAgo * 60_000), createdAt: new Date() });
    const refused = lead(1, "hängend"); for (const minutes of [150, 120, 90]) event(refused.id, minutes, false, CRITERIA); // dreimal dieselbe Absage
    const accepted = lead(2, "ausgeliefert"); event(accepted.id, 80, true, '{"id":47302}');
    const later = lead(3, "ausgeliefert"); event(later.id, 70, false, CRITERIA); event(later.id, 40, true, '{"id":47303}'); // erst abgelehnt, nach der Berichtigung angenommen
    const overview = await call("leadops.apiErrorOverview", { days: 30 }) as { refusals: RefusalAnalysis };
    const mine = overview.refusals.buyers.find((buyer) => buyer.buyerName === "V473 Haus Portal GmbH")!;
    expect(mine).toMatchObject({ sent: 3, attempts: 6, accepted: 2, refused: 1, duplicates: 0, faults: 0, percent: 33 }); expect(mine.reasons).toMatchObject([{ cause: "antworten", count: 1 }]);
    const root = await open("page=API-Fehler&fenster=absagen", 3000); await until(() => Boolean(root.querySelector('li[aria-label="Absagen: V473 Haus Portal GmbH"]'))); // v476: „Absagen auswerten“ ist ein Fenster – so öffnet es auch der Link im Dashboard
    const card = root.querySelector('li[aria-label="Absagen: V473 Haus Portal GmbH"]')!;
    expect(clean(card.querySelector("header span")?.textContent)).toBe("3 Leads: 2 angenommen · 1 abgelehnt – abgelehnt wurden 33 % (ohne Dubletten)");
    expect(clean(card.querySelector(".af-rf-attempts")?.textContent)).toBe("Gesendet wurde 6-mal: Manche Leads gingen mehrmals raus. Hier zählt jeder Lead einmal – mit seiner letzten Antwort.");
    expect(clean(card.querySelector(".af-rf-reasons li b")?.textContent)).toBe("1 ×");
    expect(clean(root.querySelector('section[aria-label="Absagen auswerten"] .af-head p')?.textContent)).toContain("Jeder Lead zählt einmal, auch wenn er mehrmals gesendet wurde.");
    expect(root.querySelector('section[aria-label="Push-Versuche"]')).toBeNull(); // v476: die Push-Versuche (jeder Versuch gezählt) sind wieder raus
  }, 60_000);

  it("Zeitplaner: Nach einem Nein des Käufers kein neuer Versuch – ein zurückgehaltener Lead wird weiter versucht", async () => {
    const config = table("orderOperationalConfigs").find((row) => table("orders").some((order) => order.id === row.orderId))!; const order = table("orders").find((row) => row.id === config.orderId)!;
    const base = (await call("leadops.runScheduledDeliveries")).refused as number;
    const template = table("leads").find((row) => row.kind !== "vertrieb")!;
    const lead: Row = { ...template, id: nextId("leads"), publicId: "V473NEIN1", firstName: "Nora", lastName: "Nein", email: "v473-nein@example.de", phone: "+49 30 4732001", status: "vorab_abgelehnt", assignedUserId: null, assignedAt: null, metadata: { assignedOrderId: order.id, assignedOrderNumber: order.orderNumber }, createdAt: new Date(Date.now() - 2 * 3_600_000), updatedAt: new Date(Date.now() - 2 * 3_600_000) };
    table("leads").push(lead);
    table("leadDeliveries").push({ ...(table("leadDeliveries")[0] ?? {}), id: nextId("leadDeliveries"), tenantId: template.tenantId, leadId: lead.id, orderId: order.id, chainId: null, stopId: null, buyerName: order.buyerName ?? "Käufer", unitPrice: "0.00", result: "abgelehnt", skipReason: null, claimId: null, occurredAt: new Date(Date.now() - 90 * 60_000) });
    const answer: Row = { id: nextId("integrationEvents"), tenantId: template.tenantId, leadId: lead.id, endpointId: null, integrationId: null, categoryId: lead.categoryId, eventType: "abgelehnt", responseStatus: 422, responseBody: CRITERIA, externalReference: lead.publicId, occurredAt: new Date(Date.now() - 90 * 60_000), createdAt: new Date() };
    table("integrationEvents").push(answer);
    const attempts = () => table("leadDeliveries").filter((row) => row.leadId === lead.id).length;
    const first = await call("leadops.runScheduledDeliveries");
    expect(first.refused).toBe(base + 1); expect(attempts()).toBe(1); expect(table("leads").find((row) => row.id === lead.id)!.status).toBe("vorab_abgelehnt"); // kein neuer Versuch, kein „aufgegeben“
    expect(first.details.filter((line: string) => line.startsWith("V473NEIN1"))).toEqual([]);
    // zwei Wochen ohne Änderung am Lead: Der Zeitplaner lädt ihn nicht mehr (seine Liste bleibt kurz) – am Lead ändert das nichts; wird er geändert, ist er wieder dabei
    const stable = await call("leadops.runScheduledDeliveries"); expect(stable.refused).toBe(base + 1); // Stand, an dem sich nichts mehr tut
    lead.updatedAt = new Date(Date.now() - 15 * 86_400_000);
    const old = await call("leadops.runScheduledDeliveries"); expect(old.refused).toBe(stable.refused - 1); expect(old.checked).toBe(stable.checked - 1); expect(attempts()).toBe(1); expect(table("leads").find((row) => row.id === lead.id)!.status).toBe("vorab_abgelehnt");
    lead.updatedAt = new Date(); const back = await call("leadops.runScheduledDeliveries"); expect(back.refused).toBe(stable.refused); expect(back.checked).toBe(stable.checked);
    // dieselbe Lage, aber die Software hatte den Lead selbst zurückgehalten (es ging nichts raus) → der Zeitplaner versucht es weiter
    answer.responseBody = "Für Aroundhome fehlt: PLZ – nicht gesendet";
    const second = await call("leadops.runScheduledDeliveries");
    expect(second.refused).toBe(base); expect(attempts() > 1 || table("leads").find((row) => row.id === lead.id)!.status !== "vorab_abgelehnt" || second.details.some((line: string) => line.startsWith("V473NEIN1"))).toBe(true);
  }, 60_000);

  it("Haustür-Übersicht: Der Verlauf zählt Kalendertage in deutscher Zeit – der heutige Tag steht rechts", async () => {
    const today = berlinDay(new Date()); const from = berlinBound(shiftDay(today, -6)); const until = berlinBound(today, true);
    const week = await call("leadops.d2dOverview", { from, until });
    const days = week.days.map((row: Row) => row.day) as string[];
    expect(days).toEqual(berlinDaysBetween(from, until)); expect(days.length).toBe(7); expect(days[6]).toBe(today); expect(days[0]).toBe(shiftDay(today, -6));
    // ohne Angabe: dieselben sieben Tage
    const standard = await call("leadops.d2dOverview", {});
    expect(standard.days.map((row: Row) => row.day)).toEqual(days);
    // jede Erfassung des Zeitraums steht an ihrem deutschen Tag – die Summe der Tage ist die Zahl oben
    expect(week.days.reduce((sum: number, row: Row) => sum + row.captured, 0)).toBe(week.kpis.captured);
    for (const row of week.days as Row[]) expect(row.captured, row.day).toBe(table("d2dCaptures").filter((capture) => berlinDay(new Date(capture.capturedAt)) === row.day && new Date(capture.capturedAt) >= from && new Date(capture.capturedAt) <= until).length);
    // ein einzelner Tag bleibt ein Tag (vorher: der Tag davor)
    const single = await call("leadops.d2dOverview", { from: berlinBound(today), until: berlinBound(today, true) });
    expect(single.days.map((row: Row) => row.day)).toEqual([today]);
  });
});
