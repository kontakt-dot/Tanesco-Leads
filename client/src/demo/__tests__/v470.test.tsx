import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { campaignByLead } from "../../../../shared/lead-campaign-filter";

/**
 * Version 470 – Vorschau (Wunsch vom 09.12.): „Bau ‚Lead-Daten prüfen‘ unterhalb von ‚Aufnahme anhören‘ und oberhalb der Prüffragen ein – und
 * direkt eine Meldung, wenn z. B. die E-Mail-Adresse oder eine wichtige Info fehlt, außer Anrede.“ Alle Angaben sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const type = async (input: Element | null, value: string) => { expect(input).toBeTruthy(); await act(async () => { fireEvent.change(input!, { target: { value } }); }); await settle(150); };
/** Ein bewertetes Gespräch mit Lead – der Lead mit allen wichtigen Angaben (ohne Anrede); die Kategorie ohne Pflichtfelder, damit nur die festen Angaben zählen. */
const prepare = (patch: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
  const call = table("callRecords").find((row) => row.status === "bewertet" && row.leadId && !["test", "datei", "link"].includes(row.provider))!;
  const lead = table("leads").find((row) => row.id === call.leadId)!;
  for (const field of table("categoryFields").filter((row) => row.categoryId === lead.categoryId)) field.required = false;
  Object.assign(lead, { status: "genehmigt", firstName: "Erika", lastName: "Beispiel", email: "erika@beispiel.example", phone: "+49 30 1234567", postcode: "10115", city: "Berlin", metadata: { ...(lead.metadata ?? {}), street: "Musterweg 1", strasse: "Musterweg 1", salutation: null, anrede: null, Anrede: null, ...extra }, ...patch });
  return { call, lead };
};
const openCall = async (callId: number) => { window.history.replaceState(null, "", `/?page=Gespräche&callId=${callId}`); const root = renderApp().container; await settle(2600); await until(() => Boolean(root.querySelector(".gq-leaddata input"))); return root; };
const notice = (root: Element) => root.querySelector<HTMLElement>(".gq-leaddata .gq-ld-missing");
const labelOf = (root: Element, key: string) => clean(root.querySelector(`label[for="gq-ld-${key}"] > span`)?.textContent);

