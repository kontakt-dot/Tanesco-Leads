import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyLeadCounts } from "../shared/lead-overview";
import { helpAnswer } from "../shared/help-knowledge";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 585 – Leads (Bilder vom 31.12.):
 *  - 15:32 „… dass die Kombi-Leads eine extra Sparte bekommen, die später rausgehen, damit ich das immer sehe … differenziert zwischen freigegeben und
 *    Kombi-Leads … Kontingent voll passt auch soweit“ → Reiter „Kombi-Leads“
 *  - 15:37 „den Zeitraumsfilter ausgeliefert vorne … nebeneinander, nicht rechts und links untereinander“ → „Ausgeliefert ab / bis“ zuerst
 */
describe("Version 585 – Reiter „Kombi-Leads“", () => {
  it("eigener Reiter nach „Kontingent voll“ mit eigener Zahl; ein Satz darüber sagt, was das ist", () => {
    const page = read("../client/src/components/LiveLeads.tsx");
    expect(page).toContain('const labels = ["Alle", "Neu", "Freigegeben", "Kontingent voll", "Kombi-Leads", "Ausgeliefert",');
    expect(page).toContain('"Kombi-Leads": "kombi"'); expect(page).toContain('kombiWaitingOnly: status === "Kombi-Leads" || undefined /* v585 */');
    expect(page).toContain('{status === "Kombi-Leads" && <p className="lt-hold-note lt-quota-note lt-kombi-note" role="note">');
    expect(emptyLeadCounts()).toMatchObject({ kombi: 0, kontingent: 0 });
  });
  it("Server: wartende Kombi-Leads zählen und stehen nur unter „Kombi-Leads“ – nicht unter „Freigegeben“; wer auf ein Kontingent wartet, bleibt bei „Kontingent voll“", () => {
    const code = read("./routers.ts");
    expect(code).toContain("kombiWaitingOnly: z.boolean().optional(),");
    expect(code).toContain("const apart = (id: number) => quotaIds.has(id) || kombiIds.has(id);");
    expect(code).toContain("counts.kombi = quick ? Array.from(kombiIds).filter((id) => !quotaIds.has(id)).length : inFilters.filter((lead) => kombiIds.has(lead.id) && !quotaIds.has(lead.id)).length;");
    expect(code).toContain('input.status === "genehmigt" && kombiIds.size ? sql`${leads.id} NOT IN (');
    const kombi = read("./kombi-leads.ts");
    // geplant wartend = dieselben wie „heldKombiLeads“ (ihr Tag ist noch nicht da) – ist ihr Tag da, stehen sie wieder unter „Freigegeben“ und in „Nicht ausgeliefert“
    expect(kombi).toContain("export async function waitingKombiLeadIds(db: Db, tenantId: number, now: Date = new Date()): Promise<Set<number>> {");
    expect(kombi).toContain("return new Set((await heldKombiLeads(db, tenantId, now)).map((row) => row.id));");
  });
});

describe("Version 585 – Erweiterte Filter: „Ausgeliefert ab“ und „bis“ vorn nebeneinander", () => {
  it("die zwei Datumsfelder stehen zuerst, vor dem Preis", () => {
    const page = read("../client/src/components/LiveLeads.tsx");
    const grid = page.slice(page.indexOf('<div className="lt-filters-grid">'));
    expect(grid.indexOf('aria-label="Ausgeliefert ab"')).toBeLessThan(grid.indexOf('aria-label="Ausgeliefert bis"'));
    expect(grid.indexOf('aria-label="Ausgeliefert bis"')).toBeLessThan(grid.indexOf('aria-label="Preis von"'));
    expect(grid.indexOf('aria-label="Preis von"')).toBeLessThan(grid.indexOf('aria-label="Zuordnung filtern"'));
  });
});

describe("Version 585 – Hilfe", () => {
  it("die Hilfe kennt den Reiter", () => {
    expect(helpAnswer("wo sehe ich die Kombi-Leads, die später rausgehen")).toContain("Reiter „Kombi-Leads“");
  });
});
