/**
 * v580 – Vorschau wie am Server (server/routers.ts, „leadops.assignLeadsToCategory“): Wunsch vom 30.12., 12:40 – „bei den Massenaktionen … die Möglichkeit
 * hinzufügen, die Lead-Kategorie zu ändern, weil wenn die unklar ist, macht das keinen Sinn. Ich muss sie ändern können, dann entsprechend ausliefern.“
 * Ändert nur die Kategorie der gewählten Leads; im Lead-Log steht vorher → nachher. Ausgeliefert wird danach mit „Ausliefern“.
 */
import type { Row, Store } from "./store";

type Handler = (input: any) => unknown;
type Env = { store: () => Store; statusEvent: (leadId: number, previous: string | null, next: string, note: string) => void; procedures: Record<string, Handler> };

export function registerLeadCategoryChange(env: Env): void {
  env.procedures["leadops.assignLeadsToCategory"] = async (input: { publicIds?: unknown; categoryId?: unknown } | null | undefined) => {
    const tables = env.store().tables as unknown as Record<string, Row[]>;
    const target = (tables.leadCategories ?? []).find((row) => Number(row.id) === Number(input?.categoryId) && !row.isTemplate && row.status !== "inaktiv");
    if (!target) throw new Error("Lead-Kategorie wurde nicht gefunden oder ist nicht aktiv.");
    const nameOf = new Map((tables.leadCategories ?? []).map((row) => [Number(row.id), String(row.name)]));
    const ids = new Set(Array.isArray(input?.publicIds) ? input.publicIds.map(String) : []);
    const rows = (tables.leads ?? []).filter((lead) => ids.has(String(lead.publicId)));
    const changing = rows.filter((lead) => Number(lead.categoryId) !== Number(target.id));
    for (const lead of changing) {
      const before = lead.categoryId ? nameOf.get(Number(lead.categoryId)) : null;
      lead.categoryId = target.id; lead.updatedAt = new Date();
      env.statusEvent(Number(lead.id), String(lead.status), String(lead.status), `Lead-Kategorie geändert: „${before ?? "ohne Kategorie"}“ → „${String(target.name)}“ (Massenaktion)`);
    }
    return { updated: changing.length, unchanged: rows.length - changing.length, categoryName: String(target.name) };
  };
}
