import { Button } from "@/components/ui/button";
import ShopAreaMap from "@/components/ShopAreaMap";
import { catPill, categoryColor } from "@/lib/colors";
import { confirmAction } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { ArrowLeft, CalendarClock, Check, CheckCircle2, Clock3, CreditCard, Download, FileText, Infinity as InfinityIcon, Landmark, MapPin, Minus, PackageCheck, Plus, Receipt, ShieldCheck, ShoppingBag, Trash2, Wallet, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { GERMAN_STATE_NAMES } from "../../../shared/german-states";
import { BILLING_INTERVAL_HINT, BILLING_INTERVAL_LABEL, BILLING_INTERVAL_WORD, euroText, fromPrice, GEO_SCOPE_HINT, GEO_SCOPE_LABEL, geoLabel, INTERVAL_INVOICE_TEXT, intervalsText, normalizeIntervals, normalizeZones, PAYMENT_METHOD_LABEL, PAYMENT_MODEL_HINT, PAYMENT_MODEL_LABEL, paymentOptions, productGeo, SHOP_STATUS_COLOR, shopQuote, unitPriceFor, type BillingInterval, type GeoChoice, type GeoScope, type GeoZone, type PaymentMethod, type ShopProductInput } from "../../../shared/shop";

/**
 * Lead-Shop im Kundenbereich (Version 396): Produkte wie in einem Online-Shop – Karte mit Kategorie, Preis je Lead, Menge und Gebiet,
 * dann „Konfigurieren & buchen“: Menge (oder laufend), Gebiet (fest oder selbst gewählt, mit Karte), Zahlungsart, Zusammenfassung mit
 * Netto, Umsatzsteuer und Gesamt – und „Verbindlich buchen“. Darunter „Meine Käufe“ mit Stand der Lieferung und Rechnung als PDF.
 */
type Catalog = inferRouterOutputs<AppRouter>["leadops"]["shopCatalog"];
export type ShopProduct = Catalog["products"][number];
type Purchase = inferRouterOutputs<AppRouter>["leadops"]["myShopOrders"][number];
type Placed = inferRouterOutputs<AppRouter>["leadops"]["placeShopOrder"];
type CardProduct = ShopProductInput & { id?: number; category: { id: number; name: string; emoji: string | null; color?: string | null } | null; geoText?: string };
const PAY_ICON: Record<PaymentMethod, LucideIcon> = { guthaben: Wallet, rechnung: FileText, karte: CreditCard, sepa: Landmark };
const day = (value: Date | string) => new Date(value).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
const leadsText = (value: number) => `${value.toLocaleString("de-DE")} ${value === 1 ? "Lead" : "Leads"}`;
const quantityText = (product: Pick<ShopProductInput, "minQuantity" | "maxQuantity" | "allowOpenEnded" | "paymentModel">) => `ab ${leadsText(product.minQuantity)}${product.maxQuantity ? ` · höchstens ${product.maxQuantity.toLocaleString("de-DE")}` : ""}${product.paymentModel === "per_lead" && product.allowOpenEnded ? " · auch laufend" : ""}`;

/** Karte eines Produkts – im Shop und als Vorschau im Produkt-Editor. */
export function ShopProductCard({ product, onBuy, preview = false }: { product: CardProduct; onBuy?: () => void; preview?: boolean }) {
  const color = categoryColor(product.category ? { id: product.category.id, color: product.category.color ?? null } : null);
  const price = fromPrice(product); const several = product.selfServiceGeo && product.geoPrices.length > 1;
  return <article className={`sp-card ${preview ? "is-preview" : ""}`} style={catPill(color)}>
    <header className="sp-card-top"><span className="sp-card-cat"><i aria-hidden="true">{product.category?.emoji || "•"}</i>{product.category?.name ?? "Lead-Kategorie"}</span><span className={`sp-model is-${product.paymentModel}`}>{PAYMENT_MODEL_LABEL[product.paymentModel]}</span></header>
    <h3>{product.name || "Name des Produkts"}</h3>
    {product.description ? <p className="sp-card-text">{product.description}</p> : <p className="sp-card-text is-empty">{PAYMENT_MODEL_HINT[product.paymentModel]}</p>}
    <div className="sp-price"><small>{several ? "ab" : "Preis"}</small><b>{euroText(price)}</b><span>je Lead · netto</span></div>
    <ul className="sp-facts">
      <li><MapPin aria-hidden="true" /><span>{product.selfServiceGeo ? `Gebiet wählst du selbst · ${product.geoPrices.map((item) => GEO_SCOPE_LABEL[item.scope]).join(", ")}` : product.geoText ?? geoLabel(productGeo(product))}</span></li>
      <li><PackageCheck aria-hidden="true" /><span>{quantityText(product)}</span></li>
      <li><ShieldCheck aria-hidden="true" /><span>{product.paymentModel === "prepaid" ? "Reklamierte Leads werden ersetzt" : `Bezahlt wird, was geliefert wird – ${intervalsText(normalizeIntervals(product.billingIntervals))}`}</span></li>
    </ul>
    {onBuy && <Button className="flux-button sp-buy" onClick={onBuy}><ShoppingBag /> Konfigurieren &amp; buchen</Button>}
  </article>;
}

export default function ShopPage({ showNumbers, onOpenInvoices, onOpenOrders }: { showNumbers: boolean; onOpenInvoices?: () => void; onOpenOrders?: () => void }) {
  const catalog = trpc.leadops.shopCatalog.useQuery(undefined, { retry: false });
  const purchases = trpc.leadops.myShopOrders.useQuery(undefined, { retry: false });
  const [tab, setTab] = useState<"produkte" | "kaeufe">(() => new URLSearchParams(window.location.search).get("view") === "kaeufe" ? "kaeufe" : "produkte");
  const [selected, setSelected] = useState<number | null>(null); const [placed, setPlaced] = useState<(Placed & { productName: string; interval: BillingInterval | null }) | null>(null);
  const products = catalog.data?.products ?? []; const rows = purchases.data ?? [];
  const product = products.find((item) => item.id === selected) ?? null;
  const running = rows.filter((row) => row.state === "aktiv").length; const waiting = rows.filter((row) => row.state === "wartet").length;
  const open = (next: "produkte" | "kaeufe") => { setTab(next); setSelected(null); setPlaced(null); window.scrollTo?.({ top: 0 }); };
  const money = (value: number) => showNumbers ? euroText(value) : "•••";

  const tiles: Array<{ key: string; label: string; icon: LucideIcon; value: string; note: string; onClick?: () => void; on?: boolean }> = [
    { key: "produkte", label: "Für dich im Shop", icon: ShoppingBag, value: String(products.length), note: products.length === 1 ? "Produkt freigeschaltet" : "Produkte freigeschaltet", onClick: () => open("produkte"), on: tab === "produkte" && !selected && !placed },
    { key: "laufend", label: "Laufende Käufe", icon: PackageCheck, value: String(running), note: running ? "Leads kommen automatisch" : "gerade nichts unterwegs", onClick: () => open("kaeufe"), on: tab === "kaeufe" },
    { key: "wartet", label: "Wartet auf Freigabe", icon: Clock3, value: String(waiting), note: waiting ? "wir prüfen kurz" : "nichts offen", onClick: () => open("kaeufe") },
    { key: "guthaben", label: "Guthaben", icon: Wallet, value: catalog.data ? money(catalog.data.balance) : "–", note: showNumbers ? "zum Bezahlen von Paketen" : "Auge oben rechts zeigt Beträge" },
  ];

  return <div className="fx-scope em sp">
    <header className="page-intro compact em-hero sp-hero">
      <div><span className="eyebrow">LEAD-SHOP</span><h1>Leads bestellen</h1><p>Wähle ein Paket, lege Menge und Gebiet fest und buche. Die Leads kommen danach automatisch zu dir – die Rechnung findest du als PDF.</p></div>
      <div className="em-kpis" aria-label="Dein Shop im Überblick">{tiles.map(({ key, label, icon: Icon, value, note, onClick, on }) => onClick ? <button key={key} type="button" className={`em-kpi ${on ? "is-on" : ""}`} aria-pressed={Boolean(on)} onClick={onClick}><small><Icon aria-hidden="true" />{label}</small><b>{value}</b><em>{note}</em></button> : <div key={key} className="em-kpi is-static"><small><Icon aria-hidden="true" />{label}</small><b>{value}</b><em>{note}</em></div>)}</div>
    </header>

    {!selected && !placed && <div className="em-tabs" role="tablist" aria-label="Bereiche des Shops">
      <button type="button" role="tab" aria-selected={tab === "produkte"} className={tab === "produkte" ? "is-on" : ""} onClick={() => open("produkte")}><ShoppingBag aria-hidden="true" />Produkte<span>{products.length}</span></button>
      <button type="button" role="tab" aria-selected={tab === "kaeufe"} className={tab === "kaeufe" ? "is-on" : ""} onClick={() => open("kaeufe")}><Receipt aria-hidden="true" />Meine Käufe<span>{rows.length}</span></button>
    </div>}

    {placed ? <Success placed={placed} onPurchases={() => open("kaeufe")} onShop={() => open("produkte")} onOrders={onOpenOrders} onInvoices={onOpenInvoices} />
    : product && catalog.data ? <Checkout key={product.id} product={product} catalog={catalog.data} onBack={() => setSelected(null)} onPlaced={(result, interval) => { setPlaced({ ...result, productName: product.name, interval }); setSelected(null); window.scrollTo?.({ top: 0 }); }} />
    : tab === "produkte" ? (catalog.isLoading ? <p className="em-loading">Wird geladen …</p> : catalog.error ? <p className="em-loading is-bad">{catalog.error.message}</p> : !products.length ? <section className="surface-panel em-empty"><span className="em-empty-icon" aria-hidden="true"><ShoppingBag /></span><b>Gerade ist kein Produkt für dich freigeschaltet</b><p>Sobald wir dir ein Lead-Paket freischalten, steht es hier und du kannst es selbst buchen. Melde dich gern, wenn du Leads brauchst.</p></section>
      : <>{catalog.data && !catalog.data.active && <div className="sp-banner" role="status"><X aria-hidden="true" />Dein Zugang ist gerade nicht aktiv – Buchungen sind erst wieder möglich, wenn er freigeschaltet ist.</div>}
        <section className="sp-grid" aria-label="Produkte">{products.map((item) => <ShopProductCard key={item.id} product={item} onBuy={() => { setSelected(item.id); window.scrollTo?.({ top: 0 }); }} />)}</section></>)
    : <Purchases rows={rows} loading={purchases.isLoading} error={purchases.error?.message ?? null} showNumbers={showNumbers} invoicesAllowed={Boolean(onOpenInvoices)} onShop={() => open("produkte")} />}
  </div>;
}

/* ------------------------------------------------------------------ Konfigurieren & buchen */
function firstGeo(product: ShopProduct): GeoChoice {
  if (!product.selfServiceGeo) return productGeo(product);
  const first = product.geoPrices[0]?.scope ?? "nationwide";
  return blankGeo(first, product);
}
function blankGeo(scope: GeoScope, product: ShopProduct): GeoChoice {
  const min = product.geoPrices.find((item) => item.scope === scope)?.minRadiusKm ?? null;
  if (scope === "regional") return { scope, postalCode: "", radiusKm: Math.max(50, min ?? 0) };
  if (scope === "multi_radius") return { scope, zones: [{ type: "radius", value: "", radiusKm: Math.max(30, min ?? 0) }] };
  return { scope, zones: [] };
}

function Checkout({ product, catalog, onBack, onPlaced }: { product: ShopProduct; catalog: Catalog; onBack: () => void; onPlaced: (result: Placed, interval: BillingInterval | null) => void }) {
  const utils = trpc.useUtils();
  const [quantity, setQuantity] = useState(String(Math.max(product.minQuantity, 1)));
  // v397: Zahlungsrhythmus bei „Je Lead“ – aus denen, die das Produkt erlaubt
  const rhythms = normalizeIntervals(product.billingIntervals); const [rhythm, setRhythm] = useState<BillingInterval>(rhythms[0]);
  const [openEnded, setOpenEnded] = useState(false);
  const [geo, setGeo] = useState<GeoChoice>(() => firstGeo(product));
  const [prefixText, setPrefixText] = useState("");
  const [note, setNote] = useState("");
  const quote = useMemo(() => shopQuote(product, { quantity: openEnded ? null : Number(quantity) || null, openEnded, geo, interval: rhythm }, { rate: catalog.taxRate, mode: catalog.taxMode }), [product, quantity, openEnded, geo, rhythm, catalog.taxRate, catalog.taxMode]);
  const options = useMemo(() => paymentOptions({ paymentModel: product.paymentModel, memberPaymentMode: catalog.paymentMode, balance: catalog.balance, gross: quote.gross, interval: quote.interval }), [product.paymentModel, catalog.paymentMode, catalog.balance, quote.gross, quote.interval]);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const chosen = options.find((option) => option.method === method && option.enabled) ?? options.find((option) => option.enabled) ?? null;
  useEffect(() => { if (chosen && chosen.method !== method) setMethod(chosen.method); }, [chosen, method]);
  const place = trpc.leadops.placeShopOrder.useMutation({ onSuccess: async (result) => { await Promise.all([utils.leadops.myShopOrders.invalidate(), utils.leadops.shopCatalog.invalidate(), utils.leadops.customerInvoices.invalidate(), utils.leadops.customerOrders.invalidate()]); toast.success(result.status === "wartet" ? "Bestellung erstellt – wartet auf Freigabe." : "Bestellung erstellt."); onPlaced(result, quote.interval); }, onError: (error) => toast.error(error.message) });
  const min = product.minQuantity; const max = product.maxQuantity;
  const count = Number(quantity) || 0;
  const step = (delta: number) => setQuantity(String(Math.min(max ?? 1_000_000, Math.max(min, (count || min) + delta))));
  const quick = Array.from(new Set([min, 50, 100, 250, 500, 1000].filter((value) => value >= min && (!max || value <= max)))).sort((a, b) => a - b).slice(0, 5);
  const stepSize = count >= 500 ? 50 : count >= 100 ? 10 : count >= 20 ? 5 : 1;
  const minRadius = product.geoPrices.find((item) => item.scope === geo.scope)?.minRadiusKm ?? null;
  const zones = (geo.zones ?? []) as GeoZone[];
  const setZones = (next: GeoZone[]) => setGeo({ ...geo, zones: next });
  const blocked = !catalog.active || !chosen || quote.errors.length > 0;
  const taxNote = catalog.taxMode === "reverse_charge" ? "Steuerschuldnerschaft des Leistungsempfängers" : catalog.taxMode === "kleinunternehmer" ? "keine Umsatzsteuer (Kleinunternehmer)" : catalog.taxMode === "steuerfrei" ? "steuerfrei" : null;
  const submit = () => { if (blocked || !chosen) return; place.mutate({ productId: product.id, quantity: openEnded ? null : count, openEnded, geo: { ...geo, zones: normalizeZones(geo.scope, geo.zones) }, paymentMethod: chosen.method, note: note.trim() || null, billingInterval: product.paymentModel === "per_lead" ? quote.interval : null }); };

  return <div className="sp-checkout">
    <button type="button" className="sp-back" onClick={onBack}><ArrowLeft aria-hidden="true" /> Alle Produkte</button>
    <div className="sp-co-grid">
      <div className="sp-co-main">
        <section className="surface-panel sp-co-head" style={catPill(categoryColor(product.category ? { id: product.category.id, color: product.category.color ?? null } : null))}>
          <span className="sp-card-cat"><i aria-hidden="true">{product.category?.emoji || "•"}</i>{product.category?.name ?? "Leads"}</span>
          <h2>{product.name}</h2>
          {product.description && <p>{product.description}</p>}
          <div className="sp-co-badges"><span className={`sp-model is-${product.paymentModel}`}>{PAYMENT_MODEL_LABEL[product.paymentModel]}</span><small>{PAYMENT_MODEL_HINT[product.paymentModel]}</small></div>
        </section>

        <section className="surface-panel sp-step" aria-labelledby="sp-step-menge">
          <header><em aria-hidden="true">1</em><div><h3 id="sp-step-menge">Menge</h3><p>{quantityText(product)}</p></div></header>
          <div className={`sp-qty ${openEnded ? "is-off" : ""}`}>
            <div className="sp-stepper"><button type="button" aria-label="Weniger" disabled={openEnded || count <= min} onClick={() => step(-stepSize)}><Minus /></button><input aria-label="Anzahl Leads" inputMode="numeric" value={openEnded ? "" : quantity} placeholder={openEnded ? "laufend" : undefined} disabled={openEnded} onChange={(event) => setQuantity(event.target.value.replace(/[^\d]/g, "").slice(0, 7))} /><button type="button" aria-label="Mehr" disabled={openEnded || Boolean(max && count >= max)} onClick={() => step(stepSize)}><Plus /></button></div>
            <div className="sp-quick" role="group" aria-label="Schnellauswahl">{quick.map((value) => <button key={value} type="button" className={!openEnded && count === value ? "is-on" : ""} disabled={openEnded} onClick={() => setQuantity(String(value))}>{value.toLocaleString("de-DE")}</button>)}</div>
          </div>
          {product.paymentModel === "per_lead" && product.allowOpenEnded && <label className="sp-open"><input type="checkbox" checked={openEnded} onChange={(event) => setOpenEnded(event.target.checked)} /><span><b><InfinityIcon aria-hidden="true" /> Laufend buchen (keine feste Menge)</b><small>Die Leads kommen, bis du die Buchung unter „Meine Käufe“ beendest. Abgerechnet wird jeder gelieferte Lead.</small></span></label>}
        </section>

        <section className="surface-panel sp-step" aria-labelledby="sp-step-gebiet">
          <header><em aria-hidden="true">2</em><div><h3 id="sp-step-gebiet">Gebiet</h3><p>{product.selfServiceGeo ? "Wähle, woher deine Leads kommen sollen – der Preis je Lead richtet sich danach." : "Das Gebiet ist für dieses Produkt fest eingestellt."}</p></div></header>
          <div className="sp-geo">
            <div className="sp-geo-form">
              {product.selfServiceGeo && <div className="sp-scopes" role="radiogroup" aria-label="Gebietsart">{product.geoPrices.map((entry) => <label key={entry.scope} className={`sp-scope ${geo.scope === entry.scope ? "is-on" : ""}`}><input type="radio" name="sp-scope" checked={geo.scope === entry.scope} onChange={() => { setGeo(blankGeo(entry.scope, product)); setPrefixText(""); }} /><span><b>{GEO_SCOPE_LABEL[entry.scope]}</b><small>{GEO_SCOPE_HINT[entry.scope]}</small></span><strong>{euroText(unitPriceFor(product, entry.scope) ?? 0)}</strong></label>)}</div>}
              {!product.selfServiceGeo ? <p className="sp-fixed"><MapPin aria-hidden="true" /><b>{geoLabel(geo)}</b></p>
              : geo.scope === "regional" ? <div className="sp-fields"><label className="sp-field"><span>Postleitzahl (Mitte)</span><input className="fx-field" inputMode="numeric" maxLength={5} placeholder="z. B. 60311" value={geo.postalCode ?? ""} onChange={(event) => setGeo({ ...geo, postalCode: event.target.value.replace(/[^\d]/g, "").slice(0, 5) })} /></label>
                  <label className="sp-field sp-radius"><span>Umkreis: <b>{geo.radiusKm} km</b>{minRadius ? <small> · mindestens {minRadius} km</small> : null}</span><input type="range" min={Math.max(5, minRadius ?? 5)} max={300} step={5} value={Math.min(300, Number(geo.radiusKm) || 50)} onChange={(event) => setGeo({ ...geo, radiusKm: Number(event.target.value) })} /></label></div>
              : geo.scope === "state" ? <div className="sp-states" role="group" aria-label="Bundesländer">{GERMAN_STATE_NAMES.map((name) => { const on = zones.some((zone) => zone.value === name); return <button key={name} type="button" aria-pressed={on} className={on ? "is-on" : ""} onClick={() => setZones(on ? zones.filter((zone) => zone.value !== name) : [...zones, { type: "state", value: name }])}>{on && <Check aria-hidden="true" />}{name}</button>; })}</div>
              : geo.scope === "multi_radius" ? <div className="sp-zones">{zones.map((zone, index) => <div key={index} className="sp-zone"><input className="fx-field" aria-label={`Postleitzahl ${index + 1}`} inputMode="numeric" maxLength={5} placeholder="PLZ" value={zone.value} onChange={(event) => setZones(zones.map((item, at) => at === index ? { ...item, value: event.target.value.replace(/[^\d]/g, "").slice(0, 5) } : item))} /><label><input className="fx-field" aria-label={`Umkreis ${index + 1} in km`} inputMode="numeric" value={zone.radiusKm ?? ""} onChange={(event) => setZones(zones.map((item, at) => at === index ? { ...item, radiusKm: Number(event.target.value.replace(/[^\d]/g, "").slice(0, 4)) || null } : item))} /><span>km</span></label><button type="button" aria-label="Umkreis entfernen" disabled={zones.length <= 1} onClick={() => setZones(zones.filter((_, at) => at !== index))}><Trash2 /></button></div>)}
                  {zones.length < 20 && <Button type="button" size="sm" variant="outline" onClick={() => setZones([...zones, { type: "radius", value: "", radiusKm: Math.max(30, minRadius ?? 0) }])}><Plus /> Umkreis hinzufügen</Button>}{minRadius ? <small className="sp-hint">Mindest-Radius: {minRadius} km</small> : null}</div>
              : geo.scope === "zip_prefix" ? <label className="sp-field"><span>PLZ-Bereiche (Anfänge, mit Komma getrennt)</span><input className="fx-field" placeholder="z. B. 60, 61, 635" value={prefixText} onChange={(event) => { setPrefixText(event.target.value); setGeo({ ...geo, zones: [{ type: "zip_prefix", value: event.target.value }] }); }} /><small className="sp-hint">{normalizeZones("zip_prefix", geo.zones).length ? `Gewählt: ${normalizeZones("zip_prefix", geo.zones).map((zone) => zone.value).join(", ")}` : "Leads, deren Postleitzahl so beginnt."}</small></label>
              : <p className="sp-fixed"><MapPin aria-hidden="true" /><b>Ganz Deutschland</b></p>}
            </div>
            <ShopAreaMap geo={{ ...geo, zones: geo.scope === "zip_prefix" ? normalizeZones("zip_prefix", geo.zones) : geo.zones }} />
          </div>
        </section>

        <section className="surface-panel sp-step" aria-labelledby="sp-step-zahlung">
          <header><em aria-hidden="true">3</em><div><h3 id="sp-step-zahlung">Zahlungsart</h3><p>{product.paymentModel === "prepaid" ? "Das Paket wird beim Buchen bezahlt – mit Guthaben oder auf Rechnung." : rhythms.length > 1 ? "Abgerechnet wird jeder gelieferte Lead – du wählst, wie oft." : `Abgerechnet wird jeder gelieferte Lead – ${BILLING_INTERVAL_WORD[rhythms[0]]}.`}</p></div></header>
          {product.paymentModel === "per_lead" && <div className="sp-rhythm"><span className="sp-rhythm-title">Wie oft bezahlst du?</span>
            {rhythms.length > 1 ? <div className="sp-rhythm-options" role="radiogroup" aria-label="Zahlungsrhythmus">{rhythms.map((item) => <label key={item} className={`sp-rhythm-option ${rhythm === item ? "is-on" : ""}`}><input type="radio" name="sp-rhythm" checked={rhythm === item} onChange={() => setRhythm(item)} /><CalendarClock aria-hidden="true" /><span><b>{BILLING_INTERVAL_LABEL[item]}</b><small>{BILLING_INTERVAL_HINT[item]}</small></span></label>)}</div>
            : <p className="sp-fixed"><CalendarClock aria-hidden="true" /><b>{BILLING_INTERVAL_LABEL[rhythms[0]]}</b><span>· {BILLING_INTERVAL_HINT[rhythms[0]]}</span></p>}</div>}
          <div className="sp-pay" role="radiogroup" aria-label="Zahlungsart">{options.map((option) => { const Icon = PAY_ICON[option.method]; return <label key={option.method} className={`sp-pay-option ${chosen?.method === option.method ? "is-on" : ""} ${option.enabled ? "" : "is-disabled"}`}><input type="radio" name="sp-pay" disabled={!option.enabled} checked={chosen?.method === option.method} onChange={() => setMethod(option.method)} /><Icon aria-hidden="true" /><span><b>{option.label}</b><small>{option.note}</small></span></label>; })}</div>
          <label className="sp-field sp-note"><span>Hinweis an uns (optional)</span><textarea className="fx-field" rows={2} maxLength={500} placeholder="z. B. Start erst ab Montag, bestimmte Region bevorzugt …" value={note} onChange={(event) => setNote(event.target.value)} /></label>
        </section>
      </div>

      <aside className="surface-panel sp-summary" aria-label="Deine Bestellung">
        <h3>Deine Bestellung</h3>
        <p className="sp-sum-name">{product.name}<small>{product.category?.name ?? ""}</small></p>
        <dl>
          <div><dt>Preis je Lead</dt><dd>{euroText(quote.unitPrice)}</dd></div>
          <div><dt>Menge</dt><dd>{openEnded ? "laufend" : count ? leadsText(count) : "–"}</dd></div>
          <div><dt>Gebiet</dt><dd className="sp-sum-area">{quote.geoLabel}</dd></div>
          <div><dt>Zahlung</dt><dd>{chosen ? chosen.label : "–"}</dd></div>
          {quote.interval && <div><dt>Abrechnung</dt><dd>{BILLING_INTERVAL_LABEL[quote.interval]}</dd></div>}
          {quote.net !== null && <><div className="sp-sum-line"><dt>{product.paymentModel === "per_lead" ? "Netto (höchstens)" : "Netto"}</dt><dd>{euroText(quote.net)}</dd></div>
            <div><dt>{taxNote ?? `USt. ${catalog.taxRate.toLocaleString("de-DE")} %`}</dt><dd>{euroText(quote.tax ?? 0)}</dd></div>
            <div className="sp-sum-total"><dt>Gesamt</dt><dd>{euroText(quote.gross ?? 0)}</dd></div></>}
          {quote.net === null && <div className="sp-sum-total"><dt>Je Lead</dt><dd>{euroText(quote.unitPrice)}<small> netto</small></dd></div>}
        </dl>
        {quote.errors.length > 0 && <p className="sp-sum-error" role="alert">{quote.errors[0]}</p>}
        <Button className="flux-button sp-place" disabled={blocked || place.isPending} onClick={submit}><Check /> {place.isPending ? "Wird gebucht …" : "Verbindlich buchen"}</Button>
        <p className="sp-small">{catalog.manualApproval ? "Wir prüfen deine Buchung kurz und schalten sie frei. " : "Die Lieferung startet sofort. "}{product.paymentModel === "prepaid" ? "Die Rechnung kommt als PDF unter „Rechnungen“." : INTERVAL_INVOICE_TEXT[quote.interval ?? "monthly"]}</p>
      </aside>
    </div>
  </div>;
}

function Success({ placed, onPurchases, onShop, onOrders, onInvoices }: { placed: Placed & { productName: string; interval: BillingInterval | null }; onPurchases: () => void; onShop: () => void; onOrders?: () => void; onInvoices?: () => void }) {
  const waiting = placed.status === "wartet";
  return <section className="surface-panel sp-done" role="status">
    <span className={`sp-done-mark ${waiting ? "is-wait" : ""}`} aria-hidden="true">{waiting ? <Clock3 /> : <CheckCircle2 />}</span>
    <h2>Bestellung erstellt.</h2>
    <p>{waiting ? <>„{placed.productName}“ wartet kurz auf unsere Freigabe. Den Stand siehst du unter „Meine Käufe“.</> : <>„{placed.productName}“ läuft{placed.orderNumber ? <> als Bestellung <b>{placed.orderNumber}</b></> : null} – die Leads kommen ab jetzt automatisch zu dir.</>}</p>
    {placed.invoiceNumber && <p className="sp-done-invoice"><Receipt aria-hidden="true" /> Rechnung <b>{placed.invoiceNumber}</b> liegt als PDF unter „Rechnungen“.</p>}
    {!placed.invoiceNumber && placed.interval && <p className="sp-done-invoice"><CalendarClock aria-hidden="true" /> {INTERVAL_INVOICE_TEXT[placed.interval]}</p>}
    <div className="sp-done-actions"><Button className="flux-button" onClick={onPurchases}><Receipt /> Meine Käufe</Button>{!waiting && onOrders && <Button variant="outline" onClick={onOrders}><PackageCheck /> Zu den Bestellungen</Button>}{placed.invoiceNumber && onInvoices && <Button variant="outline" onClick={onInvoices}><FileText /> Rechnung ansehen</Button>}<Button variant="ghost" onClick={onShop}><ShoppingBag /> Weiter einkaufen</Button></div>
  </section>;
}

/* ------------------------------------------------------------------ Meine Käufe */
function Purchases({ rows, loading, error, showNumbers, invoicesAllowed, onShop }: { rows: Purchase[]; loading: boolean; error: string | null; showNumbers: boolean; invoicesAllowed: boolean; onShop: () => void }) {
  const utils = trpc.useUtils();
  const cancel = trpc.leadops.cancelShopOrder.useMutation({ onSuccess: async (result) => { await Promise.all([utils.leadops.myShopOrders.invalidate(), utils.leadops.customerOrders.invalidate()]); toast.success(result.status === "storniert" ? "Erledigt." : "Gespeichert."); }, onError: (problem) => toast.error(problem.message) });
  const download = async (id: number) => { try { const file = await utils.leadops.customerInvoicePdf.fetch({ id }); const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0)); const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); const link = document.createElement("a"); link.href = url; link.download = file.fileName; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500); } catch (problem) { toast.error(problem instanceof Error ? problem.message : "Die Rechnung konnte nicht geladen werden."); } };
  const stop = async (row: Purchase) => { const waiting = row.status === "wartet"; if (await confirmAction(waiting ? `Buchung „${row.productName}“ zurückziehen?` : `Laufende Buchung „${row.productName}“ beenden? Danach kommen keine neuen Leads mehr.`, { confirmLabel: waiting ? "Zurückziehen" : "Beenden", danger: true })) cancel.mutate({ id: row.id }); };
  const payState = (row: Purchase) => row.status === "wartet" ? "nach der Freigabe" : row.invoice ? (row.invoice.status === "bezahlt" ? "Bezahlt" : row.invoice.status === "storniert" ? "Storniert" : "Zahlung offen") : row.paymentModel === "per_lead" ? `${BILLING_INTERVAL_WORD[row.billingInterval ?? "monthly"]} je Lead` : row.status === "aktiv" ? "Rechnung folgt" : "–";
  return <section className="surface-panel em-log sp-purchases" aria-label="Meine Käufe">
    <div className="em-log-head"><div><h2>Meine Käufe</h2><p>{rows.length ? `${rows.length} ${rows.length === 1 ? "Buchung" : "Buchungen"} – die neueste steht oben.` : "Hier stehen deine Buchungen aus dem Shop."}</p></div></div>
    {loading ? <p className="em-loading">Wird geladen …</p> : error ? <p className="em-loading is-bad">{error}</p> : !rows.length ? <div className="em-empty"><span className="em-empty-icon" aria-hidden="true"><Receipt /></span><b>Noch nichts gekauft</b><p>Im Shop findest du die Lead-Pakete, die für dich freigeschaltet sind.</p><Button size="sm" className="flux-button" onClick={onShop}><ShoppingBag /> Zum Shop</Button></div> :
      <div className="overflow-x-auto"><table className="em-table sp-table"><thead><tr><th>Datum</th><th>Produkt</th><th>Gebiet</th><th className="sp-num">Menge</th><th className="sp-num">Betrag</th><th>Zahlung</th><th>Stand</th><th className="em-th-actions"><span className="sr-only">Aktionen</span></th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}>
          <td><span className="em-when"><b>{day(row.createdAt)}</b><small>{row.orderNumber ?? "–"}</small></span></td>
          <td><span className="em-subject"><b>{row.productName}</b><small className="em-kind">{PAYMENT_MODEL_LABEL[row.paymentModel]} · {euroText(row.unitPrice)} je Lead</small></span></td>
          <td><span className="sp-area">{row.geoLabel}</span></td>
          <td className="sp-num">{row.quantity ? row.quantity.toLocaleString("de-DE") : "laufend"}</td>
          <td className="sp-num"><span className="em-when"><b>{row.netAmount !== null ? (showNumbers ? euroText(row.netAmount) : "•••") : "je Lead"}</b><small>{row.netAmount !== null ? "netto" : ""}</small></span></td>
          <td><span className="em-when"><b>{PAYMENT_METHOD_LABEL[row.paymentMethod]}</b><small>{payState(row)}</small></span></td>
          <td><span className="sp-state"><span className="lp-status" style={catPill(SHOP_STATUS_COLOR[row.state])}><i />{row.stateLabel}</span>{row.progress !== null && row.state !== "wartet" && row.state !== "abgelehnt" && <span className="sp-progress" aria-hidden="true"><i style={{ width: `${row.progress}%` }} /></span>}{row.decisionNote && (row.state === "abgelehnt" || row.state === "storniert") && <small>{row.decisionNote}</small>}</span></td>
          <td><span className="em-actions">{row.invoice && invoicesAllowed && <Button size="sm" variant="outline" onClick={() => void download(row.invoice!.id)} title={`Rechnung ${row.invoice.number}`}><Download /> PDF</Button>}{(row.status === "wartet" || (row.status === "aktiv" && row.paymentModel === "per_lead" && row.state === "aktiv")) && <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => void stop(row)}>{row.status === "wartet" ? "Zurückziehen" : "Beenden"}</Button>}</span></td>
        </tr>)}</tbody></table></div>}
  </section>;
}
