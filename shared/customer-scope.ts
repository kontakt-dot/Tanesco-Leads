/**
 * v432 – Kunden-Filter im Dashboard (Wunsch: „ich will hier noch einen Filter haben, sodass man Firmenkunden und Plattformen auswählen kann
 * und auch einen Firmenkunden oder mehrere Kunden oder mehrere Plattformen und halt nur einen“).
 *
 * Ein Kunde ist ein Firmenkunde oder eine Plattform (Aroundhome, WattFox …). Erkannt wird er wie bei „Umsatz aus Firmenkunden“ (v400) und im
 * Reiter „Firmenkunden“ (v409): an der Nummer seines Käufer-Kontos oder an seinem Namen, ohne Groß-/Kleinschreibung. Ein Kunde heißt wie in
 * seinen Auslieferungen (meist die Firma); der Name seines Kontos oder seiner Bestellung zählt als zweiter Name.
 *
 * Die Wahl: `null` = alle Kunden. Sonst je Seite „alle“ oder die gewählten Kunden – z. B. alle Firmenkunden und dazu eine Plattform.
 * Rein rechnend: Server und Vorschau geben dieselben Zeilen hinein.
 */
export type CustomerKind = "firma" | "plattform";
export type CustomerScope = { firms: "alle" | string[]; platforms: "alle" | string[] };
export type CustomerOption = { key: string; kind: CustomerKind; name: string; userIds: number[]; aliases: string[] };
/** Woran eine Plattform zu erkennen ist – dieselbe Liste wie beim Umsatz aus Plattformen (computePlatformMoney) */
export type PlatformIdentity = { buyerUserIds: number[]; buyerNames: string[] };
export type CustomerRow = { buyerName?: string | null; buyerUserId?: number | null };
export type CustomerMatcher = (row: CustomerRow) => boolean;

export const customerKey = (name: string | null | undefined) => (name ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const cleanName = (name: string | null | undefined) => (name ?? "").replace(/\s+/g, " ").trim();
const validUser = (id: number | null | undefined): id is number => typeof id === "number" && Number.isInteger(id) && id > 0;

/** Keine Einschränkung: nichts gewählt oder beide Seiten ganz. */
export const isAllCustomers = (scope: CustomerScope | null | undefined): boolean => !scope || (scope.firms === "alle" && scope.platforms === "alle") || (Array.isArray(scope.firms) && !scope.firms.length && Array.isArray(scope.platforms) && !scope.platforms.length);

export type CustomerSources = {
  platforms: PlatformIdentity;
  /** Konten der Plattformen (mit Rückmeldung): Käufer und Name des Anbieters */
  platformAccounts?: Array<{ buyerUserId: number | null; buyerName: string | null; providerName: string }>;
  /** wer etwas bekam – je Auslieferung (doppelte Einträge stören nicht) */
  deliveries: CustomerRow[];
  /** Bestellungen: Käufer laut Bestellung (seit v423 der Firmenname) */
  orders?: CustomerRow[];
  /** Käufer-Konten; ohne Auslieferung erscheinen nur aktive */
  buyers?: Array<{ userId: number; name: string | null; company?: string | null; active?: boolean }>;
};

/**
 * Die Kunden für die Auswahl: Firmenkunden zuerst, dann Plattformen – je Seite nach Namen. Ein Kunde = ein Konto bzw. ein Name;
 * Auslieferungen, Bestellungen und Konten desselben Käufers landen über die Kontonummer beim selben Kunden.
 */
export function customerOptions(input: CustomerSources): CustomerOption[] {
  const platformIds = new Set(input.platforms.buyerUserIds); const platformNames = new Set(input.platforms.buyerNames.map(customerKey).filter(Boolean));
  const isPlatform = (userId: number | null | undefined, ...names: Array<string | null | undefined>) => (validUser(userId) && platformIds.has(userId)) || names.some((name) => platformNames.has(customerKey(name)));
  type Group = { key: string; kind: CustomerKind; name: string; userIds: Set<number>; aliases: Set<string>; providers: Set<string> };
  const groups = new Map<string, Group>(); const keyByUser = new Map<number, string>(); const keyByAlias = new Map<string, string>();
  const add = (kind: CustomerKind, userId: number | null | undefined, names: Array<string | null | undefined>, provider?: string) => {
    const keys = names.map(customerKey).filter(Boolean); const display = names.map(cleanName).find(Boolean) ?? "";
    // derselbe Kunde: zuerst über das Konto, dann über einen bekannten Namen
    const key = (validUser(userId) ? keyByUser.get(userId) : undefined) ?? keys.map((name) => keyByAlias.get(name)).find(Boolean) ?? keys[0];
    if (!key) return;
    let group = groups.get(key);
    if (!group) { group = { key, kind, name: display || key, userIds: new Set(), aliases: new Set(), providers: new Set() }; groups.set(key, group); }
    if (kind === "plattform") group.kind = "plattform"; if (provider?.trim()) group.providers.add(provider.trim()); // eine Plattform bleibt Plattform, auch wenn ein Teil der Zeilen sie nicht als solche kennt
    for (const name of keys) { group.aliases.add(name); if (!keyByAlias.has(name)) keyByAlias.set(name, key); }
    if (validUser(userId)) { group.userIds.add(userId); if (!keyByUser.has(userId)) keyByUser.set(userId, key); }
  };
  // Auslieferungen zuerst: Ein Kunde heißt wie in seinen Auslieferungen
  for (const row of input.deliveries) add(isPlatform(row.buyerUserId, row.buyerName) ? "plattform" : "firma", row.buyerUserId, [row.buyerName]);
  for (const row of input.orders ?? []) { if (!customerKey(row.buyerName) && !(validUser(row.buyerUserId) && keyByUser.has(row.buyerUserId))) continue; add(isPlatform(row.buyerUserId, row.buyerName) ? "plattform" : "firma", row.buyerUserId, [row.buyerName]); }
  for (const buyer of input.buyers ?? []) {
    const known = keyByUser.has(buyer.userId);
    if (!known && buyer.active === false) continue; // ausgeschaltete Käufer ohne Auslieferung stehen nicht in der Auswahl
    add(isPlatform(buyer.userId, buyer.company, buyer.name) ? "plattform" : "firma", buyer.userId, [buyer.company, buyer.name]);
    // v567 (Bild vom 28.12., 16:03: „Hab Hyper Energie den Namen geändert, das wurde hier nicht übernommen“): Hat das Käufer-Konto einen Firmennamen,
    // heißt der Kunde so – auch wenn ältere Auslieferungen noch den alten Namen tragen. Die alten Namen bleiben zweite Namen (Filter, Kontingente).
    const company = cleanName(buyer.company); const group = groups.get(keyByUser.get(buyer.userId) ?? "");
    if (company && group) group.name = company;
  }
  // Konten der Plattformen zuletzt: Der Name des Anbieters (z. B. „WattFox“) ist kein zweiter Name eines Käufers – mehrere Käufer können dieselbe
  // Plattform haben. Nur ein Konto ganz ohne Käufer heißt wie der Anbieter.
  for (const account of input.platformAccounts ?? []) add("plattform", account.buyerUserId, [account.buyerName || (validUser(account.buyerUserId) ? null : account.providerName)], account.providerName);
  // Eine Plattform, deren Käufer anders heißt als der Anbieter, trägt den Anbieter dazu („Sonnenwerk Süd · WattFox“)
  const nameOf = (group: Group) => { const providers = Array.from(group.providers).filter((provider) => !customerKey(group.name).includes(customerKey(provider))); return group.kind === "plattform" && providers.length ? `${group.name} · ${providers.join(", ")}` : group.name; };
  return Array.from(groups.values()).map((group) => ({ key: group.key, kind: group.kind, name: nameOf(group), userIds: Array.from(group.userIds), aliases: Array.from(group.aliases) }))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "firma" ? -1 : 1) || a.name.localeCompare(b.name, "de"));
}

