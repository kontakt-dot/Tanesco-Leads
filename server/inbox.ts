/**
 * Posteingang: Mails per IMAP abholen (Antworten auf Kampagnen und alles andere), lesen, beantworten und als Lead
 * in die Vertriebspipeline übernehmen (Meta-Ads- oder Kaltakquise-Pipeline).
 */
import { FREEMAIL_DOMAINS, websiteOf } from "../shared/website";
import { extraFieldsOf } from "../shared/cold-list";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, lt, or, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { inboxDeletedMessages, emailCampaignEvents, emailCampaignRecipients, emailCampaigns, emailSuppressions, inboxMessages, leadCategories, leadStatusEvents, leads, mailSettings, outboundMessages, pipelineEvents, pipelineNotes, users } from "../drizzle/schema";
import { decideReply, describeAssessment, DEFAULT_REPLY_AI, isAutoReply, matchesAiFilter, type InboxAiFilter, type ReplyAiSettings } from "../shared/reply-ai";
import { assessReply } from "./reply-ai";
import { contactedStage, isStage, matchStage, pipelineLabel, pipelineSourceOf, stageLabel, stagesForLead, stagesOf, unionStages } from "../shared/sales-pipeline";
import { briefFallback } from "../shared/reply-ai";
import { byCategoryThenName, campaignTag, type CampaignTag } from "../shared/campaign-tag";
import { extractPhone } from "../shared/pipeline-extras";
import { inTimeOfDay, summarizeSent, trackingForSend, type DeliveryGroup, type SentReaction, type SentTracking } from "../shared/sent-tracking";
import { addSuppression, isSuppressed, removeSuppressionByEmail } from "./pipeline-extras";
import { deliverMail } from "./email-onboarding";
import type { Db } from "./lead-pipeline";
import { ensureSettings, signatureFor } from "./mail-settings";
import { checkAttachments, type MailAttachmentInput } from "../shared/email-signature";
import { logActivity } from "./activity";
import { messageIdsIn, normalizeMessageId } from "../shared/message-id";
import { audienceLists, kiModusOf, promisedTestLeads, sentSourceOf, testLeadsOfSent, testOfferFor, withTestOffer, type SentSource } from "../shared/email-campaigns";
import { campaignEnergyKey, categoriesForSparte, combinedEnergyCategory, DEFAULT_SPARTE, dropPayFit, energyKeyOfCompany, fixQuestionCount, isCombinedEnergyCategory, isEnergySparte, isSingleEnergyCategory, qualifyBy, questionCount, SINGLE_ENERGY_CATEGORY, singleEnergyCategory, singleEnergyKey, sparteOf, vertriebCategory, withQuestionTopics } from "../shared/lead-sparte";
import { createCategoryForSparte, ensureCombinedEnergyCategory, loadCategories, toVertriebCategory, vertriebCategoryId } from "./vertrieb-category";

const stripHtml = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
/** Antworttext ohne zitierte Vornachricht („Am … schrieb …“, „>“-Zeilen). */
export function replyExcerpt(text: string) { const lines = text.split("\n"); const out: string[] = []; for (const line of lines) { if (/^(am .* schrieb|on .* wrote|-{3,} ?(ursprüngliche|original)|von: |from: )/i.test(line.trim()) || line.trim().startsWith(">")) break; out.push(line); } return out.join("\n").trim().slice(0, 4000); }

