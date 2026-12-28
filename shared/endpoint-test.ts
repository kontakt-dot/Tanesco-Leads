import { isTestAddress, isWattfoxTemplate } from "./wattfox";
import { isAroundhomeTemplate } from "./aroundhome";
import { isEnpalTemplate } from "./enpal"; // v574

/**
 * Leads → „Testlead senden“ (seit v377): die eingeschalteten Schnittstellen der Käufer als Ziele.
 * Die Auswahl kannte vorher nur die Verbindungen aus Einstellungen → Integrationen; eine Schnittstelle, die beim Käufer
 * eingerichtet ist (Benutzer → Käufer → Integration), fehlte dort.
 */

/** Wohin eine Schnittstelle zeigt – für die Auswahl nur der Rechnername, nie Pfad oder Parameter (dort können Schlüssel stehen). */
export function endpointHost(url: string | null | undefined): string {
  try { return new URL(String(url ?? "").trim()).host; } catch { return ""; }
}

export type EndpointTestKind = "wattfox-live" | "wattfox-test" | "aroundhome" | /** v574: keine Testumgebung – nur die Vorschau */ "enpal" | "standard";
/**
 * Was „Test senden“ bei dieser Schnittstelle tut: Wattfox-Vorlage auf der Live-Adresse → nur die Anmeldung wird geprüft, kein Lead geht raus.
 * v451: Aroundhome-Vorlage → nur der Zugang (Projekt-ID) wird geprüft – Aroundhome hat keine Testumgebung.
 */
export function endpointTestKind(endpoint: { url: string | null | undefined; bodyTemplate: string | null | undefined }): EndpointTestKind {
  if (isAroundhomeTemplate(endpoint.bodyTemplate)) return "aroundhome";
  if (isEnpalTemplate(endpoint.bodyTemplate)) return "enpal"; // v574
  if (!isWattfoxTemplate(endpoint.bodyTemplate)) return "standard";
  return isTestAddress(endpoint.url) ? "wattfox-test" : "wattfox-live";
}

export type EndpointTestRow = { id: number; membershipId: number; categoryId: number; url: string | null | undefined; bodyTemplate: string | null | undefined; position: number; buyerName: string | null | undefined; /** Firma des Käufers – steht vor dem Namen, damit man z. B. den Partner erkennt und nicht nur die Ansprechperson */ company?: string | null; memberStatus: string | null | undefined; categoryName: string | null | undefined };
export type EndpointTestTarget = { id: number; membershipId: number; buyerName: string; categoryId: number; categoryName: string; host: string; kind: EndpointTestKind };

/** „Firma (Ansprechperson)“, sonst der Name, sonst „Käufer #…“. */
function buyerLabel(row: Pick<EndpointTestRow, "buyerName" | "company" | "membershipId">): string {
  const name = row.buyerName?.trim() ?? ""; const company = row.company?.trim() ?? "";
  if (company && name && company.toLowerCase() !== name.toLowerCase()) return `${company} (${name})`;
  return company || name || `Käufer #${row.membershipId}`;
}

/** Aufbereitung für die Auswahl: nur Käufer, die nicht deaktiviert sind; sortiert nach Name, Kategorie, Reihenfolge. Ohne Zugangsdaten, ohne die ganze Adresse. */
export function endpointTestTargets(rows: EndpointTestRow[]): EndpointTestTarget[] {
  return rows.filter((row) => row.memberStatus !== "deaktiviert")
    .map((row) => ({ id: row.id, membershipId: row.membershipId, buyerName: buyerLabel(row), categoryId: row.categoryId, categoryName: row.categoryName?.trim() || "ohne Kategorie", host: endpointHost(row.url), kind: endpointTestKind(row), position: row.position }))
    .sort((a, b) => a.buyerName.localeCompare(b.buyerName, "de") || a.categoryName.localeCompare(b.categoryName, "de") || a.position - b.position || a.id - b.id)
    .map(({ position: _position, ...target }) => target);
}

