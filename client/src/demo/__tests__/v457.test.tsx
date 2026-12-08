import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 457 – Frage vom 08.12.: „Kann ich Testleads schicken?“ Der Testlead an Aroundhome nimmt auf Wunsch Beispiel-Angaben für den Fragebogen mit
 * (Solaranlagen 15 Antworten, Heizung 10) – sonst hätte er nur Kontaktdaten, und der Fragebogen bliebe ungeprüft. Der Haken ist vorbelegt.
 * Alle Namen und Nummern sind erfundene der Vorschau.
 */
function mountIntegration(membershipId: number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><IntegrationTab membershipId={membershipId} webhookUrl={null} /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(150); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
type Sent = { ok: boolean; sent: boolean; subid: string; reference: string | null; message: string | null; requestBody: string; answers: Array<{ question: string; answer: string; text?: string }> };
const contact = { firstName: "Erika", lastName: "Beispiel", phone: "0171 2345678", postcode: "10115" };
const freeBuyer = async () => { const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>; return members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1]; };
const endpointFor = async (membershipId: number, categoryId: number, productId: string) => (await callProcedure("leadops.saveDeliveryEndpoint", { membershipId, categoryId, enabled: false, method: "POST", url: "https://coop-partners.aroundhome.de/api/v2/inquiries", sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, bodyTemplate: JSON.stringify({ vorlage: "aroundhome", partner_id: "98765", product_id: productId, subid: "{{lead_id}}" }), omitAutoFields: true, rotate: false, valueMappings: [] }) as { id: number }).id;

