/**
 * v538 – Kombi-Leads (PV + Wärmepumpe) in der Vorschau: Spiegel von server/kombi-leads.ts mit dem Demo-Speicher. Regeln und Texte kommen aus
 * shared/kombi-leads.ts. Statt alle 15 Minuten (Zeitplaner am Server) schaut die Vorschau nach, sobald die Karte, die Leads oder die Zahlen darüber
 * geladen werden. Ausgeliefert wird an die erste aktive Auslieferung der Kategorie „Kombi-Leads“ (wie „angenommen“).
 * v552: Verteilung nach Wochentagen wie am Server (releaseByPlan) – aus, bis man sie einschaltet.
 * v562: „Kombi-Leads mitliefern“ (Haken im Kasten „Nachliefern“ einer Auslieferung) – dann gelten deren Tage und Mengen, und die Auslieferung nimmt die
 * Kategorie „Kombi-Leads“ (wie am Server: effectiveKombi, kombiCategoryChange, orderKombiInfo).
 */
import { categoryTier } from "../../../shared/category-order";
import { LEAD_STATUS_LABEL, type LeadStatus } from "../../../shared/lead-status";
import {
  KOMBI_CATEGORY, KOMBI_LATE_DAYS, KOMBI_LOOK_DAYS, KOMBI_MAX_WAIT_DAYS, KOMBI_ORIGIN_GONE, KOMBI_SOURCE_STATUSES, KOMBI_STOP_STATUSES, isKombiCategory, isKombiCopy,
  kombiCopyMetadata, kombiCopyNote, kombiCounts, kombiCreatedNote, kombiLateReason, kombiLinkOf, kombiOriginStopReason, kombiReason, kombiReleaseAt, kombiReleaseNote,
  kombiSourceCategories, kombiStopNote, kombiWaiting, readKombiSettings, type KombiMark, type KombiSettings,
  kombiDueAt, kombiFirstSlot, kombiNextSlot, kombiOfAt, kombiPlanCopyNote, kombiPlanCreatedNote, kombiPlanReleaseNote, kombiPlanToday, kombiSameDay, readKombiPlan, type KombiPlanDay,
} from "../../../shared/kombi-leads";
import { insert, randomId, update, type Row, type Store } from "./store";
import { REFILL_KOMBI_NOT_READY, readRefill, refillKombi, refillKombiReleaseNote, type RefillPlan } from "../../../shared/refill"; // v562

type Handler = (input: any) => unknown;
type Env = { store: () => Store; tenantId: () => number; statusEvent: (leadId: number, previous: string | null, next: string, note: string) => void };
const plain = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {});
const time = (value: unknown) => new Date(value as string | number | Date).getTime();

