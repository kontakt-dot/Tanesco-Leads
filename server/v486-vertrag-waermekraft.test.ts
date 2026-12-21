import { describe, expect, it } from "vitest";
import { CONTRACT_STARTERS, DETAIL_PRESETS, WAERMEKRAFT_GEBIETE, contractStarter, detailValues, fallbackContractFromPrompt, missingDetails, renderContractHtml, type ContractBlock } from "../shared/contracts";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 486 – Vertragsvorlage „Wärmekraft – Wärmepumpen-Leads“ (Wunsch vom 11.12.2026): 45 € netto je Lead, Dubletten nur in Echtzeit
 * über die Schnittstelle, wöchentliche Abrechnung mit 7 Tagen Zahlungsziel, elf Liefergebiete mit groben Richtmengen.
 */
const plain = (blocks: ContractBlock[]) => blocks.map((block) => block.type === "text" || block.type === "heading" ? block.text : block.type === "bullets" ? block.items.join("\n") : block.type === "detail" ? `${block.label}: ${block.value}` : "").join("\n");
const starter = () => contractStarter("waermekraft");

describe("v486 – Vertragsvorlage „Wärmekraft – Wärmepumpen-Leads“", () => {
  it("steht als mitgelieferte Vorlage zwischen Testphase und leerem Vertrag", () => {
    expect(CONTRACT_STARTERS.map((item) => item.kind)).toEqual(["leadliefervertrag", "testphase", "waermekraft", "ergoflix", "leer"]); // v532: Ergoflix
    expect(CONTRACT_STARTERS.find((item) => item.kind === "waermekraft")).toMatchObject({ label: "Wärmekraft – Wärmepumpen-Leads" });
    expect(CONTRACT_STARTERS.find((item) => item.kind === "waermekraft")!.hint).toContain("Wärmekraft holt die Wärmepumpen-Leads per Schnittstelle ab (seit Version 487)"); /* v487 */
  });

  it("Gliederung: § 1 bis § 11, Anlage 1 und 2, Datum und beide Unterschriften – der Kunde füllt nichts aus", () => {
    const { title, blocks } = starter();
    expect(title).toBe("Rahmenvertrag Wärmepumpen-Leads");
    expect(blocks.filter((block) => block.type === "heading").map((block) => (block as { text: string }).text)).toEqual([
      "Rahmenvertrag über die Lieferung von Wärmepumpen-Leads", "§ 1 Gegenstand", "§ 2 Lead-Kriterien", "§ 3 Bereitstellung zum Abholen" /* v487 */, "§ 4 Dubletten", "§ 5 Vergütung und Abrechnung", "§ 6 Reklamationen",
      "§ 7 Datenschutz und Einwilligung", "§ 8 Mengen, Liefergebiete, Pausen, Exklusivität", "§ 9 Vertraulichkeit und Haftung", "§ 10 Laufzeit und Kündigung", "§ 11 Schlussbestimmungen",
      "Anlage 1: Lead-Kriterien und Angaben je Lead", "Anlage 2: Abholen und Dubletten-Meldung" /* v487 */,
    ]);
    expect(blocks.filter((block) => block.type === "signature").map((block) => (block as { party: string }).party)).toEqual(["anbieter", "kunde"]);
    expect(blocks.some((block) => block.type === "parties")).toBe(true);
    expect(blocks.some((block) => block.type === "field")).toBe(false);
    expect(blocks[blocks.length - 1]).toMatchObject({ type: "signature", party: "kunde" });
  });

  it("Eckdaten: 45 € netto, Dubletten nur in Echtzeit über die Schnittstelle, wöchentlich mit 7 Tagen Zahlungsziel, außer Dubletten keine Reklamation", () => {
    const { blocks } = starter(); const all = plain(blocks);
    expect(detailValues(blocks)).toEqual({ abholtakt: "15 Minuten", dublettenfrist: "90 Tage", dublettenmeldung: "60 Minuten", preis: "45,00 €", zahlungsziel: "7 Tage", herkunft: "Tanesco Digital, Marke HausKompass", exklusivitaet: "Der Anbieter liefert jeden Lead nur an den Kunden.", kuendigungsfrist: "4 Wochen", abholadresse: "https://tanesco-leads-production.up.railway.app/api/v1/buyer/leads" }); /* v487: Abholen */
    for (const must of [
      "Der Kunde meldet eine Dublette ausschließlich über die Schnittstelle zurück – spätestens {{dublettenmeldung}} nach der Bereitstellung des Leads (Anlage 2).", "Später oder auf anderem Weg gemeldete Dubletten – z. B. per E-Mail oder Telefon – werden nicht berücksichtigt. Der Lead wird voll berechnet.",
      "Der Anbieter rechnet alle zwei Wochen ab: jeden zweiten Montag für die Leads der beiden Vorwochen (jeweils Montag bis Sonntag).", "(4) Zahlungsziel: {{zahlungsziel}} nach Zugang der Rechnung, ohne Abzug.", // v489: alle zwei Wochen statt wöchentlich
      "Außer Dubletten nach § 4 kann der Kunde keinen Lead reklamieren.", "Ein Lead gilt als geliefert, sobald er zum Abholen bereitsteht.", "Der Kunde holt die Leads mit seinem persönlichen Zugang (Token) ab.",
    ]) expect(all).toContain(must);
    const html = renderContractHtml(starter(), { mode: "unterschreiben", values: {} });
    expect(html).toContain("Der Kunde zahlt für jeden gelieferten Lead 45,00 € zuzüglich der gesetzlichen Umsatzsteuer.");
    expect(html).toContain("Zahlungsziel: 7 Tage nach Zugang der Rechnung, ohne Abzug."); expect(html).not.toContain("wöchentlich");
    expect(html).toContain("höchstens 90 Tage vor der Bereitstellung"); expect(html).toContain("spätestens 60 Minuten nach der Bereitstellung des Leads"); expect(html).toContain("mindestens alle 15 Minuten");
    expect(html).toContain("Die Kündigungsfrist beträgt 4 Wochen.");
  });

  it("Mengen: elf Gebiete, zusammen 1.360 je Monat, Darmstadt 40 km, sonst 50 km – grobe Richtwerte, gelieferte Leads werden trotzdem bezahlt", () => {
    expect(WAERMEKRAFT_GEBIETE).toHaveLength(11);
    expect(WAERMEKRAFT_GEBIETE.reduce((sum, area) => sum + area.menge, 0)).toBe(1360);
    expect(WAERMEKRAFT_GEBIETE.filter((area) => area.km !== 50).map((area) => [area.ort, area.km])).toEqual([["Darmstadt", 40]]);
    const all = plain(starter().blocks);
    for (const must of [
      "Frankfurt am Main: 250 Leads (Umkreis 50 km)", "Darmstadt: 150 Leads (Umkreis 40 km)", "Osnabrück: 130 Leads (Umkreis 50 km)", "Villingen-Schwenningen: 80 Leads (Umkreis 50 km)", "Zusammen sind das 1.360 Leads je Kalendermonat.",
      "Die Mengen sind grobe Richtwerte. Der Anbieter kann nicht garantieren, dass sie immer und ausnahmslos erreicht werden", "Jeder gelieferte Lead ist nach § 5 zu bezahlen, auch wenn die Menge nicht erreicht wird.",
      "Liegt er in mehreren Gebieten, zählt er für das nächstgelegene.",
    ]) expect(all).toContain(must);
  });

  it("Datenschutz: Nachweis bleibt beim Anbieter – an den Kunden gehen nie Nachweis, Aufnahmen, Gesprächsinhalte oder Angaben zu Mitarbeitern", () => {
    const all = plain(starter().blocks);
    for (const must of [
      "nach § 7a UWG auch für den Kunden fünf Jahre", "übermittelt der Anbieter ihn innerhalb von 3 Werktagen direkt an die anfragende Stelle", "Der Kunde selbst erhält weder den Nachweis noch Gesprächsaufnahmen oder Gesprächsinhalte.",
      "keine Angaben zu den Mitarbeitern des Anbieters", "Angaben zur Einwilligung, zum Gespräch und zu Mitarbeitern des Anbieters gehören nicht dazu", "Es liegt weder eine Auftragsverarbeitung noch eine gemeinsame Verantwortung vor.",
    ]) expect(all).toContain(must);
    expect(all).not.toMatch(/gibt ihn dem Kunden|Nachweis[^.]*an den Kunden|steht auf Anfrage zur Verfügung/);
  });

  it("Exklusivität vorbelegt (jeder Lead nur an den Kunden, Wunsch vom 11.12.) – nichts offen, kein Platzhalter im Vertrag; geleert muss sie vor dem Senden gewählt werden", () => {
    const { title, blocks } = starter();
    expect(missingDetails(blocks)).toEqual([]);
    expect(DETAIL_PRESETS.exklusivitaet).toEqual(["Der Anbieter liefert jeden Lead nur an den Kunden.", "Der Anbieter darf einen Lead auch an andere Unternehmen liefern, wenn der Interessent auch dafür eingewilligt hat."]);
    const emptied = blocks.map((block) => block.type === "detail" && block.key === "exklusivitaet" ? { ...block, value: "" } : block);
    expect(missingDetails(emptied)).toEqual(["Exklusivität"]);
    const html = renderContractHtml({ title, blocks }, { mode: "unterschreiben", values: { firma: "Beispielfirma GmbH", anbieterFirma: "Beispielanbieter" } });
    expect(html).not.toContain("{{");
    expect(html).toContain("(6) Exklusivität: Der Anbieter liefert jeden Lead nur an den Kunden.");
    expect(html).toContain("Anlage 2: Abholen und Dubletten-Meldung"); expect(html).toContain("GET https://tanesco-leads-production.up.railway.app/api/v1/buyer/leads");
  });

  it("ohne KI: eine Beschreibung mit „Wärmekraft“ startet mit dieser Vorlage; die Hilfe kennt den Vertrag", () => {
    expect(fallbackContractFromPrompt("Rahmenvertrag mit Wärmekraft über Wärmepumpen-Leads").title).toBe("Rahmenvertrag Wärmepumpen-Leads");
    expect(fallbackContractFromPrompt("Testphase für PV-Leads").title).toContain("Testphase");
    expect(helpAnswer("Wo finde ich den Vertrag für Wärmekraft?")).toContain("„Wärmekraft – Wärmepumpen-Leads“ (seit Version 486)");
    expect(helpAnswer("Wie lege ich Wärmekraft als Kunde an?")).toContain("eigene Vorlage für die Gespräche");
  });
});
