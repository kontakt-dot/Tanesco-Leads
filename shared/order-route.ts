/**
 * Lieferkette einer Bestellung über mehrere Leadsparten (v379).
 * Jede Sparte der Bestellung hat ihre eigene Kette. Station 1 ist immer die Bestellung selbst; was danach kommt – wohin ein Lead geht,
 * wenn Station 1 ihn nicht nimmt –, lässt sich für alle Sparten gemeinsam festlegen oder für einzelne.
 * Hier steht die Rechnung dazu, eine Quelle für Server, Vorschau und Oberfläche:
 *  • der Fingerabdruck einer Kette (sind zwei Ketten gleich?),
 *  • der Plan, eine Kette auf die einer anderen Sparte zu übertragen (anpassen, ergänzen, entfernen, Reihenfolge),
 *  • die Wege einer Bestellung für die Bestellübersicht (Sparten mit demselben Weg stehen zusammen).
 */
export type RouteStop = {
  id: number; buyerName: string; buyerUserId: number | null; position: number; unitPrice: string | number; active: boolean; orderStop: boolean;
  reclamationWindowHours: number; maxLeads: number | null; geoCountry: string | null; geoMode: string; geoValues: unknown; fieldFilters: unknown;
  excludedSupplierIds: unknown; excludedBuyerUserIds: unknown; excludeAutomationDuplicates: boolean; phoneFilter: string; maxLeadAgeMinutes: number | null;
};
export type RouteRule = { stopId: number; reasonId: number; allowed: boolean; passOn: boolean };
export type RouteReason = { id: number; forwardToNextStop: boolean };
export type RouteFilter = { field: string; op: string; value?: string };
/** Was beim Übertragen einer Station mitgeht: alles außer ihrem Platz. */
export type StopValues = {
  buyerName: string; buyerUserId: number | null; unitPrice: string; active: boolean; reclamationWindowHours: number; maxLeads: number | null;
  geoCountry: string | null; geoMode: string; geoValues: string[]; fieldFilters: RouteFilter[]; excludedSupplierIds: number[]; excludedBuyerUserIds: number[];
  excludeAutomationDuplicates: boolean; phoneFilter: string; maxLeadAgeMinutes: number | null;
};
export type StopRuleValues = { reasonId: number; allowed: boolean; passOn: boolean };

const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(String).map((item) => item.trim()).filter(Boolean) : []);
const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.map(Number).filter((id) => Number.isInteger(id) && id > 0) : []);
const filtersOf = (value: unknown): RouteFilter[] => (Array.isArray(value) ? (value as Array<Partial<RouteFilter> | null>).filter((item): item is RouteFilter => Boolean(item && typeof item.field === "string" && item.field.trim())).map((item) => ({ field: item.field.trim(), op: String(item.op), ...(item.value !== undefined && item.value !== null && String(item.value) !== "" ? { value: String(item.value) } : {}) })) : []);
const priceText = (value: string | number) => (Number(value) || 0).toFixed(2);
/** Käufer einer Station: das Konto – ohne Konto der Name (Groß- und Kleinschreibung egal). Daran finden sich dieselben Stationen in zwei Ketten. */
export const stopBuyerKey = (stop: Pick<RouteStop, "buyerUserId" | "buyerName">): string => (stop.buyerUserId ? `u${stop.buyerUserId}` : `n:${String(stop.buyerName ?? "").trim().toLowerCase()}`);
/** Die Stationen nach Station 1 – der Reihe nach. */
export const extraStops = <T extends Pick<RouteStop, "orderStop" | "position">>(stops: T[]): T[] => stops.filter((stop) => !stop.orderStop).sort((a, b) => a.position - b.position);

/**
 * Einstellungen einer Station zum Übertragen. `foreignFields`: Felder, die es nur in der Sparte der Quelle gibt – ein Feld-Filter darauf
 * würde in der anderen Sparte jeden Lead abweisen, deshalb geht er nicht mit (und wird gemeldet).
 */