/** Nur gültige Schlüssel behalten; leer oder alles gewählt = alle Kunden (null). */
export function normalizeCustomerScope(scope: CustomerScope | null | undefined, options: Array<Pick<CustomerOption, "key" | "kind">>): CustomerScope | null {
  if (!scope) return null;
  const keysOf = (kind: CustomerKind) => options.filter((option) => option.kind === kind).map((option) => option.key);
  const side = (value: "alle" | string[], kind: CustomerKind): "alle" | string[] => { if (value === "alle") return "alle"; const all = keysOf(kind); const kept = Array.from(new Set(value.filter((key) => all.includes(key)))); return all.length > 0 && kept.length === all.length ? "alle" : kept; };
  const next = { firms: side(scope.firms, "firma"), platforms: side(scope.platforms, "plattform") };
  return isAllCustomers(next) ? null : next;
}

/** Gehört ein Käufer zur Wahl? `null`, wenn alle Kunden zählen (dann nichts filtern). */
export function customerMatcher(scope: CustomerScope | null | undefined, options: CustomerOption[], platforms: PlatformIdentity): CustomerMatcher | null {
  if (isAllCustomers(scope)) return null;
  const byUser = new Map<number, CustomerOption>(); const byAlias = new Map<string, CustomerOption>();
  for (const option of options) { for (const id of option.userIds) if (!byUser.has(id)) byUser.set(id, option); for (const alias of option.aliases) if (!byAlias.has(alias)) byAlias.set(alias, option); }
  const platformIds = new Set(platforms.buyerUserIds); const platformNames = new Set(platforms.buyerNames.map(customerKey).filter(Boolean));
  const firms = scope!.firms === "alle" ? null : new Set(scope!.firms); const picked = scope!.platforms === "alle" ? null : new Set(scope!.platforms);
  return (row) => {
    // zuerst der Name (wie „Umsatz aus Firmenkunden“ und der Reiter „Firmenkunden“), dann das Konto – z. B. wenn die Auslieferung den Namen der Person trägt
    const option = byAlias.get(customerKey(row.buyerName)) ?? (validUser(row.buyerUserId) ? byUser.get(row.buyerUserId) : undefined);
    const kind: CustomerKind = option?.kind ?? ((validUser(row.buyerUserId) && platformIds.has(row.buyerUserId)) || platformNames.has(customerKey(row.buyerName)) ? "plattform" : "firma");
    if (kind === "plattform") return !picked || Boolean(option && picked.has(option.key));
    return !firms || Boolean(option && firms.has(option.key));
  };
}
/** Käufer eines Plattform-Kontos für den Filter: sein Name, sonst (Konto ganz ohne Käufer) der Name des Anbieters. */
export function accountBuyer(account: { buyerUserId?: number | null; buyerName?: string | null; providerName: string }): CustomerRow {
  return { buyerName: account.buyerName || (validUser(account.buyerUserId) ? null : account.providerName), buyerUserId: account.buyerUserId ?? null };
}
/** v434: Ist ein Käufer eine Plattform? An seinem Konto oder an einem seiner Namen – wie im Dashboard (Kunden-Filter, Kacheln, Reiter). */
export function isPlatformCustomer(platforms: PlatformIdentity, userId: number | null | undefined, ...names: Array<string | null | undefined>): boolean {
  const known = new Set(platforms.buyerNames.map(customerKey).filter(Boolean));
  return (validUser(userId) && platforms.buyerUserIds.includes(userId)) || names.some((name) => Boolean(customerKey(name)) && known.has(customerKey(name)));
}
/** Mehrere Namen derselben Zeile (z. B. Käufer der Auslieferung und Käufer der Bestellung): einer genügt. */
export const matchesAny = (match: CustomerMatcher, buyerUserId: number | null | undefined, ...names: Array<string | null | undefined>) => names.some((name) => customerKey(name) && match({ buyerName: name, buyerUserId })) || (validUser(buyerUserId) && match({ buyerName: null, buyerUserId }));

