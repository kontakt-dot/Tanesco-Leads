import { trpc } from "@/lib/trpc";
import { CallPlayer } from "@/components/CallPlayer";
import { waitedText } from "@/components/CallTraining";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DemoApp from "../App.demo";
import { localDemoLink } from "../link";
import { callProcedure, getStore, resetStore } from "../backend";
import { insert } from "../store";

/**
 * Version 410 – Einarbeitung: Die KI bewertet weiter, entscheidet aber nichts. Jedes neue Gespräch wartet, bis jemand es angehört und selbst
 * entschieden hat (seit v413: Freigeben, Zur Prüfung und Zurückweisen erst nach der ganzen Aufnahme, Inhaber und Admins immer). Haken nach jedem angehörten Gespräch,
 * Erfolgsmeldung bei 10, 25, 50, 100 … Alle Namen sind die erfundenen der Vorschau.
 */
function providers(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [localDemoLink()] });
  return render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></trpc.Provider>);
}
async function settle(ms: number) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); }); }
async function until(check: () => boolean, tries = 40) { for (let index = 0; index < tries && !check(); index += 1) await settle(150); }
const click = async (node: Element | null | undefined, wait = 600) => { expect(node).toBeTruthy(); await act(async () => { fireEvent.click(node!); }); await settle(wait); };
const open = async (query: string, wait = 2500) => { window.history.replaceState(null, "", `/?${query}`); const view = providers(<DemoApp />); await settle(wait); return view.container; };
const clean = (value: string | null | undefined) => (value ?? "").replace(/[  ]/g, " ").replace(/\s+/g, " ").trim();
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;
const param = (name: string) => new URLSearchParams(window.location.search).get(name);
type Row = Record<string, any>;
const table = (name: string) => (getStore().tables as unknown as Record<string, Row[]>)[name];
const owner = () => table("users")[0];
const config = () => table("callQaConfigs")[0];
/** v444: anders als die KI – in der Einarbeitung erst Grund und ein Satz, dann die Entscheidung im Kasten bestätigen (seit v446 „Mit Notiz bestätigen“; die Wahl steht oben im Kasten) */
async function explain(root: ParentNode, decisionLabel: string, reason = "Aufnahme schlecht verständlich", note = "Rauschen am Anfang – lieber noch einmal prüfen.") {
  const box = root.querySelector(".ka-box")!; expect(box).toBeTruthy(); expect(clean(box.querySelector(".ka-versus")?.textContent)).toContain(`Du: ${decisionLabel}`);
  const check = box.querySelector<HTMLButtonElement>(".ka-check-btn.is-wrong"); if (check && check.getAttribute("aria-pressed") !== "true") await click(check, 100); // v573 (E3): gegen die KI – ein Klick, ob ihr Grund stimmt
  await click(Array.from(box.querySelectorAll("button")).find((node) => clean(node.textContent) === reason), 150);
  await act(async () => { fireEvent.change(box.querySelector("textarea")!, { target: { value: note } }); });
  await click(Array.from(box.querySelectorAll("button")).find((node) => clean(node.textContent) === "Mit Notiz bestätigen"), 1200);
}
const membership = () => table("memberships").find((row) => row.userId === owner().id)!;
const toasts = () => Array.from(document.querySelectorAll("[data-sonner-toast]")).map((node) => clean(node.textContent));
const choice = (root: ParentNode, label: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).find((node) => clean(node.textContent) === label)!;
const buttonWith = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((node) => clean(node.textContent) === text);
const GOOD = "Mitarbeiterin: Guten Tag, hier ist Nele Winter von HausKompass. Kunde: Ja gerne, ich bin Eigentümer und einverstanden, dass sich ein Fachbetrieb meldet.";
/** Einarbeitung einschalten – „seit“ ist jetzt (wie nach dem Speichern in den Einstellungen): Gespräche der Vorschau von vorhin gehören nicht dazu. */
const trainingOn = () => { config().trainingMode = true; config().trainingSince = new Date(); };
/**
 * Ein Gespräch vom Dialer, fertig bewertet: Die KI würde freigeben – in der Einarbeitung wartet es „Zur Prüfung“. Alle Prüffragen sind beantwortet
 * (sonst holt die Nachprüfung der Vorschau sie nach und ändert dabei den Vorschlag).
 */
