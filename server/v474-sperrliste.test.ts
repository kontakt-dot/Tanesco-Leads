import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BLOCKED_FOR_PARTNER, BLOCK_DEACTIVATES, BLOCK_NOTE_PREFIX, BLOCK_REASONS, BLOCK_REASON_LABEL, BLOCK_REFUSAL_PREFIX, BLOCK_SOURCES, UNBLOCK_NOTE, blockCaughtNote, blockEmail, blockIndex, blockLogNote, blockPhone,
  blockReasonText, blockRefusal, blockSince, findBlock, isBlockReason, isBlockRefusal,
} from "../shared/lead-contact-blocks";
import { CALL_SCOPED_PROCEDURES } from "../shared/call-training";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { QUALITY_MUTATIONS, QUALITY_QUERIES, qualityMay } from "../shared/quality-role";
import { berlinMonthYear, callCalendarText, timeframeFacts } from "../shared/call-qualification";

/**
 * v474 – Sperrliste für Leads (Wunsch vom 09.12.: „Bau eine Sperrliste ein – bei API-Fehler und bei Leads soll es möglich sein und auch bei
 * Gespräche“). Alle Namen, Nummern und Adressen in den Tests sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("v474: Sperrliste – gesperrt wird der Kontakt (Rufnummer und E-Mail-Adresse)", () => {
  it("dieselbe Rufnummer in jeder Schreibweise ist derselbe Kontakt", () => {
    const same = ["0170 1234567", "+49 170 1234567", "0049 170 1234567", "+49 (0)170 1234567", "0170/1234567", "49 170 12 34 567"].map((value) => blockPhone(value));
    expect(new Set(same)).toEqual(new Set(["+491701234567"]));
    expect(blockPhone("0171 1234567")).not.toBe(same[0]);
    expect(blockPhone("+43 660 1234567")).toBe("+436601234567"); expect(blockPhone("0660 1234567", "AT")).toBe("+436601234567");
    for (const empty of [null, undefined, "", "   ", "–", "abc"]) expect(blockPhone(empty), String(empty)).toBeNull();
  });
  it("E-Mail-Adresse: Groß- und Kleinschreibung und Leerzeichen sind egal", () => {
    expect(blockEmail("  Lea.Beispiel@Example.DE ")).toBe("lea.beispiel@example.de"); expect(blockEmail("lea.beispiel@example.de")).toBe("lea.beispiel@example.de");
    for (const empty of [null, undefined, "", "kein-at-zeichen"]) expect(blockEmail(empty), String(empty)).toBeNull();
  });
  it("gesperrt ist, wessen Rufnummer ODER E-Mail-Adresse auf der Liste steht – der älteste Eintrag wird genannt", () => {
    const entries = [{ id: 1, phone: "+491701234567", email: null }, { id: 2, phone: null, email: "lea.beispiel@example.de" }, { id: 3, phone: "+491701234567", email: "andere@example.de" }];
    const index = blockIndex(entries); expect(index.size).toBe(3);
    expect(findBlock(index, { phone: "0170 1234567", email: "neu@example.de" })?.id).toBe(1);
    expect(findBlock(index, { phone: "0151 0000000", email: "LEA.Beispiel@example.de" })?.id).toBe(2);
    expect(findBlock(index, { phone: "0151 0000000", email: "frei@example.de" })).toBeNull();
    expect(findBlock(index, { phone: null, email: null })).toBeNull(); expect(findBlock(blockIndex([]), { phone: "0170 1234567" })).toBeNull();
  });
  it("Gründe, Quellen und Sätze – in einfachen Worten", () => {
    expect(BLOCK_REASONS).toEqual(["kein_kontakt", "falsche_angaben", "kein_interesse", "test", "sonstiges"]); expect(BLOCK_SOURCES).toEqual(["Leads", "API-Fehler", "Gespräche"]);
    for (const reason of BLOCK_REASONS) { expect(isBlockReason(reason)).toBe(true); expect(BLOCK_REASON_LABEL[reason].length).toBeGreaterThan(5); }
    expect(isBlockReason("etwas anderes")).toBe(false);
    const entry = { reason: "kein_kontakt", note: "Möchte nicht mehr angerufen werden", createdAt: new Date("2026-12-10T08:00:00Z") };
    expect(blockReasonText(entry)).toBe("Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden"); expect(blockReasonText({ reason: "test", note: null })).toBe("Test oder eigener Kontakt");
    expect(blockSince(entry)).toBe("seit 10.12.2026 – Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden");
    expect(blockRefusal(entry)).toBe("Der Kontakt steht auf der Sperrliste (seit 10.12.2026 – Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden) – nicht ausgeliefert. Soll er doch raus: erst die Sperre aufheben (Leads → „Sperrliste“).");
    expect(isBlockRefusal(blockRefusal(entry))).toBe(true); expect(blockRefusal(entry).startsWith(BLOCK_REFUSAL_PREFIX)).toBe(true); expect(isBlockRefusal("Keine aktive Lieferkette")).toBe(false); expect(isBlockRefusal(null)).toBe(false);
    expect(blockLogNote(entry, "API-Fehler")).toBe("Sperrliste: Kontakt gesperrt (unter „API-Fehler“) – Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden. Er geht an keinen Käufer mehr.");
    expect(blockCaughtNote(entry)).toBe("Sperrliste: nicht ausgeliefert – der Kontakt ist gesperrt (seit 10.12.2026 – Möchte keinen Kontakt mehr – Möchte nicht mehr angerufen werden).");
    expect(blockLogNote(entry, null).startsWith(BLOCK_NOTE_PREFIX)).toBe(true); expect(blockCaughtNote(entry).startsWith(BLOCK_NOTE_PREFIX)).toBe(true); expect(UNBLOCK_NOTE).toContain("Sperre aufgehoben");
  });
  it("deaktiviert wird nur, was bei keinem Käufer liegt – ausgelieferte und reklamierte Leads bleiben", () => {
    expect(Array.from(BLOCK_DEACTIVATES).sort()).toEqual(["dublette", "fehlerhaft", "genehmigt", "hängend", "neu", "vorab_abgelehnt"]);
    for (const stays of ["zugewiesen", "reklamiert", "deaktiviert"]) expect(BLOCK_DEACTIVATES.has(stays), stays).toBe(false);
  });
});

describe("v474: Die Sperrliste greift an beiden Stellen, an denen ein Lead rausgeht – und wer was darf", () => {
  it("Auslieferung und Direkt-Versand prüfen die Sperrliste zuerst; kein Eintrag unter „API-Fehler“", () => {
    const pipeline = read("./lead-pipeline.ts"); const direct = read("./direct-delivery.ts"); const qa = read("./call-qa.ts");
    expect(pipeline).toContain("  const blockedBy = await findLeadBlock(db, tenantId, lead);\n  if (blockedBy) { await catchBlockedLead(db, tenantId, lead, blockedBy, input.actorUserId); throw new Error(blockRefusal(blockedBy)); }");
    expect(pipeline.indexOf("const blockedBy = await findLeadBlock")).toBeLessThan(pipeline.indexOf("// Schutz vor Doppelauslieferung desselben Leads")); // vor allem anderen
    expect(pipeline).toContain('if (message && !message.startsWith("Lead wurde bereits") && !isBlockRefusal(message)) await noteDeliveryFailure(');
    expect(direct).toContain("  if (blockedBy) { await catchBlockedLead(db, tenantId, lead, blockedBy, input.actorUserId); return fail(blockRefusal(blockedBy)); }");
    expect(qa).toContain('if (isBlockRefusal(error instanceof Error ? error.message : "")) return "übersprungen";');
    // auch „Käufer zuordnen“ (dort wird nichts gesendet, der Lead gälte aber als an diesen Käufer ausgeliefert) lässt gesperrte Kontakte aus
    const routers = read("./routers.ts");
    expect(routers).toContain("if (entry) { await catchBlockedLead(db, tenant.id, lead, entry, ctx.user.id); blocked += 1; } else open.push(lead); } } else open.push(...rows);");
    expect(routers).toContain("return { updated: open.length, assigned, /** v474: auf der Sperrliste – nicht zugeordnet (nur genannt, wenn es welche gab) */ ...(blocked ? { blocked } : {}), /** v545: ohne Straße und Hausnummer – nicht zugeordnet */ ...(noStreet ? { noStreet } : {}) };");
    // Regeln, die einen Lead weitergeben („Integration ausführen“, „Webhook auslösen“), und „Integration testen“ mit einem Lead
    expect(pipeline).toContain("const blockedNow = async () => { const now = await currentLead(); const entry = await findLeadBlock(db, tenantId, now); if (!entry) return null; await catchBlockedLead(db, tenantId, now, entry, input.actorUserId); return blockRefusal(entry); };");
    const guard = '{ const blocked = await blockedNow(); if (blocked) { await log(rule.id, "übersprungen", blocked); continue; } } // v474: Sperrliste\n';
    expect(pipeline).toContain(guard + "        const exported = await exportLeadToIntegration(db, { tenantId, integration, lead: await currentLead(), externalReference: source.publicId });");
    expect(pipeline).toContain(guard + "        const hookLead = await currentLead(); const exported = await dispatchLeadExport(");
    expect(routers).toContain("const blockedBy = await findLeadBlock(db, tenant.id, lead); if (blockedBy) { await catchBlockedLead(db, tenant.id, lead, blockedBy, ctx.user.id); throw new Error(blockRefusal(blockedBy)); } }\n      return exportLeadToIntegration(db, { tenantId: tenant.id, integration, lead, externalReference: input.externalReference });");
    // Haustür: weder der feste Käufer noch die Auslieferung – und der Vertriebler sieht nur, DASS gesperrt ist
    const door = read("./d2d.ts");
    expect(door).toContain('  const blockedBy = lead.status === "zugewiesen" ? null : await findLeadBlock(db, tenantId, lead);\n  if (blockedBy) { await catchBlockedLead(db, tenantId, lead, blockedBy, userId); lead = (await db.select().from(leads).where(eq(leads.id, leadId)).limit(1))[0]; deliveryNote = BLOCKED_FOR_PARTNER; }');
    expect(door).toContain('  if (!blockedBy && settings.buyerUserId && lead.status !== "zugewiesen") {'); expect(door).toContain('  if (!blockedBy && settings.orderId && lead.status !== "zugewiesen") {');
    expect(door).toContain('if (isBlockRefusal(note)) { await db.update(d2dCaptures).set({ status: "vorerfasst", deliveryNote: BLOCKED_FOR_PARTNER })');
    expect(BLOCKED_FOR_PARTNER).toBe("Nicht übermittelt – der Kontakt ist gesperrt."); expect(isBlockRefusal(BLOCKED_FOR_PARTNER)).toBe(false);
    const module = read("./lead-contact-blocks.ts");
    expect(module).toContain('import type { Db } from "./lead-pipeline";'); // nur der Typ – kein Kreis beim Laden
    expect(module).toContain("if (!event || !String(event.note ?? \"\").startsWith(BLOCK_NOTE_PREFIX)) continue; // von Hand deaktiviert – das bleibt");
  });
  it("Rechte: intern sperren und aufheben; die Qualitätskontrolle sperrt nur im Gespräch und sieht die Liste nicht; Käufer und Lieferanten gar nichts", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain('const OPERATOR_MUTATIONS = new Set(["blockContacts", "unblockContact", /* v474: Sperrliste für Leads */');
    expect(routers).toContain('"callAiFeedbackOverview" /* v444 */, "listContactBlocks", "contactBlockState" /* v474: Sperrliste für Leads */]);'); expect(routers).toMatch(/const INTERNAL_QUERIES = new Set\(\[[^\]]*"listContactBlocks", "contactBlockState"/);
    expect(routers).toContain("const publicIds = quality ? [] : Array.from(new Set(input.publicIds ?? []));"); // die Qualitätskontrolle fragt nur zu einem Gespräch
    for (const name of ["contactBlockState", "blockContacts"]) expect(routers, name).toContain(`\n    ${name}: leadopsProcedure.input(z.object({ callId: z.number().int().positive().optional(), publicIds:`); // die Gesprächs-Nummer steht vorn – daran hängt die Prüfung „nur eigene Kampagnen“
    const partner = /const PARTNER_QUERIES = new Set\(\[([^\]]*)\]\)/.exec(routers)![1]; for (const name of ["listContactBlocks", "contactBlockState"]) expect(partner).not.toContain(name);
    const partnerMutations = /const PARTNER_MUTATIONS[^\n]*/.exec(routers)![0]; for (const name of ["blockContacts", "unblockContact"]) expect(partnerMutations).not.toContain(name);
    expect(routers).toContain('if (context && isQualityRole(context.membership) && publicIds.length) throw new TRPCError({ code: "FORBIDDEN", message: "Die Qualitätskontrolle sperrt einen Kontakt im Gespräch – nicht über die Lead-Liste." });');
    expect(QUALITY_MUTATIONS.has("blockContacts")).toBe(true); expect(QUALITY_MUTATIONS.has("unblockContact")).toBe(false);
    expect(QUALITY_QUERIES.has("contactBlockState")).toBe(true); expect(QUALITY_QUERIES.has("listContactBlocks")).toBe(false);
    expect(qualityMay("blockContacts", true)).toBe(true); expect(qualityMay("unblockContact", true)).toBe(false); expect(qualityMay("listContactBlocks", false)).toBe(false); expect(qualityMay("contactBlockState", false, { leads: false })).toBe(true);
    for (const name of ["blockContacts", "contactBlockState"]) expect(CALL_SCOPED_PROCEDURES.has(name), name).toBe(true); // nur Gespräche, die man sehen darf
  });
  it("Datenbank: neue Tabelle mit Migration – bestehende Tabellen bleiben, wie sie sind", () => {
    const sql = read("../drizzle/0147_sperrliste_leads.sql");
    expect(sql).toContain("CREATE TABLE `leadContactBlocks`"); expect(sql).not.toMatch(/ALTER TABLE|DROP |UPDATE |DELETE /);
    expect(sql).toContain("CREATE INDEX `lead_contact_blocks_phone_idx` ON `leadContactBlocks` (`tenantId`,`phone`);"); expect(sql).toContain("CREATE INDEX `lead_contact_blocks_email_idx` ON `leadContactBlocks` (`tenantId`,`email`);");
    const journal = JSON.parse(read("../drizzle/meta/_journal.json")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const at = journal.entries.findIndex((entry) => entry.idx === 147); const last = journal.entries[at]; expect(last).toMatchObject({ idx: 147, tag: "0147_sperrliste_leads" }); expect(last.when).toBeGreaterThan(journal.entries[at - 1].when); // v483: danach kam 0148
    expect(read("../drizzle/schema.ts")).toContain('export const leadContactBlocks = mysqlTable("leadContactBlocks", {');
  });
  it("Vorschau: derselbe Ablauf wie am Server", () => {
    const mirror = read("../client/src/demo/" + "back" + "end.ts");
    for (const name of ["leadops.listContactBlocks", "leadops.contactBlockState", "leadops.blockContacts", "leadops.unblockContact"]) expect(mirror).toContain(`"${name}":`);
    expect(mirror).toContain("{ const blockedBy = findLeadBlock(lead); if (blockedBy) { catchBlockedLead(lead, blockedBy); fail(blockRefusal(blockedBy as never)); } }");
    expect(mirror).toContain('if (message && !message.startsWith("Lead wurde bereits") && !isBlockRefusal(message)) {');
    expect(mirror.split('{ const blockedBy = findLeadBlock(currentLead()); if (blockedBy) { catchBlockedLead(currentLead(), blockedBy); log(rule.id, "übersprungen", blockRefusal(blockedBy as never)); continue; } } // v474 wie am Server: Sperrliste')).toHaveLength(3); // „Integration ausführen“ und „Webhook auslösen“
    expect(mirror).toContain("deliveryNote = BLOCKED_FOR_PARTNER; }\n    if (!blockedBy && settings.orderId && current.status !== \"zugewiesen\") {");
    expect(read("../client/src/demo/store.ts")).toContain('"leadContactBlocks", /* v474');
  });
  it("Oberfläche: „Kontakt sperren“ unter Leads, API-Fehler und im Gespräch; „Sperrliste“ unter Leads und API-Fehler", () => {
    const leads = read("../client/src/components/LiveLeads.tsx"); const detail = read("../client/src/components/LeadDetailPage.tsx"); const errors = read("../client/src/components/ApiErrorsWorkspace.tsx"); const calls = read("../client/src/components/CallQaWorkspace.tsx");
    expect(leads).toContain('<option value="block">Kontakt sperren</option>'); expect(leads).toContain('if (stagedAction === "block") { setBlockIds([...selectedIds]); return; }'); expect(leads).toContain("<ContactBlockListButton />");
    expect(detail).toContain('<BlockContactButton publicId={lead.publicId} source="Leads" size="default" />');
    expect(errors).toContain('<BlockContactButton publicId={problem.publicId} source="API-Fehler" variant="ghost" label={problem.name} checkState={false} />'); expect(errors).toContain("<ContactBlockListButton />");
    expect(calls).toContain('{!agentView && <div className="gq-block-fact"><dt>Sperrliste</dt><dd><BlockContactButton callId={data.id} source="Gespräche" variant="ghost" canUnblock={!quality} /></dd></div>}');
  });
  it("Hilfe: die Sperrliste für Leads ist ein eigenes Thema – die Sperrliste der E-Mail-Kampagnen bleibt ihres", () => {
    const topic = HELP_TOPICS.find((item) => item.id === "sperrliste-leads")!; expect(topic).toBeTruthy();
    for (const question of ["Wie sperre ich einen Lead?", "Wo finde ich die Sperrliste für Leads?", "Der Kontakt soll an keinen Käufer mehr gehen", "Wie kann ich im Gespräch einen Kontakt sperren?", "Wie kann ich die Sperre aufheben?"]) expect(topic.keys.test(question), question).toBe(true);
    expect(helpAnswer("Wie sperre ich einen Lead, damit er an keinen Käufer geht?")).toContain("Gesperrt wird der Kontakt – seine Rufnummer und seine E-Mail-Adresse.");
    expect(helpAnswer("Wie sperre ich einen Lead, damit er an keinen Käufer geht?")).toContain("Das gilt auch für „Käufer zuordnen“, für Regeln, die einen Lead weitergeben (Integration, Webhook), und für die Haustür-Erfassung.");
    expect(helpAnswer("Was passiert bei einem Bounce in der E-Mail-Kampagne?")).not.toContain("Sperrliste für Leads");
  });
});

