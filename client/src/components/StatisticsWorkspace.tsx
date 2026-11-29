import PartnerReport, { type ReportFilters } from "@/components/PartnerReport";

/**
 * Statistik – seit Version 375 nur noch Integrationen: je Partnerkonto, was aus den gelieferten Leads wurde
 * (geliefert, abgelehnt, angenommen – dann die Bewertung des Partners: offen, anerkannt, storniert, ausgezahlt, Provision).
 * Die früheren Reiter Käufer, Lieferanten, Bestellungen und Lieferketten stehen hier nicht mehr; ihre Zahlen liefert das Dashboard
 * (Übersicht) und die jeweilige Seite. Filter: seit v400 aus der gemeinsamen Leiste des Dashboards (Zeitraum, Sparten, „Zeitraum nach“).
 * `embedded`: im Dashboard-Reiter „Plattformen“ (hieß bis v399 „Integrationen“, bis v376 „Statistik“) steht die Überschrift schon darüber.
 * `filters` (v400): Zeitraum, Sparten und „Zeitraum nach“ aus der Leiste des Dashboards – dann ohne eigene Filter.
 */
export default function StatisticsWorkspace({ embedded = false, filters }: { embedded?: boolean; filters?: ReportFilters } = {}) {
  return <>
    {!embedded && <header className="page-intro compact"><div><h1>Plattformen</h1><p>Was aus den gelieferten Leads bei deinen Partnern wurde – geliefert, angenommen, anerkannt, storniert, ausgezahlt.</p></div></header>}
    <PartnerReport filters={filters} />
  </>;
}
