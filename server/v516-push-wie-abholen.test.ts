/**
 * v516 – Wärmekraft schickt eine eigene Eingangs-Adresse (16.12., 10:22): Leads per Push „wie beim Abholen“ statt Abholen.
 * Body genau wie ein Eintrag beim Abholen (ohne delivery_id und reported), Testlead mit den Fragen der Kampagne, Dublette auch bei „3 Versuche“.
 * Alle Namen, Adressen und Nummern hier sind erfunden.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEndpointBody, leadTemplateValues } from "./outbound-templates";
import { PULL_FORMAT_TEMPLATE, buyerPullItem, buyerPushItem, isPullFormatTemplate } from "../shared/buyer-pull";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lead = (metadata: Record<string, unknown>) => ({ id: 812, publicId: "WK7Q2M", firstName: "Jonas", lastName: "Beispiel", email: "jonas@beispiel.invalid", phone: "0171 2345678", postcode: "64283", city: "Darmstadt", country: "DE", metadata, createdAt: new Date("2026-12-16T08:00:00Z") });
const category = { name: "Wärmepumpe", shortcode: "WP" };

describe("v516 Push „wie beim Abholen“", () => {
  it("der Body ist ein Eintrag wie beim Abholen – ohne delivery_id und reported, mit Preis, Adresse und allen Antworten", () => {
    const values = leadTemplateValues(lead({ salutation: "Herr", street: "Rheinstraße 12a", gebaeudetyp: "Ein-/Zweifamilienhaus", ist_eigentuemer: "Ja", installationszeitraum: "in 1 bis 3 Monaten", recording: "https://aufnahme.invalid/1.mp3", agent: "Agent Beta", optInToken: "geheim" }), category, { unit_price: "45.00", order_number: "ORD-TEST" });
    const built = buildEndpointBody({ bodyTemplate: PULL_FORMAT_TEMPLATE, omitAutoFields: true, valueMappings: [] }, values);
    expect(built.json).toBe(true);
    const payload = built.payload as Record<string, unknown>;
    const pulled = buyerPullItem({ deliveryId: 77, deliveredAt: new Date(), price: "45.00", categoryName: "Wärmepumpe", reported: null, values });
    const { delivery_id: _d, reported: _r, delivered_at: _a, ...samePart } = pulled;
    expect(payload).toMatchObject(samePart);
    expect(Object.keys(payload)).toEqual(["lead_id", "lead_number", "delivered_at", "category", "price_net", "test", "salutation", "first_name", "last_name", "email", "phone", "street", "house_number", "postal_code", "city", "country_code", "answers"]);
    expect(payload).toMatchObject({ lead_id: "WK7Q2M", lead_number: 812, category: "Wärmepumpe", price_net: "45.00", test: false, salutation: "Herr", street: "Rheinstraße", house_number: "12a", postal_code: "64283", city: "Darmstadt", country_code: "DE" });
    expect(payload.answers).toEqual({ gebaeudetyp: "Ein-/Zweifamilienhaus", ist_eigentuemer: "Ja", installationszeitraum: "in 1 bis 3 Monaten" });
    expect(JSON.stringify(payload)).not.toMatch(/aufnahme\.invalid|Agent Beta|geheim/);
    expect(new Date(String(payload.delivered_at)).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("Testlead: „test“ steht oben auf true, nicht unter den Antworten; Werte-Ersetzungen gelten", () => {
    const values = leadTemplateValues(lead({ test: true, ist_eigentuemer: "ja" }), category, { test: true, unit_price: "0.00" });
    const item = buyerPushItem(values);
    expect(item.test).toBe(true); expect(item.price_net).toBe("0.00"); expect(item.answers).toEqual({ ist_eigentuemer: "ja" });
    const mapped = buildEndpointBody({ bodyTemplate: ` ${PULL_FORMAT_TEMPLATE}\n`, omitAutoFields: false, valueMappings: [{ field: "ist_eigentuemer", ourValue: "ja", customerCode: "Ja" }] }, values);
    expect((mapped.payload as { answers: Record<string, string> }).answers).toEqual({ ist_eigentuemer: "Ja" });
    expect(Object.keys(mapped.payload as object)).not.toContain("delivery_id"); // auch ohne „Nur Template senden“ kommt nichts dazu
    expect(isPullFormatTemplate("{{lead_wie_beim_abholen}}")).toBe(true); expect(isPullFormatTemplate('{"a":"{{lead_wie_beim_abholen}}"}')).toBe(false); expect(isPullFormatTemplate(null)).toBe(false);
  });

  it("Testlead der Schnittstelle nimmt die Fragen der Kampagne (wie beim Abholen mit ?test=1); Dublette auch bei „3 Versuche“", () => {
    const admin = read("./integration-admin.ts");
    // seit v519 auch bei der Vorlage „GoHighLevel“
    expect(admin).toContain("const pullSource = isPullFormatTemplate(endpoint.bodyTemplate) || isGhlTemplate(endpoint.bodyTemplate) ? await buyerTestSource(db, tenantId, membershipId).catch(() => null) : null;");
    expect(read("./buyer-pull.ts")).toContain("export async function buyerTestSource(");
    const pipeline = read("./lead-pipeline.ts");
    expect(pipeline).toContain('const refusedAs = quickHere && !duplicateAnswer ? null : duplicateAnswer ? "dublette" :');
    expect(pipeline).toContain("if (quickHere && !duplicateAnswer) quickFailure =");
    const tab = read("../client/src/components/IntegrationTab.tsx");
    expect(tab).toContain('onClick={applyPullFormat}>Wie beim Abholen</Button>');
    expect(tab).toContain("Wie beim Abholen: Den Body baut die Software selbst.");
  });

  it("Hilfe erklärt Push wie beim Abholen", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "push-wie-abholen-516")!;
    expect(topic.answer).toContain("seit Version 516"); expect(topic.answer).toContain("Wie beim Abholen");
    for (const said of ["Wärmekraft hat uns eine Adresse geschickt – wie schicken wir die Leads per Push?", "Was heißt wie beim Abholen?", "lead-api-intake"]) expect(topic.keys.test(said), said).toBe(true);
    expect(helpAnswer("Wie schicken wir Wärmekraft die Leads per Push an ihre Adresse?")).toContain("seit Version 516");
  });
});
