import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { passOnOverview, stopPassOn, type OrderRoute, type PassOn } from "../shared/order-route";

/**
 * v447 – Wünsche vom 07.12. zur Zeile „Lieferkette“ der Auslieferungen: „Wieso stehen hier so viele Dinge bei den Weitergaben?“ und
 * „Schreib es einfacher und übersichtlicher“. Am Pfeil nach jeder Station standen die Stichwörter („weiter bei Dublette · Liefertag · Absage ·
 * Reklamation“), bei jeder Station und jeder Sparte noch einmal. Jetzt steht einmal unter der Kette, wann ein Lead zur nächsten Station geht –
 * in einfachen Worten und zusammengefasst: „Jede Station: …“, darunter „Station 1 zusätzlich: …“. Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base = { geoCountry: null, geoMode: "landesweit", geoValues: [], maxLeads: null, fieldFilters: [], excludedSupplierIds: [], excludedBuyerUserIds: [], excludeAutomationDuplicates: false, phoneFilter: "all", maxLeadAgeMinutes: null };
const none = { forwarding: [] as string[], total: 0 };
const onlyDuplicate = { forwarding: ["Dublette"], total: 31 };
type Stop = OrderRoute["stops"][number];
const stop = (position: number, passOn: PassOn[], extra: Partial<Stop> = {}): Stop => ({ position, buyerName: `Käufer ${position}`, unitPrice: 0, active: true, orderStop: position === 1, maxLeads: null, passOn, ...extra });
const view = (lines: ReturnType<typeof passOnOverview>) => lines.map((line) => [line.where, line.items.map((item) => item.text)]);

describe("v447 – jeder Grund hat einen kurzen Text", () => {
  it("in einfachen Worten – Stichwort und Satz bleiben", () => {
    const all = stopPassOn({ stop: { ...base, geoMode: "plz", geoValues: ["53"], maxLeads: 50, phoneFilter: "only_valid" }, orderStop: true, api: true, reclaim: onlyDuplicate, order: { area: "Landesweit", days: "Mo–Fr" } });
    expect(all.map((item) => [item.label, item.short])).toEqual([["Dublette", "Käufer hat den Kontakt schon"], ["Gebiet", "Gebiet passt nicht"], ["Liefertag", "kein Liefertag (geliefert wird Mo–Fr)"], ["Höchstmenge", "Höchstmenge erreicht"], ["Filter", "Filter passt nicht"], ["Absage", "Schnittstelle lehnt ab"], ["Reklamation", "Reklamation wegen „Dublette“"]]);
    expect(all.find((item) => item.key === "reklamation")!.detail).toBe("er reklamiert – bei 1 von 31 Gründen (Dublette)"); // der Satz wie bisher
  });
  it("Reklamation: ein oder zwei Gründe mit Namen, sonst die Zahl – „jede Reklamation“, wenn alle weitergehen", () => {
    const short = (forwarding: string[], total: number) => stopPassOn({ stop: base, api: false, reclaim: { forwarding, total } }).find((item) => item.key === "reklamation")?.short;
    expect(short(["Dublette", "Storno"], 9)).toBe("Reklamation wegen „Dublette“ oder „Storno“");
    expect(short(["A", "B", "C"], 9)).toBe("Reklamation aus 3 Gründen"); expect(short(["A", "B", "C"], 3)).toBe("jede Reklamation");
    expect(short([], 9)).toBeUndefined(); // bei keinem Grund endet der Lead dort – dann steht nichts
  });
});

describe("v447 – die Übersicht unter der Kette", () => {
  // wie im Bildschirmfoto vom 07.12. (Namen erfunden): Station 1 mit Liefertagen und Schnittstelle, danach zwei Stationen, nur „Dublette“ geht nach einer Reklamation weiter
  const first = stopPassOn({ stop: base, orderStop: true, api: true, reclaim: onlyDuplicate, order: { area: "Landesweit", days: "Mo–Fr" } });
  const later = stopPassOn({ stop: base, api: false, reclaim: onlyDuplicate });
  const chain = (extra: Partial<Stop> = {}) => [stop(1, first), stop(2, later, extra), stop(3, later)];

  it("was überall gilt, steht einmal in „Jede Station“ – der Rest darunter („Station 1 zusätzlich“)", () => {
    const lines = passOnOverview([{ active: true, stops: chain() }, { active: true, stops: chain() }], ["Wärmepumpe", "Photovoltaik"]);
    expect(view(lines)).toEqual([["Jede Station", ["Käufer hat den Kontakt schon", "Reklamation wegen „Dublette“"]], ["Station 1 zusätzlich", ["kein Liefertag (geliefert wird Mo–Fr)", "Schnittstelle lehnt ab"]]]);
    // statt 16 Stichwörtern (2 Sparten × 3 Stationen) stehen 4 Gründe da
    expect(lines.flatMap((line) => line.items)).toHaveLength(4);
  });

  it("beim Drüberfahren der ganze Satz – und woran man Dublette und Reklamation wegen „Dublette“ unterscheidet", () => {
    const [everywhere, extra] = passOnOverview([{ active: true, stops: chain() }]);
    expect(everywhere.items[0].title).toBe("Weiter zur nächsten Station, wenn der Käufer den Kontakt schon hat. Das prüft die Software vor dem Senden – der Käufer bekommt den Lead dann gar nicht.");
    expect(everywhere.items[1].title).toBe("Weiter zur nächsten Station, wenn der Käufer reklamiert – bei 1 von 31 Gründen (Dublette). Das ist erst nach dem Senden – und nur, wenn die Reklamation genehmigt wird. Bei den anderen Gründen endet der Lead an dieser Station. Ändern: „Kette bearbeiten“ → Station anklicken → „Wenn der Kunde reklamiert“.");
    expect(extra.items[0].title).toBe("Weiter zur nächsten Station, wenn kein Liefertag ist oder eine Lieferpause läuft (geliefert wird Mo–Fr).");
    expect(extra.items[1].title).toBe("Weiter zur nächsten Station, wenn die Schnittstelle des Käufers den Lead ablehnt. Das passiert beim Senden – der Käufer hat den Lead dann nicht.");
  });

  it("gleicher Grund mit anderen Angaben (z. B. zwei Gebiete): eine Zeile – beim Drüberfahren je Station", () => {
    const area = (values: string[]) => stopPassOn({ stop: { ...base, geoMode: "plz", geoValues: values }, api: false, reclaim: none });
    const lines = passOnOverview([{ active: true, stops: [stop(1, first), stop(2, area(["53"])), stop(3, area(["80"]))] }]);
    expect(view(lines)).toEqual([["Jede Station", ["Käufer hat den Kontakt schon"]], ["Station 1 zusätzlich", ["kein Liefertag (geliefert wird Mo–Fr)", "Schnittstelle lehnt ab", "Reklamation wegen „Dublette“"]], ["Station 2 und 3 zusätzlich", ["Gebiet passt nicht"]]]);
    expect(lines[2].items[0].title).toBe("Weiter zur nächsten Station, wenn das Gebiet nicht passt (PLZ 53) (Station 2) oder das Gebiet nicht passt (PLZ 80) (Station 3).");
  });

  it("verschiedene Wege je Kategorie: die Kategorie steht dabei, wenn etwas nicht überall gleich ist", () => {
    const strict = stopPassOn({ stop: { ...base, maxLeads: 9 }, api: false, reclaim: onlyDuplicate });
    const lines = passOnOverview([{ active: true, stops: chain() }, { active: true, stops: [stop(1, first), stop(2, strict), stop(3, later)] }], ["Wärmepumpe", "Photovoltaik"]);
    expect(view(lines)).toEqual([["Jede Station", ["Käufer hat den Kontakt schon", "Reklamation wegen „Dublette“"]], ["Station 1 zusätzlich", ["kein Liefertag (geliefert wird Mo–Fr)", "Schnittstelle lehnt ab"]], ["Station 2 bei Photovoltaik zusätzlich", ["Höchstmenge erreicht"]]]);
    const other = stopPassOn({ stop: base, api: false, reclaim: { forwarding: ["Storno"], total: 31 } });
    const mixed = passOnOverview([{ active: true, stops: [stop(1, later), stop(2, later)] }, { active: true, stops: [stop(1, later), stop(2, other)] }], ["Wärmepumpe", "Photovoltaik"]);
    expect(view(mixed)).toEqual([["Jede Station", ["Käufer hat den Kontakt schon"]], ["Jede Station bei Wärmepumpe, Station 1 bei Photovoltaik zusätzlich", ["Reklamation wegen „Dublette“"]], ["Station 2 bei Photovoltaik zusätzlich", ["Reklamation wegen „Storno“"]]]);
  });

  it("ausgeschaltete Ketten und Stationen zählen nicht – über sie geht kein Lead; ohne Gründe keine Übersicht", () => {
    expect(passOnOverview([{ active: false, stops: chain() }])).toEqual([]);
    expect(passOnOverview([{ active: true, stops: [stop(1, first), stop(2, later, { active: false })] }])).toEqual([]); // v448: ohne zweite eingeschaltete Station keine Übersicht
    expect(view(passOnOverview([{ active: true, stops: [stop(1, first), stop(2, later, { active: false }), stop(3, later)] }]))).toEqual([["Jede Station", ["Käufer hat den Kontakt schon", "Reklamation wegen „Dublette“"]], ["Station 1 zusätzlich", ["kein Liefertag (geliefert wird Mo–Fr)", "Schnittstelle lehnt ab"]]]);
    expect(passOnOverview([{ active: true, stops: [stop(1, []), stop(2, [])] }])).toEqual([]);
    expect(passOnOverview([])).toEqual([]);
  });
});

describe("v447 – Oberfläche und Hilfe", () => {
  it("am Pfeil keine Stichwörter mehr – die Übersicht steht einmal unter der Kette", () => {
    const overview = read("../client/src/components/OrderOverview.tsx");
    expect(overview).toContain("<PassOnRules routes={routes} names={routes.map((route) => route.categoryIds.map(categoryLabel).join(\", \"))} />");
    expect(overview).toContain('<p className="order-route-rules-head">Wann ein Lead weitergeht</p>');
    expect(overview).toContain('<span className="order-route-pass" title={passOnSentence(items, last)}><ArrowRight className="order-route-arrow" aria-hidden="true" /></span>');
    expect(overview).not.toContain("order-route-why");
    const css = read("../client/src/bausteine.css"); expect(css).toContain(".order-route-rules{"); expect(css).not.toContain(".order-route-why");
  });
  it("die Hilfe erklärt die Übersicht – und den Unterschied der beiden „Dubletten“", () => {
    for (const question of ["Wieso stehen hier so viele Dinge bei den Weitergaben?", "Wann geht ein Lead zur nächsten Station?", "Was heißt Jede Station an der Lieferkette?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Wann ein Lead weitergeht");
      expect(answer, question).toContain("das prüft die Software vor dem Senden"); expect(answer, question).toContain("„Kette bearbeiten“ → Station anklicken → „Wenn der Kunde reklamiert“");
    }
  });
});
