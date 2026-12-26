import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { WATTFOX_TEMPLATE } from "../../../../shared/wattfox";
import { WATTFOX_KIND, maskWattfoxAddress, wattfoxStatusKind, wattfoxWebhookAddress } from "../../../../shared/wattfox-webhook";

/**
 * Version 402 – WattFox verbinden, direkt im Reiter „Plattformen“: Solange nichts angekommen ist, steht oben auf der Karte die Anleitung
 * (Adresse mit den Feldern erzeugen und kopieren, Schritte im WattFox-Partnerportal, Felder, Status-Legende). Hat WattFox gemeldet, steht
 * alles im Bereich „Verbindung zu WattFox“ – mit den letzten Rückmeldungen. Alle Namen und Nummern sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2400) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim());
const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim() === text);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const said = (text: string) => (document.body.textContent ?? "").includes(text);
const card = (root: ParentNode, title: string) => Array.from(root.querySelectorAll<HTMLElement>(".pr-card")).find((node) => node.querySelector("h3")?.textContent === title)!;
/** Der Käufer der Vorschau mit eigener Schnittstelle (Nordlicht Energie). */
const buyer = () => { const endpoint = table("deliveryEndpoints")[0]; const membership = table("memberships").find((row) => row.id === endpoint.membershipId)!; return { membershipId: membership.id as number, userId: membership.userId as number, endpointId: endpoint.id as number }; };
const STATS = "page=Statistik&view=Integrationen&period=last_30";
const clipboard = () => { const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }); return writeText; };

