/**
 * Benutzer → Reiter „Integration“: ausgehende API-Calls, Partner-Response-Mapping, Lieferanten-Rückgabe-Webhooks.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { customAlphabet } from "nanoid";
import { categoryFields, deliveryEndpoints, integrationPresets, leadCategories, memberOperationalSettings, memberships, partnerResponseRules, reclamationReasons, supplierReturnWebhooks, suppliers, users, type DeliveryEndpoint, type IntegrationPreset } from "../drizzle/schema";
import { decryptIntegrationSecret } from "./integration-secrets";
import type { Db } from "./lead-pipeline";
import { ensureMemberSettings, requireMembership } from "./member-admin";
import { verifyPassword } from "./_core/auth";
import { SAVED_SECRET, headerSecretValue, isPlainCredential, keepSavedHeaders, presentHeaders } from "../shared/credentials";
import { isTestAddress, isWattfoxTemplate, wattfoxTestLeads } from "../shared/wattfox";
import { AROUNDHOME_TEST_EMAIL, aroundhomeAccessCheckBody, aroundhomeAccessResult, aroundhomeProduct, aroundhomeSentAnswers, aroundhomeTemplateOptions, aroundhomeTestFields, aroundhomeTestMessage, aroundhomeTestMissing, aroundhomeTestResult, aroundhomeTestTemplate, type AroundhomeTestContact } from "../shared/aroundhome";
import { gluedAddressError, hasGluedAddress } from "../shared/endpoint-url";
import { endpointTestTargets, testFieldValue } from "../shared/endpoint-test";
import { buyerPushItem, isPullFormatTemplate } from "../shared/buyer-pull";
import { buyerTestItems, buyerTestSource } from "./buyer-pull";
import { ghlMappingAnswers, isGhlTemplate } from "../shared/gohighlevel";
import { ENPAL_TEST_TEXT, enpalTemplateOptions } from "../shared/enpal"; // v574
import { metaLabel } from "../shared/lead-fields";
import { checkGhlConnection } from "./gohighlevel";
import { PLACEHOLDERS, buildEndpointBody, checkEndpointLogin, decryptAuth, decryptHeaders, encryptJson, forgetEndpointToken, leadTemplateValues, sendToEndpoint, type AuthConfig, type FieldFilter, type HeaderPair, type ValueMapping } from "./outbound-endpoints";
/** v459: Kennung eines Testleads („TEST-7KQ2MX“) – nur Großbuchstaben und Ziffern, ohne leicht verwechselbare (bisher konnten auch Binde- und Unterstriche vorkommen, etwa „TEST--AB_CD“). */
const testTag = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);

export const SECRET_MASK = SAVED_SECRET;

/**
 * Zugangsdaten eines Partners dürfen nie das eigene Passwort für diese Software sein. Das passiert, wenn der Browser sein
 * gespeichertes Passwort in ein Zugangsfeld einsetzt (z. B. ins Feld „user“) – es ginge dann bei jeder Anmeldung an den Partner.
 * Geprüft wird gegen den angemeldeten Benutzer (und bei „Als Benutzer eingeloggt“ gegen den, der eingeloggt hat).
 */
export async function assertNoOwnPassword(db: Db, actorUserIds: number[] | undefined, credentials: Array<{ name: string; value: string }>, when: "speichern" | "senden" = "speichern") {
  const values = credentials.filter((pair) => pair.value && pair.value !== SECRET_MASK);
  if (!values.length) return;
  const hashes = await actorPasswordHashes(db, actorUserIds);
  for (const pair of values) for (const hash of hashes) {
    if (!(await verifyPassword(pair.value, hash))) continue;
    const field = pair.name.trim() || "Zugangsdaten";
    throw new Error(when === "speichern"
      ? `Im Feld „${field}“ steht dein Passwort für diese Software – das hat vermutlich der Browser eingesetzt. Bitte das Feld leeren und die Zugangsdaten vom Partner selbst eintippen. Gespeichert wurde nichts.`
      : `Im Feld „${field}“ steht dein Passwort für diese Software – das hat vermutlich der Browser eingesetzt. Bitte im Endpoint das Feld leeren, die Zugangsdaten vom Partner eintippen und speichern. Gesendet wurde nichts.`);
  }
}

/** Aroundhome-Preset für das Response-Mapping (Body-Feld code → Reklamationsgrund). */
export const AROUNDHOME_RESPONSE_PRESET: Array<{ value: string; label: string; reason: string }> = [
  { value: "2", label: "Ungültige Telefonnummer / Spam", reason: "Falsche Telefonnummer" },
  { value: "3", label: "Kontaktdaten fehlen / Land nicht unterstützt", reason: "Kontaktdaten fehlen" },
  { value: "4", label: "Kein Partner verfügbar", reason: "Kein Partner" },
  { value: "5", label: "Kunde existiert bereits (Duplikat)", reason: "Dublette" },
  { value: "6", label: "E-Mail auf Sperrliste", reason: "Sperrliste" },
];

/** Passwort-Hashes der Handelnden (für „eigenes Passwort in den Zugangsdaten?“). */
async function actorPasswordHashes(db: Db, actorUserIds: number[] | undefined) {
  const ids = Array.from(new Set((actorUserIds ?? []).filter((id) => Number.isInteger(id) && id > 0)));
  if (!ids.length) return [] as string[];
  return (await db.select({ passwordHash: users.passwordHash }).from(users).where(inArray(users.id, ids))).map((row) => row.passwordHash).filter((hash): hash is string => Boolean(hash));
}

/**
 * v458 – auch in einer Kopfzeile darf nie das eigene Passwort für diese Software stehen. Das Feld „Schlüssel“ der Aroundhome-Vorlage (= Kopfzeile
 * „Authorization“) war bis v457 ein Passwortfeld, in das der Browser sein gespeichertes Passwort einsetzen konnte – es wäre bei jedem Lead an den Partner
 * gegangen. Geprüft wird der Wert ohne „Bearer “ davor. Der Name fürs Fenster: bei der Aroundhome-Vorlage „Schlüssel“, sonst „Kopfzeile <Name>“.
 */
function headerSecrets(headers: Array<{ name: string; value: string }>, bodyTemplate: string | null | undefined) {
  const aroundhome = Boolean(aroundhomeTemplateOptions(bodyTemplate));
  return headers.filter((pair) => pair.name && pair.value && pair.value !== SAVED_SECRET).map((pair) => ({ name: aroundhome && /^authorization$/i.test(pair.name.trim()) ? "Schlüssel" : `Kopfzeile ${pair.name.trim()}`, value: headerSecretValue(pair.value) })).filter((pair) => pair.value);
}
/** Kopfzeilen für den Browser: Schlüssel verdeckt (v451) – steht das eigene Passwort drin, immer verdeckt und mit `ownPassword` markiert (v458). */
async function presentEndpointHeaders(headers: Array<{ name: string; value: string }>, ownHashes: string[]) {
  const shown = presentHeaders(headers);
  if (!ownHashes.length) return shown;
  return Promise.all(headers.map(async (pair, index) => {
    const secret = pair.name && pair.value ? headerSecretValue(pair.value) : "";
    if (secret) for (const hash of ownHashes) if (await verifyPassword(secret, hash)) return { name: pair.name, value: SAVED_SECRET, ownPassword: true as const };
    return shown[index];
  }));
}

