import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { HIDDEN_CONTACT, HIDE_CONTACTS_NOTE, HIDE_CONTACTS_SEARCH } from "../../../../shared/contact-privacy";

/**
 * Version 483 – Qualitätskontrolle „Kontaktdaten verbergen“ (Wunsch vom 10.12.: „Wenn ich einen Mitarbeiter dort anlege, will ich die Option haben,
 * dass er die Kontaktdaten nicht sieht – die sollen zensiert werden, nur der Name soll da sein“). Alle Namen und Angaben sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const fieldIn = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>("form label")).find((node) => clean(node.textContent).startsWith(label))!.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
const type = async (input: HTMLInputElement | HTMLSelectElement, value: string) => { await act(async () => { fireEvent.change(input, { target: { value } }); }); };
const settingsOf = (membershipId: number) => table("memberOperationalSettings").find((row) => row.membershipId === membershipId);
/** Ein bewertetes Gespräch mit Lead – der Lead bekommt erfundene Kontaktdaten, die im Gesprächstext vorgelesen werden. */
function preparedCall() {
  const record = table("callRecords").find((row) => row.status === "bewertet" && row.leadId && !["test", "datei", "link"].includes(row.provider))!;
  const lead = table("leads").find((row) => row.id === record.leadId)!;
  Object.assign(lead, { email: "erika.v483@beispiel.example", phone: "+49 170 4830483", postcode: "01067", city: "Dresden", metadata: { ...(lead.metadata ?? {}), street: "Lindenstraße 12" } });
  Object.assign(record, { phone: "+49 170 4830483", transcript: "Mitarbeiter: Ihre Nummer ist 0170 4830483 und die E-Mail erika.v483@beispiel.example? Kunde: Ja, ich wohne in der Lindenstraße 12 in 01067 Dresden." });
  return { record, lead };
}
const SECRETS = ["4830483", "erika.v483@beispiel.example", "Lindenstraße", "01067", "Dresden"];
const leaks = (value: unknown) => { const json = JSON.stringify(value); return SECRETS.filter((secret) => json.includes(secret)); };

