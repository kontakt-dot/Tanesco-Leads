import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { FEEDBACK_KINDS, PARTNER_PROVIDERS } from "../shared/partner-report";
import { WATTFOX_KIND, WATTFOX_PORTAL_STEPS, WATTFOX_STATUS_LEGEND, WATTFOX_WEBHOOK_FIELDS, cleanCallbackParams, cleanValue, maskWattfoxAddress, parseAmount, parseWhen, readWattfoxCallback, wattfoxStatusKind, wattfoxTxStatus, wattfoxWebhookAddress } from "../shared/wattfox-webhook";

/**
 * Version 402 – WattFox meldet über die Webhooks im WattFox-Partnerportal (Integrationen → Webhooks: Ziel-Konfigurationen, Regeln,
 * Ersetzungen, Logs). Die Software gibt die Adresse mit leeren Feldern vor; WattFox erkennt sie, man zieht die Platzhalter hinein.
 * Gelesen werden deutsche und englische Status, Beträge mit Komma, nicht ersetzte Platzhalter zählen als leer. Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 402 – Adresse und Felder für WattFox", () => {
  it("die Adresse bringt die Felder mit – in der Reihenfolge der Tabelle; gezeigt wird sie gekürzt", () => {
    // seit v403 fünf Felder – mit den Einträgen der Auswahlliste, wie sie im WattFox-Portal stehen
    expect(WATTFOX_WEBHOOK_FIELDS.map((field) => field.key)).toEqual(["bestell_id", "status", "provision", "zeitpunkt", "grund"]);
    expect(WATTFOX_WEBHOOK_FIELDS.map((field) => field.need)).toEqual(["Pflicht", "Pflicht", "Wichtig", "Gut zu haben", "Gut zu haben"]);
    const address = wattfoxWebhookAddress("https://leads.example/api/partner/wattfox/AbCdEfGh12345678");
    expect(address).toBe("https://leads.example/api/partner/wattfox/AbCdEfGh12345678?bestell_id=&status=&provision=&zeitpunkt=&grund=");
    expect(wattfoxWebhookAddress("https://leads.example/x?a=1")).toBe("https://leads.example/x?a=1&bestell_id=&status=&provision=&zeitpunkt=&grund=");
    expect(wattfoxWebhookAddress("  ")).toBe("");
    expect(maskWattfoxAddress(address)).toBe("https://leads.example/api/partner/wattfox/••••••••5678?bestell_id=&status=&provision=&zeitpunkt=&grund=");
    expect(maskWattfoxAddress(address)).not.toContain("AbCdEfGh");
  });

  it("die Schritte im WattFox-Portal: Adresse, Ziel-Konfiguration, Werte auswählen, Regel (Serverseite, Alle), Prüfen in den Logs", () => {
    expect(WATTFOX_PORTAL_STEPS.map((step) => step.title)).toEqual(["Adresse kopieren", "Ziel-Konfiguration anlegen", "Werte auswählen", "Regel umstellen oder anlegen", "Prüfen"]);
    expect(WATTFOX_PORTAL_STEPS[1].text).toContain("Integrationen → Webhooks → Reiter „Ziel-Konfigurationen“"); expect(WATTFOX_PORTAL_STEPS[1].text).toContain("Connector type „GET“"); expect(WATTFOX_PORTAL_STEPS[1].text).toContain("bei „Tracking-URL“ die Adresse einfügen");
    expect(WATTFOX_PORTAL_STEPS[3].text).toContain("Zustellungsart „Serverseite“"); expect(WATTFOX_PORTAL_STEPS[3].text).toContain("Werbefläche und Advertiser „Alle“");
    expect(WATTFOX_PORTAL_STEPS[4].text).toContain("„200 OK“");
    expect(WATTFOX_STATUS_LEGEND.map((item) => `${item.from} → ${WATTFOX_KIND[item.kind].label}`)).toEqual(["Offen → Offen", "Bestätigt oder Genehmigt → Validiert" /* v559: „validiert“ statt „anerkannt“ */, "Ausgezahlt oder Bezahlt → Ausgezahlt", "Abgelehnt oder Storniert → Storniert"]); // seit v406 groß wie auf der Karte
  });
});

