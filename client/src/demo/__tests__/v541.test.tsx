import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { berlinDay, share } from "../../../../shared/partner-report";
import { isoWeek, weekDayLabel, weekWindow } from "../../../../shared/partner-week";

/**
 * Version 541 – Wunsch vom 22.12., 09:21: „… bei Plattformen, bei WattFox brauche ich ein Tracking-Feld … aus einem wöchentlichen Meeting … CPL … pro Lead für
 * Photovoltaik oder Wärmepumpe … wie viel Umsatz … die Dublettenquote … automatisch“. Die Vorschau zeigt drei erfundene Meetings.
 */
function renderApp() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
type Card = { account: { id: number; provider: string }; counts: { delivered: number; duplicates?: number } };
const wattfoxId = async () => ((await callProcedure("leadops.partnerReport", {})) as { cards: Card[] }).cards.find((card) => card.account.provider === "wattfox")!.account.id;
const duplicatesText = async (accountId: number, day: string) => {
  const window = weekWindow(day); const card = ((await callProcedure("leadops.partnerReport", { from: window.from, to: window.to })) as { cards: Card[] }).cards.find((item) => item.account.id === accountId)!;
  return card.counts.delivered ? share(card.counts.duplicates ?? 0, card.counts.delivered) : "—";
};
const shift = (day: string, count: number) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10); };
const input = (root: ParentNode, label: string) => root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
/** v543: der Wochenstand von WattFox (die Karten von Aroundhome haben seitdem auch einen) */
const wattfoxBlock = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(".pr-week")).find((node) => /mit WattFox/.test(node.querySelector("h4")?.textContent ?? ""));