/**
 * Zugangsdaten für den Browser: Benutzername lesbar, Geheimnisse als SAVED_SECRET. Steht das eigene Passwort für diese Software drin
 * (vom Browser eingesetzt), bleibt auch der Benutzername verdeckt und die Zeile bekommt `ownPassword` – der Editor sagt, was zu tun ist.
 */
async function presentCredentials(credentials: Array<{ name: string; value: string }>, ownHashes: string[]) {
  return Promise.all(credentials.map(async (pair) => {
    if (!pair.value) return { name: pair.name, value: "" };
    let own = false; for (const hash of ownHashes) if (await verifyPassword(pair.value, hash)) { own = true; break; }
    if (own) return { name: pair.name, value: SECRET_MASK, ownPassword: true as const };
    return { name: pair.name, value: isPlainCredential(pair.name) ? pair.value : SECRET_MASK };
  }));
}

async function presentEndpoint(endpoint: DeliveryEndpoint, ownHashes: string[] = []) {
  const decrypted = decryptAuth(endpoint.authConfigEncrypted);
  const auth = decrypted ? { ...decrypted, credentials: await presentCredentials(decrypted.credentials, ownHashes) } : null;
  return { id: endpoint.id, categoryId: endpoint.categoryId, enabled: endpoint.enabled, method: endpoint.method, url: endpoint.url, sourceFilterMode: endpoint.sourceFilterMode, sourceSupplierIds: Array.isArray(endpoint.sourceSupplierIds) ? (endpoint.sourceSupplierIds as number[]) : [], fieldFilters: Array.isArray(endpoint.fieldFilters) ? (endpoint.fieldFilters as FieldFilter[]) : [], headers: await presentEndpointHeaders(decryptHeaders(endpoint.headersEncrypted), ownHashes) /* v451: Schlüssel verdeckt; v458: eigenes Passwort markiert */, authEnabled: endpoint.authEnabled, auth, bodyTemplate: endpoint.bodyTemplate ?? "", omitAutoFields: endpoint.omitAutoFields, rotate: endpoint.rotate, valueMappings: Array.isArray(endpoint.valueMappings) ? (endpoint.valueMappings as ValueMapping[]) : [], /** v515: „kurz“ = 3 Versuche im Abstand von 5 Minuten */ retryPolicy: endpoint.retryPolicy === "kurz" ? "kurz" as const : null, sentCount: endpoint.sentCount, position: endpoint.position };
}

export async function getMemberIntegration(db: Db, tenantId: number, membershipId: number, options: { /** wer schaut – sein Passwort in Zugangsdaten wird erkannt */ actorUserIds?: number[] } = {}) {
  await requireMembership(db, tenantId, membershipId);
  const settings = await ensureMemberSettings(db, tenantId, membershipId);
  const [endpoints, rules, hooks, categories, fields, supplierRows, reasons] = await Promise.all([
    db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).orderBy(asc(deliveryEndpoints.position), asc(deliveryEndpoints.id)),
    db.select().from(partnerResponseRules).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, membershipId))).orderBy(asc(partnerResponseRules.position), asc(partnerResponseRules.id)),
    db.select().from(supplierReturnWebhooks).where(and(eq(supplierReturnWebhooks.tenantId, tenantId), eq(supplierReturnWebhooks.membershipId, membershipId))),
    db.select({ id: leadCategories.id, name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(eq(leadCategories.tenantId, tenantId)),
    db.select({ categoryId: categoryFields.categoryId, fieldKey: categoryFields.fieldKey, label: categoryFields.label }).from(categoryFields),
    db.select({ id: suppliers.id, name: suppliers.name, email: suppliers.email }).from(suppliers).where(eq(suppliers.tenantId, tenantId)),
    db.select({ id: reclamationReasons.id, name: reclamationReasons.name, active: reclamationReasons.active, forwardToNextStop: reclamationReasons.forwardToNextStop }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId)).orderBy(asc(reclamationReasons.sortOrder)),
  ]);
  const categoryIds = new Set(categories.map((category) => category.id));
  const ownHashes = endpoints.some((endpoint) => endpoint.authConfigEncrypted || endpoint.headersEncrypted) ? await actorPasswordHashes(db, options.actorUserIds) : [];
  return {
    endpoints: await Promise.all(endpoints.map(async (endpoint) => presentEndpoint(endpoint, endpoint.authConfigEncrypted || endpoint.headersEncrypted ? ownHashes : []))),
    responseMappingEnabled: settings.responseMappingEnabled,
    rules: rules.map((rule) => ({ id: rule.id, source: rule.source, field: rule.field ?? "", op: rule.op, value: rule.value, label: rule.label ?? "", reasonId: rule.reasonId, active: rule.active })),
    returnWebhooks: hooks.map((hook) => ({ id: hook.id, categoryId: hook.categoryId, enabled: hook.enabled, method: hook.method, url: hook.url ?? "", headers: decryptHeaders(hook.headersEncrypted), bodyTemplate: hook.bodyTemplate ?? "", omitAutoFields: hook.omitAutoFields })),
    webhookUrl: settings.webhookUrl,
    categories,
    customFields: fields.filter((field) => categoryIds.has(field.categoryId)),
    suppliers: supplierRows,
    reasons,
    placeholders: [...PLACEHOLDERS],
    preset: AROUNDHOME_RESPONSE_PRESET,
  };
}

export type EndpointInput = { id?: number; categoryId: number; enabled: boolean; method: "POST" | "PUT" | "PATCH"; url: string; sourceFilterMode: "alle" | "nur" | "ausser"; sourceSupplierIds: number[]; fieldFilters: FieldFilter[]; headers: HeaderPair[]; authEnabled: boolean; auth: AuthConfig | null; bodyTemplate: string; omitAutoFields: boolean; rotate: boolean; valueMappings: ValueMapping[]; /** v515: „kurz“ = 3 Versuche im Abstand von 5 Minuten (auch bei 400–599); null = wie bisher; ohne Angabe bleibt die gespeicherte Regel */ retryPolicy?: "kurz" | null };

