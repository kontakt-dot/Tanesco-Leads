/**
 * Rechnungen (Version 393): Übersicht mit Kennzahlen, Entwurf bearbeiten, festschreiben (fortlaufende Nummer), PDF, Versand per E-Mail,
 * Zahlungen, Mahnungen, Storno mit Stornorechnung, Abrechnungslauf aus den Lieferungen und die Anbindung an lexoffice.
 * Gerechnet wird in shared/invoices.ts – hier liegt nur, was die Datenbank, die Post und lexoffice betrifft.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import { deliveryStops, invoiceEvents, invoiceItems, invoicePayments, invoices, leadCategories, leadDeliveries, leads, memberOperationalSettings, memberships, orderOperationalConfigs, shopOrders, tenantSettings, users } from "../drizzle/schema";
import { SAVED_SECRET } from "../shared/credentials";
import { buildInvoicePdf, invoiceFileName } from "../shared/invoice-pdf";
import { berlinMidnight, berlinParts, billingLines, dueDateOf, wholeSecond, dunningText, DUNNING_LABEL, euro, formatDate, formatInvoiceNumber, invoiceEmailHtml, invoiceState, invoiceTotals, isDraftNumber, lexofficeContactPayload, lexofficeInvoiceLink, lexofficeVoucherPayload, MAX_DUNNING, missingIssuerFields, missingRecipientFields, money, monthLabel, nextInvoiceSequence, normalizeProfile, periodLabel, round2, statusFromLexoffice, suggestTaxMode, type BillableDelivery, type InvoiceItemInput, type InvoiceProfile, type TaxMode } from "../shared/invoices";
import { deliverMail } from "./email-onboarding";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./integration-secrets";
import type { Db } from "./lead-pipeline";
import { createLexofficeContact, createLexofficeVoucher, findLexofficeContact, getLexofficeFile, getLexofficePayments, getLexofficeProfile, LexofficeError } from "./lexoffice";

type InvoiceRow = typeof invoices.$inferSelect;
type SettingsRow = typeof tenantSettings.$inferSelect;
const PREPAID: Record<string, string> = { vorkasse: "Guthaben", karte_pro_lead: "Karte", sepa_pro_lead: "SEPA-Lastschrift" };
const shortId = (id: number) => `#${String(id).padStart(6, "0")}`;
const fail = (message: string): never => { throw new Error(message); };
/** Doppelte Nummer? Drizzle legt den MySQL-Fehler (ER_DUP_ENTRY) als Ursache unter seinen eigenen. */
export const isDuplicateKeyError = (error: unknown) => { const seen = new Set<unknown>(); let current: unknown = error; while (current && typeof current === "object" && !seen.has(current)) { seen.add(current); const item = current as { message?: unknown; code?: unknown; cause?: unknown }; if (item.code === "ER_DUP_ENTRY" || /duplicate entry|unique constraint/i.test(String(item.message ?? ""))) return true; current = item.cause; } return false; };

/* ---------- Einstellungen ---------- */

export async function settingsRow(db: Db, tenantId: number): Promise<SettingsRow> {
  const found = (await db.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0];
  if (found) return found;
  await db.insert(tenantSettings).values({ tenantId });
  return (await db.select().from(tenantSettings).where(eq(tenantSettings.tenantId, tenantId)).limit(1))[0]!;
}
export const profileOf = (row: SettingsRow): InvoiceProfile => normalizeProfile(row.invoiceProfile, { email: row.supportEmail ?? "", website: row.websiteUrl ?? "", company: row.senderName ?? "" });
const lexofficeKeyOf = (row: SettingsRow) => { if (!row.lexofficeApiKey) return null; try { return decryptIntegrationSecret(row.lexofficeApiKey); } catch { return null; } };
/** Stand der lexoffice-Verbindung für den Browser – ohne Schlüssel. */
export const lexofficeStatusOf = (row: SettingsRow) => ({ connected: Boolean(row.lexofficeApiKey), keySaved: row.lexofficeApiKey ? SAVED_SECRET : "", company: row.lexofficeCompany ?? null, connectedAt: row.lexofficeConnectedAt ?? null, autoSync: row.lexofficeAutoSync, finalize: row.lexofficeFinalize, lastSyncAt: row.lexofficeLastSyncAt ?? null, lastError: row.lexofficeLastError ?? null });

export async function getInvoiceSettings(db: Db, tenantId: number) {
  const row = await settingsRow(db, tenantId); const profile = profileOf(row);
  const numbers = (await db.select({ invoiceNumber: invoices.invoiceNumber }).from(invoices).where(eq(invoices.tenantId, tenantId))).map((item) => item.invoiceNumber);
  const now = new Date(); const next = nextInvoiceSequence(numbers, row.invoicePrefix, now, profile.numberFormat, profile.nextNumber);
  return { profile, prefix: row.invoicePrefix, vatRate: Number(row.vatRate), nextNumber: formatInvoiceNumber(row.invoicePrefix, now, next, profile.numberFormat), missing: missingIssuerFields(profile), lexoffice: lexofficeStatusOf(row) };
}
export async function saveInvoiceSettings(db: Db, tenantId: number, input: { profile: Partial<InvoiceProfile>; prefix: string; vatRate: number }) {
  const row = await settingsRow(db, tenantId); const profile = normalizeProfile({ ...profileOf(row), ...input.profile });
  const prefix = input.prefix.trim(); if (!prefix || prefix.length > 24 || !/^[A-Za-z0-9\-_/]+$/.test(prefix)) fail("Das Kürzel darf nur Buchstaben, Ziffern, - _ / enthalten (höchstens 24 Zeichen).");
  if (!Number.isFinite(input.vatRate) || input.vatRate < 0 || input.vatRate > 100) fail("Der Steuersatz liegt zwischen 0 und 100 %.");
  if (profile.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(profile.iban)) fail("Die IBAN sieht nicht richtig aus.");
  await db.update(tenantSettings).set({ invoiceProfile: profile, invoicePrefix: prefix, vatRate: input.vatRate.toFixed(2) }).where(eq(tenantSettings.tenantId, tenantId));
  return getInvoiceSettings(db, tenantId);
}

