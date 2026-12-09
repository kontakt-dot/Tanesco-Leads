import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 468 – Wunsch vom 09.12.: „Wenn ich mich als sie einlogge, kann ich Aroundhome auswählen – das soll weg sein. Ich habe ihr Wattfox zugeordnet,
 * sie soll auch nur Wattfox sehen.“ Wer bei Kampagnen der Einarbeitung eingetragen ist und nicht Inhaber oder Admin ist, sieht unter „Gespräche“ nur
 * diese Kampagnen. Alle Namen und Nummern sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const open = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const ONE = "Kampagne Eins"; const TWO = "Kampagne Zwei";
const NOT_MINE = "Dieses Gespräch gehört zu einer Kampagne, die dir nicht zugeordnet ist.";
const GOOD = "Agent: Guten Tag, hier ist HausKompass. Besteht noch Interesse an einer Photovoltaikanlage? Kunde: Ja. Ich bin Eigentümer, das Dach hat Ziegel. Agent: Wann möchten Sie umsetzen? Kunde: In zwei Monaten. Agent: Haben Sie auch Interesse an einer Wärmepumpe? Kunde: Nein. Agent: Passt ein Termin vor Ort? Kunde: Ja, gerne, nächste Woche. Agent: Wir tragen Ihre Anfrage im System ein und Aroundhome wird sich telefonisch bei Ihnen melden. Kunde: Passt. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein.";
/** Ein neues Gespräch dieser Kampagne (vom Dialer, mit Aufnahme) – bewertet wie am Server (in der Vorschau mit den Stichwort-Regeln). */
const evaluated = async (campaign: string) => {
  const created = await call("leadops.simulateCall", { transcript: GOOD, publicId: null }) as { callId?: number; id?: number };
  const id = Number(created.callId ?? created.id); const row = table("callRecords").find((item) => item.id === id)!;
  Object.assign(row, { campaign, leadId: null, provider: "ondialer", qualificationAnswers: null, recordingUrl: "https://aufnahme.example/v468.mp3", durationSeconds: 180, createdAt: new Date(), startedAt: new Date() });
  await call("leadops.reevaluateCall", { callId: id });
  return table("callRecords").find((item) => item.id === id)!;
};
const quality = async (firstName = "Quinn") => call("leadops.createMember", { firstName, lastName: "Beispiel", email: `${firstName.toLowerCase()}.beispiel@tanesco-demo.de`, password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" }) as Promise<{ membershipId: number; userId: number }>;
/** Einarbeitung für beide Kampagnen; die zweite hört die Qualitätskontrolle. */
const setup = async () => {
  await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: ONE }); await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: TWO });
  Object.assign(config(), { trainingMode: true, trainingSince: new Date(Date.now() - 3_600_000), trainingCampaigns: [ONE, TWO], autoDeliver: false });
  const quinn = await quality();
  await call("leadops.saveCallTrainingSetup", { campaign: TWO, listeners: [quinn.userId] });
  const one = await evaluated(ONE); const two = await evaluated(TWO); const twoMore = await evaluated(TWO);
  return { quinn, one, two, twoMore };
};
const campaignChoices = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLOptionElement>(".db-bar-host select[aria-label='Kampagne'] option")).map((option) => clean(option.textContent));

