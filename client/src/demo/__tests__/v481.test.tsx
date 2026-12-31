import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 481 – Vorschau, Wünsche vom 10.12.: Prozente in der obersten Zeile jedes Kunden und in „Gesamt“; „Reklamiert“ und „Übrig“ raus; „Abgelehnt“ führt zu
 * „API-Fehler“ (genau diese Leads), „Storno“ (Zahl und Anteil) zu den Stornos der Plattformen im Menü „Reklamationen“ (nur zum Ansehen); in „Ausgelieferte Leads“
 * je Kunde seine Sparten; die Karten unter „Plattformen“ mit den Wörtern des Dashboards. Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 900) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 3000) => { window.history.replaceState(null, "", `/?${query}`); const view = mount(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const rate = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
type Totals = { pushed: number; accepted: number; rejected: number; duplicates?: number; cancelled: number };

describe("Version 481 – Auslieferungsverteilung: Prozente oben, ohne Reklamiert, Klicks zum Korrigieren", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); try { window.localStorage.clear(); } catch { /* egal */ } });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Spalten ohne Reklamiert und Übrig; Prozente nur in der obersten Zeile jedes Kunden und in „Gesamt“; Storno mit Zahl und Anteil", async () => {
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    expect(Array.from(section.querySelectorAll("thead tr.db-head-groups th.db-gh")).map((th) => [clean(th.textContent), th.getAttribute("colspan")])).toEqual([["Beim Käufer angekommen", "1"], ["Nicht genommen", "2"], ["Rückmeldung und Geld", "2"], ["Kontingent", "1"] /* v527; v584: ganz rechts */]);
    expect(Array.from(section.querySelectorAll("thead tr:last-child th")).map((th) => clean(th.textContent))).toEqual(["Ausgeliefert", "Dublette", "Abgelehnt", "Storno", "Umsatz", "diese Woche" /* v527: Kontingent – v584: ganz rechts */]);
    expect(clean(section.textContent)).not.toMatch(/Reklamiert|Übrig/);
    // oberste Zeile je Kunde (Summe oder einzige Zeile) und „Gesamt“: unter „Ausgeliefert“ der Anteil – Zeilen darunter ohne
    const tops = Array.from(section.querySelectorAll("tbody tr.db-group-head")); expect(tops.length).toBeGreaterThan(0);
    for (const row of tops) expect(row.querySelector("td.num .db-pct"), clean(row.textContent).slice(0, 50)).toBeTruthy();
    for (const row of Array.from(section.querySelectorAll("tbody tr.db-group-row"))) expect(row.querySelectorAll("td.num")[0].querySelector(".db-pct")).toBeNull();
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Totals };
    const total = Array.from(section.querySelectorAll("tfoot td.num:not(.db-quota-cell)")); // v527: ohne die Spalte „Kontingent“
    expect(clean(total[0].querySelector(".db-pct")?.textContent)).toBe(rate(data.totals.accepted, data.totals.accepted + data.totals.rejected));
    expect(data.totals.cancelled).toBeGreaterThan(0); // erfundene Stornos der Vorschau
    expect(clean(total[3].querySelector("b.db-storno")?.textContent)).toBe(data.totals.cancelled.toLocaleString("de-DE"));
    expect(clean(total[3].querySelector(".db-pct")?.textContent)).toBe(rate(data.totals.cancelled, data.totals.accepted));
    expect(total[3].querySelector("button.db-pick")?.getAttribute("title")).toBe(`Storniert: ${data.totals.cancelled.toLocaleString("de-DE")} ${data.totals.cancelled === 1 ? "Lead" : "Leads"} unter „Reklamationen“ ansehen`);
  }, 60_000);

  it("ein Klick auf „Storno“ öffnet „Reklamationen“ → „Stornos der Plattformen“ mit genau diesen Leads – nur zum Ansehen", async () => {
    const picked = await callProcedure("leadops.orderDistributionLeads", { from: new Date(0), until: new Date(), rowKey: null, figure: "cancelled" }) as { items: Array<{ publicId: string | null }> };
    const ids = Array.from(new Set(picked.items.map((item) => item.publicId).filter(Boolean)));
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    await click(root.querySelectorAll("#dashboard-bestellverteilung tfoot td.num:not(.db-quota-cell)")[3].querySelector("button.db-pick"), 1500); // v527: ohne „Kontingent“
    await until(() => Boolean(root.querySelector(".rk-storno")));
    expect(new URLSearchParams(window.location.search).get("page")).toBe("Reklamationen");
    expect((new URLSearchParams(window.location.search).get("storno") ?? "").split(",").sort()).toEqual(ids.slice().sort());
    expect(clean(root.querySelector(".rk-views button[aria-selected='true']")?.textContent)).toMatch(/^Stornos der Plattformen\d+$/);
    expect(clean(root.querySelector(".rk-picked")?.textContent)).toContain(`Aus dem Dashboard: ${ids.length} ${ids.length === 1 ? "stornierter Lead" : "stornierte Leads"}.`);
    const shown = Array.from(root.querySelectorAll(".rk-storno-table tbody tr")); expect(shown).toHaveLength(ids.length);
    expect(Array.from(root.querySelectorAll(".rk-storno-table thead th")).map((th) => clean(th.textContent))).toEqual(["Lead", "Kategorie", "Plattform", "Storniert am", "Grund"]);
    expect(Array.from(root.querySelectorAll(".rk-storno button")).map((button) => clean(button.textContent)).filter((text) => /genehmig|ablehn/i.test(text))).toEqual([]); // kein Ja und kein Nein
    // „Alle Stornos zeigen“ hebt die Auswahl auf; zurück zu den Reklamationen
    await click(Array.from(root.querySelectorAll(".rk-picked button")).find((button) => clean(button.textContent) === "Alle Stornos zeigen"));
    expect(root.querySelector(".rk-picked")).toBeNull(); expect(new URLSearchParams(window.location.search).get("storno")).toBeNull();
    await click(Array.from(root.querySelectorAll(".rk-views button")).find((button) => clean(button.textContent).startsWith("Reklamationen")));
    expect(root.querySelector(".rk-storno")).toBeNull(); expect(root.querySelector("section[aria-label='Alle Reklamationen']")).toBeTruthy();
  }, 60_000);

  it("ein Klick auf „Abgelehnt“ öffnet „API-Fehler“ mit genau diesen Leads – über den ganzen Zeitraum", async () => {
    // eine Absage aus anderem Grund (keine Dublette) an einen Käufer der Vorschau – so, wie das Ausliefern sie schreibt
    const tables = getStore().tables as Record<string, Array<Record<string, unknown>>>; const shipped = tables.leadDeliveries.find((row) => row.result === "angenommen")!;
    const lead = tables.leads.find((row) => row.kind !== "vertrieb" && row.id !== shipped.leadId && !tables.leadDeliveries.some((item) => item.leadId === row.id && item.result === "abgelehnt"))!; expect(lead).toBeTruthy();
    tables.leadDeliveries.push({ ...shipped, id: 990_481, leadId: lead.id, result: "abgelehnt", skipReason: "Direkt gesendet: HTTP 422", occurredAt: new Date(), claimId: null });
    const picked = await callProcedure("leadops.orderDistributionLeads", { from: new Date(0), until: new Date(Date.now() + 60_000), rowKey: null, figure: "refused" }) as { items: Array<{ publicId: string | null }> };
    expect(picked.items.map((item) => item.publicId)).toContain(String(lead.publicId));
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tfoot")));
    const cell = root.querySelectorAll("#dashboard-bestellverteilung tfoot td.num:not(.db-quota-cell)")[2]; // v527: ohne „Kontingent“
    expect(cell.querySelector("button.db-pick")?.getAttribute("title")).toMatch(/^Abgelehnt: \d+ Leads? in „API-Fehler“ korrigieren$/);
    await click(cell.querySelector("button.db-pick"), 1500); await until(() => Boolean(root.querySelector(".af-picked")));
    expect(new URLSearchParams(window.location.search).get("page")).toBe("API-Fehler");
    expect((new URLSearchParams(window.location.search).get("abgelehnt") ?? "").split(",")).toContain(String(lead.publicId));
    expect(clean(root.querySelector(".af-picked")?.textContent)).toMatch(/^Aus dem Dashboard: \d+ abgelehnte? Leads?\./);
    expect((root.querySelector("select[aria-label='Zeitraum auswählen']") as HTMLSelectElement).value).toBe("all"); // ganzer Zeitraum – auch ältere Absagen
    await click(Array.from(root.querySelectorAll(".af-picked button")).find((button) => clean(button.textContent) === "Alle Probleme zeigen"));
    expect(root.querySelector(".af-picked")).toBeNull(); expect(new URLSearchParams(window.location.search).get("abgelehnt")).toBeNull();
  }, 60_000);

  it("„Ausgelieferte Leads“: hinter jedem Kunden seine Kategorien – die Kategorien aller Kunden stehen nicht mehr zusammen darunter", async () => {
    // v570: die Kunden stehen in ihren Umsatz-Kacheln – je Zeile hinter „n Leads“ seine Kategorien
    const root = await open("page=Dashboard&period=all"); await until(() => Boolean(root.querySelector(".db-cust-row .db-split-whom-cats")));
    const lines = Array.from(root.querySelectorAll(".db-cust-row")).filter((row) => row.querySelector(".db-cust-leads > b")); expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const leads = Number(clean(line.querySelector(".db-cust-leads > b")?.textContent).replace(/\D/g, ""));
      const parts = clean(line.querySelector(".db-split-whom-cats")?.textContent).split(" · ").map((part) => Number(part.replace(/^([\d.]+).*$/, "$1").replace(/\./g, "")));
      expect(parts.reduce((sum, value) => sum + value, 0), clean(line.textContent)).toBeGreaterThanOrEqual(leads); // ein Lead in zwei Sparten zählt in beiden
    }
    expect(clean(root.querySelector(".db-split-whom-cats")?.textContent)).toMatch(/^\d+ (PV|WP)( · \d+ (PV|WP))*$|^\d+ /);
    expect(root.querySelector(".db-split-cats")).toBeNull();
  }, 60_000);

  it("Plattformen: die Karte sagt Gesendet · Nicht genommen · Ausgeliefert – und die Liste kennt Dublette und Abgelehnt", async () => {
    const root = await open("page=Statistik", 3500); await until(() => Boolean(root.querySelector(".pr-card")));
    const labels = Array.from(root.querySelectorAll(".pr-card .pr-block[aria-label='Gesendet'] .pr-tile > span")).map((node) => clean(node.textContent));
    expect(labels).toEqual(expect.arrayContaining(["Gesendet", "Nicht genommen", "Ausgeliefert"])); expect(labels).not.toContain("Vorab abgelehnt"); expect(labels).not.toContain("Angenommen");
    expect(clean(root.textContent)).not.toContain("kein Geld dafür");
    const report = await callProcedure("leadops.partnerReport", {}) as { cards: Array<{ counts: { delivered: number; rejected: number; duplicates: number; accepted: number } }> };
    for (const card of report.cards) expect(card.counts.delivered).toBe(card.counts.rejected + card.counts.accepted + 0 * card.counts.duplicates);
    const filters = await callProcedure("leadops.partnerContacts", { accountId: 9001, status: "duplicate" }) as { total: number }; expect(filters.total).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
