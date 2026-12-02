import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import ShopAreaMap from "@/components/ShopAreaMap";
import { ShopProductCard } from "@/components/ShopPage";
import { catPill, categoryColor } from "@/lib/colors";
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { ArrowLeft, Check, CheckCircle2, ChevronRight, Clock3, Copy, ExternalLink, Layers3, MapPin, Package, PackagePlus, Pencil, Plus, Search, Settings2, ShoppingBag, Trash2, UserPlus, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { GERMAN_STATE_NAMES } from "../../../shared/german-states";
import { BILLING_INTERVAL_HINT, BILLING_INTERVAL_LABEL, BILLING_INTERVAL_WORD, BILLING_INTERVALS, euroText, GEO_SCOPE_HINT, GEO_SCOPE_LABEL, GEO_SCOPES, intervalsText, MIN_QUANTITY_LIMIT, normalizeIntervals, normalizeZones, parseEuro, PAYMENT_METHOD_LABEL, PAYMENT_MODEL_HINT, PAYMENT_MODEL_LABEL, SHOP_STATUS_COLOR, validateProduct, type BillingInterval, type GeoPrice, type GeoScope, type GeoZone, type PaymentModel, type ShopProductInput } from "../../../shared/shop";

/**
 * Produkte (Version 396): die Lead-Pakete des Shops – je Produkt Lead-Kategorie, Preis je Lead, Mindest-/Höchstmenge, Abrechnung
 * (Paket vorab oder je Lead), Gebiet (fest oder vom Käufer gewählt mit Preis je Gebietsart) und welche Käufer es buchen dürfen.
 * Reiter „Buchungen“: was im Shop gebucht wurde – mit Freigabe, Bestellung und Rechnung. Reiter „Einstellungen“: manuelle Freigabe.
 */
type Overview = inferRouterOutputs<AppRouter>["leadops"]["shopProducts"];
type ProductRow = Overview["products"][number];
type Booking = Overview["orders"][number];
type Tab = "produkte" | "buchungen" | "einstellungen";
type Draft = { id?: number; name: string; description: string; categoryId: string; price: string; minQuantity: string; maxQuantity: string; paymentModel: PaymentModel; allowOpenEnded: boolean; selfServiceGeo: boolean; geoScope: GeoScope; geoPostalCode: string; geoRadiusKm: string; zones: GeoZone[]; prefixText: string; prices: Record<GeoScope, { on: boolean; price: string; minRadius: string }>; active: boolean; buyerIds: number[]; billingIntervals: BillingInterval[] };
const blankPrices = (): Draft["prices"] => ({ nationwide: { on: true, price: "", minRadius: "" }, regional: { on: false, price: "", minRadius: "" }, state: { on: false, price: "", minRadius: "" }, multi_radius: { on: false, price: "", minRadius: "" }, zip_prefix: { on: false, price: "", minRadius: "" } });
const blankDraft = (): Draft => ({ name: "", description: "", categoryId: "", price: "", minQuantity: "1", maxQuantity: "", paymentModel: "prepaid", allowOpenEnded: false, selfServiceGeo: false, geoScope: "nationwide", geoPostalCode: "", geoRadiusKm: "50", zones: [], prefixText: "", prices: blankPrices(), active: true, buyerIds: [], billingIntervals: ["monthly"] });
const priceText = (value: number | null | undefined) => value === null || value === undefined ? "" : value.toFixed(2).replace(".", ",");
const day = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
const readView = () => { const params = new URLSearchParams(window.location.search); const id = Number(params.get("productId")); const view = params.get("view"); return { productId: Number.isInteger(id) && id > 0 ? id : null, isNew: params.get("neu") === "1", tab: (view === "buchungen" || view === "einstellungen" ? view : "produkte") as Tab }; };
const writeView = (params: Record<string, string>) => { const search = new URLSearchParams({ page: "Produkte", ...params }); try { window.history.pushState(null, "", `/?${search.toString()}`); } catch { /* Vorschau ohne Verlauf */ } };

/** Formular → Eingabe für shared/shop.ts (validateProduct) und den Server. */
function toInput(draft: Draft): ShopProductInput & { id?: number; active: boolean; buyerIds: number[] } {
  const zones = draft.geoScope === "zip_prefix" ? normalizeZones("zip_prefix", [{ type: "zip_prefix", value: draft.prefixText }]) : normalizeZones(draft.geoScope, draft.zones);
  const prices: GeoPrice[] = GEO_SCOPES.filter((scope) => draft.prices[scope].on).map((scope) => ({ scope, price: parseEuro(draft.prices[scope].price), minRadiusKm: draft.prices[scope].minRadius ? Number(draft.prices[scope].minRadius) : null }));
  return { id: draft.id, name: draft.name, description: draft.description || null, categoryId: draft.categoryId ? Number(draft.categoryId) : null, price: draft.selfServiceGeo ? 0 : parseEuro(draft.price), minQuantity: Number(draft.minQuantity || "1"), maxQuantity: draft.maxQuantity.trim() ? Number(draft.maxQuantity) : null, paymentModel: draft.paymentModel, allowOpenEnded: draft.allowOpenEnded, selfServiceGeo: draft.selfServiceGeo, geoCountry: "DE", geoScope: draft.geoScope, geoPostalCode: draft.geoPostalCode || null, geoRadiusKm: draft.geoRadiusKm ? Number(draft.geoRadiusKm) : null, geoZones: zones, geoPrices: prices, active: draft.active, buyerIds: draft.buyerIds, billingIntervals: draft.paymentModel === "per_lead" ? draft.billingIntervals : ["monthly"] };
}

export default function ProductsWorkspace() {
  const [view, setView] = useState(readView);
  const [query, setQuery] = useState("");
  const overview = trpc.leadops.shopProducts.useQuery(undefined, { retry: false });
  useEffect(() => { const onPop = () => setView(readView()); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  const go = (next: { productId?: number | null; isNew?: boolean; tab?: Tab }) => { const tab = next.tab ?? "produkte"; setView({ productId: next.productId ?? null, isNew: Boolean(next.isNew), tab }); writeView(next.productId ? { productId: String(next.productId) } : next.isNew ? { neu: "1" } : tab !== "produkte" ? { view: tab } : {}); window.scrollTo?.({ top: 0 }); };
  const data = overview.data; const products = data?.products ?? []; const bookings = data?.orders ?? []; const kpis = data?.kpis;

  if (view.productId || view.isNew) return <ProductEditor id={view.productId} categories={data?.categories ?? []} onBack={() => go({ tab: "produkte" })} onSaved={(id) => go({ productId: id })} />;

  const visible = products.filter((row) => { const needle = query.trim().toLowerCase(); return !needle || [row.name, row.category?.name, row.geoText, String(row.id)].some((value) => String(value ?? "").toLowerCase().includes(needle)); });
  const tiles: Array<{ key: string; label: string; icon: LucideIcon; value: string; note: string; tab: Tab; alert?: boolean }> = [
    { key: "aktiv", label: "Produkte im Shop", icon: ShoppingBag, value: String(kpis?.active ?? 0), note: kpis && kpis.total > kpis.active ? `${kpis.total - kpis.active} inaktiv` : "alle aktiv", tab: "produkte" },
    { key: "monat", label: "Buchungen im Monat", icon: Package, value: String(kpis?.ordersMonth ?? 0), note: kpis?.running ? `${kpis.running} laufen gerade` : "noch keine laufend", tab: "buchungen" },
    { key: "wert", label: "Gebuchter Wert im Monat", icon: Wallet, value: euroText(kpis?.revenueMonth ?? 0), note: "netto, feste Mengen", tab: "buchungen" },
    { key: "wartet", label: "Wartet auf Freigabe", icon: Clock3, value: String(kpis?.waiting ?? 0), note: kpis?.waiting ? "bitte prüfen" : data?.manualApproval ? "nichts offen" : "Freigabe ist aus", tab: "buchungen", alert: Boolean(kpis?.waiting) },
  ];
  const tabs: Array<{ key: Tab; label: string; icon: LucideIcon; badge?: number; alert?: boolean }> = [{ key: "produkte", label: "Produkte", icon: Package, badge: products.length }, { key: "buchungen", label: "Buchungen", icon: ShoppingBag, badge: bookings.length, alert: Boolean(kpis?.waiting) }, { key: "einstellungen", label: "Einstellungen", icon: Settings2 }];
  const noCategories = data && !data.categories.length;

  return <div className="fx-scope em pd">
    <header className="page-intro compact em-hero pd-hero">
      <div><span className="eyebrow">ABRECHNUNG</span><h1>Produkte</h1><p>Lead-Pakete für den Shop deiner Käufer: Lead-Kategorie, Preis je Lead, Menge, Gebiet – und wer sie buchen darf. Jede Buchung wird eine Auslieferung mit Lieferkette und Rechnung.</p></div>
      <div className="em-hero-side"><Button className="flux-button" disabled={Boolean(noCategories)} onClick={() => go({ isNew: true })}><PackagePlus /> Neues Produkt</Button></div>
      <div className="em-kpis" aria-label="Shop im Überblick">{tiles.map(({ key, label, icon: Icon, value, note, tab, alert }) => <button key={key} type="button" className={`em-kpi ${view.tab === tab && (key === "aktiv" || key === "wartet") ? "is-on" : ""} ${alert ? "is-alert" : ""}`} onClick={() => go({ tab })}><small><Icon aria-hidden="true" />{label}</small><b>{value}</b><em>{note}</em></button>)}</div>
    </header>

    {noCategories && <div className="iv-banner" role="status"><Layers3 aria-hidden="true" /><span>Lege zuerst eine Lead-Kategorie an, bevor du Produkte erstellst.</span><a href="/?page=Lead-Kategorien">Lead-Kategorien öffnen</a></div>}

    <div className="em-tabs" role="tablist" aria-label="Bereiche der Produkte">{tabs.map(({ key, label, icon: Icon, badge, alert }) => <button key={key} type="button" role="tab" aria-selected={view.tab === key} className={view.tab === key ? "is-on" : ""} onClick={() => go({ tab: key })}><Icon aria-hidden="true" />{label}{badge !== undefined && <span>{badge}</span>}{alert && <i className="iv-tab-dot" aria-label="Buchungen warten auf Freigabe" />}</button>)}</div>

    {view.tab === "produkte" && <section className="surface-panel em-log pd-list" aria-label="Produkte">
      <div className="em-log-head"><div><h2>Alle Produkte</h2><p>{products.length ? `${products.length} ${products.length === 1 ? "Produkt" : "Produkte"} – Käufer sehen nur aktive Produkte, die für sie freigeschaltet sind.` : "Leadprodukte für den Shop verwalten."}</p></div>
        <div className="em-log-tools"><label className="fx-search em-search"><Search aria-hidden="true" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name oder Kategorie suchen" aria-label="Produkte durchsuchen" /></label></div></div>
      {overview.isLoading ? <p className="em-loading">Wird geladen …</p> : overview.error ? <p className="em-loading is-bad">{overview.error.message}</p> : !visible.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><Package /></span>{products.length ? <><b>Kein Produkt passt zur Suche</b><Button size="sm" variant="outline" onClick={() => setQuery("")}>Suche leeren</Button></> : <><b>Keine Produkte gefunden.</b><p>Ein Produkt ist ein Lead-Paket, das deine Käufer im Shop selbst buchen: Kategorie, Preis je Lead, Menge und Gebiet legst du fest.</p>{!noCategories && <Button size="sm" className="flux-button" onClick={() => go({ isNew: true })}><PackagePlus /> Neues Produkt</Button>}</>}</div> :
        <div className="overflow-x-auto"><table className="em-table pd-table"><thead><tr><th>ID</th><th>Name</th><th>Lead-Kategorie</th><th className="pd-num">Lead-Preis</th><th className="pd-num">Menge</th><th>Gebiet</th><th className="pd-num">Käufer</th><th className="pd-num">Buchungen</th><th className="em-th-actions"><span className="sr-only">Aktionen</span></th></tr></thead>
          <tbody>{visible.map((row) => <ProductTableRow key={row.id} row={row} onOpen={() => go({ productId: row.id })} onDuplicated={(id) => go({ productId: id })} />)}</tbody></table></div>}
    </section>}
    {view.tab === "buchungen" && <Bookings rows={bookings} loading={overview.isLoading} manualApproval={Boolean(data?.manualApproval)} />}
    {view.tab === "einstellungen" && <ShopSettings manualApproval={Boolean(data?.manualApproval)} />}
  </div>;
}

function ProductTableRow({ row, onOpen, onDuplicated }: { row: ProductRow; onOpen: () => void; onDuplicated: (id: number) => void }) {
  const utils = trpc.useUtils(); const refresh = () => utils.leadops.shopProducts.invalidate();
  const toggle = trpc.leadops.setShopProductActive.useMutation({ onSuccess: (result) => { void refresh(); toast.success(result.active ? "Produkt ist im Shop." : "Produkt ist im Shop versteckt."); }, onError: (error) => toast.error(error.message) });
  const duplicate = trpc.leadops.duplicateShopProduct.useMutation({ onSuccess: (result) => { void refresh(); toast.success(`Kopie von „${row.name}“ angelegt.`); onDuplicated(result.id); }, onError: () => toast.error("Produkt konnte nicht dupliziert werden.") });
  const remove = trpc.leadops.deleteShopProduct.useMutation({ onSuccess: () => { void refresh(); toast.success("Produkt gelöscht."); }, onError: (error) => toast.error(error.message) });
  const color = categoryColor(row.category ? { id: row.category.id, color: row.category.color } : null);
  const askDelete = async () => { if (await confirmAction(`Produkt löschen? Wirklich „${row.name}“ löschen? Das lässt sich nicht rückgängig machen.`, { confirmLabel: "Endgültig löschen", danger: true })) remove.mutate({ id: row.id }); };
  return <tr className={`pd-row ${row.active ? "" : "is-inactive"}`} tabIndex={0} onClick={onOpen} onKeyDown={(event) => { if (event.key === "Enter" && event.target === event.currentTarget) onOpen(); }}>
    <td className="pd-id">#{row.id}</td>
    <td><span className="em-subject pd-name"><b>{row.name}</b>{row.active ? <small className="pd-desc" title={row.description ?? undefined}>{row.description || PAYMENT_MODEL_HINT[row.paymentModel]}</small> : <span className="pd-badge is-off">Inaktiv</span>}</span></td>
    <td>{row.category ? <span className="pd-cat" style={catPill(color)}><i aria-hidden="true" />{row.category.emoji ? `${row.category.emoji} ` : ""}{row.category.name}</span> : "–"}</td>
    <td className="pd-num"><span className="em-when"><b>{row.selfServiceGeo ? `ab ${euroText(row.price)}` : euroText(row.price)}</b><small><span className={`sp-model is-${row.paymentModel}`}>{PAYMENT_MODEL_LABEL[row.paymentModel]}</span></small>{row.paymentModel === "per_lead" && <small className="pd-rhythm-short" title="Zahlungsrhythmus, den der Käufer wählen kann">{intervalsText(normalizeIntervals(row.billingIntervals))}</small>}</span></td>
    <td className="pd-num"><span className="em-when"><b>ab {row.minQuantity.toLocaleString("de-DE")}</b><small>{row.maxQuantity ? `bis ${row.maxQuantity.toLocaleString("de-DE")}` : row.allowOpenEnded ? "auch laufend" : "ohne Obergrenze"}</small></span></td>
    <td><span className="pd-geo"><MapPin aria-hidden="true" />{row.geoText}</span></td>
    <td className="pd-num">{row.buyers ? row.buyers : <span className="pd-badge is-warn" title="Ohne freigeschaltete Käufer sieht niemand das Produkt">keiner</span>}</td>
    <td className="pd-num">{row.orders}</td>
    <td><span className="em-actions" onClick={(event) => event.stopPropagation()}>
      <Switch checked={row.active} disabled={toggle.isPending} aria-label={row.active ? "Im Shop verstecken" : "Im Shop zeigen"} onCheckedChange={(active) => toggle.mutate({ id: row.id, active })} />
      <Button size="icon" variant="ghost" title="Bearbeiten" aria-label="Bearbeiten" onClick={onOpen}><Pencil /></Button>
      <Button size="icon" variant="ghost" title="Duplizieren" aria-label="Duplizieren" disabled={duplicate.isPending} onClick={() => duplicate.mutate({ id: row.id })}><Copy /></Button>
      <Button size="icon" variant="ghost" title={row.orders ? "Wird von Buchungen verwendet – deaktiviere es stattdessen" : "Löschen"} aria-label="Löschen" disabled={remove.isPending} onClick={() => void askDelete()}><Trash2 /></Button>
    </span></td>
  </tr>;
}

/* ------------------------------------------------------------------ Editor */
function ProductEditor({ id, categories, onBack, onSaved }: { id: number | null; categories: Overview["categories"]; onBack: () => void; onSaved: (id: number) => void }) {
  const utils = trpc.useUtils();
  const detail = trpc.leadops.shopProduct.useQuery({ id: id ?? 0 }, { enabled: Boolean(id), retry: false });
  const buyers = trpc.leadops.shopBuyers.useQuery(undefined, { retry: false });
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [buyerQuery, setBuyerQuery] = useState(""); const [picking, setPicking] = useState(false); const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!detail.data) return; const product = detail.data.product; const prices = blankPrices(); prices.nationwide.on = false;
    for (const entry of product.geoPrices) prices[entry.scope] = { on: true, price: priceText(entry.price), minRadius: entry.minRadiusKm ? String(entry.minRadiusKm) : "" };
    if (!product.geoPrices.length) prices.nationwide.on = true;
    setDraft({ id: product.id, name: product.name, description: product.description ?? "", categoryId: product.categoryId ? String(product.categoryId) : "", price: product.selfServiceGeo ? "" : priceText(product.price), minQuantity: String(product.minQuantity), maxQuantity: product.maxQuantity ? String(product.maxQuantity) : "", paymentModel: product.paymentModel, allowOpenEnded: product.allowOpenEnded, selfServiceGeo: product.selfServiceGeo, geoScope: product.geoScope, geoPostalCode: product.geoPostalCode ?? "", geoRadiusKm: product.geoRadiusKm ? String(product.geoRadiusKm) : "50", zones: product.geoZones, prefixText: product.geoScope === "zip_prefix" ? product.geoZones.map((zone) => zone.value).join(", ") : "", prices, active: product.active, buyerIds: detail.data.buyers.map((buyer) => buyer.membershipId), billingIntervals: normalizeIntervals(product.billingIntervals) });
  }, [detail.data]);
  useEffect(() => { if (!id && !draft.categoryId && categories[0]) setDraft((current) => ({ ...current, categoryId: String(categories[0].id) })); }, [id, categories, draft.categoryId]);
  const set = (changes: Partial<Draft>) => { setShown(false); setDraft((current) => ({ ...current, ...changes })); };
  const input = useMemo(() => toInput(draft), [draft]);
  const check = useMemo(() => validateProduct(input), [input]);
  const save = trpc.leadops.saveShopProduct.useMutation({ onSuccess: async (result) => { await Promise.all([utils.leadops.shopProducts.invalidate(), utils.leadops.shopProduct.invalidate()]); toast.success(result.created ? "Produkt erfolgreich erstellt." : "Produkt aktualisiert."); onSaved(result.id); }, onError: (error) => toast.error(error.message) });
  // v399: die geprüfte Fassung senden (check.product) – bis v398 ging das rohe Formular raus, mit dem leeren Preisfeld „Bundesweit“ eines fest vorgegebenen Gebiets als „keine Zahl“; der Server lehnte jedes neue Produkt ab („geoPrices 1 – price fehlt.“)
  const submit = () => { setShown(true); if (check.errors.length) { toast.error(check.errors[0]); return; } const product = check.product; save.mutate({ ...product, id: input.id, active: input.active, buyerIds: input.buyerIds, description: product.description ?? null, geoPostalCode: product.geoPostalCode ?? null, geoRadiusKm: product.geoRadiusKm ?? null }); };
  const category = categories.find((item) => String(item.id) === draft.categoryId) ?? null;
  const assigned = (buyers.data ?? []).filter((buyer) => draft.buyerIds.includes(buyer.membershipId));
  const candidates = (buyers.data ?? []).filter((buyer) => !draft.buyerIds.includes(buyer.membershipId) && (!buyerQuery.trim() || [buyer.name, buyer.person, buyer.email].some((value) => String(value ?? "").toLowerCase().includes(buyerQuery.trim().toLowerCase())))).slice(0, 8);
  const errorFor = (words: RegExp) => shown ? check.errors.find((message) => words.test(message)) ?? null : null;
  const geoPreview = draft.selfServiceGeo ? null : { scope: draft.geoScope, postalCode: draft.geoPostalCode, radiusKm: Number(draft.geoRadiusKm) || 0, zones: input.geoZones };
  const preview = { ...check.product, name: draft.name, description: draft.description || null, price: draft.selfServiceGeo ? check.product.price : parseEuro(draft.price) || 0, geoPrices: draft.selfServiceGeo ? input.geoPrices.filter((item) => Number.isFinite(item.price)) : [], category: category ? { id: category.id, name: category.name, emoji: category.emoji, color: category.color } : null };

  if (id && detail.isLoading) return <div className="fx-scope em pd"><p className="em-loading">Produkt wird geladen …</p></div>;
  if (id && detail.error) return <div className="fx-scope em pd"><button type="button" className="sp-back" onClick={onBack}><ArrowLeft aria-hidden="true" /> Zurück zur Liste</button><p className="em-loading is-bad">{detail.error.message}</p></div>;

  return <div className="fx-scope em pd pd-editor">
    <header className="page-intro compact em-hero pd-hero">
      <div><span className="eyebrow">PRODUKTE</span><h1>{id ? "Produkt bearbeiten" : "Neues Produkt erstellen"}</h1><p>{id ? `„${detail.data?.product.name ?? ""}“ – ${detail.data?.orders ? `${detail.data.orders} ${detail.data.orders === 1 ? "Buchung" : "Buchungen"}` : "noch nicht gebucht"}.` : "Kategorie, Preis, Menge, Abrechnung, Gebiet und Käufer – rechts siehst du, wie es im Shop aussieht."}</p></div>
      <div className="em-hero-side"><Button variant="outline" onClick={onBack}><ArrowLeft /> Zurück zur Liste</Button><Button className="flux-button" disabled={save.isPending} onClick={submit}><Check /> {save.isPending ? (id ? "Wird gespeichert …" : "Erstellen …") : id ? "Speichern" : "Erstellen"}</Button></div>
    </header>

    <div className="pd-grid">
      <div className="pd-form">
        <section className="surface-panel pd-section" aria-labelledby="pd-s1"><header><em aria-hidden="true">1</em><div><h2 id="pd-s1">Grunddaten</h2><p>So heißt das Produkt im Shop.</p></div></header>
          <div className="pd-fields">
            <label className={`pd-field is-wide ${errorFor(/Namen|Name muss/) ? "is-bad" : ""}`}><span>Name</span><input className="fx-field" maxLength={120} placeholder="z. B. Solar Premium" value={draft.name} onChange={(event) => set({ name: event.target.value })} />{errorFor(/Namen|Name muss/) && <small role="alert">{errorFor(/Namen|Name muss/)}</small>}</label>
            <label className="pd-field is-wide"><span>Beschreibung <i>optional</i></span><textarea className="fx-field" rows={3} maxLength={2000} placeholder="Was bekommt der Käufer? Zum Beispiel: geprüfte Anfragen von Hausbesitzern, telefonisch bestätigt." value={draft.description} onChange={(event) => set({ description: event.target.value })} /></label>
            <label className={`pd-field ${errorFor(/Kategorie/) ? "is-bad" : ""}`}><span>Lead-Kategorie</span><select className="fx-field" value={draft.categoryId} onChange={(event) => set({ categoryId: event.target.value })}><option value="">Bitte wählen</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.emoji ? `${item.emoji} ` : ""}{item.name}</option>)}</select>{errorFor(/Kategorie/) && <small role="alert">{errorFor(/Kategorie/)}</small>}</label>
          </div></section>

        <section className="surface-panel pd-section" aria-labelledby="pd-s2"><header><em aria-hidden="true">2</em><div><h2 id="pd-s2">Preis und Menge</h2><p>Unter der Mindestmenge kann der Käufer im Shop nicht bestellen.</p></div></header>
          <div className="pd-fields">
            {!draft.selfServiceGeo && <label className={`pd-field ${errorFor(/Lead-Preis/) ? "is-bad" : ""}`}><span>Lead-Preis (EUR je Lead)</span><span className="pd-euro"><input className="fx-field" inputMode="decimal" placeholder="15,00" value={draft.price} onChange={(event) => set({ price: event.target.value })} /><b>€</b></span>{errorFor(/Lead-Preis/) ? <small role="alert">{errorFor(/Lead-Preis/)}</small> : <small>Komma oder Punkt – netto.</small>}</label>}
            <label className={`pd-field ${errorFor(/Mindestmenge/) ? "is-bad" : ""}`}><span>Mindestbestellmenge</span><input className="fx-field" inputMode="numeric" value={draft.minQuantity} onChange={(event) => set({ minQuantity: event.target.value.replace(/[^\d]/g, "").slice(0, 4) })} />{errorFor(/Mindestmenge/) ? <small role="alert">{errorFor(/Mindestmenge/)}</small> : <small>1 bis {MIN_QUANTITY_LIMIT.toLocaleString("de-DE")}</small>}</label>
            <label className={`pd-field ${errorFor(/Maximal/) ? "is-bad" : ""}`}><span>Maximalbestellmenge</span><input className="fx-field" inputMode="numeric" placeholder="∞ unbegrenzt" value={draft.maxQuantity} onChange={(event) => set({ maxQuantity: event.target.value.replace(/[^\d]/g, "").slice(0, 6) })} />{errorFor(/Maximal/) ? <small role="alert">{errorFor(/Maximal/)}</small> : <small>leer = unbegrenzt, z. B. für Probe-Pakete</small>}</label>
          </div></section>

        <section className="surface-panel pd-section" aria-labelledby="pd-s3"><header><em aria-hidden="true">3</em><div><h2 id="pd-s3">Abrechnung</h2><p>Wie der Käufer bezahlt – beides läuft über eure Rechnungen.</p></div></header>
          <div className="pd-models" role="radiogroup" aria-label="Abrechnung">{(["prepaid", "per_lead"] as PaymentModel[]).map((model) => <button key={model} type="button" role="radio" aria-checked={draft.paymentModel === model} className={`pd-model ${draft.paymentModel === model ? "is-on" : ""}`} onClick={() => set({ paymentModel: model, allowOpenEnded: model === "per_lead" ? draft.allowOpenEnded : false })}><span className="pd-model-head"><b>{model === "prepaid" ? "Paket (vorab bezahlt)" : "Je Lead"}</b>{draft.paymentModel === model && <CheckCircle2 aria-hidden="true" />}</span><small>{model === "prepaid" ? "Feste Menge. Der Käufer bezahlt beim Buchen – mit Guthaben oder auf Rechnung. Die Rechnung entsteht sofort; reklamierte Leads werden ersetzt." : "Bezahlt wird jeder gelieferte Lead – monatlich, alle 2 Wochen oder wöchentlich, so wie du es unten freigibst."}</small></button>)}</div>
          {draft.paymentModel === "per_lead" && <label className="pd-check"><input type="checkbox" checked={draft.allowOpenEnded} onChange={(event) => set({ allowOpenEnded: event.target.checked })} /><span><b>Laufende Buchung erlauben</b><small>Der Käufer kann ohne feste Menge buchen – die Leads kommen, bis er die Buchung beendet oder ihr sie pausiert.</small></span></label>}
          {/* v397: Zahlungsrhythmus – der Käufer wählt beim Buchen aus diesen */}
          {draft.paymentModel === "per_lead" && <div className="pd-rhythm"><span className="pd-rhythm-title">Zahlungsrhythmus <i>der Käufer wählt beim Buchen</i></span>
            <div className="pd-rhythm-options" role="group" aria-label="Zahlungsrhythmus">{BILLING_INTERVALS.map((interval) => { const on = draft.billingIntervals.includes(interval); return <button key={interval} type="button" aria-pressed={on} className={`pd-rhythm-option ${on ? "is-on" : ""}`} onClick={() => set({ billingIntervals: on ? draft.billingIntervals.filter((item) => item !== interval) : BILLING_INTERVALS.filter((item) => item === interval || draft.billingIntervals.includes(item)) })}><span className="pd-rhythm-box" aria-hidden="true">{on && <Check />}</span><span><b>{BILLING_INTERVAL_LABEL[interval]}</b><small>{BILLING_INTERVAL_HINT[interval]}</small></span></button>; })}</div>
            {errorFor(/Zahlungsrhythmus/) ? <small className="pd-error" role="alert">{errorFor(/Zahlungsrhythmus/)}</small> : <small className="pd-rhythm-note">Monatlich rechnet wie bisher der Abrechnungslauf ab. Wöchentlich und alle 2 Wochen schreibt die Software die Rechnung selbst – montags für die gelieferten Leads, mit Gutschrift für reklamierte.</small>}</div>}
        </section>

        <section className="surface-panel pd-section" aria-labelledby="pd-s4"><header><em aria-hidden="true">4</em><div><h2 id="pd-s4">Gebiet</h2><p>Woher die Leads kommen – fest vorgegeben oder vom Käufer im Shop gewählt. Land: Deutschland.</p></div></header>
          <label className="pd-switch"><Switch checked={draft.selfServiceGeo} onCheckedChange={(on) => set({ selfServiceGeo: on })} /><span><b>Käufer wählt das Gebiet selbst</b><small>Dann legst du je Gebietsart einen eigenen Preis fest – ein genaueres Gebiet ist meist teurer.</small></span></label>
          {!draft.selfServiceGeo ? <div className="pd-geo-box">
            <div className="pd-geo-form">
              <label className="pd-field"><span>Verteilung</span><select className="fx-field" value={draft.geoScope} onChange={(event) => set({ geoScope: event.target.value as GeoScope, zones: [] })}>{GEO_SCOPES.map((scope) => <option key={scope} value={scope}>{GEO_SCOPE_LABEL[scope]}</option>)}</select><small>{GEO_SCOPE_HINT[draft.geoScope]}</small></label>
              {draft.geoScope === "regional" && <div className="pd-fields is-pair"><label className="pd-field"><span>Postleitzahl (Mitte)</span><input className="fx-field" inputMode="numeric" maxLength={5} placeholder="60311" value={draft.geoPostalCode} onChange={(event) => set({ geoPostalCode: event.target.value.replace(/[^\d]/g, "").slice(0, 5) })} /></label><label className="pd-field"><span>Umkreis in km</span><input className="fx-field" inputMode="numeric" value={draft.geoRadiusKm} onChange={(event) => set({ geoRadiusKm: event.target.value.replace(/[^\d]/g, "").slice(0, 4) })} /></label></div>}
              {draft.geoScope === "state" && <div className="sp-states" role="group" aria-label="Bundesländer">{GERMAN_STATE_NAMES.map((name) => { const on = draft.zones.some((zone) => zone.value === name); return <button key={name} type="button" aria-pressed={on} className={on ? "is-on" : ""} onClick={() => set({ zones: on ? draft.zones.filter((zone) => zone.value !== name) : [...draft.zones, { type: "state", value: name }] })}>{on && <Check aria-hidden="true" />}{name}</button>; })}</div>}
              {draft.geoScope === "multi_radius" && <div className="sp-zones">{(draft.zones.length ? draft.zones : [{ type: "radius", value: "", radiusKm: 50 } as GeoZone]).map((zone, index, list) => <div key={index} className="sp-zone"><input className="fx-field" aria-label={`Postleitzahl ${index + 1}`} inputMode="numeric" maxLength={5} placeholder="PLZ" value={zone.value} onChange={(event) => set({ zones: list.map((item, at) => at === index ? { ...item, type: "radius", value: event.target.value.replace(/[^\d]/g, "").slice(0, 5) } : item) })} /><label><input className="fx-field" aria-label={`Umkreis ${index + 1} in km`} inputMode="numeric" value={zone.radiusKm ?? ""} onChange={(event) => set({ zones: list.map((item, at) => at === index ? { ...item, type: "radius", radiusKm: Number(event.target.value.replace(/[^\d]/g, "").slice(0, 4)) || null } : item) })} /><span>km</span></label><button type="button" aria-label="Zone entfernen" disabled={list.length <= 1} onClick={() => set({ zones: list.filter((_, at) => at !== index) })}><Trash2 /></button></div>)}
                <Button type="button" size="sm" variant="outline" onClick={() => set({ zones: [...(draft.zones.length ? draft.zones : [{ type: "radius", value: "", radiusKm: 50 } as GeoZone]), { type: "radius", value: "", radiusKm: 50 }] })}><Plus /> Zone hinzufügen</Button></div>}
              {draft.geoScope === "zip_prefix" && <label className="pd-field"><span>PLZ-Bereiche</span><input className="fx-field" placeholder="z. B. 101, 802" value={draft.prefixText} onChange={(event) => set({ prefixText: event.target.value })} /><small>Anfänge der Postleitzahlen, mit Komma getrennt – {input.geoZones.length ? `erkannt: ${input.geoZones.map((zone) => zone.value).join(", ")}` : "1 bis 5 Ziffern je Bereich"}</small></label>}
              {errorFor(/Geo-Angaben/) && <small className="pd-error" role="alert">{errorFor(/Geo-Angaben/)}</small>}
            </div>
            {geoPreview && <ShopAreaMap geo={geoPreview} compact />}
          </div>
          : <div className="pd-prices"><p className="pd-prices-intro">Gib die Gebietsarten frei, die Käufer im Shop wählen dürfen, und lege je Art einen Preis je Lead fest.</p>
            {GEO_SCOPES.map((scope) => { const entry = draft.prices[scope]; const radius = scope === "regional" || scope === "multi_radius"; return <div key={scope} className={`pd-price ${entry.on ? "is-on" : ""}`}><label className="pd-price-name"><input type="checkbox" checked={entry.on} onChange={(event) => set({ prices: { ...draft.prices, [scope]: { ...entry, on: event.target.checked } } })} /><span><b>{GEO_SCOPE_LABEL[scope]}</b><small>{GEO_SCOPE_HINT[scope]}</small></span></label>
              {entry.on && <div className="pd-price-fields"><label className="pd-field"><span>Preis je Lead</span><span className="pd-euro"><input className="fx-field" inputMode="decimal" placeholder="60,00" value={entry.price} onChange={(event) => set({ prices: { ...draft.prices, [scope]: { ...entry, price: event.target.value } } })} /><b>€</b></span></label>{radius && <label className="pd-field"><span>Mindest-Radius <i>optional</i></span><input className="fx-field" inputMode="numeric" placeholder="km" value={entry.minRadius} onChange={(event) => set({ prices: { ...draft.prices, [scope]: { ...entry, minRadius: event.target.value.replace(/[^\d]/g, "").slice(0, 4) } } })} /><small>Kleinster Radius, den der Käufer wählen darf.</small></label>}</div>}</div>; })}
            {errorFor(/Gebietsart|gültigen Preis|Mindest-Radius/) && <small className="pd-error" role="alert">{errorFor(/Gebietsart|gültigen Preis|Mindest-Radius/)}</small>}
          </div>}
        </section>

        <section className="surface-panel pd-section" aria-labelledby="pd-s5"><header><em aria-hidden="true">5</em><div><h2 id="pd-s5">Freigeschaltete Käufer</h2><p>Welche Käufer dieses Produkt im Shop sehen und buchen können – sonst niemand.</p></div>
          <Button size="sm" variant="outline" onClick={() => setPicking((open) => !open)}><UserPlus /> Käufer zuweisen</Button></header>
          {picking && <div className="pd-picker"><label className="fx-search"><Search aria-hidden="true" /><input autoFocus type="search" value={buyerQuery} onChange={(event) => setBuyerQuery(event.target.value)} placeholder="Nach Name, Firma oder E-Mail suchen …" aria-label="Käufer suchen" /></label>
            <ul>{candidates.length ? candidates.map((buyer) => <li key={buyer.membershipId}><span className="em-who"><span className="em-avatar" aria-hidden="true">{buyer.name.slice(0, 2).toUpperCase()}</span><span className="em-who-text"><b>{buyer.name}</b><small>{[buyer.person !== buyer.name ? buyer.person : null, buyer.email, buyer.active ? null : "nicht aktiv"].filter(Boolean).join(" · ")}</small></span></span><Button size="sm" variant="outline" onClick={() => set({ buyerIds: [...draft.buyerIds, buyer.membershipId] })}><Plus /> Zuweisen</Button></li>) : <li className="pd-picker-empty">{(buyers.data ?? []).length ? "Kein weiterer Käufer gefunden." : "Es gibt noch keine Käufer-Zugänge."}</li>}</ul></div>}
          {assigned.length ? <ul className="pd-buyers">{assigned.map((buyer) => <li key={buyer.membershipId}><span className="em-who"><span className="em-avatar" aria-hidden="true">{buyer.name.slice(0, 2).toUpperCase()}</span><span className="em-who-text"><b>{buyer.name}</b><small>{buyer.email ?? ""}</small></span></span><Button size="sm" variant="ghost" onClick={() => set({ buyerIds: draft.buyerIds.filter((value) => value !== buyer.membershipId) })}><X /> Entfernen</Button></li>)}</ul> : <p className="pd-none"><Users aria-hidden="true" /> Noch keine Käufer freigeschaltet.</p>}
        </section>

        {id && <section className="surface-panel pd-section" aria-labelledby="pd-s6"><header><em aria-hidden="true">6</em><div><h2 id="pd-s6">Sichtbarkeit</h2><p>Inaktive Produkte sind im Shop versteckt – laufende Buchungen liefern weiter.</p></div></header>
          <label className="pd-switch"><Switch checked={draft.active} onCheckedChange={(on) => set({ active: on })} /><span><b>{draft.active ? "Aktiv – im Shop sichtbar" : "Inaktiv – im Shop versteckt"}</b><small>{detail.data?.orders ? "Ein Produkt mit Buchungen lässt sich nicht löschen – deaktiviere es stattdessen." : "Ohne Buchungen lässt es sich auch löschen (Liste → Papierkorb)."}</small></span></label></section>}

        <div className="pd-foot"><Button variant="ghost" onClick={onBack}>Abbrechen</Button><Button className="flux-button" disabled={save.isPending} onClick={submit}><Check /> {save.isPending ? (id ? "Wird gespeichert …" : "Erstellen …") : id ? "Speichern" : "Erstellen"}</Button></div>
      </div>

      <aside className="pd-preview" aria-label="Vorschau im Shop"><span className="pd-preview-label"><ShoppingBag aria-hidden="true" /> So sieht es im Shop aus</span><ShopProductCard product={preview} preview />
        <p className="pd-preview-note">{draft.buyerIds.length ? `${draft.buyerIds.length} ${draft.buyerIds.length === 1 ? "Käufer sieht" : "Käufer sehen"} das Produkt${draft.active ? "" : " – sobald es aktiv ist"}.` : "Noch sieht es niemand – weise Käufer zu."}</p></aside>
    </div>
  </div>;
}

