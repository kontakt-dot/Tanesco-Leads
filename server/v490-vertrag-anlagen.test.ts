import { describe, expect, it } from "vitest";
import { contractStarter, renderContractHtml } from "../shared/contracts";

/**
 * Version 490 – Durchsicht des Wärmekraft-Vertrags (11.12., „check mal ab, ob es passt“): Die Adresse zum Abholen stand in Anlage 2 zwischen
 * „Die Antwort sagt:“ und der Liste der Antworten; Anlage 1 nannte noch die „Schnittstellen-Dokumentation des Kunden“ (seit v487 holt Wärmekraft bei
 * uns ab) und andere Schreibweisen als die Felder vom Dialer; das Datum stand allein unten auf der vorletzten Seite.
 */
const blocks = () => contractStarter("waermekraft").blocks as Array<Record<string, any>>;
const at = (list: Array<Record<string, any>>, text: string) => list.findIndex((block) => String(block.text ?? (block.items ?? []).join("\n")).includes(text));

describe("v490 – Wärmekraft-Vertrag: Anlagen und letzte Seite", () => {
  it("Anlage 2: Absatz (1), dann die Adresse, dann Absatz (2) mit „Die Antwort sagt:“ direkt vor der Liste 200/403/404/409", () => {
    const list = blocks();
    const one = at(list, "(1) Der Kunde holt die Leads verschlüsselt"); const two = at(list, "(2) Eine Dublette meldet er mit POST");
    expect(one).toBeGreaterThan(0); expect(list[one + 1]).toMatchObject({ type: "detail", key: "abholadresse" });
    expect(two).toBe(one + 2); expect(String(list[two].text).endsWith("Die Antwort sagt:")).toBe(true);
    expect(list[two + 1]).toMatchObject({ type: "bullets" }); expect(list[two + 1].items[0]).toBe("200: Dublette angenommen – der Lead wird nicht berechnet.");
  });

  it("Anlage 1: Schreibweisen wie vom Dialer und beim Abholen; Feldnamen aus der Beschreibung der Schnittstelle des Anbieters", () => {
    const html = renderContractHtml(contractStarter("waermekraft"), { mode: "unterschreiben", values: {} });
    expect(html).toContain("Haustyp: freistehend, Doppelhaushälfte, Reihenmittelhaus, Reihenendhaus, keine Angabe");
    expect(html).toContain("Wärmepumpe und Solar: Ja, Nein, Beides, Weiß nicht");
    expect(html).toContain("Beim Abholen stehen diese Angaben unter „answers“ – mit den Feldnamen und Antworten aus der Beschreibung der Schnittstelle des Anbieters.");
    expect(html).not.toContain("Schnittstellen-Dokumentation des Kunden"); expect(html).not.toContain("freistehendes Haus");
  });

  it("Letzte Seite: Seitenumbruch vor dem Datum – Datum und beide Unterschriften stehen zusammen", () => {
    const list = blocks(); const date = list.findIndex((block) => block.type === "date");
    expect(list[date - 1]).toMatchObject({ type: "pagebreak" });
    expect(list.slice(date).map((block) => block.type)).toEqual(["date", "signature", "signature"]);
  });

  it("bleibt: 90 Tage Dubletten-Zeitraum, Datum des früheren Eingangs auf Anfrage, Token-Verlust, Bundesnetzagentur", () => {
    const html = renderContractHtml(contractStarter("waermekraft"), { mode: "unterschreiben", values: {} });
    for (const must of ["höchstens 90 Tage vor der Bereitstellung", "Auf Anfrage nennt der Kunde für eine gemeldete Dublette das Datum des früheren Eingangs.", "Der Kunde hält seinen Token geheim und meldet einen Verlust sofort.", "Verlangt die Bundesnetzagentur, ein Gericht oder der Interessent selbst den Nachweis"]) expect(html, must).toContain(must);
  });
});