/** IMAP-Abholung: neue Mails der letzten 14 Tage in den Posteingang, Antworten auf Serien markieren, Leads per E-Mail verknüpfen. */
/* ---------- Absender-Abgleich ---------- */
const FREEMAIL = FREEMAIL_DOMAINS; // eine Liste für alles (shared/website.ts)
export const normalizeEmail = (value: string) => value.trim().toLowerCase();
export const domainOf = (email: string) => { const at = email.lastIndexOf("@"); return at > 0 ? email.slice(at + 1).trim().toLowerCase() : null; };
export const isFreemailDomain = (domain: string) => FREEMAIL.has(domain.toLowerCase());
/** Firmen-Domain ohne Unter-Domain: „mail.firma.de“ → „firma.de“ (bei .co.uk u. ä. bleiben drei Teile). */
export const rootDomain = (domain: string | null | undefined) => { if (!domain) return null; const parts = domain.toLowerCase().split(".").filter(Boolean); if (parts.length <= 2) return parts.join("."); const second = parts[parts.length - 2]; return (second.length <= 3 && ["co", "com", "net", "org", "ac", "gov"].includes(second) ? parts.slice(-3) : parts.slice(-2)).join("."); };
/** Firmenname als Suchwort für Domains: „Koppen GmbH & Co. KG“ → „koppen“ (Rechtsformen und Sonderzeichen weg; zu kurze Namen ergeben nichts). */
export const companySlug = (company: string | null | undefined) => { const value = (company ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/\b(gmbh|ag|kg|ohg|gbr|ug|mbh|co|e\.?v|se|inc|ltd|haftungsbeschraenkt|und|and)\b/g, " ").replace(/[^a-z0-9]+/g, ""); return value.length >= 6 ? value : null; };
const domainWords = (domain: string) => domain.toLowerCase().split(".").slice(0, -1).join("").replace(/[^a-z0-9]+/g, "");
const REPLY_PREFIX = /^\s*((re|aw|antw|antwort|wg|fw|fwd|wtr)\s*(\[\d+\])?\s*:\s*)+/i;
export const isReplySubject = (subject: string | null | undefined) => REPLY_PREFIX.test(subject ?? "");
export const baseSubject = (subject: string | null | undefined) => (subject ?? "").replace(REPLY_PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
export type SkippedSender = { email: string; name: string | null; subject: string | null; at: Date | null };
/** Zuletzt übersprungene Absender je Mandant (nur im Speicher) – damit im Posteingang sichtbar ist, was nicht hereingeholt wurde. */
const lastSkipped = new Map<number, { at: Date; items: SkippedSender[] }>();
export function skippedSenders(tenantId: number) { const entry = lastSkipped.get(tenantId); if (!entry) return { at: null as Date | null, items: [] as Array<SkippedSender & { count: number }> }; const grouped = new Map<string, SkippedSender & { count: number }>(); for (const item of entry.items) { const current = grouped.get(item.email); if (current) current.count += 1; else grouped.set(item.email, { ...item, count: 1 }); } return { at: entry.at, items: Array.from(grouped.values()) }; }

/** Alle Antworten mit „Interesse“ (KI) – auch ältere: Kontakte, die bisher nur in der E-Mail-Akquise standen, kommen in die Pipeline „E-Mail-Kampagne“. */
export async function pullInterestedIntoPipeline(db: Db, tenantId: number) {
  const rows = await db.select({ leadId: inboxMessages.leadId, recipientId: inboxMessages.campaignRecipientId }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.aiKind, "interessiert"), eq(inboxMessages.blocked, false)));
  const recipientIds = rows.map((row) => row.recipientId).filter((id): id is number => typeof id === "number");
  const viaRecipient = recipientIds.length ? (await db.select({ leadId: emailCampaignRecipients.leadId }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.id, recipientIds)))).map((row) => row.leadId) : [];
  const ids = Array.from(new Set([...rows.map((row) => row.leadId), ...viaRecipient].filter((id): id is number => typeof id === "number")));
  if (!ids.length) return 0;
  const waiting = await db.select({ id: leads.id, adPlatform: leads.adPlatform, stage: leads.pipelineStage }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "vertrieb"), eq(leads.inPipeline, false), inArray(leads.id, ids)));
  if (!waiting.length) return 0;
  const campaignOfLead = new Map<number, number>(); for (const row of await db.select({ leadId: emailCampaignRecipients.leadId, campaignId: emailCampaignRecipients.campaignId, id: emailCampaignRecipients.id }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.leadId, waiting.map((row) => row.id)))).orderBy(asc(emailCampaignRecipients.id))) if (row.leadId) campaignOfLead.set(row.leadId, row.campaignId); // zuletzt angeschrieben
  const { onInterestedReply } = await import("./pipeline-extras");
  for (const row of waiting) { const placed = await onInterestedReply(db, tenantId, { leadId: row.id, campaignId: campaignOfLead.get(row.id) ?? null, subject: null }).catch(() => null); if (!placed) await db.update(leads).set({ inPipeline: true, adPlatform: row.adPlatform || "email", pipelineStage: row.stage || "neu", pipelineUpdatedAt: new Date() }).where(and(eq(leads.id, row.id), eq(leads.inPipeline, false))); } // mit „Hat Interesse“-Spalte direkt dorthin
  return waiting.length;
}
export async function syncInbox(db: Db, tenantId: number, options: { allowSenders?: string[] } = {}) {
  const row = await ensureSettings(db, tenantId); if (!row.imapEnabled || !row.imapHost || !row.imapUsername || !row.imapPassword) throw new Error("IMAP ist nicht eingerichtet (Einstellungen → E-Mail-Versand → Antworten erkennen).");
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host: row.imapHost, port: row.imapPort ?? 993, secure: (row.imapPort ?? 993) === 993, auth: { user: row.imapUsername, pass: row.imapPassword }, logger: false });
  const known = new Set((await db.select({ messageId: inboxMessages.messageId }).from(inboxMessages).where(eq(inboxMessages.tenantId, tenantId))).map((item) => item.messageId));
  for (const item of await db.select({ messageId: inboxDeletedMessages.messageId }).from(inboxDeletedMessages).where(eq(inboxDeletedMessages.tenantId, tenantId))) known.add(item.messageId); // gelöscht = nie wieder einlesen
  // „Nur bekannte Kontakte“ (Standard): Absender muss Kampagnen-Empfänger oder Lead sein – Rechnungen, Newsletter, Fremde bleiben draußen.
  const onlyKnown = (row.imapScope ?? "bekannte") !== "alle";
  // Bekannt ist: genau die Adresse eines Kontakts – ODER dieselbe Firmen-Domain (z. B. Antwort von m.koppen@firma.de auf info@firma.de)
  // ODER eine Antwort („Re:“/„AW:“) auf den Betreff einer gesendeten Kampagnen-/Einzel-Mail. Gmail, GMX, web.de usw. zählen nicht als Firmen-Domain.
  const knownSenders = onlyKnown ? new Set([
    ...(await db.select({ email: emailCampaignRecipients.email }).from(emailCampaignRecipients).where(eq(emailCampaignRecipients.tenantId, tenantId))).map((item) => normalizeEmail(item.email)),
    ...(await db.select({ email: leads.email }).from(leads).where(and(eq(leads.tenantId, tenantId), isNotNull(leads.email)))).map((item) => normalizeEmail(item.email ?? "")).filter(Boolean),
  ]) : null;
  const knownDomains = knownSenders ? new Set(Array.from(knownSenders).map((email) => rootDomain(domainOf(email))).filter((domain): domain is string => Boolean(domain) && !isFreemailDomain(domain!))) : null;
  // Firmenname im Absender: Antwort von „hallo@koppen-gmbh.de“ auf eine Mail an „info@koppen.de“ – der Firmenname des Kontakts steckt in der Domain
  const companySlugs = onlyKnown ? new Set([...(await db.select({ company: leads.company }).from(leads).where(and(eq(leads.tenantId, tenantId), isNotNull(leads.company)))).map((item) => companySlug(item.company)), ...(await db.select({ company: emailCampaignRecipients.company }).from(emailCampaignRecipients).where(eq(emailCampaignRecipients.tenantId, tenantId))).map((item) => companySlug(item.company))].filter((slug): slug is string => Boolean(slug))) : null;
  // Sicherste Zuordnung: Antworten tragen die Message-ID unserer gesendeten Mail (In-Reply-To/References) – egal von welcher Adresse sie kommen
  const sentIds = new Set([...(await db.select({ messageId: emailCampaignEvents.messageId }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), isNotNull(emailCampaignEvents.messageId)))).map((item) => item.messageId), ...(await db.select({ messageId: outboundMessages.providerSid }).from(outboundMessages).where(and(eq(outboundMessages.tenantId, tenantId), eq(outboundMessages.channel, "email"), isNotNull(outboundMessages.providerSid)))).map((item) => item.messageId)].map((id) => normalizeMessageId(id)).filter((id): id is string => Boolean(id)));
  const sentSubjects = onlyKnown ? new Set([
    ...(await db.select({ subject: emailCampaignEvents.subject }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet")))).map((item) => baseSubject(item.subject)),
    ...(await db.select({ subject: outboundMessages.subject }).from(outboundMessages).where(eq(outboundMessages.tenantId, tenantId))).map((item) => baseSubject(item.subject)),
  ].filter((subject) => subject.length >= 6)) : null;
  const allow = new Set((options.allowSenders ?? []).map(normalizeEmail));
  const skippedList: SkippedSender[] = [];
  let scanned = 0; let added = 0; let replies = 0; let skipped = 0;
  try {
    await client.connect(); const lock = await client.getMailboxLock("INBOX");
    try {
      const since = new Date(Date.now() - 14 * 86_400_000);
      for await (const message of client.fetch({ since }, { envelope: true, uid: true, source: { maxLength: 200_000 } })) {
        scanned += 1; const envelope = message.envelope; const messageId = (envelope?.messageId ?? `uid-${message.uid}`).slice(0, 320); if (known.has(messageId)) continue; // gekürzt wie gespeichert – sonst würden lange IDs nie wiedererkannt
        const from = envelope?.from?.[0]; if (!from?.address) continue; const fromEmail = from.address.toLowerCase(); if (fromEmail === (row.fromEmail ?? "").toLowerCase()) continue;
        // Antwort-Adressen der Mail: Absender, „Antworten an“ und „Sender“ – Ticketsysteme schicken z. B. von noreply@, antworten aber für hallo@firma.de
        const candidates = Array.from(new Set([fromEmail, ...(envelope?.replyTo ?? []).map((item) => item.address?.toLowerCase() ?? ""), ...(envelope?.sender ?? []).map((item) => item.address?.toLowerCase() ?? "")].filter(Boolean)));
        let bodyText = ""; let references: string[] = [];
        try { const raw = message.source?.toString("utf8") ?? ""; const { simpleParser } = await import("mailparser"); const parsed = await simpleParser(raw); bodyText = parsed.text ?? (parsed.html ? stripHtml(String(parsed.html)) : ""); references = messageIdsIn([parsed.inReplyTo ?? "", ...(Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [])]); } catch { bodyText = ""; }
        if (!references.length && envelope?.inReplyTo) references = messageIdsIn(envelope.inReplyTo);
        if (knownSenders && !candidates.some((email) => allow.has(email) || knownSenders.has(email))) {
          const replyToSent = (isReplySubject(envelope?.subject) && sentSubjects?.has(baseSubject(envelope?.subject))) || references.some((id) => sentIds.has(id));
          const sameCompany = candidates.some((email) => { const domain = domainOf(email); const root = rootDomain(domain); if (!domain || isFreemailDomain(domain) || (root && isFreemailDomain(root))) return false; if (root && knownDomains?.has(root)) return true; const words = domainWords(domain); return Boolean(companySlugs && words.length >= 6 && Array.from(companySlugs).some((slug) => words.includes(slug) || slug.includes(words))); });
          if (!sameCompany && !replyToSent) { skipped += 1; if (skippedList.length < 50) skippedList.push({ email: fromEmail, name: from.name ?? null, subject: envelope?.subject ?? null, at: envelope?.date ?? null }); continue; }
        }
        const result = await storeMessage(db, tenantId, { messageId, imapUid: message.uid, fromEmail, fromName: from.name ?? null, subject: envelope?.subject ?? null, bodyText: replyExcerpt(bodyText), receivedAt: envelope?.date ?? new Date(), references, replyAddresses: candidates });
        known.add(messageId); added += 1; if (result.replied) replies += 1;
      }
    } finally { lock.release(); }
    await client.logout();
  } catch (error) { throw new Error(`Posteingang abholen fehlgeschlagen: ${error instanceof Error ? error.message.slice(0, 200) : "unbekannt"}`); }
  await db.update(mailSettings).set({ lastReplyCheckAt: new Date() }).where(eq(mailSettings.id, row.id));
  lastSkipped.set(tenantId, { at: new Date(), items: skippedList.filter((item) => !allow.has(item.email)) });
  await pullInterestedIntoPipeline(db, tenantId).catch(() => null);
  return { scanned, added, replies, skipped, skippedSenders: skippedList.slice(0, 20) };
}

/**
 * Posteingang aufräumen: „fremde“ entfernt alle Mails, die zu keinem Kontakt gehören (kein Lead, kein Kampagnen-Empfänger) –
 * z. B. Rechnungen und Newsletter, die vor dem Umzug auf ein eigenes Kampagnen-Postfach mitgeladen wurden. „alle“ leert den Posteingang komplett.
 * Die Sperrliste bleibt unberührt; gesendete Antworten bleiben im Ordner „Gesendet“.
 */
export async function clearInbox(db: Db, tenantId: number, scope: "fremde" | "antworten" | "alle") {
  const condition = scope === "alle" ? eq(inboxMessages.tenantId, tenantId) : scope === "antworten" ? and(eq(inboxMessages.tenantId, tenantId), or(isNotNull(inboxMessages.campaignRecipientId), sql`LOWER(${inboxMessages.subject}) REGEXP '^(re|aw|antw|wg|fwd?) ?:'`)) : and(eq(inboxMessages.tenantId, tenantId), isNull(inboxMessages.leadId), isNull(inboxMessages.campaignRecipientId));
  const rows = await db.select({ id: inboxMessages.id, messageId: inboxMessages.messageId }).from(inboxMessages).where(condition);
  await removeMessages(db, tenantId, rows);
  return { deleted: rows.length, scope };
}
/** Mails wirklich löschen und ihre Message-ID merken – sonst holt die nächste IMAP-Abholung sie aus dem Postfach zurück. */
async function removeMessages(db: Db, tenantId: number, rows: Array<{ id: number; messageId: string }>) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await db.insert(inboxDeletedMessages).values(chunk.map((row) => ({ tenantId, messageId: row.messageId.slice(0, 320) }))).onDuplicateKeyUpdate({ set: { deletedAt: new Date() } });
    await db.delete(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), inArray(inboxMessages.id, chunk.map((row) => row.id))));
  }
}
/** Einzelne Mails aus dem Posteingang löschen (z. B. Test-Antworten) – bleiben dauerhaft weg. */
export async function deleteMessages(db: Db, tenantId: number, ids: number[]) {
  const rows = ids.length ? await db.select({ id: inboxMessages.id, messageId: inboxMessages.messageId }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), inArray(inboxMessages.id, ids))) : [];
  await removeMessages(db, tenantId, rows);
  return { deleted: rows.length };
}
/** Eine Mail ablegen (auch ohne IMAP nutzbar, z. B. Test/Webhook) und automatisch verknüpfen. */
/** Empfänger über den Betreff finden: „AW: Mehr Anfragen für Koppen GmbH“ → die Kampagnen-Mail mit genau diesem Betreff (personalisiert, daher eindeutig). */
async function recipientBySubject(db: Db, tenantId: number, subject: string | null | undefined, fromEmail: string) {
  if (!isReplySubject(subject)) return null; const base = baseSubject(subject); if (base.length < 6) return null;
  const hits = await db.select({ recipientId: emailCampaignEvents.recipientId }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), sql`LOWER(TRIM(REGEXP_REPLACE(${emailCampaignEvents.subject}, '[[:space:]]+', ' '))) = ${base}`)).orderBy(desc(emailCampaignEvents.createdAt)).limit(20);
  const ids = Array.from(new Set(hits.map((hit) => hit.recipientId))); if (!ids.length) return null;
  const rows = await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.id, ids)));
  const domain = domainOf(fromEmail); const sameDomain = rows.filter((row) => domain && domainOf(row.email) === domain);
  if (sameDomain.length) return sameDomain[0]; return ids.length === 1 ? rows[0] ?? null : null; // mehrere mit gleichem Betreff und fremder Domain → lieber nicht raten
}
/** Empfänger über die Firmen-Domain finden (zuletzt angeschrieben zuerst). */
async function recipientByDomain(db: Db, tenantId: number, fromEmail: string) {
  const domain = domainOf(fromEmail); const root = rootDomain(domain); if (!domain || !root || isFreemailDomain(domain) || isFreemailDomain(root)) return null;
  const rows = await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), sql`LOWER(${emailCampaignRecipients.email}) LIKE ${`%${root}`}`));
  return rows.filter((row) => rootDomain(domainOf(row.email)) === root).sort((a, b) => (b.lastSentAt?.getTime() ?? 0) - (a.lastSentAt?.getTime() ?? 0))[0] ?? null;
}
/** Empfänger über die Message-ID unserer gesendeten Mail finden (In-Reply-To/References der Antwort) – die sicherste Zuordnung. */
async function recipientByReference(db: Db, tenantId: number, references: string[] | null | undefined) {
  const ids = (references ?? []).filter(Boolean).slice(0, 20); if (!ids.length) return null;
  const hit = (await db.select({ recipientId: emailCampaignEvents.recipientId }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), inArray(emailCampaignEvents.messageId, ids))).orderBy(desc(emailCampaignEvents.createdAt)).limit(1))[0];
  return hit ? (await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.id, hit.recipientId))).limit(1))[0] ?? null : null;
}
export async function storeMessage(db: Db, tenantId: number, input: { messageId: string; imapUid?: number | null; fromEmail: string; fromName?: string | null; subject?: string | null; bodyText: string; receivedAt: Date; references?: string[] | null; replyAddresses?: string[] | null }, deps: Parameters<typeof assessReply>[3] = {}) {
  const fromEmail = input.fromEmail.toLowerCase();
  const addresses = Array.from(new Set([fromEmail, ...(input.replyAddresses ?? []).map((email) => email.toLowerCase())].filter(Boolean)));
  const references = Array.from(new Set((input.references ?? []).flatMap((ref) => messageIdsIn(ref)))); // mit oder ohne spitze Klammern, Groß/Klein egal
  let recipient = await recipientByReference(db, tenantId, references); // 1. Message-ID unserer Mail in der Antwort (sicher, egal von welcher Adresse)
  for (const email of addresses) recipient = recipient ?? (await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.email, email))).orderBy(desc(emailCampaignRecipients.createdAt)).limit(1))[0] ?? null; // 2. genau die Adresse (auch „Antworten an“)
  recipient = recipient ?? await recipientBySubject(db, tenantId, input.subject, fromEmail); // 3. Betreff der gesendeten Mail („AW: …“)
  for (const email of addresses) recipient = recipient ?? await recipientByDomain(db, tenantId, email); // 4. dieselbe Firmen-Domain (nicht Gmail, GMX usw.) – auch mit Unter-Domain
  const viaSingleMail = references.length ? (await db.select({ leadId: outboundMessages.leadId }).from(outboundMessages).where(and(eq(outboundMessages.tenantId, tenantId), eq(outboundMessages.channel, "email"), inArray(outboundMessages.providerSid, references.slice(0, 20)))).orderBy(desc(outboundMessages.createdAt)).limit(1))[0] ?? null : null; // Antwort auf eine Einzel-Mail aus der Karte (Message-ID)
  let lead: { id: number } | null = viaSingleMail?.leadId ? { id: viaSingleMail.leadId } : null;
  for (const email of addresses) lead = lead ?? (await db.select({ id: leads.id }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "vertrieb"), eq(leads.email, email))).orderBy(desc(leads.createdAt)).limit(1))[0] ?? null; // nur Vertriebskontakte – Leads zum Verkauf werden nie verknüpft
  const alreadyBlocked = await isSuppressed(db, tenantId, fromEmail); // gesperrter Absender → landet direkt unter „Gesperrt“
  // KI-Einordnung (Beschwerde, Abmeldewunsch, Interessiert, Frage, Abwesenheit) – ohne KI greifen die Regeln; daraus folgt sperren / prüfen / markieren
  const settings = await replyAiSettings(db, tenantId);
  const assessment = alreadyBlocked ? null : await assessReply(input.subject, input.bodyText, settings, deps);
  const decision = decideReply(assessment, settings);
  const optOut = decision.action === "gesperrt" && decision.reason === "abgemeldet";
  const autoBlocked = decision.action === "gesperrt" && decision.reason === "beschwerde";
  const blocked = alreadyBlocked || autoBlocked;
  const inserted = await db.insert(inboxMessages).values({ tenantId, messageId: input.messageId.slice(0, 320), imapUid: input.imapUid ?? null, fromEmail, fromName: input.fromName?.slice(0, 200) ?? null, subject: input.subject?.slice(0, 400) ?? null, bodyText: input.bodyText.slice(0, 20000), receivedAt: input.receivedAt, campaignRecipientId: recipient?.id ?? null, leadId: recipient?.leadId ?? lead?.id ?? null, blocked, isRead: blocked, optOut, aiKind: assessment?.kind ?? null, aiConfidence: assessment?.confidence ?? null, aiQuote: assessment?.quote?.slice(0, 300) ?? null, aiReason: assessment?.reason?.slice(0, 200) ?? null, aiSource: assessment?.source ?? null, aiAction: decision.action });
  let replied = false;
  const campaignName = recipient ? (await db.select({ name: emailCampaigns.name }).from(emailCampaigns).where(eq(emailCampaigns.id, recipient.campaignId)).limit(1))[0]?.name ?? null : null;
  const source = campaignName ? `Antwort auf „${campaignName}“` : "Antwort im Posteingang";
  if (optOut && assessment) { // Abmeldung in der Antwort erkannt → Sperrliste (Unterliste „Abmeldungen“), laufende Serien stoppen
    await addSuppression(db, tenantId, { email: fromEmail, reason: "abgemeldet", note: `${describeAssessment(assessment)} · „${(input.subject ?? "").slice(0, 100)}“`.slice(0, 400), source }).catch(() => null);
    if (recipient) await db.insert(emailCampaignEvents).values({ tenantId, campaignId: recipient.campaignId, recipientId: recipient.id, nodeId: recipient.nodeId, kind: "abgemeldet", note: "Abmeldung in der Antwort erkannt – Adresse gesperrt" });
  }
  if (autoBlocked && assessment) { // Beschwerde → Sperrliste (Unterliste „Beschwerden“), alle Nachrichten des Absenders nach „Gesperrt“
    await addSuppression(db, tenantId, { email: fromEmail, reason: "beschwerde", note: `${describeAssessment(assessment)} – automatisch gesperrt`.slice(0, 400), source }).catch(() => null);
    const own = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.fromEmail, fromEmail)));
    if (own.length) await db.update(inboxMessages).set({ blocked: true, isRead: true }).where(inArray(inboxMessages.id, own.map((row) => row.id)));
    if (recipient) await db.insert(emailCampaignEvents).values({ tenantId, campaignId: recipient.campaignId, recipientId: recipient.id, nodeId: recipient.nodeId, kind: "abgemeldet", note: `Beschwerde in der Antwort erkannt (${assessment.confidence} %) – Adresse gesperrt` });
  }
  const noteLeadId = recipient?.leadId ?? lead?.id ?? null;
  if (decision.action === "markiert" && assessment?.kind === "interessiert" && settings.markInterest && noteLeadId) { // „Interessiert“ als Notiz an der Pipeline-Karte
    await db.insert(pipelineNotes).values({ tenantId, leadId: noteLeadId, authorUserId: null, text: `KI: Antwort klingt interessiert (${assessment.confidence} %)${assessment.quote ? ` – „${assessment.quote}“` : ""}`, source: "text" }).catch(() => null);
  }
  // Antwort-Stopp: eine echte Antwort beendet sofort jede laufende Serie an diese Adresse – egal aus welcher Kampagne die
  // Mail kam. Abwesenheitsnotizen/automatische Antworten zählen nicht als Antwort: die Serie läuft weiter, der Verlauf vermerkt es.
  const autoReply = isAutoReply(assessment, input.subject, fromEmail);
  // Nur eine echte Antwort eines Menschen bewegt die Pipeline-Karte („In Kontakt“): keine Abmeldung, keine Beschwerde, kein Zustellfehler, keine Abwesenheitsnotiz.
  const humanReply = !blocked && !optOut && !autoReply && assessment?.kind !== "abmeldung" && assessment?.kind !== "beschwerde";
  // Antwort mit Interesse (KI): Karte in die Spalte „Hat Interesse“ – bei jeder interessierten Antwort, nicht nur der ersten. Gibt es keine solche Spalte, gilt die normale Antwort-Regel.
  const interestedNow = !blocked && !autoReply && decision.action === "markiert" && assessment?.kind === "interessiert";
  let interestHandled: string | null = null;
  if (interestedNow && noteLeadId) { const { onInterestedReply } = await import("./pipeline-extras"); interestHandled = await onInterestedReply(db, tenantId, { leadId: noteLeadId, campaignId: recipient?.campaignId ?? null, subject: input.subject ?? null }).catch((error) => { console.error("[Posteingang] Interessent einordnen:", error instanceof Error ? error.message : error); return null; }); }
  if (!blocked && autoReply && recipient) await db.insert(emailCampaignEvents).values({ tenantId, campaignId: recipient.campaignId, recipientId: recipient.id, nodeId: recipient.nodeId, kind: "gewartet", note: `Abwesenheitsnotiz erhalten – zählt nicht als Antwort, Serie läuft weiter: „${(input.subject ?? "").slice(0, 100)}“` });
  if (humanReply && recipient && recipient.sentCount > 0 && !recipient.repliedAt) { await db.update(emailCampaignRecipients).set({ repliedAt: input.receivedAt }).where(eq(emailCampaignRecipients.id, recipient.id)); await db.insert(emailCampaignEvents).values({ tenantId, campaignId: recipient.campaignId, recipientId: recipient.id, nodeId: recipient.nodeId, kind: "geoeffnet", note: `Antwort im Posteingang: „${(input.subject ?? "").slice(0, 120)}“` }); replied = true;
    const replyLeadId = recipient.leadId ?? lead?.id ?? null; if (replyLeadId && !interestHandled) { const { onInboxReply } = await import("./pipeline-extras"); await onInboxReply(db, tenantId, { leadId: replyLeadId, subject: input.subject ?? null }).catch(() => null); } // normale Antwort-Regel („In Kontakt“) – nicht, wenn die Antwort Interesse zeigt und die Karte schon eingeordnet ist
    if (replyLeadId && assessment?.kind === "interessiert" && !interestHandled) { /* Interesse ohne „Interesse“-Spalte: Kontakt wenigstens in die Pipeline, falls er bisher nur in der E-Mail-Akquise stand */ const row = (await db.select({ inPipeline: leads.inPipeline, adPlatform: leads.adPlatform, stage: leads.pipelineStage }).from(leads).where(eq(leads.id, replyLeadId)).limit(1))[0]; if (row && row.inPipeline === false) await db.update(leads).set({ inPipeline: true, adPlatform: row.adPlatform || "email", pipelineStage: row.stage || "neu", pipelineUpdatedAt: new Date() }).where(eq(leads.id, replyLeadId)); }
    await logActivity(db, tenantId, { kind: "email_antwort", title: `Antwort von ${input.fromName?.trim() || input.fromEmail}: „${(input.subject ?? "(ohne Betreff)").slice(0, 100)}“`, detail: assessment ? `KI: ${assessment.kind} (${assessment.confidence} %)` : null, leadId: replyLeadId, refType: "inboxMessage", refId: Number(inserted[0]?.insertId) || null }); }
  // Antwort-Stopp: eine echte Antwort beendet sofort jede laufende Serie an diese Adresse – egal aus welcher Kampagne die Mail kam
  if (!blocked && !autoReply) { const { stopSeriesForContact } = await import("./sales-outreach"); await stopSeriesForContact(db, tenantId, { email: fromEmail, leadId: recipient?.leadId ?? lead?.id ?? null, repliedAt: input.receivedAt }).catch(() => null); }
  return { id: Number(inserted[0]?.insertId) || 0, replied, leadId: recipient?.leadId ?? lead?.id ?? null, ai: assessment ? { kind: assessment.kind, confidence: assessment.confidence, action: decision.action } : null };
}
/** KI-Schalter aus den E-Mail-Einstellungen (Einstellungen → E-Mail-Versand → Antworten). */
export async function replyAiSettings(db: Db, tenantId: number): Promise<ReplyAiSettings> { const row = await ensureSettings(db, tenantId); return { enabled: row.replyAiEnabled ?? DEFAULT_REPLY_AI.enabled, autoBlock: row.replyAiAutoBlock ?? DEFAULT_REPLY_AI.autoBlock, markInterest: row.replyAiInterest ?? DEFAULT_REPLY_AI.markInterest }; }
export type InboxFilter = "alle" | "antworten" | "geantwortet" | "unbekannt" | "ungelesen" | "pruefen" | "archiv" | "gesperrt";

