import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 524 – Wünsche vom 17.12.:
 *  • 15:25 (Bild Aroundhome, Kontingente): „mach die Zahlen hier alle gleich groß“
 *  • 15:26: „mach Aufnahmen testen zurück zu Dialer und Bewertung und benenne das um – da ist ja mehr als Dialer und Bewertung, gib dem einen neuen Namen“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../client/src/components/CallQaWorkspace.tsx");

describe("Version 524 – „Einrichtung“ statt „Dialer & Bewertung“, „Aufnahmen testen“ dort", () => {
  it("der Knopf oben heißt „Einrichtung“; sichtbar steht nirgends mehr „Dialer & Bewertung“", () => {
    expect(page).toContain('onClick={() => go("einstellungen", null)}>Controlling<DeviationsCount /></Button>'); // v528: „Controlling“ statt „Einrichtung“
    // nur noch in Kommentaren (Geschichte) – nicht in Texten, die man sieht
    const visible = page.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(visible).not.toContain("Dialer & Bewertung");
    for (const file of ["AgentAliasSettings", "CallAiChip", "CallAiFeedback", "DatabaseStorage", "UsageStorage", "CallTraining"]) {
      const text = read(`../client/src/components/${file}.tsx`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
      expect(text, file).not.toContain("Dialer & Bewertung");
    }
    expect(page).toContain("Alias-Namen verwaltest du unter „Controlling“ → „Alias-Namen“"); expect(page).toContain('"Standard aus „Controlling“"'); // v528: „Controlling“
    expect(page).toContain("KI-Abweichungen offen – unter „Controlling“ → „KI-Abweichungen“"); // v528
  });
  it("„Aufnahmen testen“ ist ein Punkt in „Einrichtung“ – kein Knopf und kein Fenster mehr über der Liste der Gespräche", () => {
    expect(page).not.toContain("setShowImport"); expect(page).not.toContain("<DialogTitle>Aufnahmen testen</DialogTitle>");
    expect(page).toContain('["abweichungen", MessageSquareWarning, DEVIATIONS_AREA], ["aufnahmen", Upload, IMPORT_AREA], ["testen", FlaskConical, "Ausprobieren"]');
    expect(page).toContain('const IMPORT_AREA = "Aufnahmen testen";'); expect(page).toContain('aufnahmen: "Datei oder Link",');
    expect(page).toContain('{tab === "aufnahmen" && <section className="surface-panel operations-panel gs-card gs-import" aria-labelledby="gs-h">'); expect(page).toContain("<CallImportPanel />");
    // dieselben zwei Wege wie bisher – Datei hochladen und Links einfügen –, das Ergebnis steht unter „Gespräche“
    const panel = page.slice(page.indexOf("function CallImportPanel() {"), page.indexOf("/** Kampagne wählen, ihre Qualifizierungsfragen pflegen"));
    for (const text of ["trpc.leadops.importRecordingFile.useMutation()", "trpc.leadops.importRecordingLinks.useMutation", 'Datei hochladen<span className="gi-tag">am sichersten</span>', "Link einfügen", "Aufnahmen holen und bewerten"]) expect(panel, text).toContain(text);
    expect(panel).not.toContain("Liste unten"); expect(panel).toContain("unter „Gespräche“");
    // über die Adresse erreichbar (z. B. aus der Hilfe)
    expect(page).toContain('params.get("bereich") === IMPORT_AREA ? "aufnahmen"'); expect(page).toContain('else if (next === "aufnahmen") params.set("bereich", IMPORT_AREA);');
    expect(page).toContain("oder teste die Bewertung unter „Controlling“ → „Aufnahmen testen“."); // v528
  });
  it("die Hilfe kennt den neuen Namen und „Aufnahmen testen“", () => {
    expect(helpAnswer("Wo ist Dialer & Bewertung hin?")).toContain("heißt der Bereich unter „Gespräche“ oben rechts „Einrichtung“");
    expect(helpAnswer("Wo kann ich Aufnahmen testen?")).toContain("„Aufnahmen testen“ ist dort ein eigener Punkt");
    expect(helpAnswer("Wo sehe ich die KI-Abweichungen?")).toContain("„Qualitätskontrolle“ → „Controlling“ → links „KI-Abweichungen“");
  });
});

describe("Version 524 – Kontingent: alle Zahlen gleich groß", () => {
  const css = read("../client/src/bausteine.css"); const view = read("../client/src/components/PartnerReport.tsx");
  it("eine Größe für jede Zahl – auch für die in der Klammer", () => {
    const rule = css.slice(css.indexOf("/* v524 (Wunsch vom 17.12., 15:25"));
    expect(rule).toContain("section.pr-quota .pr-quota-delivered strong,section.pr-quota .pr-quota-delivered .pr-quota-of,section.pr-quota .pr-quota-rate,section.pr-quota .pr-quota-main strong,section.pr-quota .pr-quota-steps dd,section.pr-quota .pr-quota-steps small b{font-size:18px;");
    // nach der Regel von v524 setzt keine spätere Regel eine andere Größe für diese Zahlen
    // (v584 setzt sie alle zusammen auf eine neue Größe – siehe unten)
    const after = rule.slice(rule.indexOf("}") + 1, rule.indexOf("─── Version 584 ───"));
    expect(after).not.toMatch(/(pr-quota-delivered strong|pr-quota-of|pr-quota-rate|pr-quota-main strong|pr-quota-steps dd)[^{]*\{[^}]*font-size/);
    // v584 (31.12., 15:38: „eine einheitliche Schriftgröße“): alle diese Zahlen in einer Regel auf 16 px – weiter gleich groß, keine weitere Größe danach
    const v584 = css.slice(css.indexOf("─── Version 584 ───"));
    expect(v584).toContain(".pr-card section.pr-quota .pr-quota-delivered strong,.pr-card section.pr-quota .pr-quota-delivered .pr-quota-of,.pr-card section.pr-quota .pr-quota-rate,.pr-card section.pr-quota .pr-quota-main strong,.pr-card section.pr-quota .pr-quota-waiting strong,.pr-card section.pr-quota .pr-quota-steps dd,.pr-card section.pr-quota .pr-quota-steps small b{font-size:16px}");
    const sizes = Array.from(v584.matchAll(/([^{}]*(?:pr-quota-delivered strong|pr-quota-of|pr-quota-rate|pr-quota-main strong|pr-quota-steps dd|pr-quota-steps small b)[^{]*)\{([^}]*font-size:[^;}]+)/g)).map((match) => /font-size:([^;}]+)/.exec(match[2])![1]);
    expect(new Set(sizes)).toEqual(new Set(["16px"]));
    expect(view).toContain('<small>({why.map(([amount, word], index) => <span key={word}>{index ? " · " : ""}<b>{count(amount)}</b> {word}</span>)}{why.length ? " – " : ""}{notCounted})</small>');
  });
});