describe("Version 402 – was WattFox schickt, lesen", () => {
  it("Status deutsch und englisch, groß oder klein; Verneinung und Zahlen sind unbekannt (zählen als offen)", () => {
    const cases: Array<[string, string]> = [["Offen", "open"], ["offen", "open"], ["OPEN", "open"], ["pending", "open"], ["Neu", "open"], ["In Prüfung", "open"],
      ["Bestätigt", "confirmed"], ["bestaetigt", "confirmed"], ["Genehmigt", "confirmed"], ["Freigegeben", "confirmed"], ["approved", "confirmed"], ["confirmed", "confirmed"], ["accepted", "confirmed"],
      ["Ausgezahlt", "paid"], ["Bezahlt", "paid"], ["paid", "paid"],
      ["Abgelehnt", "cancelled"], ["Storniert", "cancelled"], ["storno", "cancelled"], ["rejected", "cancelled"], ["canceled", "cancelled"], ["Ungültig", "cancelled"], ["invalid", "cancelled"],
      ["nicht bestätigt", "unknown"], ["unconfirmed", "unknown"], ["7", "unknown"], ["", "unknown"], ["#{STATUS}", "unknown"]];
    for (const [status, kind] of cases) expect(wattfoxStatusKind(status), status).toBe(kind);
    expect(["open", "unknown", "confirmed", "paid", "cancelled"].map((kind) => wattfoxTxStatus(kind as never))).toEqual(["open", "open", "confirmed", "confirmed", "cancelled"]);
  });

  it("Beträge mit Komma oder Punkt, mit Tausenderpunkt und Währung", () => {
    const cases: Array<[unknown, number | null]> = [["87,50", 87.5], ["87.50", 87.5], ["1.234,56", 1234.56], ["1,234.56", 1234.56], ["92 €", 92], ["EUR 12,5", 12.5], ["1.234.567", 1234567], [45, 45], ["", null], ["#{COMMISSION}", null], ["abc", null]];
    for (const [value, amount] of cases) expect(parseAmount(value), String(value)).toBe(amount);
  });

  it("Zeitpunkte: deutsche Schreibweise und ISO ohne Zone in deutscher Zeit, Sekunden seit 1970, ISO mit Zone", () => {
    expect(parseWhen("30.11.2026 14:05")!.toISOString()).toBe("2026-11-30T13:05:00.000Z"); // Winterzeit
    expect(parseWhen("01.07.2026 12:00")!.toISOString()).toBe("2026-07-01T10:00:00.000Z"); // Sommerzeit
    expect(parseWhen("2026-11-30 14:05:30")!.toISOString()).toBe("2026-11-30T13:05:30.000Z");
    expect(parseWhen("30.11.2026")!.toISOString()).toBe("2026-11-29T23:00:00.000Z");
    expect(parseWhen("1764500000")!.toISOString()).toBe(new Date(1764500000 * 1000).toISOString());
    expect(parseWhen("2026-11-30T13:05:00Z")!.toISOString()).toBe("2026-11-30T13:05:00.000Z");
    for (const junk of ["", "morgen", "#{DATE}", "31.02.1890"]) expect(parseWhen(junk), junk).toBeNull();
  });

  it("die Felder der vorgegebenen Adresse – und die älteren Namen der Tracking-URL", () => {
    const fresh = readWattfoxCallback({ bestell_id: "418611", status: "Abgelehnt", provision: "0,00", zeitpunkt: "30.11.2026 14:05", sparte: "Photovoltaik", sub_id: "hauskompass", grund: "INVALID_CONTACT" });
    expect(fresh).toMatchObject({ order: "418611", references: ["418611"], ourLeadIds: ["hauskompass"], status: "Abgelehnt", kind: "cancelled", commission: 0, category: "Photovoltaik", subId: "hauskompass", reason: "INVALID_CONTACT", leadNumber: null });
    expect(fresh.at!.toISOString()).toBe("2026-11-30T13:05:00.000Z");
    const legacy = readWattfoxCallback({ lead_id: "AB12CD34", order: "WF-ORDER-1", status: "confirmed", amount: "55,50", uuid: "wf-uuid-9" });
    expect(legacy).toMatchObject({ order: "WF-ORDER-1", references: ["WF-ORDER-1", "wf-uuid-9"], ourLeadIds: ["AB12CD34"], kind: "confirmed", commission: 55.5 });
    // Schreibweisen der Feldnamen: groß, mit Bindestrich
    expect(readWattfoxCallback({ "Bestell-ID": "77", Status: "Offen", Provision: "12,00" })).toMatchObject({ order: "77", kind: "open", commission: 12 });
    // nicht ersetzte Platzhalter zählen als leer
    expect(readWattfoxCallback({ bestell_id: "#{ORDER_ID}", status: "{status}", provision: "%COMMISSION%" })).toMatchObject({ order: "", status: "", kind: "unknown", commission: null, references: [] });
    // Storno ohne Status: über den Grund oder das alte Feld „cancelled“
    expect(readWattfoxCallback({ bestell_id: "1", grund: "Kunde storniert" }).kind).toBe("cancelled"); expect(readWattfoxCallback({ bestell_id: "1", cancelled: "true" }).kind).toBe("cancelled");
    expect(readWattfoxCallback({ bestell_id: "1", status: "Bestätigt", grund: "abgelehnt war gestern" }).kind).toBe("confirmed"); // ein klarer Status geht dem Grund vor
    expect(readWattfoxCallback({ lead_number: "123" }).leadNumber).toBe(123);
  });

  it("gespeichert wird höchstens 40 Felder, gekürzt, ohne Felder, die nach Zugangsdaten aussehen", () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`f${index}`, "x"]));
    expect(Object.keys(cleanCallbackParams(many))).toHaveLength(40);
    expect(cleanCallbackParams({ token: "geheim", api_key: "geheim", password: "geheim", key: "geheim", status: "Offen", lang: "x".repeat(900), nested: { a: 1 }, keyword: "bleibt" })).toEqual({ status: "Offen", lang: "x".repeat(500), nested: '{"a":1}', keyword: "bleibt" });
    expect(cleanValue("  Offen ")).toBe("Offen"); expect(cleanValue("null")).toBe(""); expect(cleanValue("-")).toBe(""); expect(cleanValue({})).toBe("");
  });
});

