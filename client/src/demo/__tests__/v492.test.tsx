import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 492 – Wünsche vom 11.12.:
 * „Dass man hier auch die Verträge wieder löschen kann oder archivieren“ → Archiv-Reiter, Löschen bei jedem Vertrag (Rückfrage, „Rückgängig“, 30 Tage zurückholbar).
 * „Schreib einfach Lieferant und Auslieferung, mach das mal getrennt voneinander und die Lead-Kategorien neben den Zahlen … trotzdem noch diese Unterteilung“
 * → Auslieferungsverteilung mit vier Textspalten. Alle Namen und Angaben sind erfundene der Vorschau.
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
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const contracts = () => (getStore().tables as unknown as Record<string, Row[]>).contracts;
const byNumber = (suffix: string) => contracts().find((row) => String(row.number).endsWith(suffix))!;
const confirmBox = () => document.querySelector<HTMLElement>(".app-confirm");
const toastWith = (text: string) => Array.from(document.querySelectorAll<HTMLElement>("[data-sonner-toast]")).find((node) => clean(node.textContent).includes(text));
const tab = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".vt-toolbar .dashboard-segments button")).find((node) => clean(node.textContent).startsWith(label));
const countOf = (root: ParentNode, label: string) => Number(clean(tab(root, label)?.querySelector(".count")?.textContent));
const rowOf = (root: ParentNode, id: number) => root.querySelector<HTMLElement>(`.vt-list .vt-row[data-contract="${id}"]`);

