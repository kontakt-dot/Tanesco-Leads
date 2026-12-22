import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Version 539 – Wünsche vom 22.12.: 09:10 „Ich habe auch gesehen, dass wir bei Plattformen unten auch die Firmenkunden haben … Es wiederholt sich doch alles
 * nur, oder?“ – 09:13 „Ja, genau. Mach das so als eigene Version, aber ich finde diese Verknüpfung, die du hast, wie bei Plattformen, sehr gut, diese Ansicht.
 * Deswegen verknüpft es da auch mit den Firmenkunden nochmal.“
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 539 – Firmenkunden mit Schnittstelle nur noch unter „Firmenkunden“", () => {
  it("„Plattformen“ zeigt nur Plattformen; der Reiter „Firmenkunden“ zeigt die Karten der Firmenkunden mit Schnittstelle in derselben Ansicht", () => {
    const report = read("../client/src/components/PartnerReport.tsx");
    expect(report).toContain('export default function PartnerReport({ filters, side = "plattform" }: { filters?: ReportFilters; side?: "plattform" | "firma" } = {})');
    expect(report).toContain('const cards = allCards.filter((card) => card.side !== "firma");');
    expect(report).toContain('if (side === "firma") return report.isLoading || report.error || !firmCards.length ? null : <div className="fx-scope pr is-firm-side">');
    expect(report).not.toContain("Diese Käufer zählen als Firmenkunden – ihre Zahlen stehen deshalb nicht oben bei den Plattformen");
    expect(report.match(/<section className="pr-firms/g)).toHaveLength(1); // nur noch im Reiter „Firmenkunden“
    const dashboard = read("../client/src/components/LiveDashboard.tsx");
    expect(dashboard).toContain('<PartnerReport filters={firmReportFilters} side="firma" />');
    expect(dashboard).toContain("const firmReportFilters = useMemo(() => ({ ...reportFilters, customers: firmScope }), [reportFilters, firmScope]);");
  });
});
