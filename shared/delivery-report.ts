/**
 * v563 – Lieferbericht zum Herunterladen (Wunsch vom 26.12., 16:05: „Lieferbericht download – Excel/CSV, Kunde, Leads, wann, Gebiete, Geld, KPIs, Kategorie,
 * Auslieferzeit“; 16:08: „Nimm das • A – Angekommen …“; 16:09: „Rest passt, let's go“). Gemeinsam für Server (server/routers.ts → deliveryReport) und Vorschau.
 *
 *  - Es stehen nur Leads drin, die beim Kunden angekommen sind – dieselben wie „Ausgeliefert“ in der Auslieferungsverteilung (gleiche Filter oben im Dashboard).
 *  - Blatt „Übersicht“: je Kunde eine Zeile mit den Kennzahlen, darunter „Gesamt“. Blatt „Leads“: je angekommenem Lead eine Zeile.
 *  - Geld wie im Dashboard: Firmenkunden „PPL“ (Preise der Lieferungen, ohne reklamierte), Plattformen „validiert“ (ihr Geld für validierte Leads).
 *  - Nie drin: Telefon, E-Mail, Straße, Agent, Aufnahme, Opt-in, Gespräch. Vom Lead nur Nummer, Name, PLZ und Ort. Ohne Geld (`hidesMoney`): keine Beträge.
 */
import { buyerGroupKey } from "./order-groups";

export type ReportCell = string | number | null;
export type ReportColumnKind = "text" | "int" | "money" | "percent";
export type ReportColumn = { label: string; kind: ReportColumnKind };
export type ReportTable = { name: string; columns: ReportColumn[]; rows: ReportCell[][] };

/** Ein angekommener Lead (eine Lieferung, die bei „Ausgeliefert“ zählt) */
export type DeliveryReportLead = {
  leadId: number; publicId: string | null; name: string; postcode: string | null; city: string | null; categoryName: string | null; supplierName: string | null;
  buyerName: string; orderName: string | null; orderNumber: string | null; deliveredAt: Date | string; createdAt: Date | string | null;
  /** Preis laut Lieferung */ unitPrice: number | null; /** reklamiert (Reklamation nicht abgelehnt) */ claimed: boolean; /** von der Plattform storniert */ cancelled: boolean;
  /** Kunde ist eine Plattform */ platform: boolean; /** Geld der Plattform für diesen Lead */ money: { status: "confirmed" | "open"; commission: number } | null;
};
/** Je Kunde die Zahlen der Auslieferungsverteilung (Summe seiner Zeilen) */
export type DeliveryReportCustomer = { buyerName: string; platform: boolean; accepted: number; duplicates: number; refused: number; cancelled: number; /** PPL laut Tabelle */ revenue: number };
/** Geld der Plattformen je Kunde – dieselbe Zahl wie „… validiert“ im Dashboard */
export type DeliveryReportMoney = { name: string; confirmed: number; confirmedLeads: number };

export const DELIVERY_REPORT_MAX_LEADS = 20000;
export const DELIVERY_REPORT_INTERNAL = "Den Lieferbericht können nur interne Zugänge herunterladen.";
export const DELIVERY_REPORT_EMPTY = "Im gewählten Zeitraum ist kein Lead beim Kunden angekommen – der Bericht wäre leer.";
export const deliveryReportCapped = (shown: number, total: number) => `Im Bericht stehen die neuesten ${shown.toLocaleString("de-DE")} von ${total.toLocaleString("de-DE")} Leads – für alle bitte einen kürzeren Zeitraum wählen.`;
/** Hinweis im Menü „Lieferbericht“ */
export const DELIVERY_REPORT_MENU_NOTE = "Alle Leads, die im gewählten Zeitraum beim Kunden angekommen sind – mit den Filtern oben. Excel: Übersicht je Kunde und alle Leads · CSV: nur die Leads. Ohne Telefon, E-Mail, Straße und ohne alles aus dem Gespräch.";