/* ------------------------------------------------------------------ Buchungen */
function Bookings({ rows, loading, manualApproval }: { rows: Booking[]; loading: boolean; manualApproval: boolean }) {
  const utils = trpc.useUtils();
  const [filter, setFilter] = useState<"" | "wartet" | "aktiv" | "geliefert">("");
  const decide = trpc.leadops.decideShopOrder.useMutation({ onSuccess: async (result) => { await Promise.all([utils.leadops.shopProducts.invalidate(), utils.leadops.shopWaitingCount.invalidate(), utils.leadops.listOrders.invalidate(), utils.leadops.invoiceOverview.invalidate()]); toast.success(result.approved ? `Freigegeben – Auslieferung ${result.orderNumber}${result.invoiceNumber ? `, Rechnung ${result.invoiceNumber}` : ""}.` : "Buchung abgelehnt."); }, onError: (error) => toast.error(error.message) });
  const reject = async (row: Booking) => { if (await confirmAction(`Buchung „${row.productName}“ von ${row.buyer} ablehnen?`, { confirmLabel: "Ablehnen", danger: true })) decide.mutate({ id: row.id, approve: false }); };
  const visible = rows.filter((row) => !filter || row.state === filter);
  return <section className="surface-panel em-log pd-bookings" aria-label="Buchungen">
    <div className="em-log-head"><div><h2>Buchungen aus dem Shop</h2><p>{manualApproval ? "Manuelle Freigabe ist an – neue Buchungen warten, bis du sie freigibst." : "Neue Buchungen laufen sofort los."} Jede Buchung wird eine Auslieferung mit Lieferkette (Menüpunkt „Auslieferung“).</p></div>
      <div className="em-log-tools"><select className="fx-select iv-select" aria-label="Stand filtern" value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}><option value="">Alle Stände</option><option value="wartet">Wartet auf Freigabe</option><option value="aktiv">Läuft</option><option value="geliefert">Geliefert</option></select></div></div>
    {loading ? <p className="em-loading">Wird geladen …</p> : !visible.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><ShoppingBag /></span><b>{rows.length ? "Keine Buchung mit diesem Stand" : "Noch keine Buchungen"}</b><p>{rows.length ? "Nimm den Filter weg, um alle zu sehen." : "Sobald ein Käufer im Shop bucht, steht es hier – mit Auslieferung und Rechnung."}</p></div> :
      <div className="overflow-x-auto"><table className="em-table pd-table pd-bookings-table"><thead><tr><th>Datum</th><th>Käufer</th><th>Produkt und Gebiet</th><th className="pd-num">Menge</th><th>Zahlung</th><th>Stand</th><th className="em-th-actions"><span className="sr-only">Aktionen</span></th></tr></thead>
        <tbody>{visible.map((row) => <tr key={row.id} className={row.status === "wartet" ? "pd-wait" : undefined}>
          <td><span className="em-when"><b>{day(row.createdAt)}</b><small>{new Date(row.createdAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr</small></span></td>
          <td><span className="em-who"><span className="em-avatar" aria-hidden="true">{row.buyer.slice(0, 2).toUpperCase()}</span><span className="em-who-text"><b>{row.buyer}</b>{row.note && <small title={row.note}>„{row.note}“</small>}</span></span></td>
          <td><span className="em-subject pd-booked"><b title={row.productName}>{row.productName}</b><small className="em-kind">{PAYMENT_MODEL_LABEL[row.paymentModel]} · {euroText(row.unitPrice)} je Lead</small><span className="pd-geo" title={row.geoLabel}><MapPin aria-hidden="true" />{row.geoLabel}</span></span></td>
          {/* Menge und Betrag in einer Spalte – so passt die Tabelle auch neben die Seitenleiste */}
          <td className="pd-num"><span className="em-when"><b>{row.quantity ? `${row.quantity.toLocaleString("de-DE")} Leads` : "laufend"}</b><small>{row.netAmount !== null ? `${euroText(row.netAmount)} netto` : "je Lead"}</small></span></td>
          <td><span className="em-when"><b>{PAYMENT_METHOD_LABEL[row.paymentMethod]}</b>{row.invoiceId && row.invoice ? <a className={`pd-link pd-invoice ${row.invoice.status === "entwurf" ? "is-warn" : ""}`} href={`/?page=Rechnungen&invoiceId=${row.invoiceId}`} title={row.invoice.status === "entwurf" ? "Rechnung ist ein Entwurf – Angaben als Rechnungssteller ergänzen und festschreiben" : "Rechnung öffnen"}>{row.invoice.status === "entwurf" ? "Rechnung: Entwurf" : `${row.invoice.number}${row.invoice.status === "bezahlt" ? " · bezahlt" : ""}`}<ChevronRight aria-hidden="true" /></a> : <small>{row.paymentModel === "per_lead" ? (row.billingInterval === "weekly" || row.billingInterval === "biweekly" ? `${BILLING_INTERVAL_WORD[row.billingInterval]}, automatisch` : "monatlich, Abrechnungslauf") : "–"}</small>}</span></td>
          <td><span className="sp-state"><span className="lp-status" style={catPill(SHOP_STATUS_COLOR[row.state])}><i />{row.stateLabel}</span>{row.progress !== null && row.state !== "wartet" && row.state !== "abgelehnt" && <span className="sp-progress" aria-hidden="true"><i style={{ width: `${row.progress}%` }} /></span>}{row.decisionNote && <small>{row.decisionNote}</small>}</span></td>
          <td><span className="em-actions">{row.status === "wartet" ? <><Button size="sm" className="flux-button" disabled={decide.isPending} onClick={() => decide.mutate({ id: row.id, approve: true })}><Check /> Freigeben</Button><Button size="sm" variant="ghost" disabled={decide.isPending} onClick={() => void reject(row)}>Ablehnen</Button></>
            : row.orderId ? <a className="pd-link" href={`/?page=Bestellungen&orderId=${row.orderId}`} title={`Auslieferung ${row.orderNumber ?? ""} öffnen`}>{row.orderNumber ?? "Auslieferung"} <ExternalLink aria-hidden="true" /></a> : null}</span></td>
        </tr>)}</tbody></table></div>}
  </section>;
}

/* ------------------------------------------------------------------ Einstellungen */
function ShopSettings({ manualApproval }: { manualApproval: boolean }) {
  const utils = trpc.useUtils();
  const save = trpc.leadops.saveShopSettings.useMutation({ onSuccess: async (result) => { await utils.leadops.shopProducts.invalidate(); toast.success(result.manualApproval ? "Neue Buchungen warten jetzt auf deine Freigabe." : "Neue Buchungen laufen jetzt sofort los."); }, onError: (error) => toast.error(error.message) });
  return <div className="pd-settings">
    <section className="surface-panel pd-section"><header><span className="pd-set-icon" aria-hidden="true"><Clock3 /></span><div><h2>Shop und Auslieferungen</h2><p>Wann eine Buchung losläuft.</p></div></header>
      <label className="pd-switch"><Switch checked={manualApproval} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ manualApproval: on })} /><span><b>Manuelle Freigabe verlangen</b><small>An: Neue Buchungen stehen unter „Buchungen“ als „Wartet auf Freigabe“ – mit roter Zahl am Menüpunkt. Erst mit „Freigeben“ entstehen Auslieferung, Lieferkette und Rechnung. Aus: Alles startet sofort.</small></span></label></section>
    <section className="surface-panel pd-section"><header><span className="pd-set-icon" aria-hidden="true"><Wallet /></span><div><h2>So hängt der Shop mit der Plattform zusammen</h2><p>Kurz erklärt.</p></div></header>
      <ul className="pd-explain">
        <li><b>Auslieferung und Lieferkette</b><span>Jede Buchung wird eine Auslieferung (Menüpunkt „Auslieferung“) – Käufer, Kategorie, Menge, Preis und Gebiet sind schon eingetragen, die Lieferkette steht mit der Auslieferung als Station 1.</span></li>
        <li><b>Paket (vorab)</b><span>Die Rechnung entsteht beim Buchen. Mit Guthaben ist sie sofort bezahlt (das Guthaben wird abgebucht), auf Rechnung bleibt sie offen bis zur Zahlung. Reklamierte Leads werden ersetzt. Der Abrechnungslauf rechnet diese Leads nicht noch einmal ab.</span></li>
        <li><b>Je Lead</b><span>Abgerechnet wird jeder gelieferte Lead – so, wie der Käufer es gebucht hat: monatlich im Abrechnungslauf (wie bei jeder anderen Auslieferung) oder wöchentlich bzw. alle 2 Wochen automatisch. Diese Rechnungen schreibt die Software montags für den abgeschlossenen Zeitraum, mit Gutschrift für reklamierte Leads; mit Guthaben werden sie gleich bezahlt, wenn es reicht.</span></li>
        <li><b>Rechnungen</b><span>Fehlen deine Angaben als Rechnungssteller, bleibt die Paket-Rechnung ein Entwurf – du findest sie unter „Rechnungen“. Mit lexoffice wird sie wie jede andere Rechnung übertragen.</span></li>
      </ul></section>
  </div>;
}
