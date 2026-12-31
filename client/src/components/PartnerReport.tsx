import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { BadgeCheck, Cable, CalendarRange, Check, ChevronDown, Clock, Inbox, Info, KeyRound, PackagePlus, Pencil, Plus, RefreshCw, Search, Send, Wallet, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { toast } from "sonner";
import CategoryMultiSelect from "./CategoryMultiSelect";
import type { CustomerScope } from "../../../shared/customer-scope";
import { byCategoryOrder, categoryNameRanker, categoryRanker } from "../../../shared/category-order"; // v536
import { WattfoxConnect, WattfoxFold } from "./WattfoxConnect";
import { WattfoxPayout } from "./WattfoxPayout"; // v586
import { PartnerWeekly } from "./PartnerWeekly"; // v541
import { AvatarContent, useBuyerAvatar } from "./AvatarUpload";
import { PARTNER_BRAND, useImageColor } from "@/lib/image-color";
import { CONTACT_FILTERS, CONTACT_STATUS, MAX_QUOTAS, QUICK_RANGES, QUOTA_PERIODS, REPORT_BASES, activeQuickRange, berlinDay, euro, isDay, providerName, quickRange, quotaPeriod, quotaSentence, share, type ContactFilter, type ContactStatus, type QuotaPeriod, type QuotaRule, type ReportBasis, type ReportCard, type ReportCounts, type ReportQuota } from "../../../shared/partner-report";

/**
 * Statistik „Integrationen“: je Partnerkonto, was aus den gelieferten Leads wurde – geliefert, abgelehnt, angenommen, dann die Bewertung
 * des Partners (offen, anerkannt, storniert, ausgezahlt) mit Provision. Alle Filter stehen in der Adresse; jede Ansicht lässt sich verlinken.
 * Seit v378: „Abgelehnt“ heißt „PrePing abgelehnt“ (seit v396 „Vorab abgelehnt“) (der Partner hatte den Kontakt schon), und je Konto lässt sich ein Kontingent eintragen
 * (je Woche, Tag oder Monat) – die Karte zeigt dann, wie viele Leads noch nachzuschieben sind.
 * Seit v383: Jeder Käufer mit Schnittstelle hat von selbst eine Karte – auch ohne Partnerkonto. Fehlt die Rückmeldung des Partners,
 * steht das im Kopf der Karte mit dem Weg zum Käufer, bei dem man sie einrichtet.
 * Seit v402: WattFox wird direkt auf seiner Karte verbunden (Adresse mit Feldern, Schritte im WattFox-Portal, letzte Rückmeldungen).
 * Seit v406 „kinderleicht“: überall dieselben Wörter – Gesendet, Vorab abgelehnt, Angenommen (seit v481: Nicht genommen, Ausgeliefert), Offen, Anerkannt, Storniert, Ausgezahlt, Provision –
 * und jede Zahl mit einem Satz, der sagt, wer gemeint ist („hatte WattFox schon“, „dafür zahlt WattFox“). Oben steht, welche Partner und
 * welcher Zeitraum gemeint sind (vorher eine Kachel „Plattformen 1“). Die Karte hat zwei Blöcke: „Was wir an … geschickt haben“ und
 * „Was … daraus gemacht hat“ (Anteile von den angenommenen – zusammen mit „ohne Rückmeldung“ 100 %).
 * Seit v481 (Frage vom 10.12.: „Vergleich das mal – stimmt das? … Aroundhome stimmt nicht, korrigier das“) zählen die Karten wie das Dashboard (aus den
 * Auslieferungen, je Versuch) und benutzen seine Wörter: Gesendet, Nicht genommen (Dublette und Abgelehnt getrennt), Ausgeliefert. Ging ein Lead über die
 * Schnittstelle, steht aber in keiner Auslieferung (zum Beispiel nach dem Löschen einer Auslieferung), sagt das ein Hinweis auf der Karte – er zählt nicht.
 */
// v498: Farben der Plattformen aus ihren Logos – zuerst die Farbe des Profilbilds (wie unter „Kunden“), sonst PARTNER_BRAND (aus dem Netz)
const BRAND: Record<string, string> = PARTNER_BRAND;
/** Der Reiter „Integration“ beim Käufer – dort wird seit v383 alles eingerichtet, auch die Rückmeldung. */
export const buyerIntegrationUrl = (membershipId: number) => `/?page=Kunden&member=${membershipId}&tab=tools`;
const count = (value: number) => value.toLocaleString("de-DE");
const longDay = (day: string) => { const [y, m, d] = day.split("-"); return `${d}.${m}.${y}`; };
const stamp = (value: string) => new Date(value).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
function ago(value: Date | string | null): string {
  if (!value) return "noch nie"; const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `vor ${seconds} Sek.`; const minutes = Math.round(seconds / 60); if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.round(minutes / 60); if (hours < 48) return `vor ${hours} Std.`; return `vor ${Math.round(hours / 24)} Tagen`;
}
type Query = { from: string; to: string; basis: ReportBasis; categoryId: number | null; /** v400: mehrere Sparten aus der Leiste des Dashboards */ categoryIds?: number[] | null; /** v445: Lieferanten-Filter des Dashboards */ suppliers?: string[] | null };
/** v400: Filter aus der Leiste des Dashboards (dieselbe für Übersicht und Plattformen) – Tage in deutscher Zeit (JJJJ-MM-TT). */
export type ReportFilters = { from: string; to: string; basis: ReportBasis; categoryIds: number[] | null; /** v432: Kunden-Filter des Dashboards – nur die Karten dieser Kunden */ customers?: CustomerScope | null; /** v445: Lieferanten-Filter des Dashboards – nur Leads dieser Lieferanten */ suppliers?: string[] | null };
function readQuery(): Partial<Query> {
  const params = new URLSearchParams(window.location.search); const basis = params.get("basis") as ReportBasis | null; const leadType = Number(params.get("leadType"));
  return { from: isDay(params.get("from")) ? params.get("from")! : undefined, to: isDay(params.get("to")) ? params.get("to")! : undefined, basis: REPORT_BASES.some((item) => item.key === basis) ? basis! : undefined, categoryId: Number.isInteger(leadType) && leadType > 0 ? leadType : undefined };
}
function writeQuery(query: Query, isDefault: boolean) {
  try { const url = new URL(window.location.href); const set = (key: string, value: string | null) => { if (value) url.searchParams.set(key, value); else url.searchParams.delete(key); };
    set("from", isDefault ? null : query.from); set("to", isDefault ? null : query.to); set("basis", query.basis === "delivery" ? null : query.basis); set("leadType", query.categoryId ? String(query.categoryId) : null);
    window.history.replaceState(window.history.state, "", url.toString()); } catch { /* ignorieren */ }
}

/** v481: was nicht genommen wurde, in Worten – nur die Teile, die es gibt („3 Dubletten (hatte Aroundhome schon) · 2 abgelehnt“) */
export const notTakenText = (duplicates: number, refused: number, who?: string) => [duplicates ? `${count(duplicates)} ${duplicates === 1 ? "Dublette" : "Dubletten"}${who ? ` (hatte ${who} schon)` : ""}` : "", refused ? `${count(refused)} abgelehnt` : ""].filter(Boolean).join(" · ");
function Tile({ label, value, tone, children, onOpen, openLabel }: { label: string; value: string; tone?: "good" | "bad" | "calm"; children?: ReactNode; /** v559: Kachel anklicken → die Leads dahinter */ onOpen?: () => void; openLabel?: string }) {
  if (onOpen) return <button type="button" className={`pr-tile is-open ${tone ? `is-${tone}` : ""}`} onClick={onOpen} title={openLabel}><span>{label}</span><strong>{value}</strong>{children && <small>{children}</small>}<em className="pr-tile-open">Leads ansehen</em></button>;
  return <div className={`pr-tile ${tone ? `is-${tone}` : ""}`}><span>{label}</span><strong>{value}</strong>{children && <small>{children}</small>}</div>;
}
/** Der Weg der gesendeten Leads als ein Balken: nicht genommen · ohne Rückmeldung · offen · storniert · anerkannt. Meldet der Partner nichts zurück, heißt der Rest schlicht „ausgeliefert“ (bis v480 „vorab abgelehnt“ und „angenommen“). */
function Flow({ counts, rated }: { counts: ReportCounts; rated: boolean }) {
  const parts = [{ key: "rejected", label: "nicht genommen", value: counts.rejected }, { key: "silent", label: rated ? "ohne Rückmeldung" : "ausgeliefert", value: counts.silent + counts.pending }, { key: "open", label: "offen", value: counts.open }, { key: "cancelled", label: "storniert", value: counts.cancelled }, { key: "confirmed", label: "validiert", value: counts.confirmed }].filter((part) => part.value > 0);
  if (!counts.delivered) return null;
  return <div className="pr-flow" role="img" aria-label={`Von ${count(counts.delivered)} gesendeten Leads: ${parts.map((part) => `${count(part.value)} ${part.label}`).join(", ")}`}>
    <div className="pr-flow-bar">{parts.map((part) => <i key={part.key} className={`is-${part.key}`} style={{ flexGrow: part.value }} title={`${count(part.value)} ${part.label} · ${share(part.value, counts.delivered)}`} />)}</div>
    <ul>{parts.map((part) => <li key={part.key}><i className={`is-${part.key}`} aria-hidden="true" /><b>{count(part.value)}</b> {part.label}</li>)}</ul>
  </div>;
}
function Fold({ title, counter, children, onOpen, foldRef }: { title: string; counter: number; children: ReactNode; onOpen?: () => void; /** v559 */ foldRef?: Ref<HTMLDetailsElement> }) {
  return <details ref={foldRef} className="pr-fold" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open) onOpen?.(); }}><summary><ChevronDown aria-hidden="true" /><span>{title}</span><em>{count(counter)}</em></summary><div className="pr-fold-body">{children}</div></details>;
}