describe("v474: Die KI rechnet Fristen mit dem Monat in deutscher Zeit", () => {
  it("ein Gespräch kurz nach Mitternacht am Monatsersten gehört zum neuen Monat – „im Sommer“ liegt dann im Dezember genau 6 Monate entfernt", () => {
    const firstHour = new Date("2026-11-30T23:30:00Z"); // 01.12., 0:30 Uhr bei uns
    expect(berlinMonthYear(firstHour)).toEqual({ month: 11, year: 2026 }); expect(firstHour.getUTCMonth()).toBe(10);
    expect(berlinMonthYear(new Date("2026-12-31T23:30:00Z"))).toEqual({ month: 0, year: 2027 }); // Silvester, 0:30 Uhr: schon Januar
    expect(berlinMonthYear(new Date("2026-06-30T22:30:00Z"))).toEqual({ month: 6, year: 2026 }); // Sommerzeit: 0:30 Uhr am 01.07.
    expect(berlinMonthYear(new Date("2026-12-10T10:00:00Z"))).toEqual({ month: 11, year: 2026 });
    const said = "Kunde: Wir wollen das im Sommer machen.";
    expect(timeframeFacts(said, 6, firstHour).within).toEqual(["im Sommer"]); // Dezember → Juni: 6 Monate
    expect(timeframeFacts(said, 6, new Date("2026-11-30T12:00:00Z")).within).toEqual([]); // mittags am 30.11. ist es noch November: 7 Monate
    expect(callCalendarText(firstHour)).toContain("Vom Gespräch (Dezember 2026) aus"); // derselbe Monat wie im Kalender für die KI
  });
});
