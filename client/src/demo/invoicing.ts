/**
 * Rechnungen im Chat-Build (Version 393) – Spiegel von server/invoicing.ts mit dem Demo-Speicher.
 * lexoffice wird hier nur simuliert: Es geht nichts an lexoffice, und ein eingegebener Schlüssel wird weder gespeichert noch angezeigt.
 */
import { SAVED_SECRET } from "../../../shared/credentials";
import { buildInvoicePdf, invoiceFileName } from "../../../shared/invoice-pdf";
import { berlinMidnight, berlinParts, billingLines, dueDateOf, DUNNING_LABEL, euro, formatDate, formatInvoiceNumber, invoiceState, invoiceTotals, lexofficeInvoiceLink, MAX_DUNNING, missingIssuerFields, missingRecipientFields, money, monthLabel, nextInvoiceSequence, normalizeProfile, periodLabel, round2, suggestTaxMode, type BillableDelivery, type InvoiceItemInput, type InvoiceProfile, type TaxMode } from "../../../shared/invoices";
import { insert, remove, update, type Row, type Store } from "./store";

type Env = { store: () => Store; tenantId: () => number; actorId: () => number; effectiveUserId: () => number };
type Handler = (input: any) => unknown;
const PREPAID: Record<string, string> = { vorkasse: "Guthaben", karte_pro_lead: "Karte", sepa_pro_lead: "SEPA-Lastschrift" };
const fail = (message: string): never => { throw new Error(message); };
const shortId = (id: number) => `#${String(id).padStart(6, "0")}`;
const clip = (value: unknown, max: number) => { const text = String(value ?? "").trim(); return text ? text.slice(0, max) : null; };
const validEmail = (value: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "").trim());
const draftNumber = () => `ENTWURF-${Math.random().toString(36).slice(2, 12).toUpperCase()}`;

