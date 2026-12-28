import { trpc } from "@/lib/trpc";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";

/**
 * Version 444 – Wunsch vom 06.12.: „Bau noch eine Notiz-Funktion: Wenn der Agent nicht einig mit der KI ist, schreibt er dazu – damit wir die Fehler
 * sammeln und darauf basierend die Gesprächs-KI optimieren können. Am besten im Einarbeitungsmodus eine Übersicht, eine Datenbank, wo die KI nicht
 * übereinstimmt mit Agenten.“ Alle Namen sind erfundene der Vorschau.
 */
let queryClient: QueryClient;
function renderApp() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><DemoApp /></QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 60) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2600) => { window.history.replaceState(null, "", `/?${query}`); const view = renderApp(); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const config = () => table("callQaConfigs")[0];
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const write = async (field: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement | null, value: string) => { expect(field).toBeTruthy(); await act(async () => { fireEvent.change(field!, { target: { value } }); }); await settle(150); };
const autoCall = (decision: string, skip: number[] = []) => table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === decision && !skip.includes(row.id) && !["test", "datei", "link"].includes(row.provider))!;
const feedback = (callId: number) => table("callAiFeedback").filter((row) => row.callId === callId);

describe("Version 444 – KI-Abweichungen", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Einarbeitung: anders als die KI → erst Grund und Notiz, dann gespeichert; die Notiz steht am Gespräch; Abbrechen speichert nichts", async () => {
    config().trainingMode = true; config().trainingSince = new Date();
    const target = autoCall("freigegeben");
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(choice(root, "Zurückweisen"), 500);
    let box = root.querySelector(".ka-box")!; expect(box).toBeTruthy();
    expect(clean(box.querySelector(".ka-box-head")?.textContent)).toBe("Du entscheidest anders als die KIKI: Freigeben, anders: Du: Zurückweisen");
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("freigegeben"); // noch nichts gespeichert
    const save = buttonWith(box, "Mit Notiz bestätigen")!; expect(save.disabled).toBe(true); expect(buttonWith(box, "Zurückweisen")).toBeUndefined(); // v446: der Knopf im Kasten heißt nicht mehr wie die Wahl darüber
    expect(clean(box.querySelector("small")?.textContent)).toContain("Grund wählen und kurz schreiben, warum."); // v573 (E3): davor ggf. „sagen, ob der Grund der KI stimmt“
    await click(buttonWith(box, "Abbrechen"), 300); expect(root.querySelector(".ka-box")).toBeNull();
    await click(choice(root, "Zurückweisen"), 500); box = root.querySelector(".ka-box")!;
    await click(buttonWith(box, "Interesse falsch eingeschätzt"), 200);
    if (box.querySelector(".ka-check-btn.is-wrong")) await click(box.querySelector(".ka-check-btn.is-wrong"), 150); // v573 (E3): ein Klick, ob der Grund der KI stimmt
    await write(box.querySelector("textarea"), "Kunde wollte nur Infos zum Preis, keinen Termin.");
    expect(buttonWith(box, "Mit Notiz bestätigen")!.disabled).toBe(false);
    await click(buttonWith(box, "Mit Notiz bestätigen"), 1200);
    expect(table("callRecords").find((row) => row.id === target.id)).toMatchObject({ decision: "zurueckgewiesen", decidedBy: "manuell", aiFirstDecision: "freigegeben" });
    expect(feedback(target.id)).toMatchObject([{ kind: "entscheidung", aiValue: "freigegeben", humanValue: "zurueckgewiesen", reason: "interesse", note: "Kunde wollte nur Infos zum Preis, keinen Termin.", status: "offen" }]);
    await until(() => Boolean(root.querySelector(".ka-notes")));
    expect(clean(root.querySelector(".ka-notes")?.textContent)).toContain("EntscheidungKI: Freigeben, anders: Mensch: ZurückweisenInteresse falsch eingeschätztKunde wollte nur Infos zum Preis, keinen Termin.");
    // wieder wie die KI: keine Notiz nötig, die Abweichung verschwindet
    await click(choice(root, "Freigeben & verkaufen"), 1500);
    expect(feedback(target.id)).toHaveLength(0);
  }, 60_000);

  it("ohne Einarbeitung: gleich gespeichert – danach die freiwillige Notiz („Nein danke“ schließt); Prüffrage geändert → „geändert · KI: Ja“", async () => {
    const target = autoCall("zurueckgewiesen");
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    await click(choice(root, "Zur Prüfung"), 1500);
    expect(table("callRecords").find((row) => row.id === target.id)!.decision).toBe("pruefen"); // sofort gespeichert
    expect(feedback(target.id)).toMatchObject([{ aiValue: "zurueckgewiesen", humanValue: "pruefen", reason: null, note: null }]);
    let box = root.querySelector(".ka-box.is-after")!; expect(clean(box.querySelector("b")?.textContent)).toBe("Gespeichert – du hast anders entschieden als die KI");
    expect(buttonWith(box, "Notiz speichern")!.disabled).toBe(true);
    await click(buttonWith(box, "Aufnahme schlecht verständlich"), 200); await write(box.querySelector("textarea"), "Rauschen am Anfang – lieber noch einmal anhören.");
    await click(buttonWith(box, "Notiz speichern"), 1200);
    expect(feedback(target.id)).toMatchObject([{ reason: "aufnahme", note: "Rauschen am Anfang – lieber noch einmal anhören." }]);
    expect(root.querySelector(".ka-box")).toBeNull();
    // nächste Entscheidung anders als die KI: „Nein danke“ schließt den Kasten, die Abweichung bleibt gesammelt
    await click(choice(root, "Freigeben & verkaufen"), 1500); box = root.querySelector(".ka-box.is-after")!; expect(box).toBeTruthy();
    await click(buttonWith(box, "Nein danke"), 300); expect(root.querySelector(".ka-box")).toBeNull();
    expect(feedback(target.id)).toMatchObject([{ humanValue: "freigegeben", reason: null, note: null }]); // dieselbe Zeile, angepasst
    // Prüffrage von Hand geändert: gesammelt, die Antwort der KI bleibt sichtbar
    const asked = table("callRecords").find((row) => row.status === "bewertet" && row.id !== target.id && Object.values(row.qualificationAnswers ?? {}).some((answer: any) => answer?.answer === "ja"))!;
    cleanup(); const second = await open(`page=Gespräche&callId=${asked.id}`, 3000); await until(() => Boolean(second.querySelector(".gq-qlist")));
    const item = Array.from(second.querySelectorAll(".gq-qlist .gq-q")).find((node) => node.querySelector(".gq-answer.is-ja.is-on"))!; const label = clean(item.querySelector("strong")?.textContent);
    await click(item.querySelector(".gq-answer.is-nein"), 1500);
    expect(feedback(asked.id)).toMatchObject([{ kind: "prueffrage", aiValue: "ja", humanValue: "nein", questionLabel: label }]);
    await until(() => Boolean(second.querySelector(".ka-changed")));
    expect(clean(second.querySelector(".ka-changed")?.textContent)).toBe("von Hand geändert · Tanesco Digital · KI: Ja"); // v547: immer „von Hand“, mit Namen
    // Notiz ergänzen
    const notes = second.querySelector(".ka-notes")!; await click(buttonWith(notes, "Notiz ergänzen"), 300);
    await write(notes.querySelector("textarea"), "Der Kunde wohnt zur Miete."); await click(buttonWith(notes, "Notiz speichern"), 1000);
    expect(feedback(asked.id)[0]).toMatchObject({ note: "Der Kunde wohnt zur Miete." });
  }, 60_000);

  it("Übersicht „KI-Abweichungen“ als eigener Menüpunkt in „Dialer & Bewertung“: Zahlen, Gründe, Liste, erledigt, Filter, Gespräch öffnen – und der Weg von der Karte „Einarbeitung“", async () => {
    config().trainingMode = true; config().trainingSince = new Date();
    const first = autoCall("freigegeben"); const second = autoCall("zurueckgewiesen");
    await call("leadops.reviewCall", { callId: first.id, decision: "zurueckgewiesen", disagreement: { reason: "interesse", note: "Kunde wollte nur Infos." } });
    await call("leadops.reviewCall", { callId: second.id, decision: "freigegeben", disagreement: { reason: "prueffrage", note: "Eigentümer bestätigt bei Minute 2." } });
    const root = await open("page=Gespräche", 3000);
    const card = root.querySelector(".tr-card")!; await until(() => Boolean(root.querySelector(".tr-deviations")));
    expect(clean(card.querySelector(".tr-deviations")?.textContent)).toBe("KI-Abweichungen2 offen");
    await click(card.querySelector(".tr-deviations"), 1500); await until(() => Boolean(root.querySelector(".ka-page .ka-table")));
    expect(new URLSearchParams(window.location.search).get("view")).toBe("Einstellungen"); expect(new URLSearchParams(window.location.search).get("bereich")).toBe("KI-Abweichungen");
    // seit v473 (Wunsch vom 09.12., 23:08: „Mach KI-Abweichungen wieder als Feld bei Dialer und Bewertung rein“) wieder ein Abschnitt dort – die Zahl der offenen steht am Knopf
    expect(Array.from(root.querySelectorAll(".people-header-actions button")).map((node) => clean(node.textContent))).toEqual(["Gespräche", "Agenten", "Controlling2" /* v528: bis Version 527 „Einrichtung“ */]); // v524: vorher „Dialer & Bewertung“
    expect(clean(root.querySelector(".gs-rail .gs-nav.is-on b")?.textContent)).toBe("KI-Abweichungen"); // links in der Leiste gewählt
    expect(root.querySelector(".gs-savebar")).toBeNull(); // hier gibt es nichts zu speichern
    const page = root.querySelector(".ka-page")!;
    const stats = Array.from(page.querySelectorAll(".ka-stats > div")).map((node) => clean(node.textContent));
    expect(stats[0]).toBe("Einig mit der KI0 %bei 2 Entscheidungen von Hand"); expect(stats[1]).toBe("Abweichungen22 mit Notiz"); expect(stats[2]).toBe("Offen2noch nicht angesehen");
    expect(stats[3]).toBe("Richtung1 KI zu streng1 KI zu lockerbei Entscheidungen und Einsprüchen");
    expect(Array.from(page.querySelectorAll(".ka-bars .ka-bar-label")).map((node) => clean(node.textContent)).sort()).toEqual(["Interesse falsch eingeschätzt", "Prüffrage falsch beantwortet"]);
    expect(page.querySelectorAll(".ka-table tbody tr")).toHaveLength(2);
    // Filter über den Grund (Klick auf den Balken) und zurück
    await click(Array.from(page.querySelectorAll<HTMLButtonElement>(".ka-bars button")).find((node) => clean(node.textContent).startsWith("Interesse")), 900);
    expect(page.querySelectorAll(".ka-table tbody tr")).toHaveLength(1);
    await write(page.querySelector(".ka-filters select:nth-of-type(1)") as HTMLSelectElement, "agent"); await settle(800);
    expect(clean(page.querySelector(".ka-empty")?.textContent)).toContain("Keine Notiz passt zu den Filtern.");
    await click(buttonWith(page, "Filter zurücksetzen"), 900); expect(page.querySelectorAll(".ka-table tbody tr")).toHaveLength(2);
    // erledigt
    const row = page.querySelector(".ka-table tbody tr")!; await click(buttonWith(row, "Erledigt"), 1000);
    expect(table("callAiFeedback").filter((item) => item.status === "erledigt")).toHaveLength(1);
    await until(() => clean(page.querySelector(".ka-stats > div:nth-child(3)")?.textContent).startsWith("Offen1"));
    // Gespräch öffnen
    await click(buttonWith(page.querySelector(".ka-table tbody tr")!, "Gespräch öffnen"), 1800);
    expect(new URLSearchParams(window.location.search).get("callId")).toBeTruthy(); expect(root.querySelector(".gq-detail")).toBeTruthy();
  }, 60_000);

  it("Agent: „Siehst du das anders?“ zu seinem Gespräch – Einschätzung, Grund und ein Satz; sieht nur seine Notiz", async () => {
    const counts = new Map<string, number>(); for (const row of table("callRecords")) if (row.agentName) counts.set(String(row.agentName), (counts.get(String(row.agentName)) ?? 0) + 1);
    const name = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0][0];
    const own = table("callRecords").find((row) => row.agentName === name && row.status === "bewertet" && row.decision === "zurueckgewiesen")!;
    await call("leadops.reviewCall", { callId: own.id, decision: "pruefen" }); await call("leadops.reviewCall", { callId: own.id, decision: "zurueckgewiesen" }); // die Prüferin war einig mit der KI
    const created = await call("leadops.createMember", { firstName: "Ada", lastName: "Agentin", email: "ada.agentin@tanesco-demo.de", password: "Agentin-2026!x", kind: "agent", agentName: name, status: "aktiv" });
    await call("auth.impersonate", { membershipId: created.membershipId });
    const root = await open(`page=Gespräche&callId=${own.id}`, 3000); await until(() => Boolean(root.querySelector(".ka-agent")));
    const box = root.querySelector(".ka-agent")!; expect(clean(box.querySelector("h2")?.textContent)).toBe("Siehst du das anders?");
    await click(buttonWith(box, "Ich sehe das anders"), 400);
    expect(Array.from(box.querySelectorAll(".ka-opinion .ka-chip")).map((node) => clean(node.textContent))).toEqual(["Freigeben", "Zur Prüfung"]); // ohne die jetzige Bewertung
    expect(buttonWith(box, "Notiz senden")!.disabled).toBe(true);
    await click(buttonWith(box, "Freigeben"), 200); await click(buttonWith(box, "Interesse falsch eingeschätzt"), 200);
    await write(box.querySelector("textarea"), "Der Kunde hat klar Ja zum Termin gesagt.");
    await click(buttonWith(box, "Notiz senden"), 1500);
    expect(feedback(own.id)).toMatchObject([{ kind: "agent", userId: created.userId, aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "interesse", note: "Der Kunde hat klar Ja zum Termin gesagt." }]);
    await until(() => Boolean(root.querySelector(".ka-own")));
    expect(clean(root.querySelector(".ka-own")?.textContent)).toMatch(/^Deine Notiz vom .+ – deine Einschätzung: FreigebenInteresse falsch eingeschätztDer Kunde hat klar Ja zum Termin gesagt\.noch nicht angesehenNotiz ändern$/);
    // keine Übersicht für Agenten
    await expect(call("leadops.callAiFeedbackOverview", {})).rejects.toThrow();
  }, 60_000);
});

