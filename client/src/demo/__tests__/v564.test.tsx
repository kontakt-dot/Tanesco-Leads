import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert, type Row } from "../store";
import { DEMO_ALARM_NOTE } from "../alarm";
import type { AlarmView } from "../../../../shared/alarm";

/**
 * Version 564 – Alarm, wenn etwas stockt. Wunsch vom 26.12., 16:30: „Alarm aufs Handy oder per E-Mail, wenn etwas stockt“ (Ok vom 27.12., 12:08).
 * Einstellungen → Alarm in der Vorschau: Stand, Testalarm, Einstellungen, Verlauf; „Jetzt prüfen“ mit einem erfundenen Käufer, der alles ablehnt.
 */
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 80) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const button = (root: HTMLElement, text: string) => Array.from(root.querySelectorAll("button")).find((node) => clean(node.textContent).includes(text)) as HTMLButtonElement | undefined;
const view = async () => (await callProcedure("leadops.alarmSettings", undefined)) as AlarmView;

describe("Version 564 – Alarm", () => {
  beforeEach(() => { cleanup(); resetStore(); try { window.localStorage.clear(); } catch { /* ohne Speicher */ } vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Einstellungen → Alarm: Stand „Alles in Ordnung“, Beispiel im Verlauf, Testalarm schreibt Verlauf und Glocke – ohne echte E-Mail", async () => {
    window.history.replaceState(null, "", "/?page=Einstellungen&setting=Alarm"); const { container: root } = mount();
    await until(() => Boolean(root.querySelector(".al .al-now")) && Boolean(root.querySelector(".al-log-list li")));
    expect(Array.from(root.querySelectorAll(".st-menu button")).some((node) => clean(node.textContent).includes("Alarm"))).toBe(true);
    expect(clean(root.querySelector(".st-panel-head")?.textContent)).toContain("Eine E-Mail, wenn etwas stockt");
    expect(clean(root.querySelector(".al-state.is-ok")?.textContent)).toContain("Alles in Ordnung");
    // erfundenes Beispiel: Alarm und Entwarnung von gestern
    const log = Array.from(root.querySelectorAll(".al-log-list li")).map((node) => clean(node.textContent));
    expect(log[0]).toContain("Entwarnung"); expect(log[0]).toContain("Gespräche vom Dialer kommen wieder an");
    expect(log[1]).toContain("Alarm"); expect(log[1]).toContain("kein Gespräch vom Dialer");
    // Einstellungen: alle drei Prüfungen an, Mo–Fr 9–19 Uhr, 30 Minuten
    expect(clean(root.querySelector(".al-settings")?.textContent)).toContain("Mo–Fr, 09:00–19:00 Uhr: Alarm nach 30 Minuten ohne Gespräch vom Dialer.");
    const pressed = Array.from(root.querySelectorAll(".al-day")).filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => clean(node.textContent));
    expect(pressed).toEqual(["Mo", "Di", "Mi", "Do", "Fr"]);
    // Uhrzeiten als Auswahl in 24 Stunden (nicht „09:00 AM“), Minuten kurz
    expect((root.querySelector(".al-from") as HTMLSelectElement).value).toBe("09:00"); expect((root.querySelector(".al-to") as HTMLSelectElement).value).toBe("19:00");
    expect(clean((root.querySelector(".al-from") as HTMLSelectElement).selectedOptions[0].textContent)).toBe("09:00 Uhr");
    expect(Array.from((root.querySelector(".al-to") as HTMLSelectElement).options).map((option) => option.value)).toContain("23:59");
    expect(Array.from((root.querySelector(".al-minutes") as HTMLSelectElement).options).map((option) => clean(option.textContent))).toEqual(["15 Minuten", "30 Minuten", "45 Minuten", "60 Minuten", "90 Minuten", "120 Minuten"]);
    // Testalarm
    const bellBefore = table("activityLog").filter((row) => row.kind === "alarm").length;
    await act(async () => { fireEvent.click(button(root, "Testalarm senden")!); });
    await until(() => clean(root.querySelector(".al-log-list li")?.textContent).includes("Testalarm"));
    expect(clean(root.querySelector(".al-log-list li")?.textContent)).toContain(DEMO_ALARM_NOTE);
    expect(table("activityLog").filter((row) => row.kind === "alarm").length).toBe(bellBefore + 1);
    expect(table("activityLog").find((row) => row.kind === "alarm" && row.title === "Testalarm")).toBeTruthy();
  });

  it("Einstellungen speichern: Samstag dazu, 45 Minuten, eigene Adresse – falsche Adresse wird abgelehnt", async () => {
    window.history.replaceState(null, "", "/?page=Einstellungen&setting=Alarm"); const { container: root } = mount();
    await until(() => Boolean(root.querySelector(".al-settings .al-day")));
    const saturday = Array.from(root.querySelectorAll(".al-day")).find((node) => clean(node.textContent) === "Sa") as HTMLButtonElement;
    await act(async () => { fireEvent.click(saturday); });
    const select = root.querySelector(".al-times select.al-minutes") as HTMLSelectElement; await act(async () => { fireEvent.change(select, { target: { value: "45" } }); });
    const field = root.querySelector(".al-recipients input") as HTMLInputElement;
    await act(async () => { fireEvent.change(field, { target: { value: "alarm@beispiel.de, kein-mail" } }); });
    await act(async () => { fireEvent.click(button(root, "Änderungen speichern")!); }); await settle(300);
    expect((await view()).settings.recipients).toEqual([]); // nichts gespeichert
    await act(async () => { fireEvent.change(field, { target: { value: "alarm@beispiel.de; zweite@beispiel.de" } }); });
    await act(async () => { fireEvent.click(button(root, "Änderungen speichern")!); });
    await until(() => clean(root.querySelector(".al-settings .st-foot")?.textContent).includes("Alles gespeichert"));
    const saved = await view();
    expect(saved.settings.dialer.days).toEqual([1, 2, 3, 4, 5, 6]); expect(saved.settings.dialer.minutes).toBe(45);
    expect(saved.settings.recipients).toEqual(["alarm@beispiel.de", "zweite@beispiel.de"]); expect(saved.targets).toEqual(["alarm@beispiel.de", "zweite@beispiel.de"]);
    expect(clean(root.querySelector(".al-settings")?.textContent)).toContain("Mo–Sa, 09:00–19:00 Uhr: Alarm nach 45 Minuten ohne Gespräch vom Dialer.");
    expect(clean(root.querySelector(".al-where")?.textContent)).toContain("alarm@beispiel.de, zweite@beispiel.de");
  });

  it("„Jetzt prüfen“: ein Käufer lehnt 6 Leads in der Stunde ab → Alarm; nimmt er wieder einen an → Entwarnung (Dubletten zählen nicht)", async () => {
    const lead = table("leads").find((row) => row.tenantId === 1)!;
    const add = (result: string, minutesAgo: number, skipReason: string | null = null) => insert(getStore(), "leadDeliveries", { tenantId: 1, leadId: lead.id, orderId: null, buyerName: "Probe Solar GmbH", unitPrice: "10.00", result, skipReason, occurredAt: new Date(Date.now() - minutesAgo * 60_000) });
    for (let index = 0; index < 6; index += 1) add("abgelehnt", 5 + index * 5);
    for (let index = 0; index < 3; index += 1) add("abgelehnt", 3, "Dublette: Kontakt liegt bereits bei diesem Käufer");
    window.history.replaceState(null, "", "/?page=Einstellungen&setting=Alarm"); const { container: root } = mount();
    await until(() => Boolean(button(root, "Jetzt prüfen")));
    await act(async () => { fireEvent.click(button(root, "Jetzt prüfen")!); });
    await until(() => Boolean(root.querySelector(".al-open-item.is-schnittstelle")));
    const item = clean(root.querySelector(".al-open-item.is-schnittstelle")?.textContent);
    expect(item).toContain("Probe Solar GmbH lehnt alle Leads ab"); expect(item).toContain("In der letzten Stunde 6 Leads abgelehnt, keiner angenommen.");
    expect(item).toContain("API-Fehler");
    expect(clean(root.querySelector(".al-log-list li")?.textContent)).toContain("Alarm");
    expect(table("activityLog").some((row) => row.kind === "alarm" && row.title === "Alarm: Probe Solar GmbH lehnt alle Leads ab")).toBe(true);
    // noch einmal prüfen: kein zweiter Alarm
    await act(async () => { fireEvent.click(button(root, "Jetzt prüfen")!); }); await settle(400);
    expect((await view()).log.filter((entry) => entry.event === "alarm" && entry.key.startsWith("schnittstelle:")).length).toBe(1);
    // nimmt wieder an → Entwarnung
    add("angenommen", 0);
    await act(async () => { fireEvent.click(button(root, "Jetzt prüfen")!); });
    await until(() => !root.querySelector(".al-open-item.is-schnittstelle"));
    const after = await view();
    expect(after.open.filter((entry) => entry.kind === "schnittstelle")).toEqual([]);
    expect(after.log[0]).toMatchObject({ event: "entwarnung", title: "Probe Solar GmbH nimmt wieder Leads an" });
    expect(table("activityLog").some((row) => row.kind === "alarm" && row.title === "Entwarnung: Probe Solar GmbH nimmt wieder Leads an")).toBe(true);
  });
});