export function invoicingProcedures(env: Env): Record<string, Handler> {
  const T = () => env.store().tables;
  const settingsRow = (): Row => T().tenantSettings.find((row) => row.tenantId === env.tenantId()) ?? insert(env.store(), "tenantSettings", { tenantId: env.tenantId(), invoicePrefix: "RE", vatRate: "19.00", lexofficeAutoSync: false, lexofficeFinalize: true }) as Row;
  const profileOf = (row: Row): InvoiceProfile => normalizeProfile(row.invoiceProfile, { email: row.supportEmail ?? "", website: row.websiteUrl ?? "", company: row.senderName ?? "" });
  const lexStatus = (row: Row) => ({ connected: Boolean(row.lexofficeApiKey), keySaved: row.lexofficeApiKey ? SAVED_SECRET : "", company: row.lexofficeCompany ?? null, connectedAt: row.lexofficeConnectedAt ?? null, autoSync: Boolean(row.lexofficeAutoSync), finalize: row.lexofficeFinalize !== false, lastSyncAt: row.lexofficeLastSyncAt ?? null, lastError: row.lexofficeLastError ?? null, simulated: true });
  const invoiceOf = (id: number): Row => T().invoices.find((row) => row.id === id && row.tenantId === env.tenantId()) ?? fail("Rechnung nicht gefunden.");
  const itemsOf = (id: number) => T().invoiceItems.filter((row) => row.invoiceId === id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id);
  const itemInput = (item: Row): InvoiceItemInput & { lineNet: number } => ({ kind: item.kind ?? "leistung", title: item.title, description: item.description ?? null, quantity: Number(item.quantity), unitName: item.unitName ?? null, unitPrice: money(item.unitPrice), categoryId: item.categoryId ?? null, lineNet: money(item.lineNet) });
  const note = (invoiceId: number, kind: string, title: string) => insert(env.store(), "invoiceEvents", { tenantId: env.tenantId(), invoiceId, kind, title: title.slice(0, 240), actorUserId: env.actorId() });
  const listRow = (row: Row, now = new Date()) => { const state = invoiceState({ status: row.status, kind: row.kind, amount: row.amount, paidAmount: row.paidAmount, dueAt: row.dueAt }, now); return { id: row.id, invoiceNumber: row.invoiceNumber, draft: row.status === "entwurf", kind: (row.kind ?? "rechnung") as "rechnung" | "gutschrift" | "storno", membershipId: row.membershipId ?? null, recipientName: row.recipientName, recipientCompany: row.recipientCompany ?? null, recipientEmail: row.recipientEmail ?? null, invoiceDate: row.invoiceDate ?? null, dueAt: row.dueAt ?? null, createdAt: row.createdAt, periodStart: row.periodStart ?? null, periodEnd: row.periodEnd ?? null, netAmount: money(row.netAmount), taxAmount: money(row.taxAmount), amount: money(row.amount), paidAmount: money(row.paidAmount), status: state.status, open: state.open, daysOverdue: state.daysOverdue, dueInDays: state.dueInDays, dunningLevel: row.dunningLevel ?? 0, source: row.source ?? "manuell", sentAt: row.sentAt ?? null, lexofficeId: row.lexofficeId ?? null, lexofficeNumber: row.lexofficeNumber ?? null, lexofficeError: row.lexofficeError ?? null, relatedInvoiceId: row.relatedInvoiceId ?? null }; };
  const writeItems = (invoiceId: number, items: InvoiceItemInput[]) => {
    remove(env.store(), "invoiceItems", (row) => row.invoiceId === invoiceId);
    items.forEach((item, index) => { const quantity = item.kind === "text" ? 0 : Number(item.quantity) || 0; const unitPrice = item.kind === "text" ? 0 : money(item.unitPrice); insert(env.store(), "invoiceItems", { tenantId: env.tenantId(), invoiceId, position: index + 1, kind: item.kind ?? (unitPrice < 0 ? "gutschrift" : "leistung"), title: String(item.title).trim().slice(0, 200), description: clip(item.description, 500), quantity: quantity.toFixed(3), unitName: clip(item.unitName, 32), unitPrice: unitPrice.toFixed(2), lineNet: round2(quantity * unitPrice).toFixed(2), categoryId: item.categoryId ?? null }); });
  };
  const unlink = (invoiceId: number) => { update(env.store(), "leadDeliveries", (row) => row.invoiceId === invoiceId, { invoiceId: null }); update(env.store(), "leadDeliveries", (row) => row.creditInvoiceId === invoiceId, { creditInvoiceId: null }); };
  const assignNumber = (invoiceId: number, date: Date) => { const settings = settingsRow(); const profile = profileOf(settings); const numbers = T().invoices.filter((row) => row.tenantId === env.tenantId()).map((row) => String(row.invoiceNumber)); const number = formatInvoiceNumber(settings.invoicePrefix ?? "RE", date, nextInvoiceSequence(numbers, settings.invoicePrefix ?? "RE", date, profile.numberFormat, profile.nextNumber), profile.numberFormat); update(env.store(), "invoices", (row) => row.id === invoiceId, { invoiceNumber: number }); return number; };
  const membershipInfo = (membershipId: number) => {
    const membership = T().memberships.find((row) => row.id === membershipId) ?? fail("Kunde nicht gefunden."); const user = T().users.find((row) => row.id === membership.userId) ?? fail("Kunde nicht gefunden.");
    const settings = T().memberOperationalSettings.find((row) => row.membershipId === membershipId); const tenantRow = settingsRow(); const profile = profileOf(tenantRow); const country = String(user.billingCountry || "DE").toUpperCase();
    return { membershipId, recipientName: user.name ?? user.email ?? "Kunde", recipientCompany: user.company ?? null, recipientStreet: user.billingStreet ?? null, recipientPostalCode: user.billingPostalCode ?? null, recipientCity: user.billingCity ?? null, recipientCountry: country, recipientEmail: (settings?.notifyInvoices && settings?.notifyInvoicesEmail) || user.email || null, recipientVatId: user.billingVatId ?? null, taxRate: settings?.taxRatePercent !== null && settings?.taxRatePercent !== undefined ? Number(settings.taxRatePercent) : Number(tenantRow.vatRate ?? 19), taxMode: suggestTaxMode({ country, vatId: user.billingVatId, smallBusiness: profile.smallBusiness }), paymentTermsDays: settings?.paymentTermsDays ?? profile.paymentTermsDays, paymentMode: settings?.paymentMode ?? "standard", lexofficeContactId: settings?.lexofficeContactId ?? null };
  };
  const deliveriesOf = (user: Row): BillableDelivery[] => {
    const orderIds = new Set(T().orderOperationalConfigs.filter((config) => config.buyerUserId === user.id).map((config) => config.orderId));
    const stopOwner = (stopId: number | null | undefined) => (stopId ? T().deliveryStops.find((stop) => stop.id === stopId)?.buyerUserId ?? null : null);
    const buyerName = user.company ?? user.name ?? "Käufer";
    // v396: Leads aus Shop-Paketen sind beim Buchen bezahlt – der Abrechnungslauf rechnet sie nicht noch einmal ab; v397: „Je Lead“ wöchentlich / alle 2 Wochen rechnet der Shop selbst ab
    const prepaid = new Set((T().shopOrders ?? []).filter((row) => row.tenantId === env.tenantId() && row.orderId && (row.paymentModel === "prepaid" || (row.paymentModel === "per_lead" && (row.billingInterval === "weekly" || row.billingInterval === "biweekly")))).map((row) => row.orderId));
    return T().leadDeliveries.filter((row) => { if (row.orderId && prepaid.has(row.orderId)) return false; const owner = stopOwner(row.stopId); return Boolean((row.orderId && orderIds.has(row.orderId) && (!owner || owner === user.id)) || (row.stopId && owner === user.id) || (!row.orderId && !row.stopId && row.buyerName === buyerName)); })
      .map((row) => { const lead = T().leads.find((item) => item.id === row.leadId); const category = lead ? T().leadCategories.find((item) => item.id === lead.categoryId) : undefined; return { id: Number(row.id), leadId: Number(row.leadId), result: String(row.result), unitPrice: row.unitPrice ?? 0, occurredAt: row.occurredAt, categoryId: category?.id ?? null, categoryName: category?.name ?? "Leads", invoiceId: row.invoiceId ?? null, creditInvoiceId: row.creditInvoiceId ?? null }; });
  };
  const detail = (id: number) => {
    const row = invoiceOf(id); const settings = settingsRow();
    const related = T().invoices.filter((item) => item.tenantId === env.tenantId() && (item.relatedInvoiceId === id || (row.relatedInvoiceId && item.id === row.relatedInvoiceId))).map((item) => ({ id: item.id, invoiceNumber: item.invoiceNumber, kind: item.kind ?? "rechnung" }));
    return {
      invoice: { ...listRow(row), recipientStreet: row.recipientStreet ?? null, recipientPostalCode: row.recipientPostalCode ?? null, recipientCity: row.recipientCity ?? null, recipientCountry: row.recipientCountry ?? "DE", recipientVatId: row.recipientVatId ?? null, taxRate: Number(row.taxRate ?? 19), taxMode: (row.taxMode ?? "standard") as TaxMode, paymentTermsDays: row.paymentTermsDays ?? 14, intro: row.intro ?? null, remark: row.remark ?? null, finalizedAt: row.finalizedAt ?? null, cancelledAt: row.cancelledAt ?? null, paidAt: row.paidAt ?? null, lastDunningAt: row.lastDunningAt ?? null, lexofficeStatus: row.lexofficeStatus ?? null, lexofficeSyncedAt: row.lexofficeSyncedAt ?? null, lexofficeUrl: row.lexofficeId ? lexofficeInvoiceLink(String(row.lexofficeId), row.kind ?? "rechnung") : null, customerNumber: row.membershipId ? shortId(row.membershipId) : null },
      items: itemsOf(id).map(itemInput), payments: T().invoicePayments.filter((item) => item.invoiceId === id).sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime()).map((item) => ({ id: item.id, amount: money(item.amount), paidAt: item.paidAt, method: item.method, note: item.note ?? null, source: item.source ?? "manuell" })),
      events: T().invoiceEvents.filter((item) => item.invoiceId === id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id).map((item) => ({ id: item.id, kind: item.kind, title: item.title, createdAt: item.createdAt })),
      related, profile: profileOf(settings), lexoffice: lexStatus(settings),
    };
  };
  const pdfOf = (id: number) => {
    const data = detail(id); const related = data.related.find((item) => item.id === data.invoice.relatedInvoiceId);
    const doc = buildInvoicePdf({ invoice: { ...data.invoice, status: data.invoice.draft ? "entwurf" : data.invoice.status, relatedNumber: related?.invoiceNumber ?? null }, items: data.items, profile: data.profile });
    return { base64: doc.output("datauristring").split("base64,")[1] ?? "", fileName: invoiceFileName({ invoiceNumber: data.invoice.invoiceNumber, kind: data.invoice.kind, status: data.invoice.draft ? "entwurf" : data.invoice.status }) };
  };
  const addPayment = (input: { invoiceId: number; amount: number; paidAt: Date; method: string; note?: string | null; source: string }) => {
    const row = invoiceOf(input.invoiceId); if (row.status === "entwurf" || row.status === "storniert" || (row.kind ?? "rechnung") !== "rechnung") fail("Zahlungen gibt es nur bei festgeschriebenen Rechnungen.");
    const amount = round2(input.amount); if (!(amount > 0)) fail("Bitte einen Betrag größer als 0 € eingeben.");
    const open = round2(money(row.amount) - money(row.paidAmount)); if (amount > open + 0.005) fail(`Offen sind nur noch ${euro(open)}.`);
    insert(env.store(), "invoicePayments", { tenantId: env.tenantId(), invoiceId: row.id, amount: amount.toFixed(2), paidAt: input.paidAt, method: input.method || "Überweisung", note: clip(input.note, 200), source: input.source });
    const paid = round2(money(row.paidAmount) + amount); const complete = paid >= money(row.amount) - 0.004;
    update(env.store(), "invoices", (item) => item.id === row.id, { paidAmount: paid.toFixed(2), status: complete ? "bezahlt" : "teilbezahlt", paidAt: complete ? input.paidAt : null });
    note(row.id, complete ? "bezahlt" : "zahlung", complete ? `${euro(amount)} eingegangen (${input.method}) – vollständig bezahlt` : `${euro(amount)} eingegangen (${input.method}) – offen noch ${euro(round2(money(row.amount) - paid))}`);
    return { paid, complete };
  };
  const saveDraft = (input: any) => {
    if (!String(input.recipientName ?? "").trim()) fail("Bitte einen Empfänger angeben.");
    const items: InvoiceItemInput[] = (input.items ?? []).filter((item: InvoiceItemInput) => String(item.title ?? "").trim());
    if (!items.length) fail("Bitte mindestens eine Position eintragen.");
    const totals = invoiceTotals(items, Number(input.taxRate), input.taxMode);
    const values = { membershipId: input.membershipId ?? null, recipientName: String(input.recipientName).trim().slice(0, 160), recipientCompany: clip(input.recipientCompany, 160), recipientStreet: clip(input.recipientStreet, 200), recipientPostalCode: clip(input.recipientPostalCode, 16), recipientCity: clip(input.recipientCity, 120), recipientCountry: String(clip(input.recipientCountry, 2) ?? "DE").toUpperCase(), recipientEmail: clip(input.recipientEmail, 320), recipientVatId: clip(input.recipientVatId, 32), periodStart: input.periodStart ? new Date(input.periodStart) : null, periodEnd: input.periodEnd ? new Date(input.periodEnd) : null, taxRate: Number(input.taxRate).toFixed(2), taxMode: input.taxMode, paymentTermsDays: Number(input.paymentTermsDays) || 0, intro: clip(input.intro, 2000), remark: clip(input.remark, 2000), netAmount: totals.net.toFixed(2), taxAmount: totals.tax.toFixed(2), amount: totals.gross.toFixed(2) };
    if (input.id) { const current = invoiceOf(input.id); if (current.status !== "entwurf") fail("Festgeschriebene Rechnungen lassen sich nicht mehr ändern – storniere sie und lege eine neue an."); update(env.store(), "invoices", (row) => row.id === input.id, values); writeItems(input.id, items); return { id: input.id as number }; }
    const created = insert(env.store(), "invoices", { tenantId: env.tenantId(), invoiceNumber: draftNumber(), status: "entwurf", kind: "rechnung", source: input.source ?? "manuell", paidAmount: "0.00", dunningLevel: 0, ...values, updatedAt: new Date() });
    writeItems(created.id, items); note(created.id, "angelegt", input.eventTitle ?? (input.source === "abrechnungslauf" ? "Entwurf aus dem Abrechnungslauf angelegt" : input.source === "shop" ? "Aus dem Lead-Shop angelegt" : "Entwurf angelegt"));
    return { id: created.id };
  };
  const push = (id: number) => {
    const row = invoiceOf(id); if (row.status === "entwurf") fail("Bitte die Rechnung zuerst festschreiben."); if (row.lexofficeId) fail("Diese Rechnung ist schon in lexoffice.");
    const settings = settingsRow(); if (!settings.lexofficeApiKey) fail("lexoffice ist nicht verbunden. Den Schlüssel trägst du unter Rechnungen → Einstellungen ein.");
    if ((row.kind ?? "rechnung") === "storno") { const original = row.relatedInvoiceId ? invoiceOf(row.relatedInvoiceId) : null; if (!original?.lexofficeId) fail("Die stornierte Rechnung ist nicht in lexoffice – dort wird keine Stornorechnung gebraucht."); }
    const lexofficeId = `vorschau-${row.id}`; const lexofficeNumber = String(row.invoiceNumber).replace(/-/g, "");
    update(env.store(), "invoices", (item) => item.id === id, { lexofficeId, lexofficeNumber, lexofficeStatus: settings.lexofficeFinalize === false ? "draft" : "open", lexofficeSyncedAt: new Date(), lexofficeError: null });
    note(id, "lexoffice", `An lexoffice übertragen – dort Beleg ${lexofficeNumber} (Vorschau: nur simuliert)`);
    return { lexofficeId, lexofficeNumber, status: settings.lexofficeFinalize === false ? "draft" : "open", url: lexofficeInvoiceLink(lexofficeId, row.kind ?? "rechnung") };
  };
  const finalize = (id: number, now = new Date()) => {
    const row = invoiceOf(id); if (row.status !== "entwurf") fail("Diese Rechnung ist schon festgeschrieben.");
    if (!itemsOf(id).some((item) => item.kind !== "text")) fail("Die Rechnung hat keine Position.");
    if (money(row.amount) <= 0) fail("Der Rechnungsbetrag muss größer als 0 € sein.");
    const settings = settingsRow(); const profile = profileOf(settings); const missing = missingIssuerFields(profile);
    if (missing.length) fail(`Vor dem Festschreiben fehlen deine Angaben als Rechnungssteller: ${missing.join(", ")}${missing.at(-1)?.endsWith(".") ? "" : "."} Du ergänzt sie unter Rechnungen → Einstellungen.`);
    const recipientMissing = money(row.amount) > 250 ? missingRecipientFields({ recipientName: row.recipientName, recipientStreet: row.recipientStreet, recipientPostalCode: row.recipientPostalCode, recipientCity: row.recipientCity }) : String(row.recipientName ?? "").trim() ? [] : ["Name des Empfängers"]; if (recipientMissing.length) fail(`Es fehlt noch: ${recipientMissing.join(", ")}.`);
    const number = assignNumber(id, now); const due = dueDateOf(now, row.paymentTermsDays ?? 14);
    update(env.store(), "invoices", (item) => item.id === id, { status: "offen", invoiceDate: now, dueAt: due, finalizedAt: now });
    note(id, "festgeschrieben", `Festgeschrieben als ${number} – fällig am ${formatDate(due)}`);
    // v396: Shop-Paket mit Guthaben – beim Buchen abgebucht, die Rechnung ist damit bezahlt
    if (row.source === "shop" && (T().shopOrders ?? []).find((item) => item.invoiceId === id)?.paymentMethod === "guthaben") addPayment({ invoiceId: id, amount: money(row.amount), paidAt: now, method: "Guthaben", note: "beim Buchen im Shop abgebucht", source: "guthaben" });
    if (row.membershipId && row.source === "abrechnungslauf") { const mode = T().memberOperationalSettings.find((item) => item.membershipId === row.membershipId)?.paymentMode; if (mode && PREPAID[mode]) addPayment({ invoiceId: id, amount: money(row.amount), paidAt: now, method: PREPAID[mode], note: "bei Lieferung bezahlt", source: "guthaben" }); }
    let lexoffice: { ok: boolean; message?: string } | null = null;
    if (settings.lexofficeAutoSync && settings.lexofficeApiKey) { try { push(id); lexoffice = { ok: true }; } catch (error) { lexoffice = { ok: false, message: (error as Error).message }; } }
    return { invoiceNumber: number, lexoffice };
  };
  const deleteDraft = (id: number) => { const row = invoiceOf(id); if (row.status !== "entwurf") fail("Nur Entwürfe lassen sich löschen. Festgeschriebene Rechnungen werden storniert."); unlink(id); for (const table of ["invoiceItems", "invoiceEvents", "invoicePayments"] as const) remove(env.store(), table, (item) => item.invoiceId === id); remove(env.store(), "invoices", (item) => item.id === id); return { success: true }; };
  const buyers = () => T().memberships.filter((row) => row.tenantId === env.tenantId() && row.partnerType === "käufer" && row.role !== "inhaber");
  const preview = (period: { start: Date; end: Date }) => {
    const rows = [];
    for (const membership of buyers()) {
      const user = T().users.find((row) => row.id === membership.userId); if (!user) continue;
      const lines = billingLines(deliveriesOf(user), period); if (!lines.items.length) continue;
      const info = membershipInfo(membership.id); const totals = invoiceTotals(lines.items, info.taxRate, info.taxMode);
      rows.push({ membershipId: membership.id, name: user.company || user.name || user.email || "Kunde", person: user.name ?? null, email: info.recipientEmail, paymentMode: info.paymentMode, prepaid: Boolean(PREPAID[info.paymentMode]), leads: lines.leads, credits: lines.credits, net: totals.net, tax: totals.tax, gross: totals.gross, taxMode: info.taxMode, items: lines.items, hasAddress: missingRecipientFields(info).length === 0, inactive: membership.status !== "aktiv" });
    }
    rows.sort((a, b) => b.net - a.net);
    return { period: { start: period.start, end: period.end, label: periodLabel(period.start, period.end), month: monthLabel(period.start) }, rows, total: { net: round2(rows.reduce((sum, row) => sum + row.net, 0)), gross: round2(rows.reduce((sum, row) => sum + row.gross, 0)), leads: rows.reduce((sum, row) => sum + row.leads, 0) } };
  };
  const customerMembership = () => T().memberships.find((row) => row.userId === env.effectiveUserId()) ?? null;

  const handlers: Record<string, Handler> = {
    "leadops.invoiceOverview": () => {
      const now = new Date(); const list = T().invoices.filter((row) => row.tenantId === env.tenantId()).map((row) => listRow(row, now)).sort((a, b) => new Date(b.invoiceDate ?? b.createdAt).getTime() - new Date(a.invoiceDate ?? a.createdAt).getTime() || b.id - a.id);
      const live = list.filter((row) => row.kind === "rechnung" && !row.draft && row.status !== "storniert"); const open = live.filter((row) => row.open > 0); const overdue = live.filter((row) => row.status === "überfällig");
      const today = berlinParts(now); const monthStart = berlinMidnight(today.year, today.month, 1);
      return { invoices: list, kpis: { openSum: round2(open.reduce((sum, row) => sum + row.open, 0)), openCount: open.length, overdueSum: round2(overdue.reduce((sum, row) => sum + row.open, 0)), overdueCount: overdue.length, paidThisMonth: round2(T().invoicePayments.filter((row) => new Date(row.paidAt) >= monthStart).reduce((sum, row) => sum + money(row.amount), 0)), draftCount: list.filter((row) => row.draft).length, revenueYear: round2(live.filter((row) => berlinParts(new Date(row.invoiceDate ?? row.createdAt)).year === today.year).reduce((sum, row) => sum + row.netAmount, 0)) }, lexoffice: lexStatus(settingsRow()) };
    },
    "leadops.invoiceDetail": (input) => detail(input.id),
    "leadops.invoicePdf": (input) => pdfOf(input.id),
    "leadops.customerBillingInfo": (input) => membershipInfo(input.membershipId),
    "leadops.saveInvoiceDraft": (input) => saveDraft(input),
    "leadops.deleteInvoiceDraft": (input) => deleteDraft(input.id),
    "leadops.finalizeInvoice": (input) => finalize(input.id),
    "leadops.recordInvoicePayment": (input) => addPayment({ ...input, paidAt: new Date(input.paidAt), source: "manuell" }),
    /** v397: nur intern für den Shop – Zahlung vom Guthaben (wie server/shop.ts payFromBalance, lässt sich nicht von Hand entfernen) */
    "intern.guthabenZahlung": (input) => addPayment({ invoiceId: input.invoiceId, amount: input.amount, paidAt: new Date(input.paidAt), method: "Guthaben", note: input.note ?? null, source: "guthaben" }),
    "leadops.deleteInvoicePayment": (input) => { const payment = T().invoicePayments.find((row) => row.id === input.paymentId) ?? fail("Zahlung nicht gefunden."); const row = invoiceOf(payment.invoiceId); remove(env.store(), "invoicePayments", (item) => item.id === payment.id); const paid = round2(Math.max(0, money(row.paidAmount) - money(payment.amount))); update(env.store(), "invoices", (item) => item.id === row.id, { paidAmount: paid.toFixed(2), status: paid > 0 ? "teilbezahlt" : "offen", paidAt: null }); note(row.id, "zahlung", `Zahlung über ${euro(payment.amount)} entfernt`); return { success: true }; },
    "leadops.cancelInvoice": (input) => {
      const row = invoiceOf(input.id); const now = new Date();
      if (row.status === "entwurf") { deleteDraft(row.id); return { deleted: true, stornoId: null, stornoNumber: null, lexoffice: null }; }
      if (row.status === "storniert") fail("Diese Rechnung ist schon storniert."); if ((row.kind ?? "rechnung") !== "rechnung") fail("Eine Stornorechnung lässt sich nicht stornieren.");
      const storno = insert(env.store(), "invoices", { tenantId: env.tenantId(), invoiceNumber: draftNumber(), status: "offen", kind: "storno", source: row.source ?? "manuell", membershipId: row.membershipId ?? null, recipientName: row.recipientName, recipientCompany: row.recipientCompany ?? null, recipientStreet: row.recipientStreet ?? null, recipientPostalCode: row.recipientPostalCode ?? null, recipientCity: row.recipientCity ?? null, recipientCountry: row.recipientCountry ?? "DE", recipientEmail: row.recipientEmail ?? null, recipientVatId: row.recipientVatId ?? null, periodStart: row.periodStart ?? null, periodEnd: row.periodEnd ?? null, taxRate: row.taxRate ?? "19.00", taxMode: row.taxMode ?? "standard", paymentTermsDays: 0, intro: `Hiermit stornieren wir die Rechnung ${row.invoiceNumber} vom ${formatDate(row.invoiceDate)}.`, remark: input.reason ? `Grund: ${input.reason}` : null, netAmount: (-money(row.netAmount)).toFixed(2), taxAmount: (-money(row.taxAmount)).toFixed(2), amount: (-money(row.amount)).toFixed(2), paidAmount: "0.00", dunningLevel: 0, relatedInvoiceId: row.id, invoiceDate: now, finalizedAt: now, dueAt: null, updatedAt: now });
      writeItems(storno.id, itemsOf(row.id).map((item) => ({ ...itemInput(item), unitPrice: -money(item.unitPrice) })));
      const stornoNumber = assignNumber(storno.id, now);
      update(env.store(), "invoices", (item) => item.id === row.id, { status: "storniert", cancelledAt: now }); unlink(row.id);
      note(row.id, "storniert", `Storniert mit ${stornoNumber}${input.reason ? ` – ${input.reason}` : ""}${money(row.paidAmount) > 0 ? ` · bereits gezahlt: ${euro(row.paidAmount)} (erstatten oder verrechnen)` : ""}`); note(storno.id, "angelegt", `Stornorechnung zu ${row.invoiceNumber}`);
      let lexoffice: { ok: boolean; message?: string } | null = null; if (row.lexofficeId) { try { push(storno.id); lexoffice = { ok: true }; } catch (error) { lexoffice = { ok: false, message: (error as Error).message }; } }
      return { deleted: false, stornoId: storno.id, stornoNumber, lexoffice };
    },
    "leadops.sendInvoiceEmail": (input) => { const row = invoiceOf(input.id); if (row.status === "entwurf") fail("Bitte die Rechnung zuerst festschreiben."); const to = String(input.to ?? row.recipientEmail ?? "").trim(); if (!validEmail(to)) fail("Bitte eine gültige E-Mail-Adresse für den Versand angeben."); update(env.store(), "invoices", (item) => item.id === row.id, { sentAt: new Date(), recipientEmail: to }); note(row.id, "versendet", `Versand simuliert (Vorschau) an ${to}`); return { ok: true, status: "simuliert", note: "Vorschau: Es wird keine E-Mail verschickt." }; },
    "leadops.remindInvoice": (input) => { const row = invoiceOf(input.id); const state = invoiceState({ status: row.status, kind: row.kind, amount: row.amount, paidAmount: row.paidAmount, dueAt: row.dueAt }); if ((row.kind ?? "rechnung") !== "rechnung" || !["offen", "teilbezahlt", "überfällig"].includes(state.status)) fail("Mahnen lässt sich nur eine offene Rechnung."); if ((row.dunningLevel ?? 0) >= MAX_DUNNING) fail("Die letzte Mahnstufe ist erreicht."); const to = String(input.to ?? row.recipientEmail ?? "").trim(); if (!validEmail(to)) fail("Bitte eine gültige E-Mail-Adresse angeben."); const level = (row.dunningLevel ?? 0) + 1; update(env.store(), "invoices", (item) => item.id === row.id, { dunningLevel: level, lastDunningAt: new Date() }); note(row.id, "gemahnt", `${DUNNING_LABEL[level]} (Versand simuliert) an ${to}`); return { ok: true, level, note: null }; },
    "leadops.billingPreview": (input) => preview({ start: new Date(input.start), end: new Date(input.end) }),
    "leadops.runBilling": (input) => {
      const period = { start: new Date(input.start), end: new Date(input.end) }; const profile = profileOf(settingsRow()); const created: number[] = [];
      for (const membershipId of Array.from(new Set<number>(input.membershipIds ?? []))) {
        const membership = T().memberships.find((row) => row.id === membershipId); const user = membership ? T().users.find((row) => row.id === membership.userId) : undefined; if (!membership || !user || membership.partnerType !== "käufer") continue;
        const lines = billingLines(deliveriesOf(user), period); if (!lines.items.length) continue;
        const info = membershipInfo(membershipId); const prepaidNote = PREPAID[info.paymentMode] ? `Die Leads wurden bereits bei der Lieferung bezahlt (${PREPAID[info.paymentMode]}).` : null;
        const draft = saveDraft({ ...info, periodStart: period.start, periodEnd: period.end, intro: profile.intro, remark: prepaidNote, items: lines.items, source: "abrechnungslauf" });
        update(env.store(), "leadDeliveries", (row) => lines.billIds.includes(row.id) && !row.invoiceId, { invoiceId: draft.id }); update(env.store(), "leadDeliveries", (row) => lines.creditIds.includes(row.id) && !row.creditInvoiceId, { creditInvoiceId: draft.id });
        created.push(draft.id);
      }
      if (!created.length && !(input.membershipIds ?? []).length) fail("Bitte mindestens einen Kunden auswählen.");
      return { created: created.length, ids: created };
    },
    "leadops.invoiceSettings": () => { const row = settingsRow(); const profile = profileOf(row); const now = new Date(); const numbers = T().invoices.map((item) => String(item.invoiceNumber)); return { profile, prefix: row.invoicePrefix ?? "RE", vatRate: Number(row.vatRate ?? 19), nextNumber: formatInvoiceNumber(row.invoicePrefix ?? "RE", now, nextInvoiceSequence(numbers, row.invoicePrefix ?? "RE", now, profile.numberFormat, profile.nextNumber), profile.numberFormat), missing: missingIssuerFields(profile), lexoffice: lexStatus(row) }; },
    "leadops.saveInvoiceSettings": (input) => { const row = settingsRow(); const profile = normalizeProfile({ ...profileOf(row), ...input.profile }); const prefix = String(input.prefix ?? "").trim(); if (!prefix || prefix.length > 24 || !/^[A-Za-z0-9\-_/]+$/.test(prefix)) fail("Das Kürzel darf nur Buchstaben, Ziffern, - _ / enthalten (höchstens 24 Zeichen)."); if (profile.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(profile.iban)) fail("Die IBAN sieht nicht richtig aus."); update(env.store(), "tenantSettings", (item) => item.id === row.id, { invoiceProfile: profile, invoicePrefix: prefix, vatRate: Number(input.vatRate).toFixed(2) }); return handlers["leadops.invoiceSettings"](undefined); },
    // lexoffice in der Vorschau: simuliert – ein eingegebener Schlüssel wird nur geprüft (Länge), nie gespeichert
    "leadops.saveLexofficeSettings": (input) => { const row = settingsRow(); if (input.apiKey === null) { update(env.store(), "tenantSettings", (item) => item.id === row.id, { lexofficeApiKey: null, lexofficeCompany: null, lexofficeConnectedAt: null, lexofficeLastError: null, lexofficeAutoSync: false }); return lexStatus(settingsRow()); } const key = typeof input.apiKey === "string" ? input.apiKey.trim() : ""; const values: Record<string, unknown> = {}; if (key && key !== SAVED_SECRET) { if (key.length < 20 || /\s/.test(key)) fail("Das sieht nicht nach einem lexoffice-Schlüssel aus. Bitte den ganzen Schlüssel einfügen."); Object.assign(values, { lexofficeApiKey: "vorschau", lexofficeCompany: `${profileOf(row).company || "Deine Firma"} (Vorschau)`, lexofficeConnectedAt: new Date(), lexofficeLastError: null }); } else if (!row.lexofficeApiKey && input.autoSync) fail("Bitte zuerst den Schlüssel aus lexoffice eintragen."); if (typeof input.autoSync === "boolean") values.lexofficeAutoSync = input.autoSync; if (typeof input.finalize === "boolean") values.lexofficeFinalize = input.finalize; if (Object.keys(values).length) update(env.store(), "tenantSettings", (item) => item.id === row.id, values); return lexStatus(settingsRow()); },
    "leadops.testLexoffice": () => { const row = settingsRow(); if (!row.lexofficeApiKey) fail("Noch kein lexoffice-Schlüssel hinterlegt."); return { ok: true, company: row.lexofficeCompany ?? null, smallBusiness: false, taxType: "net" }; },
    "leadops.pushInvoiceToLexoffice": (input) => push(input.id),
    "leadops.syncLexoffice": (input) => { const row = settingsRow(); if (!row.lexofficeApiKey) fail("lexoffice ist nicht verbunden."); const ids = input?.id ? [input.id] : T().invoices.filter((item) => item.lexofficeId && (item.kind ?? "rechnung") === "rechnung" && ["offen", "teilbezahlt", "überfällig"].includes(item.status)).map((item) => item.id); for (const id of ids) update(env.store(), "invoices", (item) => item.id === id, { lexofficeSyncedAt: new Date() }); update(env.store(), "tenantSettings", (item) => item.id === row.id, { lexofficeLastSyncAt: new Date(), lexofficeLastError: null }); return { checked: ids.length, paid: 0, cancelled: 0, failed: 0, lastError: null }; },
    "leadops.lexofficePdf": (input) => { const row = invoiceOf(input.id); if (!row.lexofficeId) fail("Diese Rechnung ist nicht in lexoffice."); const file = pdfOf(input.id); return { ...file, fileName: `lexoffice_${row.lexofficeNumber ?? row.invoiceNumber}.pdf` }; },
    "leadops.customerInvoices": () => { const membership = customerMembership(); if (!membership) return []; return T().invoices.filter((row) => row.membershipId === membership.id && row.status !== "entwurf").map((row) => listRow(row)).sort((a, b) => new Date(b.invoiceDate ?? b.createdAt).getTime() - new Date(a.invoiceDate ?? a.createdAt).getTime()); },
    "leadops.customerInvoicePdf": (input) => { const membership = customerMembership(); const row = invoiceOf(input.id); if (!membership || row.membershipId !== membership.id || row.status === "entwurf") fail("Rechnung nicht gefunden."); return pdfOf(input.id); },
  };
  return handlers;
}
