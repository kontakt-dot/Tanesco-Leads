/**
 * Rückmeldungen der Partner. Eingerichtet werden sie seit v383 beim Käufer (Benutzer → Käufer → Reiter „Integration“ →
 * „Rückmeldung des Käufers“); unter Einstellungen → Integrationen steht nur noch, was für alle gilt.
 *  - Aroundhome: Konten (Publisher-ID, Zugangstoken/Export-Link), Abgleich der Vorgänge, Reklamation bei Storno.
 *    Seit v408: der Partnerbereich von Aroundhome läuft auf easy Marketing – die Daten-API (…/api/<Token>/publisher/<ID>/get-orders.csv)
 *    wird aus Publisher-ID und Zugangstoken gebaut; ihr Format (criterion, Status 0–3, Trigger, Datum TT.MM.JJJJ) wird verstanden.
 *  - WattFox: Adresse je Konto (Webhook im WattFox-Partnerportal, seit v402 mit Feldern), eingehende Statusmeldungen → Transaktion,
 *    Storno → Reklamation nach Code-Zuordnung.
 *  - hlrlookup: Telefonnummern-Prüfung beim Import (Zugangsdaten, Verbindungstest).
 *  - Storno-Zuordnungsregeln je Partner (Text/Code → Reklamationsgrund, erste passende Regel gewinnt).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { claimEvents, claims, deliveryEndpoints, leadDeliveries, leadStatusEvents, leads, memberships, partnerAccounts, partnerCallbacks, partnerCancelRules, partnerTransactions, reclamationReasons, users, type PartnerAccount } from "../drizzle/schema";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./integration-secrets";
import type { Db } from "./lead-pipeline";
import { upsertDailyStats } from "./d2d";
import { upsertPartnerTransaction } from "./partner-report";
import { isDuplicateClaim } from "../shared/partner-duplicate";
import { PARTNER_PROVIDERS, aroundhomeCredentials, aroundhomeExportUrl, berlinDay, guessProvider, maskAroundhomeLink, readAroundhomeLink, readQuotaRules } from "../shared/partner-report";
import { WATTFOX_KIND, cleanCallbackParams, parseWhen, readWattfoxCallback, wattfoxStatusKind, wattfoxTxStatus, wattfoxWebhookAddress, type WattfoxCallback, type WattfoxKind } from "../shared/wattfox-webhook";
import { buildWattfoxPayout, payoutRange } from "../shared/wattfox-payout"; // v586: Auszahlung von WattFox
import { berlinStartOf } from "../shared/berlin-time"; // v586

export const SECRET_MASK = "••••••••";
type Credentials = { accessToken?: string; exportUrl?: string; apiKey?: string; apiSecret?: string };

const readCredentials = (account: Pick<PartnerAccount, "credentialsEncrypted">): Credentials => { if (!account.credentialsEncrypted) return {}; try { return JSON.parse(decryptIntegrationSecret(account.credentialsEncrypted)) as Credentials; } catch { return {}; } };
const mask = (value: string | undefined) => (value ? `${SECRET_MASK}${value.slice(-4)}` : "");

export async function listPartnerAccounts(db: Db, tenantId: number, appUrl: string) {
  const [accounts, rules, reasons] = await Promise.all([
    db.select().from(partnerAccounts).where(eq(partnerAccounts.tenantId, tenantId)).orderBy(asc(partnerAccounts.id)),
    db.select().from(partnerCancelRules).where(eq(partnerCancelRules.tenantId, tenantId)).orderBy(asc(partnerCancelRules.provider), asc(partnerCancelRules.position), asc(partnerCancelRules.id)),
    db.select({ id: reclamationReasons.id, name: reclamationReasons.name, active: reclamationReasons.active }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId)).orderBy(asc(reclamationReasons.sortOrder)),
  ]);
  const hlr = accounts.find((account) => account.provider === "hlrlookup");
  const hlrCredentials = hlr ? readCredentials(hlr) : {};
  return {
    aroundhome: accounts.filter((account) => account.provider === "aroundhome").map((account) => { const credentials = readCredentials(account); return { id: account.id, label: account.label ?? "", publisherId: account.publisherId ?? "", accessToken: mask(credentials.accessToken), exportUrl: maskAroundhomeLink(credentials.exportUrl), reclaimOnCancel: account.reclaimOnCancel, reclaimReasonId: account.reclaimReasonId, enabled: account.enabled, lastSyncAt: account.lastSyncAt, lastSyncSummary: account.lastSyncSummary }; }),
    wattfox: accounts.filter((account) => account.provider === "wattfox").map((account) => ({ id: account.id, label: account.label ?? "", trackingUrl: `${appUrl.replace(/\/+$/, "")}/api/partner/wattfox/${account.trackingToken}`, reclaimOnCancel: account.reclaimOnCancel, reclaimReasonId: account.reclaimReasonId, enabled: account.enabled, lastSyncAt: account.lastSyncAt, lastSyncSummary: account.lastSyncSummary })),
    // Weitere Plattformen (Leadnodes, Enpal, GoHighLevel): Konto mit Bezeichnung und Token – der Token erscheint nur gekürzt
    platforms: accounts.filter((account) => ["leadnodes", "enpal", "gohighlevel"].includes(account.provider)).map((account) => ({ id: account.id, provider: account.provider as "leadnodes" | "enpal" | "gohighlevel", label: account.label ?? "", token: mask(readCredentials(account).accessToken), buyerUserId: account.buyerUserId, enabled: account.enabled, lastSyncAt: account.lastSyncAt, lastSyncSummary: account.lastSyncSummary })),
    buyerOf: Object.fromEntries(accounts.map((account) => [account.id, account.buyerUserId])) as Record<number, number | null>,
    hlrlookup: { id: hlr?.id ?? null, enabled: hlr?.enabled ?? false, apiKey: mask(hlrCredentials.apiKey), apiSecret: hlrCredentials.apiSecret ? SECRET_MASK : "", lastTestAt: hlr?.lastSyncAt ?? null, lastTestSummary: hlr?.lastSyncSummary ?? null },
    cancelRules: rules.map((rule) => ({ id: rule.id, provider: rule.provider, matchOp: rule.matchOp, matchValue: rule.matchValue, reasonId: rule.reasonId })),
    reasons,
  };
}

/** Gehört der Käufer zu diesem Bereich? Sonst darf ihm kein Konto zugeordnet werden. */
async function assertBuyer(db: Db, tenantId: number, buyerUserId: number) {
  const member = (await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, buyerUserId))).limit(1))[0];
  if (!member) throw new Error("Der Käufer wurde nicht gefunden.");
}
/** Die Zeile „api“ eines Käufers (hält nur sein Kontingent). Wird für ihn eine Rückmeldung eingerichtet, wird aus ihr das Konto des Partners – das Kontingent bleibt. */
async function placeholderAccount(db: Db, tenantId: number, buyerUserId: number) {
  return (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.buyerUserId, buyerUserId), eq(partnerAccounts.provider, "api"))).orderBy(asc(partnerAccounts.id)).limit(1))[0];
}