describe("Version 541 – Wochenstand aus dem Meeting mit WattFox", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } window.history.replaceState(null, "", "/"); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); window.history.replaceState(null, "", "/"); });

  it("Plattformen: nur die Karte von WattFox hat den Wochenstand – CPL und Umsatz mit dem Wert vom Meeting davor, die Dublettenquote automatisch (wie die Karte), frühere Meetings darunter", async () => {
    const accountId = await wattfoxId(); const today = berlinDay(new Date());
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30");
    const view = renderApp();
    await until(() => Boolean(wattfoxBlock(view.container)?.querySelector(".pr-week-values")));
    // v543: auch die Karten von Aroundhome haben einen Wochenstand – hier zählt der von WattFox
    const wattfoxWeek = () => Array.from(view.container.querySelectorAll<HTMLElement>(".pr-week")).find((node) => clean(node.querySelector(".pr-week-head h4")?.textContent).startsWith("Wochenstand aus dem Meeting mit WattFox"))!;
    expect(Array.from(view.container.querySelectorAll(".pr-week")).filter((node) => /mit WattFox/.test(node.querySelector("h4")?.textContent ?? ""))).toHaveLength(1);
    const week = wattfoxWeek();
    expect(clean(week.querySelector(".pr-week-head h4")?.textContent)).toBe(`Wochenstand aus dem Meeting mit WattFox Meeting am ${weekDayLabel(shift(today, -1))} · KW ${isoWeek(shift(today, -1))} · gestern`);
    const values = Array.from(week.querySelectorAll(".pr-week-value")).map((item) => clean(item.textContent));
    expect(values).toHaveLength(4);
    expect(values[0]).toContain("CPL Photovoltaik"); expect(values[0]).toContain("42,50 €"); expect(values[0]).toContain("vorher 40,00 €");
    expect(values[1]).toContain("CPL Wärmepumpe"); expect(values[1]).toContain("55,00 €"); expect(values[1]).toContain("vorher 52,00 €");
    expect(values[2]).toContain("Umsatz"); expect(values[2]).toContain("12.400,00 €"); expect(values[2]).toContain("vorher 11.200,00 €");
    expect(values[3]).toContain("Dublettenquote"); expect(values[3]).toContain("automatisch"); expect(values[3]).toContain(await duplicatesText(accountId, shift(today, -1)));
    expect(clean(week.querySelector(".pr-week-note")?.textContent)).toContain("Mehr Wärmepumpen-Leads gewünscht");
    expect(clean(week.querySelector(".pr-week-history summary span")?.textContent)).toBe("Frühere Meetings"); expect(clean(week.querySelector(".pr-week-history summary em")?.textContent)).toBe("2");
    const rows = Array.from(week.querySelectorAll(".pr-week-row")).map((row) => clean(row.textContent));
    expect(rows).toHaveLength(2); expect(rows[0]).toContain("40,00 €"); expect(rows[0]).toContain("11.200,00 €"); expect(rows[1]).toContain("38,00 €"); expect(rows[1]).toContain("9.850,00 €");
    expect(rows[0]).toContain(await duplicatesText(accountId, shift(today, -8)));
  }, 40_000);

  it("Eintragen: CPL vom letzten Meeting stehen schon drin, die Dublettenquote steht im Formular; Speichern macht den Wochenstand zum neuesten; ohne Wert kommt ein Satz; ändern und löschen", async () => {
    const accountId = await wattfoxId(); const today = berlinDay(new Date());
    window.history.replaceState(null, "", "/?page=Statistik&period=last_30");
    const view = renderApp();
    await until(() => Boolean(wattfoxBlock(view.container)?.querySelector(".pr-week-values")));
    const week = () => Array.from(view.container.querySelectorAll<HTMLElement>(".pr-week")).find((node) => /mit WattFox/.test(node.querySelector("h4")?.textContent ?? ""))!; // v543: nicht der von Aroundhome
    const button = (text: string) => Array.from(week().querySelectorAll("button")).find((item) => clean(item.textContent) === text) as HTMLButtonElement;
    await act(async () => { fireEvent.click(button("Neuer Wochenstand")); }); await settle(300);
    const form = () => week().querySelector(".pr-week-form") as HTMLFormElement; expect(form()).toBeTruthy();
    expect(input(form(), "Tag des Meetings").value).toBe(today); expect(input(form(), "CPL Photovoltaik in Euro je Lead").value).toBe("42,50"); expect(input(form(), "CPL Wärmepumpe in Euro je Lead").value).toBe("55"); expect(input(form(), "Umsatz in Euro").value).toBe("");
    await until(() => !clean(form().querySelector(".pr-week-auto")?.textContent).includes("wird berechnet"));
    expect(clean(form().querySelector(".pr-week-auto")?.textContent)).toContain(`Dublettenquote (automatisch): ${await duplicatesText(accountId, today)}`);
    // ohne einen Wert: ein Satz, nichts gespeichert
    for (const label of ["CPL Photovoltaik in Euro je Lead", "CPL Wärmepumpe in Euro je Lead"]) await act(async () => { fireEvent.change(input(form(), label), { target: { value: "" } }); });
    await act(async () => { fireEvent.submit(form()); }); await settle(200);
    expect(clean(form().querySelector(".pr-week-error")?.textContent)).toBe("Bitte mindestens einen Wert eintragen: CPL Photovoltaik, CPL Wärmepumpe oder Umsatz.");
    expect((await callProcedure("leadops.partnerWeeks", { accountId }) as { entries: unknown[] }).entries).toHaveLength(3);
    await act(async () => { fireEvent.change(input(form(), "CPL Photovoltaik in Euro je Lead"), { target: { value: "44,00" } }); fireEvent.change(input(form(), "CPL Wärmepumpe in Euro je Lead"), { target: { value: "56" } }); fireEvent.change(input(form(), "Umsatz in Euro"), { target: { value: "13.100" } }); fireEvent.change(input(form(), "Notiz zum Meeting"), { target: { value: "Beispiel: Januar planen" } }); });
    await act(async () => { fireEvent.submit(form()); }); await settle(400);
    await until(() => !week().querySelector(".pr-week-form") && clean(week().querySelector(".pr-week-head h4")?.textContent).endsWith("heute"));
    const values = Array.from(week().querySelectorAll(".pr-week-value")).map((item) => clean(item.textContent));
    expect(values[0]).toContain("44,00 €"); expect(values[0]).toContain("vorher 42,50 €"); expect(values[1]).toContain("56,00 €"); expect(values[2]).toContain("13.100,00 €"); expect(values[2]).toContain("vorher 12.400,00 €");
    const saved = (await callProcedure("leadops.partnerWeeks", { accountId }) as { entries: Array<{ id: number; meetingDate: string; cplPv: number; revenue: number; note: string | null }> }).entries;
    expect(saved).toHaveLength(4); expect(saved[0]).toMatchObject({ meetingDate: today, cplPv: 44, revenue: 13100, note: "Beispiel: Januar planen" });
    // derselbe Tag noch einmal: ersetzt
    expect(await callProcedure("leadops.savePartnerWeek", { accountId, meetingDate: today, cplPv: 45 })).toEqual({ id: saved[0].id, replaced: true });
    // ändern → löschen (mit Rückfrage)
    await settle(300); await act(async () => { fireEvent.click(week().querySelector(".pr-week-head .pr-week-edit") as HTMLElement); }); await settle(300); // v543: im Block von WattFox (Aroundhome hat auch einen)
    await act(async () => { fireEvent.click(button("Wochenstand löschen")); }); await settle(100);
    expect(clean(week().querySelector(".pr-week-ask")?.textContent)).toContain("Wirklich löschen?");
    await act(async () => { fireEvent.click(button("Ja, löschen")); }); await settle(400);
    await until(() => clean(week().querySelector(".pr-week-head h4")?.textContent).endsWith("gestern"));
    expect((await callProcedure("leadops.partnerWeeks", { accountId }) as { entries: unknown[] }).entries).toHaveLength(3);
    expect(getStore().seq.partnerWeekNotes).toBeGreaterThanOrEqual(4); // die Beispiele kommen nicht wieder
  }, 40_000);
});
