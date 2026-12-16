/**
 * v519 – Senden an GoHighLevel (Vorlage „GoHighLevel“, siehe shared/gohighlevel.ts) und „Verbindung prüfen“.
 * Ein Lead braucht 3 bis 4 Aufrufe: Kontakt suchen (Dublette?), Kontakt anlegen, Karte in der Pipeline, Notiz.
 * Grenze bei GoHighLevel: 100 Anfragen in 10 Sekunden je Sub-Account – das reicht weit.
 */
import type { DeliveryEndpoint } from "../drizzle/schema";
import type { BuyerPushItem } from "../shared/buyer-pull";
import { GHL, ghlConfigOf, ghlContactBody, ghlMissing, ghlNoteText, ghlOpportunityBody, ghlStatusText, type GhlField } from "../shared/gohighlevel";

/** Schritte eines Leads – bewusst ohne Wörter wie „Dublette“, sonst hielte die Software jede Absage für eine Dublette (PARTNER_DUPLICATE_PATTERN). */
export type GhlStep = { step: "suche" | "kontakt" | "karte" | "notiz"; status: number; ok: boolean };
export type GhlSendResult = { status: number; ok: boolean; body: string; partnerReference: string | null; requestBody: string; error?: string; /** Kontakt angelegt, aber Karte oder Notiz fehlen – steht im Lead-Log */ notice?: string };