/** Gesendete Leads eines Kontos (bis v405 „Kontakte“) – erst beim Aufklappen geladen; Filter nach Stand und Suche laufen über alle Zeilen, „Mehr anzeigen“ lädt nach. */
function Contacts({ accountId, query, initialStatus }: { accountId: number; query: Query; /** v559: z. B. „Nur validiert“ – aus der Kachel „Validiert“ */ initialStatus?: ContactFilter }) {
  const [status, setStatus] = useState<ContactFilter>(initialStatus ?? "all"); const [typed, setTyped] = useState(""); const [search, setSearch] = useState(""); const [limit, setLimit] = useState(50);
  useEffect(() => { const timer = window.setTimeout(() => { setSearch(typed.trim()); setLimit(50); }, 300); return () => window.clearTimeout(timer); }, [typed]);
  const list = trpc.leadops.partnerContacts.useQuery({ accountId, from: query.from, to: query.to, basis: query.basis, categoryId: query.categoryId, categoryIds: query.categoryIds ?? undefined, suppliers: query.suppliers ?? undefined, status, search: search || undefined, offset: 0, limit }, { retry: false, placeholderData: (previous) => previous });
  const rows = list.data?.rows ?? []; const total = list.data?.total ?? 0;
  return <div className="pr-contacts">
    <div className="pr-contacts-tools"><select aria-label="Stand" className="filter-select" value={status} onChange={(event) => { setStatus(event.target.value as ContactFilter); setLimit(50); }}>{CONTACT_FILTERS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
      <label className="pr-search"><Search aria-hidden="true" /><input aria-label="Gesendete Leads durchsuchen" placeholder="Name, Ort oder Lead-Nummer" value={typed} onChange={(event) => setTyped(event.target.value)} />{typed && <button type="button" aria-label="Suche leeren" onClick={() => setTyped("")}><X /></button>}</label>
      <span className="pr-contacts-count" aria-live="polite">{list.data ? `${count(total)} ${total === 1 ? "Lead" : "Leads"}` : ""}</span></div>
    {list.isLoading ? <p className="pr-note">Leads werden geladen …</p> : list.error ? <p className="pr-note is-bad">{list.error.message}</p> : !rows.length ? <p className="pr-note">Kein Lead passt zu dieser Auswahl.</p> :
      <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Lead</th><th>Ort</th><th>Kategorie</th><th>Käufer</th><th>Gesendet am</th><th>Stand</th><th>Stornogrund</th><th className="num">Provision</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key}><td><a href={`/?page=Leads&lead=${encodeURIComponent(row.publicId)}`}><b>{row.name}</b><small>{row.publicId}</small></a></td><td>{row.city ?? "—"}</td><td>{row.categoryName ?? "—"}</td><td>{row.buyerName}</td><td>{stamp(row.deliveredAt)}</td><td><span className={`pr-status is-${CONTACT_STATUS[row.status].tone}`}>{CONTACT_STATUS[row.status].label}</span></td><td>{row.cancelReason ?? "—"}</td><td className="num">{row.commission !== null ? euro(row.commission) : "—"}</td></tr>)}</tbody></table></div>}
    {rows.length < total && <div className="pr-more"><Button variant="outline" size="sm" disabled={list.isFetching} onClick={() => setLimit(limit + 100)}>{list.isFetching ? "Lädt …" : `Mehr anzeigen (${count(Math.min(100, total - rows.length))} weitere)`}</Button><small>{count(rows.length)} von {count(total)} angezeigt</small></div>}
  </div>;
}

/**
 * Kontingente eines Kontos (seit v378; seit v407 mehrere, jedes mit eigenen Sparten): „30 Leads je Woche – Photovoltaik“. Gezählt wird der laufende
 * Zeitraum – unabhängig vom Zeitraum und von den Sparten oben auf der Seite. Auf ein Kontingent zählt nur, was der Partner aus seinen Sparten
 * angenommen hat; was er beim Senden ablehnt („Vorab abgelehnt“), muss nachgeschoben werden. Leere Sparten = alle Sparten.
 */
