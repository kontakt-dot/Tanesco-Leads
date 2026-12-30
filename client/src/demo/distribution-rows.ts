/**
 * v581 – Vorschau wie am Server (server/routers.ts, orderDeliveryStatistics): Bild vom 30.12., 12:35 („So wird hier Enpal angezeigt, obwohl die gar keine
 * Leads bekommen haben, und Hyper Holding fehlt einfach“). Leere Zeilen fallen weg; Zeilen, über die diese Woche Leads ankamen, bleiben mit 0 stehen –
 * wenn der Zeitraum in diese Woche reicht (shared/distribution-rows.ts).
 */
import { reachesWeek, shownDistributionRows, type DistributionRowLike } from "../../../shared/distribution-rows";
import { weekStartOf } from "../../../shared/invoices";

type Handler = (input: any) => unknown;
type Result = { rows?: DistributionRowLike[] } & Record<string, unknown>;

export function registerDistributionRows(env: { procedures: Record<string, Handler> }): void {
  const stats = env.procedures["leadops.orderDeliveryStatistics"];
  if (!stats) return;
  env.procedures["leadops.orderDeliveryStatistics"] = async (input: Record<string, unknown> | null | undefined) => {
    const result = (await stats(input)) as Result;
    if (!result || !Array.isArray(result.rows)) return result;
    const weekStart = weekStartOf(new Date());
    const week = reachesWeek(input?.until as Date | string | undefined, weekStart) ? ((await stats({ ...(input ?? {}), from: weekStart, until: undefined })) as Result) : null;
    return { ...result, rows: shownDistributionRows(result.rows, week?.rows ?? null) };
  };
}
