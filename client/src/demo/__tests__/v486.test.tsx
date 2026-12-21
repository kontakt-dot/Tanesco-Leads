import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { HIDDEN_CONTACT } from "../../../../shared/contact-privacy";

/**
 * Version 486 – Vertragsvorlage „Wärmekraft – Wärmepumpen-Leads“ (11.12.): mitgeliefert unter Verträge → Vorlagen. Dazu: Die Qualitätskontrolle mit
 * verborgenen Kontaktdaten trägt NEUE Angaben ein (Wunsch vom 11.12.: „… die sollen die Möglichkeit haben, eine neue E-Mail oder Nummer oder generell
 * neue Daten reinzuschreiben – aber die bestehenden bleiben verborgen“). Alle Namen und Angaben sind erfundene der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const click = async (node: Element | null | undefined, wait = 700) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const byText = (root: ParentNode, selector: string, text: string | RegExp) => Array.from(root.querySelectorAll(selector)).find((node) => (typeof text === "string" ? clean(node.textContent) === text : text.test(clean(node.textContent))));

async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const SECRETS = ["4830483", "erika.v483@beispiel.example", "Lindenstraße", "01067", "Dresden"];
const leaks = (value: unknown) => { const json = JSON.stringify(value); return SECRETS.filter((secret) => json.includes(secret)); };
/** Ein bewertetes Gespräch mit Lead – der Lead bekommt erfundene Kontaktdaten, die im Gesprächstext vorgelesen werden. */
function preparedCall() {
  const record = table("callRecords").find((row) => row.status === "bewertet" && row.leadId && !["test", "datei", "link"].includes(row.provider))!;
  const lead = table("leads").find((row) => row.id === record.leadId)!;
  Object.assign(lead, { email: "erika.v483@beispiel.example", phone: "+49 170 4830483", postcode: "01067", city: "Dresden", metadata: { ...(lead.metadata ?? {}), street: "Lindenstraße 12" } });
  Object.assign(record, { phone: "+49 170 4830483", transcript: "Mitarbeiter: Ihre Nummer ist 0170 4830483 und die E-Mail erika.v483@beispiel.example? Kunde: Ja, ich wohne in der Lindenstraße 12 in 01067 Dresden." });
  return { record, lead };
}