type Sparte = { id: number; name: string; color?: string | null; emoji?: string | null; shortcode?: string | null };
/** „alle Sparten“ – oder die Namen der Sparten des Kontingents */
const quotaSparten = (ids: number[] | null | undefined, categories: Sparte[]): string => {
  if (!ids?.length) return "alle Kategorien";
  const names = ids.map((id) => categories.find((category) => category.id === id)?.name).filter((name): name is string => Boolean(name));
  return names.length === ids.length ? names.join(", ") : `${count(ids.length)} ${ids.length === 1 ? "Kategorie" : "Kategorien"}`;
};
function QuotaForm({ rule, categories, who, busy, onSave, onCancel, onRemove }: { rule: QuotaRule | null; categories: Sparte[]; who: string; busy: boolean; onSave: (rule: QuotaRule) => void; onCancel: () => void; onRemove?: () => void }) {
  const [amount, setAmount] = useState(rule ? String(rule.amount) : ""); const [period, setPeriod] = useState<QuotaPeriod>(rule?.period ?? "week"); const [cats, setCats] = useState<number[]>(rule?.categoryIds ?? []);
  const wanted = Math.floor(Number(amount.replace(/\./g, "").replace(",", ".")) || 0);
  return <form className="pr-quota is-edit" aria-label={rule ? "Kontingent ändern" : "Kontingent eintragen"} onSubmit={(event) => { event.preventDefault(); if (wanted > 0) onSave({ amount: wanted, period, categoryIds: cats.length ? cats : null }); }}>
    <div className="pr-quota-form">
      <label>Bestellte Leads<input className="pr-quota-input" inputMode="numeric" autoFocus aria-label="Bestellte Leads" placeholder="z. B. 900" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))} /></label>
      <label>Zeitraum<select className="filter-select" aria-label="Zeitraum des Kontingents" value={period} onChange={(event) => setPeriod(event.target.value as QuotaPeriod)}>{QUOTA_PERIODS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
      {/* v407: für welche Sparten – leer = alle Sparten */}
      <div className="pr-quota-cats"><span>Kategorien</span><CategoryMultiSelect categories={categories} value={cats} onChange={setCats} label="Kategorien des Kontingents" allLabel="Alle Kategorien" /></div>
      <Button type="submit" className="flux-button" disabled={wanted <= 0 || busy}>{busy ? "Speichert …" : "Speichern"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel}>Abbrechen</Button>
      {onRemove && <button type="button" className="pr-quota-remove" disabled={busy} onClick={onRemove}>Kontingent entfernen</button>}
    </div>
    <p className="pr-quota-help">So viele Leads soll {who} {quotaPeriod(period).each} annehmen – {cats.length ? `nur aus ${quotaSparten(cats, categories)}` : "aus allen Kategorien"}. Gezählt wird nur, was bei {who} angekommen ist (ausgeliefert) – was {who} beim Senden nicht nimmt (Dublette oder abgelehnt), zählt nicht mit.</p>
    {/* v550: Das Kontingent steuert die Auslieferung */}
    <p className="pr-quota-help">Mehr geht nicht raus: Ist das Kontingent voll, warten weitere Leads. Nachgeliefert wird nach dem Plan der Auslieferung („Nachliefern“, voreingestellt Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags) – soweit Platz ist. Steuern unter API Controlling → „Nachlieferung“. Die Leadmenge in der Auslieferung zählt für diese Kategorien dann nicht mehr.</p>
  </form>;
}
/** v482: „16.11. – 22.11.2026“ – das Jahr steht nur einmal, wenn beide Tage im selben Jahr liegen */
const daySpan = (from: string, to: string) => from === to ? longDay(from) : from.slice(0, 4) === to.slice(0, 4) ? `${from.slice(8, 10)}.${from.slice(5, 7)}. – ${longDay(to)}` : `${longDay(from)} – ${longDay(to)}`;
/**
 * v482: Kontingent kompakt (Wunsch vom 10.12.: „mach das mit dem Kontingent kleiner – bei der Plattform-Ansicht“). Statt eines großen Blocks
 * (große Zahl, vier Spalten, Balken, Satz) zwei schmale Zeilen: oben Zeitraum, Menge, Sparten und „ändern“; darunter was noch nachzuschieben ist
 * (mit dem Tempo bis zum Ende des Zeitraums), der Balken und die Zahlen – ausgeliefert von bestellt, gesendet, nicht genommen. Der ganze Satz
 * (`quotaSentence`) steht beim Drüberfahren über „noch nachschieben“. Gezählt wird wie bisher.
 * v512 (Bild vom 14.12., 21:18: „das Ausgeliefert 20 von 100 muss besser erkennbar sein, mehr ins Auge fallen – bei allen Plattformen“): „Ausgeliefert … von …“
 * steht jetzt vorn und groß, mit dem Anteil als Kapsel; daneben der Balken. In den Zahlen dahinter bleiben „Gesendet“ und „Nicht genommen“.
 * v512 (21:20: „dieses 52 am Tag bis Sonntag verwirrt mich – mach das raus“): kein Tempo mehr – weder hinter „noch nachschieben“ noch im Satz beim Drüberfahren.
 */