export async function saveAroundhomeAccount(db: Db, tenantId: number, input: { id?: number; label: string; publisherId: string; accessToken: string; exportUrl: string; reclaimOnCancel: boolean; reclaimReasonId: number | null; enabled: boolean; /** seit v383: beim Käufer angelegt – das Konto gehört ihm von Anfang an */ buyerUserId?: number | null }) {
  const existing = input.id ? (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.id, input.id), eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, "aroundhome"))).limit(1))[0] : undefined;
  if (input.id && !existing) throw new Error("Aroundhome-Konto wurde nicht gefunden.");
  const previous = existing ? readCredentials(existing) : {};
  // v408: ein Feld „Zugangstoken oder Link“ genügt – ein Link der Daten-API bringt Token und Publisher-ID mit (siehe aroundhomeCredentials)
  const next = aroundhomeCredentials({ publisherId: input.publisherId, accessToken: input.accessToken, exportUrl: input.exportUrl }, previous);
  const credentials = encryptIntegrationSecret(JSON.stringify({ accessToken: next.accessToken, exportUrl: next.exportUrl }));
  const values = { tenantId, provider: "aroundhome" as const, label: input.label.trim() || "Aroundhome", publisherId: next.publisherId || null, credentialsEncrypted: credentials, reclaimOnCancel: input.reclaimOnCancel, reclaimReasonId: input.reclaimReasonId, enabled: input.enabled };
  if (existing) { await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, existing.id)); return { id: existing.id }; }
  if (input.buyerUserId) {
    await assertBuyer(db, tenantId, input.buyerUserId);
    const holder = await placeholderAccount(db, tenantId, input.buyerUserId);
    if (holder) { await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, holder.id)); return { id: holder.id }; }
  }
  const inserted = await db.insert(partnerAccounts).values({ ...values, buyerUserId: input.buyerUserId ?? null });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

export async function createWattfoxAccount(db: Db, tenantId: number, input: { label: string; reclaimOnCancel: boolean; reclaimReasonId: number | null; /** seit v383: beim Käufer erzeugt – die Adresse gehört ihm von Anfang an */ buyerUserId?: number | null }) {
  const values = { provider: "wattfox" as const, label: input.label.trim() || "WattFox", trackingToken: nanoid(32), reclaimOnCancel: input.reclaimOnCancel, reclaimReasonId: input.reclaimReasonId, enabled: true };
  if (input.buyerUserId) {
    await assertBuyer(db, tenantId, input.buyerUserId);
    // je Käufer eine Adresse: ein zweiter Klick erzeugt keine zweite
    const same = (await db.select({ id: partnerAccounts.id }).from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.buyerUserId, input.buyerUserId), eq(partnerAccounts.provider, "wattfox"))).limit(1))[0];
    if (same) return { id: same.id };
    const holder = await placeholderAccount(db, tenantId, input.buyerUserId);
    if (holder) { await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, holder.id)); return { id: holder.id }; }
  }
  const inserted = await db.insert(partnerAccounts).values({ tenantId, ...values, buyerUserId: input.buyerUserId ?? null });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

/** Konto bei einer weiteren Plattform (Leadnodes, Enpal, GoHighLevel) anlegen oder ändern. Ein leeres oder gekürztes Token-Feld lässt den gespeicherten Wert stehen. */
export async function savePlatformAccount(db: Db, tenantId: number, input: { id?: number; provider: "leadnodes" | "enpal" | "gohighlevel"; label: string; token: string; buyerUserId: number | null }) {
  const existing = input.id ? (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.id, input.id), eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, input.provider))).limit(1))[0] : undefined;
  if (input.id && !existing) throw new Error("Das Konto wurde nicht gefunden.");
  const previous = existing ? readCredentials(existing) : {}; const typed = input.token.trim();
  const accessToken = !typed || typed.startsWith(SECRET_MASK) ? previous.accessToken ?? "" : typed;
  const values = { tenantId, provider: input.provider, label: input.label.trim() || PARTNER_PROVIDERS.find((item) => item.key === input.provider)?.name || input.provider, credentialsEncrypted: accessToken ? encryptIntegrationSecret(JSON.stringify({ accessToken })) : null, buyerUserId: input.buyerUserId, enabled: true };
  if (existing) { await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, existing.id)); return { id: existing.id }; }
  if (input.buyerUserId) {
    await assertBuyer(db, tenantId, input.buyerUserId);
    const holder = await placeholderAccount(db, tenantId, input.buyerUserId);
    if (holder) { await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, holder.id)); return { id: holder.id }; }
  }
  const inserted = await db.insert(partnerAccounts).values(values);
  return { id: Number(inserted[0]?.insertId) || 0 };
}

export async function updatePartnerAccount(db: Db, tenantId: number, input: { id: number; label?: string; reclaimOnCancel?: boolean; reclaimReasonId?: number | null; enabled?: boolean; buyerUserId?: number | null }) {
  const { id, ...values } = input;
  if (values.buyerUserId) {
    // Ein Konto wird einem Käufer zugeordnet: Hält dieser schon eine Zeile „api“ (nur Kontingent), geht ihr Kontingent auf das Konto über und sie entfällt
    await assertBuyer(db, tenantId, values.buyerUserId);
    const holder = await placeholderAccount(db, tenantId, values.buyerUserId);
    if (holder && holder.id !== id) {
      const target = (await db.select({ quotaAmount: partnerAccounts.quotaAmount }).from(partnerAccounts).where(and(eq(partnerAccounts.id, id), eq(partnerAccounts.tenantId, tenantId))).limit(1))[0];
      // v407: die ganze Liste der Kontingente (mit Sparten) geht mit
      if (target && !target.quotaAmount && holder.quotaAmount) await db.update(partnerAccounts).set({ quotaAmount: holder.quotaAmount, quotaPeriod: holder.quotaPeriod, quotas: holder.quotas ?? null }).where(eq(partnerAccounts.id, id));
      if (target) await db.delete(partnerAccounts).where(eq(partnerAccounts.id, holder.id));
    }
  }
  await db.update(partnerAccounts).set(values).where(and(eq(partnerAccounts.id, id), eq(partnerAccounts.tenantId, tenantId)));
  return { success: true as const };
}

/**
 * Rückmeldung eines Käufers (seit v383, Benutzer → Käufer → Reiter „Integration“): die Konten, die zu ihm gehören, was seine Schnittstelle
 * über den Partner verrät, und Konten ohne Käufer, die sich ihm zuordnen lassen. Zugangsdaten erscheinen nur gekürzt.
 */