async function heldCall(values: Row = {}): Promise<Row> {
  const row = plainCall(values);
  const questions = (await call("leadops.getCall", { callId: row.id })).questions as Array<{ key: string }>;
  row.qualificationAnswers = { ...Object.fromEntries(questions.map((question) => [question.key, { answer: "ja", note: "Laut Gespräch erfüllt." }])), ...(values.qualificationAnswers ?? {}) };
  return row;
}
function plainCall(values: Row = {}): Row {
  const now = new Date(Date.now() + 1000); // nach dem Einschalten eingegangen
  return insert(getStore(), "callRecords", { tenantId: table("tenants")[0].id, provider: "ondialer", externalCallId: `v410-${Math.random().toString(36).slice(2, 8)}`, leadId: null, rawContactId: null, phone: "+49 170 4100410", agentName: "Nele Winter", campaign: "PV Q4", direction: "ausgehend", startedAt: now, durationSeconds: 4, recordingUrl: "https://dialer.example/aufnahme/v410.mp3", consent: true, consentSource: "Dialer", status: "bewertet", transcript: GOOD, score: 90, verdict: "verkaufbar", criteriaScores: [], qualificationAnswers: {}, summary: "Eigentümer, möchte ein Angebot.", redFlags: [], nextStep: "Übergeben", decision: "pruefen", aiDecision: "freigegeben", decidedBy: "automatisch", reviewedByUserId: null, reviewedAt: null, reviewNote: null, error: null, createdAt: now, updatedAt: now, ...values });
}
/** So viele Gespräche hat die angemeldete Person schon angehört (heute). */
const alreadyHeard = (count: number) => { for (let index = 0; index < count; index += 1) insert(getStore(), "callListens", { tenantId: table("tenants")[0].id, callId: 900_000 + index, userId: owner().id, ranges: [[0, 60]], heardSeconds: 60, durationSeconds: 60, heardAt: new Date(Date.now() - (index + 1) * 1000), updatedAt: new Date() }); };

