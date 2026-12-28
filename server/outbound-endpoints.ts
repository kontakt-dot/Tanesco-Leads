/**
 * Ausgehende API-Calls (Benutzer → Integration), Partner-Response-Mapping und Lieferanten-Rückgabe-Webhooks.
 *
 *  - Endpoints je Käufer und Lead-Kategorie: Methode, URL, Quell-/Feld-Filter, Header, Anmeldung per Token,
 *    Body-Template mit Platzhaltern {{first_name}} … {{custom_data.<key>}}, Werte-Mapping, Round-Robin.
 *  - Antworten werden protokolliert (integrationEvents.endpointId), die Partner-Referenz im Lead gespeichert.
 *  - Fehlerantworten laufen durch das Response-Mapping → Reklamationsgrund (siehe evaluateResponseRules).
 */
import { and, eq, inArray } from "drizzle-orm";
import { categoryFields, deliveryEndpoints, integrationEvents, leadCategories, leadStatusEvents, leads, memberOperationalSettings, memberships, partnerResponseRules, reclamationReasons, supplierReturnWebhooks, type DeliveryEndpoint, type PartnerResponseRule } from "../drizzle/schema";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "./integration-secrets";
import { conversationFieldKeys, leadSalutation } from "../shared/lead-fields";
import { isWattfoxTemplate, wattfoxProductName, wattfoxRejectedOption, wattfoxSwapMain, wattfoxWithoutField, type WattfoxPayload } from "../shared/wattfox";
import { isAroundhomeTemplate } from "../shared/aroundhome";
import { isEnpalTemplate } from "../shared/enpal"; // v574
import { isPartnerDuplicate } from "../shared/partner-duplicate";
import { categoryTier, isKombiCategory } from "../shared/category-order"; // v562
import { QUICK_RETRY_POLICY } from "../shared/delivery-retry";
import { isGhlTemplate } from "../shared/gohighlevel";
import type { BuyerPushItem } from "../shared/buyer-pull";
import { sendToGhl } from "./gohighlevel";
import type { Db, LeadRow } from "./lead-pipeline";

export { PLACEHOLDERS, leadTemplateValues, renderTemplate, buildEndpointBody, matchesFieldFilters, matchesSourceFilter, selectEndpoints, extractPartnerReference, evaluateResponseRules, type FieldFilter, type ValueMapping, type HeaderPair, type AuthConfig } from "./outbound-templates";
import { buildEndpointBody, endpointGapReason, evaluateResponseRules, leadFilterValues, leadTemplateValues, readPath, selectEndpoints, extractPartnerReference, type AuthConfig, type HeaderPair } from "./outbound-templates";

/* ------------------------------------------------------------------ Anmeldung per Token */

const tokenCache = new Map<number, { token: string; expiresAt: number }>();
/** Nach dem Speichern eines Endpoints: zwischengespeicherten Token vergessen – mit geänderten Zugangsdaten wird neu angemeldet (sonst merkte man einen Fehler erst nach Ablauf). */
export function forgetEndpointToken(endpointId: number) { tokenCache.delete(endpointId); }


async function obtainToken(endpoint: DeliveryEndpoint, auth: AuthConfig, fetchImpl: typeof fetch, force = false) {
  const cached = tokenCache.get(endpoint.id);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.token;
  const credentials = Object.fromEntries(auth.credentials.filter((pair) => pair.name).map((pair) => [pair.name, pair.value]));
  const response = await fetchImpl(auth.loginUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(credentials) });
  const text = await response.text();
  if (!response.ok) throw new Error(`Anmeldung beim Partner fehlgeschlagen (HTTP ${response.status})`);
  let parsed: unknown = text; try { parsed = JSON.parse(text); } catch { /* Token als Klartext */ }
  const token = String(readPath(parsed, auth.tokenPath) ?? (typeof parsed === "string" ? parsed : "")).trim();
  if (!token) throw new Error(`Token nicht in der Anmelde-Antwort gefunden (${auth.tokenPath})`);
  const ttl = auth.ttlMinutes && auth.ttlMinutes > 0 ? auth.ttlMinutes * 60_000 : 0;
  tokenCache.set(endpoint.id, { token, expiresAt: ttl ? Date.now() + ttl : 0 });
  return token;
}

