import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { quotaWaitNote } from "../shared/quota-full";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 573 – zwei Handy-Bilder vom 28.12.:
 *  - 19:33 (Dashboard): „Dubletten-Anzeige für jeden Käufer einzeln, die gesamte Anzeige weg und erst Kunde, danach Umsatz“
 *  - 19:34 (Leads → „Kontingent voll“): „Was ist mit diesen Leads, werden die freigegeben – nein oder ja? Da müsste ja ein Datum dazu stehen“
 * Namen erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 573 – Dashboard: Dubletten je Käufer, keine Zeile für alle, erst Kunde dann Umsatz", () => {
  it("je Kunden-Zeile „… % angekommen · N Dubletten · N abgelehnt“ (anklickbar) – die Zeile für alle ist weg", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain('onClick={() => openFigure({ rowKey: null, figure: "duplicates", buyer: name, context: name })} title={`Welche Leads kannte ${name} schon?`}>{count(duplicates)} {duplicates === 1 ? "Dublette" : "Dubletten"}</button>');
    expect(board).toContain('onClick={() => openFigure({ rowKey: null, figure: "refused", buyer: name, context: name })} title={`Welche Leads hat ${name} abgelehnt?`}>{count(refused)} abgelehnt</button>');
    expect(board).not.toContain("{arrival}"); expect(board).not.toContain("beim Käufer angekommen{duplicatesOf(arrivedTotals)");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 573 (Handy-Bild vom 28.12., 19:33"));
    expect(block).toContain('.db-cust-row{grid-template-columns:30px minmax(0,1fr) auto;grid-template-areas:"mono name name" "mono money money" "mono leads paid" ". arrived arrived"}');
    expect(block).toContain('.db-cust-row{grid-template-columns:36px minmax(0,1fr);grid-template-areas:"mono name" "mono money" "mono leads" "mono paid" "mono arrived"}');
    expect(block).toContain(".db-cust-row .db-whom-sep{display:inline;color:var(--lt-muted)}"); // der Punkt ist zu sehen (allgemein ist .db-whom-sep ausgeblendet)
    expect(block.slice(0, block.indexOf("/* Version 573 (Bild vom 28.12., 19:34"))).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|var\(--lt-chip\)/i);
  });
});

describe("Version 573 – Leads unter „Kontingent voll“: an wen und wann sie rausgehen", () => {
  const wait = { who: "Beispiel Wärme GmbH" };
  it("„Geht raus: … – an …“, spätestens …; Nachliefern aus; liegt; noch ohne Plan", () => {
    expect(quotaWaitNote(wait, { who: "Beispiel Wärme GmbH", when: "Di, 29.12. ab 8 Uhr", deadline: "Donnerstag, 07.01.", state: "wartet" })).toEqual({
      short: "Geht raus: Di, 29.12. ab 8 Uhr – an Beispiel Wärme GmbH",
      long: "Freigegeben – wartet auf das Kontingent von Beispiel Wärme GmbH. Geht raus: Di, 29.12. ab 8 Uhr, spätestens Donnerstag, 07.01.. Steuern unter API Controlling → „Nachlieferung“ (jetzt ausliefern, an einen anderen Kunden, stoppen).", // v581
    });
    expect(quotaWaitNote(wait, { when: "Nachliefern ist in der Auslieferung aus – bitte selbst entscheiden", deadline: "–", state: "wartet" }).short).toBe("Geht nicht von selbst raus – Nachliefern ist aus");
    expect(quotaWaitNote({ ...wait, stopped: "2026-12-20T08:00:00Z" }, { when: "liegt seit 20.12.", deadline: "Sonntag, 20.12.", state: "liegt" }).short).toBe("Liegt seit 20.12. – geht nicht mehr von selbst raus");
    expect(quotaWaitNote(wait, null).short).toBe("Wartet auf das Kontingent von Beispiel Wärme GmbH");
  });
  it("die Leads-Liste holt dieselben Angaben wie API Controlling → „Kontingent voll“ und zeigt sie unter dem Status", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain("const quotaFull = trpc.leadops.quotaFullOverview.useQuery(undefined, { enabled: hasQuotaWait && !readOnly, retry: false, staleTime: 30_000 });");
    expect(leads).toContain("quotaNote: wait ? quotaWaitNote(wait, quotaPlan.get(lead.publicId) ?? null) : null,");
    expect(read("../client/src/components/LeadTable.tsx")).toContain('lead.quotaNote /* v573 */ ? <small className="lt-status-why is-quota" title={lead.quotaNote.long}>{lead.quotaNote.short}</small>');
  });
  it("„Leads exportieren“ mit dem Pfeil nach oben (Bild vom 28.12., 19:54) – „Leads importieren“ behält den Pfeil nach unten", () => {
    const leads = read("../client/src/components/LiveLeads.tsx");
    expect(leads).toContain('<Upload className="lt-export-icon" aria-hidden="true" />');
    expect(leads).toContain('<Download />}{isImporting ? "Import läuft …" : "Leads importieren"}');
  });
  it("Kunden-Liste: alle Profilbilder gleich groß – das Bild schrumpft bei langen Namen nicht mehr (Bild vom 28.12., 19:55)", () => {
    const css = read("../client/src/benutzer.css");
    const block = css.slice(css.indexOf("Version 573 (Handy-Bild vom 28.12., 19:55)"));
    expect(block).toContain(".bn-mono{flex:none;aspect-ratio:1/1}");
    expect(css).toContain(".bn-mono.is-small{width:38px;height:38px;");
  });
  it("Hilfe", () => {
    expect(helpAnswer("Was passiert mit den Leads unter Kontingent voll – gehen die raus?")).toContain("Seit Version 573");
    expect(helpAnswer("Kann ich die Dubletten je Käufer einzeln sehen?")).toContain("Seit Version 573");
  });
});
