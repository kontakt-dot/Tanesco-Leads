import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 569
 * - Bild vom 28.12., 15:54: „Mach diese Ansicht einfacher, übersichtlicher, simpler auf mobiler Ansicht – das ist zu anstrengend zum Lesen“ (Auslieferungsverteilung am Handy).
 * - Bild vom 28.12., 17:02: „ich will hier ein anderes Design für die Trennlinie haben – das verwirrt mich mit den ganzen anderen Linien; klar und leicht zu lesen,
 *   was bei welchem Kunden passiert ist“ (Auslieferungsverteilung am Rechner).
 * - Unten im Handy-Menü heißt „Gespräche“ wie im Menü „Qualitätskontrolle“.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const block = (css: string, from: string, to?: string) => { const start = css.indexOf(from); expect(start, from).toBeGreaterThan(-1); const end = to ? css.indexOf(to, start + from.length) : -1; return css.slice(start, end > start ? end : undefined); };

describe("Version 569 – Auslieferungsverteilung leichter lesen", () => {
  it("Handy: je Kunde eine Karte mit großer Zahl, Kontingent-Balken, drei Kästchen und Umsatz – die Auslieferungen erst nach einem Tipp", () => {
    const board = read("../client/src/components/LiveDashboard.tsx");
    for (const part of ["function MobileQuota({ quota }: { quota: QuotaView })", "function MobileChips({ figures, onPick }", "function MobileCash({ cash, money }",
      'role="progressbar" aria-label={`Kontingent: ${share} %`}',
      'chip("Storno", figures.cancelled, rate(figures.cancelled, figures.accepted), "cancelled")', '<b>{amount && onPick ? <Pick value={amount} figure={figure} onPick={onPick}>{count(amount)}</Pick> : count(amount)}</b>{amount ? <em>{share}</em> : null}',
      '<li className="order-group-head oc-group">', '<MobileChips figures={group.totals} onPick={groupPick} /><MobileCash cash={cashOf(group.buyerName, group.totals.revenue)} money={money} />{headQuota ? <MobileQuota quota={headQuota} /> : null /* v584: Kontingent zuletzt */}',
      '<button type="button" className="oc-toggle" aria-expanded={open} onClick={() => toggleGroup(group.key)}>{open ? (several ? "Auslieferungen ausblenden" : "Details ausblenden") : several ? `${count(group.rows.length)} Auslieferungen anzeigen` : "Details anzeigen"}</button>',
      '<li key={row.key} className="order-card oc-row" hidden={!open}>', '<details className="oc-more" open={!several || undefined}><summary>Alle Zahlen</summary><div className="order-card-meta">',
      '<li className="order-card order-card-total is-simple" aria-label="Gesamt – alle Kunden">', '<details className="oc-more"><summary>Alle Zahlen</summary><div className="order-card-meta">{orderFigureFacts(totals, money, quota, cash)',
      "const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());",
      "const headQuota = several ? customerQuota(quotas) : rowQuota(quotas, group.rows[0]?.categoryId ?? null) ?? allCategoriesQuota(quotas);"]) expect(board, part).toContain(part);
    // die alten Zeilen im Kopf sind weg – alles steht in den Kästchen
    expect(board).not.toContain('className="order-group-facts"'); expect(board).not.toContain('className="order-quota-line"'); expect(board).not.toContain('className="order-cash-line"');
  });

  it("Rechner: jeder Kunde in einem eigenen Kasten mit Abstand, ohne Linie mit Punkten und ohne Linien zwischen seinen Zeilen; „Gesamt“ im Kasten in der Akzentfarbe", () => {
    const css = read("../client/src/bausteine.css"); const desk = block(css, "/* Version 569 (Bild vom 28.12., 17:02", "/* Version 569: unten im Handy-Menü");
    expect(desk).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    for (const rule of [".db .db-orders.is-grouped{border-collapse:separate;border-spacing:0}",
      '.db .db-orders.is-grouped tbody.db-group::before,.db .db-orders.is-grouped tfoot::before{content:"";display:block;height:12px}',
      ".db .db-orders.is-grouped tbody.db-group>tr>td{border-top:0!important;border-bottom:0!important}",
      ".db .db-orders.is-grouped tbody.db-group>tr:first-child>td{border-top:1px solid var(--lt-line-2)!important;padding-top:13px!important}",
      ".db .db-orders.is-grouped tbody.db-group>tr:last-child>td{border-bottom:1px solid var(--lt-line-2)!important;padding-bottom:13px}",
      ".db .db-orders.is-grouped tbody.db-group>tr:first-child>td:first-child{border-top-left-radius:16px}",
      ".db .db-orders.is-grouped .db-tree-line,.db .db-orders.is-grouped .db-group-row>td.db-tree::after,.db .db-orders.is-grouped .db-group-head:not(.db-group-only)>td:first-child::before{display:none}",
      ".db .db-orders.is-grouped tfoot>tr:first-child>th,.db .db-orders.is-grouped tfoot>tr:first-child>td{border-top:2px solid var(--lt-accent)!important}",
      ".db .db-orders.is-grouped tfoot>tr>:first-child{border-left:2px solid var(--lt-accent)}"]) expect(desk, rule).toContain(rule);
  });

  it("Handy-Karten: nur Farben aus dem Design, versteckte Auslieferungen bleiben versteckt, Kästchen ohne Fläche", () => {
    const css = read("../client/src/bausteine.css"); const phone = block(css, "/* Version 569 (Bild vom 28.12., 15:54", "/* Version 569 (Bild vom 28.12., 17:02");
    expect(phone).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    expect(phone).toContain(".db .order-cards .order-card[hidden]{display:none!important}");
    expect(phone).toContain(".db .order-cards .oc-chip{display:flex;flex-direction:column;gap:3px;min-width:0;padding:8px 10px;border:1px solid var(--lt-line);border-radius:12px}");
    // der Balken wie unter „Ausgeliefert“ am Rechner (grün) – keine grauen oder rosa Flächen
    expect(phone).toContain(".db .order-cards .oc-quota-bar i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,color-mix(in srgb,var(--lt-good) 62%,transparent),var(--lt-good))}");
    expect(phone).not.toMatch(/var\(--lt-chip\)|pink|rosa/i);
    expect(phone).toContain(".db .order-cards .order-group-head.oc-group:not(:first-child){margin-top:6px;padding-top:14px;border-top:1px solid var(--lt-line-2)}");
  });

  it("Handy-Menü unten: „Qualitätskontrolle“ in zwei Zeilen statt „Gespräche“", () => {
    const workspace = read("../client/src/components/FluxoraWorkspace.tsx");
    expect(workspace).toContain('{ page: "Gespräche", label: "Qualitäts\\u00adkontrolle", icon: PhoneCall }'); expect(workspace).not.toContain('label: "Gespräche"');
    const css = read("../client/src/bausteine.css");
    expect(block(css, "/* Version 569: unten im Handy-Menü")).toContain(".mobile-tabbar button span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-height:1.12;text-align:center;white-space:normal}");
  });

  it("Hilfe kennt die neue Ansicht", () => {
    expect(helpAnswer("Warum steht jeder Kunde in einem eigenen Kasten?")).toContain("Seit Version 569");
    expect(helpAnswer("Wie lese ich die Auslieferungsverteilung am Handy?")).toContain("Am Handy: Je Kunde eine Karte");
    expect(helpAnswer("Wo sind die einzelnen Auslieferungen am Handy? Auslieferungen anzeigen")).toContain("„… Auslieferungen anzeigen“");
    expect(helpAnswer("Was ist neu in Version 569?")).toContain("Qualitätskontrolle");
  });
});