/**
 * Nur anmelden, nichts senden: Stimmen Anmelde-Adresse und Zugang? Für Live-Systeme (Wattfox) – dort soll kein erfundener Testlead landen.
 * Der Token wird wie sonst zwischengespeichert.
 */
export async function checkEndpointLogin(endpoint: DeliveryEndpoint, options: { fetchImpl?: typeof fetch } = {}): Promise<{ ok: boolean; status: number; error?: string }> {
  const auth = endpoint.authEnabled ? decryptAuth(endpoint.authConfigEncrypted) : null;
  if (!auth?.loginUrl) return { ok: false, status: 0, error: "Für diesen Endpoint ist keine Anmeldung eingerichtet" };
  try { await obtainToken(endpoint, auth, options.fetchImpl ?? fetch, true); return { ok: true, status: 200 }; }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error); const status = Number(/HTTP (\d{3})/.exec(message)?.[1] ?? 0);
    return { ok: false, status, error: status || /Token/.test(message) ? message : `Die Anmelde-Adresse ist nicht erreichbar (${message})` };
  }
}

export function decryptHeaders(encrypted: string | null): HeaderPair[] { if (!encrypted) return []; try { const parsed = JSON.parse(decryptIntegrationSecret(encrypted)); return Array.isArray(parsed) ? parsed : []; } catch { return []; } }
export function decryptAuth(encrypted: string | null): AuthConfig | null { if (!encrypted) return null; try { return JSON.parse(decryptIntegrationSecret(encrypted)) as AuthConfig; } catch { return null; } }
export const encryptJson = (value: unknown) => encryptIntegrationSecret(JSON.stringify(value));

/* ------------------------------------------------------------------ Senden */

/** v414: Zusatzangabe, die Wattfox nicht kannte – ohne das Feld gesendet. Seit v475 steht der Wert nicht mehr im Hinweisfeld (von v471 bis v474: `noted`). */
export type DroppedField = { field: string; label: string; value: string };
export type EndpointSendResult = { endpointId: number; url: string; status: number | undefined; ok: boolean; body: string; partnerReference: string | null; error?: string; requestBody?: string; /** v414 */ dropped?: DroppedField[]; /** v416: Wattfox kannte den Kunden schon für das Hauptprodukt – mit dem anderen Produkt vorn noch einmal gesendet */ switched?: { from: string; to: string }; /** v519: geliefert, aber mit Hinweis fürs Lead-Log (GoHighLevel: Kontakt da, Karte fehlt) */ notice?: string };

/**
 * v414: Werte, die Wattfox schon einmal nicht kannte (Feld → Werte). Solange der Server läuft, geht der Lead gleich ohne dieses Feld raus –
 * so gibt es nicht bei jedem Lead erst eine Ablehnung. Nach einem Neustart lernt die Software es beim ersten Lead wieder.
 */
const wattfoxRefused = new Map<string, Set<string>>();
const refusedKey = (value: unknown) => (Array.isArray(value) ? value.map((item) => String(item)).join(", ") : String(value));
/** Für Tests: alles Gelernte vergessen. */
export function forgetWattfoxRefusals() { wattfoxRefused.clear(); }
/** Höchstens so oft hintereinander ein Feld weglassen und neu senden. */
const WATTFOX_RETRIES = 3;

