import { describe, expect, it } from "vitest";
import { API_ERROR_GUIDE, buildApiErrorOverview, type ApiEventRow } from "../shared/api-errors";
import { readFileSync } from "node:fs";

/**
 * Version 437 – Wunsch: „Wenn der Kunde Dubletten hat, also den Kontakt bereits kennt, ist es kein API-Fehler – korrigier das.“
 * In der API-Gesundheit zählt „Der Empfänger kennt diesen Kontakt schon“ als Dublette: kein „Wackelt“, kein „Letzter Fehler“, eigene Zahl.
 * Alle Namen und Adressen sind erfunden.
 */
const now = new Date("2026-12-04T09:00:00Z"); const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
let eventId = 0;
const event = (values: Partial<ApiEventRow>): ApiEventRow => ({ id: (eventId += 1), leadId: null, integrationId: null, endpointId: 30, eventType: "abgelehnt", responseStatus: null, responseBody: null, externalReference: null, occurredAt: ago(60), ...values });
const base = { now, days: 30, leads: [], deliveries: [], notes: [], integrations: [], categories: [{ id: 1, name: "Photovoltaik" }], endpoints: [{ id: 30, url: "https://api.muster-solar.example/leads", enabled: true, buyerName: "Muster Solar GmbH", categoryName: "Photovoltaik", membershipId: 91 }] };
const health = (rows: Array<Partial<ApiEventRow>>) => buildApiErrorOverview({ ...base, events: rows.map((values, index) => event({ leadId: index + 1, occurredAt: ago(500 - index), ...values })) }).health[0];
const arrived = { eventType: "geliefert", responseStatus: 200 } as const;
// So antworten Empfänger, wenn sie den Kontakt schon haben – mit 400 und einem Satz oder mit 409
const known = { responseStatus: 400, responseBody: '{"error":"Lead already exists"}' } as const;
const conflict = { responseStatus: 409, responseBody: "Conflict" } as const;
const badMail = { responseStatus: 422, responseBody: '{"errors":{"email":["is invalid"]}}' } as const;

describe("Version 437 – Dubletten sind kein API-Fehler", () => {
  it("viele Dubletten: die Schnittstelle läuft – kein „Wackelt“, kein „Letzter Fehler“, eine eigene Zahl", () => {
    const row = health([...Array.from({ length: 10 }, () => arrived), ...Array.from({ length: 11 }, () => known), conflict]);
    expect(row).toMatchObject({ state: "gut", sent: 22, failed: 12, refused: 0, duplicates: 12, lastError: null, lastErrorAt: null });
    expect(row.stateText).toBe("Läuft – 12 Kontakte kannte der Empfänger schon");
    // vorher (bis v436): „Wackelt – der Empfänger lehnt viele Leads ab“ und als letzter Fehler „Der Empfänger kennt diesen Kontakt schon.“
    expect(row.stateText).not.toContain("lehnt");
  });

  it("nur Dubletten, nichts angekommen: trotzdem kein Fehler – der Empfänger hat geantwortet", () => {
    expect(health([known])).toMatchObject({ state: "gut", stateText: "Läuft – der Empfänger kannte den Kontakt schon", duplicates: 1, lastError: null });
    expect(health([known, conflict, known])).toMatchObject({ state: "gut", stateText: "Läuft – der Empfänger kannte alle Kontakte schon", duplicates: 3, lastError: null });
    expect(health([arrived, known])).toMatchObject({ state: "gut", stateText: "Läuft – einen Kontakt kannte der Empfänger schon" });
  });

  it("echte Absagen und Fehler zählen weiter – Dubletten verwässern die Rechnung nicht und sind nie der „Letzte Fehler“", () => {
    // 3 Absagen wegen der Angaben unter 4 Übergaben ohne Dubletten → wie bisher „lehnt viele Leads ab“, auch wenn viele Dubletten dazukommen
    const mixed = health([arrived, badMail, badMail, badMail, ...Array.from({ length: 8 }, () => known)]);
    expect(mixed).toMatchObject({ state: "warnung", stateText: "Erreichbar – der Empfänger lehnt viele Leads ab", refused: 3, duplicates: 8 });
    expect(mixed.lastError).toMatchObject({ httpStatus: 422 }); // die letzte echte Absage – nicht die Dubletten danach
    // eine Störung bleibt eine Störung, auch zwischen Dubletten
    const fault = health([arrived, known, { responseStatus: 503 }]);
    expect(fault).toMatchObject({ state: "warnung", stateText: "Die letzte Übergabe ist fehlgeschlagen", duplicates: 1, lastError: { httpStatus: 503 } });
    // nach der Störung antwortet der Empfänger wieder (mit einer Dublette) → „zuletzt hat der Empfänger wieder geantwortet“
    expect(health([{ responseStatus: 503 }, known])).toMatchObject({ state: "warnung", stateText: "Viele Übergaben fehlgeschlagen – zuletzt hat der Empfänger wieder geantwortet", lastError: { httpStatus: 503 } });
  });

  it("die Karte nennt Dubletten getrennt; die Erklärung sagt, dass sie kein Fehler sind", () => {
    const source = readFileSync("client/src/components/ApiErrorsWorkspace.tsx", "utf8");
    expect(source).toContain('`${row.duplicates} ${row.duplicates === 1 ? "Dublette" : "Dubletten"}`');
    expect(source).toContain("row.failed - row.refused - (row.duplicates ?? 0)");
    const guide = API_ERROR_GUIDE.find((item) => item.kind === "dublette")!;
    expect(guide.codes).toBe("400 · 409"); expect(guide.what).toContain("kein Fehler der Schnittstelle");
  });
});