/** Adresse von GoHighLevel: die der Schnittstelle (für Tests umstellbar), sonst die offizielle; „/contacts/“ am Ende wird abgeschnitten. */
export const ghlBase = (url: string | null | undefined) => (/^https?:\/\//i.test((url ?? "").trim()) ? (url ?? "").trim() : GHL.base).replace(/\/+$/, "").replace(/\/contacts$/i, "");
const ghlHeaders = (headers: Record<string, string>) => ({ ...headers, version: GHL.version, accept: "application/json", "content-type": "application/json" });
type Answer = { status: number; ok: boolean; raw: string; json: Record<string, any> | null };
async function ghlCall(fetchImpl: typeof fetch, base: string, headers: Record<string, string>, method: "GET" | "POST", path: string, body?: unknown): Promise<Answer> {
  const response = await fetchImpl(`${base}${path}`, { method, headers: ghlHeaders(headers), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await response.text().catch(() => "");
  let json: Record<string, any> | null = null; try { const parsed = raw ? JSON.parse(raw) : null; json = parsed && typeof parsed === "object" ? parsed : null; } catch { json = null; }
  return { status: response.status, ok: response.ok, raw, json };
}

/** Einen Lead an GoHighLevel geben. Dublette (Kontakt gibt es schon) → 409, nichts angelegt; Fehler beim Kontakt → Status von GoHighLevel; Kontakt da → geliefert. */
export async function sendToGhl(endpoint: Pick<DeliveryEndpoint, "url" | "bodyTemplate">, item: BuyerPushItem, headers: Record<string, string>, fetchImpl: typeof fetch): Promise<GhlSendResult> {
  const config = ghlConfigOf(endpoint.bodyTemplate)!;
  const contactBody = ghlContactBody(item, config); const requestBody = JSON.stringify(contactBody);
  const missing = ghlMissing(config, Boolean(headers.authorization));
  if (missing.length) { const message = `Für GoHighLevel fehlt: ${missing.join(", ")} – nicht gesendet`; return { status: 422, ok: false, body: JSON.stringify({ error: message }), partnerReference: null, error: message, requestBody }; }
  const base = ghlBase(endpoint.url); const steps: GhlStep[] = [];
  const call = async (step: GhlStep["step"], method: "GET" | "POST", path: string, body?: unknown) => { const answer = await ghlCall(fetchImpl, base, headers, method, path, body); steps.push({ step, status: answer.status, ok: answer.ok }); return answer; };
  const summary = (extra: Record<string, unknown>) => JSON.stringify({ ...extra, steps });
  // 1. Gibt es den Kontakt schon? (E-Mail oder Telefon) – dann nichts anlegen, bei uns „Dublette bei …“, der Lead ist kostenlos und frei für andere Käufer
  if (config.dublette_pruefen && (contactBody.email || contactBody.phone)) {
    const query = new URLSearchParams({ locationId: config.location_id });
    if (contactBody.email) query.set("email", String(contactBody.email)); if (contactBody.phone) query.set("number", String(contactBody.phone));
    const found = await call("suche", "GET", `/contacts/search/duplicate?${query.toString()}`);
    if (!found.ok) return { status: found.status, ok: false, body: summary({ error: ghlStatusText(found.status, "suche"), answer: found.raw.slice(0, 800) }), partnerReference: null, requestBody };
    const existing = found.json?.contact; const existingId = existing && typeof existing === "object" ? String((existing as Record<string, unknown>).id ?? "") : "";
    if (existingId) return { status: 409, ok: false, body: summary({ duplicate: true, message: "Den Kontakt gibt es bei GoHighLevel schon (gleiche E-Mail-Adresse oder Telefonnummer) – nichts angelegt, nichts überschrieben.", contactId: existingId }), partnerReference: null, requestBody };
  }
  // 2. Kontakt anlegen – nie „upsert“, damit beim Käufer nichts überschrieben wird
  const created = await call("kontakt", "POST", "/contacts/", contactBody);
  if (!created.ok) return { status: created.status, ok: false, body: summary({ error: ghlStatusText(created.status, "kontakt"), answer: created.raw.slice(0, 1500) }), partnerReference: null, requestBody };
  const contactId = String(created.json?.contact?.id ?? created.json?.id ?? "").trim();
  const notices: string[] = [];
  if (contactId) {
    // 3. Karte in der gewählten Pipeline und Phase – an ihr hängt beim Käufer der Rückweg für Dubletten
    const card = await call("karte", "POST", "/opportunities/", ghlOpportunityBody(contactId, item, config));
    if (!card.ok) notices.push(`GoHighLevel: Kontakt angelegt, aber die Karte in der Pipeline fehlt (HTTP ${card.status}). ${ghlStatusText(card.status, "karte")} Bitte beim Käufer von Hand anlegen.`);
    // 4. Notiz mit allen Angaben
    if (config.notiz) { const note = await call("notiz", "POST", `/contacts/${encodeURIComponent(contactId)}/notes`, { body: ghlNoteText(item) }); if (!note.ok) notices.push(`GoHighLevel: Notiz nicht angelegt (HTTP ${note.status}).`); }
  } else notices.push("GoHighLevel: Kontakt angelegt, aber ohne Nummer in der Antwort – Karte und Notiz fehlen. Bitte beim Käufer von Hand anlegen.");
  return { status: created.status, ok: true, body: summary({ contact: { id: contactId || null }, ...(notices.length ? { notices } : {}) }), partnerReference: contactId || null, requestBody, ...(notices.length ? { notice: notices.join(" ") } : {}) };
}

export type GhlPipeline = { id: string; name: string; stages: Array<{ id: string; name: string }> };
export type GhlConnection = { ok: boolean; status: number; problem: string | null; location: { id: string; name: string } | null; pipelines: GhlPipeline[]; fields: GhlField[] };

/** „Verbindung prüfen“: Schlüssel und Location-ID – und die Pipelines mit Phasen und die Felder am Kontakt für die Auswahl. Es wird nichts angelegt. */
export async function checkGhlConnection(endpoint: Pick<DeliveryEndpoint, "url" | "bodyTemplate">, headers: Record<string, string>, fetchImpl: typeof fetch = fetch): Promise<GhlConnection> {
  const empty = { location: null, pipelines: [] as GhlPipeline[], fields: [] as GhlField[] };
  const config = ghlConfigOf(endpoint.bodyTemplate);
  if (!config) return { ok: false, status: 0, problem: "Das ist keine Schnittstelle mit der Vorlage GoHighLevel.", ...empty };
  if (!config.location_id) return { ok: false, status: 0, problem: "Die Location-ID fehlt – in GoHighLevel unter Einstellungen → Unternehmensprofil nachsehen, eintragen und speichern.", ...empty };
  if (!headers.authorization) return { ok: false, status: 0, problem: "Der Schlüssel fehlt – den Schlüssel der Private Integration eintragen und speichern.", ...empty };
  const base = ghlBase(endpoint.url); const id = encodeURIComponent(config.location_id);
  try {
    const location = await ghlCall(fetchImpl, base, headers, "GET", `/locations/${id}`);
    if (!location.ok) return { ok: false, status: location.status, problem: ghlStatusText(location.status, "location"), ...empty };
    const name = String(location.json?.location?.name ?? location.json?.name ?? "").trim();
    const pipelines = await ghlCall(fetchImpl, base, headers, "GET", `/opportunities/pipelines?locationId=${id}`);
    if (!pipelines.ok) return { ok: false, status: pipelines.status, problem: ghlStatusText(pipelines.status, "pipelines"), ...empty, location: { id: config.location_id, name } };
    const fields = await ghlCall(fetchImpl, base, headers, "GET", `/locations/${id}/customFields?model=contact`);
    if (!fields.ok) return { ok: false, status: fields.status, problem: ghlStatusText(fields.status, "felder"), ...empty, location: { id: config.location_id, name } };
    const list = (value: unknown) => (Array.isArray(value) ? value : []) as Array<Record<string, unknown>>;
    const text = (value: unknown) => (value === null || value === undefined ? "" : String(value)).trim();
    return {
      ok: true, status: 200, problem: null, location: { id: config.location_id, name },
      pipelines: list(pipelines.json?.pipelines).map((pipeline) => ({ id: text(pipeline.id), name: text(pipeline.name), stages: list(pipeline.stages).map((stage) => ({ id: text(stage.id), name: text(stage.name) })).filter((stage) => stage.id) })).filter((pipeline) => pipeline.id),
      fields: list(fields.json?.customFields).filter((field) => !field.model || field.model === "contact").map((field) => ({ id: text(field.id), name: text(field.name), fieldKey: text(field.fieldKey), dataType: text(field.dataType) || undefined })).filter((field) => field.id),
    };
  } catch (error) {
    return { ok: false, status: 0, problem: `GoHighLevel ist nicht erreichbar (${error instanceof Error ? error.message : String(error)}).`, ...empty };
  }
}
