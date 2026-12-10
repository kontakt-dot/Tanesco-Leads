import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AROUNDHOME_TEMPLATE, aroundhomeTemplateWith } from "../../../../shared/aroundhome";
import { groupOrderRows, type OrderGroupRow } from "../../../../shared/order-groups";
import type { RefusalAnalysis } from "../../../../shared/refusal-analysis";

/**
 * Version 472 – Vorschau (alle Namen und Nummern sind erfunden), zwei Aufträge vom 09.12.:
 *  • „Mach die Push-Versuche raus, ich will die tatsächlich ausgelieferte Zahl nur sehen … mach die Push-Versuche bei API-Fehler rein …
 *    und mach eine klare Trennlinie beim Dashboard zwischen den Kunden.“
 *  • „Kontrollier mal noch mal wirklich, ob das so ist, ob da irgendwo ein Fehler ist, woran das liegt“ – Absagen „kein Partner“ bei Aroundhome.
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
const count = (value: number) => value.toLocaleString("de-DE");
const rate = (part: number, whole: number) => whole > 0 ? `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %` : "–";

const AVAILABLE = '{"code":4,"error":"no partner available"}';
const CRITERIA = '{"code":4,"error":"no partner due to response criteria"}';
/** Ein Käufer mit Aroundhome-Vorlage (Solaranlagen) und 13 Übergaben: Sachsen fast alles abgelehnt („kein Fachbetrieb frei“), NRW fast alles angenommen. */
async function refusals() {
  const created = await call("leadops.createMember", { firstName: "Hanna", lastName: "Portal", company: "V472 Haus Portal GmbH", email: "v472-portal@kunde.example", password: "Sicher!Passwort2026", kind: "benutzer", status: "aktiv" });
  const membership = table("memberships").find((row) => row.userId === created.userId)!;
  await call("leadops.createCategory", { shortcode: "V472PV", name: "V472 Photovoltaik", defaultLeadPrice: "40.00" }); const category = table("leadCategories").find((row) => row.shortcode === "V472PV")!;
  const endpointTemplate = table("deliveryEndpoints")[0]; const endpointId = Math.max(0, ...table("deliveryEndpoints").map((row) => Number(row.id) || 0)) + 1;
  table("deliveryEndpoints").push({ ...endpointTemplate, id: endpointId, membershipId: membership.id, categoryId: category.id, url: "https://partner.hausportal.example/api/v2/inquiries", enabled: true, bodyTemplate: aroundhomeTemplateWith(AROUNDHOME_TEMPLATE, { partner_id: "12345", product_id: "30" }), valueMappings: [], sentCount: 0 });
  const template = table("leads").find((row) => row.kind !== "vertrieb")!; let nextLead = Math.max(...table("leads").map((row) => Number(row.id) || 0)) + 1; let nextEvent = Math.max(0, ...table("integrationEvents").map((row) => Number(row.id) || 0)) + 1;
  const send = (index: number, postcode: string, kwh: string, eventType: "geliefert" | "abgelehnt", body: string) => {
    const lead = { ...template, id: nextLead++, publicId: `V472A${index}`, categoryId: category.id, firstName: "Lea", lastName: `Absage${index}`, email: `v472a-${index}@example.de`, phone: `+49 30 47210${String(index).padStart(2, "0")}`, postcode, city: postcode.startsWith("0") ? "Dresden" : "Dülmen", country: "DE", status: eventType === "geliefert" ? "ausgeliefert" : "vorab_abgelehnt", supplierId: null, supplierName: null, assignedUserId: null, assignedAt: null, metadata: { hausart: "Ein-/Zweifamilienhaus", stromverbrauch: kwh, entscheider: "Ja" }, createdAt: new Date(Date.now() - (60 + index) * 60_000) };
    table("leads").push(lead);
    table("integrationEvents").push({ id: nextEvent++, tenantId: template.tenantId, leadId: lead.id, endpointId, integrationId: null, categoryId: category.id, eventType, responseStatus: eventType === "geliefert" ? 200 : 422, responseBody: body, externalReference: lead.publicId, occurredAt: new Date(Date.now() - (30 + index) * 60_000), createdAt: new Date() });
    return lead;
  };
  for (let index = 1; index <= 5; index += 1) send(index, "48249", "4.000 - 6.000 kWh", "geliefert", '{"id":4720' + index + "}");
  const criteria = send(6, "48249", "4.000 - 6.000 kWh", "abgelehnt", CRITERIA);
  send(7, "01067", "0 - 3.000 kWh", "geliefert", '{"id":47207}');
  const available = send(8, "01067", "0 - 3.000 kWh", "abgelehnt", AVAILABLE);
  for (let index = 9; index <= 12; index += 1) send(index, "01067", "0 - 3.000 kWh", "abgelehnt", AVAILABLE);
  send(13, "48249", "4.000 - 6.000 kWh", "abgelehnt", '{"code":5,"error":"customer already exists"}');
  return { company: "V472 Haus Portal GmbH", criteria, available };
}

