/**
 * Produkte und Lead-Shop im Chat-Build (Version 396) – Spiegel von server/shop.ts mit dem Demo-Speicher.
 * Gerechnet wird wie auf dem Server in shared/shop.ts; Bestellung, Lieferkette und Rechnung entstehen wie dort.
 */
import { loadPlzGeo, plzGeoSync } from "@/lib/plz-geo";
import { BILLING_INTERVAL_WORD, geoDeliveryFilter, geoLabel, normalizeIntervals, normalizeZones, paymentOptions, shopOrderState, shopQuote, validateProduct, type BillingInterval, type GeoChoice, type GeoPrice, type GeoScope, type PaymentMethod, type ShopProductInput } from "../../../shared/shop";
import { billingLines, lastRhythmPeriod, periodLabel, rhythmPeriodOf, type BillableDelivery } from "../../../shared/invoices";
import type { ActivityKind } from "../../../shared/activity";
import { insert, money as moneyText, randomId, remove, tokenId, update, type Row, type Store } from "./store";

type Handler = (input: any) => unknown;
type Env = {
  store: () => Store; tenantId: () => number; actorId: () => number; effectiveUserId: () => number;
  /** Rechnungen der Vorschau (client/src/demo/invoicing.ts) */
  invoicing: Record<string, Handler>;
  ensureOrderChains: (orderId: number) => void;
  log: (entry: { kind: ActivityKind; title: string; detail?: string | null; actorUserId?: number | null; refType?: string | null; refId?: number | null }) => void;
  /** sichtbare Seiten des Kundenbereichs (Spiegel von customerAccess) */
  customerPages: () => string[];
};
const fail = (message: string): never => { throw new Error(message); };
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const euro = (value: number) => `${value.toFixed(2).replace(".", ",")} €`;
const asList = <T>(value: unknown): T[] => Array.isArray(value) ? value as T[] : [];
const ALL_DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const buyerName = (user: Row | undefined) => String(user?.company || user?.name || user?.email || "Kunde");
const REMARK: Partial<Record<PaymentMethod, string>> = { guthaben: "Bezahlt mit Ihrem Guthaben.", karte: "Der Betrag wird von Ihrer hinterlegten Karte abgebucht.", sepa: "Der Betrag wird per SEPA-Lastschrift eingezogen." };

export function productInput(row: Row): ShopProductInput & { id: number; active: boolean } {
  const scope = (row.geoScope ?? "nationwide") as GeoScope;
  return { id: row.id, name: String(row.name), description: row.description ?? null, categoryId: row.categoryId ?? null, price: money(row.price), minQuantity: Number(row.minQuantity ?? 1), maxQuantity: row.maxQuantity ?? null, paymentModel: row.paymentModel ?? "prepaid", allowOpenEnded: Boolean(row.allowOpenEnded), selfServiceGeo: Boolean(row.selfServiceGeo), geoCountry: row.geoCountry ?? "DE", geoScope: scope, geoPostalCode: row.geoPostalCode ?? null, geoRadiusKm: row.geoRadiusKm ?? null, geoZones: normalizeZones(scope, asList(row.geoZones)), geoPrices: asList<GeoPrice>(row.geoPrices), active: (row.status ?? "aktiv") === "aktiv", billingIntervals: (row.paymentModel ?? "prepaid") === "per_lead" ? normalizeIntervals(asList(row.billingIntervals)) : ["monthly"] };
}

