import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { AREA_NOTE } from "@/components/ApiControllingWorkspace";
import { QUOTA_LIST_EXPLAINED } from "@/components/LiveLeads";

/**
 * Version 568 – Wunsch vom 28.12., 15:48: API Controlling – die vier Bereiche „präsenter … als Box, so wie bei Offene Probleme“; Leads – „die Leads, die bei
 * Kontingent voll sind, … als eigene Liste …, damit wir sehen, welche dort noch liegen und später ausgeliefert werden“. Alle Namen sind die erfundenen der Vorschau.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
const until = async (check: () => boolean, max = 15_000) => { const start = Date.now(); while (!check() && Date.now() - start < max) await settle(250); };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];

describe("Version 568 – API Controlling als große Kästen, Leads → „Kontingent voll“", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("API Controlling: vier Kästen mit Zahl, Name und Zeile darunter gleich unter dem Kopf; ein Klick öffnet den Bereich; keine kleinen Reiter mehr im Kopf", async () => {
    window.history.replaceState(null, "", "/?page=API-Fehler");
    const view = mount(); await until(() => view.container.querySelectorAll(".ac-areas .ac-area").length === 4 /* v576: „Tracking“; v581: wieder vier – „Nachlieferung“ */ && Boolean(view.container.querySelector(".af-tiles .af-tile")));
    const areas = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>(".ac-areas .ac-area"));
    expect(areas().map((area) => clean(area.querySelector("span")?.textContent))).toEqual(["API-Fehler", "Nicht ausgeliefert", "Nachlieferung", "Fehlgeschlagene Gespräche"]);
    const notes = areas().map((area) => clean(area.querySelector("small")?.textContent));
    expect([notes[0], notes[1], notes[3]]).toEqual([AREA_NOTE.fehler, AREA_NOTE.nicht_ausgeliefert, AREA_NOTE.gespraeche]);
    expect(notes[2].startsWith(AREA_NOTE.nachlieferung)).toBe(true); // v581: dahinter, wenn es welche gab: „· N in 7 Tagen nachgeliefert“
    expect(areas()[0].getAttribute("aria-selected")).toBe("true"); expect(areas()[0].className).toContain("is-active");
    expect(view.container.querySelector(".ac-tabs")).toBeNull(); expect(view.container.querySelector(".page-intro [role=tab]")).toBeNull();
    // die Kästen stehen zwischen Kopf und dem Rest der Seite, die Kästen „Offene Probleme“ bleiben darunter
    const intro = view.container.querySelector(".ac-intro")!; expect(intro.nextElementSibling?.className).toContain("ac-areas");
    const overview = await callProcedure("leadops.leadsOverview", undefined) as { ready: number };
    await until(() => clean(areas()[1].querySelector(".ac-area-count")?.textContent) === overview.ready.toLocaleString("de-DE"));
    expect(clean(areas()[1].querySelector(".ac-area-count")?.textContent)).toBe(overview.ready.toLocaleString("de-DE"));
    await act(async () => { fireEvent.click(areas()[2]); }); await settle(500);
    expect(window.location.search).toContain("reiter=nachlieferung"); expect(areas()[2].getAttribute("aria-selected")).toBe("true"); expect(areas()[0].getAttribute("aria-selected")).toBe("false");
  }, 60_000);

  it("Leads: Reiter „Kontingent voll“ gleich nach „Freigegeben“ – mit Zahl, nur die wartenden Leads, darüber die Erklärung und der Weg zu API Controlling", async () => {
    await callProcedure("auth.me", undefined);
    const approved = table("leads").filter((row) => row.status === "genehmigt" && row.kind !== "vertrieb").slice(0, 2); expect(approved).toHaveLength(2);
    for (const lead of approved) lead.metadata = { ...(lead.metadata ?? {}), quotaWait: { accountId: -1, buyerUserId: 1, categoryId: lead.categoryId, since: new Date().toISOString(), who: "Beispiel Solar GmbH" } };
    window.history.replaceState(null, "", "/?page=Leads");
    const view = mount(); await until(() => view.container.querySelectorAll(".lt-tabs [role=tab]").length > 5);
    const tabs = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>(".lt-tabs [role=tab]"));
    const names = tabs().map((tab) => clean(tab.textContent).replace(/\s*[\d.]+$/, ""));
    expect(names.slice(0, 4)).toEqual(["Alle", "Neu", "Freigegeben", "Kontingent voll"]);
    const tab = tabs()[3]; await until(() => clean(tab.textContent).endsWith("2"));
    expect(clean(tab.textContent)).toMatch(/^Kontingent voll\s*2$/);
    await act(async () => { fireEvent.click(tab); }); await settle(900);
    await until(() => view.container.querySelectorAll(".lt-row").length === 2);
    const shown = Array.from(view.container.querySelectorAll(".lt-row")).map((row) => clean(row.textContent));
    expect(shown).toHaveLength(2);
    for (const lead of approved) expect(shown.some((text) => text.includes(String(lead.publicId)) || text.includes(String(lead.lastName ?? "—")))).toBe(true);
    const note = view.container.querySelector(".lt-quota-note")!; expect(note).toBeTruthy();
    expect(clean(note.textContent)).toContain(QUOTA_LIST_EXPLAINED);
    expect(note.querySelector("a")?.getAttribute("href")).toBe("/?page=API-Fehler&reiter=nachlieferung&teil=wartet"); // v581
    // dieselbe Liste über die Abfrage
    const list = await callProcedure("leadops.listLeadsPaged", { quotaWaitingOnly: true, pageSize: 25 }) as { rows: Row[]; total: number; counts: Record<string, number> };
    expect(list.total).toBe(2); expect(list.counts.kontingent).toBe(2); expect(list.rows.map((row) => row.publicId).sort()).toEqual(approved.map((lead) => lead.publicId).sort());
  }, 60_000);
});
