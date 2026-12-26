import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { CONTACT_FILTERS, CONTACT_STATUS } from "../shared/partner-report";
import { WATTFOX_KIND, WATTFOX_STATUS_LEGEND } from "../shared/wattfox-webhook";

/**
 * Version 406 – Reiter „Plattformen“ kinderleicht (Wunsch 30.11.: „was heißt das hier Plattform 1 und geliefert 2 – verstehe das nicht“,
 * „mach es eindeutiger, kinderleicht alles“). Eine Sprache für die ganze Seite: Gesendet · Vorab abgelehnt · Angenommen · Offen · Anerkannt ·
 * Storniert · Ausgezahlt · Provision. Jede Zahl hat einen Satz, der den Partner nennt. Oben steht in Worten, welche Partner und welcher Zeitraum
 * gemeint sind – statt einer Kachel „Plattformen 1“. In der Liste der WattFox-Meldungen steht der Lead mit Namen vorn.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 406 – eine Sprache für die Seite „Plattformen“", () => {
  it("dieselben Wörter für den Stand eines Leads – auf der Karte, in der Liste der gesendeten Leads und bei WattFox", () => {
    expect(Object.values(WATTFOX_KIND).map((item) => item.label)).toEqual(["Offen", "Validiert" /* v559 */, "Ausgezahlt", "Storniert", "Unbekannt – zählt als offen"]);
    expect(WATTFOX_STATUS_LEGEND.map((item) => WATTFOX_KIND[item.kind].label)).toEqual(["Offen", "Validiert" /* v559 */, "Ausgezahlt", "Storniert"]);
    expect(CONTACT_STATUS.confirmed.label).toBe("Validiert") /* v559 */; expect(CONTACT_STATUS.pending.label).toBe("Noch ohne Antwort"); expect(CONTACT_STATUS.rejected.label).toBe("Abgelehnt"); expect(CONTACT_STATUS.duplicate.label).toBe("Dublette"); // v481: wie im Dashboard getrennt (bis v480 „Vorab abgelehnt“)
    expect(CONTACT_FILTERS.map((item) => item.label)).toEqual(["Alle", "Nur validiert", "Validiert, nicht ausgezahlt", "Nur ausgezahlt", "Nur storniert", "Nur offen", "Ohne Rückmeldung", "Nur Dubletten", "Nur abgelehnt"] /* v559: „validiert“; „Nur validiert“ auch mit ausgezahlten */);
    // in den Kurztexten am Konto steht der Stand weiter klein im Satz („Bestell-ID …: Offen → offen“)
    expect(read("./partner-accounts.ts")).toContain("${shown} → ${WATTFOX_KIND[call.kind].label.toLowerCase()}");
  });

  it("die Karte: zwei Blöcke in Worten, jede Zahl mit einem Satz, der den Partner nennt", () => {
    const report = read("../client/src/components/PartnerReport.tsx");
    expect(report).toContain('const who = own ? account.buyerName ?? "den Käufer" : partner;');
    expect(report).toContain('<section className="pr-block" aria-label="Gesendet"><h4>Was wir an {who} geschickt haben</h4>');
    expect(report).toContain('<section className="pr-block" aria-label="Ergebnis beim Partner"><h4>Was {who} daraus gemacht hat <span>Anteile von {count(c.accepted)} ausgelieferten'); // v481: „ausgeliefert“ wie im Dashboard
    expect(report).toContain("(hatte ${who} schon)"); expect(report).not.toContain("hatte {who} schon – kein Geld dafür"); expect(report).toContain("· dafür zahlt {who}"); expect(report).toContain("· {who} entscheidet noch"); // v481: „hatte … schon“ nur bei Dubletten
    // die Anteile im zweiten Block alle von den angenommenen – mit „noch ohne Rückmeldung“ zusammen 100 %
    expect(report).toContain("share(c.confirmed, c.accepted)"); expect(report).toContain("share(c.cancelled, c.accepted)"); expect(report).not.toContain("share(c.confirmed, c.rated)");
    // die alten Wörter stehen nicht mehr auf der Karte
    for (const old of ['aria-label="Zustellung"', "Bewertung durch den Partner", 'label="Geliefert"', 'label="Qualifiziert"', "Rückkanal", 'title="Kontakte"', "Kategorien beim Partner", "Kontakte werden geladen"]) expect(report, old).not.toContain(old);
  });

  it("oben: in Worten, welche Partner und welcher Zeitraum – keine Kachel „Plattformen 1“ mehr; die Leiste folgt dem Weg der Leads", () => {
    const report = read("../client/src/components/PartnerReport.tsx");
    expect(report).toContain('<p className="pr-rail-cap">{one ? <b>{partnerNames}</b> : <><b>Alle {count(cards.length)} zusammen:</b> {partnerNames}</>}{" "}<span>{rangeText}</span></p>'); // mit Leerzeichen – Vorleseprogramme lesen „… Energie 01.11.2026“
    expect(report).not.toContain("<Cable aria-hidden=\"true\" /> Plattformen</span>");
    for (const tile of ["<Send aria-hidden=\"true\" /> Gesendet</span>", "<Inbox aria-hidden=\"true\" /> Ausgeliefert</span>" /* v481: wie im Dashboard */, "<BadgeCheck aria-hidden=\"true\" /> Validiert</span>" /* v559 */, "<Wallet aria-hidden=\"true\" /> Provision</span>"]) expect(report).toContain(tile);
    expect(report).toContain('aria-label="Alle Partner zusammen"');
  });

  // v502 (Wunsch vom 13.12.: „nur noch das tracken, was tatsächlich über unsere Plattform rausgeht“): „ohne Lead bei uns“ / „Direkt bei … eingeliefert“ sind weg
  it("zum Aufklappen in der Reihenfolge des Wegs: Gesendete Leads, Stornogründe, Kategorien, Kampagnen, Meldungen von WattFox", () => {
    const report = read("../client/src/components/PartnerReport.tsx"); const folds = report.slice(report.indexOf('<div className="pr-folds">'));
    expect(report).not.toContain("directWord"); expect(report).not.toContain("ohne Lead bei uns"); expect(report).not.toContain("card.direct");
    const order = ['<Fold title="Gesendete Leads"', '<Fold title="Stornogründe"', "<Fold title={`Kategorien bei ${who}`}", '<Fold title="Kampagnen (wie auf der Gutschrift)"', "<WattfoxFold "].map((needle) => folds.indexOf(needle));
    expect(order.every((at) => at >= 0)).toBe(true); expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(report).toContain('<th>Lead</th><th>Ort</th><th>Kategorie</th><th>Käufer</th><th>Gesendet am</th><th>Stand</th><th>Stornogrund</th>');
  });

  it("Meldungen von WattFox: der Lead mit Namen vorn, dann Bestell-ID, Zeit, Stand bei uns und was WattFox schreibt", () => {
    const connect = read("../client/src/components/WattfoxConnect.tsx");
    expect(connect).toContain("<span>Meldungen von WattFox</span>"); expect(connect).not.toContain("<span>Verbindung zu WattFox</span>");
    expect(connect).toContain("<thead><tr><th>Lead</th><th>Bestell-ID</th><th>Gemeldet am</th><th>Stand</th><th>WattFox schreibt</th><th className=\"num\">Provision</th></tr></thead>");
    expect(connect).toContain("<b>{row.leadName || row.leadPublicId}</b>"); expect(connect).toContain("Wartet auf die erste Meldung von WattFox.");
    const accounts = read("./partner-accounts.ts");
    expect(accounts).toContain("firstName: leads.firstName, lastName: leads.lastName, company: leads.company })");
    expect(accounts).toContain('leadName: row.publicId ? [row.firstName, row.lastName].filter(Boolean).join(" ") || row.company || null : null');
  });

  it("die Hilfe spricht dieselbe Sprache", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "integrationen-statistik")!;
    expect(topic.answer).toContain("Seit Version 406 überall dieselben Wörter: Gesendet · Vorab abgelehnt · Angenommen · Offen · Validiert · Storniert · Ausgezahlt · Provision"); // v559: „validiert“
    expect(topic.answer).toContain("Block „Was wir an … geschickt haben“"); expect(topic.answer).not.toContain("Transaktionen ohne unsere Zustellung");
    expect(helpAnswer("Was heißt bei den Plattformen oben Gesendet und Angenommen?")).toContain("Über der Leiste steht, welche Partner und welcher Zeitraum gemeint sind");
    expect(HELP_TOPICS.find((item) => item.id === "wattfox-webhook")!.answer).toContain("„Meldungen von WattFox“ (hieß bis Version 405 „Verbindung zu WattFox“)");
  });

  it("Gestaltung: eigener Block für Version 406 – nur Tokens, kein Rosa", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 406"));
    expect(block).toContain(".pr-rail-cap{"); expect(block).toContain(".pr-rail-cap b{font-weight:680;color:var(--lt-ink)}");
    expect(block).not.toMatch(/pink|rosa|#ec4899|#f9a8d4|#db2777/i);
  });
});