export function stopValues(stop: RouteStop, foreignFields: ReadonlySet<string> = new Set()): { values: StopValues; dropped: string[] } {
  const all = filtersOf(stop.fieldFilters);
  return {
    values: {
      buyerName: String(stop.buyerName).trim(), buyerUserId: stop.buyerUserId ?? null, unitPrice: priceText(stop.unitPrice), active: stop.active !== false, reclamationWindowHours: Number(stop.reclamationWindowHours ?? 24), maxLeads: stop.maxLeads ?? null,
      geoCountry: stop.geoCountry ?? null, geoMode: String(stop.geoMode ?? "landesweit"), geoValues: texts(stop.geoValues), fieldFilters: all.filter((item) => !foreignFields.has(item.field)), excludedSupplierIds: numbers(stop.excludedSupplierIds), excludedBuyerUserIds: numbers(stop.excludedBuyerUserIds),
      excludeAutomationDuplicates: Boolean(stop.excludeAutomationDuplicates), phoneFilter: String(stop.phoneFilter ?? "all"), maxLeadAgeMinutes: stop.maxLeadAgeMinutes ?? null,
    },
    dropped: all.filter((item) => foreignFields.has(item.field)).map((item) => item.field),
  };
}

/** Die Regeln einer Station, wie sie wirken: Ohne eigene Zeile gilt „erlaubt“ und die Vorgabe des Grundes. */
const ruleText = (stopId: number, rules: RouteRule[], reasons: RouteReason[]) => reasons.map((reason) => { const rule = rules.find((item) => item.stopId === stopId && item.reasonId === reason.id); return `${reason.id}:${rule ? (rule.allowed ? 1 : 0) : 1}${rule ? (rule.passOn ? 1 : 0) : reason.forwardToNextStop ? 1 : 0}`; }).join(",");
/**
 * Fingerabdruck einer Kette: die Stationen nach Station 1 in ihrer Reihenfolge – mit Käufer, Preis, allen Einstellungen und Regeln.
 * Zwei Ketten mit demselben Fingerabdruck machen mit einem Lead dasselbe. Für den Vergleich „Quelle → Ziel“ bekommt die Quelle die
 * `foreignFields` des Ziels (diese Filter könnten dort ohnehin nicht gelten).
 */
export function chainSignature(input: { stops: RouteStop[]; rules: RouteRule[]; reasons: RouteReason[]; foreignFields?: ReadonlySet<string> }): string {
  return JSON.stringify(extraStops(input.stops).map((stop) => {
    const { values } = stopValues(stop, input.foreignFields);
    return [stopBuyerKey(stop), values.unitPrice, values.active, values.reclamationWindowHours, values.maxLeads, values.geoCountry, values.geoMode, [...values.geoValues].sort(), values.fieldFilters.map((item) => `${item.field}|${item.op}|${item.value ?? ""}`).sort(), [...values.excludedSupplierIds].sort((a, b) => a - b), [...values.excludedBuyerUserIds].sort((a, b) => a - b), values.excludeAutomationDuplicates, values.phoneFilter, values.maxLeadAgeMinutes, ruleText(stop.id, input.rules, input.reasons)];
  }));
}

export type ChainCopyPlan = {
  /** Stationen des Ziels, die bleiben und angepasst werden */ updates: Array<{ id: number; values: StopValues; rules: StopRuleValues[] }>;
  /** Stationen, die im Ziel fehlen */ inserts: Array<{ values: StopValues; rules: StopRuleValues[] }>;
  /** Stationen des Ziels, die es in der Quelle nicht gibt */ removes: number[];
  /** Käufer der Stationen nach Station 1 in der neuen Reihenfolge */ order: string[];
  /** Feld-Filter, die nicht mitgehen: Das Feld gibt es in der Sparte des Ziels nicht */ dropped: Array<{ buyerName: string; field: string }>;
};
/**
 * Plan, die Kette der Quelle auf das Ziel zu übertragen: Danach hat das Ziel nach seiner Station 1 dieselben Stationen in derselben
 * Reihenfolge. Stationen mit demselben Käufer bleiben erhalten (mit ihren Zahlen) und werden angepasst; fehlende kommen dazu;
 * Stationen, die es in der Quelle nicht gibt, fallen weg. Station 1 (die Bestellung) fasst der Plan nie an.
 */
