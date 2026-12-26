import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Version 554 – Seite „Leads“ schneller. Wunsch vom 23.12., 22:48: „Desto mehr Leads es werden desto länger läd die Software kann man das
 * beschleunigen die Ladezeit?“ Gemessen mit 40.000 Leads: die Liste brauchte ~780 ms, weil sie für jeden Aufruf alle Leads mit allen Angaben,
 * alle Angaben für die Dubletten-Prüfung und die Lieferungen aller Leads lud. Jetzt: wenige Spalten für Filter und Zahlen, die ganzen Angaben
 * nur für die angezeigte Seite, Lieferungen aller Leads nur bei einem Lieferungs-Filter – und drei Stichwortverzeichnisse in der Datenbank.
 * Filter, Zahlen und Ergebnisse bleiben gleich (Ablauf-Test „v554.“ gegen eine echte Datenbank).
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const listCode = () => { const routers = read("./routers.ts"); return routers.slice(routers.indexOf("    listLeadsPaged: leadopsProcedure"), routers.indexOf("    leadCampaignChoices: leadopsProcedure")); };

describe("Version 554 – Liste der Leads lädt nur das Nötige", () => {
  it("für Filter und Zahlen nur wenige Spalten – nicht mehr alle Leads mit allen Angaben", () => {
    const list = listCode();
    expect(list).not.toContain("const matching = await db.select().from(leads)");
    // v556: dieselben Spalten (ohne Datum – sortiert die Datenbank) direkt als rohe Abfrage; ohne Filter gar nicht (schneller Weg)
    expect(list).toContain("SELECT ${leads.id} AS id, ${leads.status} AS status, ${leads.assignedUserId} AS assignedUserId, ${leads.country} AS country, ${leads.postcode} AS postcode FROM ${leads} WHERE ${and(...conditions)}");
    expect(list).toContain("ORDER BY ${leads.createdAt} DESC, ${leads.id} DESC`)"); // gleiche Zeit: der neuere zuerst – Seiten bleiben stabil
    expect(list).toContain(".orderBy(desc(leads.createdAt), desc(leads.id))"); // auch auf dem schnellen Weg (v556)
  });
  it("die ganzen Angaben nur für die angezeigte Seite, in derselben Reihenfolge", () => {
    const list = listCode();
    expect(list).toContain(": filtered.slice((page - 1) * effectivePageSize, page * effectivePageSize);"); // v556: mit Filter; ohne Filter die Seite direkt aus der Datenbank
    expect(list).toContain("await db.select().from(leads).where(and(eq(leads.tenantId, tenant.id), inArray(leads.id, pageLean.map((lead) => lead.id))))");
    expect(list).toContain("const pageRows = pageLean.map((lead) => fullById.get(lead.id))");
  });
  it("Dubletten-Prüfung: nur die zwei Angaben aus den Zusatzdaten, die sie braucht", () => {
    const list = listCode();
    expect(list).not.toContain("metadata: leads.metadata, status: leads.status }).from(leads).where(leadScope(tenant))");
    expect(list).toContain("JSON_EXTRACT(${leads.metadata}, '$.sameCustomerLeadId')"); expect(list).toContain("JSON_EXTRACT(${leads.metadata}, '$.partnerDuplicate')");
    expect(list).toContain("if (partnerDuplicateOf(row.metadata) || row.status === \"dublette\") duplicateIds.add(row.id)"); // v385/v416 unverändert
  });
  it("Lieferungen aller Leads nur, wenn ein Filter sie braucht – sonst nur die der Seite", () => {
    const list = listCode();
    expect(list).toContain("const needsAllDeliveries = Boolean((input.buyerId && !partnerScopeOf(tenant)) || input.deliveredFrom || input.deliveredTo || input.deliveryResult);");
    expect(list).toContain("const deliveryRows = needsAllDeliveries ? await loadDeliveries(matching.map((lead) => lead.id)) : [];");
    expect(list).toContain("if (!needsAllDeliveries) for (const delivery of await loadDeliveries(pageRows.map((lead) => lead.id)))");
  });
});

describe("Version 554 – Stichwortverzeichnisse in der Datenbank", () => {
  it("Leads nach Datum, Lieferungen nach Zeitpunkt und je Auslieferung", () => {
    const schema = read("../drizzle/schema.ts");
    expect(schema).toContain('index("lead_tenant_created_idx").on(t.tenantId, t.createdAt)');
    expect(schema).toContain('index("lead_delivery_tenant_occurred_idx").on(t.tenantId, t.occurredAt)');
    expect(schema).toContain('index("lead_delivery_order_idx").on(t.orderId)');
    const migration = read("../drizzle/0159_ladezeit_indizes.sql");
    expect(migration).toContain("CREATE INDEX `lead_tenant_created_idx` ON `leads` (`tenantId`,`createdAt`);");
    expect(migration).toContain("CREATE INDEX `lead_delivery_tenant_occurred_idx` ON `leadDeliveries` (`tenantId`,`occurredAt`);");
    expect(migration).toContain("CREATE INDEX `lead_delivery_order_idx` ON `leadDeliveries` (`orderId`);");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 159)).toMatchObject({ idx: 159, tag: "0159_ladezeit_indizes" });
  });
  it("die Messdatei kommt nicht mit", () => {
    expect(() => read("./zz-ladezeit.bench.test.ts")).toThrow();
  });
});
