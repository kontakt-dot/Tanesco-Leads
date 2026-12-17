import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OUTAGE_TODO, OUTAGE_WAIT_PREFIX, outageServiceOf, outageServiceOfNote, outageShort, outageWaitNote, serviceOutageOf } from "../shared/call-outage";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";

/**
 * Version 507 – 14.12., 13:01: „Transkription (OpenAI) fehlgeschlagen: HTTP 429 … You have no credits remaining …“ – „habs aufgeladen, ich will, dass diese Leads
 * nochmal kontrolliert werden“. Gespräche warten bei einem Ausfall des KI-Dienstes und gehen danach von selbst weiter; „Fehlgeschlagene neu bewerten“ auf einen Klick.
 * Der Ablauf mit Datenbank steht im Ablauf-Test („v507“). Alle Werte sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const OPENAI_NO_CREDITS = 'Transkription (OpenAI) fehlgeschlagen: HTTP 429 { "error": { "message": "You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.", "type": "insufficient_quota" } }';

describe("v507 – welcher Fehler am KI-Dienst liegt", () => {
  it("Guthaben leer (OpenAI wie am 14.12., Anthropic), Schlüssel, zu viele Anfragen, Störung", () => {
    expect(serviceOutageOf(OPENAI_NO_CREDITS)).toBe("guthaben"); expect(outageServiceOf(OPENAI_NO_CREDITS)).toBe("OpenAI");
    const anthropic = 'Die KI-Anfrage ist fehlgeschlagen (HTTP 400): {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}';
    expect(serviceOutageOf(anthropic)).toBe("guthaben"); expect(outageServiceOf(anthropic)).toBe("Anthropic");
    expect(serviceOutageOf('Transkription (Deepgram) fehlgeschlagen: HTTP 402 {"err_msg":"Payment Required"}')).toBe("guthaben");
    expect(serviceOutageOf('Transkription (OpenAI) fehlgeschlagen: HTTP 401 {"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}')).toBe("zugang");
    expect(serviceOutageOf('Die KI-Anfrage ist fehlgeschlagen (HTTP 401): {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')).toBe("zugang");
    expect(serviceOutageOf('Transkription (OpenAI) fehlgeschlagen: HTTP 429 {"error":{"message":"Rate limit reached for requests","type":"requests"}}')).toBe("grenze");
    expect(serviceOutageOf("Die KI-Anfrage ist fehlgeschlagen (HTTP 529): overloaded")).toBe("stoerung");
    expect(serviceOutageOf("Transkription (OpenAI) fehlgeschlagen: HTTP 503 Service Unavailable")).toBe("stoerung");
    expect(serviceOutageOf("Die KI ist gerade nicht erreichbar: fetch failed")).toBe("stoerung");
    expect(serviceOutageOf("Die KI hat nicht rechtzeitig geantwortet (120 s) – bitte gleich noch einmal versuchen.")).toBe("stoerung");
  });
  it("nicht am Dienst: Aufnahme, Einstellungen, eine falsche Anfrage – das Gespräch bleibt wie bisher „fehlgeschlagen“", () => {
    for (const message of [
      "Aufzeichnung konnte nicht geladen werden (HTTP 404). Neuer Versuch folgt automatisch (Versuch 1/8).", "Keine Aufzeichnungs-URL übergeben.",
      "Kein Transkript im Payload und kein Transkriptionsdienst konfiguriert (OPENAI_API_KEY oder DEEPGRAM_API_KEY).", "Die KI-Funktionen sind nicht konfiguriert (ANTHROPIC_API_KEY fehlt).",
      'Die KI-Anfrage ist fehlgeschlagen (HTTP 400): {"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: too large"}}', "Unbekannter Fehler", null,
    ]) expect(serviceOutageOf(message), String(message)).toBeNull();
  });
  it("Vermerk am wartenden Gespräch – und daraus wieder Art und Dienst (für die Warnung)", () => {
    const note = outageWaitNote("guthaben", "OpenAI");
    expect(note).toBe("KI-Dienst nicht verfügbar: Guthaben bei OpenAI leer – das Gespräch wird von selbst bewertet, sobald es wieder geht.");
    expect(note.startsWith(OUTAGE_WAIT_PREFIX)).toBe(true);
    for (const kind of ["guthaben", "zugang", "grenze", "stoerung"] as const) for (const service of ["OpenAI", "Deepgram", "Anthropic"]) {
      const text = `${outageWaitNote(kind, service)} (${OPENAI_NO_CREDITS})`;
      expect(serviceOutageOf(text), `${kind}/${service}`).toBe(kind); expect(outageServiceOfNote(text), `${kind}/${service}`).toBe(service);
    }
    expect(outageShort("guthaben", "OpenAI")).toBe("Guthaben bei OpenAI leer"); expect(OUTAGE_TODO.guthaben).toContain("Guthaben aufladen");
  });
});

describe("v507 – Server, Zeitplaner und Oberfläche", () => {
  it("processCall: am Dienst gescheitert → wartet (eingegangen/transkribiert) statt „fehlgeschlagen“; resumeOutageCalls holt nach, auch Gespräche von vor v507", () => {
    const calls = read("./call-qa.ts");
    expect(calls).toContain("const outage = serviceOutageOf(message);");
    expect(calls).toContain('await db.update(callRecords).set({ status: saved?.transcript ? "transkribiert" : "eingegangen", error: `${note} (${message.slice(0, 160)})` })');
    expect(calls).toContain("export async function resumeOutageCalls(");
    expect(calls).toContain("export const OUTAGE_PROBE_MS = 10 * 60_000;");
    expect(calls).toContain('inArray(callRecords.status, ["eingegangen", "transkribiert", "fehlgeschlagen"] as const), gte(callRecords.createdAt, since)');
    expect(calls).toContain("export async function retryFailedCalls(");
    expect(calls).toContain('rows.filter((row) => !row.failedDoneAt && !autoRetryPending(row.error, row.createdAt, now))'); // v523: nur, was gerade wirklich von selbst neu versucht wird; v525: ohne als erledigt markierte
    const scheduler = read("./delivery-scheduler.ts"); expect(scheduler).toContain("resumeOutageCalls(db)");
    const routers = read("./routers.ts"); expect(routers).toContain("retryFailedCalls: leadopsProcedure.input(");
    expect(routers).toContain("callQa.retryFailedCalls(db, tenant.id, { ...(ownCallFilter(tenant, input) ?? {}), campaigns: await visibleCampaignsOf(db, tenant) })");
  });
  it("Oberfläche: rote Warnung (Dashboard, Liste), Knopf am „KI heute“, „Fehlgeschlagene neu bewerten“, wartende Gespräche in der Liste", () => {
    const chip = read("../client/src/components/CallAiChip.tsx");
    expect(chip).toContain("export function CallServiceWarning()"); expect(chip).toContain("Die KI kann gerade keine Gespräche bewerten:");
    const list = read("../client/src/components/CallQaWorkspace.tsx");
    expect(list).toContain("trpc.leadops.retryFailedCalls.useMutation("); expect(list).toContain('"Fehlgeschlagene neu bewerten"');
    expect(list).toContain("error?.startsWith(OUTAGE_WAIT_PREFIX)");
    expect(read("../client/src/components/LiveDashboard.tsx")).toContain("<CallServiceWarning />");
  });
  it("Hilfe", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "ki-guthaben-leer-507")).toBe(true);
    const answer = helpAnswer("Das Guthaben bei OpenAI war leer – was passiert mit den Gesprächen?");
    expect(answer).toContain("KI-Guthaben leer oder KI-Dienst gestört (seit Version 507"); expect(answer).toContain("„Fehlgeschlagene neu bewerten“");
  });
});