describe("Version 468 – wer eingetragen ist, sieht nur seine Kampagnen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("als Qualitätskontrolle mit einer zugeordneten Kampagne: Auswahl „Kampagne“, Liste, Zahl und Karte zeigen nur diese – der Inhaber sieht weiter alles", async () => {
    const { quinn } = await setup();
    // der Inhaber: alle Kampagnen in der Auswahl, alle Gespräche in der Liste
    let root = await open("page=Gespräche", 3000); await until(() => root.querySelectorAll(".gq-call").length > 0);
    const everything = root.querySelectorAll(".gq-call").length; const allChoices = campaignChoices(root);
    expect(allChoices[0]).toBe("Alle Kampagnen"); expect(allChoices).toEqual(expect.arrayContaining([ONE, TWO])); expect(allChoices.length).toBeGreaterThan(3); expect(everything).toBeGreaterThan(3);
    cleanup();
    // dieselbe Seite als Qualitätskontrolle (Team → „Als Benutzer einloggen“)
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    root = await open("page=Gespräche", 3000); await until(() => root.querySelectorAll(".gq-call").length > 0);
    expect(campaignChoices(root)).toEqual(["Alle Kampagnen", TWO]); // die andere Kampagne lässt sich nicht mehr auswählen
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".gq-call")); expect(rows).toHaveLength(2);
    for (const row of rows) { expect(clean(row.textContent)).toContain(TWO); expect(clean(row.textContent)).not.toContain(ONE); }
    expect(clean(root.querySelector(".gq-sum")?.textContent)).toMatch(/^2 Gespräche/);
    await until(() => Boolean(root.querySelector(".tr-scope"))); expect(clean(root.querySelector(".tr-scope")?.textContent)).toBe(`du hörst „${TWO}“`);
    await call("auth.stopImpersonation");
  }, 90_000);

  it("die Vorschau lässt nichts anderes zu: Liste, Zahlen, Auswahl – und ein Gespräch einer anderen Kampagne öffnet und ändert sie nicht", async () => {
    const { quinn, one, two, twoMore } = await setup();
    const mine = [two.id, twoMore.id].sort((a, b) => a - b);
    expect((await call("leadops.listCalls")).length).toBeGreaterThan(3); // Inhaber: alles
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    const list = await call("leadops.listCalls") as Row[];
    expect(list.map((row) => row.id).sort((a, b) => a - b)).toEqual(mine); expect(list.every((row) => row.campaign === TWO)).toBe(true);
    expect(await call("leadops.listCalls", { campaign: ONE })).toEqual([]); expect((await call("leadops.listCalls", { search: ONE }) as Row[]).every((row) => row.campaign === TWO)).toBe(true); // auch die Suche findet nichts aus der anderen Kampagne
    expect(await call("leadops.callStatistics")).toMatchObject({ total: 2 }); expect(await call("leadops.callStatistics", { campaign: ONE })).toMatchObject({ total: 0 });
    expect((await call("leadops.listCallQaCampaigns")).map((row: Row) => row.name)).toEqual([TWO]);
    expect(await call("leadops.callTraining")).toMatchObject({ on: true, assigned: true, campaigns: [TWO], waiting: 2 });
    // ihr eigenes Gespräch öffnet sie – das andere nicht, und sie kann daran nichts ändern
    expect((await call("leadops.getCall", { callId: two.id })).id).toBe(two.id);
    await expect(call("leadops.getCall", { callId: one.id })).rejects.toThrow(NOT_MINE);
    await expect(call("leadops.reviewCall", { callId: one.id, decision: "freigegeben" })).rejects.toThrow(NOT_MINE);
    await expect(call("leadops.setCallQualificationAnswer", { callId: one.id, key: "eigentuemer", answer: "nein" })).rejects.toThrow(NOT_MINE);
    await expect(call("leadops.callLeadData", { callId: one.id })).rejects.toThrow(NOT_MINE);
    await expect(call("leadops.reportCallListening", { callId: one.id, ranges: [[0, 180]], duration: 180 })).rejects.toThrow(NOT_MINE);
    await expect(call("leadops.planCallRelease", { callId: one.id, at: new Date(Date.now() + 3 * 86_400_000).toISOString() })).rejects.toThrow(NOT_MINE);
    expect(table("callRecords").find((row) => row.id === one.id)).toMatchObject({ decision: "pruefen", decidedBy: "automatisch" });
    // ein Gespräch aus den Beispieldaten (andere Kampagne) ebenso
    const seeded = table("callRecords").find((row) => row.campaign && row.campaign !== ONE && row.campaign !== TWO)!; expect(seeded).toBeTruthy();
    await expect(call("leadops.getCall", { callId: seeded.id })).rejects.toThrow(NOT_MINE);
    await call("auth.stopImpersonation");
    expect((await call("leadops.getCall", { callId: one.id })).id).toBe(one.id); // der Inhaber öffnet alles
  }, 90_000);

  it("wer nirgends eingetragen ist, sieht alles; außerhalb der Einarbeitung wirken die Einträge nicht; der eingetragene Inhaber sieht trotzdem alles", async () => {
    const { quinn, one } = await setup();
    const total = (await call("leadops.listCalls") as Row[]).length;
    // eine zweite Person der Qualitätskontrolle, nirgends eingetragen: alles wie bisher
    const robin = await quality("Robin");
    await call("auth.impersonate", { membershipId: robin.membershipId });
    expect((await call("leadops.listCalls") as Row[]).length).toBe(total); expect((await call("leadops.getCall", { callId: one.id })).id).toBe(one.id);
    await call("auth.stopImpersonation");
    // die Einarbeitung gilt nur noch für die erste Kampagne: Der Eintrag bei der zweiten ist ohne Wirkung
    config().trainingCampaigns = [ONE];
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    expect((await call("leadops.listCalls") as Row[]).length).toBe(total); expect((await call("leadops.getCall", { callId: one.id })).id).toBe(one.id);
    await call("auth.stopImpersonation");
    // Einarbeitung aus: ebenso
    Object.assign(config(), { trainingMode: false, trainingCampaigns: [ONE, TWO] });
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    expect((await call("leadops.listCalls") as Row[]).length).toBe(total);
    await call("auth.stopImpersonation");
    // wieder an: Ihr Eintrag gilt wieder. Der Inhaber, bei der ersten Kampagne eingetragen, sieht trotzdem alles (für Admins prüft es der Ablauf-Test)
    Object.assign(config(), { trainingMode: true, trainingCampaigns: [ONE, TWO] });
    const ownerId = Number(table("memberships").find((row) => row.role === "inhaber")!.userId);
    await call("leadops.saveCallTrainingSetup", { campaign: ONE, listeners: [ownerId] });
    expect((await call("leadops.listCalls") as Row[]).length).toBe(total); expect((await call("leadops.listCallQaCampaigns")).length).toBeGreaterThan(2);
    expect(await call("leadops.callTraining")).toMatchObject({ assigned: true, campaigns: [ONE] }); // seine Karte nennt seine Kampagne – die Liste zeigt ihm alle
    await call("auth.impersonate", { membershipId: quinn.membershipId });
    expect((await call("leadops.listCalls") as Row[]).every((row) => row.campaign === TWO)).toBe(true);
    await call("auth.stopImpersonation");
  }, 90_000);
});
