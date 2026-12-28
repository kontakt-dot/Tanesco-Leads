import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { categoryTier, categoryRanker, isKombiCategory } from "../shared/category-order";
import { categoryProducts, matchDialerCategory } from "../shared/dialer-contact";
import { retryInfoOf } from "../shared/delivery-retry";
import { outboundMeta } from "../shared/lead-fields";
import { leadsOverview } from "../shared/lead-overview";
import { periodSplit } from "../shared/lead-period";
import { wattfoxProducts } from "../shared/wattfox";
import {
  KOMBI_WAIT_DAYS, kombiCopyMetadata, kombiCounts, kombiCreatedNote, kombiCopyNote, kombiLinkOf, kombiMarkOf, kombiReason, kombiReleaseAt, kombiSourceCategories, kombiStatusNote,
  kombiWaiting, readKombiSettings, type KombiMark,
} from "../shared/kombi-leads";

/**
 * Version 538 – Kombi-Leads (PV + Wärmepumpe). Wunsch vom 22.12., 09:00: „… eine neue Lead-Sparte anlegen, und zwar PV und Wärmepumpe. Das nennen wir
 * Kombi-Leads … ganz normal die Photovoltaik-Kampagne … Wenn Leute noch zusätzlich Interesse haben an Wärmepumpe … separat gespeichert … durch eine
 * separate Auslieferung eine Woche später nochmal ausliefern.“ Alle Namen und Nummern sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const categories = [
  { id: 1, name: "Photovoltaik", shortcode: "PV" }, { id: 2, name: "Wärmepumpe", shortcode: "WP" }, { id: 3, name: "Kombi-Leads", shortcode: "KOMBI" },
  { id: 4, name: "Treppenlifte", shortcode: "TRL" }, { id: 5, name: "Photovoltaik Gewerbe", shortcode: "PVG", isTemplate: true }, { id: 6, name: "PV Süd", shortcode: "PVS" },
];
const mark = (over: Partial<KombiMark> = {}): KombiMark => ({ of: 11, ofPublicId: "ABC12345", ofCategory: "Photovoltaik", why: "Wärmepumpe: Ja", createdAt: "2026-12-22T09:00:00.000Z", releaseAt: "2026-12-29T09:00:00.000Z", waitDays: 7, releasedAt: null, stoppedAt: null, stopReason: null, ...over });

describe("Version 538 – Kombi-Leads (PV + Wärmepumpe)", () => {
  it("Einstellungen: Standard 7 Tage, nichts eingerichtet; Unsinn wird zum Standard", () => {
    // v552: dazu der Plan der Verteilung nach Wochentagen – aus, bis man ihn einschaltet
    const plan = { enabled: false, days: [{ weekday: 2, amount: 40 }, { weekday: 3, amount: 40 }, { weekday: 4, amount: null }] };
    expect(readKombiSettings(null)).toEqual({ enabled: false, categoryId: null, waitDays: KOMBI_WAIT_DAYS, since: null, plan });
    expect(readKombiSettings({ enabled: true, categoryId: 9, waitDays: 10, since: "2026-12-22T11:00:00Z" })).toEqual({ enabled: true, categoryId: 9, waitDays: 10, since: "2026-12-22T11:00:00.000Z", plan });
    expect(readKombiSettings({ enabled: "ja", categoryId: -1, waitDays: 0 })).toMatchObject({ enabled: false, categoryId: null, waitDays: 7 });
    expect(readKombiSettings(JSON.stringify({ enabled: true, categoryId: 3, waitDays: 400 })).waitDays).toBe(60);
  });

  it("Woran die Software das zweite Interesse erkennt: Kombi Lead = Ja (jede Schreibweise) oder Leadsparte „PV+WP“ vom Dialer – Nein zählt nicht", () => {
    // v567: „Wärmepumpe: Ja“ allein zählt nicht mehr (bei Hyper kann es „hat schon eine Wärmepumpe“ heißen) – nur noch das Feld „Kombi Lead“
    expect(kombiReason({ waermepumpe: "Ja" })).toBeNull();
    expect(kombiReason({ pv_waermepumpe: "ja, Luft-Wasser" })).toBeNull();
    expect(kombiReason({ "Wärmepumpe": "Ja" })).toBeNull();
    expect(kombiReason({ interesse_waermepumpe: true })).toBeNull();
    expect(kombiReason({ kombi_lead: "ja" })).toBe("Kombi Lead: ja");
    expect(kombiReason({ "Kombi Lead": "Ja" })).toBe("Kombi Lead: ja"); expect(kombiReason({ pv_kombi_lead: "yes" })).toBe("Kombi Lead: ja");
    expect(kombiReason({ waermepumpe: "Nein", kombi_lead: "nein" })).toBeNull();
    expect(kombiReason({ bevorzugte_waermepumpe: "Luftwärmepumpe" })).toBeNull(); // eine Wärmepumpen-Frage ist noch kein Interesse
    expect(kombiReason({}, "PV+WP")).toBe("Leadsparte laut Dialer: PV+WP");
    expect(kombiReason({}, "PV")).toBeNull();
    // dieselbe Regel wie das Zusatzinteresse bei Wattfox
    expect(wattfoxProducts({ lead_type: "Photovoltaik", "custom_data.waermepumpe": "Ja" })).toEqual({ main: "pv", extra: "wp" });
  });

  it("Nur aus Photovoltaik – nie aus der Kombi-Kategorie selbst, aus Vorlagen oder anderen Sparten", () => {
    expect(kombiSourceCategories(categories, 3).map((row) => row.id)).toEqual([1, 6]);
    expect(kombiSourceCategories([...categories, { id: 8, name: "Photovoltaik & Wärmepumpe", shortcode: "PVWP" }], 3).map((row) => row.id)).toEqual([1, 6]); // schon beides: keine Quelle
  });

  it("Feste Reihenfolge: Photovoltaik, Wärmepumpe, Kombi-Leads, dann die übrigen", () => {
    expect(isKombiCategory({ name: "Kombi-Leads", shortcode: "KOMBI" })).toBe(true); expect(isKombiCategory({ name: "Photovoltaik", shortcode: "PV" })).toBe(false);
    expect(categories.map((row) => categoryTier(row))).toEqual([0, 1, 2, 3, 0, 0]);
    const rank = categoryRanker(categories); expect([4, 3, 2, 1].sort((a, b) => rank(a) - rank(b))).toEqual([1, 2, 3, 4]);
  });

  it("Dialer: „PV+WP“ landet nie in „Kombi-Leads“ – der Lead bleibt ein PV-Lead (sonst wäre er kein PV-Lead mehr); für Wattfox/Aroundhome heißt Kombi „beides“", () => {
    const three = categories.slice(0, 3);
    expect(matchDialerCategory(three, "PV+WP")).toBeNull(); expect(matchDialerCategory(three, "KOMBI")).toBeNull(); expect(matchDialerCategory(three, "Kombi-Leads")).toBeNull();
    expect(matchDialerCategory(three, "PV")?.id).toBe(1); expect(matchDialerCategory(three, "WP")?.id).toBe(2);
    expect(matchDialerCategory([...three, { id: 7, name: "Photovoltaik & Wärmepumpe", shortcode: "PVWP" }], "PV+WP")?.id).toBe(7); // die Kategorie für beides (z. B. Vertrieb) wie bisher
    expect(categoryProducts("Kombi-Leads KOMBI")).toEqual({ pv: true, wp: true });
    expect(wattfoxProducts({ lead_type: "Kombi-Leads", lead_type_shortcode: "KOMBI" })).toEqual({ main: "pv", extra: "wp" });
  });

  it("Die Kopie: nur die Angaben des Kunden – ohne Gespräch, Opt-in, Auslieferung und Merker; Vermerk woher und wann; nie an einen Käufer", () => {
    const meta = kombiCopyMetadata({ salutation: "Frau", street: "Musterweg 1", waermepumpe: "Ja", dachart: "Satteldach", callRecordId: 5, callScore: 81, dialerNote: "Notiz", recording: "https://aufnahme.example/1.mp3", optInNumber: "OI-1", optInProofUrl: "https://x.example/api/opt-in/nachweis/1.pdf", assignedOrderId: 3, partnerDuplicate: { buyerName: "X" }, techRetry: { since: "x" }, kombiLead: { leadId: 9 }, rawContactId: 4 }, mark());
    expect(meta).toMatchObject({ salutation: "Frau", street: "Musterweg 1", waermepumpe: "Ja", dachart: "Satteldach", kombi: mark(), sameCustomerLeadId: 11, sameCustomerLeadPublicId: "ABC12345" });
    for (const key of ["callRecordId", "callScore", "dialerNote", "recording", "optInNumber", "optInProofUrl", "assignedOrderId", "partnerDuplicate", "techRetry", "kombiLead", "rawContactId"]) expect(meta).not.toHaveProperty(key);
    const sent = outboundMeta(meta); for (const key of ["kombi", "sameCustomerLeadId", "sameCustomerLeadPublicId"]) expect(sent).not.toHaveProperty(key);
    expect(outboundMeta({ kombiLead: { leadId: 9 }, waermepumpe: "Ja" })).toEqual({ waermepumpe: "Ja" });
    expect(kombiMarkOf(meta)).toEqual({ ...mark(), ofAt: null, plannedAt: null }); // v552: PV-Datum und Tag der Verteilung (hier ohne) expect(kombiLinkOf({ kombiLead: { leadId: 9, publicId: "XYZ", at: "2026-12-22T09:00:00Z", releaseAt: "2026-12-29T09:00:00Z" } })).toMatchObject({ leadId: 9, publicId: "XYZ" });
  });

  it("Wartezeit ab dem PV-Lead; unter dem Status „Kombi · ab …“, danach „Kombi · fällig“; Texte für das Lead-Log", () => {
    expect(kombiReleaseAt("2026-12-22T09:00:00Z", 7).toISOString()).toBe("2026-12-29T09:00:00.000Z");
    const meta = { kombi: mark() }; const before = new Date("2026-12-23T10:00:00Z"); const after = new Date("2026-12-29T10:00:00Z");
    expect(kombiWaiting(meta, "genehmigt")).toBeTruthy(); expect(kombiWaiting(meta, "zugewiesen")).toBeNull(); expect(kombiWaiting({ kombi: mark({ releasedAt: "2026-12-29T09:01:00Z" }) }, "genehmigt")).toBeNull();
    expect(kombiStatusNote(meta, "genehmigt", before)).toMatchObject({ kind: "kombi", short: "Kombi · ab Di, 29.12." });
    expect(kombiStatusNote(meta, "genehmigt", after)?.short).toBe("Kombi · fällig");
    expect(retryInfoOf(meta, "genehmigt")?.kind).toBe("kombi");
    expect(kombiCreatedNote("NEU12345", mark(), 7)).toBe("Kombi-Lead NEU12345 angelegt – der Kunde will auch eine Wärmepumpe (Wärmepumpe: Ja). Er geht Di, 29.12., 10:00 Uhr über die Auslieferung für Kombi-Leads raus (7 Tage nach diesem Lead). Dieser Lead läuft normal weiter.");
    expect(kombiCopyNote(mark())).toMatch(/^Kombi-Lead von ABC12345 \(Photovoltaik\) – der Kunde will auch eine Wärmepumpe \(Wärmepumpe: Ja\)\. Wartet bis Di, 29\.12\., 10:00 Uhr, dann geht er über die Auslieferung für Kombi-Leads raus\. Gespräch, Aufnahme und Einwilligung bleiben beim PV-Lead\.$/);
  });

  it("Zahlen: angelegt, warten (mit dem nächsten), fällig, ausgeliefert, gehen nicht raus – und wartende zählen nicht als „bereit zum Ausliefern“", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const counts = kombiCounts([
      { status: "genehmigt", metadata: { kombi: mark({ releaseAt: "2026-12-30T09:00:00Z" }) } }, { status: "genehmigt", metadata: { kombi: mark({ releaseAt: "2026-12-29T09:00:00Z" }) } },
      { status: "genehmigt", metadata: { kombi: mark({ releaseAt: "2026-12-23T09:00:00Z" }) } }, { status: "zugewiesen", metadata: { kombi: mark({ releasedAt: "2026-12-20T09:00:00Z" }) } },
      { status: "deaktiviert", metadata: { kombi: mark({ stoppedAt: "2026-12-20T09:00:00Z" }) } }, { status: "genehmigt", metadata: {} },
    ], now);
    expect(counts).toEqual({ total: 5, waiting: 2, due: 1, out: 1, stopped: 1, next: "2026-12-29T09:00:00.000Z" });
    const overview = leadsOverview([{ status: "genehmigt", count: 10 }, { status: "zugewiesen", count: 4 }], [], now, { kombiWaiting: 3 });
    expect(overview).toMatchObject({ total: 14, ready: 7, kombiWaiting: 3, open: 10 }); expect(overview.status.genehmigt).toBe(10);
    expect(periodSplit({ genehmigt: 5, zugewiesen: 2 }, 2)).toEqual({ total: 7, ready: 3, delivered: 2, claimed: 0 });
    expect(periodSplit({ genehmigt: 5 })).toMatchObject({ ready: 5 });
  });

  it("Server: Kategorie, Einstellungen (Migration), Zeitplaner, Rechte, Dialer-Gespräche nie an einen Kombi-Lead, Zahlen über den Leads", () => {
    expect(existsSync(new URL("../drizzle/0155_kombi_leads.sql", import.meta.url))).toBe(true);
    expect(read("../drizzle/0155_kombi_leads.sql")).toMatch(/ALTER TABLE `tenantSettings` ADD `kombiLeads` json NULL;/);
    expect(read("../drizzle/meta/_journal.json")).toContain("\"tag\": \"0155_kombi_leads\"");
    expect(read("../drizzle/schema.ts")).toContain("kombiLeads: json(\"kombiLeads\")");
    const routers = read("./routers.ts");
    for (const name of ["kombiOverview", "kombiSetup", "kombiSave"]) expect(routers).toContain(`${name}: leadopsProcedure`);
    expect(routers).toMatch(/const ADMIN_ONLY_MUTATIONS = new Set\(\[[^\]]*"kombiSetup", "kombiSave"/);
    expect(routers).toContain("mod.heldKombiLeads(db, tenant.id, now)"); expect(routers).toContain("kombiWaiting: heldIds.length");
    expect(read("./delivery-scheduler.ts")).toContain("mod.runKombiLeads(db)");
    const callQa = read("./call-qa.ts");
    expect(callQa).toContain(".filter((row) => !isKombiCopy(row.metadata)).slice(0, 5)"); expect(callQa).toContain("if (lead && isKombiCopy(lead.metadata)) lead = undefined;");
    expect(callQa).toContain(".filter((row) => !isKombiCategory(row)); // v538: nie „Kombi-Leads“ aus einem Gespräch");
    const kombi = read("./kombi-leads.ts");
    expect(kombi).toContain("deliverAfterApproval(db, tenantId, row.id, null, now)"); expect(kombi).toContain("KOMBI_STOP_STATUSES"); expect(kombi).toContain("kombiLateReason(KOMBI_LATE_DAYS)");
    // die Bewertung der Gespräche und die Opt-in-Prüfung bleiben unberührt
    expect(kombi).not.toMatch(/evaluateTranscript|reviewCall|optIns/);
  });
});
