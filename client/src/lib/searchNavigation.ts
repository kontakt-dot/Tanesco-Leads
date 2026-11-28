/** Seit v392 führen Treffer zu Personen auf „Kunden“ oder „Team“ und öffnen dort die Detailseite (Parameter „member“). */
export type SearchTarget = { page: "Leads" | "Bestellungen" | "Kunden" | "Team" | "Vertriebspipeline"; param: "leadId" | "orderId" | "member" | "lead"; value: string | number; extra?: Record<string, string> };

export function searchTargetUrl(target: SearchTarget) {
  const params = new URLSearchParams({ page: target.page, ...(target.extra ?? {}), [target.param]: String(target.value) });
  return `/?${params.toString()}`;
}
