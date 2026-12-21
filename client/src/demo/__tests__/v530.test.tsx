import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 530 – Wunsch vom 21.12., 16:59 (Bild der Karten auf dem Handy): „Ich will außerdem, dass man beim Dashboard bei der mobilen Version auch bei den
 * Dubletten abgelehnt, dass man da auch die prozentuale Anzahl hat, was da abgeht, wie beim Dashboard am PC beziehungsweise am Desktop.“
 * Dazu: der Wert „Kontingent“ war auf dem Handy abgeschnitten („… von 25 · no…“) – er bricht jetzt um.
 * Wunsch vom 21.12., 17:55: „ich kann bei den Firmenkunden kein Kontingent eintragen – wenn ich auf eintragen klicke, komm ich zu den Plattformen,
 * korrigier das“: „eintragen“ öffnet bei jedem Kunden das Fenster gleich in der Tabelle, auch bei Plattformen.
 * Alle Namen und Zahlen sind die erfundenen der Vorschau.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const realMatchMedia = window.matchMedia;
const phone = () => { window.matchMedia = ((query: string) => ({ matches: /max-width/.test(query) && !/reduce/.test(query), media: query, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as unknown as typeof window.matchMedia; };
const de = (value: number) => value.toLocaleString("de-DE");
const pct = (part: number, whole: number) => `${((part / whole) * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const withShare = (part: number, whole: number) => part ? `${de(part)} · ${pct(part, whole)}` : de(part);
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
/** Die Werte einer Karte als Paare: Bezeichnung → Wert (wie sie auf dem Handy stehen). */
const factsOf = (card: Element) => { const meta = card.querySelector(".order-card-meta"); const out = new Map<string, Element>(); if (!meta) return out; const items = Array.from(meta.children); for (let index = 0; index + 1 < items.length; index += 2) out.set(clean(items[index].textContent), items[index + 1]); return out; };

describe("Version 530 – Dashboard auf dem Handy: Anteile bei Dublette und Abgelehnt, „Kontingent“ ganz lesbar", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); });

  it("„Gesamt“ und jeder Kunde: hinter Dublette und Abgelehnt steht der Anteil an allem, was an den Kunden ging – wie am Rechner", async () => {
    const totals = (await call("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() })).totals as Record<string, number>;
    const sent = totals.accepted + totals.rejected; const refused = totals.rejected - totals.duplicates;
    expect(totals.duplicates + refused, "die Vorschau hat Dubletten oder Abgelehnte").toBeGreaterThan(0);
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .order-card-total")));
    const total = factsOf(root.querySelector("#dashboard-bestellverteilung .order-card-total")!);
    expect(clean(total.get("Nicht genommen: Dublette")?.textContent)).toBe(withShare(totals.duplicates, sent));
    expect(clean(total.get("Nicht genommen: Abgelehnt")?.textContent)).toBe(withShare(refused, sent));
    // Storno wie bisher: Anteil an den ausgelieferten Leads
    expect(clean(total.get("Storno")?.textContent)).toBe(totals.cancelled ? `${de(totals.cancelled)} · ${pct(totals.cancelled, totals.accepted)}` : "0");
    // jeder Kunde: Zahl und Anteil („0“ ohne Anteil); ein Tipp auf die Zahl bleibt möglich
    const cards = Array.from(root.querySelectorAll("#dashboard-bestellverteilung .order-cards li.order-card:not(.order-card-total)")); expect(cards.length).toBeGreaterThan(0);
    let withPercent = 0;
    for (const card of cards) for (const label of ["Nicht genommen: Dublette", "Nicht genommen: Abgelehnt"]) {
      const value = clean(factsOf(card).get(label)?.textContent); expect(value, label).toMatch(/^(0|[\d.]+ · [\d,]+ %)$/);
      if (value !== "0") { withPercent += 1; expect(factsOf(card).get(label)!.querySelector(".db-pick"), "die Zahl bleibt anklickbar").toBeTruthy(); }
    }
    expect(withPercent, "mindestens ein Kunde mit Anteil").toBeGreaterThan(0);
  }, 60_000);

  it("„Kontingent“ bricht auf dem Handy um statt abgeschnitten zu werden (seit 18:35 alle Werte der Karte – über die Gestaltung)", async () => {
    const report = await call("leadops.partnerReport", {}); const nordlicht = report.cards.find((card: any) => card.title === "Nordlicht Energie");
    await call("leadops.setPartnerQuota", { accountId: nordlicht.account.id, quotas: [{ amount: 30, period: "week", categoryIds: [1] }] });
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Array.from(root.querySelectorAll("#dashboard-bestellverteilung .order-cards li.order-card")).some((card) => factsOf(card).has("Kontingent")));
    const card = Array.from(root.querySelectorAll("#dashboard-bestellverteilung .order-cards li.order-card")).find((item) => factsOf(item).has("Kontingent"))!; expect(card).toBeTruthy();
    const value = factsOf(card).get("Kontingent")!;
    expect(value.classList.contains("is-wrap")).toBe(true);
    expect(clean(value.textContent)).toMatch(/^\d+ von \d+ · (noch \d+|erfüllt|\d+ mehr)$/);
  }, 60_000);

  it("„eintragen“ bei einer Plattform öffnet das Fenster gleich in der Tabelle – gespeichert auf ihrer Karte unter „Plattformen“", async () => {
    // Aroundhome (Karte „Aroundhome (Account 1)“) ohne Kontingent
    await call("leadops.setPartnerQuota", { accountId: 9001, quotas: [] });
    const apiBefore = ((getStore().tables as unknown as Record<string, Array<Record<string, any>>>).partnerAccounts ?? []).filter((item) => item.provider === "api").length;
    const targets = await call("leadops.firmQuotas"); const platform = (targets.platforms as Array<{ key: string; name: string; names: string[]; accountId: number | null; kind?: string; title?: string | null }>).find((item) => item.accountId === 9001)!;
    expect(platform, "Aroundhome mit seiner Karte").toBeTruthy(); expect(platform.kind).toBe("plattform"); expect(platform.title).toBe("Aroundhome (Account 1)");
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group .db-quota-add")));
    const groups = Array.from(root.querySelectorAll("#dashboard-bestellverteilung tbody.db-group"));
    const nameOf = (group: Element) => (group.getAttribute("aria-label") ?? "").replace(/^Kunde: /, "");
    const group = groups.find((item) => platform.names.includes(nameOf(item).toLowerCase().replace(/\s+/g, " ").trim()))!; expect(group, "Aroundhome in der Tabelle").toBeTruthy();
    const button = group.querySelector(".db-quota-add")!; expect(button).toBeTruthy();
    expect(button.getAttribute("title")).toBe("Kein Kontingent – klicken und gleich hier eintragen (steht dann auch auf der Karte unter „Plattformen“).");
    await act(async () => { fireEvent.click(button); }); await settle(900);
    const dialog = () => document.body.querySelector(".fq-dialog");
    expect(dialog(), "das Fenster ist offen").toBeTruthy(); expect(new URLSearchParams(window.location.search).get("page")).toBe("Dashboard"); // kein Sprung zu „Plattformen“
    expect(clean(dialog()!.querySelector("h2")?.textContent)).toBe(platform.name);
    expect(clean(dialog()!.querySelector(".fq-platform")?.textContent)).toBe("Das ist dasselbe Kontingent wie auf der Karte „Aroundhome (Account 1)“ unter „Plattformen“ – ändern geht hier und dort.");
    await act(async () => { fireEvent.change(dialog()!.querySelector(".pr-quota-input")!, { target: { value: "40" } }); }); await settle(200);
    await act(async () => { fireEvent.submit(dialog()!.querySelector("form.pr-quota")!); }); await settle(1200);
    // auf der Karte gespeichert – kein neues Konto
    const after = await call("leadops.dashboardQuotas"); const saved = (after.items as Array<{ accountId: number; quotas: Array<{ amount: number; period: string; categoryIds: number[] | null }> }>).find((item) => item.accountId === 9001)!;
    expect(saved, "Kontingent auf der Karte 9001").toBeTruthy(); expect(saved.quotas.map((item) => [item.amount, item.period, item.categoryIds])).toEqual([[40, "week", null]]);
    expect(((getStore().tables as unknown as Record<string, Array<Record<string, any>>>).partnerAccounts ?? []).filter((item) => item.provider === "api").length).toBe(apiBefore);
    await act(async () => { fireEvent.keyDown(window, { key: "Escape" }); }); await settle(400); expect(dialog()).toBeNull();
    // in der Tabelle steht danach das Kontingent statt „eintragen“
    const label = group.getAttribute("aria-label");
    await until(() => !root.querySelector(`tbody.db-group[aria-label="${label}"] .db-quota-add`));
    expect(root.querySelector(`tbody.db-group[aria-label="${label}"] .db-quota-add`)).toBeNull();
    expect(clean(root.querySelector(`tbody.db-group[aria-label="${label}"] .db-quota-cell`)?.textContent)).toMatch(/^\d+ von 40/);
  }, 60_000);

  it("ein Kunde, den das Fenster (noch) nicht kennt: es sagt, was zu tun ist – kein Sprung weg", async () => {
    const { default: FirmQuotaDialog } = await import("../../components/FirmQuotaDialog");
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const client = trpc.createClient({ links: [localDemoLink()] });
    render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><FirmQuotaDialog firmKey="Erfundene Firma Beispiel" categories={[]} onClose={() => {}} /></QueryClientProvider></trpc.Provider>);
    await until(() => !/Wird geladen/.test(clean(document.body.querySelector(".fq-dialog")?.textContent)));
    expect(clean(document.body.querySelector(".fq-dialog h2")?.textContent)).toBe("Erfundene Firma Beispiel");
    expect(clean(document.body.querySelector(".fq-dialog .fq-note")?.textContent)).toBe("Zu „Erfundene Firma Beispiel“ gibt es bei uns kein Konto – nur Auslieferungen unter diesem Namen. Leg den Kunden unter „Kunden“ an, dann lässt sich ein Kontingent eintragen.");
  }, 60_000);
});