/** Schlüssel speichern (vorher prüfen), Optionen ändern oder trennen. SAVED_SECRET heißt: gespeicherten Schlüssel behalten. */
export async function saveLexofficeSettings(db: Db, tenantId: number, input: { apiKey?: string | null; autoSync?: boolean; finalize?: boolean }) {
  const row = await settingsRow(db, tenantId);
  if (input.apiKey === null) { await db.update(tenantSettings).set({ lexofficeApiKey: null, lexofficeCompany: null, lexofficeConnectedAt: null, lexofficeLastError: null, lexofficeAutoSync: false }).where(eq(tenantSettings.tenantId, tenantId)); return lexofficeStatusOf(await settingsRow(db, tenantId)); }
  const values: Partial<SettingsRow> = {};
  const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (key && key !== SAVED_SECRET) {
    if (key.length < 20 || /\s/.test(key)) fail("Das sieht nicht nach einem lexoffice-Schlüssel aus. Bitte den ganzen Schlüssel einfügen.");
    const profile = await getLexofficeProfile(key); // prüft den Schlüssel, bevor er gespeichert wird
    Object.assign(values, { lexofficeApiKey: encryptIntegrationSecret(key), lexofficeCompany: (profile.companyName ?? "").slice(0, 160) || "lexoffice", lexofficeConnectedAt: new Date(), lexofficeLastError: null });
  } else if (!row.lexofficeApiKey && (input.autoSync || key === SAVED_SECRET)) fail("Bitte zuerst den Schlüssel aus lexoffice eintragen.");
  if (typeof input.autoSync === "boolean") values.lexofficeAutoSync = input.autoSync;
  if (typeof input.finalize === "boolean") values.lexofficeFinalize = input.finalize;
  if (Object.keys(values).length) await db.update(tenantSettings).set(values).where(eq(tenantSettings.tenantId, tenantId));
  return lexofficeStatusOf(await settingsRow(db, tenantId));
}
export async function testLexoffice(db: Db, tenantId: number) {
  const row = await settingsRow(db, tenantId); const key = lexofficeKeyOf(row); if (!key) fail("Noch kein lexoffice-Schlüssel hinterlegt.");
  try { const profile = await getLexofficeProfile(key!); await db.update(tenantSettings).set({ lexofficeCompany: (profile.companyName ?? "").slice(0, 160) || "lexoffice", lexofficeLastError: null }).where(eq(tenantSettings.tenantId, tenantId)); return { ok: true as const, company: profile.companyName ?? null, smallBusiness: Boolean(profile.smallBusiness), taxType: profile.taxType ?? null }; }
  catch (error) { const message = error instanceof Error ? error.message : "lexoffice ist nicht erreichbar."; await db.update(tenantSettings).set({ lexofficeLastError: message.slice(0, 500) }).where(eq(tenantSettings.tenantId, tenantId)); throw new Error(message); }
}

/* ---------- Übersicht ---------- */

const noteEvent = (db: Db, tenantId: number, invoiceId: number, kind: string, title: string, actorUserId?: number | null) => db.insert(invoiceEvents).values({ tenantId, invoiceId, kind, title: title.slice(0, 240), actorUserId: actorUserId ?? null });
export type InvoiceListRow = ReturnType<typeof listRow>;
function listRow(row: InvoiceRow, now: Date) {
  const state = invoiceState(row, now);
  return { id: row.id, invoiceNumber: row.invoiceNumber, draft: row.status === "entwurf", kind: row.kind, membershipId: row.membershipId, recipientName: row.recipientName, recipientCompany: row.recipientCompany, recipientEmail: row.recipientEmail, invoiceDate: row.invoiceDate, dueAt: row.dueAt, createdAt: row.createdAt, periodStart: row.periodStart, periodEnd: row.periodEnd, netAmount: money(row.netAmount), taxAmount: money(row.taxAmount), amount: money(row.amount), paidAmount: money(row.paidAmount), status: state.status, open: state.open, daysOverdue: state.daysOverdue, dueInDays: state.dueInDays, dunningLevel: row.dunningLevel, source: row.source, sentAt: row.sentAt, lexofficeId: row.lexofficeId, lexofficeNumber: row.lexofficeNumber, lexofficeError: row.lexofficeError, relatedInvoiceId: row.relatedInvoiceId };
}
export async function invoiceOverview(db: Db, tenantId: number, now = new Date()) {
  const rows = await db.select().from(invoices).where(eq(invoices.tenantId, tenantId)).orderBy(desc(invoices.createdAt)).limit(1000);
  const list = rows.map((row) => listRow(row, now)).sort((a, b) => new Date(b.invoiceDate ?? b.createdAt).getTime() - new Date(a.invoiceDate ?? a.createdAt).getTime() || b.id - a.id);
  const today = berlinParts(now); const monthStart = berlinMidnight(today.year, today.month, 1); // Monat und Jahr in deutscher Zeit
  const payments = await db.select({ amount: invoicePayments.amount, paidAt: invoicePayments.paidAt }).from(invoicePayments).where(eq(invoicePayments.tenantId, tenantId));
  const live = list.filter((row) => row.kind === "rechnung" && !row.draft && row.status !== "storniert");
  const sum = (items: typeof list, pick: (row: (typeof list)[number]) => number) => round2(items.reduce((total, row) => total + pick(row), 0));
  const open = live.filter((row) => row.open > 0); const overdue = live.filter((row) => row.status === "überfällig");
  const settings = await settingsRow(db, tenantId);
  return {
    invoices: list,
    kpis: { openSum: sum(open, (row) => row.open), openCount: open.length, overdueSum: sum(overdue, (row) => row.open), overdueCount: overdue.length, paidThisMonth: round2(payments.filter((payment) => new Date(payment.paidAt) >= monthStart).reduce((total, payment) => total + money(payment.amount), 0)), draftCount: list.filter((row) => row.draft).length, revenueYear: sum(live.filter((row) => berlinParts(new Date(row.invoiceDate ?? row.createdAt)).year === today.year), (row) => row.netAmount) },
    lexoffice: lexofficeStatusOf(settings),
  };
}

async function invoiceOf(db: Db, tenantId: number, id: number) {
  return (await db.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.tenantId, tenantId))).limit(1))[0] ?? fail("Rechnung nicht gefunden.");
}
const itemsOf = (db: Db, invoiceId: number) => db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId)).orderBy(asc(invoiceItems.position), asc(invoiceItems.id));
const itemInput = (item: typeof invoiceItems.$inferSelect): InvoiceItemInput & { lineNet: number } => ({ kind: item.kind, title: item.title, description: item.description, quantity: Number(item.quantity), unitName: item.unitName, unitPrice: money(item.unitPrice), categoryId: item.categoryId, lineNet: money(item.lineNet) });

export async function invoiceDetail(db: Db, tenantId: number, id: number, now = new Date()) {
  const row = await invoiceOf(db, tenantId, id);
  const [items, payments, events, settings] = await Promise.all([itemsOf(db, id), db.select().from(invoicePayments).where(eq(invoicePayments.invoiceId, id)).orderBy(desc(invoicePayments.paidAt)), db.select().from(invoiceEvents).where(eq(invoiceEvents.invoiceId, id)).orderBy(desc(invoiceEvents.createdAt), desc(invoiceEvents.id)), settingsRow(db, tenantId)]);
  const related = await db.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, kind: invoices.kind }).from(invoices).where(and(eq(invoices.tenantId, tenantId), or(eq(invoices.relatedInvoiceId, id), row.relatedInvoiceId ? eq(invoices.id, row.relatedInvoiceId) : eq(invoices.id, -1))!));
  return {
    invoice: { ...listRow(row, now), recipientStreet: row.recipientStreet, recipientPostalCode: row.recipientPostalCode, recipientCity: row.recipientCity, recipientCountry: row.recipientCountry, recipientVatId: row.recipientVatId, taxRate: Number(row.taxRate), taxMode: row.taxMode as TaxMode, paymentTermsDays: row.paymentTermsDays, intro: row.intro, remark: row.remark, finalizedAt: row.finalizedAt, cancelledAt: row.cancelledAt, paidAt: row.paidAt, lastDunningAt: row.lastDunningAt, lexofficeStatus: row.lexofficeStatus, lexofficeSyncedAt: row.lexofficeSyncedAt, lexofficeUrl: row.lexofficeId ? lexofficeInvoiceLink(row.lexofficeId, row.kind) : null, customerNumber: row.membershipId ? shortId(row.membershipId) : null },
    items: items.map(itemInput), payments: payments.map((payment) => ({ id: payment.id, amount: money(payment.amount), paidAt: payment.paidAt, method: payment.method, note: payment.note, source: payment.source })),
    events: events.map((event) => ({ id: event.id, kind: event.kind, title: event.title, createdAt: event.createdAt })), related, profile: profileOf(settings), lexoffice: lexofficeStatusOf(settings),
  };
}

