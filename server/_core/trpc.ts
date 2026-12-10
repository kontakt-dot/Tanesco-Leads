import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { inputErrorMessage, type InputIssue } from "../../shared/input-errors";
import { dbErrorInfo, dbErrorLogLine, friendlyDbMessage } from "../db-errors";
import { noteStorageFull } from "../db-storage";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // Abgelehnte Eingaben als verständlicher deutscher Satz statt der technischen Fehlerliste
  errorFormatter({ shape, error, path }) {
    const issues = (error.cause as { issues?: InputIssue[] } | undefined)?.issues;
    if (error.code === "BAD_REQUEST" && Array.isArray(issues)) return { ...shape, message: inputErrorMessage(issues) };
    // v477 (Fehler vom 10.12.: „Failed query: update `callRecords` … params: …“ auf dem Bildschirm): Ein Fehler der Datenbank erscheint als klarer Satz
    // mit kurzem Code – nie als Abfrage mit ihren Werten. Ins Protokoll des Servers kommen Schritt und Code (ohne Werte).
    const database = dbErrorInfo(error);
    if (database.database) { console.error(dbErrorLogLine(error, path)); if (database.kind === "speicher") noteStorageFull(); /* v478: die Anzeige „Speicher der Datenbank“ meldet es sofort */ return { ...shape, message: friendlyDbMessage(error) }; }
    return shape;
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
