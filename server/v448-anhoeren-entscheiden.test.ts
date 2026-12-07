import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { passOnOverview, stopPassOn, type OrderRoute } from "../shared/order-route";

/**
 * v448 – Wünsche vom 07.12.:
 * 1. „Du musst unten die Felder der Einarbeitung und die Aufnahme zusammen machen – wenn der Agent die Maske öffnet, muss er sonst immer
 *    runter scrollen. Das ist nicht gut von der Haptik her.“
 * 2. „Ich hab hier die Kette ausgemacht, aber unten erscheinen noch Dinge – hab eingestellt ‚endet hier‘.“
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v448 – Aufnahme und Entscheidung in einem Kasten", () => {
  const page = read("../client/src/components/CallQaWorkspace.tsx");
  const at = (needle: string) => { const index = page.indexOf(needle); expect(index, needle).toBeGreaterThan(-1); return index; };

  it("im Feld oben: erst die Aufnahme, darunter die Entscheidung – Einarbeitung, Memo, Knöpfe, KI-Notiz, Notiz zur Entscheidung", () => {
    const order = [
      at('<section className="gq-stage gq-call-stage" aria-label="Ergebnis des Gesprächs">'), at('<div className="gq-call-side">'), at('<div className="gq-player">'),
      at('{!agentView && <div className="gq-decide" role="group" aria-label="Entscheidung">'), at('<b className="gq-decide-title">Entscheidung</b>'),
      at("{(training || locked) && <div className={`tr-advice ${locked ? \"is-locked\" : \"\"}`}>"), at('{dialer?.note && <div className="gq-memo"'), at('<div className="gq-decide-row">'),
      at("{pending && aiView && <DisagreementBox"), at('<Input className="gq-decide-input"'), at('<p className="gq-decided-at">'), at("<CallAiNotes items={aiNotes} canEdit onChanged={refresh} />"),
      at('<dl className="gq-call-facts">'), at('<div className="gq-call-notes">'), at('<section className="surface-panel operations-panel gq-panel gq-lead-panel" aria-label="Lead zu diesem Gespräch">'),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // das Feld oben endet erst nach der Zusammenfassung – Kasten und Entscheidung stehen darin
    const stageEnd = page.indexOf("</section>", at('<div className="gq-call-notes">')); expect(stageEnd).toBeLessThan(at("gq-lead-panel"));
    expect(page.indexOf('className="gq-choices"')).toBeLessThan(stageEnd); expect(page.split('className="gq-choices"').length).toBe(2); // die Knöpfe gibt es nur einmal
  });

  it("darunter „Lead zu diesem Gespräch“: was die Entscheidung bewirkt, der Lead und die Werkzeuge", () => {
    const lead = page.slice(at("gq-lead-panel"), page.indexOf("</section>", at("gq-lead-panel")));
    expect(lead).toContain("<h2>Lead zu diesem Gespräch</h2>"); expect(lead).toContain("Freigeben setzt den Lead auf „Freigegeben“"); expect(lead).toContain('<p className="gq-lead-line">');
    expect(lead).toContain('<div className="gq-decide-foot">'); expect(lead).not.toContain("gq-choices");
  });

  it("Gestaltung: zwei Spalten, rechts der Kasten – ist das Feld schmal, steht der Kasten direkt unter dem Ergebnis, vor den Angaben", () => {
    const css = read("../client/src/gespraeche.css");
    expect(css).toContain(".gq-call-stage{container-type:inline-size}");
    expect(css).toContain('grid-template-areas:"main side" "facts side" "notes side"');
    expect(css).toContain('@container (max-width:900px){\n  .gq-call-top{grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "side" "facts" "notes"');
    expect(css).toContain(".gq-call-side .gq-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}");
    expect(css).not.toContain("@media(max-width:1100px){\n  .gq-call-top");
  });

  it("beim Öffnen steht das Gespräch oben im Fenster – einmal je Gespräch; die Notiz hat einen kurzen Platzhalter", () => {
    expect(page).toContain("const detailTop = useRef<HTMLDivElement>(null); const loaded = Boolean(call.data);");
    expect(page).toContain('useEffect(() => { if (loaded) detailTop.current?.scrollIntoView?.({ block: "start" }); }, [loaded]);');
    expect(page).toContain('return <div ref={detailTop} className="grid gap-4 gq-detail">');
    expect(at("const detailTop = useRef")).toBeLessThan(at("if (call.error) return")); // vor dem ersten „return“ – Regeln der Hooks
    expect(read("../client/src/gespraeche.css")).toContain(".gq-detail{scroll-margin-top:12px}");
    expect(page).toContain('placeholder="Notiz zur Entscheidung (optional)" title="Geht mit dem Klick auf eine Entscheidung oben mit"');
  });

  it("die Hilfe sagt, wo man entscheidet", () => {
    for (const question of ["Wo entscheide ich bei einem Gespräch?", "Muss ich zum Freigeben runter scrollen?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Rechts oben steht ein Kasten mit „Aufnahme anhören“ und direkt darunter „Entscheidung“");
    }
  });
});

describe("v448 – Lieferkette ohne zweite Station: keine Übersicht", () => {
  const base = { geoCountry: null, geoMode: "landesweit", geoValues: [], maxLeads: null, fieldFilters: [], excludedSupplierIds: [], excludedBuyerUserIds: [], excludeAutomationDuplicates: false, phoneFilter: "all", maxLeadAgeMinutes: null };
  type Stop = OrderRoute["stops"][number];
  const order = (reclaim: string[]) => stopPassOn({ stop: base, orderStop: true, api: true, reclaim: { forwarding: reclaim, total: 31 }, order: { area: "Landesweit", days: "Mo–Sa" } });
  const stop = (position: number, passOn: Stop["passOn"], extra: Partial<Stop> = {}): Stop => ({ position, buyerName: `Käufer ${position}`, unitPrice: 0, active: true, orderStop: position === 1, maxLeads: null, passOn, ...extra });

  it("wie im Bildschirmfoto vom 07.12. (Namen erfunden): zwei Sparten mit nur Station 1 – nichts weiterzugeben, also keine Übersicht", () => {
    expect(passOnOverview([{ active: true, stops: [stop(1, order([]))] }, { active: true, stops: [stop(1, order(["Dublette"]))] }], ["Wärmepumpe", "Photovoltaik"])).toEqual([]);
  });
  it("eine zweite Station, die aus ist, zählt nicht – eine eingeschaltete zweite Station bringt die Übersicht zurück", () => {
    expect(passOnOverview([{ active: true, stops: [stop(1, order([])), stop(2, order([]), { active: false, orderStop: false })] }])).toEqual([]);
    const lines = passOnOverview([{ active: true, stops: [stop(1, order([]))] }, { active: true, stops: [stop(1, order([])), stop(2, stopPassOn({ stop: base, api: false, reclaim: { forwarding: [], total: 31 } }), { orderStop: false })] }], ["Wärmepumpe", "Photovoltaik"]);
    expect(lines[0].where).toBe("Jede Station"); expect(lines[0].items.map((item) => item.text)).toEqual(["Käufer hat den Kontakt schon"]);
  });
  it("die Hilfe erklärt es – und wo man „endet hier“ je Station einstellt", () => {
    for (const question of ["Ich hab die Kette ausgemacht, aber unten erscheinen noch Dinge", "Wann geht ein Lead zur nächsten Station?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Hat die Kette nur Station 1 (keine weitere eingeschaltete Station), gibt es nichts weiterzugeben");
      expect(answer, question).toContain("„Kette bearbeiten“ → Station anklicken → „Wenn der Kunde reklamiert“");
    }
  });
});