export async function sendToEndpoint(endpoint: DeliveryEndpoint, values: Record<string, unknown>, options: { fetchImpl?: typeof fetch; skipEmptyFields?: boolean } = {}): Promise<EndpointSendResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const built = buildEndpointBody(endpoint, values);
  // v414: Wattfox – Werte, die Wattfox schon einmal nicht kannte, gleich aus dem Feld nehmen (ohne Ablehnung vorweg); seit v475 nicht mehr ins Hinweisfeld
  const wattfox = built.json && isWattfoxTemplate(endpoint.bodyTemplate) && Boolean(built.payload) && typeof built.payload === "object" && !Array.isArray(built.payload);
  let payload = built.payload; const dropped: DroppedField[] = [];
  if (wattfox) for (const [field, refused] of Array.from(wattfoxRefused.entries())) {
    const current = (payload as WattfoxPayload)[field]; if (current === undefined || !refused.has(refusedKey(current))) continue;
    const without = wattfoxWithoutField(payload as WattfoxPayload, field); if (without) { payload = without.payload; dropped.push({ field, label: without.label, value: without.value }); }
  }
  // v574: bei Enpal gehen leere Pflichtfelder mit („probieren wir es mit einem leeren Feld“) – nie weggelassen
  const serialize = () => (built.json ? JSON.stringify(options.skipEmptyFields && !isEnpalTemplate(endpoint.bodyTemplate) ? stripEmpty(payload) : payload) : built.body);
  let body = serialize();
  // Wattfox-Vorlage: Fehlt eine Pflichtangabe, geht der Lead gar nicht erst raus – sonst lehnt Wattfox ihn ab. 422 = „Angaben falsch“ unter API-Fehler (Lead korrigieren, noch einmal ausliefern)
  if (built.missing?.length) { const message = `Für ${isAroundhomeTemplate(endpoint.bodyTemplate) ? "Aroundhome" : isEnpalTemplate(endpoint.bodyTemplate) /* v574 */ ? "Enpal" : "Wattfox"} fehlt: ${built.missing.join(", ")} – nicht gesendet`; /* v451: auch die Aroundhome-Vorlage */ return { endpointId: endpoint.id, url: endpoint.url, status: 422, ok: false, body: JSON.stringify({ error: message }), partnerReference: null, error: message, requestBody: body }; }
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  for (const pair of decryptHeaders(endpoint.headersEncrypted)) if (pair.name) headers[pair.name.toLowerCase()] = pair.value;
  const auth = endpoint.authEnabled ? decryptAuth(endpoint.authConfigEncrypted) : null;
  // v519: Vorlage „GoHighLevel“ – mehrere Aufrufe je Lead (Kontakt suchen, anlegen, Karte, Notiz); der Schlüssel steht in der Kopfzeile „Authorization“
  if (isGhlTemplate(endpoint.bodyTemplate)) {
    try { const sent = await sendToGhl(endpoint, payload as BuyerPushItem, headers, fetchImpl); return { endpointId: endpoint.id, url: endpoint.url, ...sent }; }
    catch (error) { return { endpointId: endpoint.id, url: endpoint.url, status: undefined, ok: false, body: "", partnerReference: null, error: error instanceof Error ? error.message : "Unbekannter Fehler", requestBody: body }; }
  }
  const attempt = async (forceLogin: boolean) => {
    if (auth?.loginUrl) { const token = await obtainToken(endpoint, auth, fetchImpl, forceLogin); headers[(auth.headerName || "authorization").toLowerCase()] = `${auth.prefix ? `${auth.prefix} ` : ""}${token}`; }
    const response = await fetchImpl(endpoint.url, { method: endpoint.method, headers, body });
    const text = await response.text().catch(() => "");
    return { response, text };
  };
  try {
    let { response, text } = await attempt(false);
    if ((response.status === 401 || response.status === 403) && auth?.loginUrl) ({ response, text } = await attempt(true));
    // v414: Kennt Wattfox den Wert einer Zusatzangabe nicht („4013: Invalid option "…" for field …“), geht der Lead gleich noch einmal raus –
    // ohne dieses Feld (seit v475 kommt der Wert nicht mehr ins Hinweisfeld – Wunsch von Wattfox). Pflichtangaben lässt die Software nie weg (dann bleibt es bei der Ablehnung).
    const fixUnknownValues = async () => {
      for (let round = 0; wattfox && response.status === 400 && round < WATTFOX_RETRIES; round += 1) {
        const refused = wattfoxRejectedOption(text); if (!refused) break;
        const sentValue = (payload as WattfoxPayload)[refused.field];
        const without = wattfoxWithoutField(payload as WattfoxPayload, refused.field); if (!without) break;
        wattfoxRefused.set(refused.field, (wattfoxRefused.get(refused.field) ?? new Set<string>()).add(refusedKey(sentValue)));
        payload = without.payload; dropped.push({ field: refused.field, label: without.label, value: without.value }); body = serialize();
        ({ response, text } = await attempt(false));
      }
    };
    await fixUnknownValues();
    // v416: Kennt Wattfox den Kunden schon für das Hauptprodukt („already know“) und will er beides (PV und Wärmepumpe), geht der Lead einmal
    // mit dem anderen Produkt vorn raus – z. B. Heizung (Wärmepumpe) mit Photovoltaik als Zusatzinteresse. Kennt Wattfox ihn auch dafür, bleibt es bei der Dublette.
    let switched: { from: string; to: string } | undefined;
    if (wattfox && response.status === 400 && isPartnerDuplicate(response.status, text)) {
      const swap = wattfoxSwapMain(payload as WattfoxPayload);
      if (swap) { payload = swap.payload; body = serialize(); switched = { from: wattfoxProductName(swap.from), to: wattfoxProductName(swap.to) }; ({ response, text } = await attempt(false)); await fixUnknownValues(); }
    }
    return { endpointId: endpoint.id, url: endpoint.url, status: response.status, ok: response.ok, body: text.slice(0, 5000), partnerReference: extractPartnerReference(text), requestBody: body, ...(dropped.length ? { dropped } : {}), ...(switched ? { switched } : {}) };
  } catch (error) {
    return { endpointId: endpoint.id, url: endpoint.url, status: undefined, ok: false, body: "", partnerReference: null, error: error instanceof Error ? error.message : "Unbekannter Fehler", requestBody: body, ...(dropped.length ? { dropped } : {}) };
  }
}

function stripEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (value && typeof value === "object") { const out: Record<string, unknown> = {}; for (const [key, item] of Object.entries(value as Record<string, unknown>)) { if (item === null || item === undefined || item === "") continue; out[key] = stripEmpty(item); } return out; }
  return value;
}

/* ------------------------------------------------------------------ Laden je Käufer */

/**
 * v562 – Kombi-Leads gehen als Wärmepumpe raus („Kombi-Leads mitliefern“ in der Auslieferung): Hat der Käufer keine eigene Schnittstelle für „Kombi-Leads“,
 * nimmt die Software seine Schnittstelle der Wärmepumpe – mit deren Einstellungen (bei Aroundhome z. B. „Heizung (586)“). Eine eigene Schnittstelle für
 * Kombi-Leads geht immer vor. Sonst (keine Kombi-Kategorie, keine Wärmepumpen-Schnittstelle): null – dann gilt wie bisher die Kategorie des Leads.
 */
export async function kombiEndpointCategory(db: Db, tenantId: number, membershipId: number, categoryId: number): Promise<number | null> {
  const rows = await db.select({ id: leadCategories.id, name: leadCategories.name, shortcode: leadCategories.shortcode, isTemplate: leadCategories.isTemplate }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId));
  const own = rows.find((row) => row.id === categoryId); if (!own || !isKombiCategory(own)) return null;
  const heat = rows.filter((row) => !row.isTemplate && row.id !== categoryId && categoryTier(row) === 1); if (!heat.length) return null;
  const used = new Set((await db.select({ categoryId: deliveryEndpoints.categoryId }).from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId), inArray(deliveryEndpoints.categoryId, heat.map((row) => row.id))))).map((row) => row.categoryId));
  return heat.find((row) => used.has(row.id))?.id ?? null;
}

export async function loadBuyerEndpoints(db: Db, tenantId: number, buyerUserId: number, categoryId: number) {
  const membership = (await db.select({ id: memberships.id, status: memberships.status }).from(memberships).where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, buyerUserId))).limit(1))[0];
  if (!membership) return { membership: null, endpoints: [] as DeliveryEndpoint[], rules: [] as PartnerResponseRule[], mappingEnabled: false };
  const own = await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membership.id), eq(deliveryEndpoints.categoryId, categoryId)));
  const asHeat = own.length ? null : await kombiEndpointCategory(db, tenantId, membership.id, categoryId); // v562: Kombi-Lead ohne eigene Schnittstelle → die der Wärmepumpe
  const [endpoints, settings, rules] = await Promise.all([
    asHeat ? db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membership.id), eq(deliveryEndpoints.categoryId, asHeat))) : Promise.resolve(own),
    db.select({ responseMappingEnabled: memberOperationalSettings.responseMappingEnabled }).from(memberOperationalSettings).where(eq(memberOperationalSettings.membershipId, membership.id)).limit(1),
    db.select().from(partnerResponseRules).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, membership.id))),
  ]);
  return { membership, endpoints, rules, mappingEnabled: settings[0]?.responseMappingEnabled ?? false };
}