export async function listInbox(db: Db, tenantId: number, options: { filter?: InboxFilter; limit?: number; campaignId?: number | null; from?: Date | null; to?: Date | null; aiKind?: InboxAiFilter | null } = {}) {
  const rows = await db.select({ message: inboxMessages, leadPublicId: leads.publicId, leadStage: leads.pipelineStage, leadPlatform: leads.adPlatform, leadInPipeline: leads.inPipeline, leadName: leads.firstName, leadLastName: leads.lastName, leadPhone: leads.phone, ownerName: users.name }).from(inboxMessages).leftJoin(leads, eq(leads.id, inboxMessages.leadId)).leftJoin(users, eq(users.id, leads.ownerUserId)).where(and(eq(inboxMessages.tenantId, tenantId), options.filter === "gesperrt" ? eq(inboxMessages.blocked, true) : options.filter === "archiv" ? and(eq(inboxMessages.archived, true), eq(inboxMessages.blocked, false)) : and(eq(inboxMessages.archived, false), eq(inboxMessages.blocked, false)), options.from ? gte(inboxMessages.receivedAt, options.from) : undefined, options.to ? lt(inboxMessages.receivedAt, options.to) : undefined)).orderBy(desc(inboxMessages.receivedAt)).limit(options.limit ?? 200);
  const blockedCount = options.filter === "gesperrt" ? rows.length : Number((await db.select({ count: sql<number>`COUNT(*)` }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.blocked, true))))[0]?.count ?? 0);
  const suppressed = new Set((await db.select({ email: emailSuppressions.email }).from(emailSuppressions).where(eq(emailSuppressions.tenantId, tenantId))).map((row) => row.email));
  const campaignIds = Array.from(new Set(rows.map((row) => row.message.campaignRecipientId).filter((id): id is number => typeof id === "number")));
  const recipients = campaignIds.length ? await db.select({ id: emailCampaignRecipients.id, campaignId: emailCampaignRecipients.campaignId, campaignName: emailCampaigns.name, campaignFromName: emailCampaigns.fromName, campaignFromEmail: emailCampaigns.fromEmail, leadCategoryIds: emailCampaigns.leadCategoryIds, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience }).from(emailCampaignRecipients).innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignRecipients.campaignId)).where(inArray(emailCampaignRecipients.id, campaignIds)) : [];
  // Lead-Kategorie je Kampagne (für „Als Lead in Pipeline“: die Kategorie der Kampagne ist vorausgewählt)
  const categoryRows = recipients.length ? await db.select({ id: leadCategories.id, name: leadCategories.name, emoji: leadCategories.emoji }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), eq(leadCategories.isTemplate, false))) : [];
  const tagByCampaign = new Map<number, CampaignTag>(); for (const recipient of recipients) if (!tagByCampaign.has(recipient.campaignId)) tagByCampaign.set(recipient.campaignId, campaignTag({ name: recipient.campaignName, leadSparte: recipient.leadSparte, leadCategoryIds: recipient.leadCategoryIds, audience: recipient.audience }, categoryRows)); // Kategorie-Schild je Kampagne (Filter-Liste)
  const categoryByCampaign = new Map<number, { id: number; name: string } | null>();
  for (const recipient of recipients) { if (categoryByCampaign.has(recipient.campaignId)) continue; const id = await campaignCategoryFor(db, tenantId, recipient, { separateEnergy: true }); categoryByCampaign.set(recipient.campaignId, id ? categoryRows.find((row) => row.id === id) ?? null : null); }
  // Welche E-Mails wir diesem Kontakt davor geschickt haben – zum Nachlesen neben der Antwort (neueste zuerst, höchstens fünf)
  const sentRows = campaignIds.length ? await db.select({ id: emailCampaignEvents.id, recipientId: emailCampaignEvents.recipientId, nodeId: emailCampaignEvents.nodeId, subject: emailCampaignEvents.subject, body: emailCampaignEvents.body, bodySource: emailCampaignEvents.bodySource, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), inArray(emailCampaignEvents.recipientId, campaignIds))).orderBy(desc(emailCampaignEvents.id)) : [];
  const sentBeforeOf = (recipientId: number) => { const own = sentRows.filter((row) => row.recipientId === recipientId); const total = own.length; const recipient = recipients.find((item) => item.id === recipientId); return own.slice(0, 5).map((row, index) => ({ id: `k${row.id}`, step: total - index, subject: row.subject ?? "", at: row.createdAt, excerpt: row.body ? row.body.replace(/\s+/g, " ").trim().slice(0, 600) : null, source: row.bodySource ?? null, testLeads: testLeadsOfSent(row), fromName: recipient?.campaignFromName ?? null, fromEmail: recipient?.campaignFromEmail ?? null })); };
  // Von uns beantwortet: Antworten aus dem Posteingang hängen an der eingegangenen Mail (outboundMessages.inboxMessageId)
  const answered = new Map<number, Date>(); const messageIds = rows.map((row) => row.message.id);
  for (let i = 0; i < messageIds.length; i += 1000) { const chunk = messageIds.slice(i, i + 1000); if (!chunk.length) continue; for (const row of await db.select({ inboxMessageId: outboundMessages.inboxMessageId, at: outboundMessages.createdAt }).from(outboundMessages).where(and(eq(outboundMessages.tenantId, tenantId), inArray(outboundMessages.inboxMessageId, chunk)))) { if (!row.inboxMessageId) continue; const before = answered.get(row.inboxMessageId); if (!before || before < row.at) answered.set(row.inboxMessageId, row.at); } }
  // Stufe und Pipeline der Karte mit Namen (auch eigene Stufen wie „Hat Interesse“ und eigene Pipelines)
  const { pipelineStageSets } = await import("./meta-ads"); const stageSets = await pipelineStageSets(db, tenantId); const { loadSettings } = await import("./pipeline-extras"); const customPipelines = (await loadSettings(db, tenantId)).customPipelines ?? [];
  const items = rows.map(({ message, leadPublicId, leadStage, leadPlatform, leadInPipeline, leadName, leadLastName, leadPhone, ownerName }) => { const recipient = recipients.find((item) => item.id === message.campaignRecipientId); return { id: message.id, answeredAt: answered.get(message.id) ?? null, fromEmail: message.fromEmail, fromName: message.fromName, subject: message.subject, bodyText: message.bodyText ?? "", phoneHint: extractPhone(message.bodyText), receivedAt: message.receivedAt, isRead: message.isRead, archived: message.archived, blocked: message.blocked, optOut: message.optOut, suppressed: suppressed.has(message.fromEmail), ai: message.aiKind ? { kind: message.aiKind as import("../shared/reply-ai").ReplyKind, confidence: message.aiConfidence ?? 0, quote: message.aiQuote ?? null, reason: message.aiReason ?? null, source: (message.aiSource ?? "regeln") as "ki" | "regeln", action: (message.aiAction ?? null) as import("../shared/reply-ai").ReplyAction } : null, campaignName: recipient?.campaignName ?? null, campaignId: recipient?.campaignId ?? null, campaignCategoryId: recipient ? categoryByCampaign.get(recipient.campaignId)?.id ?? null : null, campaignCategoryName: recipient ? categoryByCampaign.get(recipient.campaignId)?.name ?? null : null, sentBefore: message.campaignRecipientId ? sentBeforeOf(message.campaignRecipientId) : [], lead: leadPublicId ? { publicId: leadPublicId, name: `${leadName ?? ""} ${leadLastName ?? ""}`.trim() || leadPublicId, stage: leadStage ?? null, stageName: leadStage ? stageLabel(leadStage, stagesForLead(stageSets, { adPlatform: leadPlatform })) : null, pipelineName: pipelineLabel(pipelineSourceOf(leadPlatform), customPipelines), platform: leadPlatform, inPipeline: leadInPipeline !== false, owner: ownerName?.split(" ")[0] ?? null, phone: leadPhone ?? null } : null }; });
  const byStatus = options.filter === "antworten" ? items.filter((item) => item.campaignName) : options.filter === "geantwortet" ? items.filter((item) => item.answeredAt) : options.filter === "unbekannt" ? items.filter((item) => !item.lead) : options.filter === "ungelesen" ? items.filter((item) => !item.isRead) : options.filter === "pruefen" ? items.filter((item) => item.ai?.action === "pruefen") : items;
  // Filter je Kampagne: nur Antworten auf diese Serie; die Kampagnen-Chips zählen innerhalb des aktuellen Ordners (Posteingang/Archiv/Gesperrt)
  const byCampaign = options.campaignId ? byStatus.filter((item) => item.campaignId === options.campaignId) : byStatus;
  // Filter nach KI-Einordnung: eine Art, „automatisch gesperrt“, „zu prüfen“ oder „ohne Einordnung“
  const aiFilter = options.aiKind; const filtered = aiFilter ? byCampaign.filter((item) => matchesAiFilter(item.ai, aiFilter)) : byCampaign;
  const campaigns = Array.from(items.reduce((map, item) => { if (item.campaignId && item.campaignName) { const entry = map.get(item.campaignId) ?? { id: item.campaignId, name: item.campaignName, count: 0, tag: tagByCampaign.get(item.campaignId) ?? null }; entry.count += 1; map.set(item.campaignId, entry); } return map; }, new Map<number, { id: number; name: string; count: number; tag: CampaignTag | null }>()).values()).sort((a, b) => b.count - a.count || byCategoryThenName(a, b));
  // Zähler beziehen sich immer auf den aktiven Posteingang (ohne Archiv/Gesperrt), damit sie beim Wechsel der Filter stabil bleiben
    // Zähler: immer der ganze aktive Posteingang (ohne Archiv/Gesperrt, ohne Zeitraum-Filter), damit sie beim Wechsel der Filter stabil bleiben
  const active = options.filter === "archiv" || options.filter === "gesperrt" || options.from || options.to ? await db.select({ campaignRecipientId: inboxMessages.campaignRecipientId, leadId: inboxMessages.leadId, isRead: inboxMessages.isRead, aiAction: inboxMessages.aiAction }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.archived, false), eq(inboxMessages.blocked, false))) : null;
  const activeAnswered = active ? Number((await db.select({ count: sql<number>`COUNT(DISTINCT ${outboundMessages.inboxMessageId})` }).from(outboundMessages).innerJoin(inboxMessages, eq(inboxMessages.id, outboundMessages.inboxMessageId)).where(and(eq(outboundMessages.tenantId, tenantId), eq(inboxMessages.archived, false), eq(inboxMessages.blocked, false))))[0]?.count ?? 0) : 0;
  const counts = active ? { alle: active.length, geantwortet: activeAnswered, antworten: active.filter((row) => row.campaignRecipientId).length, unbekannt: active.filter((row) => !row.leadId).length, ungelesen: active.filter((row) => !row.isRead).length, pruefen: active.filter((row) => row.aiAction === "pruefen").length, gesperrt: blockedCount } : { alle: items.length, geantwortet: items.filter((item) => item.answeredAt).length, antworten: items.filter((item) => item.campaignName).length, unbekannt: items.filter((item) => !item.lead).length, ungelesen: items.filter((item) => !item.isRead).length, pruefen: items.filter((item) => item.ai?.action === "pruefen").length, gesperrt: blockedCount };
  return { items: filtered, counts, campaigns };
}
/** Alle E-Mails dieses Absenders (eingegangen und unsere Antworten) an den Lead hängen – so steht der ganze Verlauf an der Karte. Gibt die Zahl der verknüpften Nachrichten zurück. */
async function linkThread(db: Db, tenantId: number, leadId: number, email: string) {
  const address = email.toLowerCase();
  const incoming = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.fromEmail, address), isNull(inboxMessages.leadId)));
  if (incoming.length) await db.update(inboxMessages).set({ leadId }).where(inArray(inboxMessages.id, incoming.map((row) => row.id)));
  const outgoing = await db.select({ id: outboundMessages.id }).from(outboundMessages).where(and(eq(outboundMessages.tenantId, tenantId), eq(outboundMessages.toAddress, address), isNull(outboundMessages.leadId)));
  if (outgoing.length) await db.update(outboundMessages).set({ leadId }).where(inArray(outboundMessages.id, outgoing.map((row) => row.id)));
  const total = await db.select({ count: sql<number>`COUNT(*)` }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.leadId, leadId)));
  return { incoming: Number(total[0]?.count ?? 0), replies: outgoing.length };
}
/** Absender sperren: Adresse auf die Sperrliste (Unterliste „Posteingang“), laufende Serien stoppen, alle seine Nachrichten nach „Gesperrt“. */
export async function blockSender(db: Db, tenantId: number, input: { messageId: number; note?: string | null }) {
  const message = (await db.select().from(inboxMessages).where(and(eq(inboxMessages.id, input.messageId), eq(inboxMessages.tenantId, tenantId))).limit(1))[0]; if (!message) throw new Error("Nachricht nicht gefunden.");
  const result = await addSuppression(db, tenantId, { email: message.fromEmail, reason: "gesperrt", note: input.note?.trim() || `Im Posteingang gesperrt: „${(message.subject ?? "").slice(0, 120)}“`, source: "Posteingang" });
  const own = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.fromEmail, message.fromEmail)));
  await db.update(inboxMessages).set({ blocked: true, isRead: true }).where(inArray(inboxMessages.id, own.map((row) => row.id)));
  return { email: message.fromEmail, messages: own.length, stopped: result.stopped };
}
/** Sperre aufheben: Adresse von der Sperrliste, Nachrichten zurück in den Posteingang. */
export async function unblockSender(db: Db, tenantId: number, input: { messageId: number }) {
  const message = (await db.select().from(inboxMessages).where(and(eq(inboxMessages.id, input.messageId), eq(inboxMessages.tenantId, tenantId))).limit(1))[0]; if (!message) throw new Error("Nachricht nicht gefunden.");
  await removeSuppressionByEmail(db, tenantId, message.fromEmail);
  const own = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), eq(inboxMessages.fromEmail, message.fromEmail)));
  await db.update(inboxMessages).set({ blocked: false }).where(inArray(inboxMessages.id, own.map((row) => row.id)));
  return { email: message.fromEmail, messages: own.length };
}
/** „Prüfen“-Markierung der KI erledigen (Absender ist in Ordnung) – die Einordnung bleibt sichtbar, die Nachricht verschwindet aus dem Ordner „Prüfen“. */
export async function resolveCheck(db: Db, tenantId: number, id: number) { await db.update(inboxMessages).set({ aiAction: "geprueft" }).where(and(eq(inboxMessages.id, id), eq(inboxMessages.tenantId, tenantId))); return { success: true as const }; }
/** Mehrere Mails auf einmal (Posteingang ankreuzen): gelesen/ungelesen, archivieren/zurückholen, Absender sperren, löschen. */
export async function bulkAction(db: Db, tenantId: number, input: { ids: number[]; action: "gelesen" | "ungelesen" | "archivieren" | "zurueck" | "sperren" | "loeschen" }) {
  const ids = Array.from(new Set(input.ids)).slice(0, 2000); if (!ids.length) return { count: 0 };
  const rows = await db.select({ id: inboxMessages.id, fromEmail: inboxMessages.fromEmail, blocked: inboxMessages.blocked }).from(inboxMessages).where(and(eq(inboxMessages.tenantId, tenantId), inArray(inboxMessages.id, ids)));
  if (!rows.length) return { count: 0 };
  const own = rows.map((row) => row.id);
  if (input.action === "loeschen") return { count: (await deleteMessages(db, tenantId, own)).deleted };
  if (input.action === "gelesen" || input.action === "ungelesen") { await db.update(inboxMessages).set({ isRead: input.action === "gelesen" }).where(and(eq(inboxMessages.tenantId, tenantId), inArray(inboxMessages.id, own))); return { count: own.length }; }
  if (input.action === "archivieren" || input.action === "zurueck") { for (const id of own) await archive(db, tenantId, id, input.action === "archivieren"); return { count: own.length }; }
  // sperren: je Absender einmal
  const seen = new Set<string>(); let count = 0;
  for (const row of rows) { const email = row.fromEmail.toLowerCase(); if (row.blocked || seen.has(email)) continue; seen.add(email); await blockSender(db, tenantId, { messageId: row.id, note: "Im Posteingang gesperrt (mehrere ausgewählt)" }); count += 1; }
  return { count };
}
export async function markRead(db: Db, tenantId: number, id: number, isRead: boolean) { await db.update(inboxMessages).set({ isRead }).where(and(eq(inboxMessages.id, id), eq(inboxMessages.tenantId, tenantId))); return { success: true as const }; }
export async function archive(db: Db, tenantId: number, id: number, archived: boolean) { await db.update(inboxMessages).set({ archived, isRead: true }).where(and(eq(inboxMessages.id, id), eq(inboxMessages.tenantId, tenantId))); return { success: true as const }; }
/** Absender als Lead in die Pipeline übernehmen (oder bestehenden Lead in die gewählte Pipeline/Stufe setzen). */
/**
 * Lead-Kategorie einer E-Mail-Kampagne: die erste gewählte Lead-Kategorie – sonst die aktive Kategorie, die zur Leadsparte passt
 * (z. B. „Alarmanlagen“ zu Alarmanlage). Photovoltaik oder Wärmepumpe wird in der Vertriebspipeline zur gemeinsamen Kategorie
 * „Photovoltaik & Wärmepumpe“ (wenn es sie gibt); ohne gewählte Sparte (Standard: PV & WP) gilt ebenfalls die gemeinsame Kategorie.
 */