export function kombiProcedures(env: Env) {
  const T = () => env.store().tables;
  const settingsRow = (): Row => T().tenantSettings.find((row) => row.tenantId === env.tenantId()) ?? insert(env.store(), "tenantSettings", { tenantId: env.tenantId() }) as Row;
  const read = (): KombiSettings => readKombiSettings(settingsRow().kombiLeads);
  const write = (settings: KombiSettings) => { const row = settingsRow(); update(env.store(), "tenantSettings", (item) => item.id === row.id, { kombiLeads: settings }); };
  const categories = () => (T().leadCategories as Row[]).filter((row) => row.tenantId === env.tenantId()) as Array<Row & { name: string; shortcode: string }>;
  const outlets = (categoryId: number) => {
    const configs = T().orderOperationalConfigs as Row[];
    const orders = (T().orders as Row[]).filter((order) => order.tenantId === env.tenantId() && ["offen", "aktiv"].includes(String(order.status))).filter((order) => {
      const config = configs.find((row) => row.orderId === order.id); if (config && config.active === false) return false;
      return order.categoryId === categoryId || (Array.isArray(config?.categoryIds) ? (config!.categoryIds as unknown[]).map(Number) : []).includes(categoryId);
    });
    return { orders: orders.map((order) => ({ id: Number(order.id), orderNumber: String(order.orderNumber), buyerName: String(order.buyerName), buyerUserId: (configs.find((row) => row.orderId === order.id)?.buyerUserId ?? null) as number | null, unitPrice: order.unitPrice })), chains: 0 };
  };

  /** v562: Auslieferungen, die Kombi-Leads mitliefern – laufend und eingeschaltet, die älteste zuerst (wie kombiWithOrders am Server) */
  const withOrders = (): Array<{ orderId: number; orderNumber: string; name: string; buyerName: string; plan: RefillPlan }> => {
    const configs = T().orderOperationalConfigs as Row[];
    return (T().orders as Row[]).filter((order) => order.tenantId === env.tenantId() && ["offen", "aktiv"].includes(String(order.status))).sort((a, b) => Number(a.id) - Number(b.id)).flatMap((order) => {
      const config = configs.find((row) => row.orderId === order.id); if (!config || config.active === false) return [];
      const plan = readRefill(config.advancedFilters); if (!refillKombi(plan)) return [];
      return [{ orderId: Number(order.id), orderNumber: String(order.orderNumber), name: String((order.name as string | null)?.trim() || order.orderNumber), buyerName: String(order.buyerName), plan }];
    });
  };
  /** v562: Liefert eine Auslieferung mit, gilt ihr Plan „Nachliefern“ (wie effectiveKombi am Server) */
  const effective = (settings: KombiSettings) => {
    const via = withOrders()[0] ?? null; if (!via) return { settings, via };
    return { settings: { ...settings, plan: via.plan.on ? { enabled: true, days: via.plan.days.map((day) => ({ weekday: day.day, amount: day.amount })) } : { ...settings.plan, enabled: false } }, via };
  };

  /** Neue Kombi-Leads anlegen und fällige ausliefern – wie runKombiLeads am Server. */
  function run(now = new Date()) {
    const own = read(); if (!own.categoryId) return;
    const { settings, via } = effective(own); // v562
    const all = categories(); const kombi = all.find((row) => row.id === settings.categoryId); if (!kombi) return;
    if (settings.enabled && settings.since) {
      const sources = kombiSourceCategories(all, kombi.id).map((row) => row.id); const look = now.getTime() - KOMBI_LOOK_DAYS * 86_400_000; const since = time(settings.since);
      const candidates = (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId() && (lead.kind ?? "verkauf") === "verkauf" && sources.includes(Number(lead.categoryId)) && (KOMBI_SOURCE_STATUSES as readonly string[]).includes(String(lead.status)) && time(lead.createdAt) >= since && (time(lead.createdAt) >= look || time(lead.updatedAt ?? lead.createdAt) >= look) && !kombiLinkOf(lead.metadata) && !isKombiCopy(lead.metadata));
      for (const lead of candidates) {
        const why = kombiReason(lead.metadata); if (!why) continue;
        const releaseAt = kombiReleaseAt(lead.createdAt as Date, settings.waitDays).toISOString();
        const plannedAt = settings.plan.enabled ? kombiFirstSlot(settings.plan, lead.createdAt as Date).toISOString() : null; // v552
        const mark: KombiMark = { of: Number(lead.id), ofPublicId: String(lead.publicId), ofCategory: String(all.find((row) => row.id === lead.categoryId)?.name ?? ""), why, createdAt: now.toISOString(), releaseAt, waitDays: settings.waitDays, releasedAt: null, stoppedAt: null, stopReason: null, ofAt: new Date(lead.createdAt as Date).toISOString(), plannedAt };
        const publicId = randomId(8);
        const copy = insert(env.store(), "leads", { tenantId: lead.tenantId, publicId, categoryId: kombi.id, firstName: lead.firstName ?? null, lastName: lead.lastName ?? null, email: lead.email ?? null, phone: lead.phone ?? null, postcode: lead.postcode ?? null, city: lead.city ?? null, country: lead.country ?? "DE", supplierId: lead.supplierId ?? null, supplierName: lead.supplierName ?? null, assignedUserId: null, status: "genehmigt", kind: "verkauf", cost: "0.00", metadata: kombiCopyMetadata(lead.metadata, mark), company: lead.company ?? null, listName: lead.listName ?? null, inPipeline: lead.inPipeline ?? true, createdAt: now, updatedAt: now });
        update(env.store(), "leads", (row) => row.id === lead.id, { metadata: { ...plain(lead.metadata), kombiLead: { leadId: copy.id, publicId, at: now.toISOString(), releaseAt: kombiDueAt(mark) } } });
        env.statusEvent(Number(lead.id), String(lead.status), String(lead.status), plannedAt ? kombiPlanCreatedNote(publicId, mark, settings.plan) : kombiCreatedNote(publicId, mark, settings.waitDays));
        env.statusEvent(copy.id, null, "genehmigt", plannedAt ? kombiPlanCopyNote(mark, settings.plan) : kombiCopyNote(mark));
      }
    }
    // v552: Tag der Verteilung an wartende Kombi-Leads (an) – oder wieder weg (aus)
    planWaiting(settings, false);
    // Fällige ausliefern
    const due = (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId()).map((lead) => ({ lead, mark: kombiWaiting(lead.metadata, String(lead.status)) })).filter((item): item is { lead: Row; mark: KombiMark } => Boolean(item.mark && time(settings.plan.enabled ? kombiDueAt(item.mark) : item.mark.releaseAt) <= now.getTime()))
      .sort((a, b) => settings.plan.enabled ? kombiOfAt(a.mark).localeCompare(kombiOfAt(b.mark)) || Number(a.lead.id) - Number(b.lead.id) : 0);
    // v552: Verteilung – wie viele heute noch dürfen (der Rest: alle), wohin ein voller Tag rückt
    const today = settings.plan.enabled ? kombiPlanToday(settings.plan, now) : null;
    const releasedToday = today?.plan ? (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId() && kombiSameDay(kombiWaitingOrMark(lead)?.releasedAt, today.day)).length : 0;
    let left = today?.plan && today.open ? (today.plan.amount === null ? Number.POSITIVE_INFINITY : Math.max(0, today.plan.amount - releasedToday)) : 0;
    const nextSlot = settings.plan.enabled ? kombiNextSlot(settings.plan, now).toISOString() : null;
    for (const { lead, mark } of due) {
      const stop = (reason: string, deactivate: boolean) => { update(env.store(), "leads", (row) => row.id === lead.id, { metadata: { ...plain(lead.metadata), kombi: { ...mark, stoppedAt: now.toISOString(), stopReason: reason } }, ...(deactivate ? { status: "deaktiviert" } : {}) }); env.statusEvent(Number(lead.id), String(lead.status), deactivate ? "deaktiviert" : String(lead.status), kombiStopNote(reason)); };
      const origin = (T().leads as Row[]).find((row) => row.id === mark.of);
      if (!origin) { stop(KOMBI_ORIGIN_GONE, true); continue; }
      if ((KOMBI_STOP_STATUSES as readonly string[]).includes(String(origin.status))) { stop(kombiOriginStopReason(String(origin.publicId), LEAD_STATUS_LABEL[origin.status as LeadStatus] ?? String(origin.status)), true); continue; }
      const outlet = outlets(Number(lead.categoryId)).orders[0];
      if (settings.plan.enabled) {
        if (!outlet) { if (now.getTime() - time(kombiDueAt(mark)) > KOMBI_LATE_DAYS * 86_400_000) stop(kombiLateReason(KOMBI_LATE_DAYS), false); continue; }
        if (left > 0 && today?.plan) { left -= 1; releaseOne(lead, mark, outlet, via ? refillKombiReleaseNote(mark.ofPublicId, today.plan, via.name) : kombiPlanReleaseNote(mark, today.plan), now); continue; }
        if (nextSlot && mark.plannedAt !== nextSlot) update(env.store(), "leads", (row) => row.id === lead.id, { metadata: { ...plain(lead.metadata), kombi: { ...mark, plannedAt: nextSlot } } });
        continue;
      }
      if (now.getTime() - time(mark.releaseAt) > KOMBI_LATE_DAYS * 86_400_000) { stop(kombiLateReason(KOMBI_LATE_DAYS), false); continue; }
      if (!outlet) continue; // keine Auslieferung für Kombi-Leads – wartet
      releaseOne(lead, mark, outlet, kombiReleaseNote(mark), now);
    }
  }
  const kombiWaitingOrMark = (lead: Row) => (lead.metadata && typeof lead.metadata === "object" ? (lead.metadata as { kombi?: { releasedAt?: string | null } }).kombi ?? null : null);
  function releaseOne(lead: Row, mark: KombiMark, outlet: ReturnType<typeof outlets>["orders"][number], note: string, now: Date) {
    update(env.store(), "leads", (row) => row.id === lead.id, { metadata: { ...plain(lead.metadata), kombi: { ...mark, releasedAt: now.toISOString() } } });
    env.statusEvent(Number(lead.id), "genehmigt", "genehmigt", note);
    insert(env.store(), "leadDeliveries", { tenantId: env.tenantId(), leadId: lead.id, chainId: null, stopId: null, orderId: outlet.id, buyerName: outlet.buyerName, unitPrice: outlet.unitPrice ?? "0.00", result: "angenommen", windowEndsAt: null, acceptedAt: now, skipReason: null, claimId: null, occurredAt: now });
    update(env.store(), "leads", (row) => row.id === lead.id, { status: "zugewiesen", assignedUserId: outlet.buyerUserId, assignedAt: now });
    update(env.store(), "orders", (row) => row.id === outlet.id, { deliveredCount: Number((T().orders as Row[]).find((row) => row.id === outlet.id)?.deliveredCount ?? 0) + 1 });
    env.statusEvent(Number(lead.id), "genehmigt", "zugewiesen", `Ausgeliefert an ${outlet.buyerName} (Auslieferung ${outlet.orderNumber}).`);
  }
  /** v552: wie planWaiting am Server – Tag der Verteilung an wartende Kombi-Leads (an) oder wieder weg (aus); `reset`: nach dem Ändern des Plans alle neu */
  function planWaiting(settings: KombiSettings, reset: boolean) {
    for (const lead of (T().leads as Row[]).filter((row) => row.tenantId === env.tenantId())) {
      const mark = kombiWaiting(lead.metadata, String(lead.status)); if (!mark) continue;
      const plannedAt = settings.plan.enabled ? (!reset && mark.plannedAt ? mark.plannedAt : kombiFirstSlot(settings.plan, kombiOfAt(mark)).toISOString()) : null;
      if (plannedAt !== mark.plannedAt) update(env.store(), "leads", (row) => row.id === lead.id, { metadata: { ...plain(lead.metadata), kombi: { ...mark, plannedAt } } });
    }
  }

  /** Kombi-Leads, die geplant warten (noch nicht fällig). */
  const held = (now = new Date()) => (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId() && (() => { const mark = kombiWaiting(lead.metadata, String(lead.status)); return Boolean(mark && time(kombiDueAt(mark) /* v552 */) > now.getTime()); })());

  const procedures: Record<string, Handler> = {
    "leadops.kombiOverview": () => {
      run(); const settings = read(); const all = categories(); const category = settings.categoryId ? all.find((row) => row.id === settings.categoryId) ?? null : null;
      const sources = kombiSourceCategories(all, category ? Number(category.id) : null).map((row) => ({ id: Number(row.id), name: String(row.name) }));
      if (!category) return { settings: { ...settings, enabled: false }, category: null, sources, counts: kombiCounts([]), outlets: { orders: [], chains: 0 }, withOrders: [] };
      const rows = (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId() && lead.categoryId === category.id).map((lead) => ({ status: String(lead.status), metadata: lead.metadata }));
      const found = outlets(Number(category.id));
      return { settings, category: { id: Number(category.id), name: String(category.name), shortcode: String(category.shortcode), emoji: category.emoji ?? null, color: category.color ?? null }, sources, counts: kombiCounts(rows), outlets: { orders: found.orders.map((row) => ({ orderNumber: row.orderNumber, buyerName: row.buyerName })), chains: found.chains }, withOrders: withOrders() /* v562 */ };
    },
    "leadops.kombiSetup": () => {
      const now = new Date(); const current = read(); const all = categories();
      let category = (current.categoryId ? all.find((row) => row.id === current.categoryId) : undefined) ?? all.find((row) => String(row.shortcode).toUpperCase() === KOMBI_CATEGORY.shortcode) ?? all.find((row) => !row.isTemplate && isKombiCategory(row));
      let created = false;
      if (!category) {
        category = insert(env.store(), "leadCategories", { tenantId: env.tenantId(), shortcode: KOMBI_CATEGORY.shortcode, name: KOMBI_CATEGORY.name, emoji: KOMBI_CATEGORY.emoji, color: KOMBI_CATEGORY.color, multisaleMax: 1, defaultLeadPrice: null, geocodingRequired: true, marketplaceEnabled: false, pipelineType: "Sales-Pipeline", offerDescription: KOMBI_CATEGORY.offerDescription, isTemplate: false, status: "aktiv", createdAt: now, updatedAt: now }) as Row & { name: string; shortcode: string };
        created = true;
        const usable = all.filter((row) => !row.isTemplate && !isKombiCategory(row));
        const sources = [usable.find((row) => categoryTier(row) === 0), usable.find((row) => categoryTier(row) === 1)].filter((row): row is Row & { name: string; shortcode: string } => Boolean(row));
        const seen = new Set<string>(); let order = 0;
        for (const source of sources) for (const field of (T().categoryFields as Row[]).filter((row) => row.categoryId === source.id).sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder))) {
          if (seen.has(String(field.fieldKey))) continue; seen.add(String(field.fieldKey));
          insert(env.store(), "categoryFields", { tenantId: env.tenantId(), categoryId: category.id, label: field.label, fieldKey: field.fieldKey, fieldType: field.fieldType, options: field.options ?? null, required: false, visible: field.visible ?? true, sortOrder: order++, createdAt: now, updatedAt: now });
        }
      }
      write({ enabled: true, categoryId: Number(category.id), waitDays: current.waitDays, since: current.enabled && current.since && current.categoryId === category.id ? current.since : now.toISOString(), plan: current.plan });
      return { success: true as const, categoryId: Number(category.id), created };
    },
    "leadops.kombiSave": (input: { enabled?: boolean; waitDays?: number; plan?: { enabled?: boolean; days?: KombiPlanDay[] } } | undefined) => {
      const current = read(); if (!current.categoryId) throw new Error("Kombi-Leads sind noch nicht eingerichtet.");
      const enabled = input?.enabled ?? current.enabled; const waitDays = input?.waitDays === undefined ? current.waitDays : Math.max(1, Math.min(KOMBI_MAX_WAIT_DAYS, Math.round(Number(input.waitDays))));
      const plan = input?.plan ? readKombiPlan({ enabled: input.plan.enabled ?? current.plan.enabled, days: input.plan.days ?? current.plan.days }) : current.plan; // v552
      const next: KombiSettings = { ...current, enabled, waitDays, since: enabled && !current.enabled ? new Date().toISOString() : current.since, plan };
      write(next); if (input?.plan && JSON.stringify(plan) !== JSON.stringify(current.plan)) planWaiting(effective(next).settings /* v562 */, true);
      return { success: true as const, settings: next };
    },
  };
  /** Zahlen über den Leads: geplant wartende Kombi-Leads sind nicht „bereit zum Ausliefern“ (wie am Server). */
  const adjustOverview = (result: unknown) => {
    if (!result || typeof result !== "object") return result;
    const heldRows = held(); const waiting = heldRows.length; const value = result as { ready?: number; hints?: Array<{ kind: string; leads: number; categories: string[]; categoryIds: number[] }> };
    // Hinweise („kann nicht raus“ …) nur für Leads, die wirklich warten – nicht für Kombi-Leads vor ihrem Tag
    const heldIds = new Set(heldRows.map((lead) => lead.id));
    const open = (categoryId: number) => (T().leads as Row[]).filter((lead) => lead.tenantId === env.tenantId() && lead.categoryId === categoryId && lead.status === "genehmigt" && !heldIds.has(lead.id)).length;
    // nur Hinweise mit Kategorien, in denen Kombi-Leads warten, werden angepasst – alle anderen (z. B. „fehler“ ohne Kategorie) bleiben, wie sie sind
    const hints = (value.hints ?? []).flatMap((hint) => {
      const heldHere = heldRows.filter((lead) => (hint.categoryIds ?? []).includes(Number(lead.categoryId))).length; if (!heldHere) return [hint];
      const keep = hint.categoryIds.map((id, index) => ({ id, name: hint.categories[index] })).filter((item) => open(item.id) > 0);
      const leads = Math.max(0, hint.leads - heldHere); if (!leads || !keep.length) return [];
      return [{ ...hint, leads, categoryIds: keep.map((item) => item.id), categories: keep.map((item) => item.name).filter((name): name is string => typeof name === "string") }];
    });
    return { ...(result as object), ready: Math.max(0, Number(value.ready ?? 0) - waiting), kombiWaiting: waiting, ...(value.hints ? { hints } : {}) };
  };
  const adjustPeriod = (result: unknown, input: { from?: Date | string | null; to?: Date | string | null } | undefined) => {
    if (!result || typeof result !== "object") return result;
    const from = input?.from ? time(input.from) : null; const to = input?.to ? time(input.to) : null;
    const kombiWaiting = held().filter((lead) => (from === null || time(lead.createdAt) >= from) && (to === null || time(lead.createdAt) <= to)).length;
    return kombiWaiting ? { ...(result as object), kombiWaiting } : result;
  };
  /** v540: Liste zur Kachel „Nicht ausgeliefert“ – ohne Kombi-Leads, die geplant warten (wie am Server). */
  const listWithoutWaiting = async (list: Handler, input: any) => {
    if (!input?.withoutKombiWaiting) return list(input);
    const heldIds = new Set(held().map((lead) => String(lead.publicId))); const rest = { ...input, withoutKombiWaiting: undefined };
    if (!heldIds.size) return list(rest);
    const page = Math.max(1, Number(input.page) || 1);
    const all = await list({ ...rest, page: 1, pageSize: 100000 }) as { rows: Array<{ publicId?: string }>; total: number; page: number; pageCount: number };
    const rows = all.rows.filter((row) => !heldIds.has(String(row.publicId)));
    const pageSize = Number(input.pageSize) === -1 ? Math.max(1, rows.length) : Number(input.pageSize) || 25; // v585: „Alle“ (-1) zeigt alle – vorher fiel die letzte Zeile weg
    return { ...all, rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageCount: Math.max(1, Math.ceil(rows.length / pageSize)) };
  };
  /**
   * v562: Auslieferung öffnen und speichern – der Haken „Kombi-Leads mitliefern“ (wie orderKombiInfo und kombiCategoryChange am Server): gesetzt → die
   * Kategorie „Kombi-Leads“ kommt dazu; entfernt → sie fällt wieder heraus. Danach bekommen wartende Kombi-Leads ihren Tag neu.
   */
  const wrapOrders = (all: Record<string, Handler>) => {
    const open = all["leadops.getOrderWorkspace"]; const save = all["leadops.saveOrderWorkspace"];
    if (open) all["leadops.getOrderWorkspace"] = async (input: { orderId?: number } | undefined) => {
      const out = await open(input) as Record<string, unknown>; const settings = read();
      return { ...out, kombi: { ready: Boolean(settings.categoryId), enabled: settings.enabled, waitDays: settings.waitDays, categoryId: settings.categoryId, others: withOrders().filter((order) => order.orderId !== Number(input?.orderId)).map(({ orderNumber, name, buyerName }) => ({ orderNumber, name, buyerName })) } };
    };
    if (save) all["leadops.saveOrderWorkspace"] = async (input: { orderId: number; categoryId: number; categoryIds: number[]; advancedFilters?: { refill?: { kombi?: boolean } } }) => {
      const config = (T().orderOperationalConfigs as Row[]).find((row) => row.orderId === input.orderId);
      const before = refillKombi(readRefill(config?.advancedFilters)); const refill = input.advancedFilters?.refill; const now = refill === undefined ? before : refill.kombi === true;
      if (!now && !before) return save(input);
      const settings = read();
      if (!settings.categoryId) { if (now) throw new Error(REFILL_KOMBI_NOT_READY); return save(input); }
      const kombiId = settings.categoryId; const without = input.categoryIds.filter((id) => id !== kombiId);
      const categoryIds = now ? (input.categoryIds.includes(kombiId) ? input.categoryIds : [...input.categoryIds, kombiId]) : without.length && input.categoryId !== kombiId ? without : input.categoryIds;
      const result = await save({ ...input, categoryIds });
      planWaiting(effective(read()).settings, true);
      return result;
    };
  };
  return { procedures, run, adjustOverview, adjustPeriod, listWithoutWaiting, wrapOrders };
}