export async function saveDeliveryEndpoint(db: Db, tenantId: number, membershipId: number, input: EndpointInput, options: { /** wer speichert – sein Passwort darf nicht in den Zugangsdaten stehen */ actorUserIds?: number[] } = {}) {
  await requireMembership(db, tenantId, membershipId);
  // zwei zusammengeklebte Adressen (alte nicht gelöscht) – sähe gültig aus, liefe aber nur in Fehler
  if (hasGluedAddress(input.url)) throw new Error(gluedAddressError("oben"));
  if (input.auth && hasGluedAddress(input.auth.loginUrl)) throw new Error(gluedAddressError("anmeldung"));
  const existing = input.id ? (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, input.id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0] : undefined;
  if (input.id && !existing) throw new Error("Endpoint wurde nicht gefunden.");
  // Maskierte Zugangsdaten unverändert lassen
  let auth = input.auth;
  if (auth && existing) { const previous = decryptAuth(existing.authConfigEncrypted); auth = { ...auth, credentials: auth.credentials.map((pair) => ({ name: pair.name, value: pair.value === SECRET_MASK ? previous?.credentials.find((item) => item.name === pair.name)?.value ?? "" : pair.value })) }; }
  if (auth) await assertNoOwnPassword(db, options.actorUserIds, auth.credentials);
  const headers = keepSavedHeaders(input.headers, existing ? decryptHeaders(existing.headersEncrypted) : []); // v451: verdeckte Schlüssel bleiben
  await assertNoOwnPassword(db, options.actorUserIds, headerSecrets(headers, input.bodyTemplate)); // v458: auch nicht als Schlüssel in einer Kopfzeile
  const values = { tenantId, membershipId, categoryId: input.categoryId, enabled: input.enabled, method: input.method, url: input.url.trim(), sourceFilterMode: input.sourceFilterMode, sourceSupplierIds: input.sourceSupplierIds, fieldFilters: input.fieldFilters.filter((filter) => filter.field && filter.value !== undefined), headersEncrypted: headers.length ? encryptJson(headers) : null, authEnabled: input.authEnabled, authConfigEncrypted: auth ? encryptJson(auth) : null, bodyTemplate: input.bodyTemplate, omitAutoFields: input.omitAutoFields, rotate: input.rotate, valueMappings: input.valueMappings.filter((mapping) => mapping.field && mapping.ourValue), retryPolicy: input.retryPolicy === undefined ? (existing?.retryPolicy ?? null) : input.retryPolicy === "kurz" ? "kurz" : null };
  if (existing) { await db.update(deliveryEndpoints).set(values).where(eq(deliveryEndpoints.id, existing.id)); forgetEndpointToken(existing.id); return { id: existing.id }; } // geänderte Zugangsdaten: neu anmelden
  const siblings = await db.select({ position: deliveryEndpoints.position }).from(deliveryEndpoints).where(and(eq(deliveryEndpoints.membershipId, membershipId), eq(deliveryEndpoints.categoryId, input.categoryId)));
  const inserted = await db.insert(deliveryEndpoints).values({ ...values, position: siblings.length });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

export async function deleteDeliveryEndpoint(db: Db, tenantId: number, membershipId: number, id: number) {
  await requireMembership(db, tenantId, membershipId);
  await db.delete(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId)));
  return { success: true as const };
}

export async function duplicateDeliveryEndpoint(db: Db, tenantId: number, membershipId: number, id: number) {
  await requireMembership(db, tenantId, membershipId);
  const source = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0];
  if (!source) throw new Error("Endpoint wurde nicht gefunden.");
  const { id: _id, createdAt: _c, updatedAt: _u, sentCount: _s, ...rest } = source;
  const inserted = await db.insert(deliveryEndpoints).values({ ...rest, enabled: false, position: source.position + 1 });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

/** „Test senden“: synthetischer Testlead mit Beispielwerten der Kategorie-Felder (test: true), Antwort wird nicht als Zustellung gewertet. */
export async function testDeliveryEndpoint(db: Db, tenantId: number, membershipId: number, id: number, fetchImpl?: typeof fetch, actorUserIds: number[] = []) {
  await requireMembership(db, tenantId, membershipId);
  const endpoint = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0];
  if (!endpoint) throw new Error("Endpoint wurde nicht gefunden.");
  if (endpoint.authEnabled) await assertNoOwnPassword(db, actorUserIds, decryptAuth(endpoint.authConfigEncrypted)?.credentials ?? [], "senden");
  await assertNoOwnPassword(db, actorUserIds, headerSecrets(decryptHeaders(endpoint.headersEncrypted), endpoint.bodyTemplate), "senden"); // v458
  if (isWattfoxTemplate(endpoint.bodyTemplate) && !isTestAddress(endpoint.url)) {
    // Live-System von Wattfox: nur die Anmeldung prüfen – ein erfundener Lead hätte dort nichts zu suchen (die Callagents würden ihn anrufen)
    const login = await checkEndpointLogin(endpoint, { fetchImpl });
    return { ok: login.ok, status: login.status, loginOnly: true, partner: "wattfox" as const, requestBody: "", responseBody: login.ok ? "Anmeldung im Live-System von Wattfox klappt – Adresse und Zugang stimmen. Es wurde kein Lead gesendet." : `${login.error ?? "Anmeldung fehlgeschlagen"} – Anmelde-Adresse, Benutzername und Passwort prüfen. Es wurde kein Lead gesendet.` };
  }
  const aroundhome = aroundhomeTemplateOptions(endpoint.bodyTemplate);
  if (aroundhome) {
    // v451: Aroundhome hat keine Testumgebung – dorthin geht nie ein erfundener Lead (er ginge an echte Fachfirmen). Geprüft wird nur die Projekt-ID:
    // eine Anfrage ohne Produkt und ohne Kunde, aus der bei Aroundhome keine Anfrage entstehen kann.
    const requestBody = aroundhomeAccessCheckBody(aroundhome);
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    for (const pair of decryptHeaders(endpoint.headersEncrypted)) if (pair.name && pair.value) headers[pair.name.toLowerCase()] = pair.value;
    try {
      const response = await (fetchImpl ?? fetch)(endpoint.url, { method: endpoint.method, headers, body: requestBody });
      const text = await response.text().catch(() => "");
      const result = aroundhomeAccessResult(response.status, text, { withKey: Boolean(headers.authorization) /* v459: dann zuerst ohne Schlüssel prüfen */ });
      return { ok: result.ok, status: response.status, loginOnly: true, partner: "aroundhome" as const, requestBody, responseBody: `${result.text}${text ? `\n\nAntwort von Aroundhome: ${text.slice(0, 600)}` : ""}` };
    } catch (error) {
      const result = aroundhomeAccessResult(undefined, error instanceof Error ? error.message : "");
      return { ok: false, status: 0, loginOnly: true, partner: "aroundhome" as const, requestBody, responseBody: result.text };
    }
  }
  const values = await endpointTestValues(db, tenantId, membershipId, endpoint);
  const preview = buildEndpointBody(endpoint, values);
  // v574: Enpal hat keine Testumgebung – ein erfundener Lead wäre dort echt. Es geht nichts raus; gezeigt wird, was gesendet würde (und was fehlt)
  if (enpalTemplateOptions(endpoint.bodyTemplate)) {
    const missing = preview.missing ?? []; const pretty = preview.json ? JSON.stringify(preview.payload, null, 2) : preview.body;
    return { ok: missing.length === 0, status: 0, loginOnly: true, partner: "enpal" as const, requestBody: pretty, responseBody: missing.length ? `Für Enpal fehlt: ${missing.join(", ")} – so ginge kein Lead raus. Es wurde nichts gesendet.` : ENPAL_TEST_TEXT };
  }
  const result = await sendToEndpoint(endpoint, values, { fetchImpl });
  // v519: GoHighLevel – der Testlead geht wie ein echter Lead durch alle Schritte; gezeigt wird, was angelegt wurde (gesendet: der Kontakt)
  const ghl = isGhlTemplate(endpoint.bodyTemplate);
  return { ok: result.ok, status: result.status ?? 0, loginOnly: false, partner: ghl ? ("gohighlevel" as const) : null, responseBody: result.error ?? result.body.slice(0, 1500), requestBody: ghl ? (result.requestBody ?? preview.body) : preview.body };
}