type CategoryRow = { id: number; name: string; status?: string | null };
type CampaignLike = { leadCategoryIds?: unknown; leadSparte?: string | null; name?: string | null; audience?: unknown };
/**
 * Lead-Kategorie einer Kampagne aus den vorhandenen Kategorien. `separateEnergy` (Pipeline „E-Mail-Kampagne“): Photovoltaik und
 * Wärmepumpe bleiben getrennt – wie die Leadsparte der Kampagne. Sonst (Kaltakquise, Meta Ads) gilt die gemeinsame „Photovoltaik & Wärmepumpe“.
 */
export function campaignCategoryFrom(rows: CategoryRow[], campaign: CampaignLike, options: { separateEnergy?: boolean } = {}): CategoryRow | null {
  const active = rows.filter((row) => row.status !== "inaktiv");
  const ids = Array.isArray(campaign.leadCategoryIds) ? (campaign.leadCategoryIds as unknown[]).map(Number).filter((id) => Number.isInteger(id) && id > 0) : [];
  // Pipeline „E-Mail-Kampagne“, Kampagne für Photovoltaik UND Wärmepumpe: vorläufig die gemeinsame – je Karte wird daraus Photovoltaik oder Wärmepumpe (pickEnergyForEmailCards)
  if (options.separateEnergy && campaignEnergyKey(rows, campaign, campaign.audience ? audienceLists(campaign.audience as never) : []) === "beides") return combinedEnergyCategory(active);
  const chosen = ids.map((id) => rows.find((row) => row.id === id)).find(Boolean); if (chosen) return options.separateEnergy ? chosen : vertriebCategory(active, chosen);
  const sparte = sparteOf(campaign, campaign.audience ? audienceLists(campaign.audience as never) : []); if (sparte.source === "standard") return combinedEnergyCategory(active);
  const single = options.separateEnergy ? singleEnergyKey(sparte) : null; if (single) return singleEnergyCategory(active, single);
  return vertriebCategory(active, categoriesForSparte(active, sparte)[0] ?? null);
}
/**
 * Lead-Kategorie der Kampagne. Mit `create`: Gibt es zur Leadsparte der Kampagne noch keine Kategorie (z. B. „Alarmanlage“,
 * „Hausnotruf“), wird sie angelegt – Kontakte aus der Kampagne sollen in der Pipeline immer ihre Kategorie tragen. Für
 * Photovoltaik, Wärmepumpe und die Standard-Sparte ist das die gemeinsame Kategorie „Photovoltaik & Wärmepumpe“.
 */
export async function campaignCategoryFor(db: Db, tenantId: number, campaign: CampaignLike, options: { create?: boolean; separateEnergy?: boolean } = {}): Promise<number | null> {
  const rows = await loadCategories(db, tenantId);
  const found = campaignCategoryFrom(rows, campaign, { separateEnergy: options.separateEnergy }); if (!options.create) return found?.id ?? null;
  const sparte = sparteOf(campaign, campaign.audience ? audienceLists(campaign.audience as never) : []);
  if (found) return (options.separateEnergy ? found.id : isSingleEnergyCategory(found.name) ? (await toVertriebCategory(db, tenantId, rows, found))?.id : found.id) ?? null;
  const single = options.separateEnergy ? singleEnergyKey(sparte) : null; // Pipeline „E-Mail-Kampagne“: eigene Kategorie „Photovoltaik“ bzw. „Wärmepumpe“ (wird angelegt)
  if (single) { const spec = SINGLE_ENERGY_CATEGORY[single]; return (await createCategoryForSparte(db, tenantId, spec.name, { shortcode: spec.shortcode, emoji: spec.emoji, color: spec.color, detail: "Automatisch: In der Pipeline „E-Mail-Kampagne“ stehen Photovoltaik und Wärmepumpe getrennt – wie die Lead-Kategorie der Kampagne." }))?.id ?? null; } // v437: null, wenn jemand sie gelöscht hat
  if (sparte.source === "standard") return (await ensureCombinedEnergyCategory(db, tenantId, rows))?.id ?? null; // Standard-Sparte: nur, wenn der Mandant mit PV/WP arbeitet
  if (isEnergySparte(sparte)) return (await ensureCombinedEnergyCategory(db, tenantId, rows, { force: true }))?.id ?? null;
  return (await createCategoryForSparte(db, tenantId, sparte.label))?.id ?? null; // v437: gelöscht bleibt gelöscht
}
export { createCategoryForSparte };
const CATEGORY_FIX_NOTE = "Kategorie an die Kampagne";
/**
 * Einmal je Kontakt: Karten in der Pipeline „E-Mail-Kampagne“ bekommen die Lead-Kategorie ihrer Kampagne (gewählte Kategorie bzw.
 * die zur Leadsparte passende) – wie beim Aufnehmen in die Kampagne. Welche Kampagne: die verknüpfte (email-…), sonst die
 * letzte Kampagne, in der der Kontakt Empfänger ist. Ein Vermerk im Verlauf sorgt dafür, dass es nur einmal passiert –
 * danach von Hand geänderte Kategorien bleiben.
 */