export async function getBuyerFeedback(db: Db, tenantId: number, membershipId: number, appUrl: string) {
  const member = (await db.select({ userId: memberships.userId, name: users.name, company: users.company }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.id, membershipId), eq(memberships.tenantId, tenantId))).limit(1))[0];
  if (!member) throw new Error("Der Benutzer gehört nicht zu diesem Lead-Bereich.");
  const [accounts, endpoints, reasons] = await Promise.all([
    db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), ne(partnerAccounts.provider, "hlrlookup"))).orderBy(asc(partnerAccounts.id)),
    db.select({ url: deliveryEndpoints.url, bodyTemplate: deliveryEndpoints.bodyTemplate }).from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))),
    db.select({ id: reclamationReasons.id, name: reclamationReasons.name, active: reclamationReasons.active }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId)).orderBy(asc(reclamationReasons.sortOrder)),
  ]);
  const base = appUrl.replace(/\/+$/, ""); const own = accounts.filter((account) => account.buyerUserId === member.userId);
  return {
    buyerUserId: member.userId, buyerName: member.company ?? member.name ?? "Käufer", hasEndpoint: endpoints.length > 0,
    /** der Partner, den die Schnittstelle verrät (Vorlage oder Adresse) – als Vorschlag */
    suggested: endpoints.map(guessProvider).find((key) => key !== "api") ?? null,
    accounts: own.filter((account) => account.provider !== "api").map((account) => { const credentials = readCredentials(account); return { id: account.id, provider: account.provider as Exclude<PartnerAccount["provider"], "hlrlookup" | "api">, label: account.label ?? "", enabled: account.enabled, reclaimOnCancel: account.reclaimOnCancel, reclaimReasonId: account.reclaimReasonId, lastSyncAt: account.lastSyncAt, lastSyncSummary: account.lastSyncSummary, quotaAmount: account.quotaAmount, quotaPeriod: account.quotaPeriod, /* v407 */ quotas: readQuotaRules(account), trackingUrl: account.provider === "wattfox" && account.trackingToken ? `${base}/api/partner/wattfox/${account.trackingToken}` : null, publisherId: account.publisherId ?? "", accessToken: mask(credentials.accessToken), exportUrl: maskAroundhomeLink(credentials.exportUrl) }; }),
    unassigned: accounts.filter((account) => !account.buyerUserId && account.provider !== "api").map((account) => ({ id: account.id, provider: account.provider as string, label: account.label ?? "" })),
    reasons,
  };
}

/** Rückmeldung eines Käufers entfernen. Hat er ein Kontingent, bleibt es: Aus dem Konto wird wieder die Zeile „api“ – ohne Zugangsdaten, ohne Adresse. */
export async function removeBuyerFeedback(db: Db, tenantId: number, id: number) {
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.id, id), eq(partnerAccounts.tenantId, tenantId))).limit(1))[0];
  if (!account || account.provider === "hlrlookup" || account.provider === "api") throw new Error("Die Rückmeldung wurde nicht gefunden.");
  if (account.buyerUserId && account.quotaAmount) {
    await db.update(partnerAccounts).set({ provider: "api", label: null, publisherId: null, credentialsEncrypted: null, trackingToken: null, reclaimOnCancel: false, reclaimReasonId: null, lastSyncAt: null, lastSyncSummary: null }).where(eq(partnerAccounts.id, account.id));
    return { success: true as const, keptQuota: true };
  }
  await db.delete(partnerAccounts).where(eq(partnerAccounts.id, account.id));
  return { success: true as const, keptQuota: false };
}

export async function deletePartnerAccount(db: Db, tenantId: number, id: number) {
  await db.delete(partnerAccounts).where(and(eq(partnerAccounts.id, id), eq(partnerAccounts.tenantId, tenantId)));
  return { success: true as const };
}

export async function saveCancelRules(db: Db, tenantId: number, provider: "aroundhome" | "wattfox", rules: Array<{ matchOp: "enthaelt" | "gleich" | "beginnt"; matchValue: string; reasonId: number }>) {
  await db.delete(partnerCancelRules).where(and(eq(partnerCancelRules.tenantId, tenantId), eq(partnerCancelRules.provider, provider)));
  const rows = rules.filter((rule) => rule.matchValue.trim() && rule.reasonId > 0).map((rule, index) => ({ tenantId, provider, matchOp: rule.matchOp, matchValue: rule.matchValue.trim(), reasonId: rule.reasonId, position: index }));
  if (rows.length) await db.insert(partnerCancelRules).values(rows);
  return { count: rows.length };
}

export async function saveHlrLookup(db: Db, tenantId: number, input: { apiKey: string; apiSecret: string; enabled: boolean }) {
  const existing = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, "hlrlookup"))).limit(1))[0];
  const previous = existing ? readCredentials(existing) : {};
  const apiKey = input.apiKey.startsWith(SECRET_MASK) ? previous.apiKey ?? "" : input.apiKey.trim();
  const apiSecret = input.apiSecret === SECRET_MASK ? previous.apiSecret ?? "" : input.apiSecret.trim();
  const values = { tenantId, provider: "hlrlookup" as const, label: "hlrlookup.com", credentialsEncrypted: encryptIntegrationSecret(JSON.stringify({ apiKey, apiSecret })), enabled: input.enabled };
  if (existing) await db.update(partnerAccounts).set(values).where(eq(partnerAccounts.id, existing.id)); else await db.insert(partnerAccounts).values(values);
  return { success: true as const };
}

/** Telefonnummern-Prüfung über hlrlookup.com (REST). Antwortformat des Anbieters kann abweichen – Ergebnis wird tolerant gelesen. */
export async function checkPhoneNumber(db: Db, tenantId: number, phone: string, fetchImpl: typeof fetch = fetch): Promise<{ checked: boolean; valid: boolean | null; network?: string | null; raw?: string }> {
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, "hlrlookup"), eq(partnerAccounts.enabled, true))).limit(1))[0];
  if (!account) return { checked: false, valid: null };
  const { apiKey, apiSecret } = readCredentials(account);
  const msisdn = phone.replace(/[^\d]/g, "").replace(/^00/, "");
  if (!apiKey || !apiSecret || msisdn.length < 8) return { checked: false, valid: null };
  try {
    const url = `https://www.hlrlookup.com/api/hlr/?apikey=${encodeURIComponent(apiKey)}&password=${encodeURIComponent(apiSecret)}&msisdn=${encodeURIComponent(msisdn)}`;
    const response = await fetchImpl(url); const text = await response.text();
    let parsed: Record<string, unknown> = {}; try { parsed = JSON.parse(text); } catch { /* Klartext */ }
    if (!response.ok || parsed.error) return { checked: true, valid: null, raw: text.slice(0, 300) };
    const status = String(parsed.status ?? parsed.result ?? parsed.hlr_status ?? "").toLowerCase();
    const valid = status ? !/invalid|unknown|absent|failed|undeliverable|not_valid|error/.test(status) : null;
    return { checked: true, valid, network: typeof parsed.network === "string" ? parsed.network : typeof parsed.original_network === "string" ? parsed.original_network : null, raw: text.slice(0, 300) };
  } catch (error) {
    return { checked: true, valid: null, raw: error instanceof Error ? error.message : "Fehler" };
  }
}

export async function testHlrLookup(db: Db, tenantId: number, fetchImpl: typeof fetch = fetch) {
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, "hlrlookup"))).limit(1))[0];
  if (!account) throw new Error("Bitte zuerst API-Schlüssel und Passwort speichern.");
  const result = await checkPhoneNumber(db, tenantId, "+49 170 0000000", fetchImpl);
  const summary = !result.checked ? "Zugangsdaten unvollständig" : result.valid === null ? `Antwort nicht verwertbar: ${result.raw ?? ""}` : `Verbindung ok (${result.valid ? "Nummer gültig" : "Nummer ungültig"}${result.network ? `, Netz ${result.network}` : ""})`;
  await db.update(partnerAccounts).set({ lastSyncAt: new Date(), lastSyncSummary: summary }).where(eq(partnerAccounts.id, account.id));
  return { ok: result.checked && result.valid !== null, summary };
}