describe("Version 486 – Vertragsvorlage „Wärmekraft – Wärmepumpen-Leads“", () => {
  beforeEach(() => { cleanup(); resetStore(); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); resetStore(); });

  it("v486.1 Vorlagen: neue mitgelieferte Karte zwischen Testphase und leerem Vertrag – „Vertrag daraus“ startet mit dem Rahmenvertrag, alle Angaben vorbelegt (exklusiv)", async () => {
    const root = await open("page=Verträge", 1400);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".vt-head-actions .dashboard-segments button")).find((node) => /^Vorlagen/.test(node.textContent ?? "")));
    expect(Array.from(root.querySelectorAll<HTMLElement>(".vt-tpl[data-kind]")).map((node) => node.dataset.kind)).toEqual(["leadliefervertrag", "testphase", "waermekraft", "ergoflix", "leer"]); // v532: Ergoflix
    const card = root.querySelector<HTMLElement>('.vt-tpl[data-kind="waermekraft"]')!;
    expect(clean(card.querySelector(".vt-tpl-name strong")?.textContent)).toBe("Wärmekraft – Wärmepumpen-Leads");
    expect(clean(card.querySelector(".vt-tag")?.textContent)).toBe("mitgeliefert");
    expect(clean(card.querySelector(".vt-tpl-hint")?.textContent)).toContain("Wärmekraft holt die Wärmepumpen-Leads per Schnittstelle ab (seit Version 487), 45 € netto je Lead, Dubletten nur über die Schnittstelle und sofort, Abrechnung alle zwei Wochen mit 7 Tagen Zahlungsziel"); /* v487, v489: alle zwei Wochen */
    await click(byText(card, "button", "Vertrag daraus"), 1200);
    expect(clean(root.querySelector("h1")?.textContent)).toBe("Neuer Vertrag");
    const title = Array.from(root.querySelectorAll<HTMLLabelElement>(".ct-field")).find((node) => clean(node.querySelector("span")?.textContent) === "Titel")?.querySelector("input");
    expect(title?.value).toBe("Rahmenvertrag Wärmepumpen-Leads");
    const todo = () => Array.from(root.querySelectorAll(".vd-todo li")).map((node) => clean(node.textContent));
    // offen sind nur Kunde und E-Mail – alle Vertragsangaben sind vorbelegt, auch die Exklusivität (Wunsch vom 11.12.)
    expect(todo().filter((item) => !/Kunde|E-Mail|unterschreiben/i.test(item))).toEqual([]);
    expect(clean(root.textContent)).toContain("Der Anbieter liefert jeden Lead nur an den Kunden.");
  });
});
describe("Version 486 – Qualitätskontrolle: neue Kontaktangaben eintragen, die bisherigen bleiben verborgen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });
  const asHiddenQuality = async () => {
    const created = await call("leadops.createMember", { firstName: "Nora", lastName: "Prüfstelle", email: "nora.pruefstelle@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv", hideContacts: true });
    await call("auth.impersonate", { membershipId: created.membershipId });
  };
  const fieldBox = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLElement>(".gq-leaddata .gq-ld-field")).find((node) => clean(node.querySelector("span, label")?.textContent).startsWith(label))!;

  it("v486.2 „Neu eintragen“: leeres Feld statt „verborgen“ – die neue E-Mail ersetzt die alte, die alte kommt nie an; danach ist auch die neue verborgen", async () => {
    const { record, lead } = preparedCall(); await asHiddenQuality();
    const root = await open(`page=Gespräche&callId=${record.id}`, 2800);
    await until(() => Boolean(root.querySelector(".gq-leaddata .gq-ld-replace")));
    const email = fieldBox(root, "E-Mail"); expect(email.classList.contains("is-hidden")).toBe(true);
    await click(Array.from(email.querySelectorAll("button")).find((node) => clean(node.textContent) === "Neu eintragen"), 300);
    const input = root.querySelector<HTMLInputElement>("#gq-ld-email")!; expect(input).toBeTruthy();
    expect(input.value).toBe(""); expect(input.placeholder).toBe("Neue Angabe für E-Mail");
    expect(clean(fieldBox(root, "E-Mail").querySelector("label")?.textContent)).toBe("E-Mail · neu – die bisherige bleibt verborgen");
    // ein leeres „Neu eintragen“ fehlt nicht und ändert nichts
    expect(clean(root.querySelector(".gq-ld-missing")?.textContent)).not.toContain("E-Mail");
    expect(root.querySelector<HTMLButtonElement>(".gq-ld-save")!.disabled).toBe(true);
    // falsche Angabe: der Grund steht da, Speichern ist gesperrt
    await act(async () => { fireEvent.change(input, { target: { value: "neu-at-beispiel" } }); }); await settle(150);
    expect(clean(root.querySelector(".gq-ld-problem")?.textContent)).toContain("Die E-Mail-Adresse sieht nicht richtig aus");
    await act(async () => { fireEvent.change(input, { target: { value: "neu.v486@beispiel.example" } }); }); await settle(150);
    expect(clean(root.querySelector(".gq-ld-dirty")?.textContent)).toBe("1 Änderung – noch nicht gespeichert");
    await click(root.querySelector(".gq-ld-save"), 1400);
    expect(table("leads").find((row) => row.id === lead.id)).toMatchObject({ email: "neu.v486@beispiel.example", phone: "+49 170 4830483", postcode: "01067", city: "Dresden" });
    await until(() => Boolean(fieldBox(root, "E-Mail")?.classList.contains("is-hidden")));
    expect(fieldBox(root, "E-Mail").classList.contains("is-hidden")).toBe(true);
    expect(root.innerHTML).not.toContain("neu.v486@beispiel.example");
    expect(leaks(root.innerHTML)).toEqual([]);
  }, 60_000);

  it("v486.3 „Abbrechen“ und „Verwerfen“ lassen die bisherige Angabe stehen; die Schnittstelle nimmt nie „verborgen“ und löscht nichts", async () => {
    const { record, lead } = preparedCall(); await asHiddenQuality();
    const root = await open(`page=Gespräche&callId=${record.id}`, 2800);
    await until(() => Boolean(root.querySelector(".gq-leaddata .gq-ld-replace")));
    await click(Array.from(fieldBox(root, "Telefon").querySelectorAll("button")).find((node) => clean(node.textContent) === "Neu eintragen"), 300);
    await act(async () => { fireEvent.change(root.querySelector("#gq-ld-phone")!, { target: { value: "0171 7654321" } }); }); await settle(150);
    await click(fieldBox(root, "Telefon").querySelector(".gq-ld-replace-cancel"), 300);
    expect(fieldBox(root, "Telefon").classList.contains("is-hidden")).toBe(true); expect(root.querySelector("#gq-ld-phone")).toBeNull();
    expect(root.querySelector<HTMLButtonElement>(".gq-ld-save")!.disabled).toBe(true);
    await click(Array.from(fieldBox(root, "Ort").querySelectorAll("button")).find((node) => clean(node.textContent) === "Neu eintragen"), 300);
    await click(buttonWith(root, "Verwerfen"), 300);
    expect(fieldBox(root, "Ort").classList.contains("is-hidden")).toBe(true);
    // Schnittstelle: „verborgen“ und leere Angaben ändern nichts – eine neue ersetzt die bisherige
    await call("leadops.saveCallLeadData", { callId: record.id, values: { phone: HIDDEN_CONTACT, city: "", postcode: "[Adresse verborgen]" } });
    expect(table("leads").find((row) => row.id === lead.id)).toMatchObject({ phone: "+49 170 4830483", city: "Dresden", postcode: "01067" });
    await call("leadops.saveCallLeadData", { callId: record.id, values: { city: "Leipzig" } });
    expect(table("leads").find((row) => row.id === lead.id)).toMatchObject({ city: "Leipzig", postcode: "01067" });
    expect(leaks(await call("leadops.callLeadData", { callId: record.id }))).toEqual([]);
  }, 60_000);
});
