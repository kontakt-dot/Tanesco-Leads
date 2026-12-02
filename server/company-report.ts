import { berlinDay } from "../shared/partner-report";

/**
 * v409: Dashboard-Reiter „Firmenkunden“ – alle Zahlen zu den Käufern, die keine Plattform sind (Plattformen = Käufer mit Rückmeldung, die
 * meldet, was sie zahlen: WattFox, Aroundhome). Gezählt wird wie in der Übersicht: jeder Lead einmal, nach dem Zeitpunkt der Auslieferung;
 * Umsatz = Lead-Preise der angebotenen und angenommenen Auslieferungen (reklamierte zählen nicht). So passen „Umsatz aus Firmenkunden“ in der
 * Übersicht und die Summe hier zusammen. Firmenkunden werden – wie dort – an ihrem Namen erkannt (ohne Groß-/Kleinschreibung).
 * Rein rechnend: Server (Datenbank) und Vorschau geben dieselben Zeilen hinein.
 */
export type CompanyDeliveryRow = {
  leadId: number; result: string; unitPrice: string | number | null; occurredAt: Date | string;
  categoryId: number | null; buyerName: string | null; buyerUserId: number | null;
  /** die Reklamation dieser Auslieferung – abgelehnte Reklamationen zählen nicht */
  claimId?: number | null; claimStatus?: string | null;
  publicId?: string | null; firstName?: string | null; lastName?: string | null; company?: string | null; postcode?: string | null; city?: string | null;
};
export type CompanyBuyerRow = { userId: number; membershipId: number; name: string | null; status: string };
export type CompanyOrderRow = { id: number; buyerName: string | null; buyerUserId: number | null; categoryId: number | null; quantity: number | null; deliveredCount: number | null; status: string; active: boolean | null; /** v426: Menge je Woche oder Monat zählt wie „ohne feste Menge“ – sie endet nie */ quantityPeriod?: string | null };
export type CompanyPlatforms = { buyerUserIds: number[]; buyerNames: string[] };
export type CompanyFilter = { from?: Date; until?: Date; categoryIds?: number[] | null; now?: Date };

export type CompanyBucketUnit = "day" | "week" | "month";
export type CompanyOrders = { open: number; remaining: number; unlimited: number };
export type CompanyCustomer = {
  key: string; name: string; membershipId: number | null; userId: number | null;
  /** ausgelieferte Leads (je Lead einmal) · gesendet inkl. vorab abgelehnt · vorab abgelehnt · reklamiert (ohne abgelehnte Reklamationen) */
  leads: number; pushed: number; rejected: number; claims: number;
  revenue: number; avgPrice: number | null; share: number;
  /** Leads im gleich langen Zeitraum davor – null ohne festen Zeitraum */
  previousLeads: number | null;
  categories: Array<{ categoryId: number | null; leads: number }>;
  /** erste und letzte Lieferung überhaupt (nicht nur im Zeitraum) */
  firstAt: Date | null; lastAt: Date | null; isNew: boolean;
  /** Leads je Abschnitt der Zeitleiste (Tag, Woche oder Monat) */
  series: number[];
  orders: CompanyOrders;
};
export type CompanyReport = {
  totals: { customers: number; known: number; newCustomers: number; leads: number; deliveries: number; pushed: number; rejected: number; claims: number; revenue: number; avgPrice: number | null; openOrders: number; remaining: number; unlimitedOrders: number; waiting: number };
  previous: { leads: number; revenue: number; customers: number; claims: number } | null;
  unit: CompanyBucketUnit;
  timeline: Array<{ key: string; label: string; title: string; leads: number; revenue: number; top: Array<{ name: string; leads: number }> }>;
  customers: CompanyCustomer[];
  categories: Array<{ categoryId: number | null; leads: number; revenue: number; customers: number }>;
  recent: Array<{ leadId: number; publicId: string | null; name: string; place: string; categoryId: number | null; buyerName: string; price: number; at: Date; result: string; claimed: boolean }>;
  /** Firmenkunden mit offener Bestellung, die im Zeitraum nichts bekommen haben – die am längsten wartenden zuerst */
  waiting: Array<{ key: string; name: string; membershipId: number | null; orders: number; remaining: number; unlimited: number; lastAt: Date | null }>;
};