/** Was in der Auswahl steht: „Käufer · Kategorie“ – bei mehreren Schnittstellen desselben Käufers in derselben Kategorie mit dem Ziel dahinter. */
export function endpointTestLabel(target: EndpointTestTarget, all: EndpointTestTarget[]): string {
  const twins = all.filter((item) => item.membershipId === target.membershipId && item.categoryId === target.categoryId).length > 1;
  const system = target.kind === "wattfox-live" ? " – Wattfox live" : target.kind === "wattfox-test" ? " – Wattfox Testumgebung" : target.kind === "aroundhome" ? " – Aroundhome (nur Zugang prüfen)" : target.kind === "enpal" ? " – Enpal (nur Vorschau)" : "";
  return `${target.buyerName} · ${target.categoryName}${system}${twins && target.host ? ` (${target.host})` : ""}`;
}

/** Hinweis unter der Auswahl: was beim Senden passiert. */
export function endpointTestNote(kind: EndpointTestKind): string {
  if (kind === "wattfox-live") return "Diese Schnittstelle zeigt auf das Live-System von Wattfox. Dorthin geht kein erfundener Lead – geprüft wird nur die Anmeldung. Testleads gehen an die Testumgebung: beim Käufer unter „Integration“ umstellen.";
  if (kind === "aroundhome") return "Aroundhome hat keine Testumgebung. Dorthin geht kein erfundener Lead – geprüft wird nur die Projekt-ID, mit einer Anfrage ohne Kunde. Dabei entsteht bei Aroundhome keine Anfrage. Einen echten Testlead (nur nach Absprache mit Aroundhome) schickst du in der Schnittstelle beim Käufer: Endpoint öffnen → „Testlead an Aroundhome“.";
  if (kind === "enpal") return "Enpal hat keine Testumgebung. Dorthin geht kein erfundener Lead – du siehst nur, was gesendet würde (Felder und Werte wie in der Doku von Enpal). Ob alles ankommt, zeigt der erste echte Lead.";
  if (kind === "wattfox-test") return "Testumgebung von Wattfox: Es geht ein erfundener Lead ohne Kundendaten raus. Die drei Testleads je Kategorie sendest du beim Käufer unter „Integration“.";
  return "Es geht ein erfundener Lead ohne Kundendaten an diese Schnittstelle – mit den Feldern ihrer Kategorie.";
}

/**
 * v515: Beispielwert eines Feldes für den Testlead – passend zur Art: Zahl (Größe 175, Gewicht 80, sonst 2), Datum (Geburtsdatum 14.03.1952, sonst in
 * einer Woche), Ja/Nein („Ja“), Auswahl (die erste Möglichkeit, bei Pflegegrad „3“). Bis v514 stand überall „Beispiel <Feld>“ – damit ließen sich Zahlen
 * und Daten beim Käufer nicht prüfen.
 */
export function testFieldValue(field: { fieldKey: string; fieldType?: string | null; label?: string | null; options?: unknown }, now = new Date()): string {
  const options = Array.isArray(field.options) ? (field.options as unknown[]).map((option) => String(option)).filter(Boolean) : [];
  const name = `${field.fieldKey} ${field.label ?? ""}`.toLowerCase();
  const day = (date: Date) => `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${date.getFullYear()}`;
  switch (field.fieldType) {
    case "zahl": return /gr(oe|ö)(ss|ß)e|koerper|körper|height/.test(name) ? "175" : /gewicht|weight|kg\b/.test(name) ? "80" : /fl(ae|ä)che|qm|m2|m²/.test(name) ? "120" : /verbrauch|kwh/.test(name) ? "4500" : "2";
    case "datum": return /geburt|birth/.test(name) ? "14.03.1952" : day(new Date(now.getTime() + 7 * 86_400_000));
    case "ja_nein": return options.find((option) => /^ja$/i.test(option)) ?? "Ja";
    case "auswahl": return /pflegegrad/.test(name) && options.includes("3") ? "3" : options[0] ?? `Beispiel ${field.label || field.fieldKey}`;
    default: return options[0] ?? `Beispiel ${field.label || field.fieldKey}`;
  }
}