/* ---------- Kunde → Rechnungsangaben ---------- */

export async function customerBillingInfo(db: Db, tenantId: number, membershipId: number) {
  const found = (await db.select({ membership: memberships, user: users, settings: memberOperationalSettings }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).leftJoin(memberOperationalSettings, eq(memberOperationalSettings.membershipId, memberships.id)).where(and(eq(memberships.id, membershipId), eq(memberships.tenantId, tenantId))).limit(1))[0] ?? fail("Kunde nicht gefunden.");
  const tenant = await settingsRow(db, tenantId); const profile = profileOf(tenant);
  const country = (found.user.billingCountry || "DE").toUpperCase();
  return {
    membershipId, recipientName: found.user.name ?? found.user.email ?? "Kunde", recipientCompany: found.user.company ?? null, recipientStreet: found.user.billingStreet ?? null, recipientPostalCode: found.user.billingPostalCode ?? null, recipientCity: found.user.billingCity ?? null, recipientCountry: country,
    recipientEmail: (found.settings?.notifyInvoices && found.settings.notifyInvoicesEmail) || found.user.email || null, recipientVatId: found.user.billingVatId ?? null,
    taxRate: found.settings?.taxRatePercent !== null && found.settings?.taxRatePercent !== undefined ? Number(found.settings.taxRatePercent) : Number(tenant.vatRate),
    taxMode: suggestTaxMode({ country, vatId: found.user.billingVatId, smallBusiness: profile.smallBusiness }), paymentTermsDays: found.settings?.paymentTermsDays ?? profile.paymentTermsDays, paymentMode: found.settings?.paymentMode ?? "standard", lexofficeContactId: found.settings?.lexofficeContactId ?? null,
  };
}

/* ---------- Entwurf ---------- */

export type DraftInput = {
  id?: number; membershipId?: number | null; recipientName: string; recipientCompany?: string | null; recipientStreet?: string | null; recipientPostalCode?: string | null; recipientCity?: string | null; recipientCountry?: string | null; recipientEmail?: string | null; recipientVatId?: string | null;
  periodStart?: Date | null; periodEnd?: Date | null; taxRate: number; taxMode: TaxMode; paymentTermsDays: number; intro?: string | null; remark?: string | null; items: InvoiceItemInput[]; source?: "manuell" | "abrechnungslauf" | "shop";
  /** Eintrag im Verlauf beim Anlegen (sonst der Standard je Quelle) */ eventTitle?: string;
};
const clip = (value: string | null | undefined, max: number) => { const text = String(value ?? "").trim(); return text ? text.slice(0, max) : null; };
function checkDraft(input: DraftInput) {
  if (!input.recipientName.trim()) fail("Bitte einen Empfänger angeben.");
  const items = input.items.filter((item) => item.title.trim());
  if (!items.length) fail("Bitte mindestens eine Position eintragen.");
  if (items.length > 300) fail("Eine Rechnung hat höchstens 300 Positionen.");
  if (input.periodStart && input.periodEnd && input.periodStart > input.periodEnd) fail("Der Leistungszeitraum endet vor seinem Beginn.");
  for (const item of items) if (item.kind !== "text" && (!Number.isFinite(Number(item.quantity)) || !Number.isFinite(Number(item.unitPrice)))) fail(`Bitte Menge und Preis bei „${item.title}“ prüfen.`);
  return items;
}
async function writeItems(db: Db, tenantId: number, invoiceId: number, items: InvoiceItemInput[]) {
  await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, invoiceId));
  if (!items.length) return;
  await db.insert(invoiceItems).values(items.map((item, index) => { const quantity = item.kind === "text" ? 0 : Number(item.quantity) || 0; const unitPrice = item.kind === "text" ? 0 : money(item.unitPrice); return { tenantId, invoiceId, position: index + 1, kind: item.kind ?? (unitPrice < 0 ? "gutschrift" : "leistung"), title: item.title.trim().slice(0, 200), description: clip(item.description, 500), quantity: quantity.toFixed(3), unitName: clip(item.unitName, 32), unitPrice: unitPrice.toFixed(2), lineNet: round2(quantity * unitPrice).toFixed(2), categoryId: item.categoryId ?? null }; }));
}
export async function saveInvoiceDraft(db: Db, tenantId: number, actorUserId: number | null, input: DraftInput) {
  const items = checkDraft(input); const totals = invoiceTotals(items, input.taxRate, input.taxMode);
  const values = { membershipId: input.membershipId ?? null, recipientName: input.recipientName.trim().slice(0, 160), recipientCompany: clip(input.recipientCompany, 160), recipientStreet: clip(input.recipientStreet, 200), recipientPostalCode: clip(input.recipientPostalCode, 16), recipientCity: clip(input.recipientCity, 120), recipientCountry: (clip(input.recipientCountry, 2) ?? "DE").toUpperCase(), recipientEmail: clip(input.recipientEmail, 320), recipientVatId: clip(input.recipientVatId, 32)?.replace(/\s+/g, "").toUpperCase() ?? null, periodStart: wholeSecond(input.periodStart), periodEnd: wholeSecond(input.periodEnd), /* v397: ganze Sekunden – sonst rundet die Datenbank das Ende auf den nächsten Tag */ taxRate: Math.max(0, Math.min(100, input.taxRate)).toFixed(2), taxMode: input.taxMode, paymentTermsDays: Math.max(0, Math.min(365, Math.round(input.paymentTermsDays))), intro: clip(input.intro, 2000), remark: clip(input.remark, 2000), netAmount: totals.net.toFixed(2), taxAmount: totals.tax.toFixed(2), amount: totals.gross.toFixed(2) };
  if (input.id) {
    const current = await invoiceOf(db, tenantId, input.id); if (current.status !== "entwurf") fail("Festgeschriebene Rechnungen lassen sich nicht mehr ändern – storniere sie und lege eine neue an.");
    await db.update(invoices).set(values).where(eq(invoices.id, input.id)); await writeItems(db, tenantId, input.id, items);
    return { id: input.id };
  }
  const inserted = await db.insert(invoices).values({ tenantId, invoiceNumber: `ENTWURF-${nanoid(10).toUpperCase()}`, status: "entwurf", kind: "rechnung", source: input.source ?? "manuell", ...values });
  const id = Number(inserted[0]?.insertId) || fail("Die Rechnung konnte nicht angelegt werden.");
  await writeItems(db, tenantId, id, items);
  await noteEvent(db, tenantId, id, "angelegt", input.eventTitle ?? (input.source === "abrechnungslauf" ? "Entwurf aus dem Abrechnungslauf angelegt" : input.source === "shop" ? "Aus dem Lead-Shop angelegt" : "Entwurf angelegt"), actorUserId);
  return { id };
}
async function unlinkDeliveries(db: Db, tenantId: number, invoiceId: number) {
  await db.update(leadDeliveries).set({ invoiceId: null }).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.invoiceId, invoiceId)));
  await db.update(leadDeliveries).set({ creditInvoiceId: null }).where(and(eq(leadDeliveries.tenantId, tenantId), eq(leadDeliveries.creditInvoiceId, invoiceId)));
}
export async function deleteInvoiceDraft(db: Db, tenantId: number, id: number) {
  const row = await invoiceOf(db, tenantId, id); if (row.status !== "entwurf") fail("Nur Entwürfe lassen sich löschen. Festgeschriebene Rechnungen werden storniert.");
  await unlinkDeliveries(db, tenantId, id);
  await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, id)); await db.delete(invoiceEvents).where(eq(invoiceEvents.invoiceId, id)); await db.delete(invoicePayments).where(eq(invoicePayments.invoiceId, id));
  await db.delete(invoices).where(eq(invoices.id, id));
  return { success: true };
}

