import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { searchTargetUrl } from "../client/src/lib/searchNavigation";

/**
 * Version 392 – Wünsche vom 28.11.2026:
 *  - die roten Farben der Käufer-Seite in den Köpfen aller Menüs (nur die Automatisierung bleibt, wie sie ist)
 *  - Anmeldung und „Als Benutzer einloggen“ moderner, mit rotem Kopf
 *  - E-Mails professionell neu, „Fluxora“ überall raus, Willkommensmail standardmäßig aus
 *  - „Benutzer“ geteilt in „Kunden“ und „Team“, „Teams“ entfällt; Reihenfolge der Lead-Operations; Abrechnung über Kommunikation
 *  - Dashboard-Filter dezenter; Leads-Tabelle: Emoji und Name der Kategorie in ihrer Farbe, Klick auf die Zeile färbt sie zart
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../client/src/bausteine.css");
const block = css.slice(css.indexOf("/* ───────── Version 392"));
const rules = block.replace(/\/\*[\s\S]*?\*\//g, "").split("}"); // ohne Kommentare
const shell = read("../client/src/components/FluxoraWorkspace.tsx");

describe("Köpfe aller Menüs im Stil der Käufer-Seite", () => {
  it("roter Verlauf (dunkel: lila) mit weißer Schrift – über die Klasse ph-heads am Inhaltsbereich", () => {
    expect(block).toContain("html:not(.dark){--ph-bg:linear-gradient(118deg,#9f0018 0%,#c4001f 46%,#fb2c36 100%)");
    expect(block).toContain("html.dark{--ph-bg:linear-gradient(118deg,#271d73 0%,#4536c8 52%,#7a6dff 100%)");
    expect(block).toMatch(/\.ph-heads \.page-intro\{[^}]*background:var\(--ph-bg\);color:#ffffff/);
    expect(block).toContain('html:not(.dark) .ph-heads .page-intro h1,html.dark .ph-heads .page-intro h1{color:#ffffff!important');
  });
  it("gilt in jedem Menü – seit v394 auch in der Automatisierung (nur ihr Kopf) – und im Kundenbereich", () => {
    expect(shell).toContain('className={`content-area ${page === "Vertriebspipeline" ? "is-wide" : ""} ph-heads`} data-page={page}');
    expect(read("../client/src/components/CustomerWorkspace.tsx")).toContain('<div className="content-area ph-heads" data-page={page}>');
  });
  it("Rot nur im hellen Design, Lila nur im dunklen; keine zartrosa Flächen", () => {
    for (const rule of rules.filter((item) => /#bc001d|#c4001f|#fb2c36|rgba\(188,0,29/i.test(item))) expect(rule.trim(), rule).toMatch(/^html:not\(\.dark\)/);
    for (const rule of rules.filter((item) => /#7a70f5|#a39bff|#8278ff/i.test(item))) expect(rule.trim(), rule).toMatch(/^html\.dark/);
    expect(block).not.toMatch(/#fff5f5|#fef3f2|#fee4e2|#fff1f2/i);
  });
});

describe("Menü: Kunden und Team, neue Reihenfolge", () => {
  it("Lead-Operations: Leads, Auslieferung, Automatisierung, Lead-Kategorien, Reklamationen, Tags", () => {
    expect(shell).toContain('{ label: "LEAD-OPERATIONS", pages: ["Leads", "Bestellungen", "Lead-Kategorien", "Automatisierung", "Reklamationen", "Tags"] }'); // seit v400 Lead-Kategorien vor Automatisierung
  });
  it("Organisation: Kunden, Team, Kooperationen – „Benutzer“ und „Teams“ gibt es nicht mehr", () => {
    expect(shell).toContain('{ label: "ORGANISATION", pages: ["Kunden", "Team", "Kooperationen"] }');
    expect(shell).toContain('{ page: "Kunden", icon: Building2 }, { page: "Team", icon: Users }');
    expect(shell).not.toMatch(/\{ page: "Benutzer", icon/); expect(shell).not.toMatch(/\{ page: "Teams", icon/);
  });
  it("Abrechnung steht über Kommunikation", () => {
    expect(shell.indexOf('{ label: "ABRECHNUNG"')).toBeGreaterThan(0); expect(shell.indexOf('{ label: "ABRECHNUNG"')).toBeLessThan(shell.indexOf('{ label: "KOMMUNIKATION"'));
  });
  it("alte Links: „Benutzer“ öffnet „Kunden“, „Teams“ öffnet „Team“ – auch in der Vorschau", () => {
    expect(shell).toContain('export const LEGACY_PAGES: Record<string, Page> = { Benutzer: "Kunden", Teams: "Team" };');
    expect(read("../vite.demo.config.ts")).toContain("const target = (LEGACY_PAGES[detail.page] ?? detail.page) as Page;");
    expect(read("./routers.ts")).toMatch(/"Teams", "Benutzer", "Kunden", "Team"/); // gespeicherte Menü-Einstellungen bleiben gültig
  });
  it("Kunden-Seite: Käufer als Karten, „Neuer Kunde“; Team-Seite: Owner, Admins, Vertriebler, „Neues Teammitglied“", () => {
    const directory = read("../client/src/components/MemberDirectory.tsx");
    expect(directory).toContain("<h1>Kunden</h1>"); expect(directory).toContain("<UserPlus /> Neuer Kunde</Button>");
    expect(directory).toContain("<h1>Team</h1>"); expect(directory).toContain("<UserPlus /> Neues Teammitglied</Button>");
    expect(directory).not.toContain("bn-segments"); // keine Umschalter „Alle / Kunden / Team“ mehr
    expect(read("../client/src/components/LivePeopleAdmin.tsx")).not.toContain("TeamWorkspace");
  });
  it("die Suche oben führt zu Kunden oder Team und öffnet dort die Detailseite", () => {
    expect(searchTargetUrl({ page: "Kunden", param: "member", value: 12 })).toBe("/?page=Kunden&member=12");
    const search = read("../client/src/components/GlobalSearch.tsx");
    expect(search).toContain('go({ page: memberPage({ partnerType: member.partnerType ?? "intern", role: member.role }), param: "member", value: member.membershipId })');
    expect(read("./routers.ts")).toContain("role: memberships.role, partnerType: memberships.partnerType, status: memberships.status }).from(memberships)");
  });
  it("die Hilfe kennt Kunden und Team", () => {
    for (const question of ["Wo finde ich meine Kunden?", "Wo lege ich ein Teammitglied an?"]) expect(helpAnswer(question), question).toContain("Unter „Team“ stehen Owner, Admins und Vertriebler");
  });
});

describe("„Fluxora“ ist raus", () => {
  it("Name des Arbeitsbereichs, Betreff der Lead-Mail, Stripe-Artikel, Kopfzeile der Schnittstelle", () => {
    expect(read("./db.ts")).toContain('await db.insert(tenants).values({ slug, name: "Tanesco Leads" });');
    expect(read("./lead-pipeline.ts")).toContain("Tanesco Lead ${");
    expect(read("./stripe.ts")).toContain("Tanesco Marktplatz-Lead");
    expect(read("./lead-integration-export.ts")).toContain('"x-tanesco-lead-reference"');
  });
  it("die Migration benennt bestehende Arbeitsbereiche um – damit steht „Fluxora“ auch nicht mehr in den Mails", () => {
    expect(read("../drizzle/0128_ohne_fluxora.sql")).toContain("UPDATE `tenants` SET `name` = 'Tanesco Leads' WHERE `name` LIKE '%Fluxora%';");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.tag === "0128_ohne_fluxora")).toMatchObject({ idx: 128 });
  });
  it("kein sichtbares „Fluxora“ mehr in Texten der Oberfläche", () => {
    for (const file of ["../client/src/components/EmailWorkspace.tsx", "../client/src/components/LoginScreen.tsx", "../client/src/components/lead-category-contract.ts", "../client/src/components/MemberDirectory.tsx", "../client/src/components/CustomerWorkspace.tsx"]) {
      const visible = read(file).replace(/getFluxoraMasterLeadIntegration|fluxoraStandardLeadFields|FluxoraWorkspace/g, "");
      expect(visible, file).not.toMatch(/fluxora/i);
    }
  });
});

describe("E-Mails: neu gestaltet, Willkommensmail standardmäßig aus", () => {
  const page = read("../client/src/components/EmailWorkspace.tsx");
  it("Willkommensmail und Erinnerungen nur mit Häkchen – das Häkchen ist beim Anlegen aus", () => {
    expect(read("../client/src/components/MemberDirectory.tsx")).toMatch(/billingCountry: "DE", welcomeMail: false[ ,}]/); // v483: danach kommt „hideContacts“ (Qualitätskontrolle)
    expect(read("./routers.ts")).toContain("if (!welcomeMail) return { ...created, emails: { scheduled: 0, sent: 0 } };");
    expect(page).toContain("sie gehen nur raus, wenn du beim Anlegen „Willkommensmail mit Zugangsdaten schicken“ anhakst (standardmäßig aus)");
  });
  it("Kopf mit vier Kacheln, die das Protokoll filtern – „Gesendet“ zählt auch die simulierten", () => {
    expect(page).toContain('{ key: "gesendet", label: "Gesendet", icon: MailCheck, statuses: ["gesendet", "zugestellt", "geöffnet", "simuliert"] }');
    expect(page).toContain("aria-pressed={status === key}"); expect(page).toContain('setStatus((current) => current === key ? "" : key)');
    expect(page).toContain("tile ? { statuses: [...tile.statuses] } : { status: status || undefined }");
    expect(read("./email-onboarding.ts")).toContain("conditions.push(inArray(emailEvents.deliveryStatus, wanted))");
    expect(read("./routers.ts")).toContain("statuses: z.array(z.string().max(30)).max(12).optional()");
  });
  it("Protokoll: Suche, Status in seiner Farbe, Termin mit Wort; SMTP-Status oben im Kopf", () => {
    expect(page).toContain('aria-label="E-Mails durchsuchen"'); expect(page).toContain('<span className="lp-status" style={catPill(state.color)}>');
    expect(page).toContain('{smtp?.configured ? "SMTP eingerichtet" : "Kein SMTP – nur simuliert"}');
    expect(block).toContain(".em-kpi.is-on{border-color:#ffffff;background:rgba(255,255,255,.2)");
  });
  it("die Hilfe erklärt die Kacheln und die Ausnahme der Haustür-Erfassung", () => {
    const answer = helpAnswer("Wie funktionieren die E-Mails?");
    expect(answer).toContain("ein Klick darauf filtert das Versandprotokoll"); expect(answer).toContain("standardmäßig ist sie aus"); expect(answer).toContain("Ausnahme Haustür-Erfassung");
  });
});

describe("Anmeldung und Kundenbereich", () => {
  it("Anmeldung: links die rote Fläche, rechts das Formular – Passwort zeigen, Fehler als Hinweis", () => {
    const login = read("../client/src/components/LoginScreen.tsx");
    expect(login).toContain('<main className="login-screen login-v2">'); expect(login).toContain("<h2>Die Plattform für Ihre Leads.</h2>");
    expect(login).toContain('aria-label={showPassword ? "Passwort verbergen" : "Passwort zeigen"}'); expect(login).toContain('<p className="lv-error" role="alert">{error}</p>');
    expect(block).toMatch(/\.lv-hero\{[^}]*background:var\(--ph-bg\)/);
  });
  it("„Als Benutzer einloggen“: Leiste in tiefem Rot, Kopf mit Zahlen; die Sitzung übersteht das Neuladen der Vorschau", () => {
    const customer = read("../client/src/components/CustomerWorkspace.tsx");
    expect(customer).toContain('<header className="page-intro compact cw-hero">'); expect(customer).toContain('<div className="cw-kpis" aria-label="Deine Zahlen">');
    expect(block).toContain("html:not(.dark) .impersonation-banner{background:linear-gradient(90deg,#4c0011,#7d0016 60%,#9f0018)!important}");
    expect(read("../client/src/demo/backend.ts")).toContain('const DEMO_SESSION_KEY = "tanesco.demoSession";');
  });
});

describe("Dashboard-Filter und Leads-Tabelle", () => {
  it("Dashboard: Zeitraum und Kategorie dezent – seit v396 in einer Zeile als Auswahlfelder", () => {
    const dashboard = read("../client/src/components/LiveDashboard.tsx") + read("../client/src/components/PeriodCategoryBar.tsx") + read("../client/src/lib/dashboardPeriod.ts") /* v429: die Leiste ist ein eigener Baustein (auch für die Gespräche) */;
    // seit v400 als schlanke Leiste mittig (Zeitraum und Sparten mit Überschrift im Feld) – weiterhin eine Zeile
    expect(dashboard).toContain('<section className="db-filterbar is-compact is-hero" aria-label={ariaLabel}>'); expect(dashboard).toContain('<span className="db-seg-badge" aria-hidden="true"><CalendarDays /></span><span className="db-seg-text" aria-hidden="true"><small>Zeitraum</small>');
    expect(block).toContain(".db .db-filterbar{display:grid;gap:8px;margin:0 0 8px;padding:0 2px;border:0!important;background:none!important;box-shadow:none!important}");
  });
  it("Leads: kein Kürzel mehr – Emoji und Name in der Farbe der Kategorie; ein Klick auf die Zeile wählt sie aus und färbt sie zart", () => {
    const table = read("../client/src/components/LeadTable.tsx");
    expect(table).not.toContain("lt-cat-code"); expect(table).toContain('<span className="lt-cat is-colored" title={lead.categoryName} style={tint(lead.categoryColor)}>');
    expect(block).toContain("html:not(.dark) .lt-row.is-selected,html:not(.dark) .live-leads-workspace .lt-row.is-selected{background:color-mix(in srgb,var(--cat) 7%,#fff)!important}");
    expect(read("../client/src/components/LeadDetailPage.tsx")).not.toContain("lp-cat-code");
  });
});
