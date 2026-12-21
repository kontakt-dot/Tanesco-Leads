/**
 * v532 – Wunsch vom 21.12., 16:17 (Angebot an Ergoflix vom 13.10.2026 als PDF): „Ich will, dass du bei uns in der Vertragsvorlage auch das hier als Vertrag
 * anlegst, wie gesagt, für Ergoflix.“ Die Vorlage übernimmt Leistungen, Preise und die Angebotsbedingungen 1–6 – ohne Bankverbindung, Steuernummern und
 * Namen von Personen. Kein Rechtsrat.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTRACT_STARTERS, contractStarter, fallbackContractFromPrompt, missingDetails, renderContractHtml, type ContractBlock } from "../shared/contracts";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const textOf = (blocks: ContractBlock[]) => blocks.map((block) => block.type === "text" || block.type === "heading" ? (block as { text: string }).text : block.type === "bullets" ? (block as { items: string[] }).items.join("\n") : "").join("\n");

describe("Version 532 – Vertragsvorlage „Ergoflix – Testphase Rollator & Elektrorollstuhl“", () => {
  it("steht unter den mitgelieferten Vorlagen – nach Wärmekraft, vor dem leeren Vertrag", () => {
    expect(CONTRACT_STARTERS.map((item) => item.kind)).toEqual(["leadliefervertrag", "testphase", "waermekraft", "ergoflix", "leer"]);
    const entry = CONTRACT_STARTERS.find((item) => item.kind === "ergoflix")!;
    expect(entry.label).toBe("Ergoflix – Testphase Rollator & Elektrorollstuhl");
    expect(entry.hint).toContain("bis zu 100 Rollator-Leads zu 30 € netto, dazu 20 Elektrorollstuhl-Leads kostenlos");
  });

  it("Inhalt wie im Angebot: Leistungen, Preise, Angaben je Lead, Bedingungen 1–6 – alle Angaben vorbelegt", () => {
    const { title, blocks } = contractStarter("ergoflix");
    expect(title).toBe("Testphase Rollator- und Elektrorollstuhl-Leads");
    expect(blocks.filter((block) => block.type === "heading").map((block) => (block as { text: string }).text)).toEqual([
      "Vereinbarung über eine Testphase: Rollator- und Elektrorollstuhl-Leads", "§ 1 Gegenstand", "§ 2 Leistungen und Vergütung", "§ 3 Angaben je Lead", "§ 4 Lieferung über die Schnittstelle",
      "§ 5 Datenschutz und Einwilligung", "§ 6 Haftung", "§ 7 Laufzeit und Beendigung", "§ 8 Vertraulichkeit und Schlussbestimmungen",
    ]);
    // jeder Platzhalter hat seine Angabe – alle vorbelegt
    const all = textOf(blocks); const keys = new Set(blocks.filter((block) => block.type === "detail").map((block) => (block as { key: string }).key));
    for (const match of all.matchAll(/\{\{(\w+)\}\}/g)) expect(keys.has(match[1]), match[1]).toBe(true);
    expect(missingDetails(blocks)).toEqual([]);
    for (const must of [
      "Ein Lead garantiert weder Erreichbarkeit noch Vertragsabschluss, Rezept, Kostenübernahme oder Umsatz.",
      "Vor dem Start sendet der Anbieter kostenfreie, als Test gekennzeichnete Leads mit künstlichen Daten", "Ist die Schnittstelle gestört, darf der Anbieter Leads sicher zwischenspeichern und später erneut übertragen.",
      "Art. 6 Abs. 1 lit. a und Art. 9 Abs. 2 lit. a DSGVO", "Weiterverkauf, Weitergabe oder Nutzung für andere Werbezwecke sind ohne zusätzliche Rechtsgrundlage untersagt.",
      "Der Anbieter übernimmt keine Gewähr für wirtschaftlichen Erfolg, Abschlussquote, medizinische Eignung oder Kostenübernahme.",
      "Bereits ordnungsgemäß gelieferte Rollator-Leads bleiben auch bei einer vorzeitigen Beendigung vergütungspflichtig.", "Beide Parteien können die Testphase jederzeit in Textform und ohne Kündigungsfrist beenden.",
      "Krankheitsbild", "Budget", "Rezept bzw. Krankenkasse", "Pflegegrad", "Geburtsdatum",
    ]) expect(all).toContain(must);
    const html = renderContractHtml({ title, blocks }, { mode: "unterschreiben", values: {} });
    expect(html).toContain("bis zu 100 qualifizierte Rollator-Leads bereit."); expect(html).toContain("Der Kunde zahlt 30,00 € zuzüglich der gesetzlichen Umsatzsteuer je ordnungsgemäß geliefertem Rollator-Lead.");
    expect(html).toContain("zusammen höchstens 3.000,00 € zuzüglich Umsatzsteuer"); expect(html).toContain("20 qualifizierte Elektrorollstuhl-Leads kostenfrei");
    expect(html).toContain("Die Testphase läuft vom 30.11.2026 bis zum 31.12.2026 und endet dann von selbst."); expect(html).toContain("ist der Gerichtsstand Wiesbaden.");
  });

  it("Nachweis, Aufnahmen, Gesprächsinhalte und Angaben zu Mitarbeitern gehen nie an den Kunden; keine Bank- oder Steuerdaten in der Vorlage", () => {
    const all = textOf(contractStarter("ergoflix").blocks);
    expect(all).toContain("Der Kunde erhält keine Gesprächsaufnahmen, keine Gesprächsinhalte, keinen Einwilligungsnachweis und keine Angaben zu den Mitarbeitern des Anbieters.");
    expect(all).toContain("übermittelt der Anbieter ihn direkt an die anfragende Stelle. Der Kunde selbst erhält den Nachweis nicht.");
    const source = read("../shared/contracts.ts"); const part = source.slice(source.indexOf("function ergoflixStarter("), source.indexOf("/** Vorlagen – fertige Rahmen"));
    expect(part.length).toBeGreaterThan(1000);
    expect(part).not.toMatch(/IBAN|BIC|Steuernummer|USt-IdNr|Herrn|\bDE\d{9}\b/);
  });

  it("„Vertrag mit KI“ ohne KI: das Stichwort Ergoflix (oder Rollator) nimmt diese Vorlage; Server nimmt die neue Art an", () => {
    expect(fallbackContractFromPrompt("Testphase für Ergoflix").title).toBe("Testphase Rollator- und Elektrorollstuhl-Leads");
    expect(fallbackContractFromPrompt("Rollator-Leads im Dezember").title).toBe("Testphase Rollator- und Elektrorollstuhl-Leads");
    expect(fallbackContractFromPrompt("Testphase für Photovoltaik").title).toBe("Vereinbarung über eine Testphase");
    const routers = read("./routers.ts");
    expect(routers.split('z.enum(["leadliefervertrag", "testphase", "waermekraft", "ergoflix" /* v532 */, "leer"])').length - 1).toBe(2);
  });

  it("Hilfe: „Wo ist der Vertrag für Ergoflix?“", () => {
    expect(helpAnswer("Wo ist der Vertrag für Ergoflix?")).toContain("Vertragsvorlage „Ergoflix – Testphase Rollator & Elektrorollstuhl“ (seit Version 532)");
  });
});
