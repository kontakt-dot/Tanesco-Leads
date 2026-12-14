/**
 * v497 – Download auf der Seite „API-Fehler“ (Wunsch vom 13.12.: „ich will, dass ich hier die Absagen auch runterladen kann … dass du den Lead
 * siehst mit allen Infos, alle Antworten, alles, was der Lead halt hat … als Excel oder CSV runterladen und dir dann hier geben, damit du den
 * Fehler beheben kannst“).
 *
 * Je Zeile ein Lead: der Fehler in Worten, die vollständige Antwort des Empfängers, alle Angaben und Antworten des Leads (wie beim Lead-Export),
 * die Antworten im Fragebogen des Empfängers (Aroundhome), die Daten, die jetzt an den Empfänger gehen würden, und der Verlauf aller Übergaben.
 *  - „probleme“: die Leads der Liste „Leads, die nicht rausgegangen sind“ – so gefiltert wie auf der Seite (oder nur die ausgewählten)
 *  - „absagen“: jede Absage im Zeitraum, je Lead und Käufer die letzte Antwort – wie „Absagen auswerten“, auch wenn der Lead danach an einen
 *    anderen Käufer ging. Hat der Käufer den Lead im Zeitraum doch noch angenommen, ist es keine Absage.
 *
 * Nie in der Datei: Gespräch, Aufnahme, Agent und Opt-in (wie beim Lead-Export seit v398) und die Zugänge der Schnittstellen (Schlüssel,
 * Passwörter, Tokens, Projekt-ID) – stehen sie in einer Antwort oder in den gesendeten Daten, steht dort „•••“.
 * Reine Rechnung ohne Datenbank: Server und Vorschau geben dieselben Zeilen hinein.
 */
import { API_ERROR_KIND_LABEL, deliveryOutcome, explainApiError, isHealthCheck, isSupplierReturn, leadDataProblems, refusalCause, suggestEmail, type ApiProblem } from "./api-errors";
import { correctionCell, correctionHints } from "./api-correction"; // v505
import { leadExportTable, type ExportField, type ExportLead } from "./lead-export";
import { isOptInKey, isOptInValue, tidySalutation } from "./lead-fields";
import { REFUSAL_CAUSES, type RefusalOutcome } from "./refusal-analysis";

export type ApiExportScope = "probleme" | "absagen";
/** Höchstens so viele Zeilen je Datei. */
export const API_EXPORT_LIMIT = 5000;
export type ApiExportEvent = { id: number; leadId: number | null; endpointId: number | null; integrationId: number | null; eventType: string; responseStatus: number | null; responseBody: string | null; externalReference: string | null; occurredAt: Date | string };
export type ApiExportEndpoint = { id: number; buyerName: string; membershipId: number | null; /** Adresse ohne Pfad und Zugang, z. B. „api.example.com“ */ host: string | null };
export type ApiExportLead = ExportLead & { id: number };
/** Was jetzt an eine Schnittstelle ginge – schon ohne Geheimes. */
export type ApiExportSent = { text: string; missing: string[]; questionnaire: string };
export type ApiExportTable = { columns: string[]; rows: string[][] };

/* ------------------------------------------------------------------ Geheimes verbergen */