describe("Version 444 – untereinander, verkaufen auch gegen die KI, Leads für die Qualitätskontrolle nur auf Wunsch", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("Entscheidung untereinander: Memo → Knöpfe und „Freigabe planen“ → KI-Notiz → Notiz zur Entscheidung; „Nur empfangen“: „Freigeben & verkaufen“ liefert dieses Gespräch gleich aus – auch gegen die KI", async () => {
    config().trainingMode = true; config().trainingSince = new Date(); config().autoDeliver = false;
    const target = table("callRecords").find((row) => row.status === "bewertet" && row.decidedBy === "automatisch" && row.decision === "zurueckgewiesen" && row.leadId && (row.payload as { note?: string } | null)?.note) ?? autoCall("zurueckgewiesen");
    const raw = table("rawContacts").find((row) => row.id === target.rawContactId); if (raw) raw.data = { ...((raw.data as Record<string, unknown> | null) ?? {}), street: "Teststraße 9" }; // seit v545: ohne Straße und Hausnummer geht kein Lead an einen Käufer
    const ownLead = table("leads").find((row) => row.id === target.leadId); if (ownLead) ownLead.metadata = { ...((ownLead.metadata as Record<string, unknown> | null) ?? {}), street: "Teststraße 9" };
    const root = await open(`page=Gespräche&callId=${target.id}`, 3000); await until(() => Boolean(root.querySelector(".gq-decide")));
    const decide = root.querySelector(".gq-decide")!;
    const row = decide.querySelector(".gq-decide-row")!; expect(row.querySelector(".gq-plan-open")).toBeTruthy(); // „Freigabe planen“ neben den Knöpfen
    expect(Array.from(row.querySelectorAll(".gq-choice")).map((node) => clean(node.textContent))).toEqual(["Freigeben", "Freigeben & verkaufen", "Zur Prüfung", "Zurückweisen"]);
    const input = decide.querySelector('input[aria-label="Notiz zur Entscheidung"]')!; expect(row.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // die Notiz darunter
    if (decide.querySelector(".gq-memo")) expect(decide.querySelector(".gq-memo")!.nextElementSibling).toBe(row);
    expect(choice(root, "Freigeben & verkaufen").getAttribute("title")).toContain("(verkauft wird trotzdem)"); // gegen die KI: beim Drüberfahren – verkauft wird trotzdem
    // gegen die KI („Zurückweisen“): erst Grund und Notiz – der Kasten steht unter den Knöpfen, verkauft wird trotzdem
    const before = table("leadDeliveries").length;
    await click(choice(root, "Freigeben & verkaufen"), 600);
    const box = decide.querySelector(".ka-box")!; expect(row.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); expect(box.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(clean(box.querySelector(".ka-box-head")?.textContent)).toBe("Du entscheidest anders als die KIKI: Zurückweisen, anders: Du: Freigeben & verkaufen"); // v446: die Wahl mit ihrem Namen am Knopf
    expect(Array.from(decide.querySelectorAll("button")).filter((node) => clean(node.textContent) === "Freigeben & verkaufen")).toHaveLength(1); // v446: nur einmal da – in der Reihe
    await click(buttonWith(box, "Interesse falsch eingeschätzt"), 150); await write(box.querySelector("textarea"), "Klares Ja zum Termin bei Minute 2.");
    if (box.querySelector(".ka-check-btn.is-wrong")) await click(box.querySelector(".ka-check-btn.is-wrong"), 150); // v573 (E3)
    await click(buttonWith(box, "Mit Notiz bestätigen"), 1800);
    expect(table("callRecords").find((item) => item.id === target.id)).toMatchObject({ decision: "freigegeben", decidedBy: "manuell" });
    expect(table("leadDeliveries").length).toBeGreaterThan(before); expect(table("leadDeliveries").slice(before).every((item) => item.leadId === target.leadId)).toBe(true); // nur dieser Lead
    expect(feedback(target.id)).toMatchObject([{ aiValue: "zurueckgewiesen", humanValue: "freigegeben", reason: "interesse" }]);
    expect(config().autoDeliver).toBe(false); // die Einstellung bleibt „Nur empfangen“
    // „Freigeben“ (ohne verkaufen) liefert bei „Nur empfangen“ nichts aus
    const plain = autoCall("zurueckgewiesen", [target.id]); const plainBefore = table("leadDeliveries").length;
    await call("leadops.reviewCall", { callId: plain.id, decision: "freigegeben", disagreement: { reason: "daten", note: "Anschrift stimmt – kein Grund zum Zurückweisen." } });
    expect(table("leadDeliveries").length).toBe(plainBefore);
    // geplant: „dann gleich verkaufen“
    cleanup(); const planned = autoCall("pruefen"); const second = await open(`page=Gespräche&callId=${planned.id}`, 3000); await until(() => Boolean(second.querySelector(".gq-plan-open")));
    await click(second.querySelector(".gq-plan-open"), 400);
    const form = second.querySelector('[aria-label="Freigabe planen"]')!; const sell = form.querySelector<HTMLInputElement>(".gq-plan-sell input")!; expect(clean(form.querySelector(".gq-plan-sell")?.textContent)).toBe("dann gleich verkaufen");
    await click(sell, 150); await click(form.querySelector(".ka-chip"), 150); await write(form.querySelector("textarea"), "Termin ist fest vereinbart.");
    if (form.querySelector(".ka-check-btn.is-wrong")) await click(form.querySelector(".ka-check-btn.is-wrong"), 150); // v573 (E3): auch beim Planen gegen die KI
    await click(Array.from(form.querySelectorAll("button")).find((node) => clean(node.textContent) === "Freigabe planen"), 1200);
    expect(table("callRecords").find((item) => item.id === planned.id)).toMatchObject({ plannedReleaseSell: true });
    await until(() => Boolean(second.querySelector(".gq-plan.is-set")));
    expect(clean(second.querySelector(".gq-plan.is-set p")?.textContent)).toMatch(/^Freigabe & Verkauf geplant: .+, dann geht er gleich an die passende Auslieferung\.$/);
  }, 60_000);

  it("Qualitätskontrolle: „Leads“ ist weg – Inhaber oder Admin schaltet es unter Team → „Ansicht“ ein; das Teammitglied selbst kann es nicht", async () => {
    const created = await call("leadops.createMember", { firstName: "Quinn", lastName: "Prüferin", email: "quinn.pruef@tanesco-demo.de", password: "Pruefen-2026!x", kind: "qualitaet", status: "aktiv" });
    await call("auth.impersonate", { membershipId: created.membershipId });
    let root = await open("page=Leads", 3000); await until(() => Boolean(root.querySelector(".quality-shell nav")));
    expect(Array.from(root.querySelectorAll(".quality-shell nav .nav-item")).map((node) => clean(node.textContent))).toEqual(["Gespräche"]);
    expect(new URLSearchParams(window.location.search).get("page")).toBe("Gespräche"); // „Leads“ in der Adresse führt zu den Gesprächen
    await expect(call("leadops.listLeadsPaged", { page: 1, pageSize: 10 })).rejects.toThrow("Die Leads sind für dich nicht freigeschaltet");
    await expect(call("leadops.setMemberQualityLeads", { membershipId: created.membershipId, on: true })).rejects.toThrow();
    await call("auth.stopImpersonation", {});
    // Inhaber: Team → Teammitglied → „Ansicht“ → „Leads“ anhaken
    cleanup(); root = await open(`page=Team&member=${created.membershipId}&tab=ansicht`, 3000); await until(() => Boolean(root.querySelector(".va-areas")));
    expect(Array.from(root.querySelectorAll('section[aria-label="Sichtbare Bereiche"] .va-areas li b')).map((node) => clean(node.textContent))).toEqual(["Gespräche", "Leads"]); // v483: darunter eigener Abschnitt „Kontaktdaten“
    const leads = Array.from(root.querySelectorAll<HTMLInputElement>('section[aria-label="Sichtbare Bereiche"] .va-areas input')); expect(leads[0].disabled && leads[0].checked).toBe(true); expect(leads[1].checked).toBe(false);
    await click(leads[1], 1000);
    expect(table("memberOperationalSettings").find((row) => row.membershipId === created.membershipId)!.qualityLeads).toBe(true);
    await call("auth.impersonate", { membershipId: created.membershipId });
    cleanup(); root = await open("page=Leads", 3500); await until(() => Boolean(root.querySelector(".quality-shell nav")));
    expect(Array.from(root.querySelectorAll(".quality-shell nav .nav-item")).map((node) => clean(node.textContent))).toEqual(["Gespräche", "Leads"]);
    expect((await call("leadops.listLeadsPaged", { page: 1, pageSize: 10 })).rows.length).toBeGreaterThan(0);
  }, 60_000);
});