describe("Version 483 – Qualitätskontrolle: Kontaktdaten verbergen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v483.1 Team → „Neues Teammitglied“: bei der Qualitätskontrolle der Haken „Kontaktdaten verbergen“ – gespeichert am Teammitglied; unter „Ansicht“ umschaltbar", async () => {
    const root = await open("page=Team");
    await click(buttonWith(root, "Neues Teammitglied"), 600);
    const role = fieldIn(root, "Rolle") as HTMLSelectElement;
    expect(root.querySelector(".bn-hide-contacts")).toBeNull(); // nur bei der Qualitätskontrolle
    await type(role, "qualitaet"); await settle(200);
    const box = root.querySelector<HTMLLabelElement>(".bn-hide-contacts")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector("b")?.textContent)).toBe("Kontaktdaten verbergen – nur der Name ist sichtbar");
    expect(clean(box.querySelector("small")?.textContent)).toContain("Telefon, E-Mail und Anschrift (Straße, PLZ, Ort) stehen bei ihr als „verborgen“ da");
    await act(async () => { fireEvent.click(box.querySelector("input")!); }); await settle(100);
    await type(fieldIn(root, "Vorname"), "Nora"); await type(fieldIn(root, "Nachname"), "Prüfstelle"); await type(fieldIn(root, "E-Mail"), "nora.pruefstelle@tanesco-demo.de"); await type(fieldIn(root, "Passwort"), "Pruefen-2026!x");
    await act(async () => { fireEvent.submit(root.querySelector("form")!); }); await settle(1500);
    const member = table("memberships").find((row) => row.role === "qualitaet" && table("users").find((user) => user.id === row.userId)?.email === "nora.pruefstelle@tanesco-demo.de")!; expect(member).toBeTruthy();
    expect(settingsOf(member.id)).toMatchObject({ qualityHideContacts: true });
    // Benutzerseite → „Ansicht“: der Schalter steht dort und schaltet um
    cleanup(); const detail = await open(`page=Team&member=${member.id}&tab=ansicht`, 3000);
    await until(() => Boolean(detail.querySelector('section[aria-label="Kontaktdaten"]')));
    const toggle = detail.querySelector<HTMLInputElement>('section[aria-label="Kontaktdaten"] input[type="checkbox"]')!; expect(toggle.checked).toBe(true);
    await act(async () => { fireEvent.click(toggle); }); await settle(1200);
    expect(settingsOf(member.id)).toMatchObject({ qualityHideContacts: false });
  }, 60_000);

  it("v483.2 als dieses Teammitglied: oben der Hinweis, im Gespräch nur der Name – Telefon, E-Mail und Anschrift „verborgen“, auch im Gesprächstext; ändern geht nicht, Name schon", async () => {
    const { record, lead } = preparedCall();
    const created = await call("leadops.createMember", { firstName: "Nora", lastName: "Prüfstelle", email: "nora.pruefstelle@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv", hideContacts: true });
    await call("leadops.setMemberQualityLeads", { membershipId: created.membershipId, on: true });
    await call("auth.impersonate", { membershipId: created.membershipId });
    expect(await call("leadops.customerAccess")).toMatchObject({ qualityHideContacts: true });
    // Schnittstelle der Vorschau: wie am Server
    const opened = await call("leadops.getCall", { callId: record.id }); expect(opened.phone).toBe(HIDDEN_CONTACT); expect(leaks(opened)).toEqual([]);
    expect(String(opened.transcript)).toContain("Ihre Nummer ist [Telefon verborgen] und die E-Mail [E-Mail verborgen]?");
    expect(leaks(await call("leadops.listCalls", {}))).toEqual([]); expect(leaks(await call("leadops.callLeadData", { callId: record.id }))).toEqual([]);
    await expect(call("leadops.listCalls", { search: "0170 48304" })).rejects.toThrow(HIDE_CONTACTS_SEARCH);
    // Oberfläche: Hinweis oben, Lead-Daten mit „verborgen“
    const root = await open(`page=Gespräche&callId=${record.id}`, 2800);
    await until(() => Boolean(root.querySelector(".gq-leaddata")));
    expect(clean(root.querySelector(".qk-privacy-note")?.textContent)).toBe(HIDE_CONTACTS_NOTE);
    const hidden = Array.from(root.querySelectorAll(".gq-leaddata .gq-ld-field.is-hidden")).map((node) => clean(node.textContent));
    expect(hidden).toEqual(["E-MailverborgenNeu eintragen", "TelefonverborgenNeu eintragen", "Straße und HausnummerverborgenNeu eintragen", "PLZverborgenNeu eintragen", "OrtverborgenNeu eintragen"]); /* v486: „Neu eintragen“ */
    expect(root.querySelector("#gq-ld-email")).toBeNull(); expect(root.querySelector<HTMLInputElement>("#gq-ld-firstName")!.value).toBe(lead.firstName ?? "");
    expect(clean(root.querySelector(".gq-ld-hidden-note")?.textContent)).toBe("Telefon, E-Mail und Anschrift sind für dich verborgen. Fehlt eine Angabe, trag sie aus dem Gespräch nach. Nennt der Kunde eine neue, klick beim Feld auf „Neu eintragen“ – die bisherige bleibt verborgen und wird beim Speichern ersetzt."); /* v486 */
    expect(leaks(root.innerHTML)).toEqual([]);
    // den Nachnamen ändern geht – die verborgenen Angaben bleiben, wie sie sind
    await act(async () => { fireEvent.change(root.querySelector("#gq-ld-lastName")!, { target: { value: "Beispiel-Neu" } }); }); await settle(200);
    await act(async () => { fireEvent.click(root.querySelector(".gq-ld-save")!); }); await settle(1200);
    expect(table("leads").find((row) => row.id === lead.id)).toMatchObject({ lastName: "Beispiel-Neu", email: "erika.v483@beispiel.example", phone: "+49 170 4830483", postcode: "01067", city: "Dresden" });
  }, 60_000);

  it("v483.3 Leads (wenn eingeschaltet): „verborgen“ statt Telefon, E-Mail und Ort – ohne Links; keine Filter nach Bundesland oder PLZ-Gebiet", async () => {
    const { lead } = preparedCall();
    const created = await call("leadops.createMember", { firstName: "Nora", lastName: "Prüfstelle", email: "nora.pruefstelle@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv", hideContacts: true });
    await call("leadops.setMemberQualityLeads", { membershipId: created.membershipId, on: true });
    await call("auth.impersonate", { membershipId: created.membershipId });
    const root = await open("page=Leads", 3000); await until(() => (root.textContent ?? "").includes("verborgen"));
    // die Leads der ersten Seite: Name ja, Telefon und E-Mail nein
    const shown = table("leads").filter((row) => root.innerHTML.includes(String(row.publicId))); expect(shown.length).toBeGreaterThan(3);
    for (const row of shown) { if (row.email) expect(root.innerHTML).not.toContain(String(row.email)); if (row.phone) expect(root.innerHTML).not.toContain(String(row.phone)); }
    expect(root.textContent).toContain("verborgen"); expect(leaks(root.innerHTML)).toEqual([]);
    expect(root.querySelectorAll('a[href^="tel:"], a[href^="mailto:"]').length).toBe(0);
    expect(Array.from(root.querySelectorAll(".lt-field > span")).map((node) => clean(node.textContent))).not.toContain("Bundesland");
    expect(Array.from(root.querySelectorAll(".lt-field > span")).map((node) => clean(node.textContent))).not.toContain("PLZ-Gebiet");
    const detail = await call("leadops.getLeadDetail", { publicId: lead.publicId }); expect(leaks(detail)).toEqual([]);
  }, 60_000);
});

