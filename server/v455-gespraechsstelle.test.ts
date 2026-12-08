import { describe, expect, it } from "vitest";
import { consentQuote } from "../shared/opt-in";

/**
 * v455: Die Stelle aus dem Gespräch (Opt-in-Nachweis und seine Vorschau) endet am Satzende nach dem letzten Ja –
 * nicht mehr mitten im Wort. Gilt für Nachweise, die ab jetzt entstehen; gespeicherte bleiben, wie sie sind.
 */
describe("v455 – Stelle aus dem Gespräch endet am Satzende", () => {
  const start = "Agent: Guten Tag, hier ist HausKompass. Sind Sie einverstanden, dass wir Ihre Anfrage zu Photovoltaik an die Beispiel GmbH weitergeben und sie Sie anruft? Sie können das jederzeit widerrufen. Kunde: Ja, einverstanden.";

  it("hört nach dem Satz mit dem letzten Ja auf – der nächste Satz wird nicht angeschnitten", () => {
    const quote = consentQuote(`${start} Agent: Passt ein Termin bei Ihnen vor Ort? Kunde: Ja, gerne. Agent: Liegt Ihnen noch etwas am Herzen? Kunde: Nein, alles gut.`)!;
    expect(quote.startsWith("Sind Sie einverstanden, dass wir")).toBe(true);
    expect(quote.endsWith("Kunde: Ja, gerne.")).toBe(true); expect(quote).toContain("Ja, einverstanden"); expect(quote).not.toContain("Liegt Ihnen");
  });

  it("Abkürzungen und Zahlen beenden den Satz nicht", () => {
    const text = `${start} Agent: Wann passt es? Kunde: Ja, z. B. am 3. Dezember passt es gut. Agent: Dann notiere ich das so und wir sprechen später noch über alle weiteren Einzelheiten zu Ihrem Dach.`;
    expect(consentQuote(text)!.endsWith("Kunde: Ja, z. B. am 3. Dezember passt es gut.")).toBe(true);
  });

  it("ohne Satzzeichen endet sie am letzten ganzen Wort – mit „…“", () => {
    const quote = consentQuote("agent sind sie einverstanden, dass wir ihre anfrage weitergeben kunde ja das ist in ordnung und dann hätte ich noch eine frage zu dem dach und zu der heizung und zu allem anderen auch noch")!;
    expect(quote.endsWith(" …")).toBe(true); expect(quote).toContain("kunde ja das ist in ordnung"); expect(quote.slice(0, -2)).not.toMatch(/\s$/);
    const words = quote.slice(0, -2).split(" "); expect("agent sind sie einverstanden, dass wir ihre anfrage weitergeben kunde ja das ist in ordnung und dann hätte ich noch eine frage zu dem dach und zu der heizung und zu allem anderen auch noch".split(" ")).toEqual(expect.arrayContaining(words));
  });

  it("endet das Gespräch kurz nach dem Ja, bleibt alles wie bisher", () => {
    expect(consentQuote(start)!.endsWith("Kunde: Ja, einverstanden.")).toBe(true);
    expect(consentQuote("")).toBeNull();
  });
});