/**
 * Werte eines erfundenen Testleads für diese Schnittstelle („TEST-…“, test: true, Preis 0,00).
 * v516: Vorlage „wie beim Abholen“ (und seit v519 „GoHighLevel“) – ist der Käufer der feste Käufer einer Kampagne mit Vorlage (Wärmekraft), hat der Testlead
 * genau deren Fragen mit Beispielantworten – wie der erste Testlead beim Abholen (?test=1). Sonst die Felder der Kategorie mit Beispielwerten (v515).
 */
async function endpointTestValues(db: Db, tenantId: number, membershipId: number, endpoint: Pick<DeliveryEndpoint, "categoryId" | "bodyTemplate">) {
  const category = (await db.select({ name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(eq(leadCategories.id, endpoint.categoryId)).limit(1))[0];
  const fields = await db.select({ fieldKey: categoryFields.fieldKey, fieldType: categoryFields.fieldType, label: categoryFields.label, options: categoryFields.options }).from(categoryFields).where(eq(categoryFields.categoryId, endpoint.categoryId));
  const metadata: Record<string, unknown> = { salutation: "Herr", street: "Musterstraße 12", test: true };
  const pullSource = isPullFormatTemplate(endpoint.bodyTemplate) || isGhlTemplate(endpoint.bodyTemplate) ? await buyerTestSource(db, tenantId, membershipId).catch(() => null) : null;
  const pullFields = pullSource?.fields.length ? pullSource.fields : null;
  if (pullFields) { const sample = buyerTestItems({ ...pullSource!, now: new Date() })[0]; for (const [key, value] of Object.entries(sample.answers)) metadata[key] = value; }
  // v515: Beispielwerte passend zur Art des Feldes (Zahl, Datum, Ja/Nein, Auswahl) – so kann der Käufer Formate prüfen (ergoflix: Größe, Gewicht, Geburtsdatum …)
  else for (const field of fields) metadata[field.fieldKey] = testFieldValue(field);
  return leadTemplateValues({ id: 0, publicId: `TEST-${testTag()}`, firstName: "Test", lastName: "Lead", email: "test@example.com", phone: "+49 30 0000000", postcode: "10115", city: "Berlin", country: "DE", metadata, createdAt: new Date() }, category, { test: true, unit_price: "0.00" /* Testlead: wird nicht berechnet */, order_number: "TEST" });
}

/**
 * v519 – „Verbindung prüfen“ bei der Vorlage „GoHighLevel“: Schlüssel und Location-ID prüfen, Pipelines mit Phasen und die Felder am Kontakt laden.
 * Dazu die Angaben, die ein Lead dieser Schnittstelle mitbringt (wie beim Testlead) – für die Zuordnung zu den Feldern beim Käufer. Es wird nichts angelegt.
 */
export async function checkGhlEndpoint(db: Db, tenantId: number, membershipId: number, id: number, fetchImpl?: typeof fetch, actorUserIds: number[] = []) {
  await requireMembership(db, tenantId, membershipId);
  const endpoint = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0];
  if (!endpoint) throw new Error("Endpoint wurde nicht gefunden.");
  if (!isGhlTemplate(endpoint.bodyTemplate)) throw new Error("Diese Schnittstelle hat nicht die Vorlage GoHighLevel.");
  const pairs = decryptHeaders(endpoint.headersEncrypted);
  await assertNoOwnPassword(db, actorUserIds, headerSecrets(pairs, endpoint.bodyTemplate), "senden"); // v458: nie das eigene Passwort als Schlüssel
  const headers: Record<string, string> = {}; for (const pair of pairs) if (pair.name && pair.value) headers[pair.name.toLowerCase()] = pair.value;
  const connection = await checkGhlConnection(endpoint, headers, fetchImpl);
  const sample = buyerPushItem(await endpointTestValues(db, tenantId, membershipId, endpoint));
  const labels = new Map((await db.select({ fieldKey: categoryFields.fieldKey, label: categoryFields.label }).from(categoryFields).where(eq(categoryFields.categoryId, endpoint.categoryId))).map((row) => [row.fieldKey, row.label]));
  // v527: Namen aus der Vorlage der Kampagne (Hyper: „Monatliche Stromkosten“ für „monatliche_stromkosten“), sonst aus der Kategorie
  const sourceLabels = new Map(((await buyerTestSource(db, tenantId, membershipId).catch(() => null))?.fields ?? []).map((field) => [field.fieldKey, field.label]));
  const answers = ghlMappingAnswers(Object.keys(sample.answers).map((key) => ({ key, label: sourceLabels.get(key) || labels.get(key) || metaLabel(key) })));
  return { ...connection, answers };
}

/**
 * v453 – „Testlead an Aroundhome“: Aroundhome hat keine Testumgebung, der Testlead landet dort echt (und könnte an Fachbetriebe gehen). Deshalb nur mit dem
 * Haken „mit Aroundhome abgesprochen“, mit Kontaktdaten von Hand (am besten die eigenen) und markiert: Sub-ID = Nummer des Testleads („TEST-…“) und die Notiz
 * AROUNDHOME_TEST_NOTE. Derselbe Weg wie ein echter Lead (sendToEndpoint mit der gespeicherten Vorlage); bei uns entsteht kein Lead, es zählt nicht als Zustellung.
 * Optional eine Test-Projekt-ID (falls Aroundhome eine gibt) – sonst die Projekt-ID des Endpoints.
 */
export async function sendAroundhomeTestLead(db: Db, tenantId: number, membershipId: number, id: number, input: { agreed: boolean; contact: AroundhomeTestContact; testPartnerId?: string | null; /** v457: Beispiel-Angaben für den Fragebogen mitsenden (Solaranlagen, Heizung) */ withAnswers?: boolean }, options: { fetchImpl?: typeof fetch; /** wer sendet – sein Passwort darf nicht als Schlüssel in einer Kopfzeile stehen (v458) */ actorUserIds?: number[] } = {}) {
  await requireMembership(db, tenantId, membershipId);
  if (input.agreed !== true) throw new Error("Erst mit Aroundhome absprechen und den Haken setzen – Aroundhome hat keine Testumgebung, der Testlead landet dort echt.");
  const endpoint = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0];
  if (!endpoint) throw new Error("Endpoint wurde nicht gefunden.");
  if (!aroundhomeTemplateOptions(endpoint.bodyTemplate)) throw new Error("Das ist keine Aroundhome-Vorlage – erst „Vorlage Aroundhome“ einsetzen und speichern.");
  await assertNoOwnPassword(db, options.actorUserIds, headerSecrets(decryptHeaders(endpoint.headersEncrypted), endpoint.bodyTemplate), "senden"); // v458
  const missing = aroundhomeTestMissing(input.contact);
  if (missing.length) throw new Error(`Für den Testlead fehlt: ${missing.join(", ")}.`);
  const category = (await db.select({ name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(eq(leadCategories.id, endpoint.categoryId)).limit(1))[0];
  const contact = input.contact;
  const publicId = `TEST-${testTag()}`;
  const template = aroundhomeTestTemplate(endpoint.bodyTemplate, input.testPartnerId);
  const valuesWith = (fields: Record<string, string>) => leadTemplateValues({ id: 0, publicId, firstName: contact.firstName.trim(), lastName: contact.lastName.trim(), email: AROUNDHOME_TEST_EMAIL /* v454: so mit Aroundhome abgesprochen */, phone: contact.phone.trim(), postcode: contact.postcode.replace(/\s/g, ""), city: contact.city?.trim() || null, country: "DE", metadata: { ...fields, salutation: contact.salutation?.trim() || "", street: contact.street?.trim() || "", test: true }, createdAt: new Date() }, category, { test: true });
  // v457: Der Testlead hat nur Kontaktdaten – auf Wunsch gehen Beispiel-Angaben mit, damit Aroundhome auch den Fragebogen prüfen kann (je Produkt: Solaranlagen, Heizung)
  const templateOptions = aroundhomeTemplateOptions(template); const product = templateOptions ? aroundhomeProduct(valuesWith({}), templateOptions) : null;
  const sample = input.withAnswers ? aroundhomeTestFields(product) : {};
  const values = valuesWith(sample);
  const answers = aroundhomeSentAnswers(values, product); // was wirklich im Fragebogen steht
  const sampleCount = Object.keys(sample).length ? answers.length : 0; // der Text für Slack nennt nur Beispiel-Antworten
  const result = await sendToEndpoint({ ...endpoint, bodyTemplate: template }, values, { fetchImpl: options.fetchImpl });
  // Fehlt etwas in der Vorlage (z. B. die Projekt-ID), geht nichts raus – wie bei einem echten Lead
  const held = result.error?.startsWith("Für Aroundhome fehlt") ? result.error : null;
  const readable = held ? { ok: false, connected: false, reference: null, text: held } : aroundhomeTestResult(result.status, result.error && !result.status ? result.error : result.body, { withKey: decryptHeaders(endpoint.headersEncrypted).some((pair) => /^authorization$/i.test(pair.name.trim()) && Boolean(pair.value)) /* v459 */ });
  return { ok: readable.ok, connected: readable.connected, sent: !held, status: result.status ?? 0, reference: readable.reference, subid: publicId, text: readable.text, message: readable.ok ? aroundhomeTestMessage(readable.reference, publicId, sampleCount) : null, requestBody: result.requestBody ?? "", responseBody: (result.error ?? result.body).slice(0, 1500), answers: held ? [] : answers };
}

/**
 * Leads → „Testlead senden“ (seit v377): alle eingeschalteten Schnittstellen der Käufer – wer, welche Kategorie, wohin.
 * Aufbereitung (ohne Zugangsdaten, ohne die ganze Adresse) in shared/endpoint-test.ts – die Vorschau nutzt dieselbe.
 */
export async function listEndpointTestTargets(db: Db, tenantId: number) {
  const rows = await db.select({ id: deliveryEndpoints.id, membershipId: deliveryEndpoints.membershipId, categoryId: deliveryEndpoints.categoryId, url: deliveryEndpoints.url, bodyTemplate: deliveryEndpoints.bodyTemplate, position: deliveryEndpoints.position, buyerName: users.name, company: users.company, memberStatus: memberships.status, categoryName: leadCategories.name })
    .from(deliveryEndpoints)
    .innerJoin(memberships, and(eq(memberships.id, deliveryEndpoints.membershipId), eq(memberships.tenantId, tenantId)))
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(leadCategories, eq(leadCategories.id, deliveryEndpoints.categoryId))
    .where(and(eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.enabled, true)));
  return endpointTestTargets(rows);
}

/**
 * „Testleads an Wattfox senden“: einer je Sparte (PV, Wärmepumpe, beides) – mit `all` die 9 aus der früheren Mail von Wattfox
 * (je 3 für PV und Wärmepumpe, dazu 3 mit Zusatzinteresse). Nur für eine Wattfox-Vorlage; zählt nicht als Zustellung. An eine Adresse, die nicht nach Testumgebung
 * aussieht, nur ausdrücklich (allowLive) – damit nie aus Versehen erfundene Leads im Live-System landen.
 */
export async function sendWattfoxTestLeads(db: Db, tenantId: number, membershipId: number, id: number, options: { allowLive?: boolean; /** alle 9 statt einem je Sparte */ all?: boolean; fetchImpl?: typeof fetch; /** wer sendet – sein Passwort darf nicht in den Zugangsdaten stehen */ actorUserIds?: number[] } = {}) {
  await requireMembership(db, tenantId, membershipId);
  const tests = wattfoxTestLeads({ all: options.all });
  const endpoint = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, id), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, membershipId))).limit(1))[0];
  if (!endpoint) throw new Error("Endpoint wurde nicht gefunden.");
  if (!isWattfoxTemplate(endpoint.bodyTemplate)) throw new Error("Das ist keine Wattfox-Vorlage – erst „Vorlage Wattfox“ einsetzen und speichern.");
  if (!isTestAddress(endpoint.url) && !options.allowLive) throw new Error("Die Adresse sieht nach dem Live-System aus. Testleads gehen nur an die Testumgebung von Wattfox.");
  if (endpoint.authEnabled) await assertNoOwnPassword(db, options.actorUserIds, decryptAuth(endpoint.authConfigEncrypted)?.credentials ?? [], "senden");
  await assertNoOwnPassword(db, options.actorUserIds, headerSecrets(decryptHeaders(endpoint.headersEncrypted), endpoint.bodyTemplate), "senden"); // v458
  const results: Array<{ label: string; ok: boolean; status: number; reference: string | null; response: string; requestBody: string }> = [];
  for (const test of tests) {
    const result = await sendToEndpoint(endpoint, test.values, { fetchImpl: options.fetchImpl });
    results.push({ label: test.label, ok: result.ok, status: result.status ?? 0, reference: result.partnerReference, response: (result.error ?? result.body).slice(0, 600), requestBody: result.requestBody ?? "" });
    if (result.error && /Anmeldung|Token/.test(result.error)) break; // Anmeldung klappt nicht – die übrigen würden genauso scheitern
  }
  return { sent: results.length, ok: results.filter((item) => item.ok).length, total: tests.length, results };
}

