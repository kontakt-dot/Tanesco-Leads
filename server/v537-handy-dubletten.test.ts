/**
 * v537 – Wunsch vom 21.12., 22:39: „Ich möchte noch, dass man beim Dashboard, bei der mobilen Ansicht, auch die gesamtprozentuale Anzahl der Dubletten sieht.“
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 537 – Handy: Anteil der Dubletten insgesamt", () => {
  it("Karte „Gesamt“ und der Kopf eines Kunden mit mehreren Zeilen – antippen zeigt die Leads", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    expect(board).toContain("sent > 0 && duplicatesOf(totals) > 0 ? ` · ${rate(duplicatesOf(totals), sent)} Dubletten` : \"\"");
    // v569: im Kopf jedes Kunden die drei Kästchen Dubletten · Abgelehnt · Storno (Zahl · Anteil) – statt der Zeile „Dubletten insgesamt … Abgelehnt insgesamt …“
    expect(board).toContain('<MobileChips figures={group.totals} onPick={groupPick} />');
    expect(board).toContain('chip("Dubletten", duplicates, rate(duplicates, sent), "duplicates")}{chip("Abgelehnt", refused, rate(refused, sent), "refused")}');
    expect(board).toContain("const groupPick = (figure: PickFigure) => openFigure({ rowKey: null, buyer: group.buyerName, figure, context: several ? `${group.buyerName} · alle ${group.rows.length} Zeilen` : rowContext(group.rows[0]) });");
    const css = read("../client/src/bausteine.css"); const part = css.slice(css.indexOf("/* Version 537")); expect(part).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(part).toContain(".db .order-cards .order-group-head .order-group-facts{");
  });
});