/* ---------- Festschreiben ---------- */

async function assignNumber(db: Db, tenantId: number, invoiceId: number, date: Date, extra: Partial<InvoiceRow>) {
  const settings = await settingsRow(db, tenantId); const profile = profileOf(settings);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    // jedes Mal neu lesen: Hat ein anderer Vorgang die Nummer gerade vergeben, ist sie jetzt dabei – so entsteht keine Lücke
    const numbers = (await db.select({ invoiceNumber: invoices.invoiceNumber }).from(invoices).where(eq(invoices.tenantId, tenantId))).map((item) => item.invoiceNumber);
    const number = formatInvoiceNumber(settings.invoicePrefix, date, nextInvoiceSequence(numbers, settings.invoicePrefix, date, profile.numberFormat, profile.nextNumber), profile.numberFormat);
    try { await db.update(invoices).set({ ...extra, invoiceNumber: number }).where(eq(invoices.id, invoiceId)); return number; }
    catch (error) { if (!isDuplicateKeyError(error)) throw error; await new Promise((resolve) => setTimeout(resolve, 15 + Math.floor(Math.random() * 60))); } // gleichzeitig vergeben: kurz warten, neu lesen
  }
  return fail("Die Rechnungsnummer konnte nicht vergeben werden. Bitte noch einmal versuchen.");
}
export async function finalizeInvoice(db: Db, tenantId: number, actorUserId: number | null, id: number, now = new Date()) {
  const row = await invoiceOf(db, tenantId, id); if (row.status !== "entwurf") fail("Diese Rechnung ist schon festgeschrieben.");
  const items = (await itemsOf(db, id)).filter((item) => item.kind !== "text");
  if (!items.length) fail("Die Rechnung hat keine Position.");
  if (money(row.amount) <= 0) fail("Der Rechnungsbetrag muss größer als 0 € sein.");
  const settings = await settingsRow(db, tenantId); const profile = profileOf(settings);
  const missing = missingIssuerFields(profile); if (missing.length) fail(`Vor dem Festschreiben fehlen deine Angaben als Rechnungssteller: ${missing.join(", ")}${missing.at(-1)?.endsWith(".") ? "" : "."} Du ergänzt sie unter Rechnungen → Einstellungen.`);
  const recipientMissing = money(row.amount) > 250 ? missingRecipientFields(row) : row.recipientName.trim() ? [] : ["Name des Empfängers"];
  if (recipientMissing.length) fail(`Es fehlt noch: ${recipientMissing.join(", ")}.`);
  const number = await assignNumber(db, tenantId, id, now, { status: "offen", invoiceDate: now, dueAt: dueDateOf(now, row.paymentTermsDays), finalizedAt: now });
  await noteEvent(db, tenantId, id, "festgeschrieben", `Festgeschrieben als ${number} – fällig am ${formatDate(dueDateOf(now, row.paymentTermsDays))}`, actorUserId);
  // Shop-Paket mit Guthaben (v396): beim Buchen abgebucht – die Rechnung ist damit bezahlt
  if (row.source === "shop") {
    const shop = (await db.select({ paymentMethod: shopOrders.paymentMethod }).from(shopOrders).where(and(eq(shopOrders.tenantId, tenantId), eq(shopOrders.invoiceId, id))).limit(1))[0];
    if (shop?.paymentMethod === "guthaben") await addPayment(db, tenantId, actorUserId, { invoiceId: id, amount: money(row.amount), paidAt: now, method: "Guthaben", note: "beim Buchen im Shop abgebucht", source: "guthaben" });
  }
  // Kunden mit Guthaben, Karte oder SEPA je Lead haben bei der Lieferung schon gezahlt
  if (row.membershipId && row.source === "abrechnungslauf") {
    const mode = (await db.select({ paymentMode: memberOperationalSettings.paymentMode }).from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, row.membershipId)).limit(1))[0]?.paymentMode;
    if (mode && PREPAID[mode]) await addPayment(db, tenantId, actorUserId, { invoiceId: id, amount: money(row.amount), paidAt: now, method: PREPAID[mode], note: "bei Lieferung bezahlt", source: "guthaben" });
  }
  let lexoffice: { ok: boolean; message?: string } | null = null;
  if (settings.lexofficeAutoSync && settings.lexofficeApiKey) { try { await pushInvoiceToLexoffice(db, tenantId, actorUserId, id); lexoffice = { ok: true }; } catch (error) { lexoffice = { ok: false, message: error instanceof Error ? error.message : "lexoffice-Fehler" }; } }
  return { invoiceNumber: number, lexoffice };
}

/* ---------- Zahlungen ---------- */

export async function addPayment(db: Db, tenantId: number, actorUserId: number | null, input: { invoiceId: number; amount: number; paidAt: Date; method: string; note?: string | null; source: "manuell" | "lexoffice" | "guthaben" }) {
  const row = await invoiceOf(db, tenantId, input.invoiceId);
  if (row.status === "entwurf" || row.status === "storniert" || row.kind !== "rechnung") fail("Zahlungen gibt es nur bei festgeschriebenen Rechnungen.");
  const amount = round2(input.amount); if (!(amount > 0)) fail("Bitte einen Betrag größer als 0 € eingeben.");
  const open = round2(money(row.amount) - money(row.paidAmount)); if (amount > open + 0.005) fail(`Offen sind nur noch ${euro(open)}.`);
  await db.insert(invoicePayments).values({ tenantId, invoiceId: row.id, amount: amount.toFixed(2), paidAt: input.paidAt, method: input.method.slice(0, 40) || "Überweisung", note: clip(input.note, 200), source: input.source });
  const paid = round2(money(row.paidAmount) + amount); const complete = paid >= money(row.amount) - 0.004;
  await db.update(invoices).set({ paidAmount: paid.toFixed(2), status: complete ? "bezahlt" : "teilbezahlt", paidAt: complete ? input.paidAt : null }).where(eq(invoices.id, row.id));
  await noteEvent(db, tenantId, row.id, complete ? "bezahlt" : "zahlung", complete ? `${euro(amount)} eingegangen (${input.method}) – vollständig bezahlt` : `${euro(amount)} eingegangen (${input.method}) – offen noch ${euro(round2(money(row.amount) - paid))}`, actorUserId);
  return { paid, complete };
}
export const recordInvoicePayment = (db: Db, tenantId: number, actorUserId: number | null, input: { invoiceId: number; amount: number; paidAt: Date; method: string; note?: string | null }) => addPayment(db, tenantId, actorUserId, { ...input, source: "manuell" });
export async function deleteInvoicePayment(db: Db, tenantId: number, actorUserId: number | null, paymentId: number) {
  const payment = (await db.select().from(invoicePayments).where(and(eq(invoicePayments.id, paymentId), eq(invoicePayments.tenantId, tenantId))).limit(1))[0] ?? fail("Zahlung nicht gefunden.");
  const row = await invoiceOf(db, tenantId, payment.invoiceId); if (row.status === "storniert") fail("Die Rechnung ist storniert.");
  await db.delete(invoicePayments).where(eq(invoicePayments.id, paymentId));
  const paid = round2(Math.max(0, money(row.paidAmount) - money(payment.amount)));
  await db.update(invoices).set({ paidAmount: paid.toFixed(2), status: paid > 0 ? "teilbezahlt" : "offen", paidAt: null }).where(eq(invoices.id, row.id));
  await noteEvent(db, tenantId, row.id, "zahlung", `Zahlung über ${euro(payment.amount)} entfernt`, actorUserId);
  return { success: true };
}