export async function saveResponseMapping(db: Db, tenantId: number, membershipId: number, input: { enabled: boolean; rules: Array<{ source: "body" | "status"; field?: string | null; op: "gleich" | "beginnt" | "enthaelt"; value: string; label?: string | null; reasonId: number; active: boolean }> }) {
  await requireMembership(db, tenantId, membershipId);
  await ensureMemberSettings(db, tenantId, membershipId);
  await db.update(memberOperationalSettings).set({ responseMappingEnabled: input.enabled }).where(eq(memberOperationalSettings.membershipId, membershipId));
  await db.delete(partnerResponseRules).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, membershipId)));
  const rows = input.rules.filter((rule) => rule.value.trim() && rule.reasonId > 0).map((rule, index) => ({ tenantId, membershipId, source: rule.source, field: rule.source === "body" ? (rule.field?.trim() || "code") : null, op: rule.op, value: rule.value.trim(), label: rule.label?.trim() || null, reasonId: rule.reasonId, active: rule.active, position: index }));
  if (rows.length) await db.insert(partnerResponseRules).values(rows);
  return { count: rows.length };
}

/** Legt die Aroundhome-Regeln an; fehlende Reklamationsgründe werden ergänzt. */
export async function applyAroundhomePreset(db: Db, tenantId: number, membershipId: number) {
  await requireMembership(db, tenantId, membershipId);
  const reasons = await db.select({ id: reclamationReasons.id, name: reclamationReasons.name }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId));
  const byName = new Map(reasons.map((reason) => [reason.name.toLowerCase(), reason.id]));
  for (const item of AROUNDHOME_RESPONSE_PRESET) {
    if (byName.has(item.reason.toLowerCase())) continue;
    const inserted = await db.insert(reclamationReasons).values({ tenantId, name: item.reason, description: `Partner-Rückmeldung (${item.label})`, systemReason: item.reason === "Dublette", active: true, forwardToNextStop: true, sortOrder: reasons.length + byName.size });
    byName.set(item.reason.toLowerCase(), Number(inserted[0]?.insertId));
  }
  const existing = await db.select().from(partnerResponseRules).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, membershipId)));
  const rules = [...existing.map((rule) => ({ source: rule.source, field: rule.field, op: rule.op, value: rule.value, label: rule.label, reasonId: rule.reasonId, active: rule.active }))];
  for (const item of AROUNDHOME_RESPONSE_PRESET) if (!rules.some((rule) => rule.source === "body" && rule.field === "code" && rule.value === item.value)) rules.push({ source: "body", field: "code", op: "gleich", value: item.value, label: item.label, reasonId: byName.get(item.reason.toLowerCase())!, active: true });
  return saveResponseMapping(db, tenantId, membershipId, { enabled: true, rules });
}

