import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { WATTFOX_PORTAL_STEPS, WATTFOX_WEBHOOK_FIELDS, cleanCallbackParams, readWattfoxCallback, wattfoxWebhookAddress } from "../shared/wattfox-webhook";

/**
 * Version 403 – die Anleitung für WattFox nach dem echten Portal (Bild vom 30.11.2026, Ziel-Konfiguration der bisherigen Verbindung):
 * Das Feld heißt „Tracking-URL“, die Methode „Connector type“; den Wert jedes Feldes wählt man aus einer Liste (Order ID #{ORDER_ID},
 * Conversion status #{CONVERSION_STATUS}, Commission amount #{COMM_AMOUNT}, Timestamp #{TIME_STAMP}, Note #{CONVERSION_NOTE}).
 * Die bisherige Verbindung erkennt die Leads nur über die Order ID – genau wie Tanesco Leads (Partner-Referenz = Nummer beim Käufer).
 * Alle Werte hier sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 403 – WattFox wie im echten Portal", () => {
  it("die Felder tragen die Einträge der Auswahlliste – Name und Code", () => {
    expect(WATTFOX_WEBHOOK_FIELDS.map((field) => [field.key, field.placeholder, field.code])).toEqual([
      ["bestell_id", "Order ID", "#{ORDER_ID}"], ["status", "Conversion status", "#{CONVERSION_STATUS}"], ["provision", "Commission amount", "#{COMM_AMOUNT}"], ["zeitpunkt", "Timestamp", "#{TIME_STAMP}"], ["grund", "Note", "#{CONVERSION_NOTE}"],
    ]);
    expect(wattfoxWebhookAddress("https://leads.example/api/partner/wattfox/ABC")).toBe("https://leads.example/api/partner/wattfox/ABC?bestell_id=&status=&provision=&zeitpunkt=&grund=");
  });

  it("die Schritte nennen „Tracking-URL“, „Connector type“ und das Auswählen aus der Liste – nicht mehr „Ziel-URL“ und „ziehen“", () => {
    const all = WATTFOX_PORTAL_STEPS.map((step) => `${step.title} ${step.text}`).join(" ");
    expect(all).toContain("Connector type „GET“"); expect(all).toContain("bei „Tracking-URL“ die Adresse einfügen"); expect(all).toContain("Unter „Parameter“ stehen dann die fünf Felder");
    expect(WATTFOX_PORTAL_STEPS[2]).toEqual({ title: "Werte auswählen", text: "Wähl bei jedem Feld rechts den passenden Wert aus der Liste: bestell_id → „Order ID“, status → „Conversion status“, provision → „Commission amount“, zeitpunkt → „Timestamp“, grund → „Note“ (siehe Tabelle). Speichern." });
    expect(all).not.toMatch(/Ziel-URL|hineinziehen|Zieh die/);
    const panel = read("../client/src/components/WattfoxConnect.tsx");
    expect(panel).toContain("<th>Wert in der Liste bei WattFox</th>"); expect(panel).toContain('<span className="wf-code">{field.code}</span>');
    expect(panel).toContain("Adresse kopiert – jetzt bei WattFox als Tracking-URL einfügen."); expect(panel).not.toContain("Ziel-URL");
  });

  it("eine Ziel-Konfiguration mit den Feldnamen der bisherigen Verbindung (key, order, status, note, amount, ts) wird genauso verstanden – „key“ wird nicht gespeichert", () => {
    const params = { key: "fremder-schluessel-123", order: "2850001", status: "rejected", note: "Dublette", amount: "0.00", ts: "1764500000" };
    expect(readWattfoxCallback(params)).toMatchObject({ order: "2850001", references: ["2850001"], kind: "cancelled", reason: "Dublette", commission: 0 });
    expect(readWattfoxCallback(params).statusAt!.toISOString()).toBe(new Date(1764500000 * 1000).toISOString());
    expect(cleanCallbackParams(params)).toEqual({ order: "2850001", status: "rejected", note: "Dublette", amount: "0.00", ts: "1764500000" });
  });

  it("der Zeitpunkt gilt vom ersten Aufruf an – WattFox schickt ihn bei jeder Änderung mit", () => {
    expect(read("./partner-accounts.ts")).toContain("transactionAt: call.at, keepTransactionAt: true,");
    expect(read("./partner-report.ts")).toContain("&& !(tx.keepTransactionAt && known.transactionAt)) patch.transactionAt = tx.transactionAt;");
  });

  it("Hilfe: Fragen mit den Wörtern aus dem Portal führen zur Anleitung", () => {
    for (const question of ["Was trage ich bei WattFox als Tracking-URL ein?", "Welchen Connector type nehme ich bei WattFox?", "Welche Order ID schickt WattFox?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Connector type „GET“"); expect(answer, question).toContain("bestell_id → „Order ID“");
    }
  });
});