const SENT = new Set(["angeboten", "angenommen", "abgelehnt", "reklamiert"]);
const SHIPPED = new Set(["angeboten", "angenommen", "reklamiert"]);
const PAID = new Set(["angeboten", "angenommen"]);
const OPEN_ORDER = new Set(["offen", "aktiv"]);
const DAY = 86_400_000;
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS = ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."];
export const companyKey = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();
const round = (value: number) => Math.round(value * 100) / 100;
const asDate = (value: Date | string) => (value instanceof Date ? value : new Date(value));
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const dayAfter = (day: string, days = 1) => new Date(noon(day).getTime() + days * DAY).toISOString().slice(0, 10);
const mondayOf = (day: string) => { const at = noon(day); return dayAfter(day, -((at.getUTCDay() + 6) % 7)); };
const shortDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const longDay = (day: string) => `${WEEKDAYS[noon(day).getUTCDay()]} ${shortDay(day)}${day.slice(0, 4)}`;

/** Abschnitte der Zeitleiste: bis 62 Tage je Tag, bis 70 Wochen je Woche, sonst je Monat – lückenlos, auch Abschnitte ohne Leads. */
export function companyBuckets(start: Date, end: Date): { unit: CompanyBucketUnit; buckets: Array<{ key: string; label: string; title: string }>; keyOf: (at: Date) => string } {
  const first = berlinDay(start); const last = berlinDay(end < start ? start : end);
  const days = Math.round((noon(last).getTime() - noon(first).getTime()) / DAY) + 1;
  const unit: CompanyBucketUnit = days <= 62 ? "day" : days <= 7 * 70 ? "week" : "month";
  const keyOf = (at: Date) => { const day = berlinDay(at); return unit === "day" ? day : unit === "week" ? mondayOf(day) : day.slice(0, 7); };
  const buckets: Array<{ key: string; label: string; title: string }> = [];
  if (unit === "month") {
    let year = Number(first.slice(0, 4)); let month = Number(first.slice(5, 7));
    const stop = last.slice(0, 7);
    for (let guard = 0; guard < 600; guard += 1) {
      const key = `${year}-${String(month).padStart(2, "0")}`;
      buckets.push({ key, label: `${MONTHS[month - 1].slice(0, 3)} ${String(year).slice(2)}`, title: `${MONTHS[month - 1]} ${year}` });
      if (key >= stop) break;
      month += 1; if (month > 12) { month = 1; year += 1; }
    }
  } else {
    const step = unit === "day" ? 1 : 7; let day = unit === "day" ? first : mondayOf(first); const stop = unit === "day" ? last : mondayOf(last);
    for (let guard = 0; guard < 600 && day <= stop; guard += 1) {
      buckets.push(unit === "day" ? { key: day, label: shortDay(day), title: longDay(day) } : { key: day, label: `ab ${shortDay(day)}`, title: `Woche ab ${longDay(day)}` });
      day = dayAfter(day, step);
    }
  }
  return { unit, buckets, keyOf };
}