export async function saveSupplierReturnWebhook(db: Db, tenantId: number, membershipId: number, input: { categoryId: number; enabled: boolean; method: "POST" | "PUT" | "PATCH"; url: string; headers: HeaderPair[]; bodyTemplate: string; omitAutoFields: boolean }) {
  await requireMembership(db, tenantId, membershipId);
  const values = { tenantId, membershipId, categoryId: input.categoryId, enabled: input.enabled, method: input.method, url: input.url.trim() || null, headersEncrypted: input.headers.filter((pair) => pair.name).length ? encryptJson(input.headers.filter((pair) => pair.name)) : null, bodyTemplate: input.bodyTemplate, omitAutoFields: input.omitAutoFields };
  const existing = (await db.select({ id: supplierReturnWebhooks.id }).from(supplierReturnWebhooks).where(and(eq(supplierReturnWebhooks.membershipId, membershipId), eq(supplierReturnWebhooks.categoryId, input.categoryId))).limit(1))[0];
  if (existing) await db.update(supplierReturnWebhooks).set(values).where(eq(supplierReturnWebhooks.id, existing.id)); else await db.insert(supplierReturnWebhooks).values(values);
  return { success: true as const };
}

export async function testSupplierReturnWebhook(db: Db, tenantId: number, membershipId: number, categoryId: number, fetchImpl?: typeof fetch) {
  await requireMembership(db, tenantId, membershipId);
  const hook = (await db.select().from(supplierReturnWebhooks).where(and(eq(supplierReturnWebhooks.membershipId, membershipId), eq(supplierReturnWebhooks.categoryId, categoryId))).limit(1))[0];
  if (!hook?.url) throw new Error("Für diese Kategorie ist keine Rückgabe-URL hinterlegt.");
  const category = (await db.select({ name: leadCategories.name, shortcode: leadCategories.shortcode }).from(leadCategories).where(eq(leadCategories.id, categoryId)).limit(1))[0];
  const values = leadTemplateValues({ id: 0, publicId: `TEST-${testTag()}`, firstName: "Test", lastName: "Lead", email: "test@example.com", phone: "+49 30 0000000", postcode: "10115", city: "Berlin", country: "DE", metadata: { test: true }, createdAt: new Date() }, category, { returned: true, return_reason: "Test", reclaim_reason: "Test", reclaim_reason_label: "Test", reclaim_reason_labels: "Test", test: true });
  const pseudo = { id: hook.id, method: hook.method, url: hook.url, bodyTemplate: hook.bodyTemplate, omitAutoFields: hook.omitAutoFields, valueMappings: null, headersEncrypted: hook.headersEncrypted, authEnabled: false, authConfigEncrypted: null } as DeliveryEndpoint;
  const result = await sendToEndpoint(pseudo, values, { fetchImpl });
  return { ok: result.ok, status: result.status ?? 0, responseBody: result.error ?? result.body.slice(0, 1500), requestBody: result.requestBody ?? "" };
}

/** Standard-Body für neue Rückgabe-Webhooks (alle Standardfelder + Zusatzfelder der Kategorie). */
export function defaultReturnTemplate(fieldKeys: string[]) {
  const lines = ['  "lead_id": "{{lead_id}}"', '  "lead_number": "{{lead_number}}"', '  "returned": "{{returned}}"', '  "reclaim_reason": "{{reclaim_reason}}"', '  "salutation": "{{salutation}}"', '  "first_name": "{{first_name}}"', '  "last_name": "{{last_name}}"', '  "email": "{{email}}"', '  "phone": "{{phone}}"', '  "street": "{{street}}"', '  "postal_code": "{{postal_code}}"', '  "city": "{{city}}"', '  "country_code": "{{country_code}}"', '  "lead_type": "{{lead_type_shortcode}}"'];
  if (fieldKeys.length) lines.push(`  "custom_data": {\n${fieldKeys.map((key) => `    "${key}": "{{custom_data.${key}}}"`).join(",\n")}\n  }`);
  return `{\n${lines.join(",\n")}\n}`;
}


