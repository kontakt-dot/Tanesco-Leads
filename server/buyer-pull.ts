import { and, asc, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { apiTokens, claims, deliveryStops, leadCategories, leadDeliveries, leads, memberships, orderOperationalConfigs } from "../drizzle/schema";
import { conversationKeysOf } from "./outbound-endpoints";
import { leadTemplateValues } from "./outbound-templates";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./integration-secrets";
import { isDuplicateClaim } from "../shared/partner-duplicate";
import { BUYER_PULL_SCOPE, BUYER_PULL_TOKEN_PREFIX, buyerPullItem, clampPullLimit, type BuyerPullItem } from "../shared/buyer-pull";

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
