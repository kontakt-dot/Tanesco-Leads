import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { aroundhomeSubIdKey, parseTransactions } from "./partner-accounts";
import { helpAnswer } from "../shared/help-knowledge";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/**
 * Version 583 – Fragen und Bilder vom 31.12.:
 *  - 15:28 „Around synchronisiert auch noch nicht – was tun, damit es jetzt funktioniert?“ → Zuordnung über die Sub-ID (unsere Lead-Nummer)
 *  - 15:33 „Ja: echte Gesamtsumme ab jetzt“ (Auszahlung von WattFox) → WattFox-Meldungen ohne Lead von uns werden aufgehoben, zählen aber sonst nirgends
 *  - 15:26 „Die Zahlen 1, 2, 3, 4 – unten drunter ist so ein weißer Strich. Das muss weg“ → die Nummer schlicht, ohne Schein
 *  - 15:36 „Schreib dazu eigener Zeitraum, nicht nur eigener, bei dem Button“ (Vertriebspipeline)
 * Alle Werte sind erfunden.
 */
describe("Version 583 – Aroundhome über die Sub-ID", () => {
  it("die Daten-API von Aroundhome (easy Marketing): Sub-ID, Status 1 = bestätigt, Provision mit Komma", () => {
    const rows = parseTransactions(JSON.stringify([{ criterion: "verschluesselt-1", trackingtime: "2026-12-20 10:15:00", subid: "AB12CD34EF", status: "1", provision: "50,00", trigger_title: "solaranlagen" }]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reference: "verschluesselt-1", leadPublicId: "", subId: "AB12CD34EF", status: "bestätigt", commission: 50, category: "Solaranlagen" });
  });
  it("fester Schlüssel aus Sub-ID, Zeitpunkt und Sparte – die verschlüsselte Nummer spielt keine Rolle", () => {
    const one = parseTransactions(JSON.stringify([{ criterion: "a", trackingtime: "2026-12-20 10:15:00", subid: "AB12CD34EF", status: "1", provision: "50", trigger_title: "solaranlagen" }]))[0];
    const two = parseTransactions(JSON.stringify([{ criterion: "b", trackingtime: "2026-12-20 10:15:00", subid: "AB12CD34EF", status: "3", provision: "50", trigger_title: "solaranlagen" }]))[0];
    expect(aroundhomeSubIdKey(one)).toBe(aroundhomeSubIdKey(two));
    expect(aroundhomeSubIdKey(one).startsWith("sub:AB12CD34EF|")).toBe(true);
    expect(aroundhomeSubIdKey({ subId: "X".repeat(300), date: "", category: "" }).length).toBe(160);
  });
  it("der Abgleich sucht zuerst wie bisher, dann über die Sub-ID; Testleads und Haustür-Sub-IDs bleiben ohne Lead; der Satz nennt die Zahl", () => {
    const code = read("./partner-accounts.ts");
    expect(code).toContain("const viaSubId = direct ? undefined : await findLeadBySubId(db, tenantId, row.subId);");
    expect(code).toContain("const externalId = direct ? row.reference || row.leadPublicId : viaSubId ? aroundhomeSubIdKey(row) : \"\";");
    expect(code).toContain("if (!value || value.length > 16 || /^test-/i.test(value)) return undefined;");
    expect(code).toContain("${matched} zugeordnet${bySubId ? ` (${bySubId} über die Sub-ID)` : \"\"}");
  });
});

describe("Version 583 – WattFox: Meldungen ohne Lead werden für die Auszahlung aufgehoben", () => {
  it("nur mit Bestell-ID, ohne Lead; keine Transaktion; die Liste „Meldungen von WattFox“ zeigt weiter nur Meldungen mit Lead", () => {
    const code = read("./partner-accounts.ts");
    const unmatched = code.slice(code.indexOf("if (!lead) {", code.indexOf("export async function handleWattfoxCallback")), code.indexOf("const externalId = call.order || lead.publicId;"));
    expect(unmatched).toContain("if (call.order) await db.insert(partnerCallbacks).values({ tenantId: account.tenantId, provider: \"wattfox\", accountId: account.id, leadId: null,");
    expect(unmatched).not.toContain("upsertPartnerTransaction");
    expect(unmatched).toContain("counted: false");
    expect(code).toContain("const ours = and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.accountId, account.id), isNotNull(partnerCallbacks.leadId));");
  });
});

describe("Version 583 – Kleinigkeiten", () => {
  it("die Nummer des Kunden in der Auslieferungsverteilung ohne Verlauf, Rand und Schein; nur Farben aus dem Schema", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("─── Version 583 ───"));
    expect(block).toContain(".db .db-orders.is-grouped .db-customer em,.db .db-customer em{background:var(--lt-accent-strong);border:0;box-shadow:none}");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("Vertriebspipeline: „Eigener Zeitraum“ statt „Eigener“", () => {
    const page = read("../client/src/components/SalesPipelineWorkspace.tsx");
    expect(page).toContain('["custom", "Eigener Zeitraum"');
    expect(page).not.toContain('["custom", "Eigener"]');
  });
  it("Hilfe", () => {
    expect(helpAnswer("around synchronisiert auch noch nicht was tun damit es jetzt funktioniert")).toContain("Seit Version 583 ordnet die Software zusätzlich über die Sub-ID zu.");
    expect(helpAnswer("Aroundhome zeigt 0,00 € validiert")).toContain("„Jetzt abgleichen“");
  });
});