export const HIDDEN = "•••";
/** Namen von Feldern, deren Wert nie in der Datei steht (Zugänge, Projekt-ID). */
const SECRET_KEY = /pass(?:wort|word)?|secret|token|api[-_]?key|apikey|authori[sz]ation|credential|signature|bearer|partner[-_]?id|publisher|projekt[-_]?id|project[-_]?id|client[-_]?(?:id|secret)/i;
/** „token: abc“, "api_key":"abc", password=abc … in freiem Text. */
const SECRET_PAIR = /((?:["'])?(?:password|passwort|secret|access[-_]?token|refresh[-_]?token|token|api[-_]?key|apikey|authorization|partner[-_]?id|publisher[-_]?id|projekt[-_]?id|project[-_]?id|client[-_]?secret)(?:["'])?\s*[:=]\s*["']?)(?!(?:Bearer|Basic)\s)([^"',\s}&]+)/gi; // „Authorization: Bearer …“: das Wort „Bearer“ bleibt, der Schlüssel dahinter wird verborgen
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text ohne Geheimes: bekannte Werte (Projekt-ID …), Käufer-Tokens (fxb_…), „Bearer …“ und Paare wie „token: …“. */
export function maskSecretText(value: string, known: readonly string[] = []): string {
  let out = String(value ?? "");
  for (const secret of known) {
    const text = String(secret ?? "").trim(); if (text.length < 4) continue;
    out = out.replace(new RegExp(`(^|[^\\w])${escapeRegExp(text)}(?![\\w])`, "g"), `$1${HIDDEN}`);
  }
  return out.replace(/\bfxb_[A-Za-z0-9_-]+/g, `fxb_${HIDDEN}`).replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`).replace(SECRET_PAIR, `$1${HIDDEN}`);
}
/** Daten (JSON) ohne Geheimes: Felder mit Zugangs-Namen werden „•••“, in allen anderen Texten wie maskSecretText. */
export function maskSecrets(value: unknown, known: readonly string[] = []): unknown {
  if (typeof value === "string") return maskSecretText(value, known);
  if (typeof value === "number") return known.includes(String(value)) ? HIDDEN : value;
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, known));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET_KEY.test(key) && item !== null && item !== undefined && item !== "" ? HIDDEN : maskSecrets(item, known)]));
  return value;
}
/** Antwort eines Empfängers ohne Geheimes – JSON bleibt JSON (in einer Zeile), höchstens `max` Zeichen. */
export function maskedBody(body: string | null | undefined, known: readonly string[] = [], max = 5000): string {
  const raw = String(body ?? "").trim(); if (!raw) return "";
  let out: string;
  try { const parsed: unknown = JSON.parse(raw); out = parsed !== null && typeof parsed === "object" ? JSON.stringify(maskSecrets(parsed, known)) : maskSecretText(raw, known); } catch { out = maskSecretText(raw, known); }
  out = out.replace(/\s+/g, " ").trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/* ------------------------------------------------------------------ Tabelle */

/** „Angaben fehlen“, wenn nichts falsch ist, sondern nur etwas fehlt – sonst der Name der Art (wie über dem Lead auf der Seite). */
export const problemKindLabel = (problem: Pick<ApiProblem, "kind" | "dataProblems">): string => (problem.kind === "daten" && problem.dataProblems.length > 0 && problem.dataProblems.every((item) => item.missing) ? "Angaben fehlen" : API_ERROR_KIND_LABEL[problem.kind]);
const OUTCOME_LABEL: Record<RefusalOutcome, string> = { angenommen: "Angenommen", dublette: "Dublette", abgelehnt: "Abgelehnt", fehler: "Technischer Fehler" };
const EVENT_OUTCOME: Record<RefusalOutcome, string> = { angenommen: "angekommen", dublette: "Dublette", abgelehnt: "abgelehnt", fehler: "technischer Fehler" };

/** v505: „Korrektur“ – was zu ändern oder zu prüfen ist (dieselben Vorschläge wie auf der Seite) */
export const API_EXPORT_HEAD = ["Lead-Nummer", "Art", "Fehler", "Was tun", "Korrektur", "Empfänger", "Schnittstelle", "Antwort-Code", "Antwort des Empfängers", "Zeitpunkt", "Versuche", "Gründe je Käufer", "Angaben falsch oder fehlend", "Nächster Versuch"] as const;
export const API_EXPORT_TAIL = ["Fragebogen des Empfängers", "Daten an den Empfänger (so würden sie jetzt gesendet)", "Verlauf der Übergaben"] as const;
/** Einträge im Verlauf je Lead (die neuesten) */
const HISTORY_MAX = 25;

const time = (value: Date | string) => new Date(value).getTime();
const iso = (value: Date | string) => new Date(value).toISOString();
const stamp = (value: Date | string | null | undefined) => { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", ""); };
const metaOf = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const plain = (value: unknown) => (typeof value === "string" ? value.trim() : "");
/** Angaben eines Leads ohne Opt-in (Name, Nummer, Link der Einwilligung) – die stehen nie in der Datei. Gesprächsdaten nimmt leadExportTable heraus. */
const withoutOptIn = (lead: ApiExportLead): ApiExportLead => ({ ...lead, metadata: Object.fromEntries(Object.entries(metaOf(lead.metadata)).filter(([key, value]) => !isOptInKey(key) && !isOptInValue(value))) });

export function buildApiErrorExport(input: {
  scope: ApiExportScope;
  /** Zeitraum in Millisekunden – `until` = Infinity: bis jetzt */
  since: number; until: number; categoryIds?: readonly number[] | null;
  /** „probleme“: die Probleme in der Reihenfolge der Liste */
  problems?: readonly ApiProblem[];
  leads: readonly ApiExportLead[];
  /** Übergaben und Rückmeldungen der Leads ab `since` – Proben der Erreichbarkeit werden übergangen */
  events: readonly ApiExportEvent[];
  endpoints: readonly ApiExportEndpoint[]; integrations: ReadonlyArray<{ id: number; name: string }>;
  categories: ReadonlyArray<{ id: number; name: string }>; fields: readonly ExportField[];
  /** Was jetzt an diese Schnittstelle gehen würde (ohne Geheimes) – null, wenn es sie nicht mehr gibt */
  sentFor?: (lead: ApiExportLead, endpointId: number) => ApiExportSent | null;
  /** Bekannte geheime Werte (z. B. die Projekt-ID bei Aroundhome) – stehen nie in der Datei */
  secrets?: readonly string[];
}): ApiExportTable {
  const secrets = input.secrets ?? [];
  const leadById = new Map(input.leads.map((lead) => [lead.id, lead]));
  const endpointById = new Map(input.endpoints.map((row) => [row.id, row])); const integrationById = new Map(input.integrations.map((row) => [row.id, row]));
  const eventsByLead = new Map<number, ApiExportEvent[]>();
  for (const event of input.events) { if (!event.leadId || isHealthCheck(event) || time(event.occurredAt) < input.since) continue; eventsByLead.set(event.leadId, [...(eventsByLead.get(event.leadId) ?? []), event]); }
  for (const rows of Array.from(eventsByLead.values())) rows.sort((a, b) => time(b.occurredAt) - time(a.occurredAt) || b.id - a.id); // die neueste zuerst
  const targetName = (event: ApiExportEvent) => (event.endpointId ? endpointById.get(event.endpointId)?.buyerName ?? "Schnittstelle eines Käufers" : event.integrationId ? integrationById.get(event.integrationId)?.name ?? "Partner-Schnittstelle" : isSupplierReturn(event) ? "Rückmeldung an den Lieferanten" : "–");
  const eventText = (event: ApiExportEvent) => (event.eventType === "geliefert" ? "angekommen" : event.eventType === "abgelehnt" ? EVENT_OUTCOME[deliveryOutcome(event)] : `Rückmeldung „${event.eventType}“`);
  const historyOf = (leadId: number) => (eventsByLead.get(leadId) ?? []).slice(0, HISTORY_MAX).map((event, index) => {
    const body = maskedBody(event.responseBody, secrets, 400);
    return `[${index + 1}] ${stamp(event.occurredAt)} · ${targetName(event)} · ${eventText(event)} · ${event.responseStatus ?? "ohne Antwort"}${body ? ` · ${body}` : ""}`;
  }).join("\n");
  const contactProblems = (lead: ApiExportLead) => { const meta = metaOf(lead.metadata); return leadDataProblems({ ...lead, street: plain(meta.street), salutation: tidySalutation(meta.salutation) ?? tidySalutation(meta.anrede) ?? "" }).map((item) => `${item.title} (${item.hint})`); };
  const missingFor = (sent: ApiExportSent | null, buyer: string) => (sent?.missing.length ? [`Fehlt für ${buyer}: ${sent.missing.join(", ")}`] : []);

  type Draft = { lead: ApiExportLead; head: string[]; sent: ApiExportSent | null; at: number };
  const drafts: Draft[] = [];
  if (input.scope === "probleme") {
    for (const problem of input.problems ?? []) {
      const lead = leadById.get(problem.leadId); if (!lead) continue;
      // Die Übergabe, um die es geht: die mit Zeitpunkt des Problems (sonst die letzte Absage davor) – ohne Empfänger („kein Abnehmer“) gibt es keine
      const failed = problem.target || problem.httpStatus !== null ? (eventsByLead.get(lead.id) ?? []).filter((event) => event.eventType === "abgelehnt") : [];
      const failure = failed.find((event) => iso(event.occurredAt) === problem.occurredAt) ?? failed.find((event) => time(event.occurredAt) <= time(problem.occurredAt));
      const endpoint = failure?.endpointId ? endpointById.get(failure.endpointId) ?? null : null;
      const sent = failure?.endpointId && input.sentFor ? input.sentFor(lead, failure.endpointId) : null;
      drafts.push({ lead, sent, at: time(problem.occurredAt), head: [
        problem.publicId, problemKindLabel(problem), problem.title, problem.advice, correctionCell(problem.fixes ?? []), problem.target ?? "", endpoint?.host ?? "", problem.httpStatus === null ? "" : String(problem.httpStatus),
        maskedBody(failure?.responseBody ?? problem.detail, secrets), stamp(problem.occurredAt), String(problem.attempts),
        problem.parts.map((part) => `${part.who}: ${part.why}`).join(" | "),
        [...problem.dataProblems.map((item) => `${item.title} (${item.hint})`), ...missingFor(sent, problem.target ?? "den Empfänger")].join(" | "),
        problem.retry?.long ?? "",
      ] });
    }
  } else {
    // Absagen: je Lead und Käufer (alle seine Schnittstellen zusammen) die letzte Antwort im Zeitraum – wie „Absagen auswerten“
    const only = input.categoryIds?.length ? new Set(input.categoryIds) : null; const categoryNameOf = new Map(input.categories.map((row) => [row.id, row.name]));
    const groups = new Map<string, { lead: ApiExportLead; events: ApiExportEvent[] }>();
    for (const event of input.events) {
      if (!event.endpointId || !event.leadId || isHealthCheck(event) || isSupplierReturn(event) || event.eventType === "storniert") continue;
      const at = time(event.occurredAt); if (at < input.since || at > input.until) continue;
      const lead = leadById.get(event.leadId); const endpoint = endpointById.get(event.endpointId); if (!lead || !endpoint) continue;
      if (only && !only.has(lead.categoryId)) continue;
      const key = `${lead.id}|${endpoint.membershipId ? `m${endpoint.membershipId}` : `n:${endpoint.buyerName.trim().toLowerCase()}`}`;
      const group = groups.get(key) ?? { lead, events: [] }; group.events.push(event); groups.set(key, group);
    }
    for (const { lead, events } of Array.from(groups.values())) {
      if (events.some((event) => deliveryOutcome(event) === "angenommen")) continue; // beim Käufer angekommen – keine Absage
      const last = events.slice().sort((a, b) => time(b.occurredAt) - time(a.occurredAt) || b.id - a.id)[0];
      const outcome = deliveryOutcome(last); const answer = { status: last.responseStatus, body: last.responseBody };
      const info = explainApiError(answer); const cause = outcome === "abgelehnt" ? REFUSAL_CAUSES[refusalCause(answer)] : null;
      const endpoint = endpointById.get(last.endpointId!)!;
      const sent = input.sentFor ? input.sentFor(lead, endpoint.id) : null;
      const fixes = outcome === "abgelehnt" ? correctionHints({ metadata: lead.metadata, categoryName: categoryNameOf.get(lead.categoryId) ?? null, email: lead.email, emailSuggestion: suggestEmail(lead.email), refusal: { status: last.responseStatus ?? null, body: last.responseBody ?? null }, buyerName: endpoint.buyerName }) : [];
      drafts.push({ lead, sent, at: time(last.occurredAt), head: [
        lead.publicId, OUTCOME_LABEL[outcome], cause?.label ?? (outcome === "dublette" ? "Der Käufer kennt den Kontakt schon." : info.title), cause?.hint ?? info.advice, correctionCell(fixes), endpoint.buyerName, endpoint.host ?? "",
        last.responseStatus === null ? "" : String(last.responseStatus), maskedBody(last.responseBody, secrets), stamp(last.occurredAt), String(events.length), "",
        [...contactProblems(lead), ...missingFor(sent, endpoint.buyerName)].join(" | "), "",
      ] });
    }
    drafts.sort((a, b) => b.at - a.at);
  }
  const kept = drafts.slice(0, API_EXPORT_LIMIT);

  // Alle Angaben und Antworten der Leads – dieselbe Tabelle wie „Leads exportieren“ (ohne Gesprächsdaten), dazu ohne Opt-in
  const unique = Array.from(new Map(kept.map((draft) => [draft.lead.id, draft.lead])).values());
  const fields = input.fields.filter((field) => !isOptInKey(field.fieldKey) && !isOptInKey(field.label));
  const table = leadExportTable(unique.map(withoutOptIn), [...input.categories], fields);
  const taken = new Set<string>([...API_EXPORT_HEAD, ...API_EXPORT_TAIL]);
  const leadColumns = table.columns.slice(1).map((column) => (taken.has(column) ? `${column} (Lead)` : column)); // „ID“ steht schon vorn als Lead-Nummer
  const cells = new Map(unique.map((lead, index) => [lead.id, table.rows[index].slice(1)]));
  return {
    columns: [...API_EXPORT_HEAD, ...leadColumns, ...API_EXPORT_TAIL],
    rows: kept.map((draft) => [...draft.head, ...(cells.get(draft.lead.id) ?? leadColumns.map(() => "")), draft.sent?.questionnaire ?? "", draft.sent?.text ?? "", historyOf(draft.lead.id)]),
  };
}
