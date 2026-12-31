import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { CONTROLLING_EXTRA_COLUMNS, NO_LEAD_STATUS, controllingExportTable, withoutOptIn } from "../shared/controlling-export";
import { leadsOverview } from "../shared/lead-overview";
import { notDeliveredOverview } from "../shared/not-delivered";

/**
 * Version 571 – Wünsche vom 28.12.: 16:54 „ich will die fehlgeschlagenen als Leads sehen und die Möglichkeit haben, diese als Liste runterzuladen“;
 * 16:59 „auch bei API Controlling als Liste, downloadbar … bei API Controlling will ich generell jeden Lead auch als Liste runterladen können, Excel oder CSV“.
 * Alle Namen und Nummern sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lead = (publicId: string, extra: Record<string, unknown> = {}) => ({ publicId, categoryId: 1, status: "genehmigt", firstName: "Rita", lastName: "Beispiel", email: "rita@example.org", phone: "+49 171 0000001", postcode: "55252", city: "Beispielstadt", country: "DE", createdAt: new Date("2026-12-28T09:00:00Z"), metadata: { dachflaeche: "Süd", optin_text: "Ich willige ein", optin_timestamp: "2026-12-28T10:00:00Z", recording_url: "https://example.org/aufnahme.mp3", agent: "Anna Agentin", ...extra } });

describe("Version 571 – Listen unter API Controlling", () => {
  it("die Tabelle: vorn der Kunde wie bei „Leads exportieren“, hinten die Spalten des Bereichs – nie Opt-in, Aufnahme oder Agent", () => {
    const table = controllingExportTable("gespraeche", [
      { lead: lead("AB12CD"), extra: ["28.12.2026 10:05", "Aroundhome PV", "Aufnahme nicht abrufbar"] },
      { lead: null, phone: " +49 171 0000002 ", categoryId: 1, extra: ["28.12.2026 10:07", "Aroundhome PV", "KI nicht erreichbar"] },
    ], [{ id: 1, name: "Photovoltaik" }], [{ categoryId: 1, fieldKey: "dachflaeche", label: "Dachfläche" }]);
    expect(table.columns.slice(0, 7)).toEqual(["ID", "Kategorie", "Status", "Vorname", "Nachname", "E-Mail", "Telefon"]);
    expect(table.columns.slice(-3)).toEqual([...CONTROLLING_EXTRA_COLUMNS.gespraeche]); expect(table.columns).toContain("Dachfläche");
    const at = (name: string) => table.columns.indexOf(name);
    expect(table.rows[0][at("ID")]).toBe("AB12CD"); expect(table.rows[0][at("Dachfläche")]).toBe("Süd"); expect(table.rows[0].slice(-3)).toEqual(["28.12.2026 10:05", "Aroundhome PV", "Aufnahme nicht abrufbar"]);
    expect(table.rows[1][at("Status")]).toBe(NO_LEAD_STATUS); expect(table.rows[1][at("Telefon")]).toBe("+49 171 0000002"); expect(table.rows[1][at("Kategorie")]).toBe("Photovoltaik"); expect(table.rows[1][at("ID")]).toBe("");
    const text = JSON.stringify(table); for (const secret of ["Ich willige ein", "2026-12-28T10:00:00Z", "aufnahme.mp3", "Anna Agentin"]) expect(text, secret).not.toContain(secret);
    expect(table.rows.every((row) => row.length === table.columns.length)).toBe(true);
    expect(Object.keys(withoutOptIn(lead("X")).metadata as object)).not.toContain("optin_text");
  });

  it("die Spalten je Bereich", () => {
    expect(CONTROLLING_EXTRA_COLUMNS).toEqual({ nicht_ausgeliefert: ["Warum nicht raus", "Grund", "Was hilft", "Freigegeben am"], kontingent: ["Wartet auf", "Wartet seit", "Geht raus"], gespraeche: ["Gespräch am", "Kampagne", "Grund"], /* v576 */ tracking: ["Ausgeliefert am", "An", "Art", "Wie", "Gewartet seit", "Wartezeit"] });
    const empty = controllingExportTable("kontingent", [], [], []); expect(empty.rows).toEqual([]); expect(empty.columns.slice(-3)).toEqual(["Wartet auf", "Wartet seit", "Geht raus"]);
  });

  it("Server: zwei neue Abfragen, nur intern und nur lesen; „Liste herunterladen“ dürfen auch Vertrieb und Support (wie unter „API-Fehler“)", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain('"exportControllingLeads", /* v571: Listen unter „API Controlling“ herunterladen */');
    expect(routers).toContain("exportControllingLeads: leadopsProcedure.input(z.object({ area: z.enum(CONTROLLING_EXPORT_AREAS)");
    expect(routers).toContain("failedCallLeads: leadopsProcedure.input(z.object({ period: z.enum(CALL_PERIOD_KEYS).nullable().optional()");
    expect(routers.match(/if \(partnerScopeOf\(tenant\)\) throw new TRPCError\(\{ code: "FORBIDDEN", message: "(Das geht nur intern\.|Diese Übersicht ist nur intern sichtbar\.)" \}\);\s+const db = await getDb\(\); if \(!db\) return (\{ columns|\{ total: 0)/g)?.length).toBeGreaterThanOrEqual(2);
    const server = read("./controlling-export.ts"); expect(server).not.toMatch(/\.(update|insert|delete)\(/);
    const qa = read("./call-qa.ts"); expect(qa).toContain("export async function failedCallsForLeads(db: Db, tenantId: number");
    expect(qa).toContain('.where(and(...lightCallConditions(tenantId, filter), eq(callRecords.status, "fehlgeschlagen"), isNull(callRecords.failedDoneAt)))');
    // die Liste „Als Leads“ holt weder Agent noch Aufnahme noch Abschrift
    const loader = qa.slice(qa.indexOf("export async function failedCallsForLeads"), qa.indexOf("/** v533: alle geplanten Freigaben"));
    for (const field of ["agentName", "recordingUrl", "transcript", "payload", "summary"]) expect(loader, field).not.toContain(field);
  });

  it("Oberfläche: „Liste herunterladen“ in jedem Bereich, bei den fehlgeschlagenen „Nach Grund“ / „Als Leads“", () => {
    const page = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(page).toContain('<ControllingDownload area="nicht_ausgeliefert" publicIds={selected.length ? selected : shown.map((row) => row.publicId)} total={shown.length} picked={selected.length} />');
    expect(page).toContain('<ControllingDownload area="gespraeche" period={period} total={total} />');
    expect(page).toContain('<button type="button" className={!asLeads ? "is-active" : ""} aria-pressed={!asLeads} onClick={() => setAsLeads(false)}>Nach Grund</button><button type="button" className={asLeads ? "is-active" : ""} aria-pressed={asLeads} onClick={() => setAsLeads(true)}>Als Leads</button>');
    expect(page).toContain("function FailedLeadsTable({ data, error }");
    expect(read("../client/src/components/QuotaFullPanel.tsx")).toContain('<ControllingDownload area="kontingent" publicIds={selected.length ? selected : shown.flatMap((group) => group.leads.map((lead) => lead.publicId))}');
    const button = read("../client/src/components/ControllingDownload.tsx");
    expect(button).toContain('<DownloadMenu label="Liste herunterladen" menuLabel={`${name}: Liste herunterladen`}');
    expect(button).toContain("Agent, Aufnahme und Gespräch stehen nicht darin.");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 571"));
    expect(block.length).toBeGreaterThan(300); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|var\(--lt-chip\)/i);
  });

  it("keine Überschneidung (Wünsche vom 28.12., 18:32/18:33): wer auf ein volles Kontingent wartet, steht und zählt nur unter „Kontingent voll“", () => {
    // „bereit“ (Kachel „Nicht ausgeliefert“ unter Leads, Kasten unter API Controlling) ohne Kombi-Leads, die warten, und ohne die, die auf ein Kontingent warten
    const overview = leadsOverview([{ status: "genehmigt", count: 7 }, { status: "neu", count: 2 }], [], new Date("2026-12-28T12:00:00Z"), { kombiWaiting: 1, quotaWaiting: 3 });
    expect(overview.ready).toBe(3); expect(overview.quotaWaiting).toBe(3); expect(overview.status.genehmigt).toBe(7);
    expect(notDeliveredOverview([], 0, 4).quotaWaiting).toBe(4);
    const routers = read("./routers.ts");
    expect(routers).toContain("if (quick) { counts.alle = duplicateRows.length; for (const row of duplicateRows) { if (!apart(row.id)) counts[row.status as typeof leads.$inferSelect.status] += 1;"); // v585: „apart“ = wartet auf das Kontingent oder ist ein wartender Kombi-Lead
    expect(routers).toContain("const apart = (id: number) => quotaIds.has(id) || kombiIds.has(id);");
    expect(routers).toContain("(!input.status || input.quotaWaitingOnly || input.kombiWaitingOnly || !apart(lead.id)) /* v571, v585 */"); // v585: auch die wartenden Kombi-Leads
    expect(routers).toContain("input.status && quotaIds.size && (QUOTA_WAITING_STATUSES as readonly string[]).includes(input.status) ? sql`JSON_EXTRACT(${leads.metadata}, '$.quotaWait') IS NULL` : undefined");
    expect(routers).toContain("const ready = Math.max(0, (statusCounts.find((row) => row.status === \"genehmigt\")?.count ?? 0) - heldIds.length - quotaWaiting);");
    expect(read("./not-delivered.ts")).toContain('eq(leads.status, "genehmigt"), notHeld, sql`JSON_EXTRACT(${leads.metadata}, \'$.quotaWait\') IS NULL`)).orderBy(leads.createdAt)');
    const page = read("../client/src/components/ApiControllingWorkspace.tsx");
    expect(page).toContain('auf ein volles Kontingent – {data.quotaWaiting === 1 ? "er steht" : "sie stehen"} nicht hier, sondern unter <button type="button" className="ac-link" onClick={onShowQuota}>„Nachlieferung“</button>.'); // v581
  });

  it("die Kästen unter API Controlling schmal und ruhig – Zahl und Name in einer Zeile, keine grauen Flächen", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* Version 571 (Bild vom 28.12., 18:33"));
    expect(block).toContain('.ac-area{display:grid;grid-template-columns:auto auto minmax(0,1fr);grid-template-areas:"icon count label" "icon note note";');
    expect(block).toContain(".ac-area.is-active{border-color:var(--lt-accent-strong);background:var(--lt-tile);box-shadow:inset 0 -3px 0 var(--lt-accent-strong)}");
    expect(block).toContain(".ac-area:hover{border-color:var(--lt-line-2);transform:none}");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|var\(--lt-chip\)|var\(--lt-tile-on\)/i);
  });

  it("Hilfe kennt die Listen", () => {
    expect(helpAnswer("Kann ich bei API Controlling die Liste als Excel herunterladen?")).toContain("Seit Version 571");
    expect(helpAnswer("Wie sehe ich die fehlgeschlagenen als Leads?")).toContain("„Als Leads“");
    expect(helpAnswer("Steht der Agent in der Liste zum Herunterladen unter API Controlling?")).toContain("Agent, Aufnahme, Abschrift, Bewertung und Opt-in stehen nie in der Datei");
  });
});