describe("Version 492 – Verträge archivieren und löschen, Auslieferungsverteilung getrennt", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".app-confirm-backdrop").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("v492.1 Archivieren (mit Rückgängig), Reiter „Archiv“, Löschen eines unterschriebenen Vertrags mit Rückfrage und Zurückholen unter „Gelöscht“", async () => {
    const signed = byNumber("-0001"); const draft = byNumber("-0003"); expect(signed.status).toBe("unterschrieben"); expect(draft.status).toBe("entwurf");
    const root = await open("page=Verträge", 1800); await until(() => Boolean(rowOf(root, signed.id)));
    expect(countOf(root, "Alle")).toBe(3); expect(countOf(root, "Archiv")).toBe(0);
    // jede Zeile hat Archivieren und Löschen – auch der unterschriebene Vertrag (bis v491 ohne Löschen)
    for (const row of Array.from(root.querySelectorAll(".vt-list .vt-row"))) { expect(row.querySelector('button[aria-label="Archivieren"]')).toBeTruthy(); expect(row.querySelector('button[aria-label="Löschen"]')).toBeTruthy(); }
    // Archivieren: raus aus der Liste und aus der Übersicht oben – „Rückgängig“ in der Meldung holt ihn zurück
    await click(rowOf(root, signed.id)!.querySelector(".vt-archive"), 900);
    expect(rowOf(root, signed.id)).toBeNull(); expect(countOf(root, "Alle")).toBe(2); expect(countOf(root, "Archiv")).toBe(1);
    expect(clean(root.querySelector(".vt-head-actions .dashboard-segments button .count")?.textContent)).toBe("2");
    const archivedToast = () => toastWith("archiviert – liegt jetzt unter „Archiv“");
    await until(() => Boolean(archivedToast()?.querySelector("button"))); await click(Array.from(archivedToast()!.querySelectorAll("button")).find((node) => clean(node.textContent) === "Rückgängig"), 900);
    await until(() => Boolean(rowOf(root, signed.id))); expect(rowOf(root, signed.id)).toBeTruthy(); expect(countOf(root, "Archiv")).toBe(0);
    // noch einmal archivieren und im Reiter „Archiv“ ansehen: dort „Zurückholen“ statt Archivieren
    await click(rowOf(root, signed.id)!.querySelector(".vt-archive"), 900);
    await click(tab(root, "Archiv"), 600);
    const archived = rowOf(root, signed.id)!; expect(archived).toBeTruthy(); expect(archived.className).toContain("is-archived");
    expect(clean(archived.querySelector(".vt-unarchive")?.textContent)).toBe("Zurückholen"); expect(archived.querySelector(".vt-archive")).toBeNull();
    expect((await call("leadops.getContract", { id: signed.id })).events.map((event: Row) => event.kind).slice(-3)).toEqual(["archiviert", "zurueckgeholt", "archiviert"]);
    // Löschen fragt vorher – beim unterschriebenen Vertrag mit dem Hinweis auf den Nachweis und „Trotzdem löschen“
    await click(archived.querySelector(".vt-delete"), 400);
    expect(clean(confirmBox()?.textContent)).toContain("Er ist unterschrieben – mit ihm verschwindet der Nachweis der Unterschrift"); expect(clean(confirmBox()?.textContent)).toContain("30 Tage lang kannst du ihn unter „Archiv“ zurückholen");
    expect(clean(confirmBox()?.querySelector(".app-confirm-ok")?.textContent)).toBe("Trotzdem löschen");
    await click(confirmBox()!.querySelector(".app-confirm-ok"), 900);
    expect(rowOf(root, signed.id)).toBeNull(); await until(() => Boolean(toastWith("gelöscht.")));
    // unter „Archiv“ → „Gelöscht – noch zurückholbar“ (offen, weil das Archiv jetzt leer ist)
    const fold = root.querySelector<HTMLDetailsElement>(".vt-deleted")!; expect(fold).toBeTruthy(); expect(fold.open).toBe(true);
    expect(clean(fold.querySelector("summary")?.textContent)).toBe("Gelöscht – noch zurückholbar 1");
    const gone = fold.querySelector(`.vt-deleted-row[data-contract="${signed.id}"]`)!; expect(clean(gone.textContent)).toContain("endgültig weg am"); expect(clean(gone.textContent)).toContain("Unterschrieben");
    await expect(call("leadops.getContract", { id: signed.id })).rejects.toThrow(/nicht gefunden/);
    await click(gone.querySelector(".vt-restore"), 900);
    await until(() => Boolean(rowOf(root, signed.id))); expect(rowOf(root, signed.id)?.className).toContain("is-archived"); // zurück an seinen Platz – im Archiv
    expect(root.querySelector(".vt-deleted")).toBeNull();
    expect((await call("leadops.getContract", { id: signed.id })).events.map((event: Row) => event.kind).slice(-2)).toEqual(["geloescht", "wiederhergestellt"]);
    // Entwurf löschen: kurze Rückfrage, „Rückgängig“ in der Meldung holt ihn zurück
    await click(tab(root, "Alle"), 500);
    await click(rowOf(root, draft.id)!.querySelector(".vt-delete"), 400);
    expect(clean(confirmBox()?.textContent)).toContain(`(${draft.number}) löschen? 30 Tage lang`); expect(clean(confirmBox()?.querySelector(".app-confirm-ok")?.textContent)).toBe("Löschen");
    await click(confirmBox()!.querySelector(".app-confirm-ok"), 900); expect(rowOf(root, draft.id)).toBeNull();
    const deletedToast = () => toastWith(`${draft.number} gelöscht.`); await until(() => Boolean(deletedToast()?.querySelector("button")));
    await click(Array.from(deletedToast()!.querySelectorAll("button")).find((node) => clean(node.textContent) === "Rückgängig"), 900);
    await until(() => Boolean(rowOf(root, draft.id))); expect(rowOf(root, draft.id)).toBeTruthy();
  }, 90_000);

  it("v492.2 in der Ansicht eines Vertrags: Archivieren und Löschen oben; ein gelöschter Vertrag sagt es klar – nach 30 Tagen ist er endgültig weg", async () => {
    const viewed = byNumber("-0002"); expect(viewed.status).toBe("angesehen");
    const root = await open(`page=Verträge&vertrag=${viewed.id}`, 2200); await until(() => Boolean(root.querySelector(".vt-detail .cd-actions")));
    const actions = root.querySelector(".vt-detail .cd-actions")!; expect(clean(actions.querySelector(".vt-archive")?.textContent)).toBe("Archivieren"); expect(clean(actions.querySelector(".vt-delete")?.textContent)).toBe("Löschen");
    await click(actions.querySelector(".vt-archive"), 1200);
    await until(() => Boolean(root.querySelector(".vt-list"))); expect(rowOf(root, viewed.id)).toBeNull(); // zurück in der Liste, dort steht er nicht mehr
    expect(contracts().find((row) => row.id === viewed.id)?.archivedAt).toBeTruthy();
    // aus dem Archiv öffnen: Schild „Archiviert“ und „Zurückholen“
    await click(tab(root, "Archiv"), 500); await click(rowOf(root, viewed.id)!.querySelector(".vt-row-main"), 1200);
    await until(() => Boolean(root.querySelector(".vt-detail .cd-actions")));
    expect(clean(root.querySelector(".vt-detail-meta .vt-pill.is-archiv")?.textContent)).toBe("Archiviert"); expect(clean(root.querySelector(".vt-detail .cd-actions .vt-unarchive")?.textContent)).toBe("Zurückholen");
    // Löschen aus der Ansicht: Rückfrage nennt den Kunden-Link, danach zurück zur Liste
    await click(root.querySelector(".vt-detail .cd-actions .vt-delete"), 400);
    expect(clean(confirmBox()?.textContent)).toContain("Er liegt gerade beim Kunden – der Link funktioniert danach nicht mehr.");
    await click(confirmBox()!.querySelector(".app-confirm-ok"), 1200); await until(() => Boolean(root.querySelector(".vt-list, .vt-empty")));
    expect(contracts().find((row) => row.id === viewed.id)?.deletedAt).toBeTruthy();
    cleanup();
    // der Link aus einer alten Meldung (…&vertrag=ID) führt zu einem klaren Satz statt „Wird geladen“
    const again = await open(`page=Verträge&vertrag=${viewed.id}`, 2200); await until(() => Boolean(again.querySelector(".vt-gone")));
    expect(clean(again.querySelector(".vt-gone")?.textContent)).toContain("Diesen Vertrag gibt es nicht mehr – er wurde gelöscht.");
    // nach 30 Tagen: nicht mehr in der Liste, Zurückholen geht nicht mehr
    const row = contracts().find((item) => item.id === viewed.id)!; row.deletedAt = new Date(Date.now() - 31 * 86_400_000);
    expect((await call("leadops.listContracts")).some((item: Row) => item.id === viewed.id)).toBe(false);
    await expect(call("leadops.restoreContract", { id: viewed.id })).rejects.toThrow(/endgültig gelöscht/);
  }, 90_000);

  it("v492.3 Auslieferungsverteilung: Lieferant, Auslieferung und Lead-Kategorie je eine Spalte, die Kategorie vor den Zahlen – links bleibt die Linie der Zeilen", async () => {
    const root = await open("page=Dashboard&period=all", 3200); await until(() => Boolean(root.querySelector("#dashboard-bestellverteilung tbody.db-group")));
    const section = root.querySelector("#dashboard-bestellverteilung")!;
    const top = Array.from(section.querySelectorAll("thead tr.db-head-groups th")).map((th) => clean(th.textContent));
    expect(top).toEqual(["Kunde", "Lieferant", "Auslieferung", "Lead-Kategorie", "Beim Käufer angekommen", "Nicht genommen", "Rückmeldung und Geld", "Kontingent" /* v527; v584: ganz rechts */]);
    const group = Array.from(section.querySelectorAll("tbody.db-group")).find((body) => !body.classList.contains("is-single"))!; expect(group).toBeTruthy();
    const head = group.querySelector("tr.db-group-head")!; expect(head.querySelector("td")?.getAttribute("colspan")).toBe("4"); // der Kunde über alle vier Textspalten, darunter die Summe
    const rows = Array.from(group.querySelectorAll("tr.db-group-row")); expect(rows.length).toBeGreaterThan(1);
    for (const tr of rows) {
      const tds = tr.querySelectorAll("td");
      expect(tds[0].className).toBe("db-tree"); expect(clean(tds[0].textContent)).toBe(""); // links nur die Linie – die Unterteilung bleibt
      expect(tds[1].className).toBe("db-col-supplier"); expect(clean(tds[1].querySelector(".db-supply-name")?.textContent)).not.toBe("");
      expect(tds[2].className).toBe("db-col-order"); expect(clean(tds[2].querySelector(".db-order-name")?.textContent)).not.toBe(""); expect(tds[2].querySelector(".db-supply-name")).toBeNull(); // nebeneinander, nicht untereinander
      expect(tds[3].className).toBe("db-col-cat"); expect(tds[3].querySelector(".db-cat .dash-pill.cat-strong")).toBeTruthy();
      expect(tds[4].className).toContain("num"); // gleich danach die Zahlen
      expect(tr.querySelectorAll(".dash-pill")).toHaveLength(1);
    }
    expect(section.querySelector("tfoot th")?.getAttribute("colspan")).toBe("4");
    // Kunde mit nur einer Zeile: Name links, Kategorie ebenfalls vor den Zahlen
    const single = section.querySelector("tbody.db-group.is-single tr.db-group-only");
    if (single) { const tds = single.querySelectorAll("td"); expect(tds[0].querySelector(".dash-pill")).toBeNull(); expect(tds[3].querySelector(".db-cat .dash-pill")).toBeTruthy(); }
  }, 60_000);
});
