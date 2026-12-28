/**
 * v574 – Vorschau wie am Server (server/integration-admin.ts, testDeliveryEndpoint): Bei der Enpal-Vorlage geht nie ein erfundener Lead raus – Enpal hat keine
 * Testumgebung. „Vorschau zeigen“ baut den Inhalt mit Beispielwerten (shared/enpal.ts) und sagt, was fehlt. Alle anderen Vorlagen wie bisher.
 */
import { ENPAL_TEST_TEXT, enpalPayload, enpalTemplateOptions } from "../../../shared/enpal";

type Handler = (input: any) => unknown;
type Row = Record<string, any>;

export function registerEnpal(env: { procedures: Record<string, Handler>; store: () => { tables: unknown } }): void {
  const inner = env.procedures["leadops.testDeliveryEndpoint"];
  env.procedures["leadops.testDeliveryEndpoint"] = async (input: { membershipId?: number; id?: number } | null | undefined) => {
    const tables = env.store().tables as Record<string, Row[]>;
    const endpoint = (tables.deliveryEndpoints ?? []).find((row) => row.id === input?.id && row.membershipId === input?.membershipId);
    const options = endpoint ? enpalTemplateOptions(endpoint.bodyTemplate) : null;
    if (!endpoint || !options) return inner(input);
    const category = (tables.leadCategories ?? []).find((row) => row.id === endpoint.categoryId);
    const values = { lead_id: "TEST-ENPAL", lead_number: 0, salutation: "Herr", first_name: "Test", last_name: "Lead", email: "test@example.com", phone: "+49 30 0000000", phone_e164: "+49300000000", street: "Musterstraße 12", street_name: "Musterstraße", house_number: "12", postal_code: "10115", city: "Berlin", country_code: "DE", lead_type: category?.name ?? "", lead_type_shortcode: category?.shortcode ?? "", test: true };
    const built = enpalPayload(values, options);
    return { ok: built.missing.length === 0, status: 0, loginOnly: true, partner: "enpal" as const, requestBody: JSON.stringify(built.payload, null, 2), responseBody: built.missing.length ? `Für Enpal fehlt: ${built.missing.join(", ")} – so ginge kein Lead raus. Es wurde nichts gesendet.` : ENPAL_TEST_TEXT };
  };
}