/* ------------------------------------------------------------------ Presets: einmal anlegen, bei anderen Benutzern hinzufügen */

type EndpointPresetPayload = { method: DeliveryEndpoint["method"]; url: string; sourceFilterMode: DeliveryEndpoint["sourceFilterMode"]; fieldFilters: FieldFilter[]; headers: HeaderPair[]; authEnabled: boolean; auth: AuthConfig | null; bodyTemplate: string; omitAutoFields: boolean; rotate: boolean; valueMappings: ValueMapping[] };
type MappingPresetPayload = { enabled: boolean; rules: Array<{ source: "body" | "status"; field: string | null; op: "gleich" | "beginnt" | "enthaelt"; value: string; label: string | null; reasonName: string; active: boolean }> };
type ReturnPresetPayload = { method: DeliveryEndpoint["method"]; url: string; headers: HeaderPair[]; bodyTemplate: string; omitAutoFields: boolean };

const readPreset = (preset: IntegrationPreset) => JSON.parse(decryptIntegrationSecret(preset.payloadEncrypted)) as EndpointPresetPayload | MappingPresetPayload | ReturnPresetPayload;

export async function listIntegrationPresets(db: Db, tenantId: number) {
  const rows = await db.select({ preset: integrationPresets, category: leadCategories.name, shortcode: leadCategories.shortcode, creator: users.name }).from(integrationPresets).leftJoin(leadCategories, eq(leadCategories.id, integrationPresets.categoryId)).leftJoin(users, eq(users.id, integrationPresets.createdByUserId)).where(eq(integrationPresets.tenantId, tenantId)).orderBy(asc(integrationPresets.kind), asc(integrationPresets.name));
  return rows.map(({ preset, category, shortcode, creator }) => { const payload = readPreset(preset); const summary = preset.kind === "endpoint" ? `${(payload as EndpointPresetPayload).method} ${(payload as EndpointPresetPayload).url}` : preset.kind === "response_mapping" ? `${(payload as MappingPresetPayload).rules.length} Regeln` : `${(payload as ReturnPresetPayload).method} ${(payload as ReturnPresetPayload).url}`; return { id: preset.id, name: preset.name, description: preset.description, kind: preset.kind, categoryId: preset.categoryId, categoryName: category, categoryShortcode: shortcode, usageCount: preset.usageCount, createdBy: creator, createdAt: preset.createdAt, summary, hasSecrets: preset.kind !== "response_mapping" && ((payload as EndpointPresetPayload).headers?.some((pair) => pair.value) || Boolean((payload as EndpointPresetPayload).auth?.credentials?.some((pair) => pair.value))) }; });
}

/** Endpoint eines Benutzers als Preset sichern (inklusive Header/Zugangsdaten, verschlüsselt). */
export async function saveEndpointPreset(db: Db, tenantId: number, userId: number, input: { membershipId: number; endpointId: number; name: string; description?: string | null; includeSecrets: boolean }) {
  await requireMembership(db, tenantId, input.membershipId);
  const endpoint = (await db.select().from(deliveryEndpoints).where(and(eq(deliveryEndpoints.id, input.endpointId), eq(deliveryEndpoints.tenantId, tenantId), eq(deliveryEndpoints.membershipId, input.membershipId))).limit(1))[0];
  if (!endpoint) throw new Error("Endpoint wurde nicht gefunden.");
  const auth = decryptAuth(endpoint.authConfigEncrypted);
  const payload: EndpointPresetPayload = { method: endpoint.method, url: endpoint.url, sourceFilterMode: "alle", fieldFilters: Array.isArray(endpoint.fieldFilters) ? (endpoint.fieldFilters as FieldFilter[]) : [], headers: decryptHeaders(endpoint.headersEncrypted).map((pair) => ({ name: pair.name, value: input.includeSecrets ? pair.value : "" })), authEnabled: endpoint.authEnabled, auth: auth ? { ...auth, credentials: auth.credentials.map((pair) => ({ name: pair.name, value: input.includeSecrets ? pair.value : "" })) } : null, bodyTemplate: endpoint.bodyTemplate ?? "", omitAutoFields: endpoint.omitAutoFields, rotate: endpoint.rotate, valueMappings: Array.isArray(endpoint.valueMappings) ? (endpoint.valueMappings as ValueMapping[]) : [] };
  const inserted = await db.insert(integrationPresets).values({ tenantId, name: input.name.trim(), description: input.description?.trim() || null, kind: "endpoint", categoryId: endpoint.categoryId, payloadEncrypted: encryptJson(payload), createdByUserId: userId });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

export async function saveResponseMappingPreset(db: Db, tenantId: number, userId: number, input: { membershipId: number; name: string; description?: string | null }) {
  await requireMembership(db, tenantId, input.membershipId);
  const settings = await ensureMemberSettings(db, tenantId, input.membershipId);
  const rules = await db.select({ rule: partnerResponseRules, reasonName: reclamationReasons.name }).from(partnerResponseRules).innerJoin(reclamationReasons, eq(reclamationReasons.id, partnerResponseRules.reasonId)).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, input.membershipId))).orderBy(asc(partnerResponseRules.position));
  if (!rules.length) throw new Error("Für diesen Benutzer sind keine Mapping-Regeln hinterlegt.");
  const payload: MappingPresetPayload = { enabled: settings.responseMappingEnabled, rules: rules.map(({ rule, reasonName }) => ({ source: rule.source, field: rule.field, op: rule.op, value: rule.value, label: rule.label, reasonName, active: rule.active })) };
  const inserted = await db.insert(integrationPresets).values({ tenantId, name: input.name.trim(), description: input.description?.trim() || null, kind: "response_mapping", categoryId: null, payloadEncrypted: encryptJson(payload), createdByUserId: userId });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

export async function saveReturnWebhookPreset(db: Db, tenantId: number, userId: number, input: { membershipId: number; categoryId: number; name: string; description?: string | null; includeSecrets: boolean }) {
  await requireMembership(db, tenantId, input.membershipId);
  const hook = (await db.select().from(supplierReturnWebhooks).where(and(eq(supplierReturnWebhooks.membershipId, input.membershipId), eq(supplierReturnWebhooks.categoryId, input.categoryId))).limit(1))[0];
  if (!hook?.url) throw new Error("Für diese Kategorie ist kein Rückgabe-Webhook hinterlegt.");
  const payload: ReturnPresetPayload = { method: hook.method, url: hook.url, headers: decryptHeaders(hook.headersEncrypted).map((pair) => ({ name: pair.name, value: input.includeSecrets ? pair.value : "" })), bodyTemplate: hook.bodyTemplate ?? "", omitAutoFields: hook.omitAutoFields };
  const inserted = await db.insert(integrationPresets).values({ tenantId, name: input.name.trim(), description: input.description?.trim() || null, kind: "return_webhook", categoryId: input.categoryId, payloadEncrypted: encryptJson(payload), createdByUserId: userId });
  return { id: Number(inserted[0]?.insertId) || 0 };
}