/** Felder der Lead-Kategorie, die nach Gespräch klingen (v398) – am Schlüssel oder am Namen; sie gehen nie mit, auch nicht über Platzhalter. */
export async function conversationKeysOf(db: Db, categoryId: number): Promise<string[]> {
  return conversationFieldKeys(await db.select({ fieldKey: categoryFields.fieldKey, label: categoryFields.label }).from(categoryFields).where(eq(categoryFields.categoryId, categoryId)));
}
/** Kategorie für die Übergabe: Name, Kürzel und die Felder mit Gesprächs-Namen. */
async function deliveryCategory(db: Db, categoryId: number) {
  const [rows, conversationKeys] = await Promise.all([db.select({ name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(eq(leadCategories.id, categoryId)).limit(1), conversationKeysOf(db, categoryId)]);
  return rows[0] ? { ...rows[0], conversationKeys } : undefined;
}

/**
 * v460: Warum dieser Käufer den Lead über seine Schnittstelle nicht bekommen kann – sonst null (siehe endpointGapReason).
 * Geprüft wird mit derselben Auswahl wie beim Senden (handOverToBuyerEndpoints), also auch mit den Filtern der Endpoints.
 * Ein Käufer mit einer älteren Partner-Anbindung liefert weiter darüber (kein Grund).
 */
export async function buyerEndpointGap(db: Db, input: { tenantId: number; buyerUserId: number; lead: LeadRow; buyerName: string; extraValues?: Record<string, unknown> }): Promise<string | null> {
  const membership = (await db.select({ id: memberships.id, integrationId: memberships.integrationId }).from(memberships).where(and(eq(memberships.tenantId, input.tenantId), eq(memberships.userId, input.buyerUserId))).limit(1))[0];
  if (!membership || membership.integrationId) return null;
  const all = await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, input.tenantId), eq(deliveryEndpoints.membershipId, membership.id)));
  if (!all.length) return null;
  const category = await deliveryCategory(db, input.lead.categoryId);
  // v562: Kombi-Lead ohne eigene Schnittstelle – geprüft wird die Schnittstelle der Wärmepumpe (dieselbe Auswahl wie beim Senden)
  const asHeat = all.some((endpoint) => endpoint.categoryId === input.lead.categoryId) ? null : await kombiEndpointCategory(db, input.tenantId, membership.id, input.lead.categoryId);
  return endpointGapReason(all, { categoryId: asHeat ?? input.lead.categoryId, supplierId: input.lead.supplierId }, leadFilterValues(input.lead, category, input.extraValues), { buyer: input.buyerName, category: category?.name ?? "diese Kategorie" });
}

export type BuyerHandOver = { attempted: boolean; ok: boolean; status: number | undefined; results: EndpointSendResult[]; partnerReference: string | null; matchedRule: (PartnerResponseRule & { reasonName: string; forwardToNextStop: boolean }) | null; summary: string; /** v414: Antwort des Empfängers bei einer Ablehnung (Dublette erkennen, Grund im Lead-Log) */ failureText?: string; /** v515: Die Schnittstelle, an der es scheiterte, hat die Regel „3 Versuche im Abstand von 5 Minuten“ – jede Antwort 400 bis 599 zählt dann als Störung, nicht als Nein */ quickRetry?: boolean };

