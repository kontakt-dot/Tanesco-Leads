import { readFileSync } from "node:fs";
import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";
import { dbErrorInfo, dbErrorLogLine, friendlyDbMessage, isTransientDbError, retryOnTransientDb } from "./db-errors";
import { HELP_TOPICS, helpAnswer } from "../shared/help-knowledge";
import { publicProcedure, router } from "./_core/trpc";

/**
 * Version 477 – Fehler vom 10.12. (Bild): Beim Freigeben eines Gesprächs stand „Failed query: update `callRecords` set `decision` = ? … params: freigegeben,manuell,…“.
 * Die Datenbank hatte das Speichern in diesem Moment abgebrochen. Jetzt: kurze Störungen werden wiederholt, der Bildschirm zeigt einen klaren Satz mit Code.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const drizzleLike = (cause: Record<string, unknown>) => Object.assign(new Error("Failed query: update `callRecords` set `decision` = ?, `reviewNote` = ? where `callRecords`.`id` = ?\nparams: freigegeben,Notiz von Frau Probe,2454"), { cause });

describe("v477: Fehler der Datenbank erkennen", () => {
  it("liest den Code auch aus der Ursache – Sperre, Verbindung, anderes; eigene Meldungen bleiben unberührt", () => {
    expect(dbErrorInfo(drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213, sqlState: "40001", sqlMessage: "Deadlock found when trying to get lock; try restarting transaction" }))).toEqual({ database: true, code: "ER_LOCK_DEADLOCK", errno: 1213, kind: "sperre" });
    expect(dbErrorInfo(drizzleLike({ errno: 1205, sqlMessage: "Lock wait timeout exceeded; try restarting transaction" }))).toMatchObject({ code: "ER_LOCK_WAIT_TIMEOUT", kind: "sperre" });
    expect(dbErrorInfo(drizzleLike({ code: "ECONNRESET", errno: -104 }))).toMatchObject({ database: true, code: "ECONNRESET", kind: "verbindung" });
    expect(dbErrorInfo(drizzleLike({ code: "PROTOCOL_CONNECTION_LOST" }))).toMatchObject({ kind: "verbindung" });
    expect(dbErrorInfo(drizzleLike({ code: "ER_DUP_ENTRY", errno: 1062, sqlMessage: "Duplicate entry 'x' for key 'y'" }))).toMatchObject({ database: true, code: "ER_DUP_ENTRY", kind: "anderer" });
    expect(dbErrorInfo(new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause: drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213 }) }))).toMatchObject({ database: true, code: "ER_LOCK_DEADLOCK" }); // so kommt er im Server an
    expect(dbErrorInfo(drizzleLike({ code: "ER_RECORD_FILE_FULL", errno: 1114, sqlMessage: "The table 'callRecords' is full" }))).toMatchObject({ database: true, code: "ER_RECORD_FILE_FULL", kind: "speicher" }); // Speicher voll
    expect(dbErrorInfo(drizzleLike({ errno: 1030, code: "ER_GET_ERRNO", sqlMessage: "Got error 28 - 'No space left on device' from storage engine" }))).toMatchObject({ kind: "speicher" });
    expect(friendlyDbMessage(drizzleLike({ code: "ER_RECORD_FILE_FULL", errno: 1114 }))).toBe("Der Speicher der Datenbank ist voll – es lässt sich nichts mehr speichern. Bei Railway muss der Speicher der Datenbank (Volume) vergrößert werden. (Code: ER_RECORD_FILE_FULL)");
    expect(dbErrorInfo(new Error("Bitte das Gespräch erst anhören – die ganze Aufnahme (100 %). Danach kannst du entscheiden."))).toEqual({ database: false, code: null, errno: null, kind: null });
    expect(isTransientDbError(drizzleLike({ code: "ER_LOCK_DEADLOCK" }))).toBe(true); expect(isTransientDbError(drizzleLike({ code: "ER_DUP_ENTRY" }))).toBe(false); expect(isTransientDbError(new Error("Gespräch wurde nicht gefunden."))).toBe(false);
  });
  it("der Satz für den Bildschirm hat einen Code, aber keine Abfrage und keine Werte – auch nicht im Protokoll", () => {
    const error = drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213, sqlMessage: "Deadlock found when trying to get lock; try restarting transaction" });
    expect(friendlyDbMessage(error)).toBe("Das ging gerade nicht: Ein anderer Vorgang hat denselben Eintrag im selben Moment bearbeitet. Bitte noch einmal klicken. (Code: ER_LOCK_DEADLOCK)");
    expect(friendlyDbMessage(drizzleLike({ code: "ECONNRESET" }))).toBe("Die Datenbank war kurz nicht erreichbar. Bitte noch einmal klicken. (Code: ECONNRESET)");
    expect(friendlyDbMessage(drizzleLike({ code: "ER_DUP_ENTRY", errno: 1062 }))).toContain("Klappt es wieder nicht, gib den Code weiter. (Code: ER_DUP_ENTRY)");
    for (const text of [friendlyDbMessage(error), dbErrorLogLine(error, "leadops.reviewCall")]) { expect(text).not.toContain("Frau Probe"); expect(text).not.toContain("2454"); expect(text).not.toContain("params"); }
    expect(dbErrorLogLine(error, "leadops.reviewCall")).toBe("[Datenbank] leadops.reviewCall gescheitert: ER_LOCK_DEADLOCK (1213) – Deadlock found when trying to get lock; try restarting transaction · update `callRecords` set `decision` = ?, `reviewNote` = ? where `callRecords`.`id` = ?");
    expect(dbErrorLogLine(drizzleLike({ code: "ER_DUP_ENTRY", errno: 1062, sqlMessage: "Duplicate entry 'probe@kunde.example' for key 'users_email'" }))).not.toContain("probe@kunde.example");
  });
  it("wiederholt nur kurze Störungen – höchstens so oft wie erlaubt; falsche Daten nie", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let calls = 0; const deadlock = () => drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213 });
    expect(await retryOnTransientDb(async () => { calls += 1; if (calls < 3) throw deadlock(); return "gespeichert"; }, { tries: 3, pauseMs: 1 })).toBe("gespeichert"); expect(calls).toBe(3);
    calls = 0; await expect(retryOnTransientDb(async () => { calls += 1; throw deadlock(); }, { tries: 3, pauseMs: 1 })).rejects.toThrow(/^Failed query/); expect(calls).toBe(3);
    calls = 0; await expect(retryOnTransientDb(async () => { calls += 1; throw drizzleLike({ code: "ER_DUP_ENTRY", errno: 1062 }); }, { tries: 3, pauseMs: 1 })).rejects.toThrow(); expect(calls).toBe(1);
    calls = 0; await expect(retryOnTransientDb(async () => { calls += 1; throw new Error("Gespräch wurde nicht gefunden."); }, { pauseMs: 1 })).rejects.toThrow("Gespräch wurde nicht gefunden."); expect(calls).toBe(1);
    vi.restoreAllMocks();
  });
  it("jede Antwort des Servers: ein Fehler der Datenbank kommt als klarer Satz an, eigene Meldungen unverändert", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const probe = router({ boom: publicProcedure.query(() => { throw drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213 }); }), own: publicProcedure.query(() => { throw new Error("Gespräch wurde nicht gefunden."); }) });
    const format = (probe as unknown as { _def: { _config: { errorFormatter: (options: unknown) => { message: string } } } })._def._config.errorFormatter;
    const shape = (message: string) => ({ message, code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, path: "leadops.reviewCall" } });
    const db = new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause: drizzleLike({ code: "ER_LOCK_DEADLOCK", errno: 1213 }) });
    expect(format({ shape: shape(db.message), error: db, path: "leadops.reviewCall", type: "mutation", input: undefined, ctx: undefined }).message).toBe("Das ging gerade nicht: Ein anderer Vorgang hat denselben Eintrag im selben Moment bearbeitet. Bitte noch einmal klicken. (Code: ER_LOCK_DEADLOCK)");
    expect((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.at(-1)?.[0]).toContain("[Datenbank] leadops.reviewCall gescheitert: ER_LOCK_DEADLOCK (1213)");
    const own = new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause: new Error("Gespräch wurde nicht gefunden.") });
    expect(format({ shape: shape(own.message), error: own, path: "leadops.reviewCall", type: "mutation", input: undefined, ctx: undefined }).message).toBe("Gespräch wurde nicht gefunden.");
    vi.restoreAllMocks();
  });
});

describe("v477: Wo es greift", () => {
  it("die Entscheidung zu einem Gespräch wird bei einer kurzen Störung wiederholt; geplante Freigaben speichern den klaren Satz", () => {
    const qa = read("./call-qa.ts"); const start = qa.indexOf("export async function reviewCall("); const body = qa.slice(start, qa.indexOf("\nexport ", start + 10));
    expect(body).toContain("await retryOnTransientDb(() => db.update(callRecords).set({ decision: input.decision, decidedBy: \"manuell\", reviewedByUserId: userId, reviewedAt: decisionAt, decidedAt: decisionAt,");
    expect(body).toContain("{ label: `Entscheidung zum Gespräch ${call.id}` }");
    expect(read("./call-release-plan.ts")).toContain("dbErrorInfo(error).database ? friendlyDbMessage(error) : error instanceof Error ? error.message");
  });
  it("die Verbindungen zur Datenbank bleiben wach", () => {
    expect(read("./db.ts")).toContain("_db = drizzle({ connection: { uri: process.env.DATABASE_URL, enableKeepAlive: true, keepAliveInitialDelay: 10_000, connectionLimit: 10, maxIdle: 10, idleTimeout: 60_000 } });");
  });
  it("die Hilfe erklärt die Meldung", () => {
    expect(HELP_TOPICS.some((topic) => topic.id === "datenbank-kurz-gestoert")).toBe(true);
    for (const question of ["Was heißt Failed query?", "Da steht: Ein anderer Vorgang hat denselben Eintrag bearbeitet – was nun?", "Code: ER_LOCK_DEADLOCK – was heißt das?"]) expect(helpAnswer(question), question).toContain("Meldung „Bitte noch einmal klicken“ (seit Version 477");
  });
});