export function planChainCopy(input: { source: RouteStop[]; sourceRules: RouteRule[]; target: RouteStop[]; foreignFields?: ReadonlySet<string> }): ChainCopyPlan {
  const plan: ChainCopyPlan = { updates: [], inserts: [], removes: [], order: [], dropped: [] };
  const stationKeys = new Set(input.target.filter((stop) => stop.orderStop).map(stopBuyerKey)); // der Käufer der Bestellung steht im Ziel schon vorn
  const have = new Map<string, RouteStop>();
  for (const stop of extraStops(input.target)) { const key = stopBuyerKey(stop); if (have.has(key)) plan.removes.push(stop.id); else have.set(key, stop); } // derselbe Käufer doppelt: Nur die erste Station bleibt
  const seen = new Set<string>();
  for (const stop of extraStops(input.source)) {
    const key = stopBuyerKey(stop); if (seen.has(key) || stationKeys.has(key)) continue; seen.add(key);
    const { values, dropped } = stopValues(stop, input.foreignFields); for (const field of dropped) plan.dropped.push({ buyerName: values.buyerName, field });
    const rules = input.sourceRules.filter((rule) => rule.stopId === stop.id).map((rule) => ({ reasonId: rule.reasonId, allowed: Boolean(rule.allowed), passOn: Boolean(rule.passOn) }));
    const existing = have.get(key); if (existing) plan.updates.push({ id: existing.id, values, rules }); else plan.inserts.push({ values, rules });
    plan.order.push(key);
  }
  have.forEach((stop, key) => { if (!seen.has(key)) plan.removes.push(stop.id); });
  return plan;
}

/* ------------------------------------------------------------------ Gemeinsame Kette mehrerer Leadsparten (v391) */
type LinkChain = { id: number; /** gespeicherte Gruppe – leer: noch nie gespeichert */ linkGroup?: number | null; /** Fingerabdruck der Stationen (chainSignature) */ signature?: string };
/** Jede Gruppe bekommt als Zahl ihre kleinste Ketten-Nummer – so ist sie eindeutig, egal wer vorher dazugehörte. */
function canonicalGroups(labels: Map<number, number>): Map<number, number> {
  const lowest = new Map<number, number>(); labels.forEach((label, id) => lowest.set(label, Math.min(lowest.get(label) ?? id, id)));
  const out = new Map<number, number>(); labels.forEach((label, id) => out.set(id, lowest.get(label)!)); return out;
}
/**
 * Welche Sparten einer Bestellung teilen sich gerade eine Kette? Ketten-Nummer → Gruppe. Sobald einmal gespeichert wurde, gilt nur das
 * Gespeicherte (eine später dazugekommene Sparte steht allein). Davor – wie bis v390 – zählen Ketten mit denselben Stationen als gemeinsam.
 */
export function chainLinkGroups(chains: ReadonlyArray<LinkChain>): Map<number, number> {
  const saved = chains.some((chain) => chain.linkGroup != null); const labels = new Map<number, number>();
  if (saved) { for (const chain of chains) labels.set(chain.id, chain.linkGroup ?? -chain.id); return canonicalGroups(labels); }
  const bySignature = new Map<string, number>();
  for (const chain of [...chains].sort((a, b) => a.id - b.id)) { const key = chain.signature ?? `#${chain.id}`; if (!bySignature.has(key)) bySignature.set(key, chain.id); labels.set(chain.id, bySignature.get(key)!); }
  return canonicalGroups(labels);
}
/** Haben die Sparten dieser Bestellung ihre gemeinsame Kette schon einmal gespeichert? */
export const chainLinksSaved = (chains: ReadonlyArray<LinkChain>): boolean => chains.some((chain) => chain.linkGroup != null);
/**
 * „Speichern“ bei „Für welche Sparten gilt diese Kette?“: Die gezeigte Kette und die angehakten bilden eine Gruppe. Wer vorher mit ihnen
 * zusammen war und jetzt nicht mehr angehakt ist, bleibt bei seiner bisherigen Gruppe (ohne sie) – alle anderen bleiben, wie sie sind.
 * Ergebnis: für JEDE Kette der Bestellung die neue Gruppe (danach ist alles gespeichert).
 */
export function relinkChains(chains: ReadonlyArray<LinkChain>, chainId: number, linkedIds: ReadonlyArray<number>): Map<number, number> {
  const current = chainLinkGroups(chains); const group = new Set([chainId, ...linkedIds]); const next = new Map<number, number>();
  for (const chain of chains) next.set(chain.id, group.has(chain.id) ? 0 : current.get(chain.id) ?? chain.id); // 0 = die neue Gruppe (keine Ketten-Nummer ist 0)
  return canonicalGroups(next);
}

/* ------------------------------------------------------------------ v445: Wann gibt eine Station den Lead an die nächste weiter? */
export type PassOnKey = "dublette" | "gebiet" | "liefertag" | "hoechstmenge" | "filter" | "absage" | "reklamation";
/**
 * `label`: das Stichwort (z. B. „Dublette“); `detail`: der Satz dazu („… wenn der Kunde den Kontakt schon hat“);
 * `short` (v447): in einfachen Worten für die Übersicht unter der Kette („Käufer hat den Kontakt schon“, „Reklamation wegen „Dublette““)
 */