/* ---------- Storno ---------- */

export async function cancelInvoice(db: Db, tenantId: number, actorUserId: number | null, id: number, reason?: string | null, now = new Date()) {
  const row = await invoiceOf(db, tenantId, id);
  if (row.status === "entwurf") { await deleteInvoiceDraft(db, tenantId, id); return { deleted: true as const, stornoId: null, stornoNumber: null, lexoffice: null }; }
  if (row.status === "storniert") fail("Diese Rechnung ist schon storniert.");
  if (row.kind !== "rechnung") fail("Eine Stornorechnung lässt sich nicht stornieren.");
  const items = await itemsOf(db, id);
  const inserted = await db.insert(invoices).values({ tenantId, invoiceNumber: `ENTWURF-${nanoid(10).toUpperCase()}`, status: "offen", kind: "storno", source: row.source, membershipId: row.membershipId, recipientName: row.recipientName, recipientCompany: row.recipientCompany, recipientStreet: row.recipientStreet, recipientPostalCode: row.recipientPostalCode, recipientCity: row.recipientCity, recipientCountry: row.recipientCountry, recipientEmail: row.recipientEmail, recipientVatId: row.recipientVatId, periodStart: row.periodStart, periodEnd: row.periodEnd, taxRate: row.taxRate, taxMode: row.taxMode, paymentTermsDays: 0, intro: `Hiermit stornieren wir die Rechnung ${row.invoiceNumber} vom ${formatDate(row.invoiceDate)}.`, remark: clip(reason ? `Grund: ${reason}` : null, 2000), netAmount: (-money(row.netAmount)).toFixed(2), taxAmount: (-money(row.taxAmount)).toFixed(2), amount: (-money(row.amount)).toFixed(2), relatedInvoiceId: row.id });
  const stornoId = Number(inserted[0]?.insertId) || fail("Die Stornorechnung konnte nicht angelegt werden.");
  await writeItems(db, tenantId, stornoId, items.map((item) => ({ ...itemInput(item), unitPrice: -money(item.unitPrice) })));
  const stornoNumber = await assignNumber(db, tenantId, stornoId, now, { invoiceDate: now, finalizedAt: now, dueAt: null });
  await db.update(invoices).set({ status: "storniert", cancelledAt: now }).where(eq(invoices.id, row.id));
  await unlinkDeliveries(db, tenantId, row.id); // die Leads lassen sich neu abrechnen
  await noteEvent(db, tenantId, row.id, "storniert", `Storniert mit ${stornoNumber}${reason ? ` – ${reason}` : ""}${money(row.paidAmount) > 0 ? ` · bereits gezahlt: ${euro(row.paidAmount)} (erstatten oder verrechnen)` : ""}`, actorUserId);
  await noteEvent(db, tenantId, stornoId, "angelegt", `Stornorechnung zu ${row.invoiceNumber}`, actorUserId);
  let lexoffice: { ok: boolean; message?: string } | null = null;
  if (row.lexofficeId) { try { await pushInvoiceToLexoffice(db, tenantId, actorUserId, stornoId); lexoffice = { ok: true }; } catch (error) { lexoffice = { ok: false, message: error instanceof Error ? error.message : "lexoffice-Fehler" }; } }
  return { deleted: false as const, stornoId, stornoNumber, lexoffice };
}

/* ---------- PDF und Versand ---------- */

