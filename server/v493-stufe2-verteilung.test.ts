import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FULL_LISTEN, PASSAGE_AFTER, PASSAGE_BEFORE, TRAINING_LEVEL_TITLE, flaggedPassages, greenGoesAlone, listenCounts, listenMissingText, listenNeedMet, listenNeedOf, passageHeard, passageWindow, passagesDone, readTrainingLevel } from "../shared/call-training";
import { apiReasonLabel } from "../shared/api-errors";
import { helpAnswer } from "../shared/help-knowledge";
import { buildPartnerReport, listPartnerContacts, supersededRefusals, type ReportAccount, type ReportDelivery } from "../shared/partner-report";
import { computeHourlyDeliverySeries, computeOrderDistribution, distributionRowKey, type OrderDistributionEvent } from "./statistics";

/**
 * Version 493 (Wünsche vom 11.12.2026). Alle Namen und Zahlen sind erfunden.
 *  - Einarbeitung in zwei Stufen: Stufe 1 = alles anhören, Stufe 2 = grüne Gespräche gibt die KI selbst frei, Menschen hören nur die roten und orangen Stellen.
 *  - „Hier steht 84 abgelehnt, bei API-Fehler 26 – wo ist der Bruch?“: Dublette und Abgelehnt zählen jeden Lead einmal (Dashboard, Stundenverlauf, Plattform-Karten).
 *  - API-Fehler: nach Fehler filtern; Dashboard: „gesamt“ unter der Summe eines Kunden, keine doppelten Umsatz-Zeilen; Handy-Menü: „Gespräche“ statt „Reklamation“.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v493.“), die Oberfläche im Vorschau-Test v493.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 11, 18, minutes));

describe("v493: Einarbeitung in zwei Stufen", () => {
  const questions = [{ key: "eigentuemer", label: "Eigentümer", rule: "muss_ja" }, { key: "zeitraum", label: "Zeitraum", rule: "muss_ja" }, { key: "info", label: "Nur Info", rule: "info" }, { key: "dach", label: "Dach", rule: "muss_ja" }];
  const criteria = [{ key: "freundlich", label: "Freundlich" }, { key: "klar", label: "Klar" }, { key: "gut", label: "Gut" }];

  it("rote und orange Stellen: entscheidende Prüffragen mit Nein (rot) oder unklar (orange), Kriterien unter 7 Punkten – nur mit Zeit, gleiche Sekunde einmal", () => {
    const passages = flaggedPassages({
      questions,
      answers: { eigentuemer: { answer: "nein" }, zeitraum: { answer: "unklar" }, info: { answer: "nein" }, dach: { answer: "ja" } },
      criteria, scores: [{ key: "freundlich", score: 3 }, { key: "klar", score: 6 }, { key: "gut", score: 9 }],
      marks: { "q:eigentuemer": 40, "q:zeitraum": 95.2, "q:info": 10, "c:freundlich": 12, "c:klar": 40.4 },
    });
    expect(passages.map((item) => [item.id, item.at, item.tone, item.result])).toEqual([["c:freundlich", 12, "rot", "3 von 10 Punkten"], ["q:eigentuemer", 40, "rot", "Nein"], ["q:zeitraum", 95.2, "gelb", "Unklar"]]);
    // ohne Zeit in der Aufnahme keine Stelle; „Entfällt“ zählt nicht
    expect(flaggedPassages({ questions, answers: { eigentuemer: { answer: "nein", note: "Entfällt – Mieter fragt für Vermieter" }, zeitraum: { answer: "unklar" } }, criteria: [], scores: [], marks: { "q:eigentuemer": 5 } })).toEqual([]);
  });

  it("je Stelle 3 Sekunden davor bis 22 Sekunden danach; 90 % des Fensters reichen", () => {
    expect([PASSAGE_BEFORE, PASSAGE_AFTER]).toEqual([3, 22]);
    expect(passageWindow(40)).toEqual([37, 62]); expect(passageWindow(1)).toEqual([0, 23]); expect(passageWindow(170, 180)).toEqual([167, 180]);
    expect(passageHeard([[37, 62]], 40)).toBe(true); expect(passageHeard([[38, 61]], 40)).toBe(true); expect(passageHeard([[37, 50]], 40)).toBe(false);
    expect(passageHeard([[30, 45], [45, 70]], 40)).toBe(true);
  });

  it("was angehört werden muss: Stufe 1 alles, Stufe 2 die Stellen – ohne Stellen und grün gar nichts, sonst alles", () => {
    const passages = [{ id: "q:eigentuemer", at: 40, tone: "rot" as const, label: "Eigentümer", result: "Nein" }, { id: "c:klar", at: 100, tone: "gelb" as const, label: "Klar", result: "6 von 10 Punkten" }];
    expect(listenNeedOf(1, passages, "zurueckgewiesen")).toEqual(FULL_LISTEN);
    const need = listenNeedOf(2, passages, "zurueckgewiesen"); expect(need).toEqual({ kind: "stellen", passages });
    expect(listenNeedOf(2, [], "freigegeben")).toEqual({ kind: "keine" }); expect(listenNeedOf(2, [], "pruefen")).toEqual(FULL_LISTEN);
    expect(listenNeedMet(need, [[37, 62]], 180)).toBe(false); expect(passagesDone(need, [[37, 62]], 180)).toBe(1);
    expect(listenNeedMet(need, [[37, 62], [97, 122]], 180)).toBe(true); expect(listenCounts(need, [[37, 62], [97, 122]], 180)).toBe(true);
    expect(listenNeedMet({ kind: "keine" }, [], 180)).toBe(true); expect(listenCounts({ kind: "keine" }, [], 180)).toBe(false); // zählt nicht als „angehört“
    expect(listenNeedMet(FULL_LISTEN, [[0, 120]], 180)).toBe(false); expect(listenNeedMet(FULL_LISTEN, [[0, 180]], 180)).toBe(true);
    expect(listenMissingText(need, "entscheiden")).toBe("Bitte erst die roten und orangen Stellen anhören (2 Stellen). Danach kannst du entscheiden.");
    expect(listenMissingText({ kind: "stellen", passages: [passages[0]] }, "die Prüffragen beantworten")).toBe("Bitte erst die roten und orangen Stellen anhören (eine Stelle). Danach kannst du die Prüffragen beantworten.");
    expect(listenMissingText(FULL_LISTEN, "entscheiden")).toBe("Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du entscheiden.");
  });

  it("grüne Gespräche gehen in Stufe 2 nur von selbst raus, wenn sie nach dem Umschalten ankamen – nichts rückwirkend", () => {
    const since = new Date("2026-12-11T20:00:00Z");
    expect(greenGoesAlone(2, since, new Date("2026-12-11T20:00:00Z"))).toBe(true); expect(greenGoesAlone(2, since, new Date("2026-12-11T20:05:00Z"))).toBe(true);
    expect(greenGoesAlone(2, since, new Date("2026-12-11T19:59:59Z"))).toBe(false); expect(greenGoesAlone(1, since, new Date("2026-12-11T21:00:00Z"))).toBe(false);
    expect(greenGoesAlone(2, null, new Date("2026-12-11T21:00:00Z"))).toBe(false);
    expect([readTrainingLevel(2), readTrainingLevel("2"), readTrainingLevel(3), readTrainingLevel(null)]).toEqual([2, 2, 1, 1]);
    expect(TRAINING_LEVEL_TITLE).toEqual({ 1: "Stufe 1 – alles anhören", 2: "Stufe 2 – nur rote und orange Stellen" });
  });

  it("Datenbank, Server und Hilfe", () => {
    const sql = read("../drizzle/0151_einarbeitung_stufe.sql");
    expect(sql).toContain("ALTER TABLE `callQaCampaigns` ADD `trainingLevel` int DEFAULT 1 NOT NULL;"); expect(sql).toContain("ALTER TABLE `callQaCampaigns` ADD `trainingLevelSince` timestamp NULL;");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 151)?.tag).toBe("0151_einarbeitung_stufe");
    const schema = read("../drizzle/schema.ts"); expect(schema).toContain('trainingLevel: int("trainingLevel").default(1).notNull()'); expect(schema).toContain('trainingLevelSince: timestamp("trainingLevelSince")');
    const routers = read("./routers.ts"); expect(routers).toContain("saveCallTrainingLevel"); expect(routers).toMatch(/ADMIN_ONLY_MUTATIONS[^;]*"saveCallTrainingLevel"/);
    const qa = read("./call-qa.ts"); expect(qa).toContain("greenGoesAlone("); expect(qa).toContain("export async function listenGate(");
    expect(helpAnswer("Was ist Stufe 2 in der Einarbeitung?")).toContain("Einarbeitung in zwei Stufen (seit Version 493):");
    expect(helpAnswer("Wie stelle ich ein, dass man nur die roten und orangen Stellen anhört?")).toContain("Stufe 2 – nur rote und orange Stellen: Grüne Gespräche gibt die KI selbst frei");
  });
});

describe("v493: Dublette und Abgelehnt zählen jeden Lead einmal – wie „API-Fehler“", () => {
  const event = (leadId: number, result: string, minutes: number, extra: Partial<OrderDistributionEvent> = {}): OrderDistributionEvent => ({ leadId, orderId: 7, orderNumber: "A-7", orderName: "Auslieferung Beispiel", orderBuyerName: "Beispiel Haus GmbH", buyerName: "Beispiel Haus GmbH", supplierName: "Lieferant Muster", categoryId: 1, categoryName: "Photovoltaik", categoryColor: null, chainName: null, result, unitPrice: 30, occurredAt: at(minutes), skipReason: null, duplicateBuyer: null, ...extra });
  // Lead 1: dreimal abgelehnt (30 Minuten Abstand) · Lead 2: abgelehnt, dann angenommen · Lead 3: Dublette, dann abgelehnt · Lead 4: angenommen · Lead 5: zweimal Dublette
  const events = [
    event(1, "abgelehnt", 0), event(1, "abgelehnt", 30), event(1, "abgelehnt", 59),
    event(2, "abgelehnt", 1), event(2, "angenommen", 31),
    event(3, "abgelehnt", 2, { skipReason: "Dublette bei Beispiel Haus GmbH" }), event(3, "abgelehnt", 32),
    event(4, "angenommen", 3),
    event(5, "abgelehnt", 4, { skipReason: "Dublette bei Beispiel Haus GmbH" }), event(5, "abgelehnt", 34, { skipReason: "Dublette bei Beispiel Haus GmbH" }),
  ];
  const range = { from: at(-10), until: at(120) };

  it("je Zeile und Lead die letzte Absage; kam er doch noch an, zählt er nur bei „Ausgeliefert“ – Gepusht = Ausgeliefert + Dublette + Abgelehnt", () => {
    const { rows, totals } = computeOrderDistribution(events, range);
    expect(rows).toHaveLength(1);
    expect(totals).toMatchObject({ accepted: 2, rejected: 3, duplicates: 1, pushed: 5 }); // bis v492: 8 Absagen, davon 3 Dubletten, 10 gepusht
    // Lead 3: erst Dublette, zuletzt abgelehnt – zählt bei „Abgelehnt“ (letzte Antwort)
    const refused = computeOrderDistribution(events, { ...range, pick: { key: null, figure: "refused" } }).picked;
    expect(refused.map((pick) => [pick.leadId, pick.at.toISOString()])).toEqual([[1, at(59).toISOString()], [3, at(32).toISOString()]]);
    const duplicates = computeOrderDistribution(events, { ...range, pick: { key: null, figure: "duplicates" } }).picked;
    expect(duplicates.map((pick) => pick.leadId)).toEqual([5]);
    const pushed = computeOrderDistribution(events, { ...range, pick: { key: null, figure: "pushed" } }).picked;
    expect(pushed.map((pick) => pick.leadId).sort()).toEqual([1, 2, 3, 4, 5]);
    // dieselben Leads wie beim Klick auf „Abgelehnt“ (nach API-Fehler) – die Zahl passt zur Liste
    expect(new Set(refused.map((pick) => pick.leadId)).size).toBe(totals.rejected - totals.duplicates);
  });

  it("Zeitraum: zählt die letzte Absage im Zeitraum – seit v506 nicht mehr, wenn der Lead danach doch noch ankam (auch nach dem Zeitraum)", () => {
    const { totals } = computeOrderDistribution(events, { from: at(-10), until: at(20) });
    // Lead 2 kam erst um 18:31 an. Bis v505 stand er im Zeitraum bis 18:20 bei „Abgelehnt“ (rejected 4); seit v506 (Wunsch vom 14.12.: „die Zahl soll
    // runtergehen, wenn wir korrigieren und ausliefern“) zählt eine Absage nicht mehr, nach der der Lead doch noch ausgeliefert wurde – wie auf „API-Fehler“
    expect(totals).toMatchObject({ accepted: 1, rejected: 3, duplicates: 2 });
  });

  it("andere Zeile (anderer Käufer) zählt für sich", () => {
    const other = [...events, event(2, "abgelehnt", 40, { orderId: 8, orderNumber: "A-8", orderBuyerName: "Andere Firma GmbH", buyerName: "Andere Firma GmbH" })];
    const { rows } = computeOrderDistribution(other, range);
    expect(rows.map((row) => [row.buyerName, row.accepted, row.rejected]).sort()).toEqual([["Andere Firma GmbH", 0, 1], ["Beispiel Haus GmbH", 2, 3]]);
    expect(distributionRowKey(other[other.length - 1])).toBe("8|Andere Firma GmbH|Lieferant Muster||1");
  });

  it("Stundenverlauf zählt genauso – die Summe der Stunden ist Dublette + Abgelehnt der Tabelle", () => {
    const hours = computeHourlyDeliverySeries(events, range.from, undefined, range.until);
    const sum = (key: "rejected" | "duplicates" | "delivered") => hours.reduce((total, bucket) => total + bucket[key], 0);
    const { totals } = computeOrderDistribution(events, range);
    expect([sum("delivered"), sum("rejected"), sum("duplicates")]).toEqual([totals.accepted, totals.rejected, totals.duplicates]);
    // ohne Lead-Nummer (ältere Aufrufe) zählt jedes Ereignis wie bisher
    expect(computeHourlyDeliverySeries(events.map(({ leadId: _leadId, ...rest }) => rest), range.from, undefined, range.until).reduce((total, bucket) => total + bucket.rejected, 0)).toBe(8);
  });

  it("Plattform-Karten, Liste der Leads und Kontingent zählen genauso", () => {
    const account = { id: 5, provider: "aroundhome", buyerName: "Beispiel Haus GmbH", buyerUserId: 50 } as unknown as ReportAccount;
    const deliveries: ReportDelivery[] = [
      { accountId: 5, leadId: 1, buyerName: "Beispiel Haus GmbH", categoryId: 1, deliveredAt: at(0), result: "rejected", duplicate: false, key: "a" },
      { accountId: 5, leadId: 1, buyerName: "Beispiel Haus GmbH", categoryId: 1, deliveredAt: at(30), result: "rejected", duplicate: false, key: "b" },
      { accountId: 5, leadId: 2, buyerName: "Beispiel Haus GmbH", categoryId: 1, deliveredAt: at(1), result: "rejected", duplicate: false, key: "c" },
      { accountId: 5, leadId: 2, buyerName: "Beispiel Haus GmbH", categoryId: 1, deliveredAt: at(31), result: "accepted", duplicate: false, key: "d" },
      { accountId: 5, leadId: 3, buyerName: "Beispiel Haus GmbH", categoryId: 1, deliveredAt: at(2), result: "rejected", duplicate: true, key: "e" },
    ];
    const filter = { from: at(-10), until: at(120), basis: "delivery" as const, categoryIds: [] as number[] };
    expect(Array.from(supersededRefusals(deliveries, () => true)).map((row) => row.key).sort()).toEqual(["a", "c"]);
    const [card] = buildPartnerReport({ accounts: [account], deliveries, transactions: [], filter: filter as never, today: "2026-12-11" });
    expect(card.counts).toMatchObject({ delivered: 3, rejected: 2, duplicates: 1, accepted: 1 }); // bis v492: 5 gesendet, 4 abgelehnt
    const list = listPartnerContacts({ accountId: 5, deliveries, transactions: [], leads: [1, 2, 3].map((id) => ({ id, publicId: `TL-${id}`, name: `Kontakt ${id}`, city: null, categoryId: 1 })), filter: filter as never });
    expect(list.rows.map((row) => row.key)).toEqual(["d", "b", "e"]);
  });
});

describe("v493: Oberfläche – Dashboard, API-Fehler, Handy-Menü", () => {
  it("Umsatz-Kacheln ohne doppelte Beträge; „gesamt“ unter der Summe eines Kunden", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    // v570: je Kunde eine Zeile in seiner Umsatz-Kachel (auch bei einem) – darum steht sein Name nicht mehr vorn im Satz unter der Zahl
    expect(dashboard).toContain('moneyList(firmLines, "firms", "Umsatz je Firmenkunde")'); expect(dashboard).toContain('moneyList(platformLines, "platforms", "Geld je Plattform")'); expect(dashboard).not.toContain("totalFoot");
    expect(dashboard).not.toContain("onlyName(");
    expect(dashboard).toContain('<small className="db-pct db-total-word"'); expect(dashboard).toMatch(/percent total( quota=\{[^}]+\} quotaEmpty=\{noQuota\})? onPick=/); // v527: dazu das Kontingent
    expect(dashboard).toContain("{several ? `${count(group.rows.length)} Auslieferungen` : group.rows[0]?.categoryName ?? \"\"}"); // v569: am Handy beim Kunden „N Auslieferungen“, daneben groß die Summe (bis v568 „… · insgesamt …“)
  });
  it("API-Fehler: nach Fehler filtern – die Sätze über den Leads, der häufigste oben", () => {
    const page = read("../client/src/components/ApiErrorsWorkspace.tsx");
    expect(page).toContain('aria-label="Nach Fehler filtern"'); expect(page).toContain("(!reason || problem.title === reason)"); expect(page).toContain('setReason("");');
    expect(page).toContain("apiReasonLabel as reasonLabel");
    expect(apiReasonLabel("Der Empfänger hat gerade keinen Platz für diesen Lead.")).toBe("Der Empfänger hat gerade keinen Platz für diesen Lead");
    expect(apiReasonLabel(`${"Sehr lang ".repeat(12)}.`).endsWith(" …")).toBe(true);
    expect(helpAnswer("Kann ich bei API-Fehler nach dem Fehler filtern?")).toContain("„Alle Fehler“");
  });
  it("Handy: unten „Gespräche“ statt „Reklamationen“; die Seite bleibt fest (keine Lücke rechts)", () => {
    const workspace = read("../client/src/components/FluxoraWorkspace.tsx");
    expect(workspace).toContain('{ page: "Gespräche", label: "Qualitäts\\u00adkontrolle", icon: PhoneCall }'); // v569: unten heißt es wie im Menü „Qualitätskontrolle“
    const css = read("../client/src/index.css"); const guard = css.slice(css.lastIndexOf("@media (max-width:760px){\n  html{overflow-x:hidden}"));
    expect(guard).toContain(".workspace{max-width:100vw;overflow-x:hidden;overflow-x:clip}"); expect(guard).toContain(".lead-map-grid{grid-template-columns:minmax(0,1fr)}");
  });
  it("Firmenkunden-Reiter: keine Kennzahl doppelt – ohne Spalte „Verlauf“ und ohne „Was an wen ging“", () => {
    const firms = read("../client/src/components/CompanyCustomers.tsx");
    expect(firms).not.toContain('aria-label="Was an wen ging"'); expect(firms).not.toContain("fk-matrix"); expect(firms).not.toContain("<Sparkline");
  });
});