describe("Version 410 – Einarbeitung", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { document.querySelectorAll(".tr-party").forEach((node) => node.remove()); cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); resetStore(); });

  it("Einstellungen → Anbindung: Schalter „Einarbeitung“ wird mit „seit“ gespeichert – danach steht über der Liste die Karte", async () => {
    expect(Boolean(config().trainingMode)).toBe(false);
    const root = await open("page=Gespräche&view=Einstellungen");
    const box = root.querySelector<HTMLElement>(".gs-training")!; expect(box).toBeTruthy(); expect(box.querySelector("h3")!.textContent).toBe("Einarbeitung");
    expect(clean(box.querySelector(".gs-training-head p")!.textContent)).toContain("Freigegeben oder zurückgewiesen wird aber nichts von selbst");
    expect(Array.from(box.querySelectorAll(".gs-training-rules li")).map((node) => clean(node.textContent))).toEqual(["Gilt für neue Gespräche. Was schon entschieden ist, bleibt so.", /* v451 */ "Gilt für alle Kampagnen – oder nur für die angeklickten. Gespräche der anderen Kampagnen entscheidet die KI wie gewohnt selbst.", "Anhören gilt immer, auch ohne Einarbeitung: Wer nicht Inhaber oder Admin ist (z. B. die Qualitätskontrolle), entscheidet erst, wenn die ganze Aufnahme gelaufen ist (100 %) – auch „Zur Prüfung“ und die Prüffragen. Inhaber und Admins können immer entscheiden.", "Ausschalten: Die KI entscheidet wieder selbst, bei neuen Gesprächen. Was dann noch wartet, bleibt „Zur Prüfung“. Der Beginn bleibt gespeichert – wieder eingeschaltet, zählt es weiter." /* v479 */]);
    const toggle = () => box.querySelector<HTMLButtonElement>(".gs-switch")!; expect(toggle().getAttribute("aria-checked")).toBe("false"); expect(clean(toggle().textContent)).toContain("Aus: Die KI entscheidet selbst.");
    await click(toggle()); expect(toggle().getAttribute("aria-checked")).toBe("true"); expect(clean(toggle().textContent)).toContain("Wird nach dem Speichern eingeschaltet.");
    expect(box.classList.contains("is-on")).toBe(true); expect(root.querySelector(".gs-savebar")!.className).toContain("is-dirty");
    await click(buttonWith(root, "Änderungen speichern"), 900);
    expect(config().trainingMode).toBe(true); expect(config().trainingSince).toBeInstanceOf(Date);
    await until(() => clean(root.querySelector(".gs-training .gs-switch")?.textContent).includes("An seit")); expect(clean(root.querySelector(".gs-training .gs-switch")!.textContent)).toContain("Neue Gespräche warten „Zur Prüfung“, bis jemand sie angehört hat.");
    cleanup(); const list = await open("page=Gespräche");
    const card = list.querySelector<HTMLElement>(".tr-card")!; expect(card).toBeTruthy(); expect(clean(card.querySelector("h2")!.textContent)).toMatch(/^Einarbeitungläuft seit \d+\. \S+$/);
    expect(clean(card.querySelector(".tr-lead")!.textContent)).toBe("Alles angehört – gerade wartet kein Gespräch. Neue Gespräche erscheinen hier von selbst.");
    expect(card.querySelector(".tr-go")).toBeNull(); expect(clean(card.querySelector(".tr-goal")!.textContent)).toBe("Noch 10 bis 10.");
    expect(Array.from(card.querySelectorAll(".tr-badges li b")).map((node) => node.textContent)).toEqual(["10", "25", "50", "100", "200", "300", "400", "500", "750", "1.000"]); // seit v429 alle Etappen bis 1.000
  });

  it("Bewertung in der Einarbeitung: Die KI schlägt nur vor – auch eine geänderte Antwort ändert nur den Vorschlag", async () => {
    const row = plainCall({ status: "transkribiert", decision: "offen", aiDecision: null, decidedBy: null, score: null, verdict: null });
    const plain = await call("leadops.reevaluateCall", { callId: row.id }); expect(plain.status).toBe("bewertet"); expect(plain.aiDecision).toBe(plain.decision); // ohne Einarbeitung wie bisher
    trainingOn();
    const held = await call("leadops.reevaluateCall", { callId: row.id }); expect(held).toMatchObject({ status: "bewertet", decision: "pruefen", aiDecision: plain.decision });
    expect(row).toMatchObject({ decision: "pruefen", aiDecision: plain.decision, decidedBy: "automatisch" });
    const decisive = (await call("leadops.getCall", { callId: row.id })).questions.find((question: Row) => question.rule === "ko" || question.rule === "required");
    const changed = await call("leadops.setCallQualificationAnswer", { callId: row.id, key: decisive.key, answer: "nein" });
    expect(changed).toMatchObject({ training: true, decision: "pruefen", aiDecision: "zurueckgewiesen" }); expect(row).toMatchObject({ decision: "pruefen", aiDecision: "zurueckgewiesen", decidedBy: "automatisch" });
  });

  it("Mitarbeiterin (Rolle Vertrieb): „Nächstes Gespräch anhören“ öffnet das älteste; entscheiden erst nach dem Anhören (seit v413 auch „Zur Prüfung“ und die Prüffragen) – das 10. angehörte Gespräch bringt die Erfolgsmeldung", async () => {
    trainingOn(); membership().role = "vertrieb"; alreadyHeard(9);
    const older = await heldCall({ createdAt: new Date(Date.now() + 1000), startedAt: new Date(Date.now() - 24 * 60_000) }); const newer = await heldCall({ createdAt: new Date(Date.now() + 2000), phone: "+49 170 4100411", aiDecision: "zurueckgewiesen", verdict: "nicht_verkaufbar", score: 20 });
    const root = await open("page=Gespräche");
    const card = root.querySelector<HTMLElement>(".tr-card")!; expect(card).toBeTruthy();
    expect(card.querySelector(".tr-ring")!.getAttribute("aria-label")).toBe("9 Gespräche angehört");
    expect(clean(card.querySelector(".tr-lead")!.textContent)).toBe("Die KI schlägt vor, ein Mensch entscheidet. 2 Gespräche warten aufs Anhören – das älteste seit 24 Minuten.");
    expect(clean(card.querySelector(".tr-goal")!.textContent)).toBe("Noch 1 bis 10."); expect(Array.from(card.querySelectorAll(".tr-stats dd")).map((node) => clean(node.textContent))).toEqual(["9", "0", "–"]);
    // in der Liste: die Ampel zeigt den Vorschlag der KI, daneben steht er
    expect(Array.from(root.querySelectorAll(".gq-ai-hint")).map((node) => clean(node.textContent)).sort()).toEqual(["KI: freigeben", "KI: zurückweisen"]);
    expect(Array.from(root.querySelectorAll<HTMLElement>("tr.gq-call")).filter((node) => node.querySelector(".gq-ai-hint")).map((node) => (node.classList.contains("is-gruen") ? "grün" : node.classList.contains("is-rot") ? "rot" : "anders")).sort()).toEqual(["grün", "rot"]); // die Ampel zeigt den Vorschlag

    await click(card.querySelector(".tr-go"), 1500); expect(param("callId")).toBe(String(older.id));
    expect(Array.from(root.querySelectorAll(".gq-call-pills .gq-pill")).map((node) => clean(node.textContent))).toEqual(expect.arrayContaining(["Zur Prüfung · wartet auf Entscheidung", "Vorschlag der KI: Freigeben"]));
    const advice = () => clean(root.querySelector(".tr-advice-text")!.textContent);
    expect(advice()).toBe("Einarbeitung: Erst ganz anhören, dann entscheiden: Freigeben, Zur Prüfung und Zurückweisen gehen erst, wenn die ganze Aufnahme gelaufen ist (100 %) – die Prüffragen auch. Lädt die Aufnahme nicht, sag einem Admin Bescheid. Vorschlag der KI: Freigeben");
    expect([choice(root, "Freigeben & verkaufen").disabled, choice(root, "Zur Prüfung").disabled, choice(root, "Zurückweisen").disabled]).toEqual([true, true, true]); // v413: auch „Zur Prüfung“
    expect(choice(root, "Freigeben & verkaufen").title).toBe("Erst ganz anhören – bei 100 % der Aufnahme kannst du entscheiden"); expect(choice(root, "Zur Prüfung").title).toBe("Erst ganz anhören – bei 100 % der Aufnahme kannst du entscheiden");
    const answers = () => Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-answers .gq-answer")); expect(answers().length).toBeGreaterThan(0);
    expect(answers().every((node) => node.disabled && node.title === "Erst ganz anhören – bei 100 % der Aufnahme kannst du die Prüffragen beantworten")).toBe(true); // v413: die Prüffragen auch
    expect(clean(root.querySelector(".tr-meter-text")!.textContent)).toBe("Angehört: 0 % · bei 100 % kannst du entscheiden");
    await expect(call("leadops.reviewCall", { callId: older.id, decision: "freigegeben" })).rejects.toThrow("Bitte das Gespräch erst anhören");
    await expect(call("leadops.reviewCall", { callId: older.id, decision: "pruefen" })).rejects.toThrow("Bitte das Gespräch erst anhören");
    await expect(call("leadops.setCallQualificationAnswer", { callId: older.id, key: Object.keys(older.qualificationAnswers)[0], answer: "nein" })).rejects.toThrow("Danach kannst du die Prüffragen beantworten.");
    // anhören: doppeltes Tempo, die Vorschau läuft nur als Uhr (4 Sekunden)
    const rate = root.querySelector<HTMLButtonElement>(".gq-player .gq-rate")!; for (let index = 0; index < 3; index += 1) await click(rate, 50); expect(rate.textContent).toBe("2×");
    await click(root.querySelector(".gq-player .gq-play"), 100);
    await until(() => Boolean(document.querySelector(".tr-party")), 60);
    const party = document.querySelector<HTMLElement>(".tr-party")!; expect(party).toBeTruthy(); expect(party.getAttribute("role")).toBe("dialog");
    expect(clean(party.querySelector("h2")!.textContent)).toBe("Die ersten 10 Gespräche angehört!"); expect(clean(party.querySelector(".tr-medal b")!.textContent)).toBe("10");
    expect(clean(party.querySelector(".tr-party-next")!.textContent)).toBe("Nächstes Ziel: 25 Gespräche"); expect(document.activeElement).toBe(party.querySelector(".tr-party-go"));
    expect(party.querySelectorAll(".tr-confetti i").length).toBe(72);
    expect(table("callListens").find((item) => item.callId === older.id && item.userId === owner().id)!.heardAt).toBeInstanceOf(Date);
    await until(() => clean(root.querySelector(".tr-meter-text")?.textContent) === "Angehört – zählt für deine Erfolge");
    expect([choice(root, "Freigeben & verkaufen").disabled, choice(root, "Zur Prüfung").disabled, choice(root, "Zurückweisen").disabled]).toEqual([false, false, false]);
    expect(answers().every((node) => !node.disabled)).toBe(true);
    expect(advice()).toBe("Einarbeitung: Die KI hat nur einen Vorschlag gemacht – du entscheidest. Vorschlag der KI: Freigeben");
    await click(party.querySelector(".tr-party-go"), 300); expect(document.querySelector(".tr-party")).toBeNull();
    // freigeben – mit Rückmeldung, ob sie und die KI sich einig sind
    await click(choice(root, "Freigeben & verkaufen"), 1200);
    expect(older).toMatchObject({ decision: "freigegeben", decidedBy: "manuell", reviewedByUserId: owner().id });
    await until(() => toasts().some((text) => text.includes("einig")));
    expect(toasts()).toContain("Freigegeben – du und die KI seid euch einig.");
    // weiter zum nächsten wartenden Gespräch
    await until(() => Boolean(root.querySelector(".tr-next")));
    await click(root.querySelector(".tr-next"), 1500); expect(param("callId")).toBe(String(newer.id));
    expect(advice()).toContain("Erst ganz anhören, dann entscheiden:"); expect(advice()).toContain("Vorschlag der KI: Zurückweisen");
    // seit v413 auch „Zur Prüfung“ erst nach dem Anhören – danach verlässt das Gespräch die Warteschlange
    expect(choice(root, "Zur Prüfung").disabled).toBe(true); await expect(call("leadops.reviewCall", { callId: newer.id, decision: "pruefen" })).rejects.toThrow("Bitte das Gespräch erst anhören");
    const rateAgain = root.querySelector<HTMLButtonElement>(".gq-player .gq-rate")!; for (let index = 0; index < 3; index += 1) await click(rateAgain, 50); expect(rateAgain.textContent).toBe("2×");
    await click(root.querySelector(".gq-player .gq-play"), 100);
    await until(() => !choice(root, "Zur Prüfung").disabled, 60); expect(clean(root.querySelector(".tr-meter-text")!.textContent)).toBe("Angehört – zählt für deine Erfolge");
    await click(choice(root, "Zur Prüfung"), 600); expect(newer.decision).toBe("pruefen"); expect(newer.decidedBy).toBe("automatisch"); // v444: die KI schlug „Zurückweisen“ vor – erst Grund und Notiz
    await explain(root, "Zur Prüfung"); expect(newer).toMatchObject({ decision: "pruefen", decidedBy: "manuell" });
    expect((await call("leadops.callTraining")).waiting).toBe(0);
    const mine = (await call("leadops.callTraining")).me; expect(mine).toMatchObject({ total: 11, today: 11, decided: 2, agreed: 1, compared: 2, agreement: 50, next: 25 });
  }, 40_000);

  it("Inhaber: entscheidet auch ohne Anhören – der Hinweis sagt es; Zurückweisen meldet, was die KI vorgeschlagen hätte", async () => {
    trainingOn(); const held = await heldCall();
    const root = await open(`page=Gespräche&callId=${held.id}`, 2000);
    expect(clean(root.querySelector(".tr-advice-text")!.textContent)).toBe("Einarbeitung: Du hast das Gespräch noch nicht angehört. Als Inhaber oder Admin kannst du trotzdem entscheiden. Vorschlag der KI: Freigeben");
    expect(root.querySelector(".tr-advice")!.classList.contains("is-locked")).toBe(false); expect(Array.from(root.querySelectorAll<HTMLButtonElement>(".gq-choices .gq-choice")).every((node) => !node.disabled)).toBe(true);
    expect(root.querySelector(".tr-next")).toBeNull(); // kein weiteres Gespräch wartet
    await click(choice(root, "Zurückweisen"), 600); expect(held.decision).toBe("pruefen"); // v444: anders als die KI – erst Grund und Notiz
    await explain(root, "Zurückweisen", "Interesse falsch eingeschätzt", "Kunde wollte nur Infos, keinen Termin.");
    expect(held).toMatchObject({ decision: "zurueckgewiesen", decidedBy: "manuell" });
    await until(() => toasts().some((text) => text.includes("vorgeschlagen")));
    expect(toasts()).toContain("Zurückgewiesen. Die KI hätte „Freigeben“ vorgeschlagen – deine Notiz ist gespeichert.");
    expect(clean(root.querySelector(".tr-advice-text")!.textContent)).toBe("Einarbeitung: Entschieden von Tanesco Digital. Du kannst die Entscheidung noch ändern. Vorschlag der KI: Freigeben");
  });

  it("ohne Einarbeitung bleibt alles wie bisher: keine Karte, keine Anzeige unter dem Abspieler, kein Hinweis – Anhören wird trotzdem still gezählt", async () => {
    const plain = await heldCall({ decision: "freigegeben", aiDecision: "freigegeben" });
    const list = await open("page=Gespräche"); expect(list.querySelector(".tr-card")).toBeNull(); expect(list.querySelector(".gq-ai-hint")).toBeNull();
    cleanup(); const root = await open(`page=Gespräche&callId=${plain.id}`, 2000);
    expect(root.querySelector(".tr-meter")).toBeNull(); expect(root.querySelector(".tr-advice")).toBeNull(); expect(root.querySelector(".gq-pill.is-ai")).toBeNull();
    expect(clean(root.querySelector(".gq-call-pills .gq-pill")!.textContent)).toBe("Freigegeben · automatisch");
    const rate = root.querySelector<HTMLButtonElement>(".gq-player .gq-rate")!; for (let index = 0; index < 3; index += 1) await click(rate, 50);
    await click(root.querySelector(".gq-player .gq-play"), 100);
    await until(() => Boolean(table("callListens").find((item) => item.callId === plain.id)?.heardAt), 60);
    expect(table("callListens").find((item) => item.callId === plain.id)!.heardAt).toBeInstanceOf(Date); expect(document.querySelector(".tr-party")).toBeNull();
    await settle(300); expect(toasts().some((text) => text.startsWith("Angehört"))).toBe(false); // still: kein Haken, keine Erfolgsmeldung
  }, 30_000);
});

