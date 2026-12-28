import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, resetStore } from "../backend";
import { groupOrderRows, type OrderGroupRow } from "../../../../shared/order-groups";

/**
 * Version 569 – Bild vom 28.12., 15:54: „Mach diese Ansicht einfacher, übersichtlicher, simpler auf mobiler Ansicht – das ist zu anstrengend zum Lesen“;
 * Bild vom 28.12., 17:02: je Kunde ein eigener Kasten statt der Trennlinie am Rechner; unten im Handy-Menü „Qualitätskontrolle“.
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
const withShare = (part: number, whole: number) => part ? `${de(part)} · ${pct(part, whole)}` : "0";
/** Karten unter dem Kopf eines Kunden – bis zum nächsten Kunden */
const rowsAfter = (head: Element) => { const out: HTMLElement[] = []; for (let node = head.nextElementSibling; node && !node.classList.contains("order-group-head") && node.classList.contains("order-card"); node = node.nextElementSibling) out.push(node as HTMLElement); return out; };

describe("Version 569 – Auslieferungsverteilung leichter lesen", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); window.matchMedia = realMatchMedia; vi.restoreAllMocks(); resetStore(); });

  it("Handy: je Kunde eine Karte – große Zahl, drei Kästchen, Umsatz; die Auslieferungen erst nach einem Tipp, alle Zahlen unter „Alle Zahlen“", async () => {
    const data = await callProcedure("leadops.orderDeliveryStatistics", { from: new Date(0), until: new Date() }) as { totals: Record<string, number>; rows: OrderGroupRow[] };
    const groups = groupOrderRows(data.rows);
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .order-card-total")));
    // „Gesamt“: oben die drei Kästchen, alle Zahlen zugeklappt darunter
    const total = root.querySelector<HTMLElement>("#dashboard-bestellverteilung .order-card-total")!;
    expect(Array.from(total.querySelectorAll(".oc-chip small")).map((node) => clean(node.textContent))).toEqual(["Dubletten", "Abgelehnt", "Storno"]);
    const more = total.querySelector<HTMLDetailsElement>("details.oc-more")!; expect(more).toBeTruthy(); expect(more.open).toBe(false);
    expect(clean(more.querySelector("summary")?.textContent)).toBe("Alle Zahlen"); expect(more.querySelector(".order-card-meta")).toBeTruthy();

    // alle Kunden zeigen (am Handy stehen zuerst nur drei)
    const showAll = root.querySelector<HTMLButtonElement>("#dashboard-bestellverteilung .order-cards-more button"); if (showAll) { await act(async () => { fireEvent.click(showAll); }); await settle(100); }
    const heads = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung .order-cards .order-group-head.oc-group")); expect(heads.length).toBeGreaterThan(0);
    let several: HTMLElement | null = null; let single: HTMLElement | null = null;
    for (const head of heads) {
      const name = clean(head.querySelector(".db-customer strong")?.textContent); const group = groups.find((item) => item.buyerName === name); if (!group) continue;
      expect(clean(head.querySelector(".order-card-count b")?.textContent)).toBe(de(group!.totals.accepted));
      const sent = group!.totals.accepted + group!.totals.rejected; const dups = Math.min(group!.totals.rejected, group!.totals.duplicates ?? 0);
      const chip = (label: string) => { const node = Array.from(head.querySelectorAll(".oc-chip")).find((item) => clean(item.querySelector("small")?.textContent) === label); const share = clean(node?.querySelector("em")?.textContent); return share ? `${clean(node?.querySelector("b")?.textContent)} · ${share}` : clean(node?.querySelector("b")?.textContent); };
      expect(chip("Dubletten")).toBe(withShare(dups, sent)); expect(chip("Abgelehnt")).toBe(withShare(Math.max(0, group!.totals.rejected - dups), sent));
      expect(head.querySelector(".oc-cash")).toBeTruthy(); expect(clean(head.querySelector(".oc-cash > span")?.textContent)).toBe("Umsatz");
      const toggle = head.querySelector<HTMLButtonElement>(".oc-toggle")!; expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(clean(toggle.textContent)).toBe(group!.rows.length > 1 ? `${de(group!.rows.length)} Auslieferungen anzeigen` : "Details anzeigen");
      // die Karten der einzelnen Auslieferungen hängen darunter – erst versteckt
      const rows = rowsAfter(head); expect(rows).toHaveLength(group!.rows.length); for (const row of rows) expect(row.hidden).toBe(true);
      if (group!.rows.length > 1 && !several) several = head; if (group!.rows.length === 1 && !single) single = head;
    }
    expect(several, "ein Kunde mit mehreren Auslieferungen").toBeTruthy(); // die Vorschau hat (noch) keinen Kunden mit nur einer Auslieferung – der Teil unten läuft nur, wenn es einen gibt

    // mehrere Auslieferungen: Tipp zeigt sie – jede mit Kategorie, eigenen Kästchen und zugeklappten Zahlen; noch ein Tipp blendet sie aus
    await act(async () => { fireEvent.click(several!.querySelector(".oc-toggle")!); }); await settle(50);
    expect(several!.querySelector(".oc-toggle")!.getAttribute("aria-expanded")).toBe("true"); expect(clean(several!.querySelector(".oc-toggle")!.textContent)).toBe("Auslieferungen ausblenden");
    for (const row of rowsAfter(several!)) {
      expect(row.hidden).toBe(false); expect(row.querySelector(".order-card-cat .dash-pill")).toBeTruthy(); expect(row.querySelectorAll(".oc-chip")).toHaveLength(3);
      expect(row.querySelector<HTMLDetailsElement>("details.oc-more")!.open).toBe(false); expect(row.querySelector(".order-card-meta")).toBeTruthy();
    }
    await act(async () => { fireEvent.click(several!.querySelector(".oc-toggle")!); }); await settle(50);
    for (const row of rowsAfter(several!)) expect(row.hidden).toBe(true);
    // eine Auslieferung: „Details anzeigen“ öffnet ihre Karte gleich mit allen Zahlen (die Kästchen stehen schon beim Kunden)
    if (single) {
      await act(async () => { fireEvent.click(single!.querySelector(".oc-toggle")!); }); await settle(50);
      const only = rowsAfter(single!)[0]; expect(only.hidden).toBe(false); expect(only.querySelector(".oc-chips")).toBeNull();
      expect(only.querySelector<HTMLDetailsElement>("details.oc-more")!.open).toBe(true); expect(clean(single!.querySelector(".oc-toggle")!.textContent)).toBe("Details ausblenden");
    }
  }, 60_000);

  it("Handy: ein Tipp auf die große Zahl eines Kunden zeigt seine Leads – wie bisher; „Abgelehnt“ führt wie am Rechner zu „API-Fehler“", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .oc-group .order-card-count .db-pick")));
    const refused = Array.from(root.querySelectorAll<HTMLElement>("#dashboard-bestellverteilung .order-cards .oc-group .oc-chip")).find((chip) => clean(chip.querySelector("small")?.textContent) === "Abgelehnt" && chip.querySelector(".db-pick"));
    expect(refused, "ein Kunde mit Abgelehnten").toBeTruthy(); expect(refused!.querySelector(".db-pick")!.getAttribute("aria-label")).toContain("API-Fehler");
    const button = root.querySelector<HTMLButtonElement>("#dashboard-bestellverteilung .order-cards .oc-group .order-card-count .db-pick")!; expect(button).toBeTruthy();
    const amount = Number(/(\d+) Leads?/.exec(button.getAttribute("aria-label") ?? "")?.[1] ?? 0); expect(amount).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(button); }); await until(() => document.querySelectorAll(".db-pick-dialog .db-pick-list li").length > 0);
    expect(document.querySelectorAll(".db-pick-dialog .db-pick-list li").length).toBeGreaterThan(0);
  }, 60_000);

  it("Handy: das Kontingent steht als Balken mit „x von y“ – der Balken sagt, wie weit es ist", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung .order-cards .oc-quota")));
    const quota = root.querySelector<HTMLElement>("#dashboard-bestellverteilung .order-cards .oc-quota")!; expect(quota).toBeTruthy();
    const match = /Kontingent ([\d.]+) von ([\d.]+)/.exec(clean(quota.querySelector(".oc-quota-text")?.textContent)); expect(match, clean(quota.textContent)).toBeTruthy();
    const accepted = Number(match![1].replace(/\./g, "")); const amount = Number(match![2].replace(/\./g, ""));
    const bar = quota.querySelector<HTMLElement>('[role="progressbar"]')!; expect(Number(bar.getAttribute("aria-valuenow"))).toBe(amount ? Math.min(100, Math.round((accepted / amount) * 100)) : 0);
    expect(clean(quota.querySelector("small")?.textContent)).toMatch(/^(noch [\d.]+|[\d.]+ mehr|erfüllt)/);
  }, 60_000);

  it("Rechner: jeder Kunde bleibt ein eigener Abschnitt der Tabelle – die Kästen kommen aus der Gestaltung", async () => {
    window.history.replaceState(null, "", "/?page=Dashboard&period=all"); const { container: root } = renderApp();
    await until(() => root.querySelectorAll("#dashboard-bestellverteilung table.db-orders.is-grouped tbody.db-group").length > 1);
    const bodies = Array.from(root.querySelectorAll("#dashboard-bestellverteilung table.db-orders.is-grouped tbody.db-group"));
    for (const body of bodies) expect(body.getAttribute("aria-label")).toMatch(/^Kunde: /);
    expect(root.querySelector("#dashboard-bestellverteilung table.db-orders.is-grouped tfoot")).toBeTruthy();
  }, 60_000);

  it("Handy-Menü unten: „Qualitätskontrolle“ (in zwei Zeilen) statt „Gespräche“", async () => {
    phone(); window.history.replaceState(null, "", "/?page=Dashboard"); const { container: root } = renderApp();
    await until(() => Boolean(root.querySelector(".mobile-tabbar") ?? document.querySelector(".mobile-tabbar")));
    const bar = root.querySelector(".mobile-tabbar") ?? document.querySelector(".mobile-tabbar"); expect(bar).toBeTruthy();
    const raw = Array.from(bar!.querySelectorAll("button span")).map((node) => node.textContent ?? "");
    expect(raw).toContain("Qualitäts\u00adkontrolle"); expect(raw.map((text) => text.replace(/\u00ad/g, ""))).not.toContain("Gespräche");
  }, 30_000);
});