/* ------------------------------------------------------------------ Storno → Reklamation */

async function resolveCancelReason(db: Db, tenantId: number, provider: "aroundhome" | "wattfox", reasonText: string, fallbackReasonId: number | null) {
  const rules = await db.select().from(partnerCancelRules).where(and(eq(partnerCancelRules.tenantId, tenantId), eq(partnerCancelRules.provider, provider))).orderBy(asc(partnerCancelRules.position), asc(partnerCancelRules.id));
  const needle = reasonText.toLowerCase();
  const rule = rules.find((item) => { const value = item.matchValue.toLowerCase(); return item.matchOp === "gleich" ? needle === value : item.matchOp === "beginnt" ? needle.startsWith(value) : needle.includes(value); });
  const reasonId = rule?.reasonId ?? fallbackReasonId;
  if (!reasonId) return null;
  return (await db.select().from(reclamationReasons).where(and(eq(reclamationReasons.id, reasonId), eq(reclamationReasons.tenantId, tenantId))).limit(1))[0] ?? null;
}

async function findLeadForPartner(db: Db, tenantId: number, reference: { partnerReference?: string; leadPublicId?: string; leadNumber?: number }) {
  if (reference.leadNumber && Number.isInteger(reference.leadNumber)) { const row = (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), eq(leads.id, reference.leadNumber))).limit(1))[0]; if (row) return row; }
  if (reference.leadPublicId) { const row = (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), eq(leads.publicId, reference.leadPublicId))).limit(1))[0]; if (row) return row; }
  if (reference.partnerReference) { const row = (await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), eq(leads.kind, "verkauf"), sql`JSON_UNQUOTE(JSON_EXTRACT(${leads.metadata}, '$.partnerReference')) = ${reference.partnerReference}`)).limit(1))[0]; if (row) return row; }
  return undefined;
}

/** Legt bei Storno des Partners eine Reklamation an (offen zur Prüfung), sofern noch keine besteht. */
export async function recordPartnerCancellation(db: Db, tenantId: number, account: PartnerAccount, input: { lead: typeof leads.$inferSelect; status: string; reasonText: string; payload: unknown }) {
  const existing = (await db.select({ id: claims.id, status: claims.status }).from(claims).where(and(eq(claims.tenantId, tenantId), eq(claims.leadId, input.lead.id))).orderBy(desc(claims.createdAt)).limit(1))[0];
  let claimId: number | null = null;
  if (account.reclaimOnCancel && !(existing && ["offen", "in_prüfung", "genehmigt"].includes(existing.status))) {
    const reason = await resolveCancelReason(db, tenantId, account.provider as "aroundhome" | "wattfox", input.reasonText, account.reclaimReasonId);
    const delivery = (await db.select({ unitPrice: leadDeliveries.unitPrice }).from(leadDeliveries).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.leadId, input.lead.id))).orderBy(desc(leadDeliveries.occurredAt)).limit(1))[0];
    const inserted = await db.insert(claims).values({ tenantId, leadId: input.lead.id, reason: reason?.name ?? `Partner-Storno (${account.provider})`, details: `${account.label ?? account.provider}: ${input.status}${input.reasonText ? ` – ${input.reasonText}` : ""}`, status: "offen", refundAmount: delivery?.unitPrice ?? null, dueAt: new Date(Date.now() + 7 * 24 * 3_600_000) });
    claimId = Number(inserted[0]?.insertId) || null;
    if (claimId) await db.insert(claimEvents).values({ tenantId, claimId, eventType: "erstellt", nextStatus: "offen", actorUserId: null, note: `Automatisch angelegt aus Partner-Storno (${account.label ?? account.provider}).` });
    await db.insert(leadStatusEvents).values({ tenantId, leadId: input.lead.id, previousStatus: input.lead.status, nextStatus: input.lead.status, actorUserId: null, note: `Partner-Storno (${account.label ?? account.provider}): ${input.reasonText || input.status}${reason ? ` → ${reason.name}` : ""}` });
  }
  await db.insert(partnerCallbacks).values({ tenantId, provider: account.provider as "aroundhome" | "wattfox", accountId: account.id, leadId: input.lead.id, status: input.status.slice(0, 80), reasonText: input.reasonText.slice(0, 255) || null, payload: input.payload as never, claimId });
  // v416 (Wunsch vom 01.12.): Gibt die Plattform den Lead als Dublette zurück („Dublette“, „duplicate“, „bereits bekannt“ …), steht er auf „Dublette“
  if (isDuplicateClaim(input.reasonText, input.status)) {
    const buyerName = account.label ?? (account.provider === "wattfox" ? "WattFox" : account.provider === "aroundhome" ? "Aroundhome" : account.provider);
    const { markPartnerDuplicate } = await import("./direct-delivery");
    await markPartnerDuplicate(db, { tenantId, lead: input.lead, buyerName, status: null, message: input.reasonText || input.status, actorUserId: null });
    const before = (await db.select({ status: leads.status }).from(leads).where(eq(leads.id, input.lead.id)).limit(1))[0]?.status ?? input.lead.status;
    if (before !== "dublette" && before !== "deaktiviert") {
      await db.update(leads).set({ status: "dublette" }).where(eq(leads.id, input.lead.id));
      await db.insert(leadStatusEvents).values({ tenantId, leadId: input.lead.id, previousStatus: before, nextStatus: "dublette", actorUserId: null, note: `Status jetzt „Dublette“ – ${buyerName} hat den Lead als Dublette zurückgegeben (${(input.reasonText || input.status).slice(0, 160)}).` });
      // v418: eine Zuordnung aus „Käufer zuordnen“ ist weg – der Lead liegt bei keinem Käufer mehr
      const { releaseBuyerAssignment } = await import("./lead-pipeline");
      const released = await releaseBuyerAssignment(db, tenantId, input.lead.id);
      if (released) await db.insert(leadStatusEvents).values({ tenantId, leadId: input.lead.id, previousStatus: "dublette", nextStatus: "dublette", actorUserId: null, note: `Zuordnung zu ${released} aufgehoben – der Lead liegt bei keinem Käufer.` });
    }
  }
  return { claimId };
}

const CANCEL_PATTERN = /storn|cancel|abgelehnt|rejected|declined|widerruf|zurückgezogen/i;
const QUALIFIED_PATTERN = /qualif|accept|confirm|sold|success|erfolgreich|angenommen|bestätigt|verkauft|closed|won/i;

/** Den Lead zu einem Aufruf von WattFox finden: über unsere Lead-Nummer, unsere öffentliche Nummer oder die Nummer bei WattFox (Partner-Referenz). */
async function findWattfoxLead(db: Db, tenantId: number, call: WattfoxCallback) {
  if (call.leadNumber) { const row = await findLeadForPartner(db, tenantId, { leadNumber: call.leadNumber }); if (row) return row; }
  for (const leadPublicId of call.ourLeadIds) { const row = await findLeadForPartner(db, tenantId, { leadPublicId }); if (row) return row; }
  for (const partnerReference of call.references) { const row = await findLeadForPartner(db, tenantId, { partnerReference }); if (row) return row; }
  return undefined;
}

