import { and, asc, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { apiTokens, callQaCampaigns, categoryFields, claims, deliveryStops, leadCategories, leadDeliveries, leads, memberOperationalSettings, memberships, orderOperationalConfigs, orders, reclamationReasons } from "../drizzle/schema";
import { conversationKeysOf } from "./outbound-endpoints";
import { leadTemplateValues, type TemplateCategory } from "./outbound-templates";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./integration-secrets";
import { isDuplicateClaim } from "../shared/partner-duplicate";
import { presetByKey, presetMatchingName } from "../shared/call-qa-presets";
import { BUYER_PULL_SCOPE, BUYER_PULL_TOKEN_PREFIX, BUYER_TEST_PEOPLE, buyerPullItem, buyerTestLeadId, clampPullLimit, findBuyerTestItem, pageBuyerItems, type BuyerPullItem } from "../shared/buyer-pull";

/**
 * v487 – Wunsch vom 11.12. (neuer Kunde Wärmekraft): „Der IT-ler von Wärmekraft meint, wir können es so machen, dass ich ihm eine Endpoint-URL
 * schicke mit API-Token, und er macht den Rest.“ – gemeint: Der Käufer holt seine Leads selbst bei uns ab.
 *
 * - Abholen: GET /api/v1/buyer/leads?after=<Nummer>&limit=<1–100> – die Leads, die an diesen Käufer ausgeliefert wurden (Bestellung oder Station einer
 *   Kette mit seinem Konto), älteste zuerst. `next_after` ist die Nummer für den nächsten Abruf.
 * - Dublette melden: POST /api/v1/buyer/leads/<lead_id>/duplicate (oder /api/reclaim mit Grund „dublette“) – es gelten Reklamationsfenster, erlaubte Gründe
 *   und „Reklamationen per API automatisch anerkennen“ des Käufers.
 * - Der Käufer-Token (Bereich „buyer:leads“) darf nur abholen und zurückmelden – nichts einliefern. Er hängt am Konto des Käufers.
 * - Es geht genau das mit, was auch eine Schnittstelle zum Käufer bekäme (leadTemplateValues): nie Gespräch, Aufnahme, Opt-in oder Agenten.
 */
type Db = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;

async function buyerMembership(db: Db, tenantId: number, membershipId: number) {
  const row = (await db.select().from(memberships).where(and(eq(memberships.id, membershipId), eq(memberships.tenantId, tenantId))).limit(1))[0];
  if (!row) throw new Error("Benutzer nicht gefunden.");
  return row;
}

/** Käufer-Token erzeugen – ein früherer Käufer-Token dieses Kontos wird ungültig; ein Lieferanten-Token bleibt, wie er ist. */
export async function issueBuyerToken(db: Db, tenantId: number, membershipId: number) {
  await buyerMembership(db, tenantId, membershipId);
  const token = `fxb_${nanoid(40)}`;
  const own = await db.select({ id: apiTokens.id, scopes: apiTokens.scopes }).from(apiTokens).where(and(eq(apiTokens.tenantId, tenantId), eq(apiTokens.membershipId, membershipId), isNull(apiTokens.revokedAt)));
  const older = own.filter((row) => Array.isArray(row.scopes) && (row.scopes as unknown[]).includes(BUYER_PULL_SCOPE)).map((row) => row.id);
  if (older.length) await db.update(apiTokens).set({ revokedAt: new Date() }).where(inArray(apiTokens.id, older));
  await db.insert(apiTokens).values({ tenantId, membershipId, name: `${BUYER_PULL_TOKEN_PREFIX}${membershipId}`, tokenHash: createHash("sha256").update(token).digest("hex"), tokenEncrypted: encryptIntegrationSecret(token), scopes: [BUYER_PULL_SCOPE] });
  return { token };
}

/** Den aktuellen Käufer-Token anzeigen (nur Inhaber und Admins) – null, wenn es keinen gibt. */
export async function revealBuyerToken(db: Db, tenantId: number, membershipId: number) {
  await buyerMembership(db, tenantId, membershipId);
  const rows = await db.select().from(apiTokens).where(and(eq(apiTokens.tenantId, tenantId), eq(apiTokens.membershipId, membershipId), isNull(apiTokens.revokedAt))).orderBy(desc(apiTokens.createdAt));
  const row = rows.find((item) => Array.isArray(item.scopes) && (item.scopes as unknown[]).includes(BUYER_PULL_SCOPE));
  return { token: row?.tokenEncrypted ? decryptIntegrationSecret(row.tokenEncrypted) : null, lastUsedAt: row?.lastUsedAt ?? null };
}

/** Eine Seite der Leads, die an diesen Käufer ausgeliefert wurden – nach der Nummer der Auslieferung (`after`), älteste zuerst. */
export async function buyerLeadsPage(db: Db, tenantId: number, membershipId: number, input: { after?: unknown; limit?: unknown }): Promise<{ leads: BuyerPullItem[]; next_after: number; has_more: boolean }> {
  const membership = await buyerMembership(db, tenantId, membershipId);
  const after = Math.max(0, Math.floor(Number(input.after) || 0)); const limit = clampPullLimit(input.limit);
  const mine = or(
    and(eq(orderOperationalConfigs.buyerUserId, membership.userId), or(isNull(deliveryStops.buyerUserId), eq(deliveryStops.buyerUserId, membership.userId))), // Bestellung des Käufers (nicht eine weitere Station mit eigenem Käufer)
    eq(deliveryStops.buyerUserId, membership.userId), // Station einer Kette mit seinem Konto
  );
  const rows = await db.select({ delivery: leadDeliveries }).from(leadDeliveries)
    .leftJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, leadDeliveries.orderId))
    .leftJoin(deliveryStops, eq(deliveryStops.id, leadDeliveries.stopId))
    .where(and(eq(leadDeliveries.tenantId, tenantId), gt(leadDeliveries.id, after), inArray(leadDeliveries.result, ["angeboten", "angenommen", "reklamiert"]), mine))
    .orderBy(asc(leadDeliveries.id)).limit(limit + 1);
  const page = rows.slice(0, limit).map((row) => row.delivery);
  const leadIds = Array.from(new Set(page.map((delivery) => delivery.leadId)));
  const leadRows = leadIds.length ? await db.select().from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds), eq(leads.kind, "verkauf"))) : [];
  const byLead = new Map(leadRows.map((row) => [row.id, row]));
  const categoryIds = Array.from(new Set(leadRows.map((row) => row.categoryId)));
  const categoryRows = categoryIds.length ? await db.select({ id: leadCategories.id, name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(inArray(leadCategories.id, categoryIds)) : [];
  const categories = new Map(await Promise.all(categoryRows.map(async (row) => [row.id, { ...row, conversationKeys: await conversationKeysOf(db, row.id) }] as const)));
  const claimIds = page.map((delivery) => delivery.claimId).filter((id): id is number => typeof id === "number");
  const claimRows = claimIds.length ? await db.select({ id: claims.id, reason: claims.reason, details: claims.details, status: claims.status }).from(claims).where(inArray(claims.id, claimIds)) : [];
  const claimsById = new Map(claimRows.map((row) => [row.id, row]));
  const items: BuyerPullItem[] = [];
  for (const delivery of page) {
    const lead = byLead.get(delivery.leadId); if (!lead) continue;
    const category = categories.get(lead.categoryId) ?? null;
    const claim = delivery.claimId ? claimsById.get(delivery.claimId) : undefined;
    const reported = delivery.result === "reklamiert" ? (claim && isDuplicateClaim(claim.reason, claim.details) ? "duplicate" : "reclaimed") : null;
    items.push(buyerPullItem({ deliveryId: delivery.id, deliveredAt: delivery.occurredAt, price: delivery.unitPrice, categoryName: category?.name ?? null, reported, values: leadTemplateValues(lead, category) }));
  }
  const lastId = page.length ? page[page.length - 1].id : after;
  return { leads: items, next_after: lastId, has_more: rows.length > limit };
}

/*
 * v488 – Testleads zum Abholen (Wunsch vom 11.12.: „Wir brauchen da Testleads auch für die“). Der Testmodus (?test=1) liest nur: Kategorie und Preis
 * der Bestellung des Käufers, die Felder der Kategorie und seine Reklamations-Einstellungen. Er legt nichts an – keinen Lead, keine Auslieferung,
 * keine Reklamation – und es wird nichts berechnet.
 */
type TestField = { fieldKey: string; label: string; fieldType: string; options: unknown; /** Beispielwert (z. B. Baujahr „1985“) */ example?: string };

/** Beispielwert eines Feldes für den n-ten Testlead (0, 1, 2) – Auswahl der Reihe nach, Ja/Nein im Wechsel, Zahl und Datum passend. */
function testFieldValue(field: TestField, index: number, now: Date) {
  const options = Array.isArray(field.options) ? (field.options as unknown[]).map((option) => String(option ?? "").trim()).filter(Boolean) : [];
  if (options.length) return options[index % options.length];
  if (field.example) return field.example;
  if (field.fieldType === "ja_nein") return index % 2 === 0 ? "Ja" : "Nein";
  if (field.fieldType === "zahl") return String([120, 150, 95][index % 3]);
  if (field.fieldType === "datum") return new Date(now.getTime() + (index + 1) * 30 * 86_400_000).toISOString().slice(0, 10);
  return `Beispiel ${field.label || field.fieldKey}`.slice(0, 160);
}

/**
 * Die drei Testleads – gebaut wie ein echter abgeholter Lead (leadTemplateValues → buyerPullItem), also ohne Gesprächsfelder und ohne Opt-in.
 * Nummern 1, 2, 3 (delivery_id und lead_number): Wer danach mit next_after = 3 echt abholt, verpasst keinen echten Lead.
 */
export function buyerTestItems(input: { category: (TemplateCategory & { name: string }) | null; fields: readonly TestField[]; price: unknown; now?: Date }): BuyerPullItem[] {
  const now = input.now ?? new Date();
  return BUYER_TEST_PEOPLE.map((person, index) => {
    const number = index + 1;
    const metadata: Record<string, unknown> = { salutation: person.salutation, street: person.street };
    for (const field of input.fields) if (field.fieldKey && !(field.fieldKey in metadata)) metadata[field.fieldKey] = testFieldValue(field, index, now);
    const createdAt = new Date(now.getTime() - person.minutesAgo * 60_000);
    const values = leadTemplateValues({ id: number, publicId: buyerTestLeadId(number), firstName: person.firstName, lastName: person.lastName, email: person.email, phone: person.phone, postcode: person.postcode, city: person.city, country: "DE", metadata, createdAt }, input.category);
    return buyerPullItem({ deliveryId: number, deliveredAt: createdAt, price: input.price, categoryName: input.category?.name ?? null, reported: person.reported, values, test: true });
  });
}

/** Kategorie, Felder und Preis für die Testleads: aus der Bestellung des Käufers (aktive zuerst, sonst die neueste, die nicht storniert ist). */
export async function buyerTestSource(db: Db, tenantId: number, membershipId: number) { // v516: auch für den Testlead „wie beim Abholen“
  const membership = await buyerMembership(db, tenantId, membershipId);
  const rows = await db.select({ order: orders, config: orderOperationalConfigs }).from(orders)
    .innerJoin(orderOperationalConfigs, eq(orderOperationalConfigs.orderId, orders.id))
    .where(and(eq(orders.tenantId, tenantId), eq(orderOperationalConfigs.buyerUserId, membership.userId))).orderBy(desc(orders.id));
  const chosen = rows.find((row) => row.order.status === "aktiv" && row.config.active) ?? rows.find((row) => row.order.status !== "storniert") ?? rows[0];
  const categoryId = chosen?.order.categoryId ?? null;
  const categoryRow = categoryId ? (await db.select({ name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(and(eq(leadCategories.id, categoryId), eq(leadCategories.tenantId, tenantId))).limit(1))[0] : undefined;
  const category = categoryRow && categoryId ? { ...categoryRow, conversationKeys: await conversationKeysOf(db, categoryId) } : null;
  const categoryRows: TestField[] = category && categoryId ? await db.select({ fieldKey: categoryFields.fieldKey, label: categoryFields.label, fieldType: categoryFields.fieldType, options: categoryFields.options }).from(categoryFields).where(eq(categoryFields.categoryId, categoryId)).orderBy(asc(categoryFields.sortOrder), asc(categoryFields.id)) : [];
  // Ist der Käufer der feste Käufer einer Kampagne, deren Vorlage die Angaben zum Lead festlegt (z. B. Wärmekraft), zeigen die Testleads genau diese –
  // so, wie der Dialer sie schickt und der Käufer sie später bekommt
  const bound = await db.select({ name: callQaCampaigns.name, presetKey: callQaCampaigns.presetKey }).from(callQaCampaigns).where(and(eq(callQaCampaigns.tenantId, tenantId), eq(callQaCampaigns.buyerUserId, membership.userId)));
  const preset = bound.map((row) => (row.presetKey ? presetByKey(row.presetKey) : null) ?? presetMatchingName(row.name)).find((item) => Boolean(item?.leadFields?.length));
  const fields: TestField[] = preset?.leadFields?.length ? preset.leadFields.map((field) => ({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, options: field.testValues ? [...field.testValues] : field.options ? [...field.options] : null, example: field.example })) : categoryRows;
  return { membership, categoryId: category ? categoryId : null, category, fields, price: chosen?.order.unitPrice ?? 0 };
}

/** Testmodus (?test=1): eine Seite der drei Testleads – nach `after` und `limit` wie beim echten Abholen. */
export async function buyerTestLeadsPage(db: Db, tenantId: number, membershipId: number, input: { after?: unknown; limit?: unknown }) {
  const source = await buyerTestSource(db, tenantId, membershipId);
  return { ...pageBuyerItems(buyerTestItems(source), input), test: true as const };
}

/** Gründe wie bei /api/reclaim: Name in snake_case („Dublette“ → dublette). */
const reasonSlug = (value: string) => value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/**
 * Testmodus (…/duplicate?test=1): antwortet wie die echte Dubletten-Meldung – mit den Reklamations-Einstellungen des Käufers (Fenster, gesperrte
 * Lead-Typen, erlaubte Gründe, „per API automatisch anerkennen“). So fällt eine falsche Einstellung schon beim Testen auf. Es wird nichts gespeichert.
 */
export async function buyerTestDuplicate(db: Db, tenantId: number, membershipId: number, key: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const source = await buyerTestSource(db, tenantId, membershipId);
  const item = findBuyerTestItem(buyerTestItems(source), key);
  if (!item) return { status: 404, body: { error: "no matching test lead (test mode knows lead 1, 2 and 3)", test: true } };
  const settings = (await db.select().from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, source.membership.id)).limit(1))[0];
  const ageMinutes = (Date.now() - new Date(item.delivered_at).getTime()) / 60_000;
  if (ageMinutes > (settings?.reclamationPeriodHours ?? 24) * 60) return { status: 403, body: { error: "reclamation window expired", test: true } };
  const blocked = Array.isArray(settings?.blockedClaimCategoryIds) ? (settings!.blockedClaimCategoryIds as unknown[]).map(Number) : [];
  if (source.categoryId && blocked.includes(source.categoryId)) return { status: 403, body: { error: "reclamations are blocked for this lead type", test: true } };
  const reasons = await db.select().from(reclamationReasons).where(and(eq(reclamationReasons.tenantId, tenantId), eq(reclamationReasons.active, true)));
  const excluded = Array.isArray(settings?.excludedClaimReasonIds) ? (settings!.excludedClaimReasonIds as unknown[]).map(Number) : [];
  const reason = reasons.find((row) => reasonSlug(row.name) === "dublette");
  if (!reason) return { status: 422, body: { error: "unknown reason", valid: reasons.filter((row) => !excluded.includes(row.id)).map((row) => reasonSlug(row.name)), test: true } };
  if (excluded.includes(reason.id)) return { status: 403, body: { error: "reason not allowed for this buyer", test: true } };
  if (item.reported) return { status: 409, body: { error: "already reclaimed", test: true } };
  const autoAccept = settings?.autoAcceptApiClaims ?? false;
  return { status: 200, body: { reclamation_id: 0, reinjected: false, refund_cents: autoAccept ? Math.round(Number(item.price_net) * 100) : 0, status: autoAccept ? "approved" : "open", test: true } };
}
