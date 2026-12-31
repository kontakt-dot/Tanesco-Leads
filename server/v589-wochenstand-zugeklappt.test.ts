import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 589 (Wünsche vom 31.12.): 21:55 „Das soll aber auch mobil der Fall sein.“ – 21:57 „Achso, ich meinte jetzt nicht die Notiz, sondern generell der
 * Wochenstand aus dem Meeting mit Around Home. Dieser ganze Bereich soll eingeklappt sein.“
 */
describe("Version 589 – Wochenstand aus dem Meeting zugeklappt", () => {
  const view = read("../client/src/components/PartnerWeekly.tsx");
  it("zu, bis man klickt: die Überschrift ist der Knopf zum Auf- und Zuklappen; Werte, Notiz, frühere Meetings und die Knöpfe stehen im Bereich darunter", () => {
    expect(view).toContain("const [open, setOpen] = useState(false); const bodyId = useId();");
    expect(view).toContain('<h4><button type="button" className="pr-week-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>');
    expect(view.match(/<div className="pr-week-body" id=\{bodyId\} hidden=\{!open\}>/g)).toHaveLength(2); // mit und ohne Wochenstand
    expect(view.match(/<div className="pr-week-actions" hidden=\{!open\}>/g)).toHaveLength(2);
    expect(view).toContain('className={`pr-week${open ? " is-open" : ""}`}');
    expect(view).toContain('className={`pr-week is-empty${open ? " is-open" : ""}`}');
  });
  it("„Neuer Wochenstand“ und „ändern“ klappen den Wochenstand auf – das Formular ist immer zu sehen", () => {
    expect(view).toContain("const startNew = () => { const window = weekWindow(today); setOpen(true); setDraft(");
    expect(view).toContain("const startEdit = (entry: PartnerWeekEntry) => { const window = weekWindow(entry.meetingDate); setOpen(true); setDraft(");
  });
  it("die Notiz steht im aufgeklappten Wochenstand wieder direkt (der eigene Bereich zum Aufklappen aus Version 587 ist weg)", () => {
    expect(view).not.toContain("pr-week-note-fold"); expect(view).not.toContain("pr-week-row-note-fold");
    expect(view).toContain('{latest.note ? <p className="pr-week-note"><b>Notiz:</b> {latest.note}</p> : null}');
  });
  it("gleich auf jeder Karte (WattFox und Aroundhome) und am Handy – nichts hängt an der Bildschirmbreite", () => {
    const card = read("../client/src/components/PartnerReport.tsx");
    expect(card).toContain("<PartnerWeekly accountId={account.id} who={who} revenuePeriod={wattfox} />");
    expect(view).not.toMatch(/matchMedia|isPhone|useIsMobile/);
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 589 ───"));
    expect(block).toContain(".pr-week-body[hidden],.pr-week-actions[hidden]{display:none}");
    expect(block).toContain('.pr-week-toggle[aria-expanded="true"]::before{transform:rotate(45deg)}');
    expect(block).toContain(".pr-week-toggle:focus-visible{outline:2px solid var(--lt-accent);outline-offset:3px}");
    // am Handy ändert sich nur die Anordnung der Überschrift – zu ist der Wochenstand überall
    expect(block).toContain("@media (max-width:640px){.pr-week-toggle{display:grid;grid-template-columns:auto auto minmax(0,1fr);align-items:center;column-gap:8px;row-gap:2px;text-wrap:balance}.pr-week-toggle>span{grid-column:1/-1}}");
    expect(block.match(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*\}/g)?.join("") ?? "").not.toMatch(/hidden|display:none/);
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    expect(css).not.toContain(".pr-week-note-fold");
  });
  it("die Hilfe sagt es", () => {
    expect(read("../shared/help-knowledge.ts")).toContain("Seit Version 589 ist der Wochenstand zugeklappt – am Computer und am Handy, bei WattFox und Aroundhome");
  });
});