function QuotaBox({ quota, categories, who, onEdit }: { quota: ReportQuota; categories: Sparte[]; who: string; onEdit: () => void }) {
  const word = quotaPeriod(quota.period); const reached = Math.min(100, Math.round((quota.accepted / quota.amount) * 100)); const sparten = quotaSparten(quota.categoryIds, categories);
  const notCounted = quota.rejected === 1 ? "zählt nicht" : "zählen nicht";
  // v524 (Wunsch vom 17.12., 15:25: „mach die Zahlen hier alle gleich groß“): auch die Zahlen in der Klammer – jede Zahl für sich, so groß wie die anderen
  const why: Array<[number, string]> = quota.rejected && quota.duplicates !== undefined ? ([[quota.duplicates, quota.duplicates === 1 ? "Dublette" : "Dubletten"], [quota.rejected - quota.duplicates, "abgelehnt"]] as Array<[number, string]>).filter(([amount]) => amount > 0) : [];
  const sentence = `${quotaSentence(quota, who)}${quota.pending ? ` ${count(quota.pending)} ${quota.pending === 1 ? "Lead ist" : "Leads sind"} noch ohne Ergebnis.` : ""}`;
  return <section className={`pr-quota ${quota.open ? "is-open" : "is-done"}`} aria-label={`Kontingent ${word.now} – ${sparten}`}>
    <header className="pr-quota-head"><h4>Kontingent {word.now}{" "}<span>{daySpan(quota.from, quota.to)} · {count(quota.amount)} Leads {word.label}</span></h4><span className={`pr-quota-sparten ${quota.categoryIds?.length ? "is-set" : ""}`} title="Für diese Kategorien gilt das Kontingent">{quota.categoryIds?.length ? sparten : "Alle Kategorien"}</span><button type="button" className="pr-quota-edit" onClick={onEdit}><Pencil aria-hidden="true" /> ändern</button></header>
    <div className="pr-quota-body">
      <p className={`pr-quota-delivered${quota.accepted ? " is-accepted" : ""}`} title={`${count(quota.accepted)} von ${count(quota.amount)} bestellten Leads sind bei ${who} angekommen (${reached} %).`}><span>Ausgeliefert</span>{" "}<strong>{count(quota.accepted)}</strong>{" "}<span className="pr-quota-of">von {count(quota.amount)}</span>{" "}<b className="pr-quota-rate">{reached} %</b></p>
      <div className="pr-quota-bar" role="img" aria-label={`${count(quota.accepted)} von ${count(quota.amount)} ausgeliefert`}><i style={{ width: `${Math.max(quota.accepted ? 2 : 0, reached)}%` }} /></div>
      <p className="pr-quota-main" title={sentence}>{quota.open ? <><strong>{count(quota.open)}</strong><span>noch nachschieben</span></> : <><strong><Check aria-hidden="true" /></strong><span>Kontingent erfüllt</span>{quota.over ? <small>{count(quota.over)} mehr als bestellt</small> : null}</>}</p>
      {/* v550: Leads, die auf dieses Kontingent warten – sie gehen von selbst raus */}
      {quota.waiting ? <p className="pr-quota-waiting" role="status" title={`Diese Leads gehen nicht über das Kontingent hinaus an ${who}. Die Software liefert sie nach dem Plan der Auslieferung nach („Nachliefern“, voreingestellt Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr, nie montags) – soweit Platz ist. Steuern unter „API Controlling“ → „Nachlieferung“.`}><Clock aria-hidden="true" /><strong>{count(quota.waiting)}</strong><span>{quota.waiting === 1 ? "Lead wartet" : "Leads warten"} – nachliefern nach Plan (Di–Do ab 8 Uhr)</span></p> : null}
      <dl className="pr-quota-steps">
        <div><dt>Gesendet</dt><dd>{count(quota.sent)}</dd></div>
        <div className={quota.rejected ? "is-rejected" : ""}><dt title={`${who} hat diese Leads beim Senden nicht genommen – als Dublette (hatte ${who} schon) oder abgelehnt (anderer Grund). Sie zählen nicht aufs Kontingent.`}>Nicht genommen</dt><dd>{count(quota.rejected)}</dd>{quota.rejected ? <small>({why.map(([amount, word], index) => <span key={word}>{index ? " · " : ""}<b>{count(amount)}</b> {word}</span>)}{why.length ? " – " : ""}{notCounted})</small> : null}</div>
        {quota.pending ? <div><dt>Ohne Ergebnis</dt><dd>{count(quota.pending)}</dd></div> : null}
      </dl>
    </div>
  </section>;
}
function Quotas({ card, categories, who }: { card: ReportCard; categories: Sparte[]; who: string }) {
  return <QuotaEditor accountId={card.account.id} quotas={card.quotas ?? (card.quota ? [card.quota] : [])} categories={categories} who={who} />;
}
/**
 * v528 (Wunsch vom 21.12., 15:47: „Ich will, dass man bei Firmenkunden auch Wochenkontingente einstellen kann“): die Kontingente einer Karte – auch für
 * Firmenkunden unter „Firmenkunden“ und für „eintragen“ in der Tabelle „Lead-Auslieferung“. Eine negative Nummer ist der Käufer ohne Konto: Beim ersten
 * Speichern legt der Server ein Konto „api“ an. `startNew`: ohne Kontingent gleich das Formular.
 */
export type QuotaSparte = Sparte;
export function QuotaEditor({ accountId, quotas, categories, who, startNew = false }: { accountId: number; quotas: ReportQuota[]; categories: Sparte[]; who: string; startNew?: boolean }) {
  const utils = trpc.useUtils();
  const rules: QuotaRule[] = quotas.map((quota) => ({ amount: quota.amount, period: quota.period, categoryIds: quota.categoryIds ?? null }));
  const [editing, setEditing] = useState<number | "new" | null>(startNew && !quotas.length ? "new" : null);
  const save = trpc.leadops.setPartnerQuota.useMutation({ onSuccess: () => { setEditing(null); void utils.leadops.partnerReport.invalidate(); void utils.leadops.dashboardQuotas.invalidate(); void utils.leadops.firmQuotas.invalidate(); }, onError: (error) => toast.error(error.message) });
  const store = (next: QuotaRule[], message: string) => save.mutate({ accountId, quotas: next }, { onSuccess: () => toast.success(message) });
  const saved = (rule: QuotaRule) => `Kontingent gespeichert: ${count(rule.amount)} Leads ${quotaPeriod(rule.period).label}${rule.categoryIds?.length ? ` – ${quotaSparten(rule.categoryIds, categories)}` : ""}.`;
  const form = (at: number | "new") => <QuotaForm key={`form-${at}`} rule={at === "new" ? null : rules[at]} categories={categories} who={who} busy={save.isPending} onCancel={() => setEditing(null)}
    onSave={(rule) => store(at === "new" ? [...rules, rule] : rules.map((item, index) => (index === at ? rule : item)), saved(rule))}
    onRemove={at === "new" ? undefined : () => store(rules.filter((_, index) => index !== at), "Kontingent entfernt.")} />;
  if (!quotas.length) return editing === "new" ? form("new") : <div className="pr-quota is-empty"><PackagePlus aria-hidden="true" /><span title={`Trag ein, wie viele Leads ${who} je Woche, Tag oder Monat bestellt hat – für alle Kategorien oder je Kategorie.`}><b>Noch kein Kontingent.</b> Trag ein, wie viele Leads {who} bestellt hat – dann steht hier, wie viele du noch nachschieben musst.</span><Button variant="outline" size="sm" onClick={() => setEditing("new")}>Kontingent eintragen</Button></div>;
  return <div className="pr-quotas">
    {quotas.map((quota, index) => (editing === index ? form(index) : <QuotaBox key={`${index}-${quota.period}-${(quota.categoryIds ?? []).join(",")}`} quota={quota} categories={categories} who={who} onEdit={() => setEditing(index)} />))}
    {editing === "new" ? form("new") : rules.length < MAX_QUOTAS && <button type="button" className="pr-quota-add" title="Zum Beispiel für eine andere Kategorie" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> Weiteres Kontingent</button>}
  </div>;
}

