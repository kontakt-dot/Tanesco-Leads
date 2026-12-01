import { endpointHost, endpointTestKind } from "./endpoint-test";

/**
 * v419 (Wunsch vom 01.12.: „Wir wollen anfangen, live mit der Software zu arbeiten … kontrolliere das alles nochmal – das muss sitzen“):
 * „Startklar?“ prüft mit den echten Einstellungen den ganzen Weg eines Gesprächs bis zum Käufer:
 *   Dialer meldet → Text → KI bewertet → Einarbeitung: die Qualitätskontrolle hört ganz an und gibt frei → „Sofort ausliefern“ →
 *   Kampagne → Käufer → aktive Bestellung mit der Lead-Kategorie → eingeschaltete Schnittstelle (Wattfox live, Zugang) → letzte Übergabe.
 * Reine Rechnung für Server und Vorschau – die Daten lädt der Aufrufer. Es wird nichts gesendet und nichts geändert.
 */
export type ReadinessTone = "ok" | "warn" | "fail" | "info";
export type ReadinessPage = "Gespräche" | "Bestellungen" | "Kunden" | "Team" | "API-Fehler";
export type ReadinessItem = { key: string; tone: ReadinessTone; title: string; detail: string; page?: ReadinessPage };
export type ReadinessEndpoint = { id: number; membershipId: number; kind: "wattfox-live" | "wattfox-test" | "standard"; host: string; credentials: boolean; last: { ok: boolean; at: Date; text: string } | null };
export type ReadinessRow = {
  categoryId: number; category: string; leads: number;
  order: { id: number; number: string; name: string } | null; orderTone: ReadinessTone; orderText: string;
  endpoint: ReadinessEndpoint | null; endpointTone: ReadinessTone; endpointText: string;
};
export type ReadinessCampaign = { name: string; calls: number; buyer: string | null; buyerTone: ReadinessTone; buyerText: string; rows: ReadinessRow[] };
export type LiveReadiness = { ready: boolean; summary: string; items: ReadinessItem[]; campaigns: ReadinessCampaign[] };

export type ReadinessInput = {
  now: Date;
  config: { enabled: boolean; autoDeliver: boolean; trainingMode: boolean; trainingSince: Date | null; transcriptionReady: boolean };
  lastCallAt: Date | null; callsToday: number;
  /** aktive Teammitglieder mit der Rolle „Qualitätskontrolle“ */
  qualityMembers: string[];
  /** Kampagnen mit Gesprächen in den letzten Tagen – und die Lead-Kategorien der Leads daraus (Kategorie → Anzahl) */
  campaigns: Array<{ name: string; calls: number; buyerUserId: number | null; categories: Array<{ categoryId: number; leads: number }> }>;
  buyers: Array<{ userId: number; membershipId: number; label: string; active: boolean }>;
  categories: Array<{ id: number; name: string }>;
  orders: Array<{ id: number; number: string; name: string; status: string; buyerUserId: number | null; categoryIds: number[]; active: boolean; startsAt: Date | null; endsAt: Date | null; deliveryDays: string[] | null; quantity: number | null; ongoing: boolean; delivered: number }>;
  endpoints: Array<{ id: number; membershipId: number; categoryId: number; enabled: boolean; url: string; bodyTemplate: string | null; credentials: boolean }>;
  /** letzte Übergabe je Schnittstelle */
  lastEvents: Array<{ endpointId: number; ok: boolean; at: Date; text: string }>;
};

const berlinWeekday = (now: Date) => now.toLocaleDateString("de-DE", { weekday: "long", timeZone: "Europe/Berlin" });
const when = (value: Date, now: Date) => {
  const day = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const time = value.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
  if (day(value) === day(now)) return `heute ${time}`;
  if (day(value) === day(new Date(now.getTime() - 86_400_000))) return `gestern ${time}`;
  return `${value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" })} ${time}`;
};
const dateText = (value: Date) => value.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });

/** Warum eine Bestellung gerade keine Leads nimmt – null, wenn sie nimmt. „Heute kein Liefertag“ ist nur ein Hinweis (morgen geht es weiter). */
export function orderHold(order: ReadinessInput["orders"][number], now: Date): { tone: ReadinessTone; text: string } | null {
  if (!["offen", "aktiv"].includes(order.status)) return { tone: "fail", text: `Bestellung ${order.number} ist ${order.status}` };
  if (!order.active) return { tone: "fail", text: `Bestellung ${order.number} ist ausgeschaltet` };
  if (order.startsAt && order.startsAt.getTime() > now.getTime()) return { tone: "fail", text: `Bestellung ${order.number} startet erst am ${dateText(order.startsAt)}` };
  if (order.endsAt && !order.ongoing && order.endsAt.getTime() < now.getTime()) return { tone: "fail", text: `Bestellung ${order.number} endete am ${dateText(order.endsAt)}` };
  if (!order.ongoing && order.quantity && order.delivered >= order.quantity) return { tone: "fail", text: `Bestellung ${order.number}: Menge erreicht (${order.delivered} von ${order.quantity})` };
  const days = (order.deliveryDays ?? []).filter(Boolean);
  if (days.length && days.length < 7 && !days.includes(berlinWeekday(now))) return { tone: "warn", text: `Bestellung ${order.number}: heute (${berlinWeekday(now)}) kein Liefertag – Freigaben von heute gehen am nächsten Liefertag raus` };
  return null;
}