describe("Version 402 – WattFox verbinden im Reiter „Plattformen“", () => {
  beforeEach(() => { cleanup(); resetStore(); try { localStorage.removeItem("tanesco.dashboard-categories"); localStorage.removeItem("tanesco.dashboard-period"); } catch { /* egal */ } });
  afterEach(() => { vi.restoreAllMocks(); cleanup(); resetStore(); });

  it("WattFox hat schon gemeldet: Kopf mit der letzten Meldung, „Meldungen von WattFox“ (bis v405 „Verbindung zu WattFox“) mit der Liste, „Weitere anzeigen“, Adresse und Anleitung", async () => {
    const root = await open(STATS); await until(() => Boolean(card(root, "WattFox")?.querySelector(".wf-fold")));
    const node = card(root, "WattFox"); const connection = await call("leadops.wattfoxConnection", { accountId: 9003 });
    expect(connection).toMatchObject({ hasAddress: true, enabled: true, canManage: true }); expect(connection).not.toHaveProperty("unmatched"); expect(connection.total).toBeGreaterThan(10); // v502: nur Meldungen zu Leads von uns
    expect(connection.address).toMatch(/^https:\/\/leads\.tanesco\.example\/api\/partner\/wattfox\/[^?]+\?bestell_id=&status=&provision=&zeitpunkt=&grund=$/);
    expect(node.querySelector(".pr-sync")!.textContent).toMatch(/^WattFox meldet jede Änderung selbst – zuletzt (vor |gerade)/);
    expect(node.querySelector(":scope > .wf-connect")).toBeNull(); // schon verbunden: keine Anleitung oben auf der Karte
    // seit v406 steht der Bereich als letzter zum Aufklappen da (die rohen Meldungen nach den Leads) – mit der Zahl der Meldungen
    const titles = texts(node, ".pr-folds > details > summary span"); expect(titles[0]).toBe("Gesendete Leads"); expect(titles[titles.length - 1]).toBe("Meldungen von WattFox");
    const fold = node.querySelector<HTMLDetailsElement>(".wf-fold")!; expect(fold.querySelector("summary em")!.textContent).toBe(String(connection.total));
    await act(async () => { fold.open = true; fireEvent(fold, new Event("toggle")); }); await settle(300);
    expect(fold.querySelector(".wf-live")!.textContent).toContain(`${connection.total} Meldungen · letzte`); expect(fold.querySelector(":scope > .pr-fold-body > .pr-note")!.textContent).toBe("Jede Meldung von WattFox, die neueste zuerst: um welchen Lead es geht, welchen Stand er bei uns hat und was WattFox geschrieben hat.");
    const rows = () => Array.from(fold.querySelectorAll<HTMLTableRowElement>(".wf-calls tbody tr"));
    expect(rows()).toHaveLength(10); expect(fold.querySelector(".pr-more small")!.textContent).toBe(`10 von ${connection.total} Meldungen angezeigt`);
    // die neueste zuerst – seit v406 vorn der Lead mit Namen (die Nummer klein darunter), dann Bestell-ID, Zeit, Stand bei uns und was WattFox schreibt
    expect(texts(fold, ".wf-calls thead th")).toEqual(["Lead", "Bestell-ID", "Gemeldet am", "Stand", "WattFox schreibt", "Provision"]);
    const first = connection.recent[0]; expect(first.leadName).toBeTruthy(); expect(rows()[0].querySelector("code")!.textContent).toBe(first.order); expect(rows()[0].querySelector(".pr-status")!.textContent).toBe(WATTFOX_KIND[first.kind as keyof typeof WATTFOX_KIND].label);
    expect(rows()[0].querySelector("a")!.getAttribute("href")).toBe(`/?page=Leads&lead=${encodeURIComponent(first.leadPublicId)}`); expect(rows()[0].querySelector("a b")!.textContent).toBe(first.leadName); expect(rows()[0].querySelector("a small")!.textContent).toBe(first.leadPublicId);
    for (const row of rows()) { const status = row.querySelectorAll("td")[4].firstChild!.textContent!; expect(["Offen", "Bestätigt", "Ausgezahlt", "Abgelehnt"]).toContain(status); expect(row.querySelector(".pr-status")!.textContent).toBe(WATTFOX_KIND[wattfoxStatusKind(status)].label); expect(["Offen", "Validiert" /* v559 */, "Ausgezahlt", "Storniert"]).toContain(row.querySelector(".pr-status")!.textContent); }
    await click(button(fold, `Weitere anzeigen (${connection.recent.length - 10})`), 300); expect(rows()).toHaveLength(connection.recent.length); expect(button(fold, `Weitere anzeigen (${connection.recent.length - 10})`)).toBeUndefined();
    // Adresse und Anleitung: gekürzt gezeigt, ganz kopiert; fünf Schritte; sieben Felder; die Legende
    const howto = fold.querySelector<HTMLDetailsElement>(".wf-howto")!; await act(async () => { howto.open = true; fireEvent(howto, new Event("toggle")); }); await settle(200);
    expect(howto.querySelector(".wf-address code")!.textContent).toBe(maskWattfoxAddress(connection.address)); expect(howto.querySelector(".wf-address code")!.textContent).toContain("••••••••");
    expect(texts(howto, ".wf-steps li b")).toEqual(["Adresse kopieren", "Ziel-Konfiguration anlegen", "Werte auswählen", "Regel umstellen oder anlegen", "Prüfen"]);
    // seit v403: die Einträge der Auswahlliste bei WattFox – Name und Code wie im Portal
    expect(texts(howto, ".wf-fields tbody td code")).toEqual(["bestell_id", "status", "provision", "zeitpunkt", "grund"]); expect(texts(howto, ".wf-fields tbody td:nth-child(2) b")).toEqual(["Order ID", "Conversion status", "Commission amount", "Timestamp", "Note"]);
    expect(texts(howto, ".wf-fields tbody .wf-code")).toEqual(["#{ORDER_ID}", "#{CONVERSION_STATUS}", "#{COMM_AMOUNT}", "#{TIME_STAMP}", "#{CONVERSION_NOTE}"]);
    expect(texts(howto, ".wf-legend em")).toEqual(["Offen", "Validiert", "Ausgezahlt", "Storniert"]); // seit v406 dieselben Wörter wie auf der Karte (v559: „validiert“)
    const writeText = clipboard(); await click(button(howto, "Adresse kopieren"), 400); expect(writeText).toHaveBeenCalledWith(connection.address); expect(said("Adresse kopiert – jetzt bei WattFox als Tracking-URL einfügen.")).toBe(true);
  }, 40_000);

  it("Käufer mit WattFox-Schnittstelle, noch ohne Rückmeldung: oben auf der Karte verbinden – „Adresse für WattFox erzeugen“, dann wartet die Karte auf WattFox", async () => {
    const who = buyer(); table("deliveryEndpoints").find((row) => row.id === who.endpointId)!.bodyTemplate = WATTFOX_TEMPLATE; // die Schnittstelle nutzt die Vorlage von WattFox
    const root = await open(STATS); await until(() => root.querySelectorAll(".pr-card").length === 3); // v539: nur Plattformen
    const node = () => Array.from(root.querySelectorAll<HTMLElement>(".pr-card")).find((item) => item.querySelector(".pr-card-head p")?.textContent === "Käufer: Nordlicht Energie")!;
    await until(() => Boolean(node()?.querySelector(":scope > .wf-connect")));
    expect(node().querySelector("h3")!.textContent).toBe("WattFox"); expect(node().querySelector(".pr-sync")!.textContent).toContain("Gleich hier auf der Karte verbinden.");
    const panel = () => node().querySelector<HTMLElement>(":scope > .wf-connect")!;
    expect(panel().querySelector(".wf-head h4")!.textContent).toBe("WattFox verbinden"); expect(panel().querySelector(".wf-address code")).toBeNull(); expect(panel().querySelector(".wf-wait")).toBeNull();
    expect(texts(panel(), ".wf-steps li b")).toEqual(["Adresse erzeugen und kopieren", "Ziel-Konfiguration anlegen", "Werte auswählen", "Regel umstellen oder anlegen", "Prüfen"]);
    expect(node().querySelector(".wf-fold")).toBeNull(); expect(table("partnerAccounts").filter((row) => row.buyerUserId === who.userId)).toHaveLength(0); // ansehen legt nichts an
    await click(button(panel(), "Adresse für WattFox erzeugen"), 1500); await until(() => table("partnerAccounts").some((row) => row.buyerUserId === who.userId && row.provider === "wattfox"));
    const stored = table("partnerAccounts").find((row) => row.buyerUserId === who.userId && row.provider === "wattfox")!; expect(stored).toMatchObject({ reclaimOnCancel: true, enabled: true }); expect(String(stored.trackingToken)).toHaveLength(32);
    expect(said("Adresse für WattFox erzeugt – jetzt kopieren und bei WattFox als Tracking-URL eintragen.")).toBe(true);
    await until(() => Boolean(node()?.querySelector(":scope > .wf-connect .wf-address code")));
    const full = wattfoxWebhookAddress(`https://leads.tanesco.example/api/partner/wattfox/${stored.trackingToken}`);
    expect(panel().querySelector(".wf-address code")!.textContent).toBe(maskWattfoxAddress(full)); expect(panel().querySelector(".wf-address code")!.textContent).not.toContain(String(stored.trackingToken));
    expect(panel().querySelector(".wf-wait")!.textContent).toBe("Wartet auf die erste Meldung von WattFox. Sie kommt, sobald sich bei einer Bestellung etwas ändert."); expect(texts(panel(), ".wf-steps li b")[0]).toBe("Adresse kopieren");
    expect(node().querySelector(".pr-sync")!.textContent).toBe("WattFox hat noch nichts gemeldet. Die Schritte stehen hier auf der Karte.");
    const writeText = clipboard(); await click(button(panel(), "Adresse kopieren"), 400); expect(writeText).toHaveBeenCalledWith(full);
    // ein zweiter Klick beim Käufer erzeugt keine zweite Adresse (je Käufer eine)
    await call("leadops.createWattfoxAccount", { label: "", reclaimOnCancel: true, reclaimReasonId: null, buyerUserId: who.userId }); expect(table("partnerAccounts").filter((row) => row.buyerUserId === who.userId && row.provider === "wattfox")).toHaveLength(1);
  }, 40_000);

  it("beim Käufer: dieselbe Adresse mit den Feldern – gekürzt gezeigt, ganz kopiert, mit dem Weg zu den Plattformen", async () => {
    const who = buyer(); await call("leadops.createWattfoxAccount", { label: "", reclaimOnCancel: true, reclaimReasonId: null, buyerUserId: who.userId });
    const token = String(table("partnerAccounts").find((row) => row.buyerUserId === who.userId && row.provider === "wattfox")!.trackingToken); const full = wattfoxWebhookAddress(`https://leads.tanesco.example/api/partner/wattfox/${token}`);
    const root = await open(`page=Benutzer&member=${who.membershipId}&tab=tools`); await until(() => Boolean(root.querySelector(".bf-url code")));
    expect(root.querySelector(".bf-url > span")!.textContent).toBe("Adresse für WattFox – mit den Feldern"); expect(root.querySelector(".bf-url code")!.textContent).toBe(maskWattfoxAddress(full)); expect(root.querySelector(".bf-url code")!.textContent).not.toContain(token);
    expect(root.querySelector(".bf-url small")!.textContent).toContain("Im WattFox-Partnerportal unter Integrationen → Webhooks als Tracking-URL einer Ziel-Konfiguration eintragen."); expect(root.querySelector(".bf-url small a")!.getAttribute("href")).toBe("/?page=Statistik&view=Integrationen");
    const writeText = clipboard(); await click(button(root.querySelector(".bf-url")!, "Kopieren"), 400); expect(writeText).toHaveBeenCalledWith(full);
  }, 40_000);
});