function PartnerCard({ card, query, onSync, syncing, categories }: { card: ReportCard; query: Query; onSync: () => void; syncing: boolean; /** v407: für die Sparten der Kontingente */ categories: Sparte[] }) {
  const categoryName = useMemo(() => categoryNameRanker(categories), [categories]); // v536: Kategorien der Karte in der festen Reihenfolge
  const { account, counts: c } = card; const [contactsOpen, setContactsOpen] = useState(false);
  // v559 (Wunsch vom 26.12., 16:17: „ich will, dass man die anerkannten auch anklicken kann, sodass man sieht, welche Leads ausbezahlt werden“): die Kachel
  // „Validiert“ öffnet „Gesendete Leads“ mit dem Filter „Nur validiert“
  const contactsFold = useRef<HTMLDetailsElement>(null); const [contactsPreset, setContactsPreset] = useState<{ status: ContactFilter; at: number } | null>(null);
  const openValidated = () => { setContactsPreset({ status: "validated", at: Date.now() }); setContactsOpen(true); const fold = contactsFold.current; if (fold) { fold.open = true; window.setTimeout(() => fold.scrollIntoView({ behavior: "smooth", block: "start" }), 50); } };
  const own = account.provider === "api"; const partner = providerName(account.provider);
  // Der Partner könnte zurückmelden, aber es ist noch nichts eingerichtet (kein Zugang, keine Adresse) – oder es gibt nur die Schnittstelle des Käufers
  const missing = account.mode !== "none" && !account.hasAccess;
  const rated = account.mode !== "none" && (c.rated > 0 || (account.mode === "pull" && account.hasAccess));
  const buyerUrl = account.membershipId ? buyerIntegrationUrl(account.membershipId) : null;
  // v402: WattFox verbinden – solange nichts angekommen ist, steht die Anleitung oben auf der Karte, danach als Bereich zum Aufklappen
  const wattfox = account.provider === "wattfox";
  const connection = trpc.leadops.wattfoxConnection.useQuery({ accountId: account.id }, { enabled: wattfox, retry: false, refetchInterval: 60_000 });
  const live = wattfox && ((connection.data?.total ?? 0) > 0 || Boolean(connection.data?.calledAt)); // v502: WattFox hat schon gemeldet – auch wenn nur zu Bestellungen ohne Lead von uns (die zählen nicht)
  const who = own ? account.buyerName ?? "den Käufer" : partner; // v406: in jedem Satz steht, wer gemeint ist
  // v498 (Wunsch vom 13.12.: „das farbliche Design anhand der Logos anpassen … und auch die Logos rein bei den Profilbildern“): Logo = Profilbild des Käufers
  // (wie unter „Kunden“, über das Konto oder den Namen), Farbe der Karte = Farbe dieses Logos; ohne Bild die Farbe der Plattform aus dem Netz
  const avatarOf = useBuyerAvatar(); const picture = own ? null : avatarOf(account.buyerUserId, account.buyerName ?? partner, true) ?? avatarOf(null, partner, true); const pictureColor = useImageColor(picture);
  const brand = pictureColor ?? BRAND[account.provider] ?? null;
  return <article className={`pr-card ${account.virtual ? "is-own" : ""}${brand ? " has-brand" : ""}`} style={{ "--brand": brand ?? "var(--lt-accent-strong)" } as CSSProperties} aria-label={card.title} data-brand={brand ?? undefined}>
    <header className="pr-card-head"><span className={`pr-mark${picture ? " has-picture" : ""}`} aria-hidden="true">{own ? <Cable /> : <AvatarContent avatarUrl={picture} initials={partner.slice(0, 2)} />}</span><div><h3>{card.title}</h3><p>{own ? "Käufer mit eigener Schnittstelle" : account.buyerName ? `Käufer: ${account.buyerName}` : "Noch keinem Käufer zugeordnet"}</p></div>
      {account.mode === "pull" && account.hasAccess ? <div className="pr-sync"><span title={account.lastSyncNote ?? undefined}>zuletzt aktualisiert {ago(account.lastSyncAt)}</span><Button variant="outline" size="sm" disabled={syncing} onClick={onSync}><RefreshCw className={syncing ? "animate-spin" : ""} /> {syncing ? "Wird abgeglichen …" : "Aktualisieren"}</Button></div>
        : account.mode === "push" && account.hasAccess ? <div className="pr-sync is-info" title={account.lastSyncNote ?? undefined}><Info aria-hidden="true" /><span>{account.lastSyncAt ? <>{partner} meldet jede Änderung selbst – zuletzt {ago(account.lastSyncAt)}</> : <>{partner} hat noch nichts gemeldet.{wattfox ? " Die Schritte stehen hier auf der Karte." : ""}</>}</span></div>
        : missing ? <div className="pr-sync is-info is-todo"><KeyRound aria-hidden="true" /><span>Die Rückmeldung von {partner} ist noch nicht eingerichtet – Stornos und Provisionen fehlen deshalb. {wattfox ? "Gleich hier auf der Karte verbinden." : buyerUrl ? <a href={buyerUrl}>Beim Käufer einrichten</a> : <a href="/?page=Einstellungen&setting=Integrationen">Unter Einstellungen → Integrationen ansehen</a>}</span></div>
        : own ? <div className="pr-sync is-info"><Info aria-hidden="true" /><span>Dieser Käufer meldet nichts zurück. Die Karte zeigt, was gesendet, nicht genommen und ausgeliefert wurde.{buyerUrl && <> <a href={buyerUrl}>Käufer öffnen</a></>}</span></div>
        : <div className="pr-sync is-info"><KeyRound aria-hidden="true" /><span>Von {partner} kommt noch keine Rückmeldung – die Anbindung folgt. {buyerUrl ? <a href={buyerUrl}>Käufer öffnen</a> : <a href="/?page=Einstellungen&setting=Integrationen">Unter Einstellungen → Integrationen ansehen</a>}</span></div>}</header>
    {wattfox && !live && (connection.data ? <WattfoxConnect card={card} connection={connection.data} /> : connection.error ? <p className="pr-note is-bad">{connection.error.message}</p> : null)}
    <Quotas card={card} categories={categories} who={who} />
    {/* v541: Wochenstand aus dem Meeting mit WattFox – CPL, Umsatz (von Hand) und die Dublettenquote (automatisch); v543: auch bei Aroundhome, bei WattFox mit dem Zeitraum des Umsatzes */}
    {(wattfox || account.provider === "aroundhome") && account.id > 0 && !account.virtual && <PartnerWeekly accountId={account.id} who={who} revenuePeriod={wattfox} />}
    <Flow counts={c} rated={rated} />
    {/* v406: kinderleicht – zwei Schritte in Worten: was wir geschickt haben, was der Partner daraus gemacht hat; jede Zahl mit einem Satz */}
    <section className="pr-block" aria-label="Gesendet"><h4>Was wir an {who} geschickt haben</h4><div className={`pr-tiles ${rated ? "" : "is-three"}`}>
      <Tile label="Gesendet" value={count(c.delivered)}>{c.pending ? `${count(c.pending)} noch ohne Antwort` : `Leads an ${who}`}</Tile>
      {/* v481: wie im Dashboard – „hatte … schon“ stimmt nur für Dubletten; eine andere Absage heißt „abgelehnt“ (bis v480 stand für jede Absage „hatte … schon“) */}
      <Tile label="Nicht genommen" value={count(c.rejected)} tone="calm">{share(c.rejected, c.delivered)} · {c.rejected ? notTakenText(c.duplicates, c.rejected - c.duplicates, who) : `${who} hat alle genommen`}</Tile>
      <Tile label="Ausgeliefert" value={count(c.accepted)}>{share(c.accepted, c.delivered)} · bei {who} angekommen</Tile>
      {/* Die Gesamtquote (anerkannt von gesendet) gibt es nur, wenn der Partner zurückmeldet */}
      {rated && <Tile label="Gesamtquote" value={share(c.confirmed, c.delivered)} tone="good">{count(c.confirmed)} von {count(c.delivered)} gesendeten validiert{c.open ? ` · ${count(c.open)} noch offen` : ""}</Tile>}
    </div></section>
    {rated && <section className="pr-block" aria-label="Ergebnis beim Partner"><h4>Was {who} daraus gemacht hat <span>Anteile von {count(c.accepted)} ausgelieferten{c.silent ? ` · ${count(c.silent)} noch ohne Rückmeldung` : ""}</span></h4><div className="pr-tiles">
      <Tile label="Offen" value={count(c.open)}>{share(c.open, c.accepted)} · {who} entscheidet noch</Tile>
      <Tile label="Validiert" value={count(c.confirmed)} tone="good" onOpen={c.confirmed > 0 && c.delivered > 0 ? openValidated : undefined} openLabel={`Welche Leads hat ${partner} validiert? – öffnet „Gesendete Leads“ mit „Nur validiert“`}>{share(c.confirmed, c.accepted)} · dafür zahlt {who}{c.paid ? ` · ${count(c.paid)} schon ausgezahlt` : ""}</Tile>
      <Tile label="Storniert" value={count(c.cancelled)} tone="bad">{share(c.cancelled, c.accepted)} · dafür zahlt {who} nicht</Tile>
      <Tile label="Provision" value={euro(c.commission)}>{c.confirmed ? `Ø ${euro(c.commission / c.confirmed)} je validiertem Lead` : "noch nichts validiert"}</Tile>
    </div></section>}
    {/* v586 (Wunsch vom 31.12., 15:21): „Auszahlung von WattFox“ – bestätigte Bestellungen nach dem Tag der Bestätigung, mit eigenem Zeitraum */}
    {wattfox && account.id > 0 && !account.virtual && <WattfoxPayout accountId={account.id} who={partner} />}
    {/* „ohne Rückmeldung“ steht seit v406 in der Überschrift des zweiten Blocks – hier nur noch, was in keinem Zähler steckt */}
    {card.outside?.count > 0 && <ul className="pr-hints">
      {/* v481: über die Schnittstelle gegangen, aber in keiner Auslieferung – zählt nicht, genau wie im Dashboard */}
      {card.outside?.count > 0 && <li className="pr-hint-outside">{count(card.outside.count)} {card.outside.count === 1 ? "Lead ging" : "Leads gingen"} über die Schnittstelle an {who}, {card.outside.count === 1 ? "steht" : "stehen"} aber in keiner Auslieferung – zum Beispiel, weil die Auslieferung gelöscht wurde. {card.outside.count === 1 ? "Er zählt" : "Sie zählen"} hier nicht mit, genau wie im Dashboard.{card.outsideLeads?.length ? <> {card.outsideLeads.map((lead, index) => <span key={lead.publicId}>{index ? ", " : ""}<a href={`/?page=Leads&lead=${encodeURIComponent(lead.publicId)}`}>{lead.name} ({lead.publicId})</a></span>)}{card.outside.count > card.outsideLeads.length ? ` und ${count(card.outside.count - card.outsideLeads.length)} weitere` : ""}</> : null}</li>}
    </ul>}
    {card.buyers.length > 0 && <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Käufer</th><th className="num">Gesendet</th><th className="num" title="Hat der Käufer beim Senden nicht genommen, weil er den Kontakt schon kannte">Dublette</th><th className="num" title="Hat der Käufer beim Senden aus einem anderen Grund nicht genommen">Abgelehnt</th><th className="num">Ausgeliefert</th>{rated && <><th className="num">Offen</th><th className="num">Validiert</th><th className="num">Storniert</th><th className="num">davon ausgezahlt</th><th className="num">Provision</th></>}</tr></thead>
      <tbody>{card.buyers.map((row) => <tr key={row.buyerName}><td><b>{row.buyerName}</b></td><td className="num">{count(row.delivered)}</td><td className="num">{count(row.duplicates)}</td><td className="num">{count(row.rejected - row.duplicates)}</td><td className="num">{count(row.accepted)}</td>{rated && <><td className="num">{count(row.open)}</td><td className="num is-good">{count(row.confirmed)}</td><td className="num is-bad">{count(row.cancelled)}</td><td className="num">{count(row.paid)}</td><td className="num">{euro(row.commission)}</td></>}</tr>)}</tbody></table></div>}
    {/* v406: Bereiche zum Aufklappen in der Reihenfolge des Wegs – erst unsere Leads, dann was der Partner sonst meldet, die rohen Meldungen zuletzt */}
    <div className="pr-folds">
      {c.delivered > 0 && <Fold title="Gesendete Leads" counter={c.delivered} foldRef={contactsFold} onOpen={() => setContactsOpen(true)}><p className="pr-note">Jeder Lead, den wir an {who} geschickt haben – mit seinem Stand bei {who}.</p>{contactsOpen ? <Contacts key={contactsPreset?.at ?? 0} accountId={account.id} query={query} initialStatus={contactsPreset?.status} /> : <p className="pr-note">Leads werden geladen …</p>}</Fold>}
      {/* v502 (Wunsch vom 13.12.: „nur noch das tracken, was tatsächlich über unsere Plattform rausgeht“): die Bereiche für Meldungen ohne Lead von uns (WattFox: Bestellungen aus einer anderen Software; sonst: direkt beim Partner eingeliefert) sind weg */}
      {card.cancelReasons.length > 0 && <Fold title="Stornogründe" counter={c.cancelled}>
        <p className="pr-note">Warum {who} Leads storniert hat – der häufigste Grund zuerst.</p>
        <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Stornogrund</th><th className="num">Anzahl</th><th>Anteil</th></tr></thead><tbody>{card.cancelReasons.map((row) => <tr key={row.reason}><td><b>{row.reason}</b></td><td className="num">{count(row.count)}</td><td><span className="pr-bar" aria-hidden="true"><i style={{ width: `${Math.max(3, (row.count / Math.max(1, card.cancelReasons[0].count)) * 100)}%` }} /></span> <small>{share(row.count, c.cancelled)}</small></td></tr>)}</tbody></table></div>
      </Fold>}
      {card.categories.length > 0 && <Fold title={`Kategorien bei ${who}`} counter={c.rated}>
        <p className="pr-note">So ordnet {who} die Leads ein – das kann von unseren Kategorien abweichen.</p>
        <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Kategorie bei {who}</th><th className="num">Ausgeliefert</th><th className="num">Offen</th><th className="num">Validiert</th><th className="num">Storniert</th><th className="num">Provision</th><th className="num">Ø je ausgeliefertem</th></tr></thead><tbody>{byCategoryOrder(card.categories, (row) => categoryName(row.name)).map((row) => <tr key={row.name}><td><b>{row.name}</b></td><td className="num">{count(row.accepted)}</td><td className="num">{count(row.open)}</td><td className="num is-good">{count(row.confirmed)} <small>{share(row.confirmed, row.accepted)}</small></td><td className="num is-bad">{count(row.cancelled)}</td><td className="num">{euro(row.commission)}</td><td className="num">{row.accepted ? euro(row.commission / row.accepted) : "—"}</td></tr>)}</tbody></table></div>
      </Fold>}
      {card.campaigns.length > 0 && <Fold title="Kampagnen (wie auf der Gutschrift)" counter={c.confirmed}>
        <p className="pr-note">So gliedert {who} die Gutschrift – zum Abgleichen.</p>
        <div className="pr-table-wrap"><table className="pr-table"><thead><tr><th>Kampagne</th><th className="num">Validiert</th><th className="num">davon ausgezahlt</th><th className="num">Provision</th></tr></thead><tbody>{card.campaigns.map((row) => <tr key={row.name}><td><b>{row.name}</b></td><td className="num is-good">{count(row.confirmed)}</td><td className="num">{count(row.paid)}</td><td className="num">{euro(row.commission)}</td></tr>)}</tbody></table></div>
      </Fold>}
      {live && connection.data && <WattfoxFold card={card} connection={connection.data} />}
    </div>
  </article>;
}