export function liveReadiness(input: ReadinessInput): LiveReadiness {
  const { now, config } = input; const items: ReadinessItem[] = [];
  const categoryName = (id: number) => input.categories.find((row) => row.id === id)?.name ?? `Kategorie #${id}`;
  // 1. Dialer und Text
  items.push(!config.enabled
    ? { key: "dialer", tone: "fail", title: "Dialer: Gesprächsbewertung ist aus", detail: "Es werden keine Gespräche angenommen. Oben rechts einschalten.", page: "Gespräche" }
    : input.lastCallAt
      ? { key: "dialer", tone: now.getTime() - input.lastCallAt.getTime() <= 3 * 86_400_000 ? "ok" : "warn", title: "Dialer meldet Gespräche", detail: `Letztes Gespräch: ${when(input.lastCallAt, now)} · heute ${input.callsToday}.`, page: "Gespräche" }
      : { key: "dialer", tone: "warn", title: "Dialer: noch kein Gespräch angekommen", detail: "Im Dialer die Adresse für „Gespräch beendet“ eintragen (unten).", page: "Gespräche" });
  items.push(config.transcriptionReady
    ? { key: "text", tone: "ok", title: "Aus der Aufnahme wird Text", detail: "Ein Dienst für die Abschrift ist eingerichtet." }
    : { key: "text", tone: "fail", title: "Kein Dienst für die Abschrift", detail: "Ohne Text kann die KI nichts bewerten (unten „Aus der Aufnahme wird Text“)." });
  // 2. Einarbeitung und Qualitätskontrolle
  items.push(config.trainingMode
    ? { key: "training", tone: "ok", title: "Einarbeitung an", detail: `${config.trainingSince ? `Seit ${when(config.trainingSince, now)}: ` : ""}Die KI gibt nichts selbst frei. Jemand hört jedes Gespräch ganz an (100 %) und entscheidet.` }
    : { key: "training", tone: "info", title: "Einarbeitung aus", detail: "Die KI gibt grüne Gespräche selbst frei. Für das Anhören von Hand: Einarbeitung einschalten (unten)." });
  items.push(input.qualityMembers.length
    ? { key: "quality", tone: "ok", title: `Qualitätskontrolle: ${input.qualityMembers.length === 1 ? "1 Person" : `${input.qualityMembers.length} Personen`}`, detail: `${input.qualityMembers.join(", ")} – hört an und gibt frei (Freigeben ist erst nach 100 % möglich).`, page: "Team" }
    : { key: "quality", tone: config.trainingMode ? "warn" : "info", title: "Niemand mit der Rolle „Qualitätskontrolle“", detail: "Team → Teammitglied → Rolle „Qualitätskontrolle“. Inhaber und Admins können auch freigeben.", page: "Team" });
  // 3. Nach der Freigabe
  items.push(config.autoDeliver
    ? { key: "deliver", tone: "ok", title: "Freigegebene Leads: Sofort ausliefern", detail: "Nach der Freigabe geht der Lead gleich an die passende Bestellung. Klappt es gerade nicht, versucht es die Software alle 15 Minuten wieder." }
    : { key: "deliver", tone: "fail", title: "Freigegebene Leads: Nur empfangen", detail: "Freigegebene Leads bleiben liegen. Unten bei „Freigegebene Leads“ auf „Sofort ausliefern“ stellen." });
  // 4. Kampagnen → Käufer → Bestellung → Schnittstelle
  const campaigns: ReadinessCampaign[] = input.campaigns.map((campaign) => {
    const buyer = campaign.buyerUserId ? input.buyers.find((row) => row.userId === campaign.buyerUserId) ?? null : null;
    const buyerTone: ReadinessTone = !campaign.buyerUserId ? "warn" : buyer?.active ? "ok" : "fail";
    const buyerText = !campaign.buyerUserId ? "Kein Käufer festgelegt – die Leads gehen an jede passende Bestellung." : !buyer ? "Der festgelegte Käufer ist nicht mehr da." : buyer.active ? `Leads gehen nur an ${buyer.label}.` : `${buyer.label} ist nicht aktiv.`;
    const rows: ReadinessRow[] = campaign.categories.map(({ categoryId, leads }) => {
      const candidates = input.orders.filter((order) => order.categoryIds.includes(categoryId) && ["offen", "aktiv"].includes(order.status) && (!campaign.buyerUserId || order.buyerUserId === campaign.buyerUserId));
      const open = candidates.find((order) => !orderHold(order, now)) ?? candidates.find((order) => orderHold(order, now)?.tone === "warn") ?? candidates[0] ?? null;
      const hold = open ? orderHold(open, now) : null;
      const orderTone: ReadinessTone = !open ? "fail" : hold ? hold.tone : "ok";
      const orderText = !open ? `Keine aktive Bestellung${buyer ? ` von ${buyer.label}` : ""} mit „${categoryName(categoryId)}“ – freigegebene Leads bleiben liegen.` : hold ? hold.text : `Bestellung ${open.number}${open.name ? ` „${open.name}“` : ""} nimmt Leads.`;
      const buyerOfOrder = open?.buyerUserId ? input.buyers.find((row) => row.userId === open.buyerUserId) ?? null : buyer;
      const endpoints = buyerOfOrder ? input.endpoints.filter((row) => row.membershipId === buyerOfOrder.membershipId && row.categoryId === categoryId && row.enabled) : [];
      const chosen = endpoints[0] ?? null;
      const kind = chosen ? endpointTestKind({ url: chosen.url, bodyTemplate: chosen.bodyTemplate }) : "standard";
      const last = chosen ? input.lastEvents.find((event) => event.endpointId === chosen.id) ?? null : null;
      const endpoint: ReadinessEndpoint | null = chosen ? { id: chosen.id, membershipId: chosen.membershipId, kind, host: endpointHost(chosen.url), credentials: chosen.credentials, last } : null;
      let endpointTone: ReadinessTone = "ok"; let endpointText: string;
      if (!buyerOfOrder) { endpointTone = "fail"; endpointText = "Ohne Käufer keine Schnittstelle."; }
      else if (!chosen) { endpointTone = "fail"; endpointText = `${buyerOfOrder.label} hat für „${categoryName(categoryId)}“ keine eingeschaltete Schnittstelle (Kunden → ${buyerOfOrder.label} → „Integration“).`; }
      else if (kind === "wattfox-test") { endpointTone = "fail"; endpointText = "Zeigt auf die Testumgebung von Wattfox – echte Leads kommen dort nicht an. Beim Käufer unter „Integration“ auf Live stellen."; }
      else if (!chosen.credentials) { endpointTone = "fail"; endpointText = "Zugangsdaten fehlen (Benutzername und Passwort beim Käufer unter „Integration“)."; }
      else if (last && !last.ok) { endpointTone = "warn"; endpointText = `${kind === "wattfox-live" ? "Wattfox live" : endpoint!.host}: letzte Übergabe ${when(last.at, now)} abgelehnt – ${last.text}`; }
      else endpointText = `${kind === "wattfox-live" ? "Wattfox live" : endpoint!.host}${last ? ` – letzte Übergabe ${when(last.at, now)} angenommen` : " – noch keine Übergabe"}.`;
      return { categoryId, category: categoryName(categoryId), leads, order: open ? { id: open.id, number: open.number, name: open.name } : null, orderTone, orderText, endpoint, endpointTone, endpointText };
    });
    return { name: campaign.name, calls: campaign.calls, buyer: buyer?.label ?? null, buyerTone, buyerText, rows };
  });
  if (!campaigns.length) items.push({ key: "campaigns", tone: "warn", title: "Noch keine Gespräche mit Kampagne", detail: "Sobald der Dialer Gespräche meldet, steht hier je Kampagne, wohin die Leads gehen." });
  const failing = items.filter((item) => item.tone === "fail").length + campaigns.reduce((sum, campaign) => sum + (campaign.buyerTone === "fail" ? 1 : 0) + campaign.rows.filter((row) => row.orderTone === "fail" || row.endpointTone === "fail").length, 0);
  const warnings = items.filter((item) => item.tone === "warn").length + campaigns.reduce((sum, campaign) => sum + (campaign.buyerTone === "warn" ? 1 : 0) + campaign.rows.filter((row) => row.orderTone === "warn" || row.endpointTone === "warn").length, 0);
  const ready = failing === 0;
  const summary = ready ? (warnings ? `Startklar – ${warnings === 1 ? "ein Hinweis" : `${warnings} Hinweise`} unten.` : "Startklar: Jeder Schritt passt.") : `Noch nicht startklar: ${failing === 1 ? "ein Punkt fehlt" : `${failing} Punkte fehlen`}.`;
  return { ready, summary, items, campaigns };
}
