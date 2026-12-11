import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUYER_PULL_PATH, BUYER_PULL_SCOPE, buyerPullItem, clampPullLimit, isBuyerPullToken } from "../shared/buyer-pull";
import { isConversationKey, isOptInKey } from "../shared/lead-fields";
import { helpAnswer } from "../shared/help-knowledge";
import { leadTemplateValues } from "./outbound-templates";

/**
 * Version 487 – Abholen per Schnittstelle (Wunsch vom 11.12., Wärmekraft: „… dass ich ihm eine Endpoint-URL schicke mit API-Token, und er macht den
 * Rest“ – gemeint: Der Käufer holt seine Leads selbst ab). Alle Namen und Angaben sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const lead = {
  id: 4711, publicId: "WK7Q2M9X", firstName: "Max", lastName: "Mustermann", email: "max@beispiel.example", phone: "0170 1234567", postcode: "60311", city: "Frankfurt am Main", country: "DE", createdAt: "2026-12-11T09:00:00.000Z",
  metadata: { anrede: "Herr", street: "Musterweg 12", gebaeudetyp: "Ein-/Zweifamilienhaus", projektstart: "In 1 bis 3 Monaten", heizung: "Gas", callScore: 87, callVerdict: "freigegeben", dialerNote: "Rückruf 14 Uhr", optInNumber: "OI-123", optInProofUrl: "https://beispiel.example/nachweis" },
};

describe("v487 – Abholen per Schnittstelle", () => {
  it("ein abgeholter Lead: Kontakt oben, Angaben unter „answers“ – nie Gespräch, Bewertung, Dialer-Notiz oder Einwilligung", () => {
    const item = buyerPullItem({ deliveryId: 1201, deliveredAt: "2026-12-11T10:15:00.000Z", price: "45", categoryName: "Wärmepumpe", reported: null, values: leadTemplateValues(lead, { name: "Wärmepumpe", shortcode: "WP", conversationKeys: [] }) });
    expect(item).toMatchObject({ delivery_id: 1201, lead_id: "WK7Q2M9X", lead_number: 4711, delivered_at: "2026-12-11T10:15:00.000Z", category: "Wärmepumpe", price_net: "45.00", reported: null,
      salutation: "Herr", first_name: "Max", last_name: "Mustermann", email: "max@beispiel.example", street: "Musterweg", house_number: "12", postal_code: "60311", city: "Frankfurt am Main", country_code: "DE" });
    expect(item.answers).toEqual({ gebaeudetyp: "Ein-/Zweifamilienhaus", projektstart: "In 1 bis 3 Monaten", heizung: "Gas" });
    for (const key of Object.keys(item.answers)) { expect(isConversationKey(key), key).toBe(false); expect(isOptInKey(key), key).toBe(false); }
    expect(JSON.stringify(item)).not.toMatch(/callScore|freigegeben|Rückruf|OI-123|nachweis/);
  });

  it("Seiten: höchstens 100 je Abruf, Standard 50; der Käufer-Token ist ein eigener Bereich", () => {
    expect([clampPullLimit(undefined), clampPullLimit("0"), clampPullLimit("-3"), clampPullLimit("20"), clampPullLimit("500"), clampPullLimit("abc")]).toEqual([50, 50, 50, 20, 100, 50]);
    expect(BUYER_PULL_SCOPE).toBe("buyer:leads"); expect(BUYER_PULL_PATH).toBe("/api/v1/buyer/leads");
    expect(isBuyerPullToken(["buyer:leads"])).toBe(true); expect(isBuyerPullToken(["leads:write"])).toBe(false); expect(isBuyerPullToken(null)).toBe(false);
  });

  it("Server: Abholen und Dublette melden mit dem Käufer-Token; einliefern kann er damit nicht; Lieferanten- und Käufer-Token bleiben getrennt", () => {
    const api = read("server/publicApi.ts");
    expect(api).toContain("app.get(BUYER_PULL_PATH, async (req: Request, res: Response) => {");
    expect(api).toContain("const auth = await verifyBearer(req, BUYER_PULL_SCOPE); if (!auth) return res.status(401).json({ error: \"Unauthorized\" });");
    expect(api).toContain("if (!auth.membershipId) return res.status(403).json({ error: \"a personal buyer token is required\" });");
    expect(api).toContain("app.post(`${BUYER_PULL_PATH}/:leadId/duplicate`");
    expect(api).toContain("const auth = (await verifyBearer(req, \"leads:write\")) ?? (await verifyBearer(req, BUYER_PULL_SCOPE));");
    // Einliefern verlangt weiter „leads:write“ – den Bereich hat der Käufer-Token nicht
    expect(api).toContain("app.post(\"/api/v1/leads\", async (req: Request, res: Response) => {\n    const auth = await verifyBearer(req, \"leads:write\");");
    const pull = read("server/buyer-pull.ts");
    expect(pull).toContain("scopes: [BUYER_PULL_SCOPE]");
    expect(pull).toContain("leadTemplateValues(lead, category)");
    expect(pull).toContain('inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"])');
    const admin = read("server/member-admin.ts");
    expect(admin).toContain("const older = own.filter((row) => !isBuyerPullToken(row.scopes)).map((row) => row.id);");
    const routers = read("server/routers.ts");
    expect(routers).toContain('"issueSupplierToken", "issueBuyerToken" /* v487 */');
    expect(routers.match(/"revealBuyerToken" \/\* v487 \*\//g)?.length).toBe(2); // eingeschränkt und nur für Inhaber und Admins
  });

  it("Oberfläche: Kunden → Käufer → „Integration“ → „Abholen per Schnittstelle“; API-Dokumentation; Hilfe", () => {
    const tab = read("client/src/components/IntegrationTab.tsx");
    for (const must of ['aria-label="Abholen per Schnittstelle"', "<PullAccess membershipId={membershipId} />", "\"Neuen Token erzeugen\"", "Dublette melden", "nicht in einer normalen E-Mail"]) expect(tab).toContain(must);
    const docs = read("client/src/components/ApiDocsPanel.tsx");
    expect(docs).toContain("GET /api/v1/buyer/leads — LEADS ABHOLEN (KÄUFER)"); expect(docs).toContain("POST /api/v1/buyer/leads/{lead_id}/duplicate — DUBLETTE MELDEN (KÄUFER)");
    expect(helpAnswer("Der IT-ler will eine Endpoint-URL mit API-Token, damit er die Leads selbst abholt")).toContain("Abholen per Schnittstelle (seit Version 487)");
    expect(helpAnswer("Wo finde ich den Käufer-Token?")).toContain("„Abholen per Schnittstelle“ → „Neuen Token erzeugen“");
  });
});