const BERLIN = "Europe/Berlin";
const time = (value: Date | string) => new Date(value).getTime();
const cents = (value: number) => Math.round(value * 100) / 100;
/** „26.12.2026, 14:05“ */
export const reportStamp = (value: Date | string | null | undefined): string => (value ? new Date(value).toLocaleString("de-DE", { timeZone: BERLIN, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const reportDay = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { timeZone: BERLIN, day: "2-digit", month: "2-digit", year: "numeric" });
const isoDay = (value: Date | string) => { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: BERLIN, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)); return parts; };
/** Auslieferzeit: „45 Min.“, „2 Std. 15 Min.“, „3 Tage 4 Std.“ */
export function reportDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.round(ms / 60_000); if (minutes < 60) return `${minutes} Min.`;
  const hours = Math.floor(minutes / 60); const rest = minutes % 60; if (hours < 24) return rest ? `${hours} Std. ${rest} Min.` : `${hours} Std.`;
  const days = Math.floor(hours / 24); const restHours = hours % 24; return `${days} ${days === 1 ? "Tag" : "Tage"}${restHours ? ` ${restHours} Std.` : ""}`;
}
/** PLZ-Bereich: die ersten zwei Ziffern („60…“) */
export const reportArea = (postcode: string | null | undefined): string => { const digits = String(postcode ?? "").replace(/\D/g, ""); return digits.length >= 2 ? `${digits.slice(0, 2)}…` : "ohne PLZ"; };
const tally = (values: string[], limit: number) => Array.from(values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>()))
  .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de")).slice(0, limit).map(([value, amount]) => `${value} ${amount.toLocaleString("de-DE")}`).join(" · ");
/** Was aus dem Lead beim Kunden wurde */
export function reportResult(lead: Pick<DeliveryReportLead, "platform" | "cancelled" | "claimed" | "money">): string {
  if (lead.cancelled) return "storniert";
  if (lead.platform) return lead.money?.status === "confirmed" ? "validiert" : lead.money?.status === "open" ? "offen (noch nicht validiert)" : "angekommen – noch keine Rückmeldung";
  return lead.claimed ? "reklamiert" : "angekommen";
}
const leadPrice = (lead: DeliveryReportLead): number | null => (lead.platform ? (lead.money?.status === "confirmed" ? cents(lead.money.commission) : null) : lead.unitPrice === null ? null : cents(lead.unitPrice));
const waitOf = (lead: DeliveryReportLead): number | null => (lead.createdAt ? time(lead.deliveredAt) - time(lead.createdAt) : null);
const average = (values: Array<number | null>) => { const list = values.filter((value): value is number => value !== null && Number.isFinite(value) && value >= 0); return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null; };
const share = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 1000 : null);

/** Titel und Dateiname nach dem Zeitraum */
export function deliveryReportTitle(rawFrom?: Date | string | null, until?: Date | string | null): { title: string; fileName: string } {
  const from = rawFrom && new Date(rawFrom).getUTCFullYear() >= 2000 ? rawFrom : null; // „Gesamt“: ohne Anfang (kein 01.01.1970)
  if (from && until) return { title: `Lieferbericht ${reportDay(from)} – ${reportDay(until)}`, fileName: `Lieferbericht ${isoDay(from)} bis ${isoDay(until)}` };
  if (from) return { title: `Lieferbericht ab ${reportDay(from)}`, fileName: `Lieferbericht ab ${isoDay(from)}` };
  if (until) return { title: `Lieferbericht bis ${reportDay(until)}`, fileName: `Lieferbericht bis ${isoDay(until)}` };
  return { title: "Lieferbericht gesamt", fileName: "Lieferbericht gesamt" };
}

export type DeliveryReport = { title: string; fileName: string; overview: ReportTable; leads: ReportTable; total: number; shown: number; notes: string[] };