/** Übergabe eines Leads an alle passenden Endpoints des Käufers; protokolliert jede Antwort und speichert die Partner-Referenz. */
export async function handOverToBuyerEndpoints(db: Db, input: { tenantId: number; buyerUserId: number; lead: LeadRow; extraValues?: Record<string, unknown>; skipEmptyFields?: boolean; fetchImpl?: typeof fetch }): Promise<BuyerHandOver> {
  const loaded = await loadBuyerEndpoints(db, input.tenantId, input.buyerUserId, input.lead.categoryId);
  const category = await deliveryCategory(db, input.lead.categoryId);
  let values = leadTemplateValues(input.lead, category, input.extraValues); // v398: ohne Gesprächsdaten – nur das geht raus
  const targets = selectEndpoints(loaded.endpoints, input.lead.supplierId, leadFilterValues(input.lead, category, input.extraValues)); // Filter dürfen alle Felder prüfen
  if (!targets.length) return { attempted: false, ok: false, status: undefined, results: [], partnerReference: null, matchedRule: null, summary: "kein passender Endpoint" };
  // v386: Braucht eine Schnittstelle die Anrede (Wattfox bei Photovoltaik) und fehlt sie, wird sie vor dem Senden ergänzt –
  // aus dem Gespräch, der Kurzfassung oder dem Vornamen. So klappt auch „Erneut ausliefern“ unter „API-Fehler“ ohne Korrigieren.
  if (!leadSalutation(input.lead.metadata) && targets.some((endpoint) => isWattfoxTemplate(endpoint.bodyTemplate))) {
    try {
      const { ensureLeadSalutation } = await import("./lead-from-call");
      const ensured = await ensureLeadSalutation(db, input.lead as Parameters<typeof ensureLeadSalutation>[1]);
      if (ensured.filled) { input = { ...input, lead: ensured.lead as LeadRow }; values = leadTemplateValues(input.lead, category, input.extraValues); }
    } catch (error) { console.error("[Schnittstelle] Anrede ergänzen:", error instanceof Error ? error.message : error); }
  }
  const results: EndpointSendResult[] = [];
  for (const endpoint of targets) {
    const result = await sendToEndpoint(endpoint, values, { fetchImpl: input.fetchImpl, skipEmptyFields: input.skipEmptyFields });
    results.push(result);
    await db.update(deliveryEndpoints).set({ sentCount: endpoint.sentCount + 1 }).where(eq(deliveryEndpoints.id, endpoint.id));
    await db.insert(integrationEvents).values({ tenantId: input.tenantId, endpointId: endpoint.id, leadId: input.lead.id, categoryId: input.lead.categoryId, eventType: result.ok ? "geliefert" : "abgelehnt", externalReference: result.partnerReference ?? input.lead.publicId, responseStatus: result.status, responseBody: result.error ?? result.body });
    // v416: Im Lead-Log steht, dass Wattfox den Kunden für das eine Produkt schon kannte und der Lead mit dem anderen vorn rausging
    // v519: GoHighLevel – Kontakt angelegt, aber Karte oder Notiz fehlen: steht im Lead-Log (der Lead gilt als geliefert)
    if (result.ok && result.notice) await db.insert(leadStatusEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, previousStatus: input.lead.status, nextStatus: input.lead.status, actorUserId: null, note: result.notice.slice(0, 900) });
    if (result.switched) await db.insert(leadStatusEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, previousStatus: input.lead.status, nextStatus: input.lead.status, actorUserId: null, note: `Wattfox kannte den Kunden schon für ${result.switched.from} – noch einmal als ${result.switched.to} mit ${result.switched.from} als Zusatzinteresse gesendet: ${result.ok ? "angenommen" : `wieder abgelehnt (HTTP ${result.status ?? "–"})`}.` });
    // v414: Im Lead-Log steht, welche Angabe Wattfox nicht kannte und dass der Lead ohne das Feld rausging (von v471 bis v474 stand der Wert dazu im Hinweisfeld)
    if (result.dropped?.length) {
      const list = result.dropped.map((item) => `„${item.value}“ für „${item.label}“`).join(", "); const one = result.dropped.length === 1;
      await db.insert(leadStatusEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, previousStatus: input.lead.status, nextStatus: input.lead.status, actorUserId: null, note: `Wattfox kennt den Wert ${list} nicht – ohne ${one ? "dieses Feld" : "diese Felder"} gesendet.`.slice(0, 900) });
    }
  }
  const failed = results.find((result) => !result.ok);
  const partnerReference = results.find((result) => result.partnerReference)?.partnerReference ?? null;
  if (partnerReference) {
    // v424: Die Nummer des Käufers kommt zu den gespeicherten Angaben des Leads – nicht zur Übergabe-Kopie. Die trägt die Opt-in-Angaben für den Käufer
    // (Nummer, Art, Status, Link zum Nachweis) nur für den Versand; bis v423 standen sie danach als Fachfelder beim Lead.
    const stored = (await db.select({ metadata: leads.metadata }).from(leads).where(eq(leads.id, input.lead.id)).limit(1))[0]?.metadata;
    const meta = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
    await db.update(leads).set({ metadata: { ...meta, partnerReference, partnerReferenceAt: new Date().toISOString() } }).where(eq(leads.id, input.lead.id));
  }
  let matchedRule: BuyerHandOver["matchedRule"] = null;
  if (failed && loaded.mappingEnabled && loaded.rules.length) {
    const rule = evaluateResponseRules(loaded.rules, failed);
    if (rule) { const reason = (await db.select().from(reclamationReasons).where(eq(reclamationReasons.id, rule.reasonId)).limit(1))[0]; if (reason) matchedRule = { ...rule, reasonName: reason.name, forwardToNextStop: reason.forwardToNextStop }; }
  }
  const summary = results.map((result) => `${result.url.replace(/^https?:\/\//, "").slice(0, 40)}: HTTP ${result.status ?? "–"}${result.error ? ` (${result.error})` : ""}`).join("; ");
  // v515: Regel der Schnittstelle „kurz“ (ergoflix): Fehlschlag → in 5 Minuten noch einmal, höchstens 3 Versuche – auch bei einer Antwort 400 bis 599.
  // Eine fehlende Pflichtangabe (nichts gesendet, 422 von der Software selbst) zählt nicht dazu – da hilft kein neuer Versuch.
  const quickRetry = Boolean(failed && targets.find((endpoint) => endpoint.id === failed.endpointId)?.retryPolicy === QUICK_RETRY_POLICY && !(failed.status === 422 && /– nicht gesendet$/.test(failed.error ?? "")));
  return { attempted: true, ok: !failed, status: (failed ?? results[0]).status, results, partnerReference, matchedRule, summary, ...(failed ? { failureText: (failed.error ?? failed.body ?? "").slice(0, 2000) } : {}), ...(quickRetry ? { quickRetry: true } : {}) };
}

