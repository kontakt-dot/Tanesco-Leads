import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 530 – Wunsch vom 21.12., 16:59: „… beim Dashboard bei der mobilen Version auch bei den Dubletten abgelehnt … die prozentuale Anzahl … wie beim
 * Dashboard am PC beziehungsweise am Desktop.“ Dazu bricht der Wert „Kontingent“ auf dem Handy um, statt abgeschnitten zu werden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 530 – Dashboard auf dem Handy", () => {
  it("Dublette und Abgelehnt mit Anteil – gerechnet wie am Rechner (Anteil an Ausgeliefert + Dublette + Abgelehnt)", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain("const countWithShare = (part: number, whole: number) => part ? `${count(part)} · ${rate(part, whole)}` : count(part);");
    expect(board).toContain('["Nicht genommen: Dublette", countWithShare(duplicatesOf(row), sentOf(row)), "duplicates", duplicatesOf(row)]');
    expect(board).toContain('["Nicht genommen: Abgelehnt", countWithShare(refusedOf(row), sentOf(row)), "refused", refusedOf(row)]');
    // am Rechner: derselbe Anteil (whole = sent) unter der Zahl
    expect(board).toContain("<Share part={duplicatesOf(row)} whole={sent} title={sentTitle} />"); expect(board).toContain("<Share part={refusedOf(row)} whole={sent} title={sentTitle} />");
    // Storno unverändert: Anteil an den ausgelieferten Leads
    expect(board).toContain('["Storno", row.cancelled ? `${count(row.cancelled)} · ${rate(row.cancelled, row.accepted)}` : "0", "cancelled", row.cancelled]');
  });

  it("„Kontingent“ bricht um – auf der Karte „Gesamt“ und bei jedem Kunden", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain('["Kontingent", quotaText(quota), undefined, undefined, true]');
    expect(board.split('<b className={wrap ? "is-wrap" : undefined}>').length - 1).toBe(2);
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".order-card-meta b.is-wrap{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}");
    // Bild vom 21.12., 18:35: auf den Karten bricht jeder Wert um – index.css kürzt noch mit „…“, bausteine.css hebt das auf (stärkere Regel)
    expect(read("../client/src/index.css")).toContain(".order-card-meta b{font-weight:600;color:#e5e1fd;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}");
    expect(css).toContain(".db .order-card-meta b,.db .order-card-head strong{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}");
    expect(css).toContain(".db .order-card-tags .dash-pill-clip{max-width:100%;height:auto;white-space:normal;overflow:visible;text-overflow:clip;line-height:1.3;overflow-wrap:anywhere}");
    expect(css).toContain("@media (max-width:760px){.order-card-title b,.order-card-title small,.order-card-facts dd{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}}");
  });

  it("der Name des Kunden in der Tabelle steht ganz da (bricht um statt „…“)", () => {
    const css = read("../client/src/bausteine.css");
    expect(css).toContain(".db .db-orders.is-grouped .db-customer strong{max-width:280px;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;line-height:1.25}");
    // kommt nach der alten Regel (190 px, „…“) – und schlägt sie
    expect(css.indexOf(".db .db-orders.is-grouped .db-customer strong{max-width:280px")).toBeGreaterThan(css.indexOf(".db .db-orders .db-order strong,.db .db-orders .db-order small{display:block;max-width:190px;"));
  });

  it("die Hilfe kennt es", () => {
    const entry = HELP_TOPICS.find((item) => item.id === "handy-dashboard-prozente-530"); expect(entry).toBeTruthy();
    for (const question of ["Warum sehe ich auf dem Handy die Prozente bei Dublette?", "Wo steht auf dem Handy der Anteil Abgelehnt?", "Kontingent auf dem Handy abgeschnitten"]) { expect(entry!.keys.test(question), question).toBe(true); expect(helpAnswer(question), question).toContain("Dashboard auf dem Handy (seit Version 530)"); }
    expect(entry!.answer).toContain("Anteil");
  });
});