export type PassOn = { key: PassOnKey; label: string; detail: string; short: string };
export type PassOnStop = { geoCountry?: string | null; geoMode?: string | null; geoValues?: unknown; maxLeads?: number | null; fieldFilters?: unknown; excludedSupplierIds?: unknown; excludedBuyerUserIds?: unknown; excludeAutomationDuplicates?: boolean | null; phoneFilter?: string | null; maxLeadAgeMinutes?: number | null };
/** Gebiet einer Station in Worten – wie in der Kette („Landesweit“, „Bayern, Hessen“, „PLZ 53, 54 …“, „nur AT“) */
export function stopAreaText(stop: Pick<PassOnStop, "geoCountry" | "geoMode" | "geoValues">): string {
  const values = texts(stop.geoValues); const mode = String(stop.geoMode ?? "landesweit");
  const region = mode === "landesweit" || !values.length ? "" : mode === "bundesland" ? (values.length > 3 ? `${values.length} Bundesländer` : values.join(", ")) : `PLZ ${values.slice(0, 4).join(", ")}${values.length > 4 ? " …" : ""}`;
  return [stop.geoCountry ? `nur ${stop.geoCountry}` : "", region].filter(Boolean).join(" · ") || "Landesweit";
}
/**
 * v445 (Wunsch vom 06.12.: „Schreib hier dazu, welche Bedingung weitergegeben wird, als z. B. Dublette“): Wann eine Station den Lead an die
 * nächste weitergibt – kurz für die Zeile „Lieferkette“ der Auslieferungen. Dieselben Fälle wie beim Ausliefern (lead-pipeline: Dublette,
 * stopSkipReason, orderGate, Absage der Schnittstelle) und bei den Reklamationsgründen („an die nächste Station“) – und wie in der Kette
 * („Der Lead geht zur nächsten Station, wenn …“). Dublette immer; alles andere nur, wenn es bei der Station eingestellt ist.
 * Station 1 (die Auslieferung): das Gebiet und die Liefertage der Auslieferung (`order`).
 */
export function stopPassOn(input: { stop: PassOnStop; orderStop?: boolean; api: boolean; reclaim: { forwarding: string[]; total: number }; order?: { area: string | null; days: string | null } | null }): PassOn[] {
  const { stop } = input; const out: PassOn[] = [{ key: "dublette", label: "Dublette", detail: "der Kunde den Kontakt schon hat", short: "Käufer hat den Kontakt schon" }];
  const ownArea = stopAreaText(stop); const orderArea = input.orderStop && input.order?.area && input.order.area !== "Landesweit" ? input.order.area : "";
  if (orderArea || ownArea !== "Landesweit") out.push({ key: "gebiet", label: "Gebiet", detail: `das Gebiet nicht passt (${[orderArea, ownArea !== "Landesweit" ? ownArea : ""].filter(Boolean).join(" · ")})`, short: "Gebiet passt nicht" });
  if (input.orderStop && input.order?.days && input.order.days !== "jeden Tag") out.push({ key: "liefertag", label: "Liefertag", detail: `kein Liefertag ist oder eine Lieferpause läuft (geliefert wird ${input.order.days})`, short: `kein Liefertag (geliefert wird ${input.order.days})` });
  if (stop.maxLeads) out.push({ key: "hoechstmenge", label: "Höchstmenge", detail: `seine Höchstmenge erreicht ist (max. ${stop.maxLeads.toLocaleString("de-DE")})`, short: "Höchstmenge erreicht" });
  const fields = filtersOf(stop.fieldFilters).map((item) => `Feld „${item.field}“`);
  const filters = [...fields, ...(stop.phoneFilter && stop.phoneFilter !== "all" ? ["Telefonnummer"] : []), ...(stop.maxLeadAgeMinutes ? ["Alter des Leads"] : []), ...(numbers(stop.excludedSupplierIds).length ? ["ausgeschlossener Lieferant"] : []), ...(numbers(stop.excludedBuyerUserIds).length ? ["Kontakt bei einem ausgeschlossenen Käufer"] : []), ...(stop.excludeAutomationDuplicates ? ["Kopie aus einer Automation"] : [])];
  if (filters.length) out.push({ key: "filter", label: "Filter", detail: `ein Filter der Station nicht passt (${filters.join(", ")})`, short: "Filter passt nicht" });
  if (input.api) out.push({ key: "absage", label: "Absage", detail: "seine Schnittstelle den Lead ablehnt", short: "Schnittstelle lehnt ab" });
  if (input.reclaim.forwarding.length) out.push({ key: "reklamation", label: "Reklamation", detail: `er reklamiert – bei ${input.reclaim.forwarding.length === input.reclaim.total ? (input.reclaim.total === 1 ? "dem einen Grund" : `allen ${input.reclaim.total} Gründen`) : `${input.reclaim.forwarding.length} von ${input.reclaim.total} Gründen`} (${input.reclaim.forwarding.join(", ")})`, short: reclaimShort(input.reclaim) });
  return out;
}
/** v447: die Reklamation in einfachen Worten – ein oder zwei Gründe mit Namen, sonst ihre Zahl („jede Reklamation“, wenn alle weitergehen) */
function reclaimShort(reclaim: { forwarding: string[]; total: number }): string {
  const names = reclaim.forwarding.map((name) => `„${name}“`);
  if (names.length === 1) return `Reklamation wegen ${names[0]}`;
  if (names.length === 2) return `Reklamation wegen ${names[0]} oder ${names[1]}`;
  return names.length >= reclaim.total ? "jede Reklamation" : `Reklamation aus ${names.length} Gründen`;
}
/** Die Gründe einer Station in einem Satz: „Weiter zur nächsten Station, wenn der Kunde den Kontakt schon hat (Dublette), …“ */
export const passOnSentence = (items: PassOn[], last = false): string => `${last ? "Der Lead verlässt die Kette" : "Weiter zur nächsten Station"}, wenn ${items.map((item) => `${item.detail} (${item.label})`).join(", ")}.`;