/**
 * `filters` (v400): Im Dashboard kommen Zeitraum, Sparten und „Zeitraum nach“ aus der gemeinsamen Leiste oben – dann zeigt die Auswertung
 * keine eigenen Filter mehr (vorher doppelt: Sparte, Von/Bis, Schnellwahl). Ohne `filters` bringt sie ihre Filter wie bisher selbst mit.
 */
/**
 * v539 (Wünsche vom 22.12., 09:10 und 09:13: „bei Plattformen unten auch die Firmenkunden … Es wiederholt sich doch alles nur“ – „Ja, genau … aber ich finde
 * diese Ansicht wie bei Plattformen sehr gut … verknüpft es da auch mit den Firmenkunden“): `side` – „plattform“ (Seite „Plattformen“, Standard) zeigt nur
 * noch die Plattformen; „firma“ (Reiter „Firmenkunden“) zeigt die Karten der Firmenkunden mit Schnittstelle in derselben Ansicht. Jede Karte steht damit
 * nur noch an einer Stelle. Bis v538 standen die Firmenkunden mit Schnittstelle zusätzlich unten bei „Plattformen“.
 */
export default function PartnerReport({ filters, side = "plattform" }: { filters?: ReportFilters; side?: "plattform" | "firma" } = {}) {
  const utils = trpc.useUtils(); const today = berlinDay(new Date()); const standard = quickRange("last30", today);
  const [ownQuery, setQuery] = useState<Query>(() => { const read = readQuery(); let from = read.from ?? standard.from; let to = read.to ?? standard.to; if (from > to) [from, to] = [to, from]; return { from, to, basis: read.basis ?? "delivery", categoryId: read.categoryId ?? null }; });
  const query: Query = filters ? { from: filters.from, to: filters.to, basis: filters.basis, categoryId: null, categoryIds: filters.categoryIds, suppliers: filters.suppliers ?? null } : ownQuery;
  const [draft, setDraft] = useState({ from: query.from, to: query.to });
  const apply = (next: Partial<Query>) => { const merged = { ...query, ...next }; if (merged.from > merged.to) [merged.from, merged.to] = [merged.to, merged.from]; setQuery(merged); setDraft({ from: merged.from, to: merged.to }); writeQuery(merged, merged.from === standard.from && merged.to === standard.to); };
  const categories = trpc.leadops.listCategories.useQuery(undefined, { retry: false });
  const report = trpc.leadops.partnerReport.useQuery({ from: query.from, to: query.to, basis: query.basis, categoryId: query.categoryId, categoryIds: query.categoryIds ?? undefined, customers: filters?.customers ?? undefined, suppliers: filters?.suppliers ?? undefined }, { retry: false, refetchInterval: 120_000, placeholderData: (previous) => previous });
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const sync = trpc.leadops.syncAroundhomeAccount.useMutation({ onSuccess: (result) => { toast.success(result.summary); utils.leadops.partnerReport.invalidate(); utils.leadops.partnerContacts.invalidate(); }, onError: (error) => toast.error(error.message), onSettled: () => setSyncingId(null) });
  const quick = activeQuickRange(query.from, query.to, today); const basis = REPORT_BASES.find((item) => item.key === query.basis)!;
  // v536 (Wunsch vom 21.12., 20:13): Kategorien in der festen Reihenfolge – Photovoltaik, Wärmepumpe, dann die übrigen nach Namen (bis v535 nur nach Namen)
  const sorted = useMemo(() => { const byName = (categories.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, "de")); const rank = categoryRanker(byName); return byCategoryOrder(byName, (category) => rank(category.id)); }, [categories.data]);
  const allCards = report.data?.cards ?? []; const draftChanged = draft.from !== query.from || draft.to !== query.to; const draftValid = isDay(draft.from) && isDay(draft.to);
  // v437: Unter „Alle Plattformen“ zählen oben nur Plattformen. Firmenkunden mit Schnittstelle (Käufer ohne Rückmeldung, z. B. eigene Schnittstelle)
  // stehen in einem eigenen Abschnitt darunter – ihre Karten und Kontingente bleiben erreichbar, zählen aber nicht in „Alle … zusammen“.
  const firmCards = allCards.filter((card) => card.side === "firma"); const cards = allCards.filter((card) => card.side !== "firma"); // v539: Firmenkunden nur noch im Reiter „Firmenkunden“
  const firmNames = Array.from(new Set(firmCards.map((card) => card.account.buyerName || card.title))); const firmList = firmNames.length > 1 ? `${firmNames.slice(0, -1).join(", ")} und ${firmNames[firmNames.length - 1]}` : firmNames[0] ?? "";
  const firmQuotas = firmCards.flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : [])); const firmPush = firmQuotas.reduce((total, quota) => total + quota.open, 0);
  const sum = cards.reduce((total, card) => ({ delivered: total.delivered + card.counts.delivered, accepted: total.accepted + card.counts.accepted, rejected: total.rejected + card.counts.rejected, duplicates: total.duplicates + (card.counts.duplicates ?? 0), pending: total.pending + card.counts.pending, confirmed: total.confirmed + card.counts.confirmed, open: total.open + card.counts.open, commission: total.commission + card.counts.commission, matched: total.matched + card.counts.commission /* v502: nur noch Provision für Leads von uns */ }), { delivered: 0, accepted: 0, rejected: 0, duplicates: 0, pending: 0, confirmed: 0, open: 0, commission: 0, matched: 0 });
  // v406: welche Partner und welcher Zeitraum – als Zeile über den Kacheln (vorher eine Kachel „Plattformen 1“, die keiner verstand)
  const names = cards.map((card) => card.title); const listed = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} weitere`] : names;
  const partnerNames = listed.length > 1 ? `${listed.slice(0, -1).join(", ")} und ${listed[listed.length - 1]}` : listed[0] ?? "";
  const rangeText = query.from < "2000-01-01" ? `bis ${longDay(query.to)}` : query.from === query.to ? longDay(query.from) : `${longDay(query.from)} – ${longDay(query.to)}`;
  const one = cards.length === 1; const them = one ? partnerNames : "die Partner"; // „WattFox entscheidet noch“ – bei mehreren „die Partner entscheiden noch“
  // Kontingente aller Konten zusammen: wie viel noch nachzuschieben ist – seit v407 jedes Kontingent einzeln (je Sparte)
  const quotas = cards.flatMap((card) => card.quotas ?? (card.quota ? [card.quota] : [])); const pushLeft = quotas.reduce((total, quota) => total + quota.open, 0);
  // v539: Reiter „Firmenkunden“ – nur die Karten der Firmenkunden mit Schnittstelle, in derselben Ansicht wie die Plattformen (ohne Karte: nichts)
  if (side === "firma") return report.isLoading || report.error || !firmCards.length ? null : <div className="fx-scope pr is-firm-side">
    <section className="pr-firms is-tab" aria-label="Firmenkunden mit Schnittstelle">
      <p className="pr-rail-cap"><b>Firmenkunden mit Schnittstelle:</b> {firmList}{" "}<span>{rangeText}</span>{firmQuotas.length > 0 && <>{" · "}<span className="pr-firms-push">{firmPush ? `${count(firmPush)} noch nachschieben` : firmQuotas.length === 1 ? "Kontingent erfüllt" : "Kontingente erfüllt"}</span></>}</p>
      <p className="pr-firms-note">Was an ihre Schnittstelle ging und was dabei herauskam – dieselbe Ansicht wie unter „Plattformen“. Soll einer als Plattform zählen: Kunden → Kunde öffnen → „Art des Kunden“.</p>
      {firmCards.map((card) => <PartnerCard key={card.account.id} card={card} query={query} categories={sorted} syncing={syncingId === card.account.id} onSync={() => { setSyncingId(card.account.id); sync.mutate({ id: card.account.id }); }} />)}
    </section>
  </div>;
  return <div className="fx-scope pr">
    {!filters && <section className="pr-filter" aria-label="Filter">
      <div className="pr-filter-row">
        <label>Kategorie<select className="filter-select" value={query.categoryId ?? ""} onChange={(event) => apply({ categoryId: Number(event.target.value) || null })}><option value="">Alle Kategorien</option>{sorted.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        {/* v495: „Einzelner Tag“ – ein Tag aus dem Kalender, gilt sofort */}
        <label>Einzelner Tag<input type="date" className="pr-date" aria-label="Einzelner Tag" value={query.from === query.to ? query.from : ""} onChange={(event) => { if (!event.target.value) return; setDraft({ from: event.target.value, to: event.target.value }); apply({ from: event.target.value, to: event.target.value }); }} /></label>
        <label>Von<input type="date" className="pr-date" value={draft.from} max={draft.to || undefined} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
        <label>Bis<input type="date" className="pr-date" value={draft.to} min={draft.from || undefined} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
        <Button variant="outline" disabled={!draftChanged || !draftValid} onClick={() => apply({ from: draft.from, to: draft.to })}>Anwenden</Button>
        <label className="pr-basis">Zeitraum nach<select className="filter-select" value={query.basis} onChange={(event) => apply({ basis: event.target.value as ReportBasis })}>{REPORT_BASES.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
      </div>
      <div className="pr-quick" role="group" aria-label="Schnellwahl"><CalendarRange aria-hidden="true" />{QUICK_RANGES.map((item) => <button key={item.key} type="button" aria-pressed={quick === item.key} className={quick === item.key ? "is-on" : ""} onClick={() => apply(quickRange(item.key, today))}>{item.label}</button>)}</div>
    </section>}
    {basis.note && <p className="pr-basis-note"><Info aria-hidden="true" /><span><b>{basis.label}:</b> {basis.note}</span></p>}
    {report.isLoading ? <div className="pr-skeleton" aria-label="Wird geladen"><i /><i /><i /></div> : report.error ? <p className="pr-note is-bad">{report.error.message}</p> : !allCards.length ? (filters?.customers ? <section className="pr-empty"><Cable aria-hidden="true" /><h3>Für diese Wahl gibt es keine Karte</h3><p>Die im Feld „Kunden“ oben gewählten Plattformen haben im Zeitraum noch keine Karte. Wähle dort „Alle Plattformen“ oder eine andere Plattform.</p></section> : <section className="pr-empty"><Cable aria-hidden="true" /><h3>Noch keine Integration</h3><p>Sobald ein Käufer eine Schnittstelle hat, steht hier von selbst, was aus den gesendeten Leads wurde. Du richtest sie beim Käufer ein: Kunden → Käufer öffnen → Reiter „Integration“.</p><a className="flux-button pr-empty-link" href="/?page=Kunden">Zu den Benutzern</a></section>) : <>
      {!cards.length ? <section className="pr-empty"><Cable aria-hidden="true" /><h3>Noch keine Plattform</h3><p>Eine Plattform ist ein Käufer mit Rückmeldung, z. B. Aroundhome oder WattFox. Du richtest die Rückmeldung beim Käufer ein: Kunden → Käufer öffnen → Reiter „Integration“. Einen Kunden ohne Rückmeldung stellst du unter Kunden → Kunde öffnen → „Art des Kunden“ auf Plattform.</p></section> : <>
      {/* v406: kinderleicht – oben steht, welche Partner gemeint sind und welcher Zeitraum; die Kacheln folgen dem Weg der Leads */}
      <p className="pr-rail-cap">{one ? <b>{partnerNames}</b> : <><b>Alle {count(cards.length)} zusammen:</b> {partnerNames}</>}{" "}<span>{rangeText}</span></p>
      <section className={`pr-rail ${quotas.length ? "has-quota" : ""}`} aria-label="Alle Partner zusammen">
        <div className="pr-stat"><span><Send aria-hidden="true" /> Gesendet</span><strong>{count(sum.delivered)}</strong><small>{sum.delivered ? `Leads an ${one ? partnerNames : `alle ${count(cards.length)} zusammen`}` : "noch nichts gesendet"}</small></div>
        <div className="pr-stat"><span><Inbox aria-hidden="true" /> Ausgeliefert</span><strong>{count(sum.accepted)}</strong><small>{sum.rejected ? `${count(sum.rejected)} nicht genommen – ${notTakenText(sum.duplicates, sum.rejected - sum.duplicates)}` : sum.pending ? `${count(sum.pending)} noch ohne Antwort` : sum.delivered ? "alle angekommen" : "noch nichts gesendet"}</small></div>
        <div className="pr-stat is-good"><span><BadgeCheck aria-hidden="true" /> Validiert</span><strong>{count(sum.confirmed)} <em title="Anteil an allen gesendeten Leads">{share(sum.confirmed, sum.delivered)}</em></strong><small>{sum.open ? `${count(sum.open)} noch offen – ${one ? `${them} entscheidet` : "die Partner entscheiden"} noch` : sum.confirmed ? `dafür ${one ? `zahlt ${them}` : "zahlen die Partner"}` : "noch nichts validiert"}</small></div>
        <div className="pr-stat"><span><Wallet aria-hidden="true" /> Provision</span><strong>{euro(sum.commission)}</strong><small>{sum.confirmed ? `Ø ${euro(sum.matched / sum.confirmed)} je validiertem Lead` : "noch nichts validiert"}</small></div>
        {quotas.length > 0 && <div className={`pr-stat is-push ${pushLeft ? "is-open" : "is-good"}`}><span><PackagePlus aria-hidden="true" /> Noch nachschieben</span><strong>{count(pushLeft)}</strong><small>{pushLeft ? `für ${quotas.filter((quota) => quota.open > 0).length} von ${quotas.length} ${quotas.length === 1 ? "Kontingent" : "Kontingenten"} – laufender Zeitraum` : `${quotas.length === 1 ? "das Kontingent ist" : `alle ${quotas.length} Kontingente sind`} erfüllt`}</small></div>}
      </section>
      {cards.map((card) => <PartnerCard key={card.account.id} card={card} query={query} categories={sorted} syncing={syncingId === card.account.id} onSync={() => { setSyncingId(card.account.id); sync.mutate({ id: card.account.id }); }} />)}
      </>}
    </>}
  </div>;
}