describe("Version 483 – Dashboard: Kategorie statt Sparte, Auslieferungsverteilung neu aufgeteilt", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v483.4 Leiste: „Kategorie“ statt „Sparten“; Auslieferungsverteilung: links die Kategorie, daneben Lieferant und Name der Auslieferung, „Ausgeliefert“ mittig", async () => {
    // Wünsche vom 10.12.: „Benutze nicht das Wort Sparte, sondern Kategorie“ · „Baue hier noch den Namen der Auslieferung dazu … links … mach dafür die Lead-Sparte da rein“ · „Macht das mittig“
    const root = await open("page=Dashboard", 3500); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")));
    expect(clean(root.querySelector(".db-filterbar .db-seg-cats .cms-text small")?.textContent)).toBe("Kategorie");
    expect(clean(root.querySelector(".db-filterbar .db-seg-cats .cms-sum")?.textContent)).toBe("Alle Kategorien");
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const heads = Array.from(section.querySelectorAll("thead th")).map((node) => clean(node.textContent));
    expect(heads.slice(0, 4)).toEqual(["Kunde", "Lieferant", "Auslieferung", "Lead-Kategorie"]); /* v492: getrennt, die Kategorie vor den Zahlen */ expect(heads.join(" ")).not.toMatch(/Sparte/);
    const accepted = Array.from(section.querySelectorAll("thead tr:last-child th")).find((node) => clean(node.textContent) === "Ausgeliefert")!;
    expect(accepted.className).toContain("db-center");
    const cell = section.querySelector("tbody .db-group-head td.num.db-center .db-acc")!; expect(cell).toBeTruthy(); expect(cell.querySelector(".db-acc-num b")).toBeTruthy();
    const row = section.querySelector("tbody .db-group-row")!; expect(row).toBeTruthy();
    expect(row.querySelector("td:nth-child(4) .db-cat .dash-pill")).toBeTruthy(); // v492: die Kategorie direkt vor den Zahlen (v483–v491 links)
    expect(row.querySelector("td:first-child strong")).toBeNull(); // nicht mehr der Name der Auslieferung
    const supply = row.querySelector("td:nth-child(2)")!; expect(supply.querySelector(".db-supply-name")).toBeTruthy(); expect(clean(row.querySelector("td:nth-child(3) .db-order-name")?.textContent)).not.toBe("");
    expect(supply.querySelector(".dash-pill")).toBeNull(); expect(row.querySelectorAll(".dash-pill")).toHaveLength(1); // die Kategorie steht nur einmal da
    expect(clean(section.textContent)).not.toMatch(/Sparte/);
  }, 60_000);
});