/* ------------------------------------------------------------------ v447: die Übersicht unter der Kette */
/** Ein Grund in der Übersicht: kurz (`text`), beim Drüberfahren der ganze Satz (`title`) */
export type PassOnRuleItem = { key: PassOnKey; text: string; title: string };
/** Eine Zeile der Übersicht: wo es gilt („Jede Station“, „Station 1 zusätzlich“) und die Gründe dort */
export type PassOnRuleLine = { where: string; items: PassOnRuleItem[] };
const PASS_ON_ORDER: PassOnKey[] = ["dublette", "gebiet", "liefertag", "hoechstmenge", "filter", "absage", "reklamation"];
const PASS_ON_HINT: Partial<Record<PassOnKey, string>> = {
  dublette: "Das prüft die Software vor dem Senden – der Käufer bekommt den Lead dann gar nicht.",
  absage: "Das passiert beim Senden – der Käufer hat den Lead dann nicht.",
  reklamation: "Das ist erst nach dem Senden – und nur, wenn die Reklamation genehmigt wird. Bei den anderen Gründen endet der Lead an dieser Station. Ändern: „Kette bearbeiten“ → Station anklicken → „Wenn der Kunde reklamiert“.",
};
/** Der Satz einer Station allein gelesen: „der Käufer“ statt „er“ / „der Kunde“ (im Satz am Pfeil steht der Kunde davor) */
const ownSentence = (detail: string): string => detail.replace(/^der Kunde /, "der Käufer ").replace(/^er reklamiert/, "der Käufer reklamiert").replace(/^seine Höchstmenge/, "die Höchstmenge der Station").replace(/^seine Schnittstelle/, "die Schnittstelle des Käufers");
const stationList = (numbers: number[]): string => (numbers.length === 1 ? `Station ${numbers[0]}` : `Station ${numbers.slice(0, -1).join(", ")} und ${numbers[numbers.length - 1]}`);
/**
 * v447 (Wunsch vom 07.12.: „Schreib es einfacher und übersichtlicher“ – zu „Wieso stehen hier so viele Dinge bei den Weitergaben?“):
 * Wann ein Lead zur nächsten Station geht – einmal für die ganze Kette statt an jedem Pfeil. Gleiche Gründe stehen zusammen: Was an jeder
 * eingeschalteten Station gilt, steht in der Zeile „Jede Station“, der Rest darunter („Station 1 zusätzlich“). Haben die Sparten verschiedene
 * Wege und gilt etwas nicht überall gleich, steht die Sparte dabei („Station 2 bei Photovoltaik“). Ausgeschaltete Ketten und Stationen zählen
 * nicht – über sie geht kein Lead. `names`: je Weg seine Sparten in Worten (wie in der Zeile der Kette).
 * v448 (07.12.: „Ich hab die Kette ausgemacht, aber unten erscheinen noch Dinge“): Hat keine eingeschaltete Kette eine zweite eingeschaltete
 * Station, gibt es nichts weiterzugeben – dann keine Übersicht (am Pfeil vor „sonst frei für …“ steht beim Drüberfahren weiter der Satz).
 */