export async function fixCampaignLeadCategories(db: Db): Promise<number> {
  const rows = await db.select({ id: leads.id, tenantId: leads.tenantId, categoryId: leads.categoryId, adCampaignId: leads.adCampaignId, adPlatform: leads.adPlatform }).from(leads).where(and(eq(leads.kind, "vertrieb"), or(like(leads.adCampaignId, "email-%"), eq(leads.adPlatform, "email"))));
  if (!rows.length) return 0;
  const done = new Set((await db.select({ leadId: pipelineEvents.leadId }).from(pipelineEvents).where(like(pipelineEvents.note, `${CATEGORY_FIX_NOTE}%`))).map((row) => row.leadId));
  let fixed = 0;
  for (const tenantId of Array.from(new Set(rows.map((row) => row.tenantId)))) {
    const own = rows.filter((row) => row.tenantId === tenantId && !done.has(row.id)); if (!own.length) continue;
    const categoryRows = await db.select({ id: leadCategories.id, name: leadCategories.name, status: leadCategories.status }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), eq(leadCategories.isTemplate, false)));
    const recipientRows = await db.select({ leadId: emailCampaignRecipients.leadId, campaignId: emailCampaignRecipients.campaignId, id: emailCampaignRecipients.id }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.leadId, own.map((row) => row.id))));
    const latestCampaign = new Map<number, number>(); for (const row of recipientRows.sort((a, b) => a.id - b.id)) if (row.leadId) latestCampaign.set(row.leadId, row.campaignId);
    const campaignOf = (lead: { id: number; adCampaignId: string | null }) => { const linked = Number(String(lead.adCampaignId ?? "").startsWith("email-") ? String(lead.adCampaignId).slice(6) : ""); return Number.isInteger(linked) && linked > 0 ? linked : latestCampaign.get(lead.id) ?? null; };
    const campaignIds = Array.from(new Set(own.map(campaignOf).filter((id): id is number => typeof id === "number")));
    const campaigns = campaignIds.length ? await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadCategoryIds: emailCampaigns.leadCategoryIds, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience }).from(emailCampaigns).where(and(eq(emailCampaigns.tenantId, tenantId), inArray(emailCampaigns.id, campaignIds))) : [];
    // Fehlt zur Leadsparte einer Kampagne noch die Kategorie (z. B. „Alarmanlage“), wird sie angelegt – für PV, WP und die Standard-Sparte die gemeinsame „Photovoltaik & Wärmepumpe“
    for (const campaign of campaigns) { const sparte = sparteOf(campaign, campaign.audience ? audienceLists(campaign.audience as never) : []); const energy = sparte.source === "standard" || isEnergySparte(sparte) || isSingleEnergyCategory(campaignCategoryFrom(categoryRows, campaign)?.name); if (energy) { await ensureCombinedEnergyCategory(db, tenantId, categoryRows, { force: sparte.source !== "standard" }); continue; } if (campaignCategoryFrom(categoryRows, campaign)) continue; const created = await createCategoryForSparte(db, tenantId, sparte.label); if (created && !categoryRows.some((row) => row.id === created.id)) categoryRows.push({ id: created.id, name: created.name, status: "aktiv" }); } // v437: null = von Hand gelöscht, bleibt weg
    for (const lead of own) {
      const campaign = campaigns.find((row) => row.id === campaignOf(lead)); if (!campaign) continue;
      const separate = lead.adPlatform === "email"; // Pipeline „E-Mail-Kampagne“: Photovoltaik und Wärmepumpe getrennt – wie die Leadsparte der Kampagne
      let wanted = campaignCategoryFrom(categoryRows, campaign, { separateEnergy: separate });
      if (!wanted && separate) { const id = await campaignCategoryFor(db, tenantId, campaign, { create: true, separateEnergy: true }); if (id && !categoryRows.some((row) => row.id === id)) for (const row of await loadCategories(db, tenantId)) if (row.id === id) categoryRows.push({ id: row.id, name: row.name, status: row.status === "inaktiv" ? "inaktiv" : "aktiv" }); wanted = categoryRows.find((row) => row.id === id) ?? null; }
      if (!wanted || wanted.id === lead.categoryId) continue;
      if (separate && isCombinedEnergyCategory(wanted.name)) { const current = categoryRows.find((row) => row.id === lead.categoryId); if (!current || isSingleEnergyCategory(current.name)) continue; } // Kampagne für PV und WP: Photovoltaik bzw. Wärmepumpe je Firma (pickEnergyForEmailCards) – nicht zurück auf die gemeinsame
      const before = categoryRows.find((row) => row.id === lead.categoryId);
      await db.update(leads).set({ categoryId: wanted.id }).where(eq(leads.id, lead.id));
      await db.insert(pipelineEvents).values({ tenantId, leadId: lead.id, fromStage: null, toStage: "kategorie", actorUserId: null, note: `${CATEGORY_FIX_NOTE} „${campaign.name}“ angepasst: „${wanted.name}“${before ? ` (vorher „${before.name}“)` : ""}` });
      fixed += 1;
    }
  }
  return fixed;
}
export const ENERGY_SPLIT_NOTE = "Kategorie getrennt";
/**
 * Einmal je Karte: In der Pipeline „E-Mail-Kampagne“ stehen Photovoltaik und Wärmepumpe wieder getrennt – Karten mit der gemeinsamen
 * Kategorie „Photovoltaik & Wärmepumpe“ (oder der falschen der beiden) bekommen die Kategorie ihrer Kampagne: Kampagne „Wärmepumpe“ →
 * „Wärmepumpe“, „Photovoltaik“ → „Photovoltaik“ (wird bei Bedarf angelegt); Kampagnen für beides behalten die gemeinsame. Welche Kampagne:
 * die verknüpfte, sonst die zuletzt angeschriebene. Von Hand gewählte Kategorien bleiben. Mit Vermerk im Verlauf (nur einmal je Karte).
 */
export async function splitEnergyCategoriesInEmailPipeline(db: Db): Promise<number> {
  const cards = await db.select({ id: leads.id, tenantId: leads.tenantId, categoryId: leads.categoryId, adCampaignId: leads.adCampaignId }).from(leads).where(and(eq(leads.kind, "vertrieb"), eq(leads.adPlatform, "email")));
  if (!cards.length) return 0;
  let changed = 0;
  for (const tenantId of Array.from(new Set(cards.map((row) => row.tenantId)))) {
    let categoryRows = await loadCategories(db, tenantId);
    const energyIds = new Set(categoryRows.filter((row) => isSingleEnergyCategory(row.name) || combinedEnergyCategory([row])).map((row) => row.id));
    const own = cards.filter((row) => row.tenantId === tenantId && row.categoryId != null && energyIds.has(row.categoryId)); if (!own.length) continue;
    const events = await db.select({ leadId: pipelineEvents.leadId, actor: pipelineEvents.actorUserId, note: pipelineEvents.note }).from(pipelineEvents).where(and(eq(pipelineEvents.tenantId, tenantId), eq(pipelineEvents.toStage, "kategorie"), inArray(pipelineEvents.leadId, own.map((row) => row.id))));
    const skip = new Set(events.filter((event) => event.actor != null || (event.note ?? "").startsWith(ENERGY_SPLIT_NOTE)).map((event) => event.leadId)); // von Hand gewählt oder schon getrennt
    const todo = own.filter((row) => !skip.has(row.id)); if (!todo.length) continue;
    const recipientRows = await db.select({ leadId: emailCampaignRecipients.leadId, campaignId: emailCampaignRecipients.campaignId, id: emailCampaignRecipients.id }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.leadId, todo.map((row) => row.id))));
    const latestCampaign = new Map<number, number>(); for (const row of recipientRows.sort((a, b) => a.id - b.id)) if (row.leadId) latestCampaign.set(row.leadId, row.campaignId);
    const campaignOf = (lead: { id: number; adCampaignId: string | null }) => { const linked = Number(String(lead.adCampaignId ?? "").startsWith("email-") ? String(lead.adCampaignId).slice(6) : ""); return Number.isInteger(linked) && linked > 0 ? linked : latestCampaign.get(lead.id) ?? null; };
    const campaignIds = Array.from(new Set(todo.map(campaignOf).filter((id): id is number => typeof id === "number"))); if (!campaignIds.length) continue;
    const campaigns = await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadCategoryIds: emailCampaigns.leadCategoryIds, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience }).from(emailCampaigns).where(and(eq(emailCampaigns.tenantId, tenantId), inArray(emailCampaigns.id, campaignIds)));
    const wantedOf = new Map<number, number | null>(); for (const campaign of campaigns) wantedOf.set(campaign.id, await campaignCategoryFor(db, tenantId, campaign, { create: true, separateEnergy: true }));
    categoryRows = await loadCategories(db, tenantId); // neu angelegte („Wärmepumpe“) mit
    for (const lead of todo) {
      const campaign = campaigns.find((row) => row.id === campaignOf(lead)); if (!campaign) continue;
      const wantedId = wantedOf.get(campaign.id) ?? null; const wanted = categoryRows.find((row) => row.id === wantedId); if (!wanted || wanted.id === lead.categoryId) continue;
      if (isCombinedEnergyCategory(wanted.name)) continue; // Kampagne für PV und WP: je Firma (pickEnergyForEmailCards)
      const before = categoryRows.find((row) => row.id === lead.categoryId);
      await db.update(leads).set({ categoryId: wanted.id }).where(eq(leads.id, lead.id));
      await db.insert(pipelineEvents).values({ tenantId, leadId: lead.id, fromStage: null, toStage: "kategorie", actorUserId: null, note: `${ENERGY_SPLIT_NOTE}: „${wanted.name}“${before ? ` (vorher „${before.name}“)` : ""} – wie die Lead-Kategorie der Kampagne „${campaign.name}“` });
      changed += 1;
    }
  }
  return changed;
}
/** Vermerk im Verlauf, wenn eine Karte der Pipeline „E-Mail-Kampagne“ je Firma Photovoltaik oder Wärmepumpe bekommt (beginnt wie ENERGY_SPLIT_NOTE). */
export const ENERGY_PICK_NOTE = `${ENERGY_SPLIT_NOTE} (PV oder WP)`;
/**
 * Pipeline „E-Mail-Kampagne“ ohne „Photovoltaik & Wärmepumpe“: Jede Karte ist Photovoltaik ODER Wärmepumpe. PV- bzw. WP-Kampagne → deren
 * Sparte; Kampagne für beides (oder ohne Kampagne) → die Firma selbst: Name, Webseite, E-Mail-Adresse, Angaben der Liste, Betreff der ersten
 * E-Mail an sie. Nicht eindeutig (macht beides, z. B. Energieversorger) → vorerst Photovoltaik, auf der Karte mit einem Klick änderbar (eine
 * Karte hat immer eine Kategorie). Mit Vermerk im Verlauf.
 * Ohne Optionen: alle Karten mit der gemeinsamen Kategorie (beim Öffnen der Pipeline – kostet nichts, wenn es keine gibt). `leadIds`: nur diese
 * (gleich nach dem Aufnehmen). `recheck` (beim Start): auch Karten einer Kampagne für beides, die früher automatisch „Photovoltaik“ bzw.
 * „Wärmepumpe“ bekamen (die erste gewählte Kategorie) – je Firma geprüft; von Hand gewählte bleiben, unklare behalten ihre Kategorie.
 */