describe("Version 402 – Server, Karte und Hilfe", () => {
  const accounts = read("./partner-accounts.ts"); const routers = read("./routers.ts"); const report = read("../client/src/components/PartnerReport.tsx"); const connect = read("../client/src/components/WattfoxConnect.tsx");

  // v502 (Wunsch vom 13.12.: „Es soll nur noch das getrackt werden bei Plattformen, was tatsächlich über unsere Plattform rausgeht“): ohne passenden Lead nichts anlegen
  it("Rückmeldung ohne passenden Lead: 200 statt 404, aber nichts angelegt (seit v502); Storno nur einmal; Stand am Konto", () => {
    expect(accounts).not.toContain('error: "lead not found"');
    expect(accounts).toContain("status: wattfoxTxStatus(call.kind)"); expect(accounts).toContain("leadId: lead.id,"); expect(accounts).not.toContain("leadId: lead?.id ?? null, status: wattfoxTxStatus");
    expect(accounts).toContain("return { status: 200, body: { ok: true, matched: false, counted: false, lead_id: null, status: call.kind, cancelled: call.kind === \"cancelled\", ...hint } };");
    expect(accounts).toContain("if (call.kind === \"cancelled\" && (!saved || saved.newlyCancelled))");
    expect(accounts).toContain("await db.update(partnerAccounts).set({ lastSyncAt: now, lastSyncSummary: summary.slice(0, 500) })");
    expect(accounts).toContain("for (const partnerReference of call.references)");
  });

  it("die Abfrage wattfoxConnection ist intern; die Adresse sehen nur Inhaber und Admin", () => {
    expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\[[^\]]*"wattfoxConnection"/); expect(routers).toMatch(/const RESTRICTED_QUERIES = new Set\(\[[^\]]*"wattfoxConnection"/);
    expect(routers).toContain('canManage: context.membership.role === "inhaber" || context.membership.role === "admin"');
    expect(accounts).toContain("address: input.canManage && account.trackingToken ? wattfoxWebhookAddress(");
  });

  it("die Karte von WattFox: oben verbinden, solange nichts angekommen ist – danach „Meldungen von WattFox“ (bis v405 „Verbindung zu WattFox“) zum Aufklappen", () => {
    expect(report).toContain('const connection = trpc.leadops.wattfoxConnection.useQuery({ accountId: account.id }, { enabled: wattfox, retry: false, refetchInterval: 60_000 });');
    expect(report).toContain("{wattfox && !live && (connection.data ? <WattfoxConnect card={card} connection={connection.data} />");
    expect(report).toContain("{live && connection.data && <WattfoxFold card={card} connection={connection.data} />}");
    expect(connect).toContain("maskWattfoxAddress(connection.address)"); expect(connect).toContain("navigator.clipboard.writeText(connection.address)");
    expect(connect).toContain('"Adresse für WattFox erzeugen"');
  });

  it("Texte: Webhook statt Tracking-URL; Hilfe-Eintrag „WattFox verbinden“ mit den Schritten", () => {
    expect(PARTNER_PROVIDERS.find((item) => item.key === "wattfox")!.about).toContain("Webhook im WattFox-Partnerportal");
    expect(FEEDBACK_KINDS.find((item) => item.key === "wattfox")!.next).toContain("Integrationen → Webhooks als Tracking-URL einer Ziel-Konfiguration");
    expect(HELP_TOPICS.slice(0, 5).map((topic) => topic.id)).toEqual(["passwort-aendern", "reklamationsgruende", "kooperationen", "rueckmeldung-kaeufer", "wattfox-webhook"]);
    for (const question of ["Wie verbinde ich WattFox mit dem Webhook?", "Was trage ich bei WattFox in der Ziel-Konfiguration ein?", "Welche Platzhalter brauche ich bei WattFox?"]) {
      const answer = helpAnswer(question); expect(answer, question).toContain("Integrationen → Webhooks → Reiter „Ziel-Konfigurationen“"); expect(answer, question).toContain("Zustellungsart „Serverseite“");
    }
    expect(helpAnswer("Tracking-URL für WattFox erzeugen")).toContain("Kunden → Käufer öffnen → Reiter „Integration“ → „Rückmeldung des Käufers“"); // wie seit v383
  });

  it("Gestaltung: eigener Block für Version 402, Farbe der Karte für Kante und Nummern – kein Rosa, kein Lila im hellen Design", () => {
    const css = read("../client/src/bausteine.css"); const block = css.slice(css.indexOf("Version 402"));
    expect(block).toContain(".wf-connect{"); expect(block).toContain("box-shadow:inset 3px 0 0 var(--brand)"); expect(block).toContain(".wf-steps li::before{content:counter(wf)");
    expect(block).not.toMatch(/#(f9a8d4|ec4899|db2777|fbcfe8|fce7f3)|pink|rosa/i); // kein Rosa
    expect(block).not.toMatch(/html:not\(\.dark\)[^{]*\{[^}]*(#7c3aed|#8b5cf6|violet|purple)/i); // kein Lila im hellen Design
  });
});
