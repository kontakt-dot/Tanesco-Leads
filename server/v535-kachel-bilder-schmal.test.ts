/**
 * v535 – Wünsche vom 21.12.: 20:08 „… da wo du jetzt die Initialen genommen hast der Kunden (WH, AH, WA), mach dort das Profilbild rein, welches ich auch sowieso bei
 * Kunden angelegt habe“; 20:09 „… alles auch etwas schmaler. Das geht viel zu breit nach unten. Wenn wir noch mehrere Kunden reinmachen, ist diese Liste viel zu groß.“
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 535 – Profilbilder und eine schmale Liste in „Ausgelieferte Leads“", () => {
  it("Profilbild des Kunden wie unter „Kunden“ (über Firma oder Name); lädt es nicht, bleibt das Kürzel darunter", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain('import { useBuyerAvatar } from "./AvatarUpload";');
    expect(page).toContain("const buyerPicture = useBuyerAvatar();");
    expect(page).toContain("const picture = buyerPicture(null, row.name, true);");
    expect(page).toContain('{picture ? <img className="db-cust-pic" src={picture} alt="" decoding="async" draggable={false} onError={(event) => { event.currentTarget.style.display = "none";'); // v570: in den Umsatz-Kacheln
  });

  it("ab sieben Kunden je Seite die ersten fünf – der Rest auf Klick („+ n weitere anzeigen“ / „Weniger anzeigen“)", () => {
    const page = read("../client/src/components/LiveDashboard.tsx");
    expect(page).toContain("const long = rows.length >= 7; const shown = long && !whomOpen[side] ? rows.slice(0, 5) : rows;");
    expect(page).toContain('{whomOpen[side] ? "Weniger anzeigen" : `+ ${(rows.length - 5).toLocaleString("de-DE")} weitere anzeigen`}');
    expect(page).toContain('<button type="button" className="db-whom-more" aria-expanded={Boolean(whomOpen[side])}');
  });

  it("Gestaltung: flach statt Kästen, kleines Bild, Zahl rechts, die Trennlinie zeigt den Anteil – nur Farben aus dem Schema", () => {
    const css = read("../client/src/bausteine.css"); const part = css.slice(css.indexOf("/* Version 534"));
    expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(part).toContain(".db-split-whom>.db-whom-row{position:relative;display:grid;grid-column:1/-1;grid-template-columns:24px minmax(0,1fr) auto;");
    expect(part).toContain(".db-whom-pic{grid-area:mono;align-self:center;position:relative;z-index:1;display:block;width:24px;height:24px;");
    expect(part).toContain(".db-whom-line{position:absolute;left:32px;right:0;bottom:-1px;height:2px;");
    const own = part.indexOf("/* Version 536") > 0 ? part.slice(0, part.indexOf("/* Version 536")) : part; // v541: nur der eigene Block – spätere Blöcke (z. B. der Wochenstand) dürfen Kästen haben
    expect(own).not.toContain("border-radius:12px"); // keine Kästen mehr je Kunde
  });
});