export function passOnOverview(routes: ReadonlyArray<Pick<OrderRoute, "active" | "stops">>, names: ReadonlyArray<string> = []): PassOnRuleLine[] {
  if (!routes.some((route) => route.active && route.stops.filter((stop) => stop.active).length >= 2)) return [];
  type Spot = { route: number; station: number };
  const all: Spot[] = []; const found = new Map<string, { key: PassOnKey; text: string; spots: Spot[]; details: string[] }>();
  routes.forEach((route, routeIndex) => {
    if (!route.active) return;
    route.stops.forEach((stop, index) => {
      if (!stop.active) return; const spot = { route: routeIndex, station: index + 1 }; all.push(spot);
      for (const item of stop.passOn ?? []) {
        const text = item.short || item.label; const id = `${item.key}|${text}`;
        const entry = found.get(id) ?? { key: item.key, text, spots: [], details: [] }; entry.spots.push(spot); entry.details.push(item.detail); found.set(id, entry);
      }
    });
  });
  if (!found.size) return [];
  const routesWithStations = Array.from(new Set(all.map((spot) => spot.route)));
  const everywhere = (spots: Spot[]) => all.length > 1 && spots.length === all.length;
  const where = (spots: Spot[]): string => {
    if (everywhere(spots)) return "Jede Station";
    const byRoute = new Map<number, number[]>(); for (const spot of spots) byRoute.set(spot.route, [...(byRoute.get(spot.route) ?? []), spot.station]);
    const lists = Array.from(byRoute.values());
    if (byRoute.size === routesWithStations.length && new Set(lists.map((numbers) => numbers.join(","))).size === 1) return stationList(lists[0]);
    const text = Array.from(byRoute.entries()).map(([routeIndex, numbers]) => `${numbers.length > 1 && numbers.length === all.filter((spot) => spot.route === routeIndex).length ? "jede Station" : stationList(numbers)} bei ${names[routeIndex] || `Weg ${routeIndex + 1}`}`).join(", ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const title = (item: { key: PassOnKey; spots: Spot[]; details: string[] }): string => {
    const byDetail = new Map<string, Spot[]>(); item.details.forEach((detail, index) => byDetail.set(detail, [...(byDetail.get(detail) ?? []), item.spots[index]]));
    const when = byDetail.size === 1 ? ownSentence(item.details[0]) : Array.from(byDetail.entries()).map(([detail, spots]) => `${ownSentence(detail)} (${where(spots)})`).join(" oder ");
    return [`Weiter zur nächsten Station, wenn ${when}.`, PASS_ON_HINT[item.key]].filter(Boolean).join(" ");
  };
  const lines = new Map<string, { spots: Spot[]; items: Array<{ key: PassOnKey; text: string; spots: Spot[]; details: string[] }> }>();
  found.forEach((entry) => { const id = JSON.stringify(entry.spots.map((spot) => [spot.route, spot.station])); const line = lines.get(id) ?? { spots: entry.spots, items: [] }; line.items.push(entry); lines.set(id, line); });
  const someEverywhere = Array.from(lines.values()).some((line) => everywhere(line.spots));
  return Array.from(lines.values())
    .sort((a, b) => Number(everywhere(b.spots)) - Number(everywhere(a.spots)) || a.spots[0].station - b.spots[0].station || a.spots[0].route - b.spots[0].route)
    .map((line) => ({
      where: someEverywhere && !everywhere(line.spots) ? `${where(line.spots)} zusätzlich` : where(line.spots),
      items: [...line.items].sort((a, b) => PASS_ON_ORDER.indexOf(a.key) - PASS_ON_ORDER.indexOf(b.key)).map((item) => ({ key: item.key, text: item.text, title: title(item) })),
    }));
}

/* ------------------------------------------------------------------ Bestellübersicht: wohin die Leads einer Bestellung gehen */
export type OrderRouteStop = { position: number; buyerName: string; unitPrice: number; active: boolean; orderStop: boolean; maxLeads: number | null; /** v445: wann sie den Lead weitergibt */ passOn: PassOn[] };
export type OrderRoute = { /** Sparten mit diesem Weg – in der Reihenfolge der Bestellung */ categoryIds: number[]; chainIds: number[]; /** die Kette ist eingeschaltet */ active: boolean; /** nimmt keine Station den Lead: frei für andere Ketten – oder zurück an die Quelle */ returns: boolean; stops: OrderRouteStop[]; /** v500: das Kundenkonto je Station (wie stopBuyerKey) – für „Warum getrennt?“ */ buyerKeys?: string[] };
type RouteChain = { id: number; categoryId: number; status: string; exhaustedAction?: string | null; stops: Array<Pick<RouteStop, "buyerName" | "buyerUserId" | "position" | "unitPrice" | "active" | "orderStop" | "maxLeads"> & { /** v445 */ passOn?: PassOn[] | null }> };
/**
 * Die Wege einer Bestellung: je Leadsparte die Stationen der Reihe nach. Sparten, deren Leads denselben Weg nehmen (dieselben Käufer in
 * derselben Reihenfolge, gleicher Preis, gleich ein- oder ausgeschaltet), stehen zusammen. Es zählen nur die Sparten der Bestellung.
 */
export function orderRoutes(chains: RouteChain[], categoryIds: number[]): OrderRoute[] {
  const routes: Array<OrderRoute & { key: string }> = [];
  for (const categoryId of categoryIds) {
    const chain = chains.filter((item) => item.categoryId === categoryId).sort((a, b) => Number(b.status === "aktiv") - Number(a.status === "aktiv") || a.id - b.id)[0]; if (!chain) continue;
    const stops = [...chain.stops].sort((a, b) => a.position - b.position).map((stop) => ({ position: stop.position, buyerName: String(stop.buyerName), unitPrice: Number(stop.unitPrice) || 0, active: stop.active !== false, orderStop: Boolean(stop.orderStop), maxLeads: stop.maxLeads ?? null, passOn: stop.passOn ?? [], key: stopBuyerKey(stop) }));
    // v445: auch die Gründe, wann eine Station weitergibt – Sparten mit anderen Gründen (z. B. anderen Reklamationsgründen) stehen getrennt
    const active = chain.status === "aktiv"; const returns = chain.exhaustedAction === "return"; const key = JSON.stringify([active, returns, stops.map((stop) => [stop.key, stop.unitPrice, stop.active, stop.orderStop, stop.maxLeads, stop.passOn.map((item) => item.detail)])]);
    const same = routes.find((route) => route.key === key);
    if (same) { same.categoryIds.push(categoryId); same.chainIds.push(chain.id); } else routes.push({ key, categoryIds: [categoryId], chainIds: [chain.id], active, returns, stops: stops.map(({ key: _key, ...stop }) => stop), buyerKeys: stops.map((stop) => stop.key) });
  }
  return routes.map(({ key: _key, ...route }) => route);
}
const euroText = (value: number) => `${value.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const buyerLook = (route: Pick<OrderRoute, "stops">) => JSON.stringify(route.stops.map((stop) => stop.buyerName.trim().toLowerCase()));
/**
 * v500 (Frage vom 13.12.: „wieso sind hier einmal zwei Kategorien und einmal eine Kategorie?“): Kategorien stehen nur dann in einer Zeile,
 * wenn ihr Weg genau gleich ist. Haben zwei Zeilen dieselben Käufer in derselben Reihenfolge, steht je Zeile in Worten, was anders ist – auch
 * das, was man an den Stationen nicht sieht: Höchstmenge, ein anderes Kundenkonto mit demselben Namen, andere Gründe zum Weitergeben.
 * Je Weg ein Satz – leer, wenn die Zeile andere Käufer hat (dann sieht man den Unterschied) oder es nur eine Zeile gibt.
 */
export function routeDifferences(routes: ReadonlyArray<OrderRoute>, names: ReadonlyArray<string> = []): string[] {
  return routes.map((route, index) => {
    const twins = routes.map((other, at) => ({ other, at })).filter(({ other, at }) => at !== index && other.stops.length === route.stops.length && buyerLook(other) === buyerLook(route));
    if (!twins.length) return "";
    const items: string[] = [];
    if (twins.some(({ other }) => other.active !== route.active)) items.push(`die Kette ist hier ${route.active ? "eingeschaltet" : "ausgeschaltet"}`);
    route.stops.forEach((stop, at) => {
      const station = `Station ${at + 1}`; const others = twins.map(({ other }) => other.stops[at]);
      if (others.some((item) => item.unitPrice !== stop.unitPrice)) items.push(`${station} kostet hier ${euroText(stop.unitPrice)}`);
      if (others.some((item) => item.active !== stop.active)) items.push(`${station} ist hier ${stop.active ? "eingeschaltet" : "ausgeschaltet"}`);
      const key = route.buyerKeys?.[at]; if (key && twins.some(({ other }) => other.buyerKeys?.[at] && other.buyerKeys[at] !== key)) items.push(`${station} ist hier ein anderes Kundenkonto mit demselben Namen`);
      if (others.some((item) => (item.maxLeads ?? null) !== (stop.maxLeads ?? null))) items.push(stop.maxLeads ? `${station} bekommt hier höchstens ${stop.maxLeads.toLocaleString("de-DE")} Leads` : `${station} hat hier keine Höchstmenge`);
      // die Höchstmenge steht schon oben – bei den Gründen zum Weitergeben zählt sie nicht noch einmal
      const reasons = (list: PassOn[]) => list.filter((item) => item.key !== "hoechstmenge");
      const mine = reasons(stop.passOn); const labels = new Set<string>();
      for (const item of others) { const theirs = reasons(item.passOn); for (const own of mine) if (!theirs.some((other) => other.detail === own.detail)) labels.add(own.label); for (const other of theirs) if (!mine.some((own) => own.detail === other.detail)) labels.add(other.label); }
      if (labels.size) items.push(`${station} gibt hier bei anderen Gründen weiter (${Array.from(labels).join(", ")})`);
    });
    if (twins.some(({ other }) => other.returns !== route.returns)) items.push(route.returns ? "nimmt keine Station den Lead, geht er hier zurück an die Quelle" : "nimmt keine Station den Lead, ist er hier frei für deine anderen Ketten");
    if (!items.length) items.push("eine Einstellung der Stationen ist anders");
    const other = twins.map(({ at }) => names[at]).filter(Boolean).map((name) => `„${name}“`).join(" und ");
    return `${other ? `Anders als bei ${other}` : "Anders als die Zeile mit denselben Käufern"}: ${items.join(", ")}.`;
  });
}
/** Was passiert, wenn keine Station den Lead nimmt – in Worten. */
export const routeEnd = (route: Pick<OrderRoute, "returns">): string => (route.returns ? "geht er zurück an die Quelle" : "ist er frei für deine anderen Ketten und Auslieferungen");
/**
 * Der Weg in Sätzen: „Jeder Lead geht zuerst an A. Nimmt A ihn nicht, geht er an B, danach an C. Nimmt ihn keine Station, ist er frei …“ –
 * oder was fehlt. Ausgeschaltete Stationen werden übersprungen.
 */
export function routeSentence(route: Pick<OrderRoute, "active" | "stops" | "returns">): string {
  if (!route.active) return "Diese Kette ist ausgeschaltet – über sie geht kein Lead raus.";
  const buyers = route.stops.filter((stop) => stop.active).map((stop) => stop.buyerName);
  if (!buyers.length) return "Noch keine eingeschaltete Station – über diese Kette geht kein Lead raus.";
  if (buyers.length === 1) return `Jeder Lead geht an ${buyers[0]}. Nimmt ${buyers[0]} ihn nicht, ${routeEnd(route)} – es gibt keine weitere Station.`;
  const rest = buyers.slice(1).map((buyer, index) => (index === 0 ? `geht er an ${buyer}` : `danach an ${buyer}`)).join(", ");
  return `Jeder Lead geht zuerst an ${buyers[0]}. Nimmt ${buyers[0]} ihn nicht, ${rest}. Nimmt ihn keine Station, ${routeEnd(route)}.`;
}

/** Die Lieferkette kurz für eine Kachel: „Aurora Home → Vektor Klima“; bei mehreren Wegen deren Zahl. */
export function routeShort(routes: OrderRoute[]): { text: string; title: string } {
  if (!routes.length) return { text: "noch keine", title: "Für diese Auslieferung gibt es noch keine Lieferkette. Sie entsteht, sobald du die Auslieferung speicherst." };
  if (routes.length > 1) return { text: `${routes.length} Wege – je nach Kategorie`, title: routes.map((route) => routeSentence(route)).join(" · ") };
  const route = routes[0]; const names = route.stops.filter((stop) => stop.active).map((stop) => stop.buyerName);
  return { text: !route.active ? "ausgeschaltet" : names.length ? names.join(" → ") : "keine eingeschaltete Station", title: routeSentence(route) };
}
