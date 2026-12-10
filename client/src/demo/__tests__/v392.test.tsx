import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 392 – rote Köpfe in allen Menüs, Kunden und Team statt Benutzer, neue Reihenfolge im Menü, E-Mails neu,
 * Anmeldung und „Als Benutzer einloggen“ neu, Dashboard-Filter dezenter, Leads mit Emoji und Name der Kategorie.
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
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").trim());
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const page = () => new URLSearchParams(window.location.search).get("page");

describe("Version 392", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Menü: Kunden und Team statt Benutzer und Teams; Lead-Operations in der neuen Reihenfolge; Abrechnung über Kommunikation", async () => {
    const root = await open("page=Dashboard");
    const groups = Array.from(root.querySelectorAll<HTMLElement>(".flux-sidebar .nav-group")).map((group) => ({ label: group.querySelector(".nav-group-label")!.textContent, items: texts(group, ".nav-item > span") }));
    expect(groups.find((group) => group.label === "LEAD-OPERATIONS")!.items).toEqual(["Leads", "Auslieferung", "Lead-Kategorien", "Automatisierung", "Reklamationen", "Tags"]); /* seit v429 „Auslieferung“ */ // seit v396 „Bestellung“, seit v400 Lead-Kategorien vor Automatisierung
    expect(groups.find((group) => group.label === "ABRECHNUNG")!.items).toEqual(["Produkte", "Rechnungen"]); // seit v396: Produkte für den Shop
    expect(groups.find((group) => group.label === "ORGANISATION")!.items).toEqual(["Kunden", "Team", "Kooperationen"]);
    const labels = groups.map((group) => group.label); expect(labels.indexOf("ABRECHNUNG")).toBeGreaterThan(-1); expect(labels.indexOf("ABRECHNUNG")).toBeLessThan(labels.indexOf("KOMMUNIKATION"));
    const all = groups.flatMap((group) => group.items); expect(all).not.toContain("Benutzer"); expect(all).not.toContain("Teams");
    // ein Klick auf „Team“ zeigt das Team
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".flux-sidebar .nav-item")).find((node) => node.textContent === "Team"), 900);
    expect(root.querySelector(".page-intro h1")!.textContent).toBe("Team"); expect(page()).toBe("Team");
  }, 40_000);

  it("alte Links: „Benutzer“ öffnet „Kunden“, „Teams“ öffnet „Team“ – die Adresse wird umgeschrieben", async () => {
    let root = await open("page=Benutzer");
    expect(root.querySelector(".page-intro h1")!.textContent).toBe("Kunden"); expect(page()).toBe("Kunden");
    expect(root.querySelectorAll(".bn-card").length).toBeGreaterThan(0); expect(texts(root, ".page-intro button")).toContain("Neuer Kunde");
    cleanup(); root = await open("page=Teams");
    expect(root.querySelector(".page-intro h1")!.textContent).toBe("Team"); expect(page()).toBe("Team"); expect(texts(root, ".page-intro button")).toContain("Neues Teammitglied");
    // die Detailseite bleibt über den alten Link erreichbar
    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv" && row.role !== "inhaber")!;
    cleanup(); root = await open(`page=Benutzer&member=${buyer.id}`); await until(() => Boolean(root.querySelector(".md-hero h1")));
    expect(root.querySelector(".md-hero h1")).toBeTruthy(); expect(page()).toBe("Kunden"); expect(new URLSearchParams(window.location.search).get("member")).toBe(String(buyer.id));
  }, 50_000);

  it("Neuer Kunde und neues Teammitglied: die Willkommensmail ist aus, die Rollen passen zur Seite", async () => {
    let root = await open("page=Kunden");
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".page-intro button")).find((node) => node.textContent?.includes("Neuer Kunde")), 400);
    let form = document.querySelector<HTMLElement>(".bn-welcome")!.closest("form")!;
    expect(form.querySelector<HTMLInputElement>(".bn-welcome input")!.checked).toBe(false);
    expect(Array.from(form.querySelectorAll("select")[0].options).map((option) => option.value)).toEqual(["benutzer"]);
    cleanup(); root = await open("page=Team");
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".page-intro button")).find((node) => node.textContent?.includes("Neues Teammitglied")), 400);
    form = document.querySelector<HTMLElement>(".bn-welcome")!.closest("form")!;
    expect(form.querySelector<HTMLInputElement>(".bn-welcome input")!.checked).toBe(false);
    expect(Array.from(form.querySelectorAll("select")[0].options).map((option) => option.value)).toEqual(["vertriebler", "qualitaet", "agent", "admin"]); // seit v411 auch „Qualitätskontrolle“, seit v438 „Agent“
  }, 40_000);

  it("roter Kopf in jedem Menü – seit v394 auch in der Automatisierung", async () => {
    for (const query of ["page=Leads", "page=Kunden", "page=E-Mails", "page=Rechnungen", "page=Automatisierung"]) {
      cleanup(); const root = await open(query, 1200);
      expect(root.querySelector(".content-area")!.classList.contains("ph-heads"), query).toBe(true);
    }
  }, 60_000);

  it("E-Mails: Kacheln im Kopf filtern das Protokoll, die Suche findet Empfänger, die Willkommensmail ist standardmäßig aus", async () => {
    const root = await open("page=E-Mails"); await until(() => root.querySelectorAll(".em-table tbody tr").length > 0);
    expect(root.querySelector(".em-hero p")!.textContent).toContain("(standardmäßig aus)");
    const events = table("emailEvents"); const rows = () => Array.from(root.querySelectorAll<HTMLElement>(".em-table tbody tr"));
    expect(rows()).toHaveLength(events.length);
    const tiles = Array.from(root.querySelectorAll<HTMLButtonElement>(".em-kpi")); expect(tiles.map((node) => node.querySelector("small")!.textContent)).toEqual(["Geplant", "Gesendet", "Übersprungen", "Fehlgeschlagen"]);
    const failed = events.filter((row) => row.deliveryStatus === "fehlgeschlagen").length; expect(failed).toBeGreaterThan(0);
    expect(tiles[3].querySelector("b")!.textContent).toBe(String(failed)); expect(tiles[3].classList.contains("is-alert")).toBe(true);
    const sent = events.filter((row) => ["gesendet", "zugestellt", "geöffnet", "simuliert"].includes(row.deliveryStatus)).length; expect(tiles[1].querySelector("b")!.textContent).toBe(String(sent));
    // Klick auf „Fehlgeschlagen“: nur noch diese Mails – zweiter Klick hebt den Filter auf
    await click(tiles[3], 900); await until(() => rows().length === failed);
    expect(tiles[3].getAttribute("aria-pressed")).toBe("true"); expect(texts(root, ".em-table .lp-status")).toEqual(Array(failed).fill("Fehlgeschlagen"));
    expect(root.querySelector<HTMLSelectElement>('select[aria-label="Status filtern"]')!.value).toBe("fehlgeschlagen");
    await click(tiles[3], 900); await until(() => rows().length === events.length); expect(tiles[3].getAttribute("aria-pressed")).toBe("false");
    // „Gesendet“ zeigt auch die simulierten
    await click(tiles[1], 900); await until(() => rows().length === sent); expect(rows()).toHaveLength(sent);
    await click(tiles[1], 900); await until(() => rows().length === events.length);
    // Suche nach dem Empfänger
    const someone = String(events[0].recipientEmail); await type(root.querySelector('input[aria-label="E-Mails durchsuchen"]'), someone.slice(0, 6));
    expect(rows().length).toBeGreaterThan(0); expect(rows().every((row) => row.textContent!.toLowerCase().includes(someone.slice(0, 6).toLowerCase()))).toBe(true);
    await type(root.querySelector('input[aria-label="E-Mails durchsuchen"]'), "gibt-es-nicht-xyz"); expect(root.querySelector(".em-empty b")!.textContent).toBe("Keine E-Mails zu diesem Filter");
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".em-empty button")).find((node) => node.textContent === "Filter aufheben"), 600); expect(rows()).toHaveLength(events.length);
    // Reiter: Vorlagen mit Vorschau wie im Postfach, Ablauf mit der Ausnahme der Haustür-Erfassung
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>('.em-tabs [role="tab"]')).find((node) => node.textContent?.startsWith("Vorlagen")), 600);
    const welcome = root.querySelector<HTMLElement>(".em-tpl")!; expect(welcome.querySelector(".em-tpl-title p")!.textContent).toBe("Geht nur raus, wenn du sie beim Anlegen anhakst (standardmäßig aus).");
    expect(texts(welcome, ".em-mail-meta dt")).toEqual(["Von", "An", "Betreff"]);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>('.em-tabs [role="tab"]')).find((node) => node.textContent?.startsWith("Ablauf")), 600);
    expect(texts(root, ".em-steps b")).toEqual(["Kunde oder Teammitglied anlegen", "Erinnerungen", "Meldet sich jemand an", "Alles nachvollziehbar"]); expect(root.textContent).toContain("Ausnahme Haustür-Erfassung");
    expect(root.textContent).not.toMatch(/fluxora/i);
  }, 60_000);

  it("Leads: Emoji und Name der Kategorie ohne Kürzel; ein Klick auf die Zeile wählt sie aus und färbt sie in der Kategoriefarbe", async () => {
    const root = await open("page=Leads", 2400); await until(() => root.querySelectorAll(".lt-row:not(.lt-skeleton)").length > 0);
    const row = root.querySelector<HTMLElement>(".lt-row:not(.lt-skeleton)")!; const cat = row.querySelector<HTMLElement>(".lt-cat")!;
    expect(cat.classList.contains("is-colored")).toBe(true); expect(cat.querySelector(".lt-cat-code")).toBeNull(); expect(cat.querySelector(".lt-cat-emoji")!.textContent!.length).toBeGreaterThan(0);
    expect(cat.querySelector(".lt-cat-name")!.textContent).toBe(cat.getAttribute("title"));
    expect(row.classList.contains("is-selected")).toBe(false);
    await click(row.querySelector(".lt-category") ?? row, 300);
    const picked = root.querySelector<HTMLElement>(".lt-row.is-selected")!; expect(picked).toBeTruthy(); expect(picked.style.getPropertyValue("--cat") || picked.getAttribute("style") || "").not.toBe("");
    await click(picked.querySelector(".lt-category") ?? picked, 300); expect(root.querySelector(".lt-row.is-selected")).toBeNull(); // zweiter Klick: wieder abgewählt
  }, 40_000);

  it("Dashboard: Filter schlank – seit v396 Zeitraum und Kategorien als zwei Auswahlfelder in einer Zeile", async () => {
    const root = await open("page=Dashboard", 2000);
    const bar = root.querySelector<HTMLElement>(".db-filterbar.is-compact")!; expect(bar).toBeTruthy();
    expect(bar.querySelector('select[aria-label="Dashboard-Zeitraum"]')).toBeTruthy(); expect(bar.querySelector(".cms-trigger")!.getAttribute("aria-label")).toBe("Kategorien wählen: Alle Kategorien");
    expect(bar.querySelectorAll(".db-filter-label")).toHaveLength(0); expect(bar.querySelectorAll("button.active")).toHaveLength(0);
  }, 30_000);

  it("Anmeldung: rote Fläche mit dem Versprechen der Plattform, Formular mit Passwort zeigen", async () => {
    await callProcedure("auth.logout", undefined);
    const root = await open("page=Dashboard", 1200); await until(() => Boolean(root.querySelector(".login-v2"))); // die Vorschau zeigt nach dem Abmelden die Anmeldung
    expect(root.querySelector(".lv-hero h2")!.textContent).toBe("Die Plattform für Ihre Leads."); expect(texts(root, ".lv-features b")).toHaveLength(3);
    expect(root.querySelector(".lv-card h1")!.textContent).toBe("Anmelden");
    const password = root.querySelector<HTMLInputElement>('.lv-form input[autocomplete="current-password"]')!; expect(password.type).toBe("password");
    await click(root.querySelector('.lv-eye[aria-label="Passwort zeigen"]'), 100); expect(password.type).toBe("text");
    expect(root.textContent).not.toMatch(/fluxora/i);
    // anmelden: zurück in der Plattform
    await type(root.querySelector('.lv-form input[type="email"]'), "admin@beispiel.example", 50); await type(password, "Beispiel-Passwort1", 50);
    await act(async () => { fireEvent.submit(root.querySelector(".lv-form")!); }); await until(() => Boolean(root.querySelector(".flux-sidebar")));
    expect(root.querySelector(".login-v2")).toBeNull(); expect(root.querySelector(".flux-sidebar")).toBeTruthy();
  }, 30_000);

  it("Als Benutzer einloggen: Kopf mit Zahlen, Leiste in tiefem Rot – die Sitzung übersteht das Neuladen", async () => {
    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.status === "aktiv" && row.role !== "inhaber")!;
    await callProcedure("auth.impersonate", { membershipId: buyer.id });
    const saved = JSON.parse(window.sessionStorage.getItem("tanesco.demoSession") ?? "{}"); expect(saved.impersonatedUserId).toBe(buyer.userId);
    const root = await open("page=Dashboard", 2000); await until(() => Boolean(root.querySelector(".cw-hero")));
    expect(root.querySelector(".cw-hero h1")!.textContent).toMatch(/^Hallo /); expect(root.querySelectorAll(".cw-kpi")).toHaveLength(4);
    expect(root.querySelector(".impersonation-banner .imp-line")!.textContent).toMatch(/^Du siehst die Plattform als /); expect(root.querySelector(".content-area")!.classList.contains("ph-heads")).toBe(true);
    await click(Array.from(root.querySelectorAll<HTMLButtonElement>(".impersonation-banner button")).find((node) => node.textContent?.includes("Zurück zum Admin")), 800);
    expect(JSON.parse(window.sessionStorage.getItem("tanesco.demoSession") ?? "{}").impersonatedUserId ?? null).toBeNull();
  }, 40_000);

  it("Suche oben: ein Teammitglied öffnet sich unter „Team“, ein Kunde unter „Kunden“", async () => {
    // eigener Vertriebler (Käufer-Konten mit Rolle Vertrieb gehören zu „Kunden“)
    const rep = table("memberships").find((row) => row.role === "vertrieb" && row.partnerType === "intern" && row.status === "aktiv")!; const repName = String(table("users").find((row) => row.id === rep.userId)!.name);
    const root = await open("page=Dashboard", 1500);
    await type(root.querySelector('input[aria-label="Globale Suche"]'), repName.slice(0, 5), 900); await until(() => root.querySelectorAll(".search-results section").length > 0);
    const section = Array.from(root.querySelectorAll<HTMLElement>(".search-results section")).find((node) => node.querySelector("h3")?.textContent?.includes("Kunden & Team"))!; expect(section).toBeTruthy();
    await click(Array.from(section.querySelectorAll<HTMLButtonElement>("button")).find((node) => node.textContent?.includes(repName)), 1200); await until(() => Boolean(root.querySelector(".md-hero h1")));
    expect(page()).toBe("Team"); expect(new URLSearchParams(window.location.search).get("member")).toBe(String(rep.id)); expect(root.querySelector(".md-hero h1")).toBeTruthy();
    // ein Käufer-Konto öffnet sich unter „Kunden“
    const buyer = table("memberships").find((row) => row.partnerType === "käufer" && row.role !== "inhaber" && row.status === "aktiv")!; const buyerName = String(table("users").find((row) => row.id === buyer.userId)!.name);
    cleanup(); const again = await open("page=Dashboard", 1500);
    await type(again.querySelector('input[aria-label="Globale Suche"]'), buyerName.slice(0, 5), 900); await until(() => again.querySelectorAll(".search-results section button").length > 0);
    await click(Array.from(again.querySelectorAll<HTMLButtonElement>(".search-results section button")).find((node) => node.textContent?.includes(buyerName)), 1200); await until(() => Boolean(again.querySelector(".md-hero h1")));
    expect(page()).toBe("Kunden"); expect(new URLSearchParams(window.location.search).get("member")).toBe(String(buyer.id));
  }, 50_000);
});
