import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BUYER_PULL_DEFAULT_LIMIT, BUYER_PULL_MAX_LIMIT, BUYER_PULL_PATH, BUYER_PULL_RATE, BUYER_PULL_TEST_COUNT } from "../../../shared/buyer-pull";

const Code = ({ children }: { children: string }) => <pre className="mt-2 max-h-80 overflow-auto rounded-md border border-white/10 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap">{children}</pre>;
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="surface-panel operations-panel p-5"><span className="eyebrow">{title}</span><div className="mt-2 text-sm text-slate-300">{children}</div></section>;
const Row = ({ code, text }: { code: string; text: string }) => <div className="grid gap-1 border-b border-white/8 py-2 md:grid-cols-[110px_1fr]"><code className="text-xs text-violet-200">{code}</code><span className="text-xs text-slate-300">{text}</span></div>;

export default function ApiDocsPanel() {
  const base = typeof window !== "undefined" ? window.location.origin : "https://leads.example.de";
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false });
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const selected = categoryId ?? categories.data?.[0]?.id ?? null;
  const fields = trpc.leadops.listCategoryFields.useQuery({ categoryId: selected ?? 0 }, { retry: false, enabled: Boolean(selected) });
  const category = categories.data?.find((item) => item.id === selected);
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); toast.success("Kopiert."); } catch { toast.error("Kopieren nicht möglich."); } };
  const importExample = useMemo(() => `curl -X POST ${base}/api/v1/leads \\
  -H "Authorization: Bearer <DEIN_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "lead_type_id": "${category?.shortcode ?? "PV"}",
    "first_name": "Max",
    "last_name": "Mustermann",
    "email": "max@example.de",
    "phone": "+49 170 1234567",
    "zip_code": "10115",
    "city": "Berlin",
    "country_code": "DE",
    "custom_data": {${(fields.data ?? []).slice(0, 4).map((field) => `\n      "${field.fieldKey}": ${Array.isArray(field.options) && (field.options as unknown[]).length ? `"${String((field.options as unknown[])[0])}"` : field.fieldType === "zahl" ? "120" : '"…"'}`).join(",")}
    }
  }'`, [base, category, fields.data]);
  return <div className="mt-4 grid gap-4">
    <header><span className="eyebrow">API-DOKUMENTATION</span><h2 className="mt-1 text-lg text-slate-100">Lead-Import, Reklamation und Rechnungen per API</h2><p className="mt-1 text-xs text-slate-400">Basis-Adresse: <code className="text-violet-200">{base}</code>. Alle Antworten sind JSON. Zeiten in UTC (ISO 8601).</p></header>
    <Section title="AUTHENTIFIZIERUNG"><p>Jede Anfrage trägt einen Token im Header <code className="text-violet-200">Authorization: Bearer &lt;TOKEN&gt;</code>. Es gibt zwei Arten:</p><Row code="Mandant" text="Mandantenweiter Token (oben auf dieser Seite erzeugen): darf Leads in jede Kategorie importieren; der Lieferant wird über supplierId oder supplierName gesetzt." /><Row code="Persönlich" text="Persönlicher Token eines Benutzers (Kunden → Lieferant → Token): Importe laufen auf dessen Lieferantenprofil, seine Kategorie-/Feld-/Wert-Mappings und PrePing greifen, max. 120 Importe pro Minute. Nur dieser Token darf reklamieren." /><p className="mt-2 text-xs text-slate-400">Ein unbekannter oder zurückgezogener Token liefert 401.</p></Section>
    <Section title="POST /api/v1/leads — LEAD IMPORTIEREN"><p>Legt einen Lead an, löst die Automatisierung aus und liefert bei Echtzeit-Auslieferungen sofort aus. Auch erreichbar unter <code className="text-violet-200">/api/leads</code>.</p>
      <div className="mt-3"><Row code="categoryId" text="Nummer der Lead-Kategorie – oder alternativ lead_type_id (Kürzel oder Name, ggf. über das Kategorie-Mapping des Lieferanten)." /><Row code="first_name" text="Vorname (alias firstName)." /><Row code="last_name" text="Nachname (alias lastName)." /><Row code="email" text="E-Mail-Adresse." /><Row code="phone" text="Telefonnummer; bei aktiver Telefonnummern-Prüfung wird sie geprüft." /><Row code="zip_code" text="Postleitzahl (alias postcode)." /><Row code="city" text="Ort." /><Row code="country_code" text="DE, AT oder CH (alias country; Standard DE)." /><Row code="custom_data" text="Objekt mit den Zusatzfeldern der Kategorie (Schlüssel siehe unten; alias metadata)." /><Row code="supplierId / supplierName" text="Nur bei mandantenweitem Token: Lieferant des Leads." /><Row code="cost" text="Einkaufspreis des Leads (Zahl, optional)." /></div>
      <div className="mt-3 flex items-center gap-2"><span className="text-xs text-slate-400">Feldschlüssel für Kategorie:</span><select className="h-9 rounded-md border border-white/10 bg-slate-900 px-2 text-xs text-slate-100" value={selected ?? ""} onChange={(event) => setCategoryId(Number(event.target.value))}>{(categories.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.shortcode})</option>)}</select></div>
      {fields.data && <div className="mt-2">{fields.data.map((field) => <Row key={field.id} code={field.fieldKey} text={`${field.label} · ${field.fieldType}${field.required ? " · Pflicht" : ""}${Array.isArray(field.options) && (field.options as unknown[]).length ? ` · Werte: ${(field.options as unknown[]).join(", ")}` : ""}`} />)}{!fields.data.length && <p className="text-xs text-slate-500">Diese Kategorie hat keine Zusatzfelder.</p>}</div>}
      <div className="mt-3 flex items-center justify-between"><span className="text-xs text-slate-400">Beispiel</span><Button size="sm" variant="ghost" onClick={() => copy(importExample)}>Kopieren</Button></div><Code>{importExample}</Code>
      <p className="mt-3 text-xs text-slate-400">Antworten:</p><Row code="201" text='{ "id": "API-XXXXXXXX", "status": "neu", "supplierId": 12, "automation": { "executed": 1, "delivered": 1 } }' /><Row code="401" text="Token ungültig." /><Row code="403" text="Persönlicher Token ohne Lieferantenprofil." /><Row code="409" text='{ "error": "duplicated lead", "existingLeadId": "…" } – Vorab abgelehnt (PrePing): Den Kontakt gibt es schon (E-Mail/Telefon).' /><Row code="422" text="Pflichtangabe fehlt, Kategorie unbekannt („Lead type not found“) oder strikt abgelehnter Wert." /><Row code="429" text="Mehr als 120 Importe pro Minute (persönlicher Token)." />
    </Section>
    <Section title="POST /api/reclaim — LEAD REKLAMIEREN"><p>Nur mit dem persönlichen Token des Käufers, an den der Lead ausgeliefert wurde. Prüft Reklamationsfenster, gesperrte Kategorien und ausgeschlossene Gründe des Käufers. Bei „API-Reklamationen automatisch annehmen“ wird sofort genehmigt, erstattet und – wenn der Grund weiterreicht – an den nächsten Stop weitergegeben.</p>
      <div className="mt-3"><Row code="reason" text="Grund-Key: Name des Reklamationsgrunds in Kleinbuchstaben mit Unterstrichen (z. B. dublette, falsche_telefonnummer); Alias duplikat = Dublette." /><Row code="lead_number" text="Interne Lead-Nummer (lead_number aus dem API-Call) – oder" /><Row code="lead_id" text="Öffentliche Lead-ID (z. B. API-1A2B3C4D) – oder" /><Row code="partner_lead_id" text="Referenz aus der Antwort des Käufer-Systems (z. B. Aroundhome-UUID)." /><Row code="comment" text="Freitext (optional)." /></div>
      <Code>{`curl -X POST ${base}/api/reclaim \\
  -H "Authorization: Bearer <PERSOENLICHER_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{ "reason": "duplikat", "lead_number": 4711, "comment": "Kunde bereits bekannt" }'`}</Code>
      <p className="mt-3 text-xs text-slate-400">Antworten:</p><Row code="200" text='{ "reclamation_id": 99, "reinjected": true, "refund_cents": 4800, "status": "approved" | "open" }' /><Row code="403" text="Reklamationsfenster abgelaufen, Kategorie gesperrt, Grund ausgeschlossen oder mandantenweiter Token." /><Row code="404" text="Lead nicht gefunden oder nicht an diesen Käufer ausgeliefert." /><Row code="409" text="Bereits reklamiert oder Lead nicht im Zustand „ausgeliefert“." /><Row code="422" text='Unbekannter Grund – Antwort enthält "valid": [ …gültige Keys… ].' />
    </Section>
    <Section title="POST /api/v1/claims — REKLAMATION (MANDANTENTOKEN)"><p>Für interne Systeme mit mandantenweitem Token: <code className="text-violet-200">{`{ "publicId": "…", "reason": "…" }`}</code>. Die Reklamation entsteht offen zur Prüfung.</p></Section>
    <Section title="GET /api/v1/invoices — RECHNUNGEN"><p>Liefert die festgeschriebenen Rechnungen des Mandanten (Token mit Bereich invoices:read): Nummer, Art (rechnung oder storno), Empfänger, Netto, Steuer, Brutto, bezahlt, offen, Status (offen, teilbezahlt, bezahlt, überfällig, storniert), Rechnungsdatum, Fälligkeit.</p><Code>{`curl ${base}/api/v1/invoices -H "Authorization: Bearer <TOKEN>"`}</Code></Section>
    {/* v487: Abholen per Schnittstelle – der Käufer holt seine Leads selbst ab (Wunsch vom 11.12., Wärmekraft) */}
    <Section title="GET /api/v1/buyer/leads — LEADS ABHOLEN (KÄUFER)"><p>Der Käufer holt seine Leads selbst ab – mit seinem Käufer-Token (Kunden → Käufer → Integration → „Abholen per Schnittstelle“). Dieser Token darf nur abholen und Dubletten melden, nichts einliefern. Geliefert werden die Leads, die an diesen Käufer ausgeliefert wurden – älteste zuerst. Höchstens {BUYER_PULL_RATE} Abrufe je Minute.</p>
      <div className="mt-3"><Row code="after" text="Nummer der letzten abgeholten Auslieferung (next_after der letzten Antwort). Ohne after: von Anfang an." /><Row code="limit" text={`Wie viele Leads höchstens (1–${BUYER_PULL_MAX_LIMIT}, Standard ${BUYER_PULL_DEFAULT_LIMIT}). has_more: true = gleich noch einmal mit next_after abholen.`} /><Row code="test=1" text={`Testmodus (seit v488): ${BUYER_PULL_TEST_COUNT} erfundene Leads mit den Feldern der Lead-Kategorie des Käufers, jeder mit "test": true – nichts wird berechnet oder gespeichert. Nummern 1 bis ${BUYER_PULL_TEST_COUNT}; Lead ${BUYER_PULL_TEST_COUNT} ist schon als Dublette gemeldet.`} /></div>
      <Code>{`curl "${base}${BUYER_PULL_PATH}?after=0&limit=50" \\
  -H "Authorization: Bearer <KAEUFER_TOKEN>"`}</Code>
      <p className="mt-3 text-xs text-slate-400">Antwort (200):</p>
      <Code>{`{ "leads": [ { "delivery_id": 1201, "lead_id": "WK7Q2M9X", "lead_number": 4711, "delivered_at": "2026-12-11T10:15:00.000Z",
  "category": "Wärmepumpe", "price_net": "45.00", "reported": null, "test": false,
  "salutation": "Herr", "first_name": "Max", "last_name": "Mustermann", "email": "max@example.de", "phone": "+491701234567",
  "street": "Musterweg", "house_number": "12", "postal_code": "60311", "city": "Frankfurt am Main", "country_code": "DE",
  "answers": { "gebaeudetyp": "Ein-/Zweifamilienhaus", "projektstart": "In 1 bis 3 Monaten" } } ],
  "next_after": 1201, "has_more": false }`}</Code>
      <div className="mt-2"><Row code="reported" text="null = offen; duplicate = als Dublette zurückgemeldet; reclaimed = reklamiert." /><Row code="test" text="false = echter Lead; true = Testlead aus dem Testmodus (?test=1) – nicht weiterverarbeiten." /><Row code="401" text="Token ungültig oder ohne Bereich buyer:leads." /><Row code="403" text="Mandantenweiter Token – es braucht den Käufer-Token." /><Row code="429" text="Zu viele Abrufe in einer Minute." /></div>
      <p className="mt-2">Nie dabei: Gespräch, Aufnahme, Einwilligung (Opt-in) und Angaben zu Mitarbeitern.</p>
    </Section>
    <Section title="POST /api/v1/buyer/leads/{lead_id}/duplicate — DUBLETTE MELDEN (KÄUFER)"><p>Gleich nach dem Abholen: Kennt der Käufer den Kontakt schon, meldet er den Lead mit demselben Käufer-Token als Dublette (lead_id oder lead_number). Es gelten seine Reklamations-Einstellungen – Fenster, erlaubte Gründe und „Reklamationen per API automatisch anerkennen“. Wie POST /api/reclaim mit dem Grund dublette.</p>
      <Code>{`curl -X POST ${base}${BUYER_PULL_PATH}/WK7Q2M9X/duplicate \\
  -H "Authorization: Bearer <KAEUFER_TOKEN>" \\
  -H "Content-Type: application/json" \\
  -d '{ "comment": "Kontakt seit 02.12. im CRM" }'`}</Code>
      <p className="mt-2">Testmodus: …/1/duplicate?test=1 (Testleads 1 bis {BUYER_PULL_TEST_COUNT}) antwortet wie echt – mit den Reklamations-Einstellungen des Käufers und mit "test": true. Es wird nichts gespeichert; Lead {BUYER_PULL_TEST_COUNT} antwortet mit 409.</p>
      <div className="mt-2"><Row code="200" text='{ "reclamation_id": 99, "reinjected": true, "refund_cents": 4500, "status": "approved" | "open" }' /><Row code="403" text="Reklamationsfenster abgelaufen oder Dublette für diesen Käufer nicht erlaubt." /><Row code="404" text="Lead nicht an diesen Käufer ausgeliefert." /><Row code="409" text="Schon gemeldet." /></div>
    </Section>
    <Section title="AUSGEHEND: WAS DER KÄUFER BEKOMMT"><p>Bei jeder Zuweisung senden wir an die Endpoints des Käufers (Kunden → Käufer → Integration) den Body seiner Vorlage. Ohne Vorlage: <code className="text-violet-200">{`{ "lead_id", "lead_number", "first_name", "last_name", "email", "phone", "postal_code", "city", "country_code", "custom_data": { … } }`}</code>. Zusätzlich an die Webhook-URL des Käufers: das Standardformat mit <code className="text-violet-200">lead</code>, <code className="text-violet-200">fields</code> und <code className="text-violet-200">test: true</code> bei Tests.</p>
      <p className="mt-2">Platzhalter für Vorlagen: <code className="text-violet-200">{`{{lead_id}} {{lead_number}} {{salutation}} {{first_name}} {{last_name}} {{email}} {{phone}} {{street}} {{street_name}} {{house_number}} {{postal_code}} {{city}} {{country_code}} {{lead_type}} {{lead_type_shortcode}} {{date}} {{custom_data.<feld>}}`}</code>, in Rückgabe-Webhooks zusätzlich <code className="text-violet-200">{`{{returned}} {{reclaim_reason}}`}</code>.</p></Section>
    <Section title="PARTNER-RÜCKMELDUNGEN"><Row code="WattFox" text={`Webhook aus dem WattFox-Partnerportal (Integrationen → Webhooks): GET oder POST auf die Adresse für WattFox (Dashboard → Plattformen → Karte von WattFox) mit bestell_id (Order ID), status (Conversion status), provision (Commission amount), zeitpunkt (Timestamp) und grund (Note) – auch sparte und sub_id; die Namen der Verbindung zu Leadfy (order, status, note, amount, ts) und ältere wie lead_id, uuid, code gehen auch. Der Zeitpunkt gilt vom ersten Aufruf an. Der Lead wird über die Bestell-ID (Partner-Referenz) oder unsere Lead-Nummer gefunden; ohne passenden Lead von uns wird nichts gespeichert und nichts gezählt (seit v502, Antwort mit counted: false). Antwort immer 200 (falsche Adresse 404, pausiert 403). Stornos werden über die Zuordnung zu Reklamationen.`} /><Row code="Aroundhome" text="Abgleich über den Export-Link des Kontos; Vorgänge mit Status „storniert“ erzeugen Reklamationen, zugeordnet über die Stornogründe." /><Row code="Cron" text={`POST ${base}/api/scheduled/integration-health mit Header x-cron-secret für die geplante Integrationsprüfung.`} /></Section>
  </div>;
}