/**
 * WattFox ruft unsere Adresse auf (Webhook aus dem Partnerportal, GET oder POST), sobald sich bei einer Bestellung etwas ändert (seit v402).
 *  - Felder: bestell_id, status, provision, zeitpunkt, grund – oder die Namen der Verbindung zu Leadfy (order, status, note, amount, ts)
 *    und ältere (lead_id, uuid …), siehe shared/wattfox-webhook.ts. Der Zeitpunkt gilt vom ersten Aufruf an (seit v403).
 *  - Der Lead wird über die Bestell-ID gefunden (= Nummer bei WattFox, steht nach der Lieferung als Partner-Referenz am Lead),
 *    über unsere Lead-Nummer oder die Sub-ID.
 *  - Jede Bestell-ID zu einem Lead von uns wird eine Transaktion. v502 (Wunsch vom 13.12.: „Es soll nur noch das getrackt werden bei Plattformen, was
 *    tatsächlich über unsere Plattform rausgeht“): Passt die Meldung zu keinem Lead von uns (z. B. aus einer anderen Software), legt die Software nichts
 *    an – keine Transaktion, keine Meldung in der Liste; nur der Stand am Konto („zuletzt gemeldet“) zieht nach. Sie antwortet trotzdem mit 200
 *    (`counted: false`), damit WattFox den Aufruf nicht als Fehler führt. Bis v501 zählte das als „Bestellungen ohne Lead bei uns“.
 *    v583: Mit Bestell-ID wird so eine Meldung ohne Lead aufgehoben (partnerCallbacks, leadId leer) – nur für die „Auszahlung von WattFox“.
 *  - Abgelehnt oder storniert → Storno; mit dem Schalter „Bei Storno automatisch reklamieren“ entsteht eine Reklamation – einmal je Storno.
 */