/** Preset bei einem Benutzer hinzufügen; URL, Kategorie und Schlüssel können beim Hinzufügen überschrieben werden. */
export async function applyIntegrationPreset(db: Db, tenantId: number, userId: number, input: { presetId: number; membershipId: number; categoryId?: number | null; url?: string | null; headers?: HeaderPair[] | null; authCredentials?: HeaderPair[] | null; /** dazu: wer „Als Benutzer“ eingeloggt hat */ actorUserIds?: number[] }) {
  await requireMembership(db, tenantId, input.membershipId);
  const preset = (await db.select().from(integrationPresets).where(and(eq(integrationPresets.id, input.presetId), eq(integrationPresets.tenantId, tenantId))).limit(1))[0];
  if (!preset) throw new Error("Preset wurde nicht gefunden.");
  const payload = readPreset(preset);
  let result: { kind: IntegrationPreset["kind"]; id: number; count?: number };
  if (preset.kind === "endpoint") {
    const data = payload as EndpointPresetPayload; const categoryId = input.categoryId ?? preset.categoryId; if (!categoryId) throw new Error("Bitte eine Lead-Kategorie wählen.");
    const merge = (base: HeaderPair[], overrides: HeaderPair[] | null | undefined) => base.filter((pair) => pair.name).map((pair) => ({ name: pair.name, value: overrides?.find((item) => item.name === pair.name)?.value?.trim() || pair.value }));
    const headers = merge(data.headers ?? [], input.headers);
    const auth = data.auth ? { ...data.auth, credentials: merge(data.auth.credentials ?? [], input.authCredentials) } : null;
    if (headers.some((pair) => !pair.value) || (auth?.credentials ?? []).some((pair) => !pair.value)) throw new Error("Bitte die fehlenden Schlüssel bzw. Zugangsdaten für diesen Benutzer eintragen.");
    const saved = await saveDeliveryEndpoint(db, tenantId, input.membershipId, { categoryId, enabled: true, method: data.method, url: input.url?.trim() || data.url, sourceFilterMode: data.sourceFilterMode, sourceSupplierIds: [], fieldFilters: data.fieldFilters ?? [], headers, authEnabled: data.authEnabled, auth, bodyTemplate: data.bodyTemplate, omitAutoFields: data.omitAutoFields, rotate: data.rotate, valueMappings: data.valueMappings ?? [] }, { actorUserIds: [userId, ...(input.actorUserIds ?? [])] });
    result = { kind: "endpoint", id: saved.id };
  } else if (preset.kind === "response_mapping") {
    const data = payload as MappingPresetPayload;
    const reasons = await db.select({ id: reclamationReasons.id, name: reclamationReasons.name }).from(reclamationReasons).where(eq(reclamationReasons.tenantId, tenantId));
    const existing = await db.select().from(partnerResponseRules).where(and(eq(partnerResponseRules.tenantId, tenantId), eq(partnerResponseRules.membershipId, input.membershipId)));
    const rules = existing.map((rule) => ({ source: rule.source, field: rule.field, op: rule.op, value: rule.value, label: rule.label, reasonId: rule.reasonId, active: rule.active }));
    let added = 0;
    for (const rule of data.rules) { let reason = reasons.find((item) => item.name.toLowerCase() === rule.reasonName.toLowerCase()); if (!reason) { const inserted = await db.insert(reclamationReasons).values({ tenantId, name: rule.reasonName, description: "Aus Integrations-Preset", systemReason: false, active: true, forwardToNextStop: true, sortOrder: reasons.length }); reason = { id: Number(inserted[0]?.insertId), name: rule.reasonName }; reasons.push(reason); } if (!rules.some((item) => item.source === rule.source && item.field === rule.field && item.value === rule.value)) { rules.push({ source: rule.source, field: rule.field, op: rule.op, value: rule.value, label: rule.label, reasonId: reason.id, active: rule.active }); added += 1; } }
    await saveResponseMapping(db, tenantId, input.membershipId, { enabled: data.enabled || true, rules });
    result = { kind: "response_mapping", id: input.membershipId, count: added };
  } else {
    const data = payload as ReturnPresetPayload; const categoryId = input.categoryId ?? preset.categoryId; if (!categoryId) throw new Error("Bitte eine Lead-Kategorie wählen.");
    const headers = (data.headers ?? []).filter((pair) => pair.name).map((pair) => ({ name: pair.name, value: input.headers?.find((item) => item.name === pair.name)?.value?.trim() || pair.value }));
    if (headers.some((pair) => !pair.value)) throw new Error("Bitte die fehlenden Schlüssel für diesen Benutzer eintragen.");
    await saveSupplierReturnWebhook(db, tenantId, input.membershipId, { categoryId, enabled: true, method: data.method, url: input.url?.trim() || data.url, headers, bodyTemplate: data.bodyTemplate, omitAutoFields: data.omitAutoFields });
    result = { kind: "return_webhook", id: categoryId };
  }
  await db.update(integrationPresets).set({ usageCount: preset.usageCount + 1 }).where(eq(integrationPresets.id, preset.id));
  void userId;
  return result;
}

export async function updateIntegrationPreset(db: Db, tenantId: number, input: { id: number; name?: string; description?: string | null }) {
  await db.update(integrationPresets).set({ ...(input.name ? { name: input.name.trim() } : {}), ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}) }).where(and(eq(integrationPresets.id, input.id), eq(integrationPresets.tenantId, tenantId)));
  return { success: true as const };
}

export async function deleteIntegrationPreset(db: Db, tenantId: number, id: number) {
  await db.delete(integrationPresets).where(and(eq(integrationPresets.id, id), eq(integrationPresets.tenantId, tenantId)));
  return { success: true as const };
}

/** Welche Felder ein Preset beim Hinzufügen noch braucht (fehlende Schlüssel). */
export async function integrationPresetRequirements(db: Db, tenantId: number, presetId: number) {
  const preset = (await db.select().from(integrationPresets).where(and(eq(integrationPresets.id, presetId), eq(integrationPresets.tenantId, tenantId))).limit(1))[0];
  if (!preset) throw new Error("Preset wurde nicht gefunden.");
  const payload = readPreset(preset);
  if (preset.kind === "response_mapping") return { kind: preset.kind, url: null, headers: [], authCredentials: [], categoryId: null };
  const data = payload as EndpointPresetPayload | ReturnPresetPayload;
  return { kind: preset.kind, url: data.url, headers: data.headers.map((pair) => ({ name: pair.name, missing: !pair.value })), authCredentials: preset.kind === "endpoint" && (data as EndpointPresetPayload).auth ? (data as EndpointPresetPayload).auth!.credentials.map((pair) => ({ name: pair.name, missing: !pair.value })) : [], categoryId: preset.categoryId };
}
