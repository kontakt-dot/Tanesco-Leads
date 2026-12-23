import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentMay } from "../shared/agent-role";
import { CALL_SCOPED_PROCEDURES } from "../shared/call-training";
import { CALL_SUMMARY_SYSTEM, fallbackSummaryText, isUnsafeSummaryText, readStoredSummary, safeSentences, safeSummaryText, summaryCustomer, summaryDetails, summaryFileName, summaryLines, summarySourceKey, type CallSummaryDownload } from "../shared/call-summary";
import { buildCallSummaryPdf } from "../shared/call-summary-pdf";
import { HIDDEN_CONTACT } from "../shared/contact-privacy";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { purposeInfo } from "../shared/ai-usage";
import { qualityMay } from "../shared/quality-role";

/**
 * Version 549 – Wunsch vom 23.12., 11:00: „… bei Gespräche eine Zusammenfassung runterladen können, aber ohne, dass man irgendwas von der Aufnahme
 * merkt, sondern es müssen halt so KI-Zusammenfassungen sein, die man runterladen kann, wo man sieht, was alles besprochen wurde … bei Leads … und
 * auch generell bei der Qualitätskontrolle … ohne dass es datenschutztechnisch kritisch wird.“ Alle Namen und Angaben sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const FORBIDDEN = /aufnahme|aufzeichn|transkript|abschrift|agent|mitarbeiter|callcenter|dialer|bewertung|punkte|\bki\b|opt-in|einwilligung|minute|@|https?:|0151/i;
const sample = (extra: Partial<CallSummaryDownload> = {}): CallSummaryDownload => ({ callId: 7, at: "2026-12-22T16:09:00.000Z", topic: "Wärmepumpe", customer: { name: "Frau Erika Beispiel", postcode: "60311", city: "Frankfurt am Main" }, summary: "Die Kundin heizt mit Öl und möchte umsteigen. Laut Agent ist sie Eigentümerin. Sie wünscht ein Angebot.", points: ["Ölheizung, über 25 Jahre alt", "KI-Bewertung: 8 von 10 Punkten", "Angebot gewünscht"], agreed: ["Termin vor Ort im Januar", "Rückruf durch den Mitarbeiter"], details: [{ label: "Aktuelles Heizsystem", value: "Heizöl" }], source: "ki", ...extra });

describe("Version 549 – Zusammenfassung zum Herunterladen: was besprochen wurde, ohne Aufnahme, Agent und Bewertung", () => {
  it("was herausfällt: Aufnahme, Agent/Mitarbeiter, Bewertung, KI, Opt-in, Weitergabe, Minuten, Rufnummer, E-Mail, Links – Angaben des Kunden bleiben", () => {
    for (const text of ["Laut Agent ist sie Eigentümerin.", "Die Aufnahme ist gut zu hören.", "Das wurde aufgezeichnet.", "Im Transkript steht nichts dazu.", "KI-Bewertung: 8 von 10 Punkten", "Der Mitarbeiter fragte nach dem Dach.", "Opt-in liegt vor.", "Die Einwilligung wurde erteilt.", "Weitergabe an einen Fachbetrieb erlaubt.", "Bei Minute 2 sagt er Ja.", "Erreichbar unter 0151 12345678.", "Mail an erika@beispiel.de", "Siehe https://beispiel.de", "Callcenter Nord hat angerufen.", "Wurde zurückgewiesen."]) expect(isUnsafeSummaryText(text), text).toBe(true);
    for (const text of ["Beratungsgespräch vor Ort gewünscht", "Bestandsaufnahme des Daches", "Rückruf erwünscht", "Agentur hat empfohlen", "Erreichbar nachmittags ab 15 Uhr", "Kein Interesse an Photovoltaik", "Termin am 12. Januar", "Eigentümer bestätigt"]) expect(isUnsafeSummaryText(text), text).toBe(false);
  });

  it("Sätze fallen ganz heraus, nichts wird umgeschrieben; Abkürzungen trennen keinen Satz", () => {
    expect(safeSentences("Der Kunde möchte z. B. eine Wärmepumpe. Laut Agent ist er Eigentümer. Die Aufnahme ist bei Minute 2 gut. Er wünscht ein Angebot bis ca. März.")).toBe("Der Kunde möchte z. B. eine Wärmepumpe. Er wünscht ein Angebot bis ca. März.");
    expect(safeSummaryText({ summary: "Laut Agent alles gut.", points: ["- Angebot gewünscht", "Angebot gewünscht", "Opt-in liegt vor", "", 4], agreed: ["Termin vor Ort", "Mitarbeiter ruft zurück"] })).toEqual({ summary: "", points: ["Angebot gewünscht"], agreed: ["Termin vor Ort"] });
  });

  it("ohne KI: Zusammenfassung der Auswertung (gefiltert) und Merkmale – keine Zitate des Kunden, keine internen Merkmale", () => {
    const text = fallbackSummaryText({ summary: "Kundin möchte ein Angebot. Agent hat nicht nach dem Dach gefragt.", transcript: "Agent: Guten Tag. Kunde: Ja, das Haus gehört mir, ich hätte gern ein Angebot. Zu teuer ist es hoffentlich nicht." });
    expect(text.summary).toBe("Kundin möchte ein Angebot."); expect(text.points).toEqual(expect.arrayContaining(["Angebot gewünscht", "Eigentümer bestätigt"])); expect(text.agreed).toEqual([]);
    expect(JSON.stringify(text)).not.toMatch(/gehört mir|Einwand|Kunde:/);
  });

  it("Kunde: Name mit Anrede, PLZ, Ort – nie Telefon, E-Mail, Straße; verborgene Kontaktdaten (Qualitätskontrolle) fallen weg", () => {
    const core = (key: string, value: string, hidden = false) => ({ key, label: key, kind: "core", value, hidden });
    const fields = [core("salutation", "Frau"), core("firstName", "Erika"), core("lastName", "Beispiel"), core("email", "erika@beispiel.de"), core("phone", "0151 12345678"), core("street", "Sonnenweg 7"), core("postcode", "60311"), core("city", "Frankfurt am Main")];
    expect(summaryCustomer(fields)).toEqual({ name: "Frau Erika Beispiel", postcode: "60311", city: "Frankfurt am Main" });
    expect(summaryCustomer(fields.map((field) => (["postcode", "city", "street", "email", "phone"].includes(field.key) ? { ...field, value: HIDDEN_CONTACT, hidden: true } : field)))).toEqual({ name: "Frau Erika Beispiel", postcode: null, city: null });
    expect(summaryCustomer([core("salutation", "Herr")])).toBeNull(); // nur eine Anrede ist kein Name
  });

  it("Angaben: Felder der Kategorie mit Wert – ohne Kontaktfelder, Gesprächs- und Opt-in-Angaben, Platzhalter und Leeres", () => {
    const field = (key: string, label: string, value: string) => ({ key, label, kind: "field", value });
    expect(summaryDetails([field("heizung", "Aktuelles Heizsystem", "Heizöl"), field("flaeche", "Beheizte Fläche", "141-180 qm"), field("info", "Info", "Agent: hat zugesagt"), field("baustelle_strasse", "Straße der Baustelle", "Gartenweg 3"), field("aufnahme_link", "Link zur Aufnahme", "https://dialer.example/a.mp3"), field("optInNumber", "Opt-in", "OPT-2026-000001"), field("dach", "Dachart", "unbekannt"), field("leer", "Leer", ""), { key: "firstName", label: "Vorname", kind: "core", value: "Erika" }]))
      .toEqual([{ label: "Aktuelles Heizsystem", value: "Heizöl" }, { label: "Beheizte Fläche", value: "141-180 qm" }]);
  });

  it("die Datei: Titel, Tag und Thema, Kunde, „Worum es ging“, „Besprochen“, „Vereinbart“, „Angaben des Kunden“ – und nichts Verbotenes, auch wenn die KI es schreibt", () => {
    const lines = summaryLines(sample(), new Date("2026-12-23T10:00:00Z"));
    expect(lines.map((line) => `${line.kind}|${line.label ? `${line.label}: ` : ""}${line.text}`)).toEqual([
      "title|Gesprächszusammenfassung", "meta|Dienstag, 22. Dezember 2026 · Wärmepumpe", "customer|Kunde: Frau Erika Beispiel, 60311 Frankfurt am Main",
      "heading|Worum es ging", "text|Die Kundin heizt mit Öl und möchte umsteigen. Sie wünscht ein Angebot.",
      "heading|Besprochen", "item|Ölheizung, über 25 Jahre alt", "item|Angebot gewünscht", "heading|Vereinbart", "item|Termin vor Ort im Januar",
      "heading|Angaben des Kunden", "row|Aktuelles Heizsystem: Heizöl", "foot|Erstellt am 23.12.2026",
    ]);
    for (const line of lines) expect(`${line.label ?? ""} ${line.text}`, line.text).not.toMatch(FORBIDDEN);
    const hidden = summaryLines(sample({ customer: { name: "Erika Beispiel", postcode: HIDDEN_CONTACT, city: HIDDEN_CONTACT } }));
    expect(hidden.find((line) => line.kind === "customer")?.text).toBe("Kunde: Erika Beispiel");
    expect(summaryLines(sample({ summary: "", points: [], agreed: [], details: [] })).map((line) => line.text)).toContain("Zu diesem Gespräch liegt noch keine Zusammenfassung vor.");
  });

  it("Dateiname und PDF", () => {
    expect(summaryFileName(sample())).toBe("Gesprächszusammenfassung Erika Beispiel 2026-12-22.pdf");
    expect(summaryFileName(sample({ customer: null }))).toBe("Gesprächszusammenfassung 2026-12-22.pdf");
    expect(summaryFileName(sample({ customer: { name: "A/B: C*", postcode: null, city: null }, at: null }))).toBe("Gesprächszusammenfassung A B C.pdf");
    const bytes = new Uint8Array(buildCallSummaryPdf(sample()));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-"); expect(bytes.length).toBeGreaterThan(1500);
  });

  it("gespeicherter Text: gilt nur zur selben Abschrift; wird beim Lesen noch einmal gefiltert", () => {
    const key = summarySourceKey({ transcript: "Kunde: Ja.", summary: "Angebot." });
    expect(summarySourceKey({ transcript: "Kunde: Ja!", summary: "Angebot." })).not.toBe(key);
    expect(readStoredSummary({ key, source: "ki", summary: "Angebot gewünscht. Laut Agent passt alles.", points: ["Termin"], agreed: [], at: "2026-12-23T10:00:00Z" }, key)).toMatchObject({ source: "ki", summary: "Angebot gewünscht.", points: ["Termin"] });
    expect(readStoredSummary({ key: "anders", source: "ki", summary: "x" }, key)).toBeNull(); expect(readStoredSummary(null, key)).toBeNull();
  });

  it("die KI bekommt eigene, strenge Regeln (die Bewertung der Gespräche bleibt, wie sie ist)", () => {
    for (const rule of ["Nichts erfinden", "nicht Agent, Mitarbeiter, Telefonist, Callcenter oder Dialer", "keine Aufnahme, Aufzeichnung, Abschrift, kein Transkript, keine KI, keine Bewertung", "keine wörtlichen Zitate, keine Telefonnummern, E-Mail-Adressen, Straßen", "Keine Angaben zu Gesundheit"]) expect(CALL_SUMMARY_SYSTEM).toContain(rule);
    const server = read("./call-summary-download.ts");
    expect(server).toContain('purpose: "zusammenfassung_download"'); expect(server).toContain('model: "fast"'); expect(server).toContain("readStoredSummary(call.downloadSummary, key)");
    expect(purposeInfo("zusammenfassung_download")).toEqual({ label: "Zusammenfassung zum Herunterladen", area: "gespraeche" });
    expect(read("./call-qa.ts")).not.toContain("zusammenfassung_download"); // die Bewertung selbst ist unberührt
  });

  it("wer darf: Inhaber, Admins und die Qualitätskontrolle – Agenten nicht; nur Gespräche, die man sehen darf", () => {
    expect(qualityMay("callSummaryDownload", true)).toBe(true); expect(agentMay("callSummaryDownload", true)).toBe(false); expect(agentMay("callSummaryDownload", false)).toBe(false);
    expect(CALL_SCOPED_PROCEDURES.has("callSummaryDownload")).toBe(true);
    const routers = read("./routers.ts");
    expect(routers).toContain("callSummaryDownload: leadopsProcedure.input(z.object({ callId: z.number().int().positive() })).mutation(");
    expect(routers).toContain('if (agentScopes.get(tenant)) throw new Error("Die Zusammenfassung zum Herunterladen gibt es für Admins und die Qualitätskontrolle.");');
    const partner = routers.split("\n").find((line) => line.startsWith("const PARTNER_MUTATIONS"))!; expect(partner).toBeTruthy(); expect(partner).not.toContain("callSummaryDownload"); // Käufer und Lieferanten nie
  });

  it("Speicher: Spalte downloadSummary mit eigener Migration – bei allen bisherigen Gesprächen leer", () => {
    expect(read("../drizzle/schema.ts")).toContain('downloadSummary: json("downloadSummary")');
    expect(read("../drizzle/0158_zusammenfassung_download.sql")).toContain("ALTER TABLE `callRecords` ADD `downloadSummary` json;");
    expect(JSON.parse(read("../drizzle/meta/_journal.json")).entries.find((entry: { idx: number }) => entry.idx === 158)).toMatchObject({ idx: 158, tag: "0158_zusammenfassung_download" }); // v554: danach kommen weitere
  });

  it("Oberfläche: Knopf im Gespräch (nicht für Agenten, nur ausgewertet) und auf der Lead-Seite; Vorschau wie am Server ohne KI; Hilfe", () => {
    const qa = read("../client/src/components/CallQaWorkspace.tsx");
    expect(qa).toContain('{!agentView && data.status === "bewertet" && (data.summary || data.transcript) && <p className="gq-csd-line"><CallSummaryDownload callId={callId} className="gq-csd" /></p>}');
    expect(read("../client/src/components/LeadDetailPage.tsx")).toContain('{call.summary && <CallSummaryDownload callId={call.id} className="lp-link lp-csd" />}');
    const button = read("../client/src/components/CallSummaryDownload.tsx"); expect(button).toContain("buildCallSummaryPdf(data)"); expect(button).toContain("summaryFileName(data)");
    expect(read("../client/src/demo/call-summary.ts")).toContain('source: "kurzfassung"');
    const css = read("../client/src/gespraeche.css"); const block = css.slice(css.indexOf("/* Version 549"));
    expect(block).toContain(".csd-button{"); expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
    expect(HELP_TOPICS.some((topic) => topic.id === "zusammenfassung-herunterladen-549")).toBe(true);
    expect(helpAnswer("Wie kann ich eine Zusammenfassung vom Gespräch herunterladen?")).toContain("Gesprächszusammenfassung herunterladen (seit Version 549)");
  });
});
