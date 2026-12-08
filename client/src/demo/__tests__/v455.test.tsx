import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import IntegrationTab from "@/components/IntegrationTab";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 455 – Wünsche vom 08.12.: im Gespräch „Transkript“ und „Vom Dialer gemeldet“ als Klappfenster (standardmäßig zu, Transkript zuerst),
 * die Opt-in-Ansicht unten auch vor der Freigabe (Vorschau) und im Aroundhome-Endpoint Quelle, Ursprungs-URL und „telefonisch vorqualifiziert“.
 * Alle Namen sind erfundene der Vorschau.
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
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (input: Element | null | undefined, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(150); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 455 – Gespräch: Klappfenster und Opt-in-Vorschau", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("„Transkript“ und „Vom Dialer gemeldet“ sind zu – ein Klick klappt auf; das Transkript steht über „Vom Dialer gemeldet“", async () => {
    const call = table("callRecords").find((item) => item.payload?.contact && item.transcript)!; expect(call).toBeTruthy();
    const root = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(root.querySelector(".gq-dialer")));
    const transcript = root.querySelector('section[aria-label="Transkript"]')!; const dialer = root.querySelector('section[aria-label="Vom Dialer gemeldet"]')!;
    expect(transcript.compareDocumentPosition(dialer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const section of [transcript, dialer]) { const toggle = section.querySelector(".gq-fold-toggle")!; expect(toggle.getAttribute("aria-expanded")).toBe("false"); expect((section.querySelector(".gq-fold-body") as HTMLElement).hidden).toBe(true); expect(clean(section.querySelector(".gq-fold-more")?.textContent)).toBe("Aufklappen"); }
    expect(clean(transcript.querySelector("h2")?.textContent)).toBe("Transkript"); expect(clean(dialer.querySelector("h2")?.textContent)).toBe("Vom Dialer gemeldet");
    await click(transcript.querySelector(".gq-fold-toggle"));
    expect(transcript.querySelector(".gq-fold-toggle")!.getAttribute("aria-expanded")).toBe("true"); expect((transcript.querySelector(".gq-fold-body") as HTMLElement).hidden).toBe(false); expect(clean(transcript.querySelector(".gq-fold-more")?.textContent)).toBe("Zuklappen");
    expect((dialer.querySelector(".gq-fold-body") as HTMLElement).hidden).toBe(true); // das andere bleibt zu
    await click(dialer.querySelector(".gq-fold-more")); expect((dialer.querySelector(".gq-fold-body") as HTMLElement).hidden).toBe(false);
    await click(transcript.querySelector(".gq-fold-toggle")); expect((transcript.querySelector(".gq-fold-body") as HTMLElement).hidden).toBe(true);
  }, 40_000);

  it("Opt-in: ohne Lead steht unten die Vorschau (für wen, Prüfung, Stelle) – bei den Angaben „Vorschau ansehen“; mit Lead wie bisher die Nachweise", async () => {
    await callProcedure("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: "Aroundhome" });
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string; partnerType?: string }>;
    const buyer = members.find((member) => member.partnerType === "käufer" && member.status === "aktiv") ?? members[1];
    await callProcedure("leadops.setCallQaCampaignBuyer", { campaign: "Aroundhome", buyerUserId: buyer.userId });
    const buyerUser = table("users").find((row) => row.id === buyer.userId)!; const buyerName = String(buyerUser.company ?? buyerUser.name);
    const call = table("callRecords").find((item) => item.status === "bewertet" && item.transcript && !["test", "datei", "link"].includes(item.provider))!;
    Object.assign(call, { leadId: null, campaign: "Aroundhome", decision: "pruefen", decidedBy: "automatisch", consent: true, transcript: `Agent: Guten Tag, hier ist HausKompass. Sind Sie einverstanden, dass wir Ihre Daten an ${buyerName} weitergeben und ${buyerName} Sie anruft? Kunde: Ja, einverstanden.` });
    const preview = await callProcedure("leadops.callOptInPreview", { callId: call.id }) as Row;
    expect(preview).toMatchObject({ hasLead: false, buyerName, hasTranscript: true }); expect(String(preview.quote ?? "")).not.toBe("");
    const optInsBefore = table("optIns").length;
    const root = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(root.querySelector("#gq-optins .opt-in-row")));
    const box = root.querySelector("#gq-optins")!;
    expect(clean(box.querySelector(".opt-in-title")?.textContent)).toBe("Opt-in-Nachweise");
    expect(clean(box.querySelector(".opt-in-head p")?.textContent)).toBe("Noch kein Nachweis: Er entsteht beim Freigeben aus der Stelle im Gespräch, an der der Kunde einwilligt. Das hier ist die Vorschau.");
    expect(clean(box.querySelector(".opt-in-number")?.textContent)).toBe("Vorschau");
    expect(clean(box.querySelector(".opt-in-who")?.textContent)).toContain(`für ${buyerName}`);
    expect(box.querySelector(".opt-in-check")).toBeTruthy(); expect(box.querySelector(".opt-in-quote")).toBeTruthy();
    expect(clean(root.querySelector(".gq-optin-fact dd")?.textContent)).toBe("wird mit der Freigabe angelegtVorschau ansehen");
    expect(table("optIns").length).toBe(optInsBefore); // die Vorschau speichert nichts
    // zurückgewiesen: keine Vorschau
    cleanup(); Object.assign(call, { decision: "zurueckgewiesen" });
    const rejected = await open(`page=Gespräche&callId=${call.id}`, 1800); await until(() => Boolean(rejected.querySelector(".gq-optin-fact")));
    expect(rejected.querySelector("#gq-optins")).toBeNull(); expect(clean(rejected.querySelector(".gq-optin-fact dd")?.textContent)).toBe("keiner – zurückgewiesen");
  }, 60_000);
});

