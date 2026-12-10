import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { MAX_QUOTAS, assembleReport, berlinBound, buildPartnerReport, buildQuota, cleanQuotaRules, quotaSentence, readQuotaRules, type ReportAccount, type ReportDelivery, type ReportFilter } from "../shared/partner-report";

/**
 * Version 407 – Kontingent mit Sparten (Wunsch 30.11.: „ich will, dass man beim Kontingent noch die Kategorien auswählen kann“).
 * Eine Karte kann mehrere Kontingente haben – jedes mit Menge, Zeitraum und Sparten (leer = alle Sparten). Jedes zählt nur die Leads
 * seiner Sparten. Ältere Kontingente (nur Menge und Zeitraum) gelten weiter für alle Sparten. Alle Namen und Zahlen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const PV = 11; const WP = 12; const SPEICHER = 13;
const today = "2026-11-25"; // Mittwoch – die Woche läuft vom 23. bis 29.11.
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+01:00`);
const filter = (from: string, to: string): ReportFilter => ({ from: berlinBound(from), until: berlinBound(to, true), basis: "delivery" });
const account: ReportAccount = { id: 7, provider: "wattfox", label: null, buyerName: "Sonnenhaus Nord", mode: "push", hasAccess: true, lastSyncAt: null, lastSyncNote: null };
let next = 0;
const sent = (count: number, categoryId: number | null, result: ReportDelivery["result"], day = "2026-11-24", accountId = 7): ReportDelivery[] => Array.from({ length: count }, () => ({ accountId, leadId: (next += 1), buyerName: "Sonnenhaus Nord", categoryId, deliveredAt: at(day), result }));

describe("Version 407 – Kontingente je Kategorie", () => {
  it("die Liste wird aufgeräumt: ohne Menge fällt ein Eintrag weg, Kategorien ohne Doppelte und sortiert, leer = alle Kategorien, höchstens zehn", () => {
    expect(cleanQuotaRules([{ amount: 30, period: "week", categoryIds: [WP, PV, WP] }, { amount: 0, period: "day" }, { amount: "12", period: "quartal", categoryIds: [] }, null, "x", { amount: 5.9, period: "month", categoryIds: [-1, "a"] }]))
      .toEqual([{ amount: 30, period: "week", categoryIds: [PV, WP] }, { amount: 12, period: "week", categoryIds: null }, { amount: 5, period: "month", categoryIds: null }]);
    expect(cleanQuotaRules(Array.from({ length: 14 }, (_, index) => ({ amount: index + 1, period: "day" })))).toHaveLength(MAX_QUOTAS);
    expect(cleanQuotaRules({ amount: 3 })).toEqual([]); expect(cleanQuotaRules([{ amount: 9_999_999, period: "day" }])[0].amount).toBe(1_000_000);
  });

  it("ältere Kontingente gelten weiter – für alle Kategorien; steht schon eine Liste da, gilt die Liste (auch leer)", () => {
    expect(readQuotaRules({ quotaAmount: 40, quotaPeriod: "month" })).toEqual([{ amount: 40, period: "month", categoryIds: null }]);
    expect(readQuotaRules({ quotaAmount: null, quotaPeriod: "week" })).toEqual([]); expect(readQuotaRules({ quotas: null, quotaAmount: 0 })).toEqual([]);
    expect(readQuotaRules({ quotas: [{ amount: 30, period: "week", categoryIds: [PV] }], quotaAmount: 30, quotaPeriod: "week" })).toEqual([{ amount: 30, period: "week", categoryIds: [PV] }]);
    expect(readQuotaRules({ quotas: [], quotaAmount: 25, quotaPeriod: "week" })).toEqual([]);
  });

  it("ein Kontingent zählt nur die Leads seiner Kategorien – „noch nachschieben“ je Kategorie", () => {
    const deliveries = [...sent(18, PV, "accepted"), ...sent(3, PV, "rejected"), ...sent(6, WP, "accepted"), ...sent(2, WP, "pending"), ...sent(4, null, "accepted")];
    const pv = buildQuota({ accountId: 7, amount: 30, period: "week", categoryIds: [PV], deliveries, today })!;
    expect(pv).toMatchObject({ categoryIds: [PV], sent: 21, rejected: 3, accepted: 18, pending: 0, open: 12 });
    const wp = buildQuota({ accountId: 7, amount: 5, period: "week", categoryIds: [WP], deliveries, today })!;
    expect(wp).toMatchObject({ categoryIds: [WP], sent: 8, accepted: 6, pending: 2, open: 0, over: 1 });
    // beide Sparten zusammen – und ohne Sparten alle (auch Leads ohne Sparte)
    expect(buildQuota({ accountId: 7, amount: 50, period: "week", categoryIds: [WP, PV, PV], deliveries, today })).toMatchObject({ categoryIds: [PV, WP], sent: 29, accepted: 24 });
    expect(buildQuota({ accountId: 7, amount: 50, period: "week", categoryIds: null, deliveries, today })).toMatchObject({ categoryIds: null, sent: 33, accepted: 28 });
    expect(buildQuota({ accountId: 7, amount: 50, period: "week", categoryIds: [SPEICHER], deliveries, today })).toMatchObject({ sent: 0, open: 50 });
    // der Satz nennt den Partner beim Namen (sonst „der Partner“ wie bisher)
    // v481: ohne Angabe, ob es Dubletten waren, „nicht genommen“ – „hatte … schon“ nur noch bei Dubletten
    expect(quotaSentence(pv, "WattFox")).toBe("Du musst diese Woche noch 12 Leads nachschieben. 3 Leads hat WattFox nicht genommen – sie zählen nicht. Das sind 3 am Tag bis Sonntag (noch 5 Tage).");
    expect(quotaSentence(pv)).toContain("3 Leads hat der Partner nicht genommen");
  });

  it("die Karte trägt alle Kontingente – das erste bleibt „quota“ wie bisher; unabhängig von Zeitraum und Kategorie der Seite", () => {
    const deliveries = [...sent(18, PV, "accepted"), ...sent(6, WP, "accepted"), ...sent(5, PV, "accepted", "2026-11-02")];
    const withRules: ReportAccount = { ...account, quotaAmount: 30, quotaPeriod: "week", quotas: [{ amount: 30, period: "week", categoryIds: [PV] }, { amount: 40, period: "month", categoryIds: [WP] }] };
    const [card] = buildPartnerReport({ accounts: [withRules], deliveries, transactions: [], filter: filter("2026-10-01", "2026-10-31"), today });
    expect(card.counts.delivered).toBe(0); expect(card.quotas.map((quota) => [quota.period, quota.categoryIds, quota.accepted, quota.open])).toEqual([["week", [PV], 18, 12], ["month", [WP], 6, 34]]);
    expect(card.quota).toEqual(card.quotas[0]);
    // ein älteres Konto ohne Liste: ein Kontingent für alle Sparten
    const [old] = buildPartnerReport({ accounts: [{ ...account, quotaAmount: 25, quotaPeriod: "week" }], deliveries, transactions: [], filter: filter("2026-11-01", "2026-11-30"), today });
    expect(old.quotas).toHaveLength(1); expect(old.quota).toMatchObject({ amount: 25, categoryIds: null, accepted: 24 });
    const [none] = buildPartnerReport({ accounts: [account], deliveries, transactions: [], filter: filter("2026-11-01", "2026-11-30"), today }); expect(none.quotas).toEqual([]); expect(none.quota).toBeNull();
  });

  it("assembleReport liest die Liste aus der Datenbank (JSON) – oder das ältere Kontingent; eine Karte ohne Konto hat keins", () => {
    const { accounts } = assembleReport({
      accounts: [
        { id: 1, provider: "wattfox", label: null, buyerUserId: 5, hasAccess: true, lastSyncAt: null, lastSyncNote: null, quotaAmount: 30, quotaPeriod: "week", quotas: [{ amount: 30, period: "week", categoryIds: [PV] }, { amount: 10, period: "week", categoryIds: [WP] }] },
        { id: 2, provider: "aroundhome", label: null, buyerUserId: 6, hasAccess: true, lastSyncAt: null, lastSyncNote: null, quotaAmount: 25, quotaPeriod: "day", quotas: null },
      ],
      endpoints: [{ id: 9, url: "https://api.beispiel.example/leads", bodyTemplate: null, enabled: true, buyerUserId: 8, membershipId: 80, buyerName: "Käufer Süd" }], events: [],
    });
    expect(accounts.map((item) => [item.id, item.quotas])).toEqual([[1, [{ amount: 30, period: "week", categoryIds: [PV] }, { amount: 10, period: "week", categoryIds: [WP] }]], [2, [{ amount: 25, period: "day", categoryIds: null }]], [-8, []]]);
  });

  it("gespeichert als Liste (JSON) – die alten Felder spiegeln das erste Kontingent; die Schnittstelle nimmt beides", () => {
    expect(read("../drizzle/0132_kontingent_sparten.sql")).toContain("ALTER TABLE `partnerAccounts` ADD `quotas` json;");
    expect(read("../drizzle/meta/_journal.json")).toContain('"tag": "0132_kontingent_sparten"');
    expect(read("../drizzle/schema.ts")).toContain('quotas: json("quotas")');
    const report = read("./partner-report.ts");
    expect(report).toContain("const rules = input.quotas ? cleanQuotaRules(input.quotas) : input.amount && input.amount > 0 ?");
    expect(report).toContain("const columns = { quotas: rules, quotaAmount: first?.amount ?? null, quotaPeriod: period };");
    expect(report).toContain('throw new Error("Eine gewählte Kategorie gibt es nicht mehr – bitte die Kategorien neu wählen.");');
    expect(read("./routers.ts")).toContain('quotas: z.array(z.object({ amount: z.number().int().min(1).max(1_000_000), period: z.enum(["day", "week", "month"]), categoryIds: z.array(z.number().int().positive()).max(50).nullable().optional() })).max(10).optional()');
    // wird ein Konto einem Käufer zugeordnet, geht die ganze Liste mit
    expect(read("./partner-accounts.ts")).toContain("quotaPeriod: holder.quotaPeriod, quotas: holder.quotas ?? null");
  });

  it("die Karte: jedes Kontingent mit seinen Kategorien, „Weiteres Kontingent“, im Formular das Feld „Kategorien“", () => {
    const view = read("../client/src/components/PartnerReport.tsx");
    expect(view).toContain("<Quotas card={card} categories={categories} who={who} />");
    expect(view).toContain('<CategoryMultiSelect categories={categories} value={cats} onChange={setCats} label="Kategorien des Kontingents" allLabel="Alle Kategorien" />');
    expect(view).toContain('title="Zum Beispiel für eine andere Kategorie" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> Weiteres Kontingent</button>'); // v482: kurz – das Beispiel steht beim Drüberfahren
    expect(view).toContain('<span className={`pr-quota-sparten ${quota.categoryIds?.length ? "is-set" : ""}`}');
    expect(view).toContain("const quotas = cards.flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : []));");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 407"));
    expect(block).toContain(".pr-quota-sparten.is-set{border-color:color-mix(in srgb,var(--lt-accent) 55%,transparent);color:var(--lt-accent-strong)}");
    expect(block).not.toMatch(/pink|rosa|#ec4899|#f9a8d4|var\(--lt-chip\)/i); // keine rosa und keine grauen Flächen
  });

  it("die Hilfe erklärt Kontingente je Kategorie", () => {
    expect(HELP_TOPICS.find((topic) => topic.id === "integrationen-statistik")!.answer).toContain("Kontingent je Kategorie (seit Version 407)");
    expect(helpAnswer("Wie trage ich ein Kontingent nur für Photovoltaik ein?")).toContain("„Weiteres Kontingent“ → Bestellte Leads, Zeitraum, Kategorien (leer = alle Kategorien)");
  });
});
