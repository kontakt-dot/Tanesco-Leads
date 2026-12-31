import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { berlinDay } from "../shared/agent-ranking";

/**
 * Version 556 – Seite „Leads“ als Ganzes schneller. Wunsch vom 26.12., 11:37: „Ja mach sie schneller“ (nach v554 Liste, v555 Dashboard).
 * Gemessen mit 40.000 Leads (alle Abfragen der Seite gleichzeitig, wie der Browser sie schickt): ~790 ms → ~250 ms.
 * - Der Tag in deutscher Zeit wurde bei jedem Aufruf neu über die Spracheinstellungen ausgerechnet – ein Drittel der Rechenzeit der Seite.
 * - Auswahl „Kampagne“: bis v555 alle Gespräche mit ihren Leads verbunden; jetzt je Kampagne ein Treffer.
 * - Ohne Filter (nur der Reiter) kommen Zahlen und Seite auf dem schnellen Weg, mit Filter wie bisher.
 * - Neue Stichwortverzeichnisse: Liste/Zahlen/„Neue Leads je Tag“, Lieferanten ohne Profil, Kampagnen der Gespräche.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const reference = (value: Date | string | number) => new Date(value).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

describe("Version 556 – Tag in deutscher Zeit: gleiches Ergebnis, viel schneller", () => {
  it("gleiches Ergebnis wie bisher – zufällige Zeitpunkte 2020–2032", () => {
    let seed = 556; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const from = Date.UTC(2020, 0, 1); const span = Date.UTC(2032, 0, 1) - from;
    for (let index = 0; index < 20_000; index += 1) { const at = from + Math.floor(random() * span); expect(berlinDay(at), new Date(at).toISOString()).toBe(reference(at)); }
  });
  it("Tageswechsel um Mitternacht deutscher Zeit – im Winter (23 Uhr Weltzeit) und im Sommer (22 Uhr Weltzeit)", () => {
    for (const iso of ["2026-01-15T22:59:59.999Z", "2026-01-15T23:00:00.000Z", "2026-07-15T21:59:59.999Z", "2026-07-15T22:00:00.000Z", "2026-12-31T22:59:59.999Z", "2026-12-31T23:00:00.000Z"]) expect(berlinDay(iso), iso).toBe(reference(iso));
    expect(berlinDay("2026-12-31T23:00:00.000Z")).toBe("2027-01-01"); expect(berlinDay("2026-07-15T21:59:59.999Z")).toBe("2026-07-15");
  });
  it("Umstellung auf Sommer- und Winterzeit", () => {
    for (const iso of ["2026-03-29T00:59:59.999Z", "2026-03-29T01:00:00.000Z", "2026-03-29T21:59:59.999Z", "2026-03-29T22:00:00.000Z", "2026-10-25T00:59:59.999Z", "2026-10-25T01:00:00.000Z", "2026-10-25T22:59:59.999Z", "2026-10-25T23:00:00.000Z"]) expect(berlinDay(iso), iso).toBe(reference(iso));
  });
  it("alle Eingaben wie bisher: Datum, Text, Zahl, ungültig, vor 1970", () => {
    for (const value of [new Date("2026-12-26T10:37:00Z"), "2026-12-26", "2026-12-26T23:30:00+01:00", 1_798_300_000_000, "kein Datum", Number.NaN, -86_400_000, "1969-07-20T20:17:00Z", 0])
      expect(berlinDay(value as Date | string | number), String(value)).toBe(reference(value as Date | string | number));
    expect(berlinDay("kein Datum")).toBe("Invalid Date");
  });
  it("viel schneller als bisher", () => {
    const at = (index: number) => Date.UTC(2026, 0, 1) + index * 7_919_000; // verschiedene Stunden über ein Jahr
    let begin = performance.now(); for (let index = 0; index < 4_000; index += 1) reference(at(index)); const before = performance.now() - begin;
    begin = performance.now(); for (let index = 0; index < 4_000; index += 1) berlinDay(at(index)); const after = performance.now() - begin;
    expect(after).toBeLessThan(before / 3);
  });
});

describe("Version 556 – eingebaut an den richtigen Stellen", () => {
  it("Liste der Leads: ohne Filter der schnelle Weg, mit Filter wie bisher", () => {
    const routers = read("./routers.ts"); const list = routers.slice(routers.indexOf("    listLeadsPaged: leadopsProcedure"), routers.indexOf("    leadCampaignChoices: leadopsProcedure"));
    // v585: dazu „!input.kombiWaitingOnly“ (Reiter „Kombi-Leads“ geht den genauen Weg)
    expect(list).toContain("const quick = conditions.length === 1 && !input.duplicatesOnly && !input.quotaWaitingOnly && !input.kombiWaitingOnly && input.pageSize !== -1 && !(input.buyerId && !partnerScopeOf(tenant)) && !(input.campaign !== undefined && !partnerScopeOf(tenant) && !hidesMoney(tenant)) && !input.state && !input.postcodePrefixes?.length && !input.deliveredFrom && !input.deliveredTo && !input.deliveryResult;");
    expect(list).toContain("if (quick) { counts.alle = duplicateRows.length; for (const row of duplicateRows) {");
    expect(list).toContain(".orderBy(desc(leads.createdAt), desc(leads.id)).limit(effectivePageSize).offset((page - 1) * effectivePageSize)");
    expect(list).toContain("ORDER BY ${leads.createdAt} DESC, ${leads.id} DESC`)"); // mit Filter: gleiche Reihenfolge wie der schnelle Weg
    expect(list).toContain("total, page, pageCount, counts, duplicateIds: Array.from(duplicateIds) }");
  });
  it("Dubletten wie bisher (v520: eigener Lead je Käufer keine, v385/v416: beim Käufer und Status „Dublette“)", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("sameCustomerLeadId) continue; add(row.email?.trim().toLowerCase(), row.id); add(row.phone?.replace(/\\D/g, \"\"), row.id); }");
    expect(routers).toContain("if (partnerDuplicateOf(row.metadata) || row.status === \"dublette\") duplicateIds.add(row.id)");
  });
  it("Auswahl „Kampagne“: Kampagnen aus dem Verzeichnis, je Kampagne ein Gespräch zu einem Verkaufs-Lead", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain("const names = await db.selectDistinct({ campaign: callRecords.campaign }).from(callRecords).where(and(eq(callRecords.tenantId, tenantId), isNotNull(callRecords.campaign)));");
    expect(qa).toContain("eq(callRecords.campaign, campaign), eq(leads.kind, \"verkauf\"))).limit(1))[0];");
  });
  it("neue Stichwortverzeichnisse in der Datenbank", () => {
    const schema = read("../drizzle/schema.ts");
    expect(schema).toContain('index("lead_tenant_kind_created_idx").on(t.tenantId, t.kind, t.createdAt, t.status, t.assignedUserId, t.country, t.postcode)');
    expect(schema).toContain('index("lead_tenant_kind_supplier_idx").on(t.tenantId, t.kind, t.supplierId, t.supplierName)');
    expect(schema).toContain('index("call_records_tenant_campaign_idx").on(t.tenantId, t.campaign, t.leadId)');
    const migration = read("../drizzle/0160_ladezeit_leads_seite.sql");
    expect(migration).toContain("CREATE INDEX `lead_tenant_kind_created_idx` ON `leads` (`tenantId`,`kind`,`createdAt`,`status`,`assignedUserId`,`country`,`postcode`);");
    expect(migration).toContain("CREATE INDEX `lead_tenant_kind_supplier_idx` ON `leads` (`tenantId`,`kind`,`supplierId`,`supplierName`);");
    expect(migration).toContain("CREATE INDEX `call_records_tenant_campaign_idx` ON `callRecords` (`tenantId`,`campaign`,`leadId`);");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 160)).toMatchObject({ idx: 160, tag: "0160_ladezeit_leads_seite" });
  });
});
