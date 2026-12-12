import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { berlinMidnight, berlinParts, formatInvoiceNumber, nextInvoiceSequence } from "../../../../shared/invoices";

/**
 * Version 393 – Rechnungen „extrem professionell“ und lexoffice: Liste mit Kacheln, Beleg wie gedruckt, Entwurf → Festschreiben mit
 * fortlaufender Nummer, Zahlungen, Storno mit Stornorechnung, Abrechnungslauf aus den Lieferungen, Einstellungen, lexoffice (in der Vorschau
 * nur simuliert – der Schlüssel wird nie gespeichert) und die Rechnungen im Kundenbereich.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 500) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const type = async (node: Element | null | undefined, value: string, wait = 300) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.change(node!, { target: { value } }); }); await settle(wait); };
const open = async (query: string, wait = 1800) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").trim()); // Beträge: geschütztes Leerzeichen vor dem €
const button = (root: ParentNode, label: string | RegExp) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => typeof label === "string" ? (node.textContent ?? "").trim() === label : label.test(node.textContent ?? ""));
const confirmOk = async (wait = 900) => { await until(() => Boolean(document.querySelector(".app-confirm"))); await click(document.querySelector(".app-confirm-ok"), wait); };
const promptAnswer = async (value: string, wait = 900) => { await until(() => Boolean(document.querySelector(".app-confirm-input"))); await type(document.querySelector(".app-confirm-input"), value, 50); await click(document.querySelector(".app-confirm-ok"), wait); };
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
const nextNumber = () => formatInvoiceNumber("RE", new Date(), nextInvoiceSequence(table("invoices").map((row) => String(row.invoiceNumber)), "RE", new Date()));
const dayInput = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

describe("Version 393 – Rechnungen und lexoffice", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Liste: vier Kacheln filtern, Stornorechnungen heißen „Storno“, eine Zeile öffnet den Beleg mit Zahlungen und Verlauf", async () => {
    const root = await open("page=Rechnungen", 2000); await until(() => root.querySelectorAll(".iv-row").length > 0);
    expect(texts(root, ".em-kpi small")).toEqual(["Offen", "Überfällig", expect.stringMatching(/^Bezahlt im /), "Entwürfe"]);
    const rows = table("invoices"); expect(root.querySelectorAll(".iv-row")).toHaveLength(rows.length);
    const storno = rows.find((row) => row.kind === "storno")!; const stornoRow = Array.from(root.querySelectorAll<HTMLElement>(".iv-row")).find((node) => node.textContent?.includes(storno.invoiceNumber))!;
    expect(stornoRow.querySelector(".lp-status")!.textContent).toBe("Storno"); expect(stornoRow.querySelector(".is-negative")).toBeTruthy();
    // Kachel „Überfällig“ filtert, ein zweiter Klick hebt den Filter auf
    await click(Array.from(root.querySelectorAll(".em-kpi")).find((node) => node.textContent?.includes("Überfällig")), 500);
    expect(texts(root, ".iv-row .lp-status").length).toBeGreaterThan(0); expect(new Set(texts(root, ".iv-row .lp-status"))).toEqual(new Set(["Überfällig"]));
    await click(Array.from(root.querySelectorAll(".em-kpi")).find((node) => node.textContent?.includes("Überfällig")), 500); expect(root.querySelectorAll(".iv-row")).toHaveLength(rows.length);
    // Suche nach Nummer
    await type(root.querySelector('input[aria-label="Rechnungen durchsuchen"]'), "0143", 400); expect(root.querySelectorAll(".iv-row")).toHaveLength(1);
    await click(root.querySelector(".iv-row"), 1200); await until(() => Boolean(root.querySelector(".iv-paper")));
    const partial = rows.find((row) => row.invoiceNumber === "RE-2026-0143")!; expect(param("invoiceId")).toBe(String(partial.id));
    expect(root.querySelector(".iv-paper-title")!.textContent).toBe("Rechnung RE-2026-0143"); expect(root.querySelector(".iv-hero-status .lp-status")!.textContent).toBe("Teilbezahlt");
    expect(texts(root, ".iv-payments b")).toEqual(["800,00 €"]); expect(root.querySelectorAll(".iv-timeline li").length).toBeGreaterThan(1);
    expect(root.querySelector(".iv-paper-foot")!.textContent).toContain("IBAN: DE02 1203 0000 0000 2020 51"); // Bankverbindung in Viererblöcken
    await click(button(root, /Alle Rechnungen/), 800); expect(param("invoiceId")).toBeNull(); expect(root.querySelector(".iv-list")).toBeTruthy();
  }, 40_000);

  it("Neue Rechnung: Kunde übernehmen, Positionen mit Vorschau, festschreiben mit der nächsten Nummer, Zahlung, Stornieren", async () => {
    const expected = nextNumber();
    const root = await open("page=Rechnungen&neu=1", 2000); await until(() => Boolean(root.querySelector(".iv-editor")));
    const customer = table("users").find((row) => row.company === "Vektor Klima")!; const membership = table("memberships").find((row) => row.userId === customer.id)!;
    await type(root.querySelector(".iv-editor select"), String(membership.id), 900);
    const field = (label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>(".iv-editor label")).find((node) => node.firstChild?.textContent === label)!.querySelector<HTMLInputElement>("input,select,textarea")!;
    expect(field("Firma").value).toBe("Vektor Klima"); expect(field("Ort").value).toBe("Düsseldorf"); expect(field("Steuer").value).toBe("standard");
    await type(root.querySelector('input[aria-label="Bezeichnung Position 1"]'), "Leads Photovoltaik"); await type(root.querySelector('input[aria-label="Menge Position 1"]'), "10"); await type(root.querySelector('input[aria-label="Einheit Position 1"]'), "Leads"); await type(root.querySelector('input[aria-label="Einzelpreis Position 1"]'), "39,00");
    await click(button(root, "Gutschrift"), 200); await type(root.querySelector('input[aria-label="Menge Position 2"]'), "1"); await type(root.querySelector('input[aria-label="Einzelpreis Position 2"]'), "-39,00");
    expect(texts(root, ".iv-sum dd")).toEqual(["351,00 €", "66,69 €", "417,69 €"]);
    await click(button(root, /Speichern und festschreiben/), 300); await confirmOk(1500); await until(() => Boolean(root.querySelector(".iv-paper")));
    const created = table("invoices").find((row) => row.invoiceNumber === expected)!; expect(created).toBeTruthy();
    expect(created).toMatchObject({ status: "offen", kind: "rechnung", membershipId: membership.id, amount: "417.69", recipientCity: "Düsseldorf" }); expect(param("invoiceId")).toBe(String(created.id));
    expect(root.querySelector(".iv-paper-title")!.textContent).toBe(`Rechnung ${expected}`); expect(texts(root, ".iv-paper-items tbody tr")).toHaveLength(2);
    // Zahlung über den offenen Betrag → bezahlt
    expect(root.querySelector<HTMLInputElement>(".iv-payform input")!.value).toBe("417,69");
    await click(button(root, /Zahlung erfassen/), 1200); await until(() => root.querySelector(".iv-hero-status .lp-status")?.textContent === "Bezahlt");
    expect(table("invoices").find((row) => row.id === created.id)).toMatchObject({ status: "bezahlt", paidAmount: "417.69" });
    // Stornieren: Stornorechnung mit eigener Nummer und Minusbetrag
    const stornoNumber = formatInvoiceNumber("RE", new Date(), nextInvoiceSequence(table("invoices").map((row) => String(row.invoiceNumber)), "RE", new Date()));
    await click(button(root, /Stornieren/), 300); await promptAnswer("falscher Kunde", 1500);
    const storno = table("invoices").find((row) => row.relatedInvoiceId === created.id)!;
    expect(storno).toMatchObject({ kind: "storno", invoiceNumber: stornoNumber, amount: "-417.69" }); expect(table("invoices").find((row) => row.id === created.id)!.status).toBe("storniert");
    await until(() => Boolean(root.querySelector(".iv-banner.is-muted"))); expect(root.querySelector(".iv-banner.is-muted")!.textContent).toContain(`mit der Stornorechnung ${stornoNumber}`);
    await click(button(root, "Stornorechnung öffnen"), 1200); await until(() => param("invoiceId") === String(storno.id));
    expect(root.querySelector(".iv-paper-title")!.textContent).toBe(`Stornorechnung ${stornoNumber}`); expect(root.querySelector(".iv-paper")!.textContent).toContain("Grund: falscher Kunde");
  }, 60_000);

  it("Abrechnungslauf: je Kunde, was geliefert und noch nicht abgerechnet ist – Entwürfe anlegen markiert die Lieferungen, Löschen gibt sie frei", async () => {
    // ganze Tage nach deutscher Zeit – genau so rechnen die Felder „von“ und „bis“ (sonst hängt die Zahl von der Uhrzeit ab)
    const today = berlinParts(new Date()); const first60 = berlinParts(new Date(Date.now() - 60 * 86_400_000));
    const start = berlinMidnight(first60.year, first60.month, first60.day); const end = new Date(berlinMidnight(today.year, today.month, today.day + 1).getTime() - 1);
    const before = (await callProcedure("leadops.billingPreview", { start, end })) as { rows: Array<{ membershipId: number; leads: number; name: string }> };
    expect(before.rows.length).toBeGreaterThan(0);
    const root = await open("page=Rechnungen&view=abrechnungslauf", 2000); await until(() => Boolean(root.querySelector(".iv-run-months")));
    expect(texts(root, ".iv-run-months button")).toHaveLength(8); /* v495: sechs Monate, „Einzelner Tag“, „Eigener Zeitraum“ */ expect(root.querySelector(".iv-run-months button.is-on")).toBe(root.querySelectorAll(".iv-run-months button")[1]); // vorausgewählt: der letzte abgeschlossene Monat
    await click(button(root, /Eigener Zeitraum/), 300);
    const [from, to] = Array.from(root.querySelectorAll<HTMLInputElement>(".iv-run-custom input")); await type(from, dayInput(start), 200); await type(to, dayInput(end), 1200);
    await until(() => root.querySelectorAll(".iv-run-table tbody tr").length > 0);
    expect(root.querySelectorAll(".iv-run-table tbody tr")).toHaveLength(before.rows.length);
    // nur der erste Kunde
    await click(root.querySelector('input[aria-label="Alle Kunden auswählen"]'), 200); if (root.querySelector<HTMLInputElement>('input[aria-label="Alle Kunden auswählen"]')!.checked) await click(root.querySelector('input[aria-label="Alle Kunden auswählen"]'), 200);
    const first = before.rows[0]; await click(root.querySelector(`input[aria-label="${first.name} abrechnen"]`), 200);
    await click(button(root, "1 Entwurf anlegen"), 1500);
    const draft = table("invoices").find((row) => row.source === "abrechnungslauf" && row.membershipId === first.membershipId && row.status === "entwurf" && !String(row.invoiceNumber).includes("HELIOS"))!;
    expect(draft).toBeTruthy(); expect(table("leadDeliveries").filter((row) => row.invoiceId === draft.id)).toHaveLength(first.leads);
    expect(table("invoiceItems").filter((row) => row.invoiceId === draft.id).every((row) => String(row.description ?? "").startsWith("Leistungszeitraum") || row.kind === "gutschrift")).toBe(true);
    await until(() => Boolean(root.querySelector(".iv-list"))); expect(root.querySelector('select[aria-label="Status filtern"]')!.closest("section")).toBeTruthy();
    // dieselben Leads kommen kein zweites Mal
    const after = (await callProcedure("leadops.billingPreview", { start, end })) as { rows: Array<{ membershipId: number }> };
    expect(after.rows.find((row) => row.membershipId === first.membershipId)).toBeUndefined();
    await callProcedure("leadops.deleteInvoiceDraft", { id: draft.id });
    expect(table("leadDeliveries").filter((row) => row.invoiceId === draft.id)).toHaveLength(0);
    const again = (await callProcedure("leadops.billingPreview", { start, end })) as { rows: Array<{ membershipId: number; leads: number }> };
    expect(again.rows.find((row) => row.membershipId === first.membershipId)?.leads).toBe(first.leads);
  }, 60_000);

  it("Einstellungen: Angaben als Rechnungssteller speichern; lexoffice in der Vorschau nur simuliert – der Schlüssel landet nirgends", async () => {
    const root = await open("page=Rechnungen&view=einstellungen", 2000); await until(() => Boolean(root.querySelector(".iv-settings")));
    const input = (label: string) => Array.from(root.querySelectorAll<HTMLLabelElement>(".iv-settings label")).find((node) => node.firstChild?.textContent?.startsWith(label))!.querySelector<HTMLInputElement>("input")!;
    expect(input("Firma").value).toBe("Tanesco Digital");
    await type(input("Geschäftsführung"), "Taner Beispiel", 100); await type(input("Nächste Nummer"), "500", 300);
    expect(root.querySelector(".iv-preview-number b")!.textContent).toBe(formatInvoiceNumber("RE", new Date(), 500));
    await click(button(root, /^\s*Speichern$/), 900);
    const settings = table("tenantSettings")[0]; expect(settings.invoiceProfile).toMatchObject({ managingDirector: "Taner Beispiel", nextNumber: 500 });
    // lexoffice „verbinden“ – nur simuliert
    const key = "beispiel-schluessel-0123456789abcdef";
    await type(root.querySelector('input[aria-label="API-Schlüssel aus lexoffice"]'), key, 100);
    await click(button(root, /Verbinden/), 1200);
    expect(table("tenantSettings")[0].lexofficeApiKey).toBe("vorschau"); expect(JSON.stringify(getStore())).not.toContain(key);
    await until(() => Boolean(root.querySelector(".iv-lex.is-on"))); expect(root.querySelector(".iv-lex")!.textContent).toContain("(Vorschau)");
    expect(root.querySelector<HTMLInputElement>('input[aria-label="API-Schlüssel aus lexoffice"]')!.value).toBe("");
    // eine offene Rechnung an lexoffice übertragen
    cleanup(); const target = table("invoices").find((row) => row.invoiceNumber === "RE-2026-0141")!;
    const detail = await open(`page=Rechnungen&invoiceId=${target.id}`, 2000); await until(() => Boolean(detail.querySelector(".iv-paper")));
    await click(button(detail, /An lexoffice übertragen/), 1200);
    expect(table("invoices").find((row) => row.id === target.id)).toMatchObject({ lexofficeId: `vorschau-${target.id}`, lexofficeStatus: "open" });
    await until(() => Boolean(detail.querySelector(".iv-lex-state.is-on"))); expect(detail.querySelector(".iv-lex-state.is-on")!.textContent).toContain("Übertragen");
    // trennen
    await callProcedure("leadops.saveLexofficeSettings", { apiKey: null }); expect(table("tenantSettings")[0].lexofficeApiKey).toBeNull();
  }, 60_000);

  it("Kundenbereich: Käufer sehen ihre festgeschriebenen Rechnungen (keine Entwürfe) und laden das PDF", async () => {
    const created = vi.fn(() => "blob:rechnung"); Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const nordlicht = table("users").find((row) => row.company === "Nordlicht Energie")!; const membership = table("memberships").find((row) => row.userId === nordlicht.id)!;
    await callProcedure("auth.impersonate", { membershipId: membership.id });
    const root = await open("page=Rechnungen", 2200); await until(() => root.querySelectorAll(".cw-invoices li").length > 0);
    expect(texts(root, ".flux-sidebar .nav-item, .cw-nav button, nav a").join(" ")).toContain("Rechnungen");
    const own = table("invoices").filter((row) => row.membershipId === membership.id && row.status !== "entwurf"); expect(root.querySelectorAll(".cw-invoices li")).toHaveLength(own.length);
    const storno = own.find((row) => row.kind === "storno")!; const stornoRow = Array.from(root.querySelectorAll<HTMLElement>(".cw-invoices li")).find((node) => node.textContent?.includes(storno.invoiceNumber))!;
    expect(stornoRow.querySelector(".lp-status")!.textContent).toBe("Storno");
    await click(root.querySelector(".cw-invoices li .cw-pdf"), 1200); expect(created).toHaveBeenCalledTimes(1);
    // fremde Rechnungen gibt es nicht – auch nicht über die Nummer
    const foreign = table("invoices").find((row) => row.membershipId && row.membershipId !== membership.id && row.status !== "entwurf")!;
    await expect(callProcedure("leadops.customerInvoicePdf", { id: foreign.id })).rejects.toThrow("Rechnung nicht gefunden.");
  }, 40_000);
});