describe("Version 410 – Abspieler zählt nur, was wirklich lief", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
  const covered = (calls: Array<[number, number, number]>) => calls.reduce((sum, [from, to]) => sum + (to - from), 0);

  it("Vorschau-Uhr: gemeldet wird von Stelle zu Stelle – Springen, Spulen und Anhalten setzen neu an", async () => {
    vi.useFakeTimers(); const heard: Array<[number, number, number]> = []; const onHeard = (from: number, to: number, length: number) => { heard.push([from, to, length]); };
    const view = render(<CallPlayer src="vorschau:100" onHeard={onHeard} />); const ui = view.container.querySelector<HTMLElement>(".gq-player-ui")!;
    const [back, toggle, forward] = Array.from(ui.querySelectorAll<HTMLButtonElement>(".gq-player-row > button"));
    const tick = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); }; const press = async (node: Element) => { await act(async () => { fireEvent.click(node); }); };
    await press(toggle); await tick(2000); // 8 Schritte à 0,25 s – der erste setzt nur an
    expect(heard).toHaveLength(7); expect(covered(heard)).toBeCloseTo(1.75, 5); expect(heard.every(([, , length]) => length === 100)).toBe(true); expect(heard[0][0]).toBeCloseTo(0.25, 5);
    await press(forward); await tick(1000); // 10 Sekunden vor: der Sprung zählt nicht
    expect(heard.some(([from, to]) => from < 5 && to > 5)).toBe(false); expect(covered(heard)).toBeCloseTo(1.75 + 0.75, 5);
    await press(toggle); await tick(2000); expect(covered(heard)).toBeCloseTo(2.5, 5); // angehalten: nichts
    await press(toggle); await tick(500); expect(covered(heard)).toBeCloseTo(2.75, 5); // weiter: der erste Schritt setzt wieder an
    await act(async () => { fireEvent.change(ui.querySelector<HTMLInputElement>('.gq-scrub input[type="range"]')!, { target: { value: "90" } }); }); await tick(500);
    expect(heard.some(([from, to]) => from < 50 && to > 50)).toBe(false); expect(covered(heard)).toBeCloseTo(3, 5); void back;
    view.unmount();
  });

  it("echte Aufnahme: nur während sie läuft und nicht beim Spulen", async () => {
    const set = (node: HTMLMediaElement, name: "paused" | "seeking", value: boolean) => Object.defineProperty(node, name, { configurable: true, value });
    const heard: Array<[number, number, number]> = []; const view = render(<CallPlayer src="/api/aufnahmen/41" duration={120} onHeard={(from, to, length) => heard.push([from, to, length])} />);
    const audio = view.container.querySelector("audio")!; const at = async (seconds: number) => { audio.currentTime = seconds; await act(async () => { fireEvent(audio, new Event("timeupdate")); }); };
    set(audio, "paused", false); set(audio, "seeking", false);
    await at(10); await at(10.25); await at(10.5); expect(heard).toEqual([[10, 10.25, 120], [10.25, 10.5, 120]]);
    set(audio, "seeking", true); await at(60); set(audio, "seeking", false); await at(60.25); await at(60.5); // beim Spulen: setzt neu an
    expect(heard).toEqual([[10, 10.25, 120], [10.25, 10.5, 120], [60.25, 60.5, 120]]);
    set(audio, "paused", true); await at(61); set(audio, "paused", false); await at(61.25); await at(61.5);
    expect(heard.slice(3)).toEqual([[61.25, 61.5, 120]]);
    await at(70); expect(heard).toHaveLength(4); // großer Schritt ohne Spulen-Meldung: zählt nicht
  });

  it("„seit …“ ausgeschrieben", () => {
    const now = Date.parse("2026-11-30T17:00:00Z");
    expect([0.2, 1, 5, 60, 180, 24 * 60, 3 * 24 * 60].map((minutes) => waitedText(new Date(now - minutes * 60_000), now))).toEqual(["seit gerade eben", "seit einer Minute", "seit 5 Minuten", "seit einer Stunde", "seit 3 Stunden", "seit einem Tag", "seit 3 Tagen"]);
    expect(waitedText(null, now)).toBe("");
  });
});