export function buildDeliveryReport(input: { leads: DeliveryReportLead[]; customers: DeliveryReportCustomer[]; platformMoney: DeliveryReportMoney[]; from?: Date | string | null; until?: Date | string | null; hidesMoney?: boolean; total?: number }): DeliveryReport {
  const money = !input.hidesMoney; const { title, fileName } = deliveryReportTitle(input.from, input.until);
  const leads = [...input.leads].sort((a, b) => time(b.deliveredAt) - time(a.deliveredAt) || b.leadId - a.leadId);
  const total = Math.max(input.total ?? leads.length, leads.length);
  const moneyOf = new Map(input.platformMoney.map((row) => [buyerGroupKey(row.name), row]));
  // Kunden: die Zeilen der Tabelle – dazu Kunden, die nur im Bericht vorkommen (zur Sicherheit; sollte nicht passieren)
  const customers = new Map<string, DeliveryReportCustomer>();
  for (const row of input.customers) { const key = buyerGroupKey(row.buyerName); const known = customers.get(key); customers.set(key, known ? { ...known, platform: known.platform || row.platform, accepted: known.accepted + row.accepted, duplicates: known.duplicates + row.duplicates, refused: known.refused + row.refused, cancelled: known.cancelled + row.cancelled, revenue: known.revenue + row.revenue } : { ...row }); }
  for (const lead of leads) { const key = buyerGroupKey(lead.buyerName); if (!customers.has(key)) customers.set(key, { buyerName: lead.buyerName, platform: lead.platform, accepted: 0, duplicates: 0, refused: 0, cancelled: 0, revenue: 0 }); }
  // Plattformen mit Geld, aber ohne Zeile in der Tabelle: auch dabei – so ist „Gesamt“ genau der Gesamtumsatz im Dashboard
  for (const row of input.platformMoney) { const key = buyerGroupKey(row.name); if (row.confirmed > 0 && !customers.has(key)) customers.set(key, { buyerName: row.name, platform: true, accepted: 0, duplicates: 0, refused: 0, cancelled: 0, revenue: 0 }); }
  const leadsOf = (key: string) => leads.filter((lead) => buyerGroupKey(lead.buyerName) === key);

  const overviewColumns: ReportColumn[] = [
    { label: "Kunde", kind: "text" }, { label: "Art", kind: "text" }, { label: "Leads angekommen", kind: "int" }, { label: "Kategorien", kind: "text" }, { label: "Gebiete (PLZ-Bereiche)", kind: "text" },
    { label: "Dubletten", kind: "int" }, { label: "Abgelehnt", kind: "int" }, { label: "Annahmequote", kind: "percent" }, { label: "Dublettenquote", kind: "percent" },
    { label: "Storno", kind: "int" }, { label: "Stornoquote", kind: "percent" }, { label: "Reklamiert", kind: "int" }, { label: "Validiert", kind: "int" },
    ...(money ? [{ label: "Umsatz (€)", kind: "money" as const }, { label: "Ø je Lead (€)", kind: "money" as const }] : []),
    { label: "Ø Auslieferzeit", kind: "text" }, { label: "Erste Lieferung", kind: "text" }, { label: "Letzte Lieferung", kind: "text" },
  ];
  const sorted = Array.from(customers.entries()).sort((a, b) => b[1].accepted - a[1].accepted || a[1].buyerName.localeCompare(b[1].buyerName, "de"));
  const overviewRow = (name: string, kind: string, figures: { accepted: number; duplicates: number; refused: number; cancelled: number }, list: DeliveryReportLead[], cash: { amount: number; per: number | null } | null, validated: number | null): ReportCell[] => {
    const sent = figures.accepted + figures.duplicates + figures.refused; const times = list.map((lead) => time(lead.deliveredAt));
    return [name, kind, figures.accepted, tally(list.map((lead) => lead.categoryName?.trim() || "ohne Kategorie"), 6), tally(list.map((lead) => reportArea(lead.postcode)), 3),
      figures.duplicates, figures.refused, share(figures.accepted, sent), share(figures.duplicates, sent), figures.cancelled, share(figures.cancelled, figures.accepted), list.filter((lead) => !lead.platform && lead.claimed).length, validated,
      ...(money ? [cash ? cash.amount : null, cash?.per ?? null] : []), reportDuration(average(list.map(waitOf))), times.length ? reportStamp(new Date(Math.min(...times))) : "", times.length ? reportStamp(new Date(Math.max(...times))) : ""];
  };
  const overviewRows: ReportCell[][] = []; let totalCash = 0; let totalValidated = 0;
  for (const [key, customer] of sorted) {
    const list = leadsOf(key); const paid = customer.platform ? moneyOf.get(key) : undefined;
    const amount = customer.platform ? cents(paid?.confirmed ?? 0) : cents(customer.revenue); totalCash += amount; if (customer.platform) totalValidated += paid?.confirmedLeads ?? 0;
    const per = customer.platform ? (paid?.confirmedLeads ? cents(amount / paid.confirmedLeads) : null) : customer.accepted ? cents(amount / customer.accepted) : null;
    overviewRows.push(overviewRow(customer.buyerName, customer.platform ? "Plattform (validiert)" : "Firmenkunde (PPL)", customer, list, { amount, per }, customer.platform ? paid?.confirmedLeads ?? 0 : null));
  }
  const sum = (pick: (row: DeliveryReportCustomer) => number) => sorted.reduce((total, [, row]) => total + pick(row), 0);
  const all = { accepted: sum((row) => row.accepted), duplicates: sum((row) => row.duplicates), refused: sum((row) => row.refused), cancelled: sum((row) => row.cancelled) };
  overviewRows.push(overviewRow("Gesamt", `${sorted.length.toLocaleString("de-DE")} ${sorted.length === 1 ? "Kunde" : "Kunden"}`, all, leads, { amount: cents(totalCash), per: all.accepted ? cents(totalCash / all.accepted) : null }, totalValidated));

  const leadColumns: ReportColumn[] = [
    { label: "Geliefert am", kind: "text" }, { label: "Lead-Nummer", kind: "text" }, { label: "Name", kind: "text" }, { label: "Kunde", kind: "text" }, { label: "Art", kind: "text" },
    { label: "Auslieferung", kind: "text" }, { label: "Kategorie", kind: "text" }, { label: "Lieferant", kind: "text" }, { label: "PLZ", kind: "text" }, { label: "Ort", kind: "text" }, { label: "Gebiet", kind: "text" },
    ...(money ? [{ label: "Preis (€)", kind: "money" as const }] : []), { label: "Ergebnis", kind: "text" }, { label: "Auslieferzeit", kind: "text" }, { label: "Lead angelegt", kind: "text" },
  ];
  const leadRows: ReportCell[][] = leads.map((lead) => [
    reportStamp(lead.deliveredAt), lead.publicId ?? "", lead.name, lead.buyerName, lead.platform ? "Plattform" : "Firmenkunde",
    lead.orderNumber ? `${lead.orderName?.trim() || lead.orderNumber} (${lead.orderNumber})` : "Manuell ausgeliefert", lead.categoryName ?? "", lead.supplierName ?? "", lead.postcode ?? "", lead.city ?? "", reportArea(lead.postcode),
    ...(money ? [leadPrice(lead)] : []), reportResult(lead), reportDuration(waitOf(lead)), reportStamp(lead.createdAt),
  ]);
  const notes = total > leads.length ? [deliveryReportCapped(leads.length, total)] : [];
  return { title, fileName, overview: { name: "Übersicht", columns: overviewColumns, rows: overviewRows }, leads: { name: "Leads", columns: leadColumns, rows: leadRows }, total, shown: leads.length, notes };
}

/** CSV (Semikolon, deutsches Excel): Zahlen deutsch geschrieben – „40,00“, „12,5 %“ */
export function reportCsvCells(table: ReportTable): { columns: string[]; rows: string[][] } {
  const text = (value: ReportCell, kind: ReportColumnKind): string => {
    if (value === null || value === "") return "";
    if (typeof value !== "number") return value;
    if (kind === "money") return value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
    if (kind === "percent") return `${(value * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
    return String(value);
  };
  return { columns: table.columns.map((column) => column.label), rows: table.rows.map((row) => row.map((value, index) => text(value, table.columns[index]?.kind ?? "text"))) };
}