/** Welche Seiten die Wahl umfasst – für die Kacheln („keine Plattform gewählt“). */
export function customerSides(scope: CustomerScope | null | undefined): { firms: boolean; platforms: boolean } {
  if (isAllCustomers(scope)) return { firms: true, platforms: true };
  return { firms: scope!.firms === "alle" || scope!.firms.length > 0, platforms: scope!.platforms === "alle" || scope!.platforms.length > 0 };
}

/** Kurz in Worten, was gewählt ist: „Alle Kunden“, „Alle Firmenkunden“, „Aroundhome“, „Alle Firmenkunden + WattFox“, „4 Kunden“. */
export function customerScopeLabel(scope: CustomerScope | null | undefined, options: Array<Pick<CustomerOption, "key" | "kind" | "name">>): string {
  if (isAllCustomers(scope)) return "Alle Kunden";
  const nameOf = (key: string) => options.find((option) => option.key === key)?.name ?? key;
  const { firms, platforms } = scope!;
  if (firms === "alle" || platforms === "alle") {
    const whole = firms === "alle" ? "Alle Firmenkunden" : "Alle Plattformen";
    const rest = (firms === "alle" ? platforms : firms) as string[]; const restWord = firms === "alle" ? (rest.length === 1 ? "Plattform" : "Plattformen") : "Firmenkunden";
    return !rest.length ? whole : rest.length === 1 ? `${whole} + ${nameOf(rest[0])}` : `${whole} + ${rest.length} ${restWord}`;
  }
  const single = [...firms, ...platforms];
  return single.length <= 2 ? single.map(nameOf).join(", ") : `${single.length} Kunden`;
}

/** Auswahl umschalten wie bei den Sparten: ein Kunde, eine ganze Seite oder alles. Leer = alle Kunden (null). */
export function toggleCustomer(scope: CustomerScope | null, options: Array<Pick<CustomerOption, "key" | "kind">>, pick: { kind: CustomerKind; key: string | "alle" }): CustomerScope | null {
  const side = pick.kind === "firma" ? "firms" : "platforms";
  const current: CustomerScope = scope ?? { firms: [], platforms: [] };
  const all = options.filter((option) => option.kind === pick.kind).map((option) => option.key);
  let value = current[side];
  if (pick.key === "alle") value = value === "alle" ? [] : "alle";
  else if (value === "alle") value = all.filter((key) => key !== pick.key);
  else value = value.includes(pick.key) ? value.filter((key) => key !== pick.key) : [...value, pick.key];
  return normalizeCustomerScope({ ...current, [side]: value }, options);
}

/** Ist ein Kunde (oder eine ganze Seite) gewählt? Bei „alle Kunden“ ist nichts einzeln angehakt – wie bei den Sparten. */
export function customerPicked(scope: CustomerScope | null | undefined, kind: CustomerKind, key: string | "alle"): boolean | "teils" {
  if (isAllCustomers(scope)) return false;
  const value = kind === "firma" ? scope!.firms : scope!.platforms;
  if (key === "alle") return value === "alle" ? true : value.length ? "teils" : false;
  return value === "alle" || value.includes(key);
}