export function shopProcedures(env: Env): Record<string, Handler> {
  const T = () => env.store().tables;
  const tenantId = () => env.tenantId();
  const settings = (): Row => T().tenantSettings.find((row) => row.tenantId === tenantId()) ?? insert(env.store(), "tenantSettings", { tenantId: tenantId(), invoicePrefix: "RE", vatRate: "19.00" }) as Row;
  const productOf = (id: number): Row => T().products.find((row) => row.id === id && row.tenantId === tenantId()) ?? fail("Produkt nicht gefunden.");
  const category = (id: number | null | undefined) => { const row = id ? T().leadCategories.find((item) => item.id === id) : undefined; return row ? { id: row.id as number, name: String(row.name), emoji: (row.emoji ?? null) as string | null, color: (row.color ?? null) as string | null } : null; };
  const geoText = (input: ShopProductInput) => input.selfServiceGeo ? "Käufer wählt selbst" : geoLabel({ scope: input.geoScope, postalCode: input.geoPostalCode, radiusKm: input.geoRadiusKm, zones: input.geoZones });
  const memberUser = (membershipId: number) => { const membership = T().memberships.find((row) => row.id === membershipId); return { membership, user: membership ? T().users.find((row) => row.id === membership.userId) : undefined }; };
  const view = (shop: Row) => { const order = shop.orderId ? T().orders.find((row) => row.id === shop.orderId) : undefined; const state = shopOrderState({ status: shop.status, quantity: shop.quantity ?? null }, order ? { status: order.status, deliveredCount: order.deliveredCount } : null); return { id: shop.id, productId: shop.productId, productName: shop.productName, membershipId: shop.membershipId, orderId: shop.orderId ?? null, invoiceId: shop.invoiceId ?? null, status: shop.status, state: state.key, stateLabel: state.label, delivered: state.delivered, progress: state.progress, quantity: shop.quantity ?? null, unitPrice: money(shop.unitPrice), netAmount: shop.netAmount === null || shop.netAmount === undefined ? null : money(shop.netAmount), paymentModel: shop.paymentModel, paymentMethod: shop.paymentMethod, billingInterval: (shop.billingInterval ?? null) as BillingInterval | null, geoScope: shop.geoScope, geoLabel: shop.geoLabel, note: shop.note ?? null, decisionNote: shop.decisionNote ?? null, decidedAt: shop.decidedAt ?? null, createdAt: shop.createdAt, categoryId: shop.categoryId, orderNumber: order?.orderNumber ?? null }; };
  const shops = () => T().shopOrders.filter((row) => row.tenantId === tenantId()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id);
  const lookup = () => plzGeoSync()?.lookup ?? null;
  const filterOf = (geo: GeoChoice) => { const result = geoDeliveryFilter(geo, lookup()); if (result.error) fail(result.error); return result; };

  const buyerContext = () => {
    const user = T().users.find((row) => row.id === env.effectiveUserId()) ?? fail("Für diesen Benutzer ist kein Zugang hinterlegt.");
    const membership = T().memberships.find((row) => row.userId === user.id && row.tenantId === tenantId()) ?? fail("Für diesen Benutzer ist kein Zugang hinterlegt.");
    if (membership.partnerType !== "käufer") fail("Der Shop ist für Käufer-Zugänge da.");
    const memberSettings = T().memberOperationalSettings.find((row) => row.membershipId === membership.id);
    const billing = env.invoicing["leadops.customerBillingInfo"]({ membershipId: membership.id }) as { taxRate: number; taxMode: string; paymentTermsDays: number } & Record<string, unknown>;
    return { user, membership, settings: memberSettings, billing, balance: money(memberSettings?.prepaidBalance), paymentMode: String(memberSettings?.paymentMode ?? "standard") };
  };
  const requireShopPage = () => { if (!env.customerPages().includes("Shop")) fail("Der Shop ist für diesen Zugang nicht freigegeben."); };

  const activate = (id: number, actorUserId: number | null) => {
    const shop = T().shopOrders.find((row) => row.id === id && row.tenantId === tenantId()) ?? fail("Buchung nicht gefunden.");
    if (shop.status !== "wartet" || shop.orderId || shop.decidedAt) fail("Diese Buchung ist schon entschieden.");
    const { user } = memberUser(shop.membershipId); if (!user) fail("Kunde nicht gefunden.");
    const billing = env.invoicing["leadops.customerBillingInfo"]({ membershipId: shop.membershipId }) as Record<string, any>;
    const net = shop.netAmount === null || shop.netAmount === undefined ? null : money(shop.netAmount); const rate = billing.taxMode === "standard" ? Number(billing.taxRate) : 0; const gross = net === null ? null : Math.round(net * (1 + rate / 100) * 100) / 100;
    const geo = (shop.geo ?? { scope: shop.geoScope }) as GeoChoice; const filter = filterOf(geo);
    if (shop.paymentModel === "prepaid" && shop.paymentMethod === "guthaben" && gross !== null) {
      const memberSettings = T().memberOperationalSettings.find((row) => row.membershipId === shop.membershipId); const balance = money(memberSettings?.prepaidBalance);
      if (!memberSettings || balance + 0.004 < gross) fail(`Das Guthaben reicht nicht (${euro(balance)} verfügbar, ${euro(gross)} nötig).`);
      update(env.store(), "memberOperationalSettings", (row) => row.id === memberSettings!.id, { prepaidBalance: (balance - gross).toFixed(2) });
      insert(env.store(), "balanceTransactions", { tenantId: tenantId(), membershipId: shop.membershipId, kind: "abbuchung", amount: gross.toFixed(2), description: `Shop: ${shop.productName} (${shop.quantity} Leads)`.slice(0, 320), actorUserId: actorUserId ?? user!.id });
    }
    const orderNumber = `ORD-${randomId(8)}`; const company = buyerName(user);
    const order = insert(env.store(), "orders", { tenantId: tenantId(), orderNumber, name: String(shop.productName).slice(0, 160), buyerName: company.slice(0, 160), supplierId: null, categoryId: shop.categoryId, quantity: shop.quantity ?? null, deliveredCount: 0, unitPrice: moneyText(shop.unitPrice), status: "aktiv" });
    insert(env.store(), "orderOperationalConfigs", { tenantId: tenantId(), orderId: order.id, orderNote: `Aus dem Lead-Shop: ${shop.productName} · ${shop.geoLabel}${shop.paymentModel === "per_lead" && shop.billingInterval ? ` · Abrechnung ${BILLING_INTERVAL_WORD[shop.billingInterval as BillingInterval]}` : ""}${shop.note ? ` · Hinweis des Käufers: ${shop.note}` : ""}`.slice(0, 2000), buyerUserId: user!.id, categoryIds: [shop.categoryId], ignoreSupplierCommission: false, deliveryInterval: "sofort", requestedQuantity: shop.quantity ?? 0, compensateClaims: shop.paymentModel === "prepaid", priority: 1, realtimeDelivery: true, startsAt: null, endsAt: null, ongoing: true, deliveryDays: ALL_DAYS, deliveryArea: geo.scope === "nationwide" ? "landesweit" : geo.scope === "state" ? "regional" : "postleitzahlen", pauses: null, advancedFilters: filter.postcodes ? { minAgeDays: null, maxLeadPrice: null, postcodes: filter.postcodes, areaLabel: filter.label } : null, supplierRestrictions: null, syncKey: `sync_${tokenId(18)}`, active: true });
    insert(env.store(), "orderEvents", { tenantId: tenantId(), orderId: order.id, eventType: "erstellt", note: `Aus dem Lead-Shop gebucht: ${shop.quantity ? `${shop.quantity} Leads` : "laufend"} · ${shop.geoLabel}.`, actorUserId: actorUserId ?? user!.id, occurredAt: new Date() });
    update(env.store(), "shopOrders", (row) => row.id === shop.id, { orderId: order.id, decidedAt: new Date(), decidedBy: actorUserId });
    try { env.ensureOrderChains(order.id); } catch (error) { console.warn("[Vorschau] Lieferkette:", (error as Error).message); }
    let invoiceId: number | null = null; let invoiceNumber: string | null = null;
    if (shop.paymentModel === "prepaid" && shop.quantity) {
      const draft = env.invoicing["leadops.saveInvoiceDraft"]({ ...billing, membershipId: shop.membershipId, items: [{ kind: "leistung", title: shop.productName, description: `Lead-Paket · ${shop.geoLabel}`.slice(0, 500), quantity: shop.quantity, unitName: "Leads", unitPrice: money(shop.unitPrice), categoryId: shop.categoryId }], source: "shop", intro: null, remark: REMARK[shop.paymentMethod as PaymentMethod] ?? null }) as { id: number };
      invoiceId = draft.id; update(env.store(), "shopOrders", (row) => row.id === shop.id, { invoiceId });
      try { invoiceNumber = (env.invoicing["leadops.finalizeInvoice"]({ id: draft.id }) as { invoiceNumber: string }).invoiceNumber; } catch { /* Angaben als Rechnungssteller fehlen: bleibt Entwurf */ }
    }
    update(env.store(), "shopOrders", (row) => row.id === shop.id, { status: "aktiv", invoiceId });
    env.log({ kind: "bestellung", title: `Shop-Buchung läuft: ${shop.productName} für ${company}`, detail: `Bestellung ${orderNumber}${invoiceNumber ? ` · Rechnung ${invoiceNumber}` : shop.paymentModel === "prepaid" ? " · Rechnung als Entwurf" : " · Abrechnung je Lead"}`, actorUserId, refType: "order", refId: order.id });
    return { orderId: order.id as number, orderNumber, invoiceId, invoiceNumber };
  };

  /** v397: Buchungen „Je Lead“ wöchentlich / alle 2 Wochen abrechnen – wie server/shop.ts runShopRhythmBilling (in der Vorschau beim Öffnen von Shop und Produkten). */
  const billRhythm = (now = new Date()) => {
    const groups = new Map<string, { membershipId: number; interval: "weekly" | "biweekly"; method: PaymentMethod; orderIds: number[] }>();
    for (const shop of T().shopOrders.filter((row) => row.tenantId === tenantId() && row.paymentModel === "per_lead" && (row.billingInterval === "weekly" || row.billingInterval === "biweekly") && row.orderId && (row.status === "aktiv" || row.status === "storniert"))) { const key = `${shop.membershipId}|${shop.billingInterval}|${shop.paymentMethod}`; const group = groups.get(key) ?? { membershipId: shop.membershipId, interval: shop.billingInterval, method: shop.paymentMethod, orderIds: [] as number[] }; group.orderIds.push(shop.orderId); groups.set(key, group); }
    for (const group of Array.from(groups.values())) {
      const period = lastRhythmPeriod(group.interval, now);
      const rows: BillableDelivery[] = T().leadDeliveries.filter((row) => row.tenantId === tenantId() && row.orderId && group.orderIds.includes(row.orderId)).map((row) => { const lead = T().leads.find((item) => item.id === row.leadId); const cat = lead ? T().leadCategories.find((item) => item.id === lead.categoryId) : undefined; return { id: Number(row.id), leadId: Number(row.leadId), result: String(row.result), unitPrice: row.unitPrice ?? 0, occurredAt: row.occurredAt, categoryId: cat?.id ?? null, categoryName: cat?.name ?? "Leads", invoiceId: row.invoiceId ?? null, creditInvoiceId: row.creditInvoiceId ?? null }; });
      const open = rows.filter((row) => (row.result === "angenommen" || row.result === "angeboten") && !row.invoiceId && new Date(row.occurredAt).getTime() <= period.end.getTime());
      const earliest = open.reduce((min, row) => Math.min(min, new Date(row.occurredAt).getTime()), period.start.getTime());
      const start = earliest < period.start.getTime() ? rhythmPeriodOf(group.interval, new Date(earliest)).start : period.start;
      const lines = billingLines(rows, { start, end: period.end }); if (!lines.items.length) continue;
      const billing = env.invoicing["leadops.customerBillingInfo"]({ membershipId: group.membershipId }) as Record<string, any>;
      const rhythm = BILLING_INTERVAL_WORD[group.interval];
      const draft = env.invoicing["leadops.saveInvoiceDraft"]({ ...billing, membershipId: group.membershipId, periodStart: start, periodEnd: period.end, items: lines.items, source: "shop", intro: null, remark: [`Abrechnung ${rhythm} aus dem Lead-Shop (${periodLabel(start, period.end)}).`, group.method !== "guthaben" ? REMARK[group.method] ?? null : null].filter(Boolean).join(" "), eventTitle: `Abrechnung ${rhythm} aus dem Lead-Shop angelegt` }) as { id: number };
      update(env.store(), "leadDeliveries", (row) => lines.billIds.includes(row.id) && !row.invoiceId, { invoiceId: draft.id }); update(env.store(), "leadDeliveries", (row) => lines.creditIds.includes(row.id) && !row.creditInvoiceId, { creditInvoiceId: draft.id });
      try { env.invoicing["leadops.finalizeInvoice"]({ id: draft.id }); } catch { /* Angaben als Rechnungssteller fehlen: bleibt Entwurf */ }
      const invoice = T().invoices.find((row) => row.id === draft.id); const memberSettings = T().memberOperationalSettings.find((row) => row.membershipId === group.membershipId);
      if (invoice && invoice.status !== "entwurf" && group.method === "guthaben" && memberSettings && money(memberSettings.prepaidBalance) + 0.004 >= money(invoice.amount)) { update(env.store(), "memberOperationalSettings", (row) => row.id === memberSettings.id, { prepaidBalance: (money(memberSettings.prepaidBalance) - money(invoice.amount)).toFixed(2) }); insert(env.store(), "balanceTransactions", { tenantId: tenantId(), membershipId: group.membershipId, kind: "abbuchung", amount: money(invoice.amount).toFixed(2), description: `Shop: Rechnung ${invoice.invoiceNumber}`, actorUserId: null }); env.invoicing["intern.guthabenZahlung"]({ invoiceId: draft.id, amount: money(invoice.amount), paidAt: now, note: "automatisch vom Guthaben abgebucht" }); }
      const { user } = memberUser(group.membershipId);
      env.log({ kind: "bestellung", title: `Shop: Rechnung ${invoice?.invoiceNumber ?? "als Entwurf"} für ${buyerName(user)} (${rhythm})`, detail: `${lines.leads} ${lines.leads === 1 ? "Lead" : "Leads"} · ${periodLabel(start, period.end)}`, actorUserId: null, refType: "invoice", refId: draft.id });
    }
  };
  const billRhythmQuietly = () => { try { billRhythm(); } catch (error) { console.warn("[Vorschau] Abrechnung im Rhythmus:", (error as Error).message); } };

  return {
    /* ---------- Admin ---------- */
    "leadops.shopProducts": () => {
      void loadPlzGeo().catch(() => undefined); billRhythmQuietly();
      const all = shops(); const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const products = T().products.filter((row) => row.tenantId === tenantId()).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id).map((row) => { const input = productInput(row); return { ...input, category: category(row.categoryId), buyers: T().productBuyers.filter((item) => item.productId === row.id).length, orders: all.filter((item) => item.productId === row.id).length, geoText: geoText(input), createdAt: row.createdAt }; });
      const orders = all.slice(0, 300).map((shop) => { const { user } = memberUser(shop.membershipId); const invoice = shop.invoiceId ? T().invoices.find((row) => row.id === shop.invoiceId) : undefined; return { ...view(shop), buyer: buyerName(user), invoice: invoice ? (invoice.status === "entwurf" ? { number: "Entwurf", status: "entwurf" } : { number: String(invoice.invoiceNumber), status: String(invoice.status) }) : null }; });
      const thisMonth = orders.filter((item) => new Date(item.createdAt) >= monthStart && (item.status === "aktiv" || item.status === "wartet"));
      return { products, orders, manualApproval: Boolean(settings().shopManualApproval), categories: T().leadCategories.filter((row) => row.tenantId === tenantId() && !row.isTemplate).map((row) => ({ id: row.id, name: String(row.name), emoji: (row.emoji ?? null) as string | null, color: (row.color ?? null) as string | null })),
        kpis: { active: products.filter((item) => item.active).length, total: products.length, waiting: orders.filter((item) => item.status === "wartet").length, ordersMonth: thisMonth.length, revenueMonth: Math.round(thisMonth.filter((item) => item.status === "aktiv").reduce((sum, item) => sum + (item.netAmount ?? 0), 0) * 100) / 100, running: orders.filter((item) => item.state === "aktiv").length } };
    },
    "leadops.shopWaitingCount": () => ({ waiting: shops().filter((row) => row.status === "wartet").length }),
    "leadops.shopProduct": (input) => { const row = productOf(input.id); const buyers = T().productBuyers.filter((item) => item.productId === row.id).map((item) => { const { user } = memberUser(item.membershipId); return { membershipId: item.membershipId as number, name: buyerName(user), person: (user?.name ?? null) as string | null, email: (user?.email ?? null) as string | null }; }); return { product: productInput(row), buyers, orders: shops().filter((item) => item.productId === row.id).length }; },
    "leadops.shopBuyers": () => T().memberships.filter((row) => row.tenantId === tenantId() && row.partnerType === "käufer").map((row) => { const user = T().users.find((item) => item.id === row.userId); return { membershipId: row.id as number, name: buyerName(user), person: (user?.name ?? null) as string | null, email: (user?.email ?? null) as string | null, active: row.status === "aktiv" }; }).sort((a, b) => a.name.localeCompare(b.name, "de")),
    "leadops.saveShopProduct": (input) => {
      const { errors, product } = validateProduct(input); if (errors.length) fail(errors[0]);
      if (!T().leadCategories.some((row) => row.id === product.categoryId && row.tenantId === tenantId())) fail("Bitte eine Lead-Kategorie wählen.");
      const values = { name: product.name, description: product.description ?? null, categoryId: product.categoryId, price: product.price.toFixed(2), minQuantity: product.minQuantity, maxQuantity: product.maxQuantity, paymentModel: product.paymentModel, allowOpenEnded: product.allowOpenEnded, selfServiceGeo: product.selfServiceGeo, geoCountry: product.geoCountry, geoScope: product.geoScope, geoPostalCode: product.geoPostalCode ?? null, geoRadiusKm: product.geoRadiusKm ?? null, geoZones: product.geoZones, geoPrices: product.geoPrices, billingIntervals: product.billingIntervals ?? ["monthly"] };
      let id = input.id as number | undefined;
      if (id) { productOf(id); update(env.store(), "products", (row) => row.id === id, { ...values, ...(input.active === undefined ? {} : { status: input.active ? "aktiv" : "inaktiv" }), updatedAt: new Date() }); }
      else id = insert(env.store(), "products", { tenantId: tenantId(), ...values, status: input.active === false ? "inaktiv" : "aktiv", updatedAt: new Date() }).id;
      if (Array.isArray(input.buyerIds)) { const allowed = (input.buyerIds as number[]).filter((buyer) => T().memberships.some((row) => row.id === buyer && row.tenantId === tenantId() && row.partnerType === "käufer")); remove(env.store(), "productBuyers", (row) => row.productId === id); for (const membershipId of Array.from(new Set(allowed))) insert(env.store(), "productBuyers", { tenantId: tenantId(), productId: id, membershipId }); }
      return { id: id!, created: !input.id };
    },
    "leadops.duplicateShopProduct": (input) => { const row = productOf(input.id); const { id: _id, createdAt: _created, updatedAt: _updated, ...rest } = row; const copy = insert(env.store(), "products", { ...rest, name: `Kopie von ${row.name}`.slice(0, 120), status: "inaktiv", updatedAt: new Date() }); for (const buyer of T().productBuyers.filter((item) => item.productId === row.id)) insert(env.store(), "productBuyers", { tenantId: tenantId(), productId: copy.id, membershipId: buyer.membershipId }); return { id: copy.id, name: copy.name }; },
    "leadops.deleteShopProduct": (input) => { productOf(input.id); if (T().shopOrders.some((row) => row.productId === input.id)) fail("Produkt kann nicht gelöscht werden — es wird noch von Bestellungen verwendet. Deaktiviere es stattdessen."); remove(env.store(), "productBuyers", (row) => row.productId === input.id); remove(env.store(), "products", (row) => row.id === input.id); return { success: true }; },
    "leadops.setShopProductActive": (input) => { productOf(input.id); update(env.store(), "products", (row) => row.id === input.id, { status: input.active ? "aktiv" : "inaktiv" }); return { success: true, active: Boolean(input.active) }; },
    "leadops.setShopProductBuyers": (input) => { productOf(input.id); remove(env.store(), "productBuyers", (row) => row.productId === input.id); const ids = (input.membershipIds as number[]).filter((buyer) => T().memberships.some((row) => row.id === buyer && row.partnerType === "käufer")); for (const membershipId of Array.from(new Set(ids))) insert(env.store(), "productBuyers", { tenantId: tenantId(), productId: input.id, membershipId }); return { count: ids.length }; },
    "leadops.decideShopOrder": (input) => {
      if (input.approve) return { approved: true, ...activate(input.id, env.actorId()) };
      const shop = T().shopOrders.find((row) => row.id === input.id && row.tenantId === tenantId()) ?? fail("Buchung nicht gefunden."); if (shop.status !== "wartet" || shop.decidedAt) fail("Diese Buchung ist schon entschieden.");
      update(env.store(), "shopOrders", (row) => row.id === shop.id, { status: "abgelehnt", decidedAt: new Date(), decidedBy: env.actorId(), decisionNote: String(input.note ?? "").trim().slice(0, 300) || null });
      return { approved: false, orderId: null, orderNumber: null, invoiceId: null, invoiceNumber: null };
    },
    "leadops.saveShopSettings": (input) => { const row = settings(); update(env.store(), "tenantSettings", (item) => item.id === row.id, { shopManualApproval: Boolean(input.manualApproval) }); return { manualApproval: Boolean(input.manualApproval) }; },

    /* ---------- Käufer ---------- */
    "leadops.shopCatalog": () => {
      requireShopPage(); void loadPlzGeo().catch(() => undefined);
      const context = buyerContext(); const assigned = new Set(T().productBuyers.filter((row) => row.membershipId === context.membership.id).map((row) => row.productId));
      const products = T().products.filter((row) => row.tenantId === tenantId() && assigned.has(row.id) && (row.status ?? "aktiv") === "aktiv").map((row) => { const input = productInput(row); return { ...input, category: category(row.categoryId), geoText: geoText(input) }; }).sort((a, b) => a.name.localeCompare(b.name, "de"));
      return { products, balance: context.balance, paymentMode: context.paymentMode, taxRate: Number(context.billing.taxRate), taxMode: String(context.billing.taxMode), paymentTermsDays: Number(context.billing.paymentTermsDays ?? 14), manualApproval: Boolean(settings().shopManualApproval), company: buyerName(context.user), active: context.membership.status === "aktiv" };
    },
    "leadops.myShopOrders": () => {
      if (!env.customerPages().includes("Shop")) return [];
      billRhythmQuietly();
      const context = buyerContext();
      return shops().filter((row) => row.membershipId === context.membership.id).slice(0, 200).map((shop) => { const invoice = shop.invoiceId ? T().invoices.find((row) => row.id === shop.invoiceId) : undefined; return { ...view(shop), invoice: invoice && invoice.status !== "entwurf" ? { id: invoice.id as number, number: String(invoice.invoiceNumber), status: String(invoice.status), amount: money(invoice.amount) } : null }; });
    },
    "leadops.placeShopOrder": (input) => {
      requireShopPage(); const context = buyerContext();
      if (context.membership.status !== "aktiv") fail("Dein Zugang ist gerade nicht aktiv.");
      if (!T().productBuyers.some((row) => row.membershipId === context.membership.id && row.productId === input.productId)) fail("Dieses Produkt ist im Shop nicht (mehr) verfügbar.");
      const row = productOf(input.productId); if ((row.status ?? "aktiv") !== "aktiv") fail("Dieses Produkt ist im Shop nicht (mehr) verfügbar.");
      const product = productInput(row); if (!product.categoryId) fail("Dieses Produkt hat keine Lead-Kategorie – bitte melde dich bei uns.");
      const quote = shopQuote(product, { quantity: input.quantity, openEnded: input.openEnded, geo: input.geo, interval: input.billingInterval ?? null }, { rate: Number(context.billing.taxRate), mode: String(context.billing.taxMode) });
      if (quote.errors.length) fail(quote.errors[0]);
      const option = paymentOptions({ paymentModel: product.paymentModel, memberPaymentMode: context.paymentMode, balance: context.balance, gross: quote.gross, interval: quote.interval }).find((item) => item.method === input.paymentMethod);
      if (!option?.enabled) fail(option?.note ? `${option.label}: ${option.note}` : "Diese Zahlungsart ist nicht möglich.");
      filterOf(quote.geo);
      const shop = insert(env.store(), "shopOrders", { tenantId: tenantId(), productId: product.id, membershipId: context.membership.id, orderId: null, invoiceId: null, status: "wartet", productName: product.name.slice(0, 160), categoryId: product.categoryId, quantity: quote.quantity, unitPrice: quote.unitPrice.toFixed(2), netAmount: quote.net === null ? null : quote.net.toFixed(2), paymentModel: product.paymentModel, paymentMethod: input.paymentMethod, geoScope: quote.geo.scope, geo: quote.geo, geoLabel: quote.geoLabel.slice(0, 300), note: String(input.note ?? "").trim().slice(0, 500) || null, billingInterval: quote.interval, decidedAt: null, decidedBy: null, decisionNote: null, updatedAt: new Date() });
      const manual = Boolean(settings().shopManualApproval);
      env.log({ kind: "bestellung", title: `Shop: ${buyerName(context.user)} hat „${product.name}“ gebucht – ${quote.quantity ? `${quote.quantity} Leads` : "laufend"}`, detail: `${quote.geoLabel} · ${euro(quote.unitPrice)} je Lead${manual ? " · wartet auf Freigabe" : ""}`, actorUserId: context.user.id, refType: "shopOrder", refId: shop.id });
      if (manual) return { id: shop.id, status: "wartet", orderNumber: null, invoiceNumber: null };
      try { const done = activate(shop.id, null); return { id: shop.id, status: "aktiv", orderNumber: done.orderNumber, invoiceNumber: done.invoiceNumber }; }
      catch (error) { update(env.store(), "shopOrders", (item) => item.id === shop.id, { status: "abgelehnt", decidedAt: new Date(), decisionNote: (error as Error).message.slice(0, 300) }); throw error; }
    },
    "leadops.cancelShopOrder": (input) => {
      const context = buyerContext();
      const shop = T().shopOrders.find((row) => row.id === input.id && row.membershipId === context.membership.id) ?? fail("Buchung nicht gefunden.");
      if (shop.status === "wartet") { if (shop.decidedAt) fail("Diese Buchung wird gerade gestartet – bitte kurz warten."); update(env.store(), "shopOrders", (row) => row.id === shop.id, { status: "storniert", decisionNote: "Vom Käufer zurückgezogen" }); return { status: "storniert" }; }
      if (shop.status !== "aktiv") fail("Diese Buchung läuft nicht mehr.");
      if (shop.paymentModel !== "per_lead") fail("Bezahlte Pakete lassen sich hier nicht beenden – bitte melde dich bei uns.");
      update(env.store(), "shopOrders", (row) => row.id === shop.id, { status: "storniert", decisionNote: "Vom Käufer beendet" });
      if (shop.orderId) { update(env.store(), "orders", (row) => row.id === shop.orderId, { status: "storniert" }); update(env.store(), "orderOperationalConfigs", (row) => row.orderId === shop.orderId, { active: false }); insert(env.store(), "orderEvents", { tenantId: tenantId(), orderId: shop.orderId, eventType: "pausiert", note: "Vom Käufer im Shop beendet.", actorUserId: context.user.id, occurredAt: new Date() }); }
      env.log({ kind: "bestellung", title: `Shop: ${buyerName(context.user)} hat „${shop.productName}“ beendet`, detail: shop.geoLabel, actorUserId: context.user.id, refType: "shopOrder", refId: shop.id });
      return { status: "storniert" };
    },
  };
}

/** Ist der Shop für diesen Käufer sichtbar? (freigeschaltetes aktives Produkt oder eigene Buchung) – wie server/shop.ts shopVisibleFor */
export function demoShopVisible(store: Store, membershipId: number) {
  const tables = store.tables; const assigned = new Set(tables.productBuyers.filter((row) => row.membershipId === membershipId).map((row) => row.productId));
  return tables.products.some((row) => assigned.has(row.id) && (row.status ?? "aktiv") === "aktiv") || tables.shopOrders.some((row) => row.membershipId === membershipId);
}