describe("Version 457 – Testlead an Aroundhome mit Beispiel-Angaben für den Fragebogen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("Fenster: Haken ist an, die Liste zeigt die 15 Antworten – nach dem Senden steht da, was raus ist; ohne Haken geht kein Fragebogen mit", async () => {
    const buyer = await freeBuyer();
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; expect(editor).toBeTruthy();
    await click(editor.querySelector(".ig-aroundhome-template"));
    await type(editor.querySelector(".ig-aroundhome-partner"), "98765");
    await click(byText(editor, "button", "Speichern"), 1000);
    const leadsBefore = table("leads").length;
    await click(byText(root, "button", "Bearbeiten"));
    const again = document.body.querySelector(".fixed.inset-0")!;
    await click(again.querySelector(".ig-ah-open"));
    const panel = again.querySelector(".ig-ah-test")!; expect(panel).toBeTruthy();

    // der Haken ist vorbelegt, mit der Zahl der Antworten – darunter, wozu
    const answersBox = panel.querySelector(".ig-ah-answers")!; expect(answersBox).toBeTruthy();
    const on = answersBox.querySelector(".ig-ah-answers-on") as HTMLInputElement; expect(on.checked).toBe(true);
    expect(clean(answersBox.querySelector("label")?.textContent)).toBe("Beispiel-Angaben für den Fragebogen mitsenden (15 Antworten)");
    expect(clean(answersBox.querySelector("p")?.textContent)).toBe("Ein Testlead hat sonst nur Kontaktdaten. Mit den Beispiel-Angaben kann Aroundhome auch prüfen, ob der Fragebogen richtig ankommt.");
    const list = answersBox.querySelector(".ig-ah-answers-list")!; expect(clean(list.querySelector("summary")?.textContent)).toBe("Welche Antworten gehen mit?");
    const lines = Array.from(list.querySelectorAll("li")).map((item) => clean(item.textContent)); expect(lines).toHaveLength(15);
    expect(lines[0]).toBe("Wie groß ist Ihre nutzbare Dachfläche? Dachfläche in Quadratmeteranzahl (Alternativ): 60");
    expect(lines).toContain("Welche Dachform hat Ihr Haus? Satteldach"); expect(lines).toContain("Wie hoch ist Ihr jährlicher Stromverbrauch? 4.001 - 6.000 kWh");
    expect(lines).toContain("Handelt es sich bei dem Interessenten um den Eigentümer/Entscheider? Ja");
    expect(panel.querySelector(".ig-ah-noanswers")).toBeNull();

    await type(panel.querySelector(".ig-ah-firstName"), contact.firstName); await type(panel.querySelector(".ig-ah-lastName"), contact.lastName);
    await type(panel.querySelector(".ig-ah-phone"), contact.phone); await type(panel.querySelector(".ig-ah-postcode"), contact.postcode);
    const agree = panel.querySelector(".ig-ah-agree input") as HTMLInputElement; const send = () => panel.querySelector(".ig-ah-send") as HTMLButtonElement;
    await click(agree, 200); await click(send(), 1200);

    const result = panel.querySelector(".ig-ah-result")!; expect(clean(result.querySelector("strong")?.textContent)).toBe("Angekommen");
    const sentAnswers = result.querySelector("details.ig-ah-sent-answers")!; expect(sentAnswers).toBeTruthy();
    expect(clean(sentAnswers.querySelector("summary")?.textContent)).toBe("Im Fragebogen mitgeschickt: 15 Antworten");
    expect(Array.from(sentAnswers.querySelectorAll("li")).map((item) => clean(item.textContent))).toEqual(lines); // genau die angekündigten
    const sent = JSON.parse(result.querySelector("details pre")!.textContent!);
    expect(Object.keys(sent.inquiry.questions)).toHaveLength(15); expect(Object.values(sent.inquiry.texts)).toEqual(["60"]);
    for (const answers of Object.values(sent.inquiry.questions) as string[][]) expect(answers).toHaveLength(1);
    expect(sent.inquiry).toMatchObject({ partner_id: 98765, product: { id: 30 }, tracking: { origin_url: "https://hauskompass.org/" }, contact: { first_name: "Erika", email: "test@aroundhome.de", zip_code: "10115" } }); // Kontakt, URL und Markierung wie bisher
    expect(String(sent.inquiry.note)).toContain("TESTLEAD – bitte nicht an Fachbetriebe weitergeben");
    expect(table("leads").length).toBe(leadsBefore); // bei uns entsteht kein Lead

    // Haken weg → nur Kontaktdaten, URL und Notiz
    await click(on, 200); expect(on.checked).toBe(false); expect(answersBox.querySelector(".ig-ah-answers-list")).toBeNull();
    await click(agree, 200); await click(send(), 1200);
    const plain = JSON.parse(panel.querySelector(".ig-ah-result details pre")!.textContent!);
    expect(plain.inquiry.questions).toBeUndefined(); expect(plain.inquiry.texts).toBeUndefined();
    expect(clean(panel.querySelector(".ig-ah-result .ig-ah-sent-answers")?.textContent)).toBe("Im Fragebogen: keine Antworten mitgeschickt.");
  }, 90_000);

  it("Text für Slack nennt die Zahl; Heizung mit 10 Antworten; ohne Wunsch geht nur mit, was sich aus der Kategorie ergibt; andere Produkte ohne Fragebogen", async () => {
    const buyer = await freeBuyer();
    const pv = table("leadCategories").find((row) => /photovoltaik/i.test(String(row.name)))!; const wp = table("leadCategories").find((row) => /wärmepumpe/i.test(String(row.name)))!; expect(pv && wp).toBeTruthy();
    const call = (id: number, withAnswers?: boolean) => callProcedure("leadops.sendAroundhomeTestLead", { membershipId: buyer.membershipId, id, agreed: true, contact, ...(withAnswers === undefined ? {} : { withAnswers }) }) as Promise<Sent>;
    // Solaranlagen (aus der Kategorie Photovoltaik)
    const solar = await endpointFor(buyer.membershipId, pv.id, "");
    const withSample = await call(solar, true);
    expect(withSample.answers).toHaveLength(15); expect(withSample.answers[0]).toEqual({ question: "Wie groß ist Ihre nutzbare Dachfläche?", answer: "Dachfläche in Quadratmeteranzahl (Alternativ)", text: "60" });
    expect(withSample.message).toBe(`Unser Testlead ist raus – Nummer bei euch: ${withSample.reference}, Sub-ID ${withSample.subid}, E-Mail test@aroundhome.de. Im Fragebogen stehen 15 Beispiel-Antworten – schaut bitte, ob sie richtig bei euch ankommen. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!`);
    const without = await call(solar); // ohne Angabe: wie bis Version 456
    expect(without.answers).toEqual([]); expect(JSON.parse(without.requestBody).inquiry.questions).toBeUndefined();
    expect(without.message).toBe(`Unser Testlead ist raus – Nummer bei euch: ${without.reference}, Sub-ID ${without.subid}, E-Mail test@aroundhome.de. Bitte herausnehmen, damit er nicht an Fachbetriebe geht. Danke!`);
    // Heizung (aus der Kategorie Wärmepumpe)
    const heating = await endpointFor(buyer.membershipId, wp.id, "");
    const warm = await call(heating, true);
    expect(JSON.parse(warm.requestBody).inquiry.product).toEqual({ id: 586 }); expect(warm.answers).toHaveLength(10);
    expect(warm.answers.map((item) => item.answer)).toEqual(["Wärmepumpe", "Erdgas", "101 - 140 m²", "Heizkörper", "Zentral über Heizung", "1 bis 3 Monate", "Ja", "1995 - 2001", "Einfamilienhaus / Zweifamilienhaus", "Luftwärmepumpe"]);
    expect(warm.message).toContain("Im Fragebogen stehen 10 Beispiel-Antworten");
    const warmPlain = await call(heating, false); // die Kategorie sagt „Wärmepumpe“ – das geht wie bei jedem echten Lead mit, ist aber keine Beispiel-Antwort
    expect(warmPlain.answers).toEqual([{ question: "Womit möchten Sie in Zukunft heizen?", answer: "Wärmepumpe" }]); expect(warmPlain.message).not.toContain("Beispiel-Antworten");
    // anderes Produkt (fest in der Vorlage): kein Fragebogen – auch mit Wunsch nicht
    const other = await endpointFor(buyer.membershipId, pv.id, "450");
    const alarm = await call(other, true);
    expect(JSON.parse(alarm.requestBody).inquiry.product).toEqual({ id: 450 }); expect(alarm.answers).toEqual([]); expect(JSON.parse(alarm.requestBody).inquiry.questions).toBeUndefined(); expect(alarm.message).not.toContain("Beispiel-Antworten");
  }, 60_000);

  it("Fenster bei einem Produkt ohne Fragebogen: kein Haken, ein Satz dazu", async () => {
    const buyer = await freeBuyer(); const pv = table("leadCategories").find((row) => /photovoltaik/i.test(String(row.name)))!;
    await endpointFor(buyer.membershipId, pv.id, "450");
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/));
    await click(byText(root, "button", "Bearbeiten"));
    const editor = document.body.querySelector(".fixed.inset-0")!;
    await click(editor.querySelector(".ig-ah-open"));
    const panel = editor.querySelector(".ig-ah-test")!;
    expect(panel.querySelector(".ig-ah-answers")).toBeNull();
    expect(clean(panel.querySelector(".ig-ah-noanswers")?.textContent)).toBe("Für dieses Produkt gibt es bei Aroundhome keinen Fragebogen – der Testlead geht mit Kontaktdaten, URL und Notiz raus.");
  }, 60_000);
});