export async function invoicePdf(db: Db, tenantId: number, id: number) {
  const detail = await invoiceDetail(db, tenantId, id);
  const related = detail.related.find((item) => item.id === detail.invoice.relatedInvoiceId);
  const pdf = buildInvoicePdf({ invoice: { ...detail.invoice, status: detail.invoice.draft ? "entwurf" : detail.invoice.status, relatedNumber: related?.invoiceNumber ?? null }, items: detail.items, profile: detail.profile });
  return { base64: Buffer.from(pdf.output("arraybuffer")).toString("base64"), fileName: invoiceFileName({ invoiceNumber: detail.invoice.invoiceNumber, kind: detail.invoice.kind, status: detail.invoice.draft ? "entwurf" : detail.invoice.status }) };
}
async function mailInvoice(db: Db, tenantId: number, id: number, to: string, subject: string, paragraphs: string[]) {
  const detail = await invoiceDetail(db, tenantId, id); const pdf = await invoicePdf(db, tenantId, id);
  const html = invoiceEmailHtml({ company: detail.profile.company, paragraphs, number: detail.invoice.invoiceNumber, amount: euro(detail.invoice.kind === "rechnung" ? detail.invoice.open || detail.invoice.amount : detail.invoice.amount), due: detail.invoice.dueAt ? formatDate(detail.invoice.dueAt) : null, footer: [detail.profile.company, [detail.profile.street, [detail.profile.postalCode, detail.profile.city].filter(Boolean).join(" ")].filter(Boolean).join(", "), detail.profile.email].filter(Boolean).join(" · ") });
  return deliverMail({ to, subject, html, attachments: [{ filename: pdf.fileName, content: pdf.base64, contentType: "application/pdf", encoding: "base64" }] }, { db, tenantId });
}
const validEmail = (value: string | null | undefined) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "").trim());
export async function sendInvoiceEmail(db: Db, tenantId: number, actorUserId: number | null, input: { id: number; to?: string | null; message?: string | null }, now = new Date()) {
  const row = await invoiceOf(db, tenantId, input.id); if (row.status === "entwurf") fail("Bitte die Rechnung zuerst festschreiben.");
  const to = (input.to ?? row.recipientEmail ?? "").trim(); if (!validEmail(to)) fail("Bitte eine gültige E-Mail-Adresse für den Versand angeben.");
  const profile = profileOf(await settingsRow(db, tenantId));
  const paragraphs = row.kind === "storno" ? [`anbei erhalten Sie die Stornorechnung ${row.invoiceNumber}.`, input.message ?? ""] : [`anbei erhalten Sie unsere Rechnung ${row.invoiceNumber} vom ${formatDate(row.invoiceDate)} über ${euro(row.amount)}.`, row.dueAt ? `Bitte überweisen Sie den Betrag bis zum ${formatDate(row.dueAt)}.` : "", input.message ?? ""];
  const outcome = await mailInvoice(db, tenantId, row.id, to, `${row.kind === "storno" ? "Stornorechnung" : "Rechnung"} ${row.invoiceNumber}${profile.company ? ` von ${profile.company}` : ""}`, paragraphs.filter(Boolean));
  if (outcome.ok) { await db.update(invoices).set({ sentAt: now, recipientEmail: to }).where(eq(invoices.id, row.id)); await noteEvent(db, tenantId, row.id, "versendet", `${outcome.status === "simuliert" ? "Versand simuliert (kein E-Mail-Versand eingerichtet)" : "Per E-Mail gesendet"} an ${to}`, actorUserId); }
  else await noteEvent(db, tenantId, row.id, "versand_fehler", `Versand an ${to} fehlgeschlagen: ${outcome.note ?? "unbekannter Fehler"}`, actorUserId);
  return { ok: outcome.ok, status: outcome.status, note: outcome.note ?? null };
}
export async function remindInvoice(db: Db, tenantId: number, actorUserId: number | null, input: { id: number; to?: string | null }, now = new Date()) {
  const row = await invoiceOf(db, tenantId, input.id); const state = invoiceState(row, now);
  if (row.kind !== "rechnung" || !["offen", "teilbezahlt", "überfällig"].includes(state.status)) fail("Mahnen lässt sich nur eine offene Rechnung.");
  if (row.dunningLevel >= MAX_DUNNING) fail("Die letzte Mahnstufe ist erreicht.");
  const to = (input.to ?? row.recipientEmail ?? "").trim(); if (!validEmail(to)) fail("Bitte eine gültige E-Mail-Adresse angeben.");
  const level = row.dunningLevel + 1; const profile = profileOf(await settingsRow(db, tenantId));
  const outcome = await mailInvoice(db, tenantId, row.id, to, `${DUNNING_LABEL[level]}: Rechnung ${row.invoiceNumber}${profile.company ? ` – ${profile.company}` : ""}`, [dunningText(level, { nummer: row.invoiceNumber, faellig: formatDate(row.dueAt), betrag: euro(state.open), firma: profile.company })]);
  if (!outcome.ok) { await noteEvent(db, tenantId, row.id, "versand_fehler", `${DUNNING_LABEL[level]} an ${to} fehlgeschlagen: ${outcome.note ?? "unbekannter Fehler"}`, actorUserId); return { ok: false, level: row.dunningLevel, note: outcome.note ?? null }; }
  await db.update(invoices).set({ dunningLevel: level, lastDunningAt: now }).where(eq(invoices.id, row.id));
  await noteEvent(db, tenantId, row.id, "gemahnt", `${DUNNING_LABEL[level]} ${outcome.status === "simuliert" ? "(Versand simuliert)" : "gesendet"} an ${to}`, actorUserId);
  return { ok: true, level, note: outcome.note ?? null };
}

/* ---------- Abrechnungslauf ---------- */

/**
 * Bestellungen aus dem Shop, die der Abrechnungslauf nicht abrechnet: Pakete (beim Buchen bezahlt, v396) und Buchungen „Je Lead“ mit
 * wöchentlichem oder 14-tägigem Rhythmus – die rechnet die Software selbst ab (v397, server/shop.ts). „Je Lead“ monatlich bleibt im Lauf.
 */
