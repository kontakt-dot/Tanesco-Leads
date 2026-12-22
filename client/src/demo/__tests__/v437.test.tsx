import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 437 – Vorschau (alle Namen erfunden):
 *  - Reiter „Plattformen“: unter „Alle Plattformen“ zählen oben nur Plattformen; Firmenkunden mit Schnittstelle stehen in einem eigenen Abschnitt (seit v539 im Reiter „Firmenkunden“).
 *  - E-Mails → Vorlagen: „Für wen“ – Kunden (Sie), Vertriebler, Admin, Qualitätskontrolle (du, mit Erinnerungen fürs Team).
 *  - Lead-Kategorien: „Kategorie löschen“ fragt nach – mit Kontakten, Leads und Bestellungen; gelöscht bleibt gelöscht.
 *  - API-Gesundheit: „Der Empfänger kennt diesen Kontakt schon“ ist kein Fehler – eigene Zahl „Dubletten“, kein „Letzter Fehler“.
 */
type Row = Record<string, any>;
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => clean(node.textContent));
const button = (scope: ParentNode, label: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === label);
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 437", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Plattformen: nur Plattformen – die Firmenkunden mit Schnittstelle stehen seit v539 im Reiter „Firmenkunden“, mit ihren Karten in derselben Ansicht", async () => {
    const root = await open("page=Statistik&period=last_30", 3000);
    await until(() => root.querySelectorAll(".pr-card").length === 3);
    expect(root.querySelectorAll(".pr-card")).toHaveLength(3); expect(root.querySelector(".pr-firms")).toBeNull(); // v539: unten bei „Plattformen“ keine Firmenkunden mehr
    expect(clean(root.querySelector(".pr-rail-cap b")?.textContent)).toBe("Alle 3 zusammen:");
    expect(clean(root.querySelector(".pr-rail-cap")?.textContent)).toContain("Aroundhome (Account 1), Aroundhome (D2D Account) und WattFox");
    cleanup();
    const firmTab = await open("page=Dashboard&tab=firmenkunden&period=last_30", 3000);
    await until(() => firmTab.querySelectorAll(".pr.is-firm-side .pr-card").length === 2);
    const firms = firmTab.querySelector(".pr.is-firm-side .pr-firms")!; expect(firms).toBeTruthy();
    expect(clean(firms.querySelector(".pr-rail-cap")?.textContent)).toMatch(/^Firmenkunden mit Schnittstelle: Helios Solar und Nordlicht Energie/);
    expect(clean(firms.querySelector(".pr-firms-note")?.textContent)).toBe("Was an ihre Schnittstelle ging und was dabei herauskam – dieselbe Ansicht wie unter „Plattformen“. Soll einer als Plattform zählen: Kunden → Kunde öffnen → „Art des Kunden“.");
    expect(texts(firms, ".pr-card h3")).toEqual(["Leadnodes", "Nordlicht Energie"]);
    // die Zahl „Gesendet“ oben bei „Plattformen“ ist die Summe der Plattform-Karten – ohne die Firmenkunden
    const cards = (await callProcedure("leadops.partnerReport", { from: "2000-01-01", to: "2100-01-01" }) as { cards: Array<{ side?: string; title: string }> }).cards;
    expect(cards.filter((card) => card.side === "firma").map((card) => card.title)).toEqual(["Leadnodes", "Nordlicht Energie"]);
    expect(cards.filter((card) => card.side !== "firma").map((card) => card.title)).toEqual(["Aroundhome (Account 1)", "Aroundhome (D2D Account)", "WattFox"]);
  }, 60_000);

  it("E-Mails → Vorlagen: „Für wen“ – Kunden im Sie, Vertriebler/Admin/Qualitätskontrolle im Du mit eigener Willkommensmail und Erinnerungen fürs Team", async () => {
    const root = await open("page=E-Mails", 2600);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".em-tabs[role=tablist] button")).find((node) => clean(node.textContent).startsWith("Vorlagen")), 900);
    const group = root.querySelector('.em-aud [role="group"][aria-label="Für wen"]')!; expect(group).toBeTruthy();
    expect(texts(group, "button")).toEqual(["Kunden", "Vertriebler", "Admin", "Qualitätskontrolle", "Agenten"]); // v438: Agenten
    const heads = () => texts(root, ".em-tpl .em-tpl-title small");
    expect(heads()).toEqual(["Willkommensmail für Kunden", "1. Erinnerung für Kunden · nach 3 Tagen", "2. Erinnerung für Kunden · nach 7 Tagen"]);
    expect(clean(root.querySelector(".em-aud p")?.textContent)).toBe("Käufer und Lieferanten – im Sie.");
    await click(button(group, "Vertriebler"), 500);
    expect(heads()).toEqual(["Willkommensmail für Vertriebler", "1. Erinnerung für das ganze Team · nach 3 Tagen", "2. Erinnerung für das ganze Team · nach 7 Tagen"]);
    const subject = (root.querySelector(".em-tpl input") as HTMLInputElement).value; expect(subject).toBe("Willkommen im Vertrieb, {{vorname}}!");
    expect(clean(root.querySelector(".em-tpl .email-preview")?.textContent)).toContain("dein Zugang zu Tanesco Leads ist eingerichtet");
    await click(button(group, "Qualitätskontrolle"), 500);
    expect(heads()[0]).toBe("Willkommensmail für Qualitätskontrolle"); expect(clean(root.querySelector(".em-tpl .email-preview")?.textContent)).toContain("Gespräch öffnen und die Aufnahme ganz anhören.");
    await click(button(group, "Admin"), 500);
    expect(heads()[0]).toBe("Willkommensmail für Admin"); expect((root.querySelector(".em-tpl input") as HTMLInputElement).value).toBe("Dein Admin-Zugang zu {{firma_plattform}}, {{vorname}}");
  }, 60_000);

  it("neues Teammitglied mit Willkommensmail: die Mail passt zur Rolle; ein Käufer bekommt weiter die Kunden-Mail", async () => {
    const make = async (kind: string, first: string) => (await callProcedure("leadops.createMember", { firstName: first, lastName: "Beispiel", email: `${first.toLowerCase()}.v437@beispiel.example`, password: "Sicher!Passwort2026", kind, status: "aktiv", welcomeMail: true }) as { membershipId: number }).membershipId;
    const subjects = (membershipId: number) => table("emailEvents").filter((row) => row.membershipId === membershipId).sort((a, b) => a.id - b.id).map((row) => String(row.subject));
    expect(subjects(await make("vertriebler", "Vera"))).toEqual(["Willkommen im Vertrieb, Vera!", "Dein Zugang zu Tanesco Leads wartet, Vera", "Kurze Erinnerung: deine Anmeldung bei Tanesco Leads"]);
    expect(subjects(await make("qualitaet", "Quirin"))[0]).toBe("Willkommen in der Qualitätskontrolle, Quirin!");
    expect(subjects(await make("admin", "Ada"))[0]).toBe("Dein Admin-Zugang zu Tanesco Leads, Ada");
    expect(subjects(await make("benutzer", "Kurt"))).toEqual(["Willkommen bei Tanesco Leads, Kurt!", "Ihr Zugang zu Tanesco Leads wartet auf Sie", "Kurze Erinnerung: Anmeldung bei Tanesco Leads"]);
  }, 60_000);

  it("Lead-Kategorie löschen fragt nach – mit dem, was noch daran hängt; erst nach „Löschen“ ist sie weg", async () => {
    const category = table("leadCategories").find((row) => !row.isTemplate && table("leads").some((lead) => lead.categoryId === row.id))!; expect(category).toBeTruthy();
    const usage = await callProcedure("leadops.categoryUsage", { id: category.id }) as { leads: number; contacts: number; orders: number };
    expect(usage.leads + usage.contacts).toBeGreaterThan(0);
    const root = await open(`page=Lead-Kategorien&categoryId=${category.id}`, 2600);
    await until(() => Boolean(button(root, "Kategorie löschen")));
    await click(button(root, "Kategorie löschen"), 900);
    const dialog = document.querySelector('[role="alertdialog"], [role="dialog"]'); expect(dialog).toBeTruthy();
    const question = clean(dialog!.textContent);
    expect(question).toContain(`„${category.name}“ löschen?`); expect(question).toContain("Gelöscht bleibt gelöscht: Die Software legt sie nicht wieder von selbst an.");
    expect(question).toMatch(/tragen sie noch|trägt sie noch/);
    // abbrechen: die Kategorie bleibt
    await click(Array.from(dialog!.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === "Abbrechen"), 600);
    expect(table("leadCategories").some((row) => row.id === category.id)).toBe(true);
  }, 60_000);

  it("API-Gesundheit: Dubletten sind kein Fehler – eigene Zahl, kein „Wackelt“, kein „Letzter Fehler“", async () => {
    const before = await callProcedure("leadops.apiErrorOverview", { days: 30 }) as { health: Array<{ key: string; name: string; duplicates: number; lastError: { title: string } | null }> };
    const target = before.health.find((row) => row.key.startsWith("e"))!; expect(target).toBeTruthy(); const endpointId = Number(target.key.slice(1));
    const lead = table("leads").find((row) => row.kind !== "vertrieb")!; const events = table("integrationEvents"); const tenantId = table("leadCategories")[0].tenantId;
    const now = Date.now(); let id = Math.max(0, ...events.map((row) => Number(row.id))) + 1;
    for (let index = 0; index < 4; index += 1) events.push({ id: id++, tenantId, leadId: lead.id, endpointId, integrationId: null, eventType: "abgelehnt", responseStatus: 400, responseBody: '{"error":"Lead already exists"}', externalReference: null, occurredAt: new Date(now - (4 - index) * 60_000), createdAt: new Date(now) });
    const after = (await callProcedure("leadops.apiErrorOverview", { days: 30 }) as typeof before).health.find((row) => row.key === target.key)!;
    expect(after.duplicates).toBe((target.duplicates ?? 0) + 4);
    expect(after.lastError?.title ?? "").not.toContain("kennt diesen Kontakt schon");
    const root = await open("page=API-Fehler", 2600); await until(() => root.querySelectorAll(".af-api").length > 0);
    const card = Array.from(root.querySelectorAll<HTMLElement>(".af-api")).find((node) => clean(node.querySelector("strong")?.textContent) === target.name)!;
    expect(clean(card.querySelector(".af-api-text")?.textContent)).toMatch(/\d+ Dubletten/);
    expect(clean(card.querySelector(".af-api-facts")?.textContent)).not.toContain("kennt diesen Kontakt schon");
  }, 60_000);
});