export async function pickEnergyForEmailCards(db: Db, tenantId: number, options: { leadIds?: number[]; recheck?: boolean } = {}): Promise<{ changed: number; unclear: number }> {
  const result = { changed: 0, unclear: 0 };
  if (options.leadIds && !options.leadIds.length) return result;
  let categoryRows = await loadCategories(db, tenantId);
  const combinedIds = new Set(categoryRows.filter((row) => isCombinedEnergyCategory(row.name)).map((row) => row.id));
  const singleIds = new Set(categoryRows.filter((row) => isSingleEnergyCategory(row.name)).map((row) => row.id));
  const watchedIds = options.recheck ? [...Array.from(combinedIds), ...Array.from(singleIds)] : Array.from(combinedIds); if (!watchedIds.length) return result;
  const base = [eq(leads.tenantId, tenantId), eq(leads.kind, "vertrieb"), eq(leads.adPlatform, "email"), inArray(leads.categoryId, watchedIds)];
  const select = (extra: ReturnType<typeof inArray> | null) => db.select({ id: leads.id, categoryId: leads.categoryId, adCampaignId: leads.adCampaignId, company: leads.company, email: leads.email, metadata: leads.metadata }).from(leads).where(and(...base, ...(extra ? [extra] : [])));
  let cards: Awaited<ReturnType<typeof select>> = [];
  if (options.leadIds) for (let at = 0; at < options.leadIds.length; at += 2000) cards.push(...await select(inArray(leads.id, options.leadIds.slice(at, at + 2000))));
  else cards = await select(null);
  if (!cards.length) return result;
  const isCombined = (card: { categoryId: number | null }) => card.categoryId != null && combinedIds.has(card.categoryId);
  if (options.recheck) { // die anderen nur einmal und nie, wenn jemand die Kategorie von Hand gewählt hat
    const others = cards.filter((card) => !isCombined(card)).map((card) => card.id); const keep = new Set<number>();
    for (let at = 0; at < others.length; at += 2000) for (const event of await db.select({ leadId: pipelineEvents.leadId, actor: pipelineEvents.actorUserId, note: pipelineEvents.note }).from(pipelineEvents).where(and(eq(pipelineEvents.tenantId, tenantId), eq(pipelineEvents.toStage, "kategorie"), inArray(pipelineEvents.leadId, others.slice(at, at + 2000))))) if (event.actor != null || (event.note ?? "").startsWith(ENERGY_PICK_NOTE)) keep.add(event.leadId);
    cards = cards.filter((card) => isCombined(card) || !keep.has(card.id));
    if (!cards.length) return result;
  }
  const recipientRows: Array<{ id: number; leadId: number | null; campaignId: number }> = [];
  for (let at = 0; at < cards.length; at += 2000) recipientRows.push(...await db.select({ id: emailCampaignRecipients.id, leadId: emailCampaignRecipients.leadId, campaignId: emailCampaignRecipients.campaignId }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), inArray(emailCampaignRecipients.leadId, cards.slice(at, at + 2000).map((card) => card.id)))));
  const latestCampaign = new Map<number, number>(); for (const row of recipientRows.sort((a, b) => a.id - b.id)) if (row.leadId) latestCampaign.set(row.leadId, row.campaignId);
  const campaignOf = (card: { id: number; adCampaignId: string | null }) => { const linked = Number(String(card.adCampaignId ?? "").startsWith("email-") ? String(card.adCampaignId).slice(6) : ""); return Number.isInteger(linked) && linked > 0 ? linked : latestCampaign.get(card.id) ?? null; };
  const campaignIds = Array.from(new Set(cards.map(campaignOf).filter((id): id is number => typeof id === "number")));
  const campaigns = campaignIds.length ? await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadCategoryIds: emailCampaigns.leadCategoryIds, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience }).from(emailCampaigns).where(and(eq(emailCampaigns.tenantId, tenantId), inArray(emailCampaigns.id, campaignIds))) : [];
  // Betreff der ersten E-Mail an den Kontakt – die KI schreibt ihn passend zur Firma („Wärmepumpen-Anfragen für …“)
  const leadOfRecipient = new Map(recipientRows.map((row) => [row.id, row.leadId])); const firstSubject = new Map<number, string>(); const recipientIds = recipientRows.map((row) => row.id);
  for (let at = 0; at < recipientIds.length; at += 2000) for (const event of (await db.select({ id: emailCampaignEvents.id, recipientId: emailCampaignEvents.recipientId, subject: emailCampaignEvents.subject }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), inArray(emailCampaignEvents.recipientId, recipientIds.slice(at, at + 2000))))).sort((a, b) => a.id - b.id)) { const leadId = leadOfRecipient.get(event.recipientId); if (leadId && event.subject && !firstSubject.has(leadId)) firstSubject.set(leadId, event.subject); }
  const created = new Map<string, CategoryRow>();
  const singleFor = async (key: "photovoltaik" | "waermepumpe") => { const active = categoryRows.filter((row) => row.status !== "inaktiv"); const found = singleEnergyCategory(active, key) ?? created.get(key); if (found) return found; const spec = SINGLE_ENERGY_CATEGORY[key]; const row = await createCategoryForSparte(db, tenantId, spec.name, { shortcode: spec.shortcode, emoji: spec.emoji, color: spec.color, detail: "Automatisch: In der Pipeline „E-Mail-Kampagne“ ist jede Karte Photovoltaik oder Wärmepumpe – wie die Lead-Kategorie der Kampagne bzw. die Firma." }); if (!row) return null; /* v437: von Hand gelöscht – nicht wieder anlegen */ categoryRows = await loadCategories(db, tenantId); const fresh = categoryRows.find((item) => item.id === row.id) ?? { id: row.id, name: row.name, status: "aktiv" }; created.set(key, fresh); return fresh; };
  for (const card of cards) {
    const campaignId = campaignOf(card); const campaign = campaigns.find((row) => row.id === campaignId) ?? null;
    const energy = campaign ? campaignEnergyKey(categoryRows, campaign, campaign.audience ? audienceLists(campaign.audience as never) : []) : null;
    const combined = isCombined(card);
    if (!combined && energy !== "beides") continue; // beim Start: nur Kampagnen für beides prüfen – PV- und WP-Kampagnen sortiert die Korrektur oben
    const fromCampaign = energy === "photovoltaik" || energy === "waermepumpe" ? energy : null;
    const fromCompany = fromCampaign ? null : energyKeyOfCompany({ company: card.company, website: websiteOf(card.metadata, card.email), email: card.email, fields: Object.values(extraFieldsOf(card.metadata)), subject: firstSubject.get(card.id) ?? null });
    if (!combined && !fromCompany) continue; // schon Photovoltaik bzw. Wärmepumpe und die Firma sagt nichts anderes: bleibt
    const key = fromCampaign ?? fromCompany ?? "photovoltaik"; // nicht eindeutig (macht wohl beides): vorerst Photovoltaik – eine Karte braucht eine Kategorie
    const before = categoryRows.find((row) => row.id === card.categoryId) ?? null;
    const target = await singleFor(key); if (!target || target.id === card.categoryId) continue;
    await db.update(leads).set({ categoryId: target.id }).where(eq(leads.id, card.id));
    const why = fromCampaign && campaign ? `wie die Lead-Kategorie der Kampagne „${campaign.name}“` : fromCompany ? "passend zur Firma (Name, Webseite, Liste bzw. Betreff der E-Mail)" : "nicht eindeutig, ob Photovoltaik oder Wärmepumpe (macht wohl beides) – auf der Karte änderbar";
    await db.insert(pipelineEvents).values({ tenantId, leadId: card.id, fromStage: null, toStage: "kategorie", actorUserId: null, note: `${ENERGY_PICK_NOTE}: „${target.name}“${before ? ` (vorher „${before.name}“)` : ""} – ${why}` });
    result.changed += 1; if (!fromCampaign && !fromCompany) result.unclear += 1;
  }
  return result;
}
/** Beim Start, für alle Mandanten: Pipeline „E-Mail-Kampagne“ ohne „Photovoltaik & Wärmepumpe“ (siehe pickEnergyForEmailCards). */
export async function pickEnergyForEmailCardsAll(db: Db): Promise<{ changed: number; unclear: number }> {
  const tenants = await db.selectDistinct({ tenantId: leads.tenantId }).from(leads).where(and(eq(leads.kind, "vertrieb"), eq(leads.adPlatform, "email")));
  const total = { changed: 0, unclear: 0 };
  for (const { tenantId } of tenants) { const one = await pickEnergyForEmailCards(db, tenantId, { recheck: true }); total.changed += one.changed; total.unclear += one.unclear; }
  return total;
}
export async function createLeadFromMessage(db: Db, tenantId: number, input: { messageId: number; pipeline: "ads" | "kaltakquise" | "email"; stage: string; ownerUserId?: number | null; categoryId?: number | null; firstName?: string | null; lastName?: string | null; company?: string | null; phone?: string | null; actorUserId: number | null }) {
  const message = (await db.select().from(inboxMessages).where(and(eq(inboxMessages.id, input.messageId), eq(inboxMessages.tenantId, tenantId))).limit(1))[0]; if (!message) throw new Error("Nachricht nicht gefunden.");
  // Die Stufe muss zur Ziel-Pipeline passen – auch eigene Stufen wie „Hat Interesse“ (früher fiel alles Unbekannte auf „Kontaktiert“ zurück)
  const { pipelineStageSets } = await import("./meta-ads"); const stageSets = await pipelineStageSets(db, tenantId); const ownStages = stagesOf(stageSets, input.pipeline);
  const stage = matchStage(input.stage, ownStages, unionStages(stageSets)) ?? (ownStages.find((item) => /interess|qualifiz/i.test(item.label))?.key ?? contactedStage(ownStages) ?? ownStages[1]?.key ?? ownStages[0]?.key ?? "kontaktiert");
  if (message.blocked) throw new Error("Dieser Absender ist gesperrt – erst die Sperre aufheben.");
  // Lead-Kategorie: gewählt → die der E-Mail-Kampagne (ihre Lead-Kategorien bzw. die zur Leadsparte passende) → sonst die erste aktive
  const campaignOf = message.campaignRecipientId ? (await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadCategoryIds: emailCampaigns.leadCategoryIds, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience }).from(emailCampaignRecipients).innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignRecipients.campaignId)).where(eq(emailCampaignRecipients.id, message.campaignRecipientId)).limit(1))[0] ?? null : null;
  const campaignCategoryId = campaignOf ? await campaignCategoryFor(db, tenantId, campaignOf, { create: true, separateEnergy: input.pipeline === "email" }) : null; // E-Mail-Pipeline: PV und WP getrennt
  const existing = message.leadId ? (await db.select().from(leads).where(and(eq(leads.id, message.leadId), eq(leads.kind, "vertrieb"))).limit(1))[0] : (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "vertrieb"), eq(leads.email, message.fromEmail))).limit(1))[0];
  if (existing) {
    const newCategory = input.categoryId ?? campaignCategoryId; // Kategorie der Kampagne übernehmen (bzw. die gewählte)
    const platform = input.pipeline === "kaltakquise" ? "kaltakquise" : input.pipeline === "email" ? "email" : existing.adPlatform === "kaltakquise" || existing.adPlatform === "email" ? "posteingang" : existing.adPlatform ?? "posteingang";
    const campaignId = input.pipeline === "email" ? (campaignOf ? `email-${campaignOf.id}` : "email-posteingang") : input.pipeline === "kaltakquise" ? existing.adCampaignId ?? "liste-posteingang" : existing.adCampaignId ?? "posteingang";
    const campaignName = input.pipeline === "email" ? (campaignOf ? campaignOf.name : "Posteingang") : input.pipeline === "kaltakquise" ? existing.adCampaignName ?? "Liste: Posteingang" : existing.adCampaignName ?? "Posteingang";
    const phoneFromMail = existing.phone ? null : (input.phone?.trim() || extractPhone(message.bodyText)); // Nummer nachtragen, damit der Dialer sofort nutzbar ist
    await db.update(leads).set({ pipelineStage: stage, pipelineUpdatedAt: new Date(), ownerUserId: input.ownerUserId ?? existing.ownerUserId, adPlatform: platform, listName: input.pipeline === "kaltakquise" ? existing.listName ?? "Posteingang" : existing.listName, adCampaignId: campaignId, adCampaignName: campaignName, ...(phoneFromMail ? { phone: phoneFromMail } : {}), ...(newCategory && newCategory !== existing.categoryId ? { categoryId: newCategory } : {}) }).where(eq(leads.id, existing.id));
    if (phoneFromMail) await db.insert(pipelineEvents).values({ tenantId, leadId: existing.id, fromStage: null, toStage: "kontakt", actorUserId: input.actorUserId, note: `Telefon aus dem Posteingang übernommen: ${phoneFromMail}` });
    await db.insert(pipelineEvents).values({ tenantId, leadId: existing.id, fromStage: isStage(existing.pipelineStage) ? existing.pipelineStage : null, toStage: stage, actorUserId: input.actorUserId, note: `Aus Posteingang: „${(message.subject ?? "").slice(0, 120)}“` });
    await db.update(inboxMessages).set({ leadId: existing.id, isRead: true }).where(eq(inboxMessages.id, message.id));
    const linked = await linkThread(db, tenantId, existing.id, message.fromEmail);
    if (input.pipeline === "email") await pickEnergyForEmailCards(db, tenantId, { leadIds: [existing.id] }); // Pipeline „E-Mail-Kampagne“: Photovoltaik oder Wärmepumpe, nie beides
    return { leadId: existing.id, publicId: existing.publicId, created: false, linked };
  }
  const categoryId = input.categoryId ?? campaignCategoryId ?? await vertriebCategoryId(db, tenantId, null); if (!categoryId) throw new Error("Keine Lead-Kategorie vorhanden.");
  const guessed = (message.fromName ?? message.fromEmail.split("@")[0]).replace(/[._]/g, " ").trim().split(/\s+/); const firstName = input.firstName?.trim() || (guessed.length > 1 ? guessed[0] : null); const lastName = input.lastName?.trim() || (guessed.length > 1 ? guessed.slice(1).join(" ") : guessed[0]);
  const publicId = `${input.pipeline === "kaltakquise" ? "KALT" : "MAIL"}-${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const newCampaign = campaignOf;
  const inserted = await db.insert(leads).values({ tenantId, publicId, categoryId, kind: "vertrieb", firstName, lastName, email: message.fromEmail, phone: input.phone?.trim() || extractPhone(message.bodyText), country: "DE", supplierName: "Posteingang", metadata: { posteingang: { messageId: message.messageId, subject: message.subject } }, status: "neu", cost: "0.00", pipelineStage: stage, pipelineUpdatedAt: new Date(), ownerUserId: input.ownerUserId ?? null, company: input.company?.trim() || null, listName: input.pipeline === "kaltakquise" ? "Posteingang" : null, adPlatform: input.pipeline === "kaltakquise" ? "kaltakquise" : input.pipeline === "email" ? "email" : "posteingang", adCampaignId: input.pipeline === "kaltakquise" ? "liste-posteingang" : input.pipeline === "email" ? (newCampaign ? `email-${newCampaign.id}` : "email-posteingang") : "posteingang", adCampaignName: input.pipeline === "kaltakquise" ? "Liste: Posteingang" : input.pipeline === "email" ? (newCampaign?.name ?? "Posteingang") : "Posteingang" });
  const leadId = Number(inserted[0]?.insertId) || 0;
  await db.insert(leadStatusEvents).values({ tenantId, leadId, previousStatus: null, nextStatus: "neu", actorUserId: input.actorUserId, note: `Aus Posteingang angelegt: „${(message.subject ?? "").slice(0, 120)}“` });
  await db.insert(pipelineEvents).values({ tenantId, leadId, fromStage: null, toStage: stage, actorUserId: input.actorUserId, note: `Aus Posteingang: „${(message.subject ?? "").slice(0, 120)}“` });
  await db.update(inboxMessages).set({ leadId, isRead: true }).where(eq(inboxMessages.id, message.id));
  const linked = await linkThread(db, tenantId, leadId, message.fromEmail);
  if (input.pipeline === "email") await pickEnergyForEmailCards(db, tenantId, { leadIds: [leadId] }); // Pipeline „E-Mail-Kampagne“: Photovoltaik oder Wärmepumpe, nie beides
  return { leadId, publicId, created: true, linked };
}
/**
 * Mehrere Posteingangs-Nachrichten auf einmal als Leads in die Pipeline übernehmen (Mehrfachauswahl).
 * Gleiche Logik wie einzeln: bestehende Kontakte werden in die Stufe gesetzt und verknüpft, neue angelegt
 * (Name aus Absender geraten), gesperrte Absender werden übersprungen. Dieselbe Adresse entsteht nur einmal –
 * die zweite Nachricht findet den gerade angelegten Lead und zählt als „aktualisiert“.
 */
export async function createLeadsFromMessages(db: Db, tenantId: number, input: { messageIds: number[]; pipeline: "ads" | "kaltakquise" | "email"; stage: string; ownerUserId?: number | null; categoryId?: number | null; actorUserId: number | null }) {
  let created = 0; let updated = 0; const skipped: string[] = [];
  for (const messageId of input.messageIds) {
    try { const result = await createLeadFromMessage(db, tenantId, { messageId, pipeline: input.pipeline, stage: input.stage, ownerUserId: input.ownerUserId ?? null, categoryId: input.categoryId ?? null, actorUserId: input.actorUserId }); if (result.created) created += 1; else updated += 1; }
    catch (error) { skipped.push(error instanceof Error ? error.message : "Nachricht übersprungen"); }
  }
  return { created, updated, skipped: skipped.length, skippedNote: skipped[0] ?? null };
}
/**
 * KI-Antwortvorschlag: liest die eingegangene Antwort (plus unsere letzte Kampagnen-Mail als Zusammenhang) und schreibt
 * einen kurzen Antwortentwurf – zum Lesen, Ändern und Abschicken. Ohne KI-Schlüssel kommt eine passende Vorlage.
 * Keine Grußformel am Ende – die Signatur hängt der Versand an.
 */
/**
 * Antwort schreiben lassen. Ohne `brief` wie bisher: die KI liest die Nachricht und schlägt eine Antwort vor.
 * Mit `brief` (KI-Schreibhilfe im Posteingang): der Nutzer sagt in eigenen Worten – getippt oder eingesprochen –, was er antworten will
 * („Termin nächste Woche anbieten, Dienstag oder Donnerstag“); die KI formuliert daraus die E-Mail. Liegt schon ein `draft` im
 * Antwortfeld, wird der nach der Vorgabe überarbeitet. Gesendet wird hier nie – der Text landet nur im Antwortfeld.
 */
export async function suggestReply(db: Db, tenantId: number, messageId: number, options: { brief?: string | null; draft?: string | null } = {}): Promise<{ text: string; source: "ki" | "vorlage" }> {
  const message = (await db.select().from(inboxMessages).where(and(eq(inboxMessages.id, messageId), eq(inboxMessages.tenantId, tenantId))).limit(1))[0]; if (!message) throw new Error("Nachricht nicht gefunden.");
  const brief = (options.brief ?? "").trim().slice(0, 2000); const draft = (options.draft ?? "").trim().slice(0, 6000);
  const recipient = message.campaignRecipientId ? (await db.select().from(emailCampaignRecipients).where(eq(emailCampaignRecipients.id, message.campaignRecipientId)).limit(1))[0] ?? null : null;
  const sentMails = recipient ? await db.select({ subject: emailCampaignEvents.subject, body: emailCampaignEvents.body, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.recipientId, recipient.id), eq(emailCampaignEvents.kind, "gesendet"))).orderBy(desc(emailCampaignEvents.id)).limit(5) : [];
  const lastSent = sentMails[0]?.subject ?? null;
  const name = (message.fromName ?? "").trim();
  const lead = recipient?.leadId ? (await db.select({ lastName: leads.lastName, metadata: leads.metadata, listName: leads.listName }).from(leads).where(eq(leads.id, recipient.leadId)).limit(1))[0] ?? null : null;
  // Leadsparte der Kampagne, auf die geantwortet wurde: Hausnotruf-Firmen bekommen eine Antwort zu Hausnotruf-Leads (mit sechs Fragen), nie zu Wärmepumpen
  const campaign = recipient ? (await db.select({ leadSparte: emailCampaigns.leadSparte, name: emailCampaigns.name, audience: emailCampaigns.audience }).from(emailCampaigns).where(eq(emailCampaigns.id, recipient.campaignId)).limit(1))[0] ?? null : null;
  const sparte = campaign ? sparteOf(campaign, [...audienceLists((campaign.audience ?? null) as never), lead?.listName ?? ""].filter(Boolean)) : DEFAULT_SPARTE;
  const testLeads = testOfferFor(sparte, sentMails.length ? promisedTestLeads(sentMails) : null); // dieselbe Zahl wie in unseren E-Mails davor – ohne E-Mail davor die Zahl der Sparte (PV & WP 20, sonst 10)
  const questions = questionCount(sparte); const qualifiedBy = qualifyBy(sparte); // „anhand von in der Regel sechs Fragen – beispielsweise die Krankenkasse, bei der der Interessent versichert ist, der Pflegegrad, die Wohnsituation usw.“
  const salutation = String((lead?.metadata as { salutation?: string } | null)?.salutation ?? "").toLowerCase(); const lastName = (lead?.lastName ?? "").trim();
  const anrede = lastName && (salutation === "herr" || salutation === "frau") ? `Sehr geehrte${salutation === "frau" ? "" : "r"} ${salutation === "frau" ? "Frau" : "Herr"} ${lastName},` : "Guten Tag,"; // nie „Guten Tag Vorname Nachname“ – ohne sichere Anrede neutral; `name` nur fürs Protokoll
  void name;
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const { invokeLLM } = await import("./_core/llm");
      const system = `Du beantwortest für Tanesco Digital (einer der größten Leadlieferanten Deutschlands für ${sparte.leads}) Antworten auf unsere Akquise-E-Mails an ${sparte.recipients}. Es geht ausschließlich um ${sparte.leads}${isEnergySparte(sparte) ? "" : " – kein Wort zu Photovoltaik, Solar oder Wärmepumpen"}. Schreibe EINE kurze Antwort (60–120 Wörter) in kurzen Absätzen (je ein bis drei Sätze, dazwischen eine Leerzeile), Deutsch, Sie-Form, freundlich und konkret: beantworte die Fragen aus der Nachricht, nutze nur diese Fakten – Leads selbst online generiert (nie Meta, Facebook oder Instagram nennen), exklusiv, telefonisch vorqualifiziert (${qualifiedBy}${questions ? " – genau diese Zahl, keine andere" : " – keine Zahl nennen"}; Beispiele immer ohne Klammern; der Interessent weiß danach, dass sich ein ${sparte.partner} bei ihm meldet, um ihm ein Angebot zu unterbreiten – er wartet also auf den Anruf des Betriebs; den Firmennamen des Betriebs nennen wir dabei nicht, das nie behaupten), Übergabe in Echtzeit per Schnittstelle, keine Vorkasse, keine lange Vertragsbindung, ${testLeads} Test-Leads kostenlos individuell für den Betrieb (genau diese Zahl – sie wurde dem Kontakt so zugesagt). Schreibe nie, dass nur passende Leads bezahlt werden – dieser Satz kommt in keiner E-Mail vor (die Testphase ist kostenlos). Nenne KEINE Preise (die klären wir im Gespräch). Ziel: ein kurzes Telefonat vereinbaren – schlage vor, dass der Interessent zwei Zeitfenster nennt, oder biete an, dass wir anrufen. Bei Absagen: höflich bedanken, kein Druck, Tür offen lassen. Anrede: „Sehr geehrter Herr Nachname,“ / „Sehr geehrte Frau Nachname,“ wenn die Anrede sicher ist (aus der Signatur der Nachricht oder einem eindeutigen Vornamen), sonst nur „Guten Tag,“ – nie „Hallo“, nie „Guten Tag Vorname Nachname“. Keine Grußformel und kein Name am Ende (die Signatur hängt das System an), keine Links, keine Ausrufezeichen. Aroundhome und andere Portale erwähnst du nie; Bewertungen höchstens als Google-Bewertungen, wenn sie in der Nachricht stehen.`;
      const briefRule = brief ? `\n\nWICHTIG – Vorgabe des Nutzers: Er hat dir in eigenen Worten gesagt, was er antworten will. Schreibe GENAU das als fertige E-Mail: Inhalt, Zusagen, Termine und Zahlen nur aus seiner Vorgabe (und, wo es passt, aus den Fakten oben) – nichts dazu erfinden, keine Angebote oder Test-Leads ergänzen, die er nicht genannt hat. Die Anrede „${anrede}“ kommt oben hin, keine Grußformel am Ende (die Signatur hängt die Software an).${draft ? " Es gibt schon einen Entwurf im Antwortfeld – überarbeite ihn nach der Vorgabe (ändern, kürzen, ergänzen) statt neu zu schreiben, wenn die Vorgabe sich darauf bezieht." : ""}` : "";
      const user = `Eingegangene Antwort von ${message.fromName ?? message.fromEmail} (${message.fromEmail}):\nBetreff: ${message.subject ?? "(ohne Betreff)"}\n\n${(message.bodyText ?? "").slice(0, 4000)}${lastSent ? `\n\nUnsere letzte E-Mail an diesen Kontakt hatte den Betreff: „${lastSent}“` : ""}${brief ? `\n\nVorgabe des Nutzers (so will er antworten): „${brief}“` : ""}${brief && draft ? `\n\nBisheriger Entwurf im Antwortfeld:\n${draft}` : ""}\n\n${brief ? "Schreibe die Antwort nach der Vorgabe." : "Schreibe die Antwort."}`;
      const response = await invokeLLM({ maxTokens: 700, temperature: brief ? 0.3 : 0.5, messages: [{ role: "system", content: system + briefRule }, { role: "user", content: user }] });
      const text = String(response.choices[0]?.message.content ?? "").trim();
      if (text.length > 30) { const { stripClosing } = await import("./campaign-review"); const { dropAdPlatforms, shortParagraphs } = await import("../shared/email-campaigns"); const cleaned = withQuestionTopics(fixQuestionCount(dropPayFit(dropAdPlatforms(stripClosing(text))), sparte), sparte); return { text: shortParagraphs(brief ? cleaned : withTestOffer(cleaned, testLeads)), source: "ki" }; } // Zahl der Fragen (mit Teaser) und „nur passende Leads zahlen“ passend zur Sparte, nie Meta & Co., kurze Absätze; das Test-Lead-Angebot nur ohne Vorgabe ergänzen
    } catch { /* Vorlage unten */ }
  }
  if (brief) return { text: briefFallback(anrede, brief, draft), source: "vorlage" }; // KI nicht erreichbar: die Vorgabe als Rohtext – der Nutzer schreibt sie selbst zu Ende
  const text = `${anrede}\n\nvielen Dank für Ihre Rückmeldung.\n\nGerne stimme ich die Einzelheiten direkt mit Ihnen ab – unsere Anfragen sind exklusiv, telefonisch vorqualifiziert und werden in Echtzeit übergeben, und zum Kennenlernen erhalten Sie ${testLeads} Test-Leads kostenlos. Passt Ihnen diese Woche ein kurzes Telefonat? Nennen Sie mir gerne zwei Zeitfenster, oder wir rufen Sie einfach an.`;
  return { text, source: "vorlage" };
}

/** Antwort aus dem Posteingang schicken (über den eingerichteten Versand). */
export async function reply(db: Db, tenantId: number, input: { messageId: number; text: string; actorUserId?: number | null; attachments?: MailAttachmentInput[] | null; appUrl?: string | null }) {
  const message = (await db.select().from(inboxMessages).where(and(eq(inboxMessages.id, input.messageId), eq(inboxMessages.tenantId, tenantId))).limit(1))[0]; if (!message) throw new Error("Nachricht nicht gefunden.");
  const text = input.text.trim(); if (!text) throw new Error("Bitte einen Text eingeben.");
  const files = input.attachments ?? []; const problem = checkAttachments(files); if (problem) throw new Error(problem);
  const subject = /^re:/i.test(message.subject ?? "") ? message.subject! : `Re: ${message.subject ?? ""}`.trim();
  // Signatur aus den E-Mail-Einstellungen unter den Text – als HTML und als reiner Text
  const signature = await signatureFor(db, tenantId, input.appUrl ?? null);
  const html = `<div style="font-family:Inter,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#101828">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>${signature.html}`;
  const sent = await deliverMail({ to: message.fromEmail, subject, html, text: `${text}${signature.text}`, attachments: files.map((file) => ({ filename: file.filename, content: file.contentBase64, contentType: file.contentType || undefined, encoding: "base64" as const })) }, { db, tenantId }); if (!sent.ok) throw new Error(sent.note ?? "Versand fehlgeschlagen");
  await db.update(inboxMessages).set({ isRead: true }).where(eq(inboxMessages.id, message.id));
  // Antwort im E-Mail-Verlauf festhalten – auch ohne Lead (wird beim Anlegen des Leads nachträglich verknüpft)
  const leadId = message.leadId ?? (await db.select({ id: leads.id }).from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "vertrieb"), eq(leads.email, message.fromEmail))).limit(1))[0]?.id ?? null;
  await db.insert(outboundMessages).values({ tenantId, leadId, channel: "email", toAddress: message.fromEmail, subject: subject.slice(0, 320), text, status: sent.status === "gesendet" ? "gesendet" : "simuliert", provider: "posteingang", inboxMessageId: message.id, attachments: files.length ? files.map((file) => ({ filename: file.filename, size: file.size, contentType: file.contentType })) : null, createdByUserId: input.actorUserId ?? null });
  return { status: sent.status, attachments: files.length };
}
export { isNull };

/* ---------- Gesendet ---------- */
export type SentKind = "kampagne" | "antwort" | "einzel";
/**
 * Alles, was wir per E-Mail herausgeschickt haben – an einer Stelle:
 * Kampagnen-Mails aus den Serien (Verlauf der Empfänger), Antworten aus dem Posteingang und Einzel-E-Mails aus einer Karte.
 * Filter: Suche (Adresse, Betreff), Zeitraum, Kampagne, Art und Reaktion (geöffnet, geklickt, geantwortet …).
 * Je Kampagnen-Mail steht dabei, was danach passiert ist (siehe shared/sent-tracking.ts) – und der Kontakt ist verlinkt.
 */
export async function listSent(db: Db, tenantId: number, options: { search?: string | null; from?: Date | null; to?: Date | null; campaignId?: number | null; kind?: SentKind | null; reaction?: SentReaction | null; delivery?: DeliveryGroup | null; timeFrom?: string | null; timeTo?: string | null; leadId?: number | null; email?: string | null; limit?: number } = {}) {
  const limit = Math.min(500, Math.max(10, options.limit ?? 200));
  // Zeitraum (Datum + Uhrzeit) und Kampagne direkt in der Abfrage – sonst fielen ältere E-Mails hinter die neuesten 200.
  // Mit Zeitraum oder Uhrzeit werden bis zu 3000 Mails geholt, damit Liste und Zähler für den ganzen Zeitraum stimmen.
  const timeOfDay = Boolean(options.timeFrom || options.timeTo);
  const from = options.from && !Number.isNaN(options.from.getTime()) ? options.from : null; const to = options.to && !Number.isNaN(options.to.getTime()) ? options.to : null;
  const fetchLimit = timeOfDay || from || to ? 3000 : limit; let capped = false;
  // Ein Kontakt (Reiter „Kontakte“): seine Mails über die Kontakt-Nummer oder – falls die fehlt – über die Adresse
  const address = (options.email ?? "").trim().toLowerCase(); const contact = Boolean(options.leadId || address);
  const forRecipient = contact ? [or(...(options.leadId ? [eq(emailCampaignRecipients.leadId, options.leadId)] : []), ...(address ? [sql`lower(${emailCampaignRecipients.email}) = ${address}`] : []))!] : [];
  const forSingle = contact ? [or(...(options.leadId ? [eq(outboundMessages.leadId, options.leadId)] : []), ...(address ? [sql`lower(${outboundMessages.toAddress}) = ${address}`] : []))!] : [];
  const inWindow = <R extends { at: Date }>(rows: R[]) => { if (rows.length >= fetchLimit) capped = true; return timeOfDay ? rows.filter((row) => inTimeOfDay(new Date(row.at), options.timeFrom, options.timeTo)) : rows; };
  const campaignRows = await db.select({ id: emailCampaignEvents.id, at: emailCampaignEvents.createdAt, subject: emailCampaignEvents.subject, note: emailCampaignEvents.note, campaignId: emailCampaignEvents.campaignId, campaignName: emailCampaigns.name, nodeId: emailCampaignEvents.nodeId, bodySource: emailCampaignEvents.bodySource, draftSubject: emailCampaignRecipients.draftSubject, draftSource: emailCampaignRecipients.draftSource, recipientId: emailCampaignRecipients.id, email: emailCampaignRecipients.email, name: emailCampaignRecipients.name, leadId: emailCampaignRecipients.leadId, repliedAt: emailCampaignRecipients.repliedAt, openedAt: emailCampaignRecipients.openedAt, clickedAt: emailCampaignRecipients.clickedAt, bouncedAt: emailCampaignRecipients.bouncedAt, delivery: emailCampaignEvents.delivery, deliveryNote: emailCampaignEvents.deliveryNote, deliveryAt: emailCampaignEvents.deliveryAt })
    .from(emailCampaignEvents)
    .innerJoin(emailCampaignRecipients, eq(emailCampaignRecipients.id, emailCampaignEvents.recipientId))
    .innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignEvents.campaignId))
    .where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), ...forRecipient, ...(options.campaignId ? [eq(emailCampaignEvents.campaignId, options.campaignId)] : []), ...(from ? [gte(emailCampaignEvents.createdAt, from)] : []), ...(to ? [lt(emailCampaignEvents.createdAt, to)] : [])))
    .orderBy(desc(emailCampaignEvents.createdAt)).limit(fetchLimit).then(inWindow);
  // Einzel-E-Mails und Antworten gehören zu keiner Kampagne – bei gewählter Kampagne gar nicht erst laden
  const singleRows = options.campaignId ? [] : await db.select({ id: outboundMessages.id, at: outboundMessages.createdAt, subject: outboundMessages.subject, text: outboundMessages.text, to: outboundMessages.toAddress, status: outboundMessages.status, inboxMessageId: outboundMessages.inboxMessageId, leadId: outboundMessages.leadId, attachments: outboundMessages.attachments, senderName: users.name })
    .from(outboundMessages).leftJoin(users, eq(users.id, outboundMessages.createdByUserId))
    .where(and(eq(outboundMessages.tenantId, tenantId), eq(outboundMessages.channel, "email"), ...forSingle, ...(from ? [gte(outboundMessages.createdAt, from)] : []), ...(to ? [lt(outboundMessages.createdAt, to)] : [])))
    .orderBy(desc(outboundMessages.createdAt)).limit(fetchLimit).then(inWindow);
  // Reaktionen je Mail: alle Ereignisse der betroffenen Empfänger holen und jeder gesendeten Mail ihr Zeitfenster zuordnen.
  const recipientIds = Array.from(new Set(campaignRows.map((row) => row.recipientId)));
  const events = recipientIds.length ? await db.select({ recipientId: emailCampaignEvents.recipientId, kind: emailCampaignEvents.kind, note: emailCampaignEvents.note, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), inArray(emailCampaignEvents.recipientId, recipientIds))) : [];
  const byRecipient = new Map<number, typeof events>();
  for (const event of events) byRecipient.set(event.recipientId, [...(byRecipient.get(event.recipientId) ?? []), event]);
  const sendsOf = (recipientId: number) => (byRecipient.get(recipientId) ?? []).filter((event) => event.kind === "gesendet").map((event) => event.createdAt);
  // Kontakt verlinken: öffentliche Lead-Nummer und Name zu den Lead-IDs.
  const leadIds = Array.from(new Set([...campaignRows, ...singleRows].map((row) => row.leadId).filter((id): id is number => typeof id === "number")));
  const leadRows = leadIds.length ? await db.select({ id: leads.id, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds))) : [];
  const leadById = new Map(leadRows.map((row) => [row.id, row]));
  const leadInfo = (leadId: number | null) => { const row = leadId ? leadById.get(leadId) : undefined; return row ? { publicId: row.publicId, name: [row.firstName, row.lastName].filter(Boolean).join(" ") || row.company || row.publicId } : null; };
  // Herkunft je Kampagnen-Mail (KI-Text / Ersatz aus Vorlage / Vorlage) – braucht die Betreffzeilen der Vorlagen
  const campaignIds = Array.from(new Set(campaignRows.map((row) => row.campaignId)));
  const trees = campaignIds.length ? await db.select({ id: emailCampaigns.id, tree: emailCampaigns.tree, kiModus: emailCampaigns.kiModus, reviewFirst: emailCampaigns.reviewFirst, name: emailCampaigns.name, leadSparte: emailCampaigns.leadSparte, leadCategoryIds: emailCampaigns.leadCategoryIds, audience: emailCampaigns.audience }).from(emailCampaigns).where(and(eq(emailCampaigns.tenantId, tenantId), inArray(emailCampaigns.id, campaignIds))) : [];
  // Leadsparte und Lead-Kategorie je Kampagne – damit sich die gesendeten E-Mails danach trennen lassen
  const categoryRows = campaignIds.length ? await db.select({ id: leadCategories.id, name: leadCategories.name, status: leadCategories.status }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), eq(leadCategories.isTemplate, false))) : [];
  const sparteOfCampaign = (campaignId: number) => { const row = trees.find((item) => item.id === campaignId); if (!row) return null; const sparte = sparteOf(row, audienceLists((row.audience ?? null) as never)); const category = campaignCategoryFrom(categoryRows, row, { separateEnergy: true }); return { sparte: sparte.label, categoryId: category?.id ?? null, categoryName: category?.name ?? null }; };
  const templateSubjects = (campaignId: number, nodeId: string | null) => { const tree = trees.find((row) => row.id === campaignId)?.tree as { nodes?: Array<{ id: string; type: string; subject?: string; subjectB?: string | null }> } | null; const node = tree?.nodes?.find((item) => item.id === nodeId && item.type === "send"); return node ? [node.subject, node.subjectB] : []; };
  const kiOnFor = (campaignId: number) => { const row = trees.find((item) => item.id === campaignId); return row ? kiModusOf(row) !== "aus" : undefined; };
  const items = [
    ...campaignRows.map((row) => ({ id: `k${row.id}`, kind: "kampagne" as SentKind, origin: sentSourceOf({ bodySource: row.bodySource, subject: row.subject, draftSubject: row.draftSubject, draftSource: row.draftSource, templateSubjects: templateSubjects(row.campaignId, row.nodeId), kiOn: kiOnFor(row.campaignId) }) as { source: SentSource; known: boolean } | null, at: row.at, to: row.email, name: row.name ?? null, subject: row.subject ?? row.note ?? "(ohne Betreff)", preview: row.campaignName, campaignId: row.campaignId as number | null, campaignName: row.campaignName as string | null, sparte: sparteOfCampaign(row.campaignId), leadId: row.leadId as number | null, lead: leadInfo(row.leadId), status: "gesendet", sender: null as string | null, attachments: [] as Array<{ filename: string; size: number; contentType?: string }>, delivery: row.delivery ? { status: row.delivery, note: row.deliveryNote ?? null, at: row.deliveryAt ?? null } : null, tracking: trackingForSend(row.at, byRecipient.get(row.recipientId) ?? [], sendsOf(row.recipientId), { openedAt: row.openedAt, clickedAt: row.clickedAt, repliedAt: row.repliedAt, bouncedAt: row.bouncedAt }) as SentTracking | null })),
    ...singleRows.map((row) => ({ id: `e${row.id}`, kind: (row.inboxMessageId ? "antwort" : "einzel") as SentKind, origin: null as { source: SentSource; known: boolean } | null, at: row.at, to: row.to, name: leadInfo(row.leadId)?.name ?? null, subject: row.subject ?? "(ohne Betreff)", preview: (row.text ?? "").replace(/\s+/g, " ").slice(0, 160), campaignId: null as number | null, campaignName: null as string | null, sparte: null as { sparte: string; categoryId: number | null; categoryName: string | null } | null, leadId: row.leadId as number | null, lead: leadInfo(row.leadId), status: row.status as string, sender: row.senderName ?? null, delivery: null as { status: string; note: string | null; at: Date | null } | null, tracking: null as SentTracking | null, attachments: (Array.isArray(row.attachments) ? row.attachments : []) as Array<{ filename: string; size: number; contentType?: string }> })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  // Kampagnen-Auswahl: Ist schon eine Kampagne gewählt, enthalten die Zeilen nur diese – dann die Übersicht aller Kampagnen im Zeitraum extra holen
  const overview = options.campaignId ? await db.select({ campaignId: emailCampaignEvents.campaignId, name: emailCampaigns.name, at: emailCampaignEvents.createdAt })
    .from(emailCampaignEvents).innerJoin(emailCampaigns, eq(emailCampaigns.id, emailCampaignEvents.campaignId))
    .where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), ...(from ? [gte(emailCampaignEvents.createdAt, from)] : []), ...(to ? [lt(emailCampaignEvents.createdAt, to)] : [])))
    .orderBy(desc(emailCampaignEvents.createdAt)).limit(5000) : undefined;
  const result = summarizeSent(items, { ...options, from, to }, { limit, overview });
  // Kategorie-Schild je Kampagne für die Kampagnen-Auswahl („☀️♨️ Photovoltaik & Wärmepumpe · Name“)
  const tagSource = result.campaigns.length ? await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadSparte: emailCampaigns.leadSparte, leadCategoryIds: emailCampaigns.leadCategoryIds, audience: emailCampaigns.audience }).from(emailCampaigns).where(and(eq(emailCampaigns.tenantId, tenantId), inArray(emailCampaigns.id, result.campaigns.map((row) => row.id)))) : [];
  const tagCategories = tagSource.length ? await db.select({ id: leadCategories.id, name: leadCategories.name, emoji: leadCategories.emoji }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)) : [];
  const campaigns = result.campaigns.map((row) => { const source = tagSource.find((item) => item.id === row.id); return { ...row, tag: source ? campaignTag(source, tagCategories) : null }; });
  return { ...result, campaigns, capped };
}