export async function handleWattfoxCallback(db: Db, token: string, input: Record<string, unknown>, now = new Date()) {
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.provider, "wattfox"), eq(partnerAccounts.trackingToken, token))).limit(1))[0];
  if (!account) return { status: 404, body: { error: "unknown tracking url" } };
  if (!account.enabled) return { status: 403, body: { error: "tracking disabled" } };
  const params = cleanCallbackParams(input); const call = readWattfoxCallback(params);
  const lead = await findWattfoxLead(db, account.tenantId, call);
  const shown = call.status || (call.kind === "cancelled" ? "storniert" : "Rückmeldung");
  const hint = call.order || lead ? {} : { hint: "bestell_id fehlt – in der Ziel-Konfiguration bei WattFox den Platzhalter Bestell-ID in das Feld bestell_id ziehen" };
  if (!lead) {
    // v502: nicht über uns – nichts anlegen, nur „zuletzt gemeldet“ am Konto (die Adresse ist also richtig eingetragen)
    // v583 (Antwort vom 31.12., 15:33 auf die Frage zur „Auszahlung von WattFox“: „Ja: echte Gesamtsumme ab jetzt“): die Meldung wird trotzdem aufgehoben – ohne Lead,
    // nur für die Auszahlung (Summe aller bestätigten Provisionen nach Moderationsdatum). Sonst zählt sie weiter nirgends: keine Transaktion, nicht in „Meldungen
    // von WattFox“ (die Liste zeigt nur Meldungen mit Lead), kein Lead-Log.
    if (call.order) await db.insert(partnerCallbacks).values({ tenantId: account.tenantId, provider: "wattfox", accountId: account.id, leadId: null, status: shown.slice(0, 80), reasonText: call.reason ? call.reason.slice(0, 255) : null, payload: params as never }).catch((error) => { console.error("[WattFox] Meldung ohne Lead aufheben:", error instanceof Error ? error.message : error); });
    await db.update(partnerAccounts).set({ lastSyncAt: now, lastSyncSummary: `${call.order ? `Bestell-ID ${call.order}` : "Ohne Bestell-ID"}: ${shown} – kein Lead von uns, zählt nicht`.slice(0, 500) }).where(eq(partnerAccounts.id, account.id)).catch(() => undefined);
    return { status: 200, body: { ok: true, matched: false, counted: false, lead_id: null, status: call.kind, cancelled: call.kind === "cancelled", ...hint } };
  }
  const externalId = call.order || lead.publicId;
  const saved = externalId ? await upsertPartnerTransaction(db, account.tenantId, account.id, { externalId, reference: call.order || lead.publicId || null, leadId: lead.id, status: wattfoxTxStatus(call.kind), transactionAt: call.at, keepTransactionAt: true, processedAt: call.statusAt, paidAt: call.kind === "paid" ? call.statusAt : null, paidSince: call.kind === "paid" ? now : null, commission: call.commission, partnerCategory: call.category || null, subId: call.subId || null, campaignName: call.campaign || null, cancelReason: call.reason || null, raw: params }, now).catch((error) => { console.error("[WattFox] Transaktion speichern:", error instanceof Error ? error.message : error); return null; }) : null;
  let claimId: number | null = null;
  if (call.kind === "cancelled" && (!saved || saved.newlyCancelled)) {
    // ein Storno je Bestellung: Wiederholt WattFox denselben Aufruf, entsteht keine zweite Reklamation
    claimId = (await recordPartnerCancellation(db, account.tenantId, account, { lead, status: shown, reasonText: call.reason, payload: params })).claimId;
    if (!claimId) await db.insert(leadStatusEvents).values({ tenantId: account.tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId: null, note: `WattFox-Status: ${shown}${call.reason ? ` (${call.reason})` : ""}` });
  } else {
    await db.insert(partnerCallbacks).values({ tenantId: account.tenantId, provider: "wattfox", accountId: account.id, leadId: lead.id, status: shown.slice(0, 80), reasonText: call.reason || null, payload: params as never });
    if (!saved || saved.changed) await db.insert(leadStatusEvents).values({ tenantId: account.tenantId, leadId: lead.id, previousStatus: lead.status, nextStatus: lead.status, actorUserId: null, note: `WattFox-Status: ${shown}${call.reason ? ` (${call.reason})` : ""}${call.commission ? ` · Provision ${call.commission.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : ""}` });
  }
  // Stand am Konto: Wann hat WattFox zuletzt gemeldet? (Kopf der Karte im Reiter „Plattformen“)
  const summary = `${call.order ? `Bestell-ID ${call.order}` : "Ohne Bestell-ID"}: ${shown} → ${WATTFOX_KIND[call.kind].label.toLowerCase()} (Lead ${lead.publicId})`;
  await db.update(partnerAccounts).set({ lastSyncAt: now, lastSyncSummary: summary.slice(0, 500) }).where(eq(partnerAccounts.id, account.id)).catch(() => undefined);
  return { status: 200, body: { ok: true, matched: true, counted: true, lead_id: lead.publicId, status: call.kind, cancelled: call.kind === "cancelled", ...(claimId ? { reclamation_id: claimId } : {}) } };
}

/**
 * v586 (Wunsch vom 31.12., 15:21: „den eigentlichen Betrag sehen, der WattFox uns auszahlt … Moderationszeitraum … nur die bestätigten“): „Auszahlung von WattFox“
 * auf der Karte von WattFox – alle Bestellungen, die WattFox im Zeitraum bestätigt hat und die noch bestätigt sind, mit der Summe der Provision
 * (Rechnung in shared/wattfox-payout.ts). Über Tanesco Leads: die Transaktionen des Kontos; nicht über uns: die seit v583 aufgehobenen Meldungen ohne Lead.
 * v588: Das Datum ist die letzte Meldung je Bestell-ID (wie der Moderationszeitraum im Portal) – dafür kommen alle Meldungen des Kontos mit.
 */
export async function wattfoxPayout(db: Db, tenantId: number, input: { accountId: number; from: string; to: string }) {
  const range = payoutRange(input.from, input.to);
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.id, input.accountId))).limit(1))[0];
  if (!account || account.provider !== "wattfox") throw new Error("Das WattFox-Konto wurde nicht gefunden.");
  const transactions = await db.select({ externalId: partnerTransactions.externalId, reference: partnerTransactions.reference, leadId: partnerTransactions.leadId, status: partnerTransactions.status, processedAt: partnerTransactions.processedAt, paidAt: partnerTransactions.paidAt, commission: partnerTransactions.commission }).from(partnerTransactions).where(and(eq(partnerTransactions.tenantId, tenantId), eq(partnerTransactions.accountId, account.id)));
  const leadIds = Array.from(new Set(transactions.filter((tx) => tx.status === "confirmed" && tx.leadId !== null).map((tx) => tx.leadId as number)));
  const publicIds = new Map<number, string>();
  for (let start = 0; start < leadIds.length; start += 500) { const part = leadIds.slice(start, start + 500); for (const row of await db.select({ id: leads.id, publicId: leads.publicId }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, part)))) publicIds.set(row.id, row.publicId); }
  // Meldungen ab 180 Tagen vor dem Zeitraum (ältere Meldungen einer Bestellung, die im Zeitraum bestätigt wurde, ändern nichts) – und alle danach (späteres Storno)
  const since = new Date(berlinStartOf(range.from).getTime() - 180 * 86_400_000);
  // v588: alle Meldungen des Kontos (auch zu Leads von uns) – die letzte je Bestell-ID ist das Moderationsdatum wie im Portal
  const messages = await db.select({ id: partnerCallbacks.id, receivedAt: partnerCallbacks.receivedAt, payload: partnerCallbacks.payload, leadId: partnerCallbacks.leadId }).from(partnerCallbacks).where(and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.provider, "wattfox"), eq(partnerCallbacks.accountId, account.id), gte(partnerCallbacks.receivedAt, since)));
  return buildWattfoxPayout({ ...range, transactions: transactions.map((tx) => ({ ...tx, leadPublicId: tx.leadId !== null ? publicIds.get(tx.leadId) ?? null : null })), messages });
}

/**
 * Verbindung zu WattFox für die Karte im Reiter „Plattformen“ (seit v402): Gibt es die Adresse schon, und was hat WattFox zuletzt gemeldet?
 * `accountId` < 0 = Karte eines Käufers ohne Konto (Nummer = −Käufer). Die Adresse (mit Feldern) sehen nur Inhaber und Admin.
 */
export async function wattfoxConnection(db: Db, tenantId: number, input: { accountId: number; appUrl: string; canManage: boolean; limit?: number }) {
  const found = input.accountId < 0
    ? (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.buyerUserId, -input.accountId), eq(partnerAccounts.provider, "wattfox"))).orderBy(asc(partnerAccounts.id)).limit(1))[0]
    : (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.id, input.accountId))).limit(1))[0];
  if (input.accountId > 0 && !found) throw new Error("Das Partnerkonto wurde nicht gefunden.");
  const account = found?.provider === "wattfox" ? found : undefined;
  const buyerUserId = found?.buyerUserId ?? (input.accountId < 0 ? -input.accountId : null);
  const base = input.appUrl.replace(/\/+$/, "");
  if (!account) return { accountId: null as number | null, buyerUserId, hasAddress: false, enabled: false, canManage: input.canManage, address: null as string | null, total: 0, lastAt: null as Date | null, calledAt: null as Date | null, recent: [] as WattfoxCallbackRow[] };
  // v502: nur Meldungen zu Leads von uns – ältere Meldungen ohne Lead (bis v501 gespeichert) bleiben in der Datenbank, zählen aber nicht mehr
  const ours = and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.accountId, account.id), isNotNull(partnerCallbacks.leadId));
  const [totals, rows] = await Promise.all([
    db.select({ total: sql<number>`COUNT(*)`, lastAt: sql<Date | string | null>`MAX(${partnerCallbacks.receivedAt})` }).from(partnerCallbacks).where(ours),
    db.select({ id: partnerCallbacks.id, receivedAt: partnerCallbacks.receivedAt, status: partnerCallbacks.status, reasonText: partnerCallbacks.reasonText, payload: partnerCallbacks.payload, leadId: partnerCallbacks.leadId, claimId: partnerCallbacks.claimId, publicId: leads.publicId, firstName: leads.firstName, lastName: leads.lastName, company: leads.company })
      .from(partnerCallbacks).leftJoin(leads, eq(leads.id, partnerCallbacks.leadId)).where(ours).orderBy(desc(partnerCallbacks.receivedAt), desc(partnerCallbacks.id)).limit(Math.min(100, Math.max(1, input.limit ?? 25))),
  ]);
  const sum = totals[0]; const lastAt = sum?.lastAt ? new Date(sum.lastAt) : null;
  return {
    accountId: account.id as number | null, buyerUserId, hasAddress: Boolean(account.trackingToken), enabled: account.enabled, canManage: input.canManage,
    address: input.canManage && account.trackingToken ? wattfoxWebhookAddress(`${base}/api/partner/wattfox/${account.trackingToken}`) : null,
    total: Number(sum?.total ?? 0), lastAt: lastAt && !Number.isNaN(lastAt.getTime()) ? lastAt : null,
    /** v502: wann WattFox zuletzt irgendetwas gemeldet hat – auch zu Bestellungen ohne Lead von uns (die zählen nicht); zeigt, dass die Adresse stimmt */
    calledAt: account.lastSyncAt ?? null,
    recent: rows.map((row): WattfoxCallbackRow => { const payload = row.payload && typeof row.payload === "object" ? (row.payload as Record<string, unknown>) : {}; const call = readWattfoxCallback(payload); const status = call.status || row.status || ""; return { id: row.id, at: row.receivedAt, order: call.order || null, status, kind: call.kind !== "unknown" ? call.kind : wattfoxStatusKind(row.status ?? ""), commission: call.commission, reason: call.reason || row.reasonText || null, leadPublicId: row.publicId ?? null, leadName: row.publicId ? [row.firstName, row.lastName].filter(Boolean).join(" ") || row.company || null : null, claimId: row.claimId ?? null }; }),
  };
}
/** `leadName` (seit v406): der Name des Leads, damit man in der Liste sofort sieht, um wen es geht. */
export type WattfoxCallbackRow = { id: number; at: Date; order: string | null; status: string; kind: WattfoxKind; commission: number | null; reason: string | null; leadPublicId: string | null; leadName: string | null; claimId: number | null };

/** Aroundhome-Abgleich: Vorgänge vom Export-Link laden (JSON oder CSV), Stornos zuordnen, Reklamationen anlegen. */
export async function syncAroundhomeAccount(db: Db, tenantId: number, id: number, fetchImpl: typeof fetch = fetch) {
  const account = (await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.id, id), eq(partnerAccounts.tenantId, tenantId), eq(partnerAccounts.provider, "aroundhome"))).limit(1))[0];
  if (!account) throw new Error("Aroundhome-Konto wurde nicht gefunden.");
  const { accessToken, exportUrl } = readCredentials(account);
  // v408: Link der Daten-API (easy Marketing) aus Publisher-ID und Zugangstoken – oder der hinterlegte Export-Link
  const url = aroundhomeExportUrl({ exportUrl, publisherId: account.publisherId, accessToken });
  if (!url) throw new Error("Für dieses Konto fehlen Publisher-ID und Zugangstoken – oder der Link aus der Daten-API von Aroundhome.");
  const headers: Record<string, string> = { accept: "application/json, text/csv;q=0.9, */*;q=0.8" };
  if (accessToken && !readAroundhomeLink(url)) headers.authorization = `Bearer ${accessToken}`; // bei der Daten-API steckt der Token schon im Link
  const response = await fetchImpl(url, { headers });
  const text = await response.text();
  const failed = async (summary: string) => { await db.update(partnerAccounts).set({ lastSyncAt: new Date(), lastSyncSummary: summary }).where(eq(partnerAccounts.id, account.id)); throw new Error(summary); };
  if (!response.ok) await failed(`Abruf fehlgeschlagen (HTTP ${response.status})`);
  // eine Anmeldeseite statt einer Liste: Zugangstoken oder Publisher-ID stimmen nicht
  if (/^\s*(<!doctype|<html|<\?xml|<)/i.test(text)) await failed("Aroundhome schickt eine Webseite statt der Liste – Zugangstoken oder Publisher-ID prüfen (Portal → „Daten-API“).");
  const rows = parseTransactions(text);
  let matched = 0; let cancelled = 0; let claimsCreated = 0;
  let stored = 0; let bySubId = 0;
  for (const row of rows) {
    const direct = await findLeadForPartner(db, tenantId, { partnerReference: row.reference, leadPublicId: row.leadPublicId });
    // v583 (Frage vom 31.12., 15:28: „Around synchronisiert auch noch nicht – was tun, damit es jetzt funktioniert?“): Die Nummer eines Vorgangs schickt Aroundhome
    // verschlüsselt (criterion) – sie passt zu keinem Lead. Wir schicken aber bei jedem Lead unsere Lead-Nummer als Sub-ID mit (Vorlage Aroundhome: subid = {{lead_id}}),
    // also jetzt auch darüber zuordnen. Bis v582 blieb so jeder Vorgang ohne Lead – und wurde seit v502 gar nicht gespeichert („0,00 € · noch nichts validiert“).
    const viaSubId = direct ? undefined : await findLeadBySubId(db, tenantId, row.subId);
    const lead = direct ?? viaSubId;
    if (viaSubId) bySubId += 1;
    // Statistik „Integrationen“: Transaktion speichern oder aktualisieren – v502: nur zu Leads von uns (bis v501 auch ohne Lead: „Direkt bei Aroundhome eingeliefert“)
    // v583: über die Sub-ID gefunden → ein fester Schlüssel aus Sub-ID, Zeitpunkt und Sparte (die verschlüsselte Nummer muss nicht bei jedem Abruf gleich sein)
    const externalId = direct ? row.reference || row.leadPublicId : viaSubId ? aroundhomeSubIdKey(row) : "";
    if (externalId && lead) { const saved = await upsertPartnerTransaction(db, tenantId, account.id, { externalId, reference: row.leadPublicId || row.reference, leadId: lead?.id ?? null, status: transactionStatus(row), transactionAt: toDate(row.date), processedAt: toDate(row.processedAt), paidAt: toDate(row.paidAt), commission: row.commission, campaignId: row.campaignId, campaignName: row.campaignName, partnerCategory: row.category, subId: row.subId, cancelReason: row.reason, raw: row.raw }); if (saved.changed) stored += 1; }
    if (!lead) continue; matched += 1;
    if (!CANCEL_PATTERN.test(row.status)) continue; cancelled += 1;
    const alreadyLogged = (await db.select({ id: partnerCallbacks.id }).from(partnerCallbacks).where(and(eq(partnerCallbacks.tenantId, tenantId), eq(partnerCallbacks.provider, "aroundhome"), eq(partnerCallbacks.leadId, lead.id))).limit(1))[0];
    if (alreadyLogged) continue;
    const result = await recordPartnerCancellation(db, tenantId, account, { lead, status: row.status, reasonText: row.reason, payload: row.raw });
    if (result.claimId) claimsCreated += 1;
  }
  // Haustür-Erfassung: Abgleich je Sub-ID und Tag (Aroundhome liefert keine Kontaktdaten)
  // v408: der Tag nach deutscher Zeit; „ausgezahlt“ zählt wie „bestätigt“ als qualifiziert
  const daily = rows.filter((row) => row.subId).map((row) => { const day = berlinDay(row.date ? new Date(row.date) : new Date()); const kind = transactionStatus(row); const status = kind === "cancelled" ? "cancelled" as const : kind === "confirmed" ? "qualified" as const : "open" as const; return { subId: row.subId.slice(0, 64), day, status }; });
  const dailyResult = daily.length ? await upsertDailyStats(db, tenantId, account.id, daily) : { days: 0 };
  const summary = `${rows.length} Vorgänge gelesen, ${matched} zugeordnet${bySubId ? ` (${bySubId} über die Sub-ID)` : ""}, ${stored} neu oder geändert, ${cancelled} storniert, ${claimsCreated} Reklamationen angelegt${dailyResult.days ? `, ${dailyResult.days} Sub-ID-Tage abgeglichen` : ""}`;
  await db.update(partnerAccounts).set({ lastSyncAt: new Date(), lastSyncSummary: summary }).where(eq(partnerAccounts.id, account.id));
  return { rows: rows.length, matched, cancelled, claimsCreated, dailyDays: dailyResult.days, summary };
}

/**
 * v583: Lead über die Sub-ID eines Vorgangs von Aroundhome – das ist unsere Lead-Nummer, die wir beim Senden mitschicken (Vorlage Aroundhome: subid = {{lead_id}}).
 * Sub-IDs von Testleads („TEST-…“) und der Haustür-Erfassung passen zu keinem Lead und bleiben, wie sie sind.
 */
async function findLeadBySubId(db: Db, tenantId: number, subId: string) {
  const value = String(subId ?? "").trim();
  if (!value || value.length > 16 || /^test-/i.test(value)) return undefined;
  return findLeadForPartner(db, tenantId, { leadPublicId: value });
}
/** v583: fester Schlüssel eines über die Sub-ID zugeordneten Vorgangs – Sub-ID, Zeitpunkt und Sparte (höchstens 160 Zeichen). */
export const aroundhomeSubIdKey = (row: { subId: string; date: string; category: string }) => `sub:${String(row.subId).trim()}|${row.date}|${row.category}`.slice(0, 160);

/** Automatischer Abgleich: alle eingeschalteten Aroundhome-Konten mit Export-Link – ein Fehler bei einem Konto hält die anderen nicht auf. */
export async function syncAllAroundhomeAccounts(db: Db, fetchImpl: typeof fetch = fetch): Promise<{ accounts: number; failed: number }> {
  const rows = await db.select().from(partnerAccounts).where(and(eq(partnerAccounts.provider, "aroundhome"), eq(partnerAccounts.enabled, true)));
  let accounts = 0; let failed = 0;
  for (const account of rows) { if (!aroundhomeExportUrl({ ...readCredentials(account), publisherId: account.publisherId })) continue; accounts += 1; await syncAroundhomeAccount(db, account.tenantId, account.id, fetchImpl).catch((error) => { failed += 1; console.error(`[Aroundhome] Abgleich Konto ${account.id}:`, error instanceof Error ? error.message : error); }); }
  return { accounts, failed };
}

type Transaction = { reference: string; leadPublicId: string; status: string; reason: string; subId: string; date: string; processedAt: string; paidAt: string; commission: number | null; campaignId: string; campaignName: string; category: string; raw: unknown };
const PAID_PATTERN = /paid|ausgezahlt|payout|bezahlt/i;
const toDate = (value: string): Date | null => { if (!value) return null; const parsed = new Date(/^\d{9,11}$/.test(value) ? Number(value) * 1000 : value); return Number.isNaN(parsed.getTime()) ? null : parsed; };
/** Status des Partners → offen, anerkannt (bestätigt oder ausgezahlt) oder storniert. */
export const transactionStatus = (row: Pick<Transaction, "status" | "paidAt">): "open" | "confirmed" | "cancelled" => (CANCEL_PATTERN.test(row.status) ? "cancelled" : QUALIFIED_PATTERN.test(row.status) || PAID_PATTERN.test(row.status) || Boolean(row.paidAt) ? "confirmed" : "open");

const pick = (row: Record<string, unknown>, keys: string[]) => { for (const key of keys) { const hit = Object.keys(row).find((item) => item.toLowerCase() === key.toLowerCase()); if (hit && row[hit] !== undefined && row[hit] !== null && row[hit] !== "") return String(row[hit]); } return ""; };
/** v408: Status der Daten-API von easy Marketing (Aroundhome) – 0 offen, 1 bestätigt, 2 storniert, 3 ausgezahlt. */
export const EASY_STATUS: Record<string, string> = { "0": "offen", "1": "bestätigt", "2": "storniert", "3": "ausgezahlt" };
/** v408: Zeitpunkte einheitlich (deutsche Zeit, auch TT.MM.JJJJ und „0000-00-00“ = leer) – als ISO-Text, leer wenn keiner. */
const when = (value: string) => { const at = parseWhen(value); return at ? at.toISOString() : ""; };
/** v408: eine CSV-Zeile mit Anführungszeichen („a;"b;c";d“) richtig teilen. */
function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = []; let cell = ""; let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) { if (char === '"' && line[index + 1] === '"') { cell += '"'; index += 1; } else if (char === '"') quoted = false; else cell += char; }
    else if (char === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (char === delimiter) { cells.push(cell.trim()); cell = ""; }
    else cell += char;
  }
  cells.push(cell.trim()); return cells;
}

/**
 * Liest JSON (Array oder { data: [...] }) oder CSV mit Kopfzeile; Spaltennamen werden tolerant erkannt.
 * Seit v408 auch die Daten-API von easy Marketing (Aroundhome): criterion (Nummer), trackingtime, processingdate, payoutdate, subid,
 * status 0–3, reason_of_cancellation, provision, campaign_title, trigger_title (die Sparte bei Aroundhome, z. B. „alarmanlagen“).
 */
export function parseTransactions(text: string): Transaction[] {
  let records: Record<string, unknown>[] = [];
  const body = text.replace(/^\uFEFF/, "");
  try { const parsed = JSON.parse(body); const list = Array.isArray(parsed) ? parsed : Array.isArray((parsed as { data?: unknown[] }).data) ? (parsed as { data: unknown[] }).data : Array.isArray((parsed as { transactions?: unknown[] }).transactions) ? (parsed as { transactions: unknown[] }).transactions : []; records = list.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object"); }
  catch {
    const lines = body.split(/\r?\n/).filter((line) => line.trim()); if (lines.length < 2) return [];
    const delimiter = lines[0].includes(";") ? ";" : lines[0].includes("\t") ? "\t" : ","; const header = splitCsvLine(lines[0], delimiter);
    records = lines.slice(1).map((line) => { const cells = splitCsvLine(line, delimiter); return Object.fromEntries(header.map((key, index) => [key, cells[index] ?? ""])); });
  }
  return records.map((row) => {
    const easy = Object.keys(row).some((key) => /^(criterion|trigger_id|trackingtime)$/i.test(key)); // Daten-API von easy Marketing
    const rawStatus = pick(row, ["status", "state", "transaction_status"]); const status = easy && EASY_STATUS[rawStatus.trim()] ? EASY_STATUS[rawStatus.trim()] : rawStatus;
    const category = pick(row, ["category", "product", "kategorie", "sparte", "product_category", "vertical", "trigger_title"]);
    return { reference: pick(row, ["uuid", "inquiry_id", "inquiryId", "vorgangsnummer", "transaction_id", "criterion", "id"]), leadPublicId: pick(row, ["lead_id", "external_id", "publisher_lead_id", "reference", "external_reference"]), status, reason: pick(row, ["cancellation_reason", "cancel_reason", "storno_grund", "reason", "reason_text", "stornogrund", "reason_of_cancellation"]), subId: pick(row, ["sub_id", "subid", "sub-id", "publisher_sub_id", "subId", "channel", "tracking_id"]), date: when(pick(row, ["created_at", "createdAt", "date", "created", "timestamp", "datum", "transaction_date", "trackingtime"])),
      processedAt: when(pick(row, ["processed_at", "processedAt", "confirmed_at", "cancelled_at", "canceled_at", "updated_at", "bearbeitet_am", "status_date", "processingdate"])), paidAt: when(pick(row, ["paid_at", "paidAt", "payout_date", "payout_at", "ausgezahlt_am", "paid_date", "payoutdate"])),
      commission: (() => { const value = pick(row, ["commission", "provision", "amount", "payout", "commission_amount", "publisher_commission"]); if (!value) return null; const number = Number(value.replace(/[^\d.,-]/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".")); return Number.isFinite(number) ? number : null; })(),
      campaignId: pick(row, ["campaign_id", "campaignId", "kampagnen_nr", "program_id"]), campaignName: pick(row, ["campaign_name", "campaign", "campaignName", "kampagne", "program_name", "campaign_title"]), category: category ? category.charAt(0).toLocaleUpperCase("de-DE") + category.slice(1) : "", raw: row };
  });
}