async function selfBilledShopOrderIds(db: Db, tenantId: number): Promise<Set<number>> {
  const rows = await db.select({ orderId: shopOrders.orderId }).from(shopOrders).where(and(eq(shopOrders.tenantId, tenantId), isNotNull(shopOrders.orderId), or(eq(shopOrders.paymentModel, "prepaid"), and(eq(shopOrders.paymentModel, "per_lead"), inArray(shopOrders.billingInterval, ["weekly", "biweekly"])))));
  return new Set(rows.map((row) => row.orderId).filter((value): value is number => Boolean(value)));
}
/** Lieferungen bestimmter Bestellungen in der Form des Abrechnungslaufs (für die Abrechnung im Rhythmus, v397). */
export async function orderDeliveries(db: Db, tenantId: number, orderIds: number[]): Promise<BillableDelivery[]> {
  if (!orderIds.length) return [];
  const rows = await db.select({ id: leadDeliveries.id, leadId: leadDeliveries.leadId, result: leadDeliveries.result, unitPrice: leadDeliveries.unitPrice, occurredAt: leadDeliveries.occurredAt, invoiceId: leadDeliveries.invoiceId, creditInvoiceId: leadDeliveries.creditInvoiceId, categoryId: leads.categoryId, categoryName: leadCategories.name }).from(leadDeliveries).innerJoin(leads, eq(leads.id, leadDeliveries.leadId)).leftJoin(leadCategories, eq(leadCategories.id, leads.categoryId)).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.orderId, orderIds)));
  return rows.map((row) => ({ ...row, categoryName: row.categoryName ?? "Leads" }));
}
/** Lieferungen an eine Rechnung hängen – nur solche, die noch an keiner hängen. Gibt zurück, wie viele es waren. */
export async function linkDeliveries(db: Db, tenantId: number, invoiceId: number, billIds: number[], creditIds: number[]) {
  const affected = (result: unknown) => Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);
  const billed = billIds.length ? affected(await db.update(leadDeliveries).set({ invoiceId }).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.id, billIds), isNull(leadDeliveries.invoiceId)))) : 0;
  const credited = creditIds.length ? affected(await db.update(leadDeliveries).set({ creditInvoiceId: invoiceId }).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.id, creditIds), isNull(leadDeliveries.creditInvoiceId)))) : 0;
  return { billed, credited };
}
async function buyerDeliveries(db: Db, tenantId: number, user: { id: number; name: string | null; company: string | null }): Promise<BillableDelivery[]> {
  const fields = { id: leadDeliveries.id, leadId: leadDeliveries.leadId, orderId: leadDeliveries.orderId, result: leadDeliveries.result, unitPrice: leadDeliveries.unitPrice, occurredAt: leadDeliveries.occurredAt, invoiceId: leadDeliveries.invoiceId, creditInvoiceId: leadDeliveries.creditInvoiceId, categoryId: leads.categoryId, categoryName: leadCategories.name };
  const buyerName = user.company ?? user.name ?? "Käufer";
  const [viaOrder, viaStop, direct] = await Promise.all([
    db.select(fields).from(leadDeliveries).innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId)).leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).innerJoin(leads, eq(leads.id, leadDeliveries.leadId)).leftJoin(leadCategories, eq(leadCategories.id, leads.categoryId)).where(and(eq(leadDeliveries.tenantId, tenantId), eq(orderOperationalConfigs.buyerUserId, user.id), or(isNull(deliveryStops.buyerUserId), eq(deliveryStops.buyerUserId, user.id)))),
    db.select(fields).from(leadDeliveries).innerJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId)).innerJoin(leads, eq(leads.id, leadDeliveries.leadId)).leftJoin(leadCategories, eq(leadCategories.id, leads.categoryId)).where(and(eq(leadDeliveries.tenantId, tenantId), eq(deliveryStops.buyerUserId, user.id))),
    db.select(fields).from(leadDeliveries).innerJoin(leads, eq(leads.id, leadDeliveries.leadId)).leftJoin(leadCategories, eq(leadCategories.id, leads.categoryId)).where(and(eq(leadDeliveries.tenantId, tenantId), isNull(leadDeliveries.orderId), isNull(leadDeliveries.stopId), eq(leadDeliveries.buyerName, buyerName))),
  ]);
  const prepaid = await selfBilledShopOrderIds(db, tenantId); const seen = new Set<number>();
  return [...viaOrder, ...viaStop, ...direct].filter((row) => { if (seen.has(row.id) || (row.orderId && prepaid.has(row.orderId))) return false; seen.add(row.id); return true; }).map(({ orderId: _orderId, ...row }) => ({ ...row, categoryName: row.categoryName ?? "Leads" }));
}
export async function billingPreview(db: Db, tenantId: number, period: { start: Date; end: Date }) {
  const buyers = await db.select({ membership: memberships, user: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.tenantId, tenantId), eq(memberships.partnerType, "käufer")));
  const rows = [];
  for (const { membership, user } of buyers) {
    if (membership.role === "inhaber") continue;
    const lines = billingLines(await buyerDeliveries(db, tenantId, user), period);
    if (!lines.items.length) continue;
    const info = await customerBillingInfo(db, tenantId, membership.id); const totals = invoiceTotals(lines.items, info.taxRate, info.taxMode);
    rows.push({ membershipId: membership.id, name: user.company || user.name || user.email || "Kunde", person: user.name, email: info.recipientEmail, paymentMode: info.paymentMode, prepaid: Boolean(PREPAID[info.paymentMode]), leads: lines.leads, credits: lines.credits, net: totals.net, tax: totals.tax, gross: totals.gross, taxMode: info.taxMode, items: lines.items, hasAddress: missingRecipientFields(info).length === 0, inactive: membership.status !== "aktiv" });
  }
  rows.sort((a, b) => b.net - a.net);
  return { period: { start: period.start, end: period.end, label: periodLabel(period.start, period.end), month: monthLabel(period.start) }, rows, total: { net: round2(rows.reduce((sum, row) => sum + row.net, 0)), gross: round2(rows.reduce((sum, row) => sum + row.gross, 0)), leads: rows.reduce((sum, row) => sum + row.leads, 0) } };
}
export async function runBilling(db: Db, tenantId: number, actorUserId: number | null, input: { start: Date; end: Date; membershipIds: number[] }) {
  if (!input.membershipIds.length) fail("Bitte mindestens einen Kunden auswählen.");
  const settings = await settingsRow(db, tenantId); const profile = profileOf(settings);
  const created: number[] = [];
  for (const membershipId of Array.from(new Set(input.membershipIds))) {
    const membership = (await db.select({ membership: memberships, user: users }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(memberships.id, membershipId), eq(memberships.tenantId, tenantId))).limit(1))[0];
    if (!membership || membership.membership.partnerType !== "käufer") continue;
    const lines = billingLines(await buyerDeliveries(db, tenantId, membership.user), input);
    if (!lines.items.length) continue;
    const info = await customerBillingInfo(db, tenantId, membershipId);
    const prepaidNote = PREPAID[info.paymentMode] ? `Die Leads wurden bereits bei der Lieferung bezahlt (${PREPAID[info.paymentMode]}).` : null;
    const draft = await saveInvoiceDraft(db, tenantId, actorUserId, { ...info, periodStart: input.start, periodEnd: input.end, intro: profile.intro, remark: prepaidNote, items: lines.items, source: "abrechnungslauf" });
    if (lines.billIds.length) await db.update(leadDeliveries).set({ invoiceId: draft.id }).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.id, lines.billIds), isNull(leadDeliveries.invoiceId)));
    if (lines.creditIds.length) await db.update(leadDeliveries).set({ creditInvoiceId: draft.id }).where(and(eq(leadDeliveries.tenantId, tenantId), inArray(leadDeliveries.id, lines.creditIds), isNull(leadDeliveries.creditInvoiceId)));
    created.push(draft.id);
  }
  return { created: created.length, ids: created };
}

/* ---------- Kundenbereich ---------- */

export async function customerInvoices(db: Db, tenantId: number, membershipId: number, now = new Date()) {
  const rows = await db.select().from(invoices).where(and(eq(invoices.tenantId, tenantId), eq(invoices.membershipId, membershipId))).orderBy(desc(invoices.invoiceDate), desc(invoices.id));
  return rows.filter((row) => row.status !== "entwurf").map((row) => listRow(row, now));
}
export async function customerInvoicePdf(db: Db, tenantId: number, membershipId: number, id: number) {
  const row = await invoiceOf(db, tenantId, id); if (row.membershipId !== membershipId || row.status === "entwurf") fail("Rechnung nicht gefunden.");
  return invoicePdf(db, tenantId, id);
}

/* ---------- lexoffice ---------- */