describe("Version 455 – Aroundhome-Endpoint: Quelle, Ursprungs-URL, Vorqualifizierung", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("vorbelegt mit Meta, https://hauskompass.org/ und Ja – änderbar; der Testlead nimmt Notiz und URL mit", async () => {
    const members = await callProcedure("leadops.listMembers", undefined) as Array<{ membershipId: number; userId: number; status: string }>;
    const buyer = members.find((member) => member.status === "aktiv" && member.userId !== table("users")[0].id && !table("deliveryEndpoints").some((row) => row.membershipId === member.membershipId)) ?? members[1];
    const view = mountIntegration(buyer.membershipId); await settle(1200); const root = view.container;
    await click(byText(root, "button", /^Photovoltaik/)); await click(byText(root, "button", "Endpoint hinzufügen"));
    const editor = document.body.querySelector(".fixed.inset-0")!; await click(editor.querySelector(".ig-aroundhome-template"));
    expect((editor.querySelector(".ig-aroundhome-source") as HTMLInputElement).value).toBe("Meta");
    expect((editor.querySelector(".ig-aroundhome-url") as HTMLInputElement).value).toBe("https://hauskompass.org/");
    expect((editor.querySelector(".ig-aroundhome-prequalified") as HTMLSelectElement).value).toBe("ja");
    expect(clean(editor.querySelector(".ig-aroundhome-note-hint")?.textContent)).toBe("In die Notiz an Aroundhome schreibt die Software: „Quelle: Meta“, „Telefonische Vorqualifizierung: Ja“ und „Timestamp des Calls“ mit dem Datum der Auslieferung (TT.MM.JJJJ).");
    await type(editor.querySelector(".ig-aroundhome-partner"), "98765"); await type(editor.querySelector(".ig-aroundhome-source"), "TikTok");
    expect(clean(editor.querySelector(".ig-aroundhome-note-hint")?.textContent)).toContain("„Quelle: TikTok“");
    await click(byText(editor, "button", "Speichern"), 1000);
    const saved = table("deliveryEndpoints").find((row) => row.membershipId === buyer.membershipId)!;
    expect(JSON.parse(saved.bodyTemplate)).toEqual({ vorlage: "aroundhome", partner_id: "98765", product_id: "", subid: "{{lead_id}}", origin_url: "https://hauskompass.org/", quelle: "TikTok", vorqualifiziert: "ja" });
    const sent = await callProcedure("leadops.sendAroundhomeTestLead", { membershipId: buyer.membershipId, id: saved.id, agreed: true, contact: { firstName: "Erika", lastName: "Beispiel", phone: "0171 2345678", postcode: "10115" } }) as Row;
    const inquiry = JSON.parse(sent.requestBody).inquiry;
    expect(inquiry.tracking.origin_url).toBe("https://hauskompass.org/");
    expect(inquiry.note).toMatch(/^TESTLEAD – .*\nQuelle: TikTok\nTelefonische Vorqualifizierung: Ja\nTimestamp des Calls: \d{2}\.\d{2}\.\d{4}$/);
  }, 60_000);
});