export function computeCompanyReport(input: { deliveries: CompanyDeliveryRow[]; buyers: CompanyBuyerRow[]; orders: CompanyOrderRow[]; platforms: CompanyPlatforms }, filter: CompanyFilter = {}): CompanyReport {
  const now = filter.now ?? new Date();
  const platformIds = new Set(input.platforms.buyerUserIds); const platformNames = new Set(input.platforms.buyerNames.map(companyKey).filter(Boolean));
  const isPlatform = (userId: number | null | undefined, name: string | null | undefined) => (userId !== null && userId !== undefined && platformIds.has(userId)) || platformNames.has(companyKey(name));
  const categoryIds = filter.categoryIds?.length ? new Set(filter.categoryIds) : null;
  const inCategories = (categoryId: number | null) => !categoryIds || (categoryId !== null && categoryIds.has(categoryId));
  const inRange = (at: Date) => (!filter.from || at >= filter.from) && (!filter.until || at <= filter.until);
  // „Gesamt“ und „Erstellt vor“ beginnen 1970 – das ist kein Anfang: dann kein Vorzeitraum, keine „neuen“ Kunden, die Zeitleiste beginnt mit der ersten Lieferung
  const start = filter.from && filter.from.getTime() >= Date.UTC(2000, 0, 1) ? filter.from : undefined;
  const previousRange = start && filter.until ? { from: new Date(start.getTime() - (filter.until.getTime() - start.getTime()) - 1), until: new Date(start.getTime() - 1) } : null;
  const inPrevious = (at: Date) => Boolean(previousRange) && at >= previousRange!.from && at <= previousRange!.until;
  const claimed = (row: CompanyDeliveryRow) => (row.claimId ? row.claimStatus !== "abgelehnt" : row.result === "reklamiert");

  // Namen und Konten: Ein Firmenkunde heißt wie in seinen Auslieferungen (z. B. die Firma); sein Käufer-Konto (oft mit dem Namen einer Person)
  // wird darüber zugeordnet – auch seine Bestellungen. Ohne Auslieferung gilt der Name der Bestellung bzw. des Kontos.
  const membershipByUser = new Map<number, CompanyBuyerRow>(); const membershipByKey = new Map<string, CompanyBuyerRow>();
  for (const buyer of input.buyers) { membershipByUser.set(buyer.userId, buyer); const key = companyKey(buyer.name); if (key && !membershipByKey.has(key)) membershipByKey.set(key, buyer); }
  const displayName = new Map<string, string>(); const userOfKey = new Map<string, number>(); const keyByUser = new Map<number, string>();
  const rows = input.deliveries.filter((row) => SENT.has(row.result) && inCategories(row.categoryId) && !isPlatform(row.buyerUserId, row.buyerName) && companyKey(row.buyerName))
    .map((row) => ({ ...row, at: asDate(row.occurredAt), key: companyKey(row.buyerName) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const row of rows) { if (!displayName.has(row.key)) displayName.set(row.key, (row.buyerName ?? "").trim()); if (row.buyerUserId && !userOfKey.has(row.key)) userOfKey.set(row.key, row.buyerUserId); if (row.buyerUserId && !keyByUser.has(row.buyerUserId)) keyByUser.set(row.buyerUserId, row.key); }

  // Zeitleiste: vom Anfang des Zeitraums (ohne Anfang: erste Lieferung im Zeitraum) bis zum Ende (ohne Ende: jetzt)
  const current = rows.filter((row) => inRange(row.at));
  const firstShipped = current.find((row) => SHIPPED.has(row.result))?.at;
  const end = filter.until && filter.until < now ? filter.until : now;
  const { unit, buckets, keyOf } = companyBuckets(start ?? firstShipped ?? new Date(end.getTime() - 29 * DAY), end);
  const bucketIndex = new Map(buckets.map((bucket, index) => [bucket.key, index]));

  type Acc = { key: string; leads: Set<number>; pushed: number; rejected: number; claims: number; revenue: number; previous: Set<number>; categories: Map<number | null, Set<number>>; firstAt: Date | null; lastAt: Date | null; series: Array<Set<number>>; orders: CompanyOrders };
  const accounts = new Map<string, Acc>();
  const acc = (key: string): Acc => { let entry = accounts.get(key); if (!entry) { entry = { key, leads: new Set(), pushed: 0, rejected: 0, claims: 0, revenue: 0, previous: new Set(), categories: new Map(), firstAt: null, lastAt: null, series: buckets.map(() => new Set<number>()), orders: { open: 0, remaining: 0, unlimited: 0 } }; accounts.set(key, entry); } return entry; };
  const totalLeads = new Set<number>(); const previousLeads = new Set<number>(); const previousCustomers = new Set<string>();
  let deliveries = 0; let pushed = 0; let rejected = 0; let claims = 0; let revenue = 0; let previousRevenue = 0; let previousClaims = 0;
  const timeline = buckets.map(() => ({ leads: new Set<number>(), revenue: 0, by: new Map<string, number>() }));
  const categories = new Map<number | null, { leads: Set<number>; revenue: number; customers: Set<string> }>();
  const recent: CompanyReport["recent"] = [];

  for (const row of rows) {
    if (filter.until && row.at > filter.until) continue; // nach dem Zeitraum: zählt nirgends (auch nicht als „letzte Lieferung“)
    const shipped = SHIPPED.has(row.result); const price = PAID.has(row.result) ? Number(row.unitPrice ?? 0) || 0 : 0;
    if (shipped) { const entry = acc(row.key); entry.firstAt = entry.firstAt ?? row.at; entry.lastAt = row.at; }
    if (inPrevious(row.at) && shipped) { previousLeads.add(row.leadId); previousCustomers.add(row.key); previousRevenue += price; acc(row.key).previous.add(row.leadId); if (claimed(row)) previousClaims += 1; }
    if (!inRange(row.at)) continue;
    const entry = acc(row.key); entry.pushed += 1; pushed += 1;
    if (row.result === "abgelehnt") { entry.rejected += 1; rejected += 1; continue; }
    deliveries += 1; entry.leads.add(row.leadId); totalLeads.add(row.leadId); entry.revenue += price; revenue += price;
    if (claimed(row)) { entry.claims += 1; claims += 1; }
    const kind = entry.categories.get(row.categoryId) ?? new Set<number>(); kind.add(row.leadId); entry.categories.set(row.categoryId, kind);
    const sparte = categories.get(row.categoryId) ?? { leads: new Set<number>(), revenue: 0, customers: new Set<string>() }; sparte.leads.add(row.leadId); sparte.revenue += price; sparte.customers.add(row.key); categories.set(row.categoryId, sparte);
    const index = bucketIndex.get(keyOf(row.at));
    if (index !== undefined) { entry.series[index].add(row.leadId); const slot = timeline[index]; slot.leads.add(row.leadId); slot.revenue += price; slot.by.set(row.key, (slot.by.get(row.key) ?? 0) + 1); }
    recent.push({ leadId: row.leadId, publicId: row.publicId ?? null, name: [row.firstName, row.lastName].map((part) => (part ?? "").trim()).filter(Boolean).join(" ") || (row.company ?? "").trim() || "Ohne Namen", place: [row.postcode, row.city].map((part) => (part ?? "").trim()).filter(Boolean).join(" "), categoryId: row.categoryId, buyerName: displayName.get(row.key) ?? row.key, price: round(price), at: row.at, result: row.result, claimed: claimed(row) });
  }

  // Bestellungen der Firmenkunden: offen oder aktiv (und nicht ausgeschaltet) – offene Menge = bestellt minus geliefert, ohne Grenze extra
  for (const order of input.orders) {
    if (!OPEN_ORDER.has(order.status) || order.active === false || !inCategories(order.categoryId) || isPlatform(order.buyerUserId, order.buyerName)) continue;
    const key = (order.buyerUserId ? keyByUser.get(order.buyerUserId) : undefined) || companyKey(order.buyerName) || (order.buyerUserId ? companyKey(membershipByUser.get(order.buyerUserId)?.name) : ""); if (!key) continue;
    if (order.buyerUserId && !userOfKey.has(key)) userOfKey.set(key, order.buyerUserId);
    if (!displayName.has(key)) displayName.set(key, (membershipByKey.get(key)?.name ?? order.buyerName ?? "").trim() || key);
    const entry = acc(key); entry.orders.open += 1;
    if (order.quantity === null || order.quantity === undefined || (order.quantityPeriod && order.quantityPeriod !== "einmalig")) entry.orders.unlimited += 1; else entry.orders.remaining += Math.max(0, order.quantity - (order.deliveredCount ?? 0));
  }
  // bekannte Firmenkunden: aktive Käufer-Konten (ohne Plattformen) und alle, die im Zeitraum etwas bekamen oder eine offene Bestellung haben
  const known = new Set<string>();
  for (const buyer of input.buyers) { const key = keyByUser.get(buyer.userId) || companyKey(buyer.name); if (buyer.status === "aktiv" && key && !isPlatform(buyer.userId, buyer.name)) { known.add(key); if (!displayName.has(key)) displayName.set(key, (buyer.name ?? "").trim()); if (!userOfKey.has(key)) userOfKey.set(key, buyer.userId); } }
  for (const entry of Array.from(accounts.values())) if (entry.pushed > 0 || entry.orders.open > 0) known.add(entry.key);

  const memberOf = (key: string) => { const userId = userOfKey.get(key); return (userId ? membershipByUser.get(userId) : undefined) ?? membershipByKey.get(key) ?? null; };
  const inPeriod = (at: Date | null) => Boolean(at && start && inRange(at));
  const customers: CompanyCustomer[] = Array.from(accounts.values()).filter((entry) => entry.pushed > 0).map((entry) => {
    const member = memberOf(entry.key);
    return {
      key: entry.key, name: displayName.get(entry.key) ?? entry.key, membershipId: member?.membershipId ?? null, userId: member?.userId ?? userOfKey.get(entry.key) ?? null,
      leads: entry.leads.size, pushed: entry.pushed, rejected: entry.rejected, claims: entry.claims, revenue: round(entry.revenue), avgPrice: entry.leads.size ? round(entry.revenue / entry.leads.size) : null,
      share: totalLeads.size ? entry.leads.size / totalLeads.size : 0, previousLeads: previousRange ? entry.previous.size : null,
      categories: Array.from(entry.categories, ([categoryId, leads]) => ({ categoryId, leads: leads.size })).sort((a, b) => b.leads - a.leads || (a.categoryId ?? Number.MAX_SAFE_INTEGER) - (b.categoryId ?? Number.MAX_SAFE_INTEGER)),
      firstAt: entry.firstAt, lastAt: entry.lastAt, isNew: inPeriod(entry.firstAt), series: entry.series.map((leads) => leads.size), orders: entry.orders,
    };
  }).sort((a, b) => b.leads - a.leads || b.revenue - a.revenue || b.pushed - a.pushed || a.name.localeCompare(b.name, "de"));
  const waiting = Array.from(accounts.values()).filter((entry) => entry.orders.open > 0 && entry.leads.size === 0).map((entry) => ({ key: entry.key, name: displayName.get(entry.key) ?? entry.key, membershipId: memberOf(entry.key)?.membershipId ?? null, orders: entry.orders.open, remaining: entry.orders.remaining, unlimited: entry.orders.unlimited, lastAt: entry.lastAt }))
    .sort((a, b) => (a.lastAt?.getTime() ?? 0) - (b.lastAt?.getTime() ?? 0) || a.name.localeCompare(b.name, "de"));
  const ordersOf = Array.from(accounts.values()).map((entry) => entry.orders);

  return {
    totals: {
      customers: customers.filter((row) => row.leads > 0).length, known: known.size, newCustomers: customers.filter((row) => row.leads > 0 && row.isNew).length,
      leads: totalLeads.size, deliveries, pushed, rejected, claims, revenue: round(revenue), avgPrice: totalLeads.size ? round(revenue / totalLeads.size) : null,
      openOrders: ordersOf.reduce((sum, row) => sum + row.open, 0), remaining: ordersOf.reduce((sum, row) => sum + row.remaining, 0), unlimitedOrders: ordersOf.reduce((sum, row) => sum + row.unlimited, 0), waiting: waiting.length,
    },
    previous: previousRange ? { leads: previousLeads.size, revenue: round(previousRevenue), customers: previousCustomers.size, claims: previousClaims } : null,
    unit,
    timeline: buckets.map((bucket, index) => ({ ...bucket, leads: timeline[index].leads.size, revenue: round(timeline[index].revenue), top: Array.from(timeline[index].by, ([key, leads]) => ({ name: displayName.get(key) ?? key, leads })).sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name, "de")).slice(0, 3) })),
    customers,
    categories: Array.from(categories, ([categoryId, row]) => ({ categoryId, leads: row.leads.size, revenue: round(row.revenue), customers: row.customers.size })).sort((a, b) => b.leads - a.leads || (a.categoryId ?? Number.MAX_SAFE_INTEGER) - (b.categoryId ?? Number.MAX_SAFE_INTEGER)),
    recent: recent.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10),
    waiting,
  };
}