async function lexofficeContactFor(db: Db, tenantId: number, key: string, row: InvoiceRow) {
  if (row.membershipId) {
    const stored = (await db.select({ id: memberOperationalSettings.id, contactId: memberOperationalSettings.lexofficeContactId }).from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, row.membershipId)).limit(1))[0];
    if (stored?.contactId) return stored.contactId;
    const contactId = (await findLexofficeContact(key, { email: row.recipientEmail, name: row.recipientCompany || row.recipientName })) ?? await createLexofficeContact(key, lexofficeContactPayload({ name: row.recipientName, company: row.recipientCompany, email: row.recipientEmail, street: row.recipientStreet, postalCode: row.recipientPostalCode, city: row.recipientCity, country: row.recipientCountry, vatId: row.recipientVatId }));
    if (stored) await db.update(memberOperationalSettings).set({ lexofficeContactId: contactId }).where(eq(memberOperationalSettings.id, stored.id));
    else await db.insert(memberOperationalSettings).values({ tenantId, membershipId: row.membershipId, lexofficeContactId: contactId });
    return contactId;
  }
  if (row.taxMode === "standard") return null; // einmalige Anschrift genügt
  return (await findLexofficeContact(key, { email: row.recipientEmail, name: row.recipientCompany || row.recipientName })) ?? await createLexofficeContact(key, lexofficeContactPayload({ name: row.recipientName, company: row.recipientCompany, email: row.recipientEmail, street: row.recipientStreet, postalCode: row.recipientPostalCode, city: row.recipientCity, country: row.recipientCountry, vatId: row.recipientVatId }));
}
export async function pushInvoiceToLexoffice(db: Db, tenantId: number, actorUserId: number | null, id: number) {
  const row = await invoiceOf(db, tenantId, id);
  if (row.status === "entwurf") fail("Bitte die Rechnung zuerst festschreiben.");
  if (row.lexofficeId) fail("Diese Rechnung ist schon in lexoffice.");
  const settings = await settingsRow(db, tenantId); const key = lexofficeKeyOf(settings) ?? fail("lexoffice ist nicht verbunden. Den Schlüssel trägst du unter Rechnungen → Einstellungen ein.");
  let preceding: string | null = null;
  if (row.kind === "storno") { const original = row.relatedInvoiceId ? await invoiceOf(db, tenantId, row.relatedInvoiceId) : null; if (!original?.lexofficeId) fail("Die stornierte Rechnung ist nicht in lexoffice – dort wird keine Stornorechnung gebraucht."); preceding = original!.lexofficeId; }
  try {
    const contactId = await lexofficeContactFor(db, tenantId, key, row);
    const items = (await itemsOf(db, id)).map(itemInput);
    const payload = lexofficeVoucherPayload({ ...row, invoiceDate: row.invoiceDate ?? new Date(), taxRate: Number(row.taxRate), taxMode: row.taxMode as TaxMode }, items, contactId);
    const voucher = await createLexofficeVoucher(key, row.kind === "rechnung" ? "invoice" : "credit-note", payload, { finalize: settings.lexofficeFinalize, precedingId: preceding });
    await db.update(invoices).set({ lexofficeId: voucher.id, lexofficeNumber: voucher.voucherNumber ?? null, lexofficeStatus: voucher.voucherStatus ?? null, lexofficeSyncedAt: new Date(), lexofficeError: null }).where(eq(invoices.id, id));
    await noteEvent(db, tenantId, id, "lexoffice", `An lexoffice übertragen${voucher.voucherNumber ? ` – dort Beleg ${voucher.voucherNumber}` : settings.lexofficeFinalize ? "" : " (als Entwurf)"}`, actorUserId);
    return { lexofficeId: voucher.id, lexofficeNumber: voucher.voucherNumber ?? null, status: voucher.voucherStatus ?? null, url: lexofficeInvoiceLink(voucher.id, row.kind) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "lexoffice-Fehler";
    await db.update(invoices).set({ lexofficeError: message.slice(0, 500) }).where(eq(invoices.id, id));
    await noteEvent(db, tenantId, id, "lexoffice_fehler", `Übertragung an lexoffice fehlgeschlagen: ${message}`, actorUserId);
    throw new Error(message);
  }
}
/** Zahlstand aus lexoffice holen: bezahlt → Zahlung eintragen, storniert → als storniert markieren. */
export async function syncInvoiceFromLexoffice(db: Db, tenantId: number, id: number, key?: string | null) {
  const row = await invoiceOf(db, tenantId, id); if (!row.lexofficeId) fail("Diese Rechnung ist nicht in lexoffice.");
  const apiKey = key ?? lexofficeKeyOf(await settingsRow(db, tenantId)) ?? fail("lexoffice ist nicht verbunden.");
  const payment = await getLexofficePayments(apiKey, row.lexofficeId!);
  const target = statusFromLexoffice(payment); const state = invoiceState(row);
  let changed: "bezahlt" | "storniert" | null = null;
  if (row.kind === "rechnung" && target === "storniert" && row.status !== "storniert") { await db.update(invoices).set({ status: "storniert", cancelledAt: new Date() }).where(eq(invoices.id, id)); await unlinkDeliveries(db, tenantId, id); await noteEvent(db, tenantId, id, "storniert", "In lexoffice storniert"); changed = "storniert"; }
  else if (row.kind === "rechnung" && target === "bezahlt" && state.open > 0 && row.status !== "storniert") { await addPayment(db, tenantId, null, { invoiceId: id, amount: state.open, paidAt: payment.paidDate ? new Date(payment.paidDate) : new Date(), method: "lexoffice", note: "Zahlungseingang in lexoffice", source: "lexoffice" }); changed = "bezahlt"; }
  await db.update(invoices).set({ lexofficeStatus: payment.voucherStatus ?? null, lexofficeSyncedAt: new Date(), lexofficeError: null }).where(eq(invoices.id, id));
  return { changed, voucherStatus: payment.voucherStatus ?? null, openAmount: payment.openAmount ?? null };
}
export async function syncAllFromLexoffice(db: Db, tenantId: number) {
  const settings = await settingsRow(db, tenantId); const key = lexofficeKeyOf(settings) ?? fail("lexoffice ist nicht verbunden.");
  const rows = await db.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.tenantId, tenantId), isNotNull(invoices.lexofficeId), eq(invoices.kind, "rechnung"), inArray(invoices.status, ["offen", "teilbezahlt", "überfällig"]))).limit(200);
  let paid = 0; let cancelled = 0; let failed = 0; let lastError: string | null = null;
  for (const { id } of rows) {
    try { const result = await syncInvoiceFromLexoffice(db, tenantId, id, key); if (result.changed === "bezahlt") paid += 1; if (result.changed === "storniert") cancelled += 1; }
    catch (error) { failed += 1; lastError = error instanceof Error ? error.message : "lexoffice-Fehler"; if (error instanceof LexofficeError && (error.status === 401 || error.status === 402 || error.status === 403)) break; }
  }
  await db.update(tenantSettings).set({ lexofficeLastSyncAt: new Date(), lexofficeLastError: lastError?.slice(0, 500) ?? null }).where(eq(tenantSettings.tenantId, tenantId));
  return { checked: rows.length, paid, cancelled, failed, lastError };
}
export async function lexofficePdf(db: Db, tenantId: number, id: number) {
  const row = await invoiceOf(db, tenantId, id); if (!row.lexofficeId) fail("Diese Rechnung ist nicht in lexoffice.");
  const key = lexofficeKeyOf(await settingsRow(db, tenantId)) ?? fail("lexoffice ist nicht verbunden.");
  try { const file = await getLexofficeFile(key, row.kind === "rechnung" ? "invoice" : "credit-note", row.lexofficeId!); return { base64: Buffer.from(file).toString("base64"), fileName: `lexoffice_${row.lexofficeNumber ?? row.invoiceNumber}.pdf`.replace(/[^\w.\-]+/g, "_") }; }
  catch (error) { if (error instanceof LexofficeError && error.status === 409) fail("In lexoffice ist der Beleg noch ein Entwurf – ein PDF gibt es erst nach dem Festschreiben dort."); throw error; }
}

/** Zeitplaner: alle 30 Minuten den Zahlstand der offenen Rechnungen aus lexoffice holen (LEXOFFICE_SYNC_MINUTES, 0 = aus). */
let syncTimer: ReturnType<typeof setInterval> | undefined;
export function startLexofficeSync(minutes = Number(process.env.LEXOFFICE_SYNC_MINUTES ?? 30)) {
  if (!Number.isFinite(minutes) || minutes <= 0 || syncTimer) return;
  const tick = async () => {
    try {
      const { getDb } = await import("./db"); const db = await getDb(); if (!db) return;
      const tenants = await db.select({ tenantId: tenantSettings.tenantId }).from(tenantSettings).where(isNotNull(tenantSettings.lexofficeApiKey));
      for (const { tenantId } of tenants) await syncAllFromLexoffice(db, tenantId).catch(() => undefined);
    } catch { /* nächster Durchlauf */ }
  };
  syncTimer = setInterval(() => { void tick(); }, minutes * 60_000); syncTimer.unref?.();
}

/** Öffentliche API und alte Aufrufe: Liste in der bisherigen Form, ohne Entwürfe. */
export const isFinalNumber = (number: string) => !isDraftNumber(number);