describe("Version 472 – Dashboard nur „Ausgeliefert“, Push-Versuche und Absagen unter „API-Fehler“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Dashboard: die Tabelle zeigt nur, was ankam – „Ausgeliefert“ ist die Zahl der Kachel-Logik; ein Klick führt zu den Push-Versuchen", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group").length > 0);
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    expect(Array.from(section.querySelectorAll("thead th")).map((node) => clean(node.textContent))).toEqual(["Kunde", "Lieferant & Sparte", "Ausgeliefert", "Reklamiert", "Übrig", "Storno", "Umsatz"]);
    expect(clean(section.querySelector("table")?.textContent)).not.toMatch(/Gepusht|Dublette|Abgelehnt|Annahme/); expect(section.querySelector(".db-dup, .db-refused")).toBeNull();
    const data = await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { rows: OrderGroupRow[]; totals: Record<string, number> };
    const groups = groupOrderRows(data.rows).slice(0, 10);
    // je Kunde die erste Zahl = seine ausgelieferten Leads; die Kunden stehen danach sortiert
    const heads = Array.from(section.querySelectorAll("tbody.db-group > tr:first-child")).map((tr) => clean(tr.querySelector("td.num")?.textContent));
    expect(heads).toEqual(groups.map((group) => count(group.totals.accepted)));
    expect(groups.map((group) => group.totals.accepted)).toEqual([...groups.map((group) => group.totals.accepted)].sort((a, b) => b - a));
    expect(clean(section.querySelector("tfoot td.num")?.textContent)).toBe(count(data.totals.accepted));
    await click(section.querySelector(".db-push-link"), 1500);
    await until(() => Boolean(root.querySelector(".af-push")));
    expect(clean(root.querySelector(".af h1")?.textContent)).toBe("API-Fehler"); expect(root.querySelector('section[aria-label="Push-Versuche"]')).toBeTruthy();
  }, 60_000);

  it("API-Fehler → „Push-Versuche“: dieselben Zahlen wie bisher im Dashboard; ein Klick zeigt genau so viele Leads und öffnet den Lead", async () => {
    const root = await open("page=API-Fehler", 3000); await until(() => root.querySelectorAll(".af-push-table tbody tr").length > 0);
    const data = await call("leadops.orderDeliveryStatistics", {}) as { rows: OrderGroupRow[]; totals: Record<string, number> };
    const groups = groupOrderRows(data.rows); expect(groups.length).toBeGreaterThan(0);
    const panel = root.querySelector('section[aria-label="Push-Versuche"]')!;
    expect(Array.from(panel.querySelectorAll("thead th")).map((node) => clean(node.textContent))).toEqual(["Kunde", "Gepusht", "Ausgeliefert", "Dublette", "Abgelehnt", "Annahme"]);
    const figures = (row: Record<string, number>) => { const duplicates = Math.min(row.rejected, row.duplicates ?? 0); const refused = Math.max(0, row.rejected - duplicates); return [count(row.pushed), count(row.accepted), duplicates ? count(duplicates) : "–", refused ? count(refused) : "–", rate(row.accepted, row.pushed)].map(clean); };
    const headRows = Array.from(panel.querySelectorAll("tr.af-push-head"));
    expect(headRows.map((tr) => clean(tr.querySelector("th strong")?.textContent))).toEqual(groups.map((group) => group.buyerName));
    expect(headRows.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => clean(td.textContent)))).toEqual(groups.map((group) => figures(group.totals as unknown as Record<string, number>)));
    if (groups.length > 1) expect(Array.from(panel.querySelectorAll("tfoot td")).map((td) => clean(td.textContent))).toEqual(figures(data.totals));
    // „Ausgeliefert“ ist dieselbe Zahl wie im Dashboard (dieselbe Abfrage)
    expect(groups.reduce((sum, group) => sum + group.totals.accepted, 0)).toBe(data.totals.accepted);
    const first = panel.querySelector<HTMLButtonElement>("tr.af-push-head .db-pick")!; const shown = Number(clean(first.textContent).replace(/\D/g, ""));
    expect(first.getAttribute("aria-label")).toBe(`Gepusht: ${shown} ${shown === 1 ? "Lead" : "Leads"} ansehen`);
    await click(first, 900); await until(() => Boolean(document.querySelector(".db-pick-dialog .db-pick-list li")));
    const dialog = document.querySelector(".db-pick-dialog")!; expect(dialog.querySelectorAll(".db-pick-list li")).toHaveLength(Math.min(500, shown));
    expect(clean(dialog.querySelector(".db-pick-count")?.textContent)).toBe(`· ${shown} ${shown === 1 ? "Lead" : "Leads"}`);
    const lead = dialog.querySelector<HTMLButtonElement>(".db-pick-list li button:not(:disabled)")!; const publicId = clean(lead.querySelector(".db-pick-name small")?.textContent).split(" · ")[0];
    await click(lead, 1500);
    expect(document.querySelector(".db-pick-dialog")).toBeNull(); expect(window.location.search).toContain("page=Leads"); expect(decodeURIComponent(window.location.search)).toContain(publicId);
  }, 60_000);

  it("API-Fehler → „Absagen auswerten“: zwei Gründe bei „kein Partner“, Wortlaut, Auffälliges, Bundesland und Antworten des Kunden", async () => {
    const setup = await refusals();
    const overview = await call("leadops.apiErrorOverview", { days: 30 }) as { refusals: RefusalAnalysis; problems: Array<{ publicId: string; title: string; advice: string }> };
    const mine = overview.refusals.buyers.find((buyer) => buyer.buyerName === setup.company)!;
    expect(mine).toMatchObject({ sent: 13, accepted: 6, duplicates: 1, refused: 6, percent: 50 });
    expect(mine.reasons.map((reason) => [reason.cause, reason.count])).toEqual([["kein_partner", 5], ["antworten", 1]]);
    expect(mine.questionnaires[0]).toMatchObject({ product: 30, name: "Solaranlagen", answered: 12 });
    // die Liste erklärt beide Gründe verschieden – mit dem passenden Rat
    expect(overview.problems.find((problem) => problem.publicId === setup.criteria.publicId)).toMatchObject({ title: "Die Antworten des Kunden passen zu keinem Fachbetrieb des Empfängers." });
    expect(overview.problems.find((problem) => problem.publicId === setup.criteria.publicId)!.advice).toContain("Später noch einmal senden hilft nicht");
    expect(overview.problems.find((problem) => problem.publicId === setup.available.publicId)).toMatchObject({ title: "Der Empfänger hat gerade keinen Platz für diesen Lead." });

    const root = await open("page=API-Fehler", 3000); await until(() => root.querySelectorAll(".af-rf-buyer").length > 0);
    const card = Array.from(root.querySelectorAll<HTMLElement>(".af-rf-buyer")).find((node) => clean(node.querySelector("header strong")?.textContent) === setup.company)!; expect(card).toBeTruthy();
    expect(clean(card.querySelector("header span")?.textContent)).toBe("13 Leads: 6 angenommen · 1 Dublette · 6 abgelehnt – abgelehnt wurden 50 % (ohne Dubletten)"); // v473: jeder Lead zählt einmal (hieß „13 Übergaben“)
    expect(card.querySelector(".af-rf-attempts")).toBeNull(); // jeder Lead ging hier genau einmal raus – dann steht keine Zeile „Gesendet wurde …“ da
    const reasons = Array.from(card.querySelectorAll(".af-rf-reasons li")).map((node) => [clean(node.querySelector("b")?.textContent), clean(node.querySelector("strong")?.textContent), clean(node.querySelector("small")?.textContent)]);
    expect(reasons).toEqual([["5 ×", "Gerade kein Fachbetrieb frei", "Wortlaut des Käufers: „no partner available“"], ["1 ×", "Antworten des Kunden passen zu keinem Fachbetrieb", "Wortlaut des Käufers: „no partner due to response criteria“"]]);
    expect(clean(card.querySelector(".af-rf-note")?.textContent)).toContain("1 Dublette: Der Käufer kannte den Kontakt schon.");
    const notable = Array.from(card.querySelectorAll(".af-rf-notable li")).map((node) => clean(node.textContent));
    expect(notable.some((line) => line.startsWith("Bundesland") && line.includes("Sachsen") && line.includes("5 von 6 abgelehnt (83 %)"))).toBe(true);
    expect(notable.some((line) => line.startsWith("Antwort") && line.includes("Stromverbrauch") && line.includes("Bis 3.000 kWh") && line.includes("5 von 6 abgelehnt (83 %)"))).toBe(true);
    const summaries = Array.from(card.querySelectorAll("details > summary")).map((node) => clean(node.textContent));
    expect(summaries).toEqual(["Nach Bundesland", "Nach Uhrzeit", "Nach den Antworten des Kunden – Solaranlagen"]);
    const regionRows = Array.from(card.querySelectorAll('table[aria-label$="Absagen nach Bundesland"] tbody tr')).map((tr) => [clean(tr.querySelector("th")?.textContent), ...Array.from(tr.querySelectorAll("td")).map((td) => clean(td.textContent))]);
    expect(regionRows).toEqual([["Sachsenauffällig", "6", "5", "83 %"], ["Nordrhein-Westfalen", "6", "1", "17 %"]]); // bei gleich vielen Übergaben steht oben, wo mehr abgelehnt wurde
    const kwh = Array.from(card.querySelectorAll(".af-rf-question")).find((node) => clean(node.querySelector("h4")?.textContent) === "Wie hoch ist Ihr jährlicher Stromverbrauch?")!;
    expect(Array.from(kwh.querySelectorAll("tbody tr")).map((tr) => [clean(tr.querySelector("th")?.textContent), ...Array.from(tr.querySelectorAll("td")).slice(0, 2).map((td) => clean(td.textContent))])).toEqual([["Bis 3.000 kWhauffällig", "6", "5"], ["4.001 - 6.000 kWh", "6", "1"]]);
    // die beiden Leads stehen auch in der Liste darunter – mit verschiedenen Sätzen
    const rows = Array.from(root.querySelectorAll(".af-list .af-row")).map((node) => clean(node.textContent));
    expect(rows.some((text) => text.includes("Absage6") && text.includes("Die Antworten des Kunden passen zu keinem Fachbetrieb des Empfängers."))).toBe(true);
    expect(rows.some((text) => text.includes("Absage8") && text.includes("Der Empfänger hat gerade keinen Platz für diesen Lead."))).toBe(true);
  }, 90_000);
});
