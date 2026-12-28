import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RECLAIM_LOG_EMPTY, RECLAIM_LOG_KEEP_DAYS, RECLAIM_LOG_NOTE, RECLAIM_OUTCOME, RECLAIM_TONE_LABEL, reclaimOutcomeOf, reclaimSummary, type ReclaimOutcome } from "../shared/reclaim-log";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 565 – „ok plan für ghl anbindung gebe der rest der fehlt setze es jetzt auf“ (28.12., 14:44): Aus dem Plan vom 14.12. (Hyper über GoHighLevel) war
 * nur die Liste der Rückmeldungen offen. Dazu die Fragen von 14:55/14:56 (Testlead ohne PLZ/Straße, leere Felder): Hinweise im Kasten der Vorlage.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const handler = () => { const source = read("./publicApi.ts"); return source.slice(source.indexOf("const reclaimHandler = async"), source.indexOf("/** WattFox-Tracking-URL")); };

describe("Version 565 – Rückmeldungen über die Schnittstelle", () => {
  it("jedes Ergebnis hat einen Satz in einfachen Worten und eine Art (zu prüfen, genehmigt, Hinweis, abgelehnt)", () => {
    const outcomes = Object.keys(RECLAIM_OUTCOME) as ReclaimOutcome[];
    expect(outcomes).toHaveLength(14);
    for (const outcome of outcomes) { expect(RECLAIM_OUTCOME[outcome].text.length).toBeGreaterThan(10); expect(Object.keys(RECLAIM_TONE_LABEL)).toContain(RECLAIM_OUTCOME[outcome].tone); }
    expect(RECLAIM_OUTCOME.angelegt).toEqual({ text: "Reklamation angelegt – wartet auf deine Prüfung unter „Reklamationen“", tone: "offen" });
    expect(RECLAIM_OUTCOME.test.text).toBe("Testlead – der Rückweg klappt (nichts gespeichert, nichts berechnet)");
    expect(RECLAIM_OUTCOME.frist_vorbei.tone).toBe("abgelehnt"); expect(RECLAIM_OUTCOME.genehmigt.tone).toBe("ok");
    expect(reclaimOutcomeOf("frist_vorbei")).toBe("frist_vorbei"); expect(reclaimOutcomeOf("unbekannt")).toBe("nicht_gefunden");
    expect(RECLAIM_LOG_KEEP_DAYS).toBe(180);
    expect(RECLAIM_LOG_NOTE).toContain("keine Kommentare, kein Token, keine Angaben aus dem Lead"); expect(RECLAIM_LOG_EMPTY).toContain("Dubletten-Phase");
  });
  it("Zusammenfassung der letzten 30 Tage", () => {
    const now = new Date("2026-12-28T14:00:00Z"); const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
    expect(reclaimSummary([], now)).toBeNull();
    expect(reclaimSummary([{ at: at(1), outcome: "angelegt" }, { at: at(2), outcome: "angelegt" }, { at: at(3), outcome: "test" }, { at: at(4), outcome: "frist_vorbei" }, { at: at(40), outcome: "angelegt" }], now))
      .toBe("Letzte 30 Tage: 4 Meldungen – 2 zu prüfen, 1 Testlead, 1 abgelehnt");
    expect(reclaimSummary([{ at: at(1), outcome: "genehmigt" }], now)).toBe("Letzte 30 Tage: 1 Meldung – 1 genehmigt");
  });
  it("/api/reclaim: jede Antwort nach der Anmeldung geht in die Liste – mit dem passenden Ergebnis; nie Kommentar oder Token", () => {
    const body = handler();
    expect(body.match(/return finish\(/g)).toHaveLength(16);
    expect(body.match(/return res\.status\(/g)).toHaveLength(2); // nur „Unauthorized“ (Absender unbekannt) und in finish selbst
    const outcomes = Array.from(body.matchAll(/return finish\((\d+), [^;]*?, ("[a-z_]+"|autoAccept \? "genehmigt" : "angelegt")(?:, \{[^}]*\})?\);/g)).map((match) => `${match[1]} ${match[2]}`);
    expect(outcomes).toEqual(["403 \"firmen_token\"", "422 \"ohne_grund\"", "403 \"konto_fehlt\"", "200 \"test\"", "404 \"nicht_gefunden\"", "404 \"nicht_gefunden\"", "403 \"sofort_angenommen\"", "403 \"frist_vorbei\"", "403 \"frist_vorbei\"", "403 \"art_gesperrt\"", "422 \"grund_unbekannt\"", "403 \"grund_gesperrt\"", "403 \"grund_gesperrt\"", "409 \"schon_reklamiert\"", "409 \"nicht_reklamierbar\"", "200 autoAccept ? \"genehmigt\" : \"angelegt\""]);
    // gespeichert wird: Lead-Nummer wie gesendet und Grund – nicht der Kommentar
    expect(body).toContain("leadRef: [text(sent.lead_number), text(sent.lead_id ?? sent.leadId), text(sent.partner_lead_id)].find(Boolean) ?? null, reason: text(sent.reason) || null");
    const log = read("./reclaim-log.ts");
    expect(log).toContain("db.insert(reclaimLog).values({ ...entry, leadRef: clip(entry.leadRef, 64), reason: clip(entry.reason, 80) })");
    const entryType = log.slice(log.indexOf("export type ReclaimLogEntry"), log.indexOf("\n", log.indexOf("export type ReclaimLogEntry")));
    expect(entryType).toBe("export type ReclaimLogEntry = { tenantId: number; membershipId: number | null; leadId: number | null; leadRef: string | null; reason: string | null; httpStatus: number; outcome: ReclaimOutcome; claimId: number | null };");
    expect(read("../drizzle/schema.ts")).toMatch(/export const reclaimLog = mysqlTable\("reclaimLog", \{ id: [^}]*leadRef: varchar\("leadRef", \{ length: 64 \}\), reason: varchar\("reason", \{ length: 80 \}\), httpStatus/);
    expect(read("../drizzle/schema.ts").slice(read("../drizzle/schema.ts").indexOf('mysqlTable("reclaimLog"'))).not.toMatch(/^[^\n]*comment/);
  });
  it("Datenbank: neue, leere Tabelle; Journal 162", () => {
    const migration = read("../drizzle/0162_rueckmeldungen.sql");
    expect(migration).toContain("CREATE TABLE `reclaimLog`"); expect(migration).toContain("CREATE INDEX `reclaim_log_member_idx` ON `reclaimLog` (`tenantId`,`membershipId`,`createdAt`);");
    expect(migration).not.toMatch(/\bUPDATE\b|\bINSERT\b|ALTER TABLE/i);
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string }> };
    expect(journal.entries.find((entry) => entry.idx === 162)).toMatchObject({ tag: "0162_rueckmeldungen" });
  });
  it("Zugriff: nur Inhaber und Admins; Käufer selbst sehen die Liste nicht", () => {
    const routers = read("./routers.ts"); const set = (name: string) => routers.split("\n").find((line) => line.startsWith(`const ${name} = new Set([`)) ?? "";
    expect(set("RESTRICTED_QUERIES")).toContain('"reclaimLog"'); expect(set("ADMIN_ONLY_QUERIES")).toContain('"reclaimLog"');
    expect(set("PARTNER_QUERIES")).not.toContain('"reclaimLog"');
    expect(routers).toContain("reclaimLog: leadopsProcedure.input(z.object({ membershipId: z.number().int().positive(), limit: z.number().int().min(1).max(200).optional() }))");
  });
  it("Oberfläche: Reiter „Reklamation“ und Kasten GoHighLevel; Hinweise „Noch nicht gespeichert“, alte Zuordnungen, ein Feld zweimal, Testlead als Dublette", () => {
    expect(read("../client/src/components/MemberDetail.tsx")).toContain('title="Rückmeldungen über die Schnittstelle"');
    const ghl = read("../client/src/components/GhlEndpoint.tsx");
    expect(ghl).toContain("<ReclaimLog membershipId={membershipId} compact />");
    expect(ghl).toContain("Noch nicht gespeichert: Pipeline, Phase und Felder gelten erst nach „Speichern“ – auch für den Testlead.");
    expect(ghl).toContain("Alte Zuordnungen entfernt – diese Angaben gibt es nicht mehr:");
    expect(ghl).toContain("Geht so nicht raus: „{other}“ füllt dieses Feld schon.");
    expect(ghl).toContain("Um die Felder neu zu prüfen: diesen Kontakt in GoHighLevel löschen und noch einmal „Testlead senden“.");
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("/* ─────────────────────────── Version 565"));
    expect(block.length).toBeGreaterThan(500); expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("Kampagnen vom Dialer: „Neue Kampagne …“ nur, solange die Dialer-Kampagne nirgends hingehört (Wunsch vom 28.12., 15:11)", () => {
    const qa = read("../client/src/components/CallQaWorkspace.tsx");
    expect(qa).toContain('{row.via !== "zuordnung" && !names.some((name) => campaignKey(name) === campaignKey(row.name)) ? <option value="__neu__">Neue Kampagne „{row.name}“</option> : null}');
    expect(read("../shared/alarm.ts")).toContain("in der Qualitätskontrolle bei „KI heute“"); // der Menüpunkt heißt Qualitätskontrolle (Hinweis vom 28.12., 15:09)
  });
  it("Hilfe", () => {
    expect(helpAnswer("Wo sehe ich die Rückmeldungen von Hyper?")).toContain("Seit Version 565 siehst du jede Rückmeldung");
    expect(helpAnswer("Kommen die Dubletten von GoHighLevel an?")).toContain("Seit Version 565");
    expect(helpAnswer("Was ist eine Dublette?")).not.toContain("Version 565");
  });
});
