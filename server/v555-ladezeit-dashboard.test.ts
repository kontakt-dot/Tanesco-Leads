import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { afterAction, sharedRead, sharedReadsRunning, whileShowing } from "./shared-read";

/**
 * Version 555 – Dashboard schneller. Wunsch vom 23.12., 22:48: „Desto mehr Leads es werden desto länger läd die Software kann man das beschleunigen die Ladezeit?“
 * Gemessen mit 40.000 Leads: das Dashboard (alle Abfragen gleichzeitig, wie der Browser sie schickt) brauchte ~1,5–1,8 s. Die Daten der Plattformen
 * wurden bis zu viermal geladen, die Auslieferungen zweimal, und „statistics“ lud alle Leads mit allen Angaben. Jetzt: gleichzeitige Abfragen teilen
 * dieselben Daten (nur solange sie laufen, nur beim Anzeigen), „statistics“ lädt nur die nötigen Spalten der Leads im Zeitraum.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const later = <T>(value: T, ms = 20) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

describe("Version 555 – gleichzeitige Abfragen teilen dieselben Daten", () => {
  it("beim Anzeigen: wer gleichzeitig fragt, wartet auf dieselbe Abfrage", async () => {
    let loads = 0; const load = () => { loads += 1; return later({ rows: [1, 2, 3] }); };
    const [a, b, c] = await whileShowing(() => Promise.all([sharedRead("t:1", load), sharedRead("t:1", load), sharedRead("t:1", load)]));
    expect(loads).toBe(1); expect(a).toBe(b); expect(b).toBe(c); expect(a).toEqual({ rows: [1, 2, 3] });
    expect(sharedReadsRunning()).toBe(0); // kein Zwischenspeicher: danach ist nichts mehr da
  });
  it("kein Zwischenspeicher: nacheinander wird jedes Mal neu geladen", async () => {
    let loads = 0; const load = () => { loads += 1; return later(loads); };
    expect(await whileShowing(() => sharedRead("t:2", load))).toBe(1);
    expect(await whileShowing(() => sharedRead("t:2", load))).toBe(2);
  });
  it("anderer Schlüssel (anderer Mandant, andere Daten): eigene Abfrage", async () => {
    let loads = 0; const load = () => { loads += 1; return later(loads); };
    await whileShowing(() => Promise.all([sharedRead("reportRows:1", load), sharedRead("reportRows:2", load), sharedRead("orderDistribution:1", load)]));
    expect(loads).toBe(3);
  });
  it("außerhalb der Anzeige (Aktionen, Auslieferung, Hintergrund): jede Stelle lädt selbst", async () => {
    let loads = 0; const load = () => { loads += 1; return later(loads); };
    await Promise.all([sharedRead("t:3", load), sharedRead("t:3", load)]);
    expect(loads).toBe(2); expect(sharedReadsRunning()).toBe(0);
  });
  it("nach einer Aktion: wer danach fragt, wartet nicht auf eine Abfrage, die vorher begonnen hat", async () => {
    let loads = 0; const load = () => { loads += 1; return later(`Stand ${loads}`, 40); };
    const before = whileShowing(() => sharedRead("t:4", load));
    afterAction(); // z. B. Kontingent gespeichert
    const after = whileShowing(() => sharedRead("t:4", load));
    expect(await before).toBe("Stand 1"); expect(await after).toBe("Stand 2"); expect(loads).toBe(2);
  });
  it("ein Fehler trifft alle Wartenden – und die nächste Abfrage lädt neu", async () => {
    let loads = 0; const load = () => { loads += 1; return loads === 1 ? later(null).then(() => { throw new Error("Datenbank weg"); }) : later("ok"); };
    const results = await whileShowing(() => Promise.allSettled([sharedRead("t:5", load), sharedRead("t:5", load)]));
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]); expect(loads).toBe(1);
    expect(await whileShowing(() => sharedRead("t:5", load))).toBe("ok");
  });
});

describe("Version 555 – eingebaut an den richtigen Stellen", () => {
  it("Abfragen der Oberfläche teilen, nach jeder Aktion beginnt eine neue", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("const leadopsProcedure = protectedProcedure.use(async ({ type, next }) => {\n  if (type === \"query\") return whileShowing(() => next());\n  try { return await next(); } finally { if (type === \"mutation\") afterAction(); }\n}).use(");
  });
  it("Daten der Plattformen (Kontingente, Firmenkunden, Umsatz, Kunden-Auswahl) und Auslieferungen: einmal je Paket", () => {
    expect(read("./partner-report.ts")).toContain("return sharedRead(`reportRows:${tenantId}`, () => readReportRows(db, tenantId));");
    expect(read("./routers.ts")).toContain("return sharedRead(`orderDistribution:${tenantId}`, () => readOrderDistributionData(db, tenantId));");
  });
  it("die Auslieferung zählt ihr Kontingent weiter selbst (nicht geteilt)", () => {
    const gate = read("./quota-gate.ts");
    expect(gate).not.toContain("sharedRead"); expect(gate).not.toContain("loadReportRows("); // nur im Hinweis erwähnt: gezählt wird wie dort, geladen selbst
  });
  it("„statistics“: nur die nötigen Spalten der Leads im Zeitraum – nicht mehr alle Leads mit allen Angaben", () => {
    const routers = read("./routers.ts"); const body = routers.slice(routers.indexOf("    statistics: leadopsProcedure"), routers.indexOf("    revenueSplit: leadopsProcedure"));
    expect(body).not.toContain("db.select().from(leads).where(and(...conditions))");
    expect(body).toContain("db.select({ id: leads.id, status: leads.status, cost: leads.cost, createdAt: leads.createdAt, categoryId: leads.categoryId, supplierId: leads.supplierId, email: leads.email, phone: leads.phone }).from(leads).where(and(...conditions, ...(input.from ? [gte(leads.createdAt, input.from)] : []), ...(input.until ? [lte(leads.createdAt, input.until)] : [])))");
  });
});