describe("Version 470 – Lead-Daten prüfen: über den Prüffragen, mit Meldung bei fehlenden Angaben", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("der Kasten steht unter „Aufnahme anhören“ (Aufnahme und Entscheidung) und über den Prüffragen; vollständig gibt es keine Meldung – die fehlende Anrede zählt nicht", async () => {
    const { call } = prepare(); const root = await openCall(call.id);
    const sections = Array.from(root.querySelectorAll("section[aria-label]")).map((node) => node.getAttribute("aria-label"));
    expect(sections.indexOf("Lead-Daten prüfen")).toBeGreaterThan(sections.indexOf("Ergebnis des Gesprächs")); expect(sections.indexOf("Lead-Daten prüfen")).toBe(sections.indexOf("Prüffragen") - 1); expect(sections.indexOf("Kriterien")).toBe(sections.indexOf("Prüffragen") + 1);
    const panel = root.querySelector(".gq-leaddata")!; const player = root.querySelector(".gq-player")!; const questions = root.querySelector('section[aria-label="Prüffragen"]')!;
    expect(clean(player.querySelector("b")?.textContent)).toBe("Aufnahme anhören");
    expect(player.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); expect(panel.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(root.querySelectorAll(".gq-leaddata")).toHaveLength(1);
    expect((root.querySelector("#gq-ld-salutation") as HTMLSelectElement).value).toBe(""); expect(notice(root)).toBeNull(); expect(root.querySelector(".gq-leaddata .is-missing")).toBeNull();
    expect(clean(root.querySelector(".gq-ld-actions")?.textContent)).toContain("Alles gespeichert");
  }, 60_000);

  it("fehlt die E-Mail-Adresse, steht die Meldung über den Feldern und das Feld ist markiert – eintragen lässt sie verschwinden, speichern übernimmt die Angabe", async () => {
    const { call, lead } = prepare({ email: null }); const root = await openCall(call.id);
    const box = notice(root)!; expect(box).toBeTruthy(); expect(box.getAttribute("role")).toBe("alert");
    expect(clean(box.textContent)).toBe("Es fehlt: E-Mail. Bitte nachtragen und speichern, bevor der Lead an den Käufer geht.");
    expect(box.compareDocumentPosition(root.querySelector(".gq-ld-form")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const email = root.querySelector<HTMLInputElement>("#gq-ld-email")!; expect(email.className).toContain("is-missing"); expect(email.getAttribute("aria-invalid")).toBe("true"); expect(labelOf(root, "email")).toBe("E-Mail · fehlt");
    expect(root.querySelectorAll(".gq-leaddata .is-missing")).toHaveLength(1); expect(labelOf(root, "salutation")).toBe("Anrede");
    await type(email, "erika@beispiel.example");
    expect(notice(root)).toBeNull(); expect(email.className).not.toContain("is-missing"); expect(email.getAttribute("aria-invalid")).toBeNull(); expect(labelOf(root, "email")).toBe("E-Mail · geändert");
    await type(email, "   "); expect(clean(notice(root)?.textContent)).toContain("Es fehlt: E-Mail."); // nur Leerzeichen ist leer
    await type(email, "erika@beispiel.example"); await act(async () => { fireEvent.click(root.querySelector(".gq-ld-save")!); }); await settle(1200);
    expect(table("leads").find((row) => row.id === lead.id)!.email).toBe("erika@beispiel.example");
    await until(() => clean(root.querySelector(".gq-ld-actions")?.textContent).includes("Alles gespeichert")); expect(notice(root)).toBeNull();
  }, 60_000);

  it("mehrere Angaben fehlen: ein Satz mit allen Namen; ein Pflichtfeld der Lead-Kategorie zählt mit – freigeben bleibt möglich", async () => {
    const { call, lead } = prepare({ postcode: null, city: "" });
    const field = table("categoryFields").find((row) => row.categoryId === lead.categoryId && row.visible !== false && !/^(anrede|salutation|vorname|nachname|email|e-mail|telefon|phone|strasse|straße|street|plz|postcode|ort|city|name)$/i.test(String(row.fieldKey)));
    if (field) { field.required = true; (lead.metadata as Record<string, unknown>)[field.fieldKey] = null; }
    const root = await openCall(call.id);
    const present = Boolean(field && root.querySelector(`[id="gq-ld-${field.fieldKey}"]`)); // Felder, die nur im Gespräch entstehen, stehen nicht in der Maske
    const expected = present ? `Es fehlen: PLZ, Ort und ${field!.label}.` : "Es fehlen: PLZ und Ort.";
    expect(clean(notice(root)?.textContent)).toBe(`${expected} Bitte nachtragen und speichern, bevor der Lead an den Käufer geht.`);
    expect(labelOf(root, "postcode")).toBe("PLZ · fehlt"); expect(labelOf(root, "city")).toBe("Ort · fehlt"); expect(root.querySelectorAll(".gq-leaddata .is-missing")).toHaveLength(present ? 3 : 2);
    await type(root.querySelector("#gq-ld-postcode"), "10115");
    expect(clean(notice(root)?.textContent)).toContain(present ? `Es fehlen: Ort und ${field!.label}.` : "Es fehlt: Ort.");
    // die Meldung sperrt nichts: die Knöpfe der Entscheidung bleiben bedienbar
    expect(Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).some((button) => !button.disabled)).toBe(true);
  }, 60_000);
});

/**
 * Version 470 – zweiter Wunsch vom 09.12. (mit Bild der Seite „Leads“): „Bau hier einen Filter ein mit Kampagne von den Gesprächen – also z. B.
 * Aroundhome oder Wattfox auswählbar.“ Die Kampagne eines Leads ist die Kampagne seines Gesprächs (das neueste freigegebene, sonst das neueste
 * mit Kampagne). Alle Namen sind erfunden.
 */
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const openPage = async (query: string, wait = 2800) => { window.history.replaceState(null, "", `/?${query}`); const root = renderApp().container; await settle(wait); return root; };
const NORD = "V470 Nord"; const SUED = "V470 Süd";
/** Fünf Leads einer eigenen Kategorie: zwei aus „Nord“ (einer mit einem neueren, nicht freigegebenen Gespräch aus „Süd“), einer aus „Süd“, zwei ohne Kampagne. */
const campaignLeads = async () => {
  await call("leadops.createCategory", { shortcode: "V470K", name: "V470 Kampagne", defaultLeadPrice: "40.00" }); const cat = table("leadCategories").find((row) => row.shortcode === "V470K")!;
  const template = table("leads").find((row) => row.kind !== "vertrieb")!; const callTemplate = table("callRecords").find((row) => row.status === "bewertet")!;
  let nextLead = Math.max(...table("leads").map((row) => Number(row.id) || 0)) + 1; let nextCall = Math.max(...table("callRecords").map((row) => Number(row.id) || 0)) + 1;
  const lead = (index: number) => { const row = { ...template, id: nextLead++, publicId: `V470K${index}`, categoryId: cat.id, firstName: "Lea", lastName: `Kampagne${index}`, email: `v470k-${index}@example.de`, phone: `+49 30 47010${index}`, status: "genehmigt", supplierId: null, supplierName: null, assignedUserId: null, assignedAt: null, metadata: {}, createdAt: new Date(Date.now() - index * 60_000) }; table("leads").push(row); return row as { id: number; publicId: string }; };
  const talk = (leadId: number, campaign: string | null, decision: string) => { table("callRecords").push({ ...callTemplate, id: nextCall++, leadId, campaign, decision, externalId: `v470-${nextCall}`, createdAt: new Date(), startedAt: new Date() }); };
  const l1 = lead(1); talk(l1.id, NORD, "freigegeben");
  const l2 = lead(2); talk(l2.id, NORD, "freigegeben"); talk(l2.id, SUED, "pruefen"); // das freigegebene zählt – nicht das neuere
  const l3 = lead(3); talk(l3.id, SUED, "pruefen");
  const l4 = lead(4); // kein Gespräch
  const l5 = lead(5); talk(l5.id, null, "freigegeben"); // Gespräch ohne Kampagne
  return { cat, l1, l2, l3, l4, l5 };
};
const idsOf = (result: { rows: Array<Record<string, any>> }) => result.rows.map((row) => row.publicId as string).sort();
const all = (...rows: Array<{ publicId: string }>) => rows.map((row) => row.publicId).sort();

describe("Version 470 – Leads: Filter „Kampagne“ (die Kampagne des Gesprächs)", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("die Liste findet die Leads einer Kampagne – es zählt das freigegebene Gespräch; „Ohne Kampagne“ sind die übrigen; die Zahlen der Reiter gelten für die Wahl", async () => {
    const { cat, l1, l2, l3, l4, l5 } = await campaignLeads();
    const list = (extra: Record<string, unknown>) => call("leadops.listLeadsPaged", { categoryId: cat.id, page: 1, pageSize: 50, ...extra }) as Promise<{ total: number; counts: Record<string, number>; rows: Array<Record<string, any>> }>;
    expect(idsOf(await list({}))).toEqual(all(l1, l2, l3, l4, l5));
    const nord = await list({ campaign: NORD }); expect(idsOf(nord)).toEqual(all(l1, l2)); expect(nord.total).toBe(2); expect(nord.counts.alle).toBe(2); expect(nord.counts.genehmigt).toBe(2);
    expect(idsOf(await list({ campaign: "  v470 süd " }))).toEqual(all(l3)); // Schreibweise egal
    const none = await list({ campaign: "" }); expect(idsOf(none)).toEqual(all(l4, l5)); expect(none.counts.alle).toBe(2);
    expect(idsOf(await list({ campaign: "V470 gibt es nicht" }))).toEqual([]);
    expect(idsOf(await list({ campaign: NORD, status: "genehmigt" }))).toEqual(all(l1, l2)); expect(idsOf(await list({ campaign: NORD, query: "Kampagne2" }))).toEqual(all(l2)); // mit den anderen Filtern verbunden
    // wird das neuere Gespräch auch freigegeben, gehört der Lead zur neueren Kampagne – wie bei der Auslieferung
    table("callRecords").filter((row) => row.leadId === l2.id && row.campaign === SUED).forEach((row) => { row.decision = "freigegeben"; });
    expect(idsOf(await list({ campaign: NORD }))).toEqual(all(l1)); expect(idsOf(await list({ campaign: SUED }))).toEqual(all(l2, l3));
    // die Auswahl: die Kampagnen der Vorschau und die beiden neuen – nach Namen sortiert, jede einmal
    const choices = (await call("leadops.leadCampaignChoices")).campaigns as string[];
    expect(choices).toEqual(expect.arrayContaining([NORD, SUED])); expect(choices).toEqual([...choices].sort((a, b) => a.localeCompare(b, "de"))); expect(new Set(choices.map((name) => name.toLowerCase())).size).toBe(choices.length);
    for (const row of table("callQaCampaigns")) expect(choices).toContain(String(row.name)); // jede eingerichtete Kampagne ist wählbar
    // Kampagnen, die es nur an Gesprächen mit Kontakten der Vertriebspipeline gibt, stehen nicht da – die Seite „Leads“ zeigt diese Kontakte nicht
    const pipeline = new Set(table("leads").filter((row) => row.kind === "vertrieb").map((row) => row.id)); const salesCampaigns = new Set(table("callRecords").filter((row) => row.leadId && !pipeline.has(row.leadId) && row.campaign).map((row) => String(row.campaign).toLowerCase()));
    const onlyPipeline = Array.from(new Set(table("callRecords").filter((row) => pipeline.has(row.leadId) && row.campaign).map((row) => String(row.campaign)))).filter((name) => !salesCampaigns.has(name.toLowerCase()) && !table("callQaCampaigns").some((row) => String(row.name).toLowerCase() === name.toLowerCase()));
    expect(onlyPipeline.length).toBeGreaterThan(0); for (const name of onlyPipeline) expect(choices).not.toContain(name);
    // alle Kampagnen und „Ohne Kampagne“ zusammen sind genau alle Leads
    const everything = (await call("leadops.listLeadsPaged", { page: 1, pageSize: 1 })).total as number; let sum = (await call("leadops.listLeadsPaged", { page: 1, pageSize: 1, campaign: "" })).total as number;
    for (const name of choices) sum += (await call("leadops.listLeadsPaged", { page: 1, pageSize: 1, campaign: name })).total as number;
    expect(sum).toBe(everything);
  }, 60_000);

  it("Seite „Leads“: das Feld „Kampagne“ steht neben „Käufer“ – eine Kampagne wählen zeigt ihre Leads, „Ohne Kampagne“ die übrigen; am Knopf „Filter“ zählt es nicht", async () => {
    const { l1, l2 } = await campaignLeads();
    const root = await openPage("page=Leads", 2800); await until(() => Boolean(root.querySelector(".lt-foot-count b")));
    const found = () => Number(clean(root.querySelector(".lt-foot-count b")?.textContent).replace(/\./g, "")); const everything = found(); expect(everything).toBeGreaterThan(5);
    await until(() => Boolean(root.querySelector('select[aria-label="Kampagne wählen"]')));
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Kampagne wählen"]')!; const options = Array.from(select.options).map((option) => [option.value, clean(option.textContent)]);
    expect(options[0]).toEqual(["", "Alle Kampagnen"]); expect(options[options.length - 1]).toEqual(["ohne", "Ohne Kampagne"]); expect(options).toContainEqual([`k:${NORD}`, NORD]); expect(options).toContainEqual([`k:${SUED}`, SUED]);
    // Reihenfolge in der Zeile: Lead-Kategorien · Käufer · Kampagne · Lieferant
    const controls = Array.from(root.querySelectorAll(".lt-panel select[aria-label]")).map((node) => node.getAttribute("aria-label")); expect(controls.indexOf("Kampagne wählen")).toBe(controls.indexOf("Käufer wählen") + 1); expect(controls.indexOf("Lieferant wählen")).toBe(controls.indexOf("Kampagne wählen") + 1);
    const filterButton = () => clean(Array.from(root.querySelectorAll<HTMLButtonElement>(".lt-panel button.lt-tool")).find((node) => /^Filter/.test(clean(node.textContent)))?.textContent);
    await type(select, `k:${NORD}`); await until(() => found() === 2); expect(found()).toBe(2);
    const shown = clean(root.querySelector(".lt-panel")?.textContent); expect(shown).toContain("Lea Kampagne1"); expect(shown).toContain("Lea Kampagne2"); expect(shown).not.toContain("Lea Kampagne3"); expect([l1.publicId, l2.publicId]).toEqual(["V470K1", "V470K2"]);
    expect(filterButton()).toBe("Filter"); // steht in der Zeile – zählt nicht am Knopf
    const without = campaignByLead(table("callRecords").map((row) => ({ id: Number(row.id), leadId: row.leadId ?? null, campaign: row.campaign ?? null, decision: row.decision ?? null })));
    const expected = (await call("leadops.listLeadsPaged", { page: 1, pageSize: -1 })).rows.filter((row: Row) => !without.has(row.id)).length as number; expect(expected).toBeGreaterThan(1);
    await type(select, "ohne"); await until(() => found() === expected); expect(found()).toBe(expected);
    await type(select, ""); await until(() => found() === everything); expect(found()).toBe(everything);
  }, 90_000);

  it("intern bleibt intern: die Qualitätskontrolle hat das Feld nicht und filtert nicht danach – wer nur eine Kampagne hört (v468), bekommt nur sie zur Auswahl", async () => {
    const { cat, l1, l2, l3, l4, l5 } = await campaignLeads();
    // Qualitätskontrolle mit freigeschalteten Leads
    const quality = await call("leadops.createMember", { firstName: "Quinn", lastName: "Beispiel", email: "quinn.v470@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" }) as { membershipId: number; userId: number };
    await call("leadops.setMemberQualityLeads", { membershipId: quality.membershipId, on: true });
    await call("auth.impersonate", { membershipId: quality.membershipId });
    await expect(call("leadops.leadCampaignChoices")).rejects.toThrow();
    expect(idsOf(await call("leadops.listLeadsPaged", { categoryId: cat.id, page: 1, pageSize: 50, campaign: NORD }))).toEqual(all(l1, l2, l3, l4, l5)); // die Eingabe wird übergangen
    let root = await openPage("page=Leads", 3200); await until(() => Boolean(root.querySelector(".lt-foot-count b")));
    expect(root.querySelector('select[aria-label="Lieferant wählen"]')).toBeTruthy(); expect(root.querySelector('select[aria-label="Kampagne wählen"]')).toBeNull(); expect(root.querySelector('select[aria-label="Käufer wählen"]')).toBeNull();
    await call("auth.stopImpersonation", {}); cleanup();
    // ein Teammitglied (weder Inhaber noch Admin), das in der Einarbeitung nur „Nord“ hört
    await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: NORD }); await call("leadops.applyPresetToCampaign", { preset: "aroundhome-pv-wp", campaign: SUED });
    Object.assign(table("callQaConfigs")[0], { trainingMode: true, trainingSince: new Date(Date.now() - 3_600_000), trainingCampaigns: [NORD, SUED], autoDeliver: false });
    const mate = await call("leadops.createMember", { firstName: "Toni", lastName: "Team", email: "toni.v470@tanesco-demo.de", password: "Sicher!Passwort2026", kind: "vertriebler", status: "aktiv" }) as { membershipId: number; userId: number };
    await call("leadops.saveCallTrainingSetup", { campaign: NORD, listeners: [mate.userId] });
    const before = (await call("leadops.leadCampaignChoices")).campaigns as string[]; expect(before).toEqual(expect.arrayContaining([NORD, SUED])); // der Inhaber: alle
    await call("auth.impersonate", { membershipId: mate.membershipId });
    expect((await call("leadops.leadCampaignChoices")).campaigns).toEqual([NORD]);
    const list = (extra: Record<string, unknown>) => call("leadops.listLeadsPaged", { categoryId: cat.id, page: 1, pageSize: 50, ...extra }) as Promise<{ rows: Array<Record<string, any>> }>;
    expect(idsOf(await list({ campaign: NORD }))).toEqual(all(l1, l2)); expect(idsOf(await list({ campaign: SUED }))).toEqual([]); expect(idsOf(await list({ campaign: "" }))).toEqual(all(l4, l5));
    root = await openPage("page=Leads", 3200); await until(() => Boolean(root.querySelector('select[aria-label="Kampagne wählen"]')));
    expect(Array.from(root.querySelectorAll<HTMLOptionElement>('select[aria-label="Kampagne wählen"] option')).map((option) => clean(option.textContent))).toEqual(["Alle Kampagnen", NORD, "Ohne Kampagne"]);
    await call("auth.stopImpersonation", {});
  }, 90_000);
});
