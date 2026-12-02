import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLeadAuditLog } from "./lead-audit-assembly";
import { endpointLabel } from "./lead-audit-format";
import { orderProgress } from "../shared/order-quantity";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 427 (02.12.) – beim Nachprüfen von Version 426 aufgefallen:
 *  1. Bestellübersicht: „Monatsmenge erreicht – ab 01.01. wieder“ wurde in der Spalte abgeschnitten → kurz „Voll – weiter ab 01.01.“, der ganze Satz beim Drüberfahren.
 *  2. Lead-Log: Bei der Antwort einer Lieferadresse stand „Zielintegration“ bzw. beide Adressen – jetzt „Ziel: Wattfox“ bzw. die Adresse, die geantwortet hat.
 *  3. Lead-Log: Der interne Vermerk „Kette … erschöpft – freigegeben für weitere Ketten/Bestellungen“ steht nicht mehr da.
 * Alle Namen und Adressen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const wednesday = new Date("2026-12-02T14:30:00Z");
const t = (seconds: number) => new Date(Date.UTC(2026, 11, 2, 14, 4, seconds));
const lead = { id: 7, categoryId: 3, status: "dublette", createdAt: new Date("2026-12-02T13:00:00Z") };
const empty = { claimRows: [], claimEventRows: [], automationRows: [], deliveries: [] };

describe("Version 427", () => {
  it("Bestellübersicht: volle Wochen- oder Monatsmenge kurz („Voll – weiter ab …“), der ganze Satz bleibt für das Drüberfahren", () => {
    expect(orderProgress({ quantity: 15, deliveredCount: 90, quantityPeriod: "woche", periodDelivered: 15 }, wednesday)).toMatchObject({ reached: true, foot: "Wochenmenge erreicht – ab Montag, 07.12. wieder", label: "Voll – weiter ab Montag, 07.12." });
    expect(orderProgress({ quantity: 8, deliveredCount: 8, quantityPeriod: "monat", periodDelivered: 8 }, wednesday)).toMatchObject({ foot: "Monatsmenge erreicht – ab 01.01. wieder", label: "Voll – weiter ab 01.01." });
    expect(orderProgress({ quantity: 8, deliveredCount: 8, quantityPeriod: "einmalig" }, wednesday)).toMatchObject({ foot: "0 offen", label: "0 offen" }); // einmalig wie bisher
    expect(orderProgress({ quantity: 8, deliveredCount: 3, quantityPeriod: "woche", periodDelivered: 3 }, wednesday)).toMatchObject({ foot: "5 offen bis Sonntag", label: "5 offen bis Sonntag" });
    const page = read("../client/src/components/OrderOverview.tsx");
    expect(page).toContain("title={periodic ? amountState.foot : undefined}"); expect(page).toContain("periodic && amountState.reached ? amountState.label :");
    expect("Voll – weiter ab Montag, 07.12.".length).toBeLessThanOrEqual(32); // passt in die Spalte (abgeschnitten wurde ab etwa 37 Zeichen)
  });

  it("Name einer Lieferadresse: „Wattfox“ (Adresse oder Vorlage), sonst der Rechnername – nie der Pfad oder ein Schlüssel", () => {
    expect(endpointLabel({ url: "https://prelive.wattfox.net/v1/leads" })).toBe("Wattfox");
    expect(endpointLabel({ url: "https://api-v1.angebote-beispiel.de/leads", bodyTemplate: '{\n  "vorlage": "wattfox",\n  "utm_source": "x"\n}' })).toBe("Wattfox");
    expect(endpointLabel({ url: "https://CRM.Beispiel-Kaeufer.de/api/leads?token=geheim123", bodyTemplate: "" })).toBe("crm.beispiel-kaeufer.de");
    expect(endpointLabel({ url: "kein link" })).toBeNull(); expect(endpointLabel({ url: null })).toBeNull(); expect(endpointLabel(undefined)).toBeNull();
  });

  it("Lead-Log: Nennt ein älterer Vermerk mehrere Adressen, steht bei der Antwort die mit demselben HTTP-Code; „Kette … erschöpft – freigegeben …“ steht nicht mehr da", () => {
    const log = buildLeadAuditLog({ lead, ...empty,
      statusRows: [
        { id: 1, occurredAt: t(1), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "API-Übergabe an API-Calls (crm.angenommen.de/a: HTTP 200; crm.abgelehnt.de/b/reject: HTTP 422): abgelehnt (HTTP 422)" },
        { id: 2, occurredAt: t(2), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "Kette „Bestellung ORD-V427“ erschöpft – freigegeben für weitere Ketten/Bestellungen" },
        { id: 3, occurredAt: t(2), previousStatus: "zugewiesen", nextStatus: "zugewiesen", note: "Kette „Bestellung ORD-V428“ erschöpft – zurück an die Quelle" },
      ],
      integrationRows: [
        { occurredAt: t(1), eventType: "geliefert", integrationName: "crm.angenommen.de", externalReference: "K7-1", responseStatus: 200, responseBody: "ok" },
        { occurredAt: t(1), eventType: "abgelehnt", integrationName: null, externalReference: "K7-1", responseStatus: 422, responseBody: "duplicate" },
      ],
    });
    expect(log.find((item) => item.title === "API-Übergabe abgelehnt")!.detail).toBe("Ziel: crm.abgelehnt.de · Vorgang: K7-1 · HTTP 422 · Rückmeldung: duplicate");
    expect(log.find((item) => item.title === "API-Übergabe erfolgreich")!.detail).toBe("Ziel: crm.angenommen.de · Vorgang: K7-1 · HTTP 200 · Rückmeldung: ok");
    expect(log.some((item) => item.id === "status-2")).toBe(false); // freigegeben: steht nicht mehr da
    expect(log.some((item) => item.id === "status-3")).toBe(true); // zurück an die Quelle: bleibt (das ist eine Entscheidung)
  });

  it("Server und Vorschau: Antworten einer Lieferadresse tragen ihren Namen; der Link bleibt auf dem Server", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("endpointUrl: deliveryEndpoints.url, endpointTemplate: deliveryEndpoints.bodyTemplate, endpointId: integrationEvents.endpointId }).from(integrationEvents).leftJoin(partnerIntegrations, eq(integrationEvents.integrationId, partnerIntegrations.id)).leftJoin(deliveryEndpoints, eq(integrationEvents.endpointId, deliveryEndpoints.id))");
    expect(routers).toContain("const namedRows = integrationRows.map(({ endpointUrl, endpointTemplate, ...row }) => ({ ...row, integrationName: row.integrationName ?? endpointLabel({ url: endpointUrl, bodyTemplate: endpointTemplate }) }));");
    expect(routers).toContain("integrationRows: namedRows, automationRows");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("endpointLabel(T().deliveryEndpoints.find((endpoint) => endpoint.id === row.endpointId)");
  });

  it("Hilfe: „Ziel: Wattfox“, kein Vermerk „Kette … erschöpft“, „Voll – weiter ab …“", () => {
    const log = helpAnswer("Wieso wiederholt sich hier der Lead-Log?");
    expect(log).toContain("„Ziel: Wattfox“"); expect(log).toContain("steht seit Version 427 nicht mehr im Lead-Log");
    expect(helpAnswer("Wie stelle ich eine wöchentliche Menge für die Bestellung ein?")).toContain("„Voll – weiter ab Montag, …“");
  });
});