/* ------------------------------------------------------------------ Rückgabe-Webhooks (Lieferant) */

export async function notifySupplierReturn(db: Db, input: { tenantId: number; supplierUserId: number; lead: LeadRow; reason: string | null; fetchImpl?: typeof fetch }) {
  const membership = (await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.tenantId, input.tenantId), eq(memberships.userId, input.supplierUserId))).limit(1))[0];
  if (!membership) return null;
  const hook = (await db.select().from(supplierReturnWebhooks).where(and(eq(supplierReturnWebhooks.tenantId, input.tenantId), eq(supplierReturnWebhooks.membershipId, membership.id), eq(supplierReturnWebhooks.categoryId, input.lead.categoryId))).limit(1))[0];
  if (!hook?.enabled || !hook.url) return null;
  const category = await deliveryCategory(db, input.lead.categoryId);
  const values = leadTemplateValues(input.lead, category, { returned: true, return_reason: input.reason ?? "", reclaim_reason: input.reason ?? "", reclaim_reason_label: input.reason ?? "", reclaim_reason_labels: input.reason ?? "" });
  const pseudo = { bodyTemplate: hook.bodyTemplate, omitAutoFields: hook.omitAutoFields, valueMappings: null } as Pick<DeliveryEndpoint, "bodyTemplate" | "omitAutoFields" | "valueMappings">;
  const built = buildEndpointBody(pseudo, values);
  const payload = built.json && built.payload && typeof built.payload === "object" ? { ...(built.payload as Record<string, unknown>), returned: true } : built.body;
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const pair of decryptHeaders(hook.headersEncrypted)) if (pair.name) headers[pair.name.toLowerCase()] = pair.value;
  try {
    const response = await (input.fetchImpl ?? fetch)(hook.url, { method: hook.method, headers, body: typeof payload === "string" ? payload : JSON.stringify(payload) });
    const text = await response.text().catch(() => "");
    await db.insert(integrationEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, categoryId: input.lead.categoryId, eventType: response.ok ? "geliefert" : "abgelehnt", externalReference: `Rückgabe/${input.lead.publicId}`, responseStatus: response.status, responseBody: text.slice(0, 5000) });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    await db.insert(integrationEvents).values({ tenantId: input.tenantId, leadId: input.lead.id, categoryId: input.lead.categoryId, eventType: "abgelehnt", externalReference: `Rückgabe/${input.lead.publicId}`, responseStatus: undefined, responseBody: error instanceof Error ? error.message : "Unbekannter Fehler" });
    return { ok: false, status: 0 };
  }
}
