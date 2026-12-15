/**
 * v515 (Wunsch vom 15.12., 13:29: „kannst du alles bauen ohne dass ich was machen muss?“): „ergoflix einrichten“ mit einem Klick.
 * Legt an, was fehlt – und nimmt, was schon da ist (zweimal klicken legt nichts doppelt an):
 *  1. die Lead-Kategorien „Elektrorollstühle“ und „Rollatoren“ mit allen Feldern, die ergoflix will,
 *  2. den Kunden „ergoflix Group GmbH“ mit Zugang für den Ansprechpartner (für den Link zum Reklamieren),
 *  3. je Kategorie eine Auslieferung mit dem Preis je Lead (unbegrenzt, erst ausgeschaltet – eingeschaltet wird nach dem OK von ergoflix),
 *  4. je Kategorie eine Schnittstelle: Adresse von ergoflix, Vorlage mit genau ihren Feldnamen und Formaten, exklusiv, Preis und Link zum Reklamieren,
 *     Werte-Ersetzungen (z. B. „Pflegegrad 3“ → „3“) und die Regel „3 Versuche im Abstand von 5 Minuten“.
 * Die Schritte laufen über dieselben Funktionen wie die Seiten der Software (Kategorien, Kunden, Auslieferung, Integration) – im Betrieb und in der Vorschau.
 * Die Adresse von ergoflix ist vertraulich: Sie steht nur in der Schnittstelle, nie im Lead-Log, in Texten oder in Meldungen.
 */
import { ERGOFLIX_CATEGORIES, ERGOFLIX_COMPANY, ERGOFLIX_FIELDS, ERGOFLIX_VALUE_MAPPINGS, ergoflixProductOf, ergoflixTemplate, type ErgoflixProduct } from "./ergoflix";
import { QUICK_RETRY_POLICY } from "./delivery-retry";

const WEEK = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

type Category = { id: number; name: string; shortcode: string };
type Member = { membershipId: number; userId: number; company?: string | null; email?: string | null; partnerType?: string | null; status?: string | null };
type Order = { id: number; name?: string | null; buyerName?: string | null; categoryId?: number | null; status?: string | null };
type Endpoint = { id: number; categoryId: number; enabled: boolean; method: "POST" | "PUT" | "PATCH"; url: string; sourceFilterMode: "alle" | "nur" | "ausser"; sourceSupplierIds: number[]; fieldFilters: Array<{ field: string; op: "gleich" | "enthaelt"; value: string }>; headers: Array<{ name: string; value: string }>; authEnabled: boolean; auth: unknown; rotate: boolean };

/** Die Aufrufe, die die Einrichtung braucht – im Browser über die Schnittstelle der Software, in Tests direkt. */
export type ErgoflixApi = {
  listCategories(): Promise<Category[]>;
  createCategoryFromBuilder(input: { draft: { name: string; shortcode: string; offerDescription: string; fields: Array<{ label: string; fieldKey: string; fieldType: string; options: string[]; required: boolean; description: string }>; mappings: never[]; assumptions: string[]; reviewNotes: string[] }; saveAsTemplate: boolean }): Promise<{ categoryId: number }>;
  listCategoryFields(input: { categoryId: number }): Promise<Array<{ fieldKey: string }>>;
  addCategoryField(input: { categoryId: number; label: string; fieldKey: string; fieldType: "text" | "zahl" | "auswahl" | "ja_nein" | "datum" | "notiz"; options?: string[]; required: boolean; visible: boolean; sortOrder: number }): Promise<unknown>;
  listMembers(): Promise<Member[]>;
  createMember(input: { firstName: string; lastName: string; company: string; email: string; password: string; kind: "benutzer"; status: "aktiv"; welcomeMail: boolean }): Promise<{ membershipId: number; userId: number }>;
  listOrders(): Promise<Order[]>;
  createOrder(input: { name: string; buyerName: string; categoryId: number; quantity: null; unitPrice: number; status: "offen" | "aktiv" | "pausiert" }): Promise<{ orderId: number; orderNumber: string }>;
  saveOrderWorkspace(input: Record<string, unknown>): Promise<unknown>;
  setOrderWorkspaceActive(input: { orderId: number; active: boolean }): Promise<unknown>;
  getMemberIntegration(input: { membershipId: number }): Promise<{ endpoints: Endpoint[] }>;
  saveDeliveryEndpoint(input: Record<string, unknown>): Promise<{ id: number }>;
};

export type ErgoflixSetupInput = {
  /** Adresse von ergoflix (vertraulich – trägt der Nutzer selbst ein) */ url: string;
  /** Preis je Lead in Euro */ price: number;
  /** Ansprechpartner bei ergoflix – bekommt den Zugang (für den Link zum Reklamieren) */ contactEmail: string; contactFirstName: string; contactLastName: string;
  /** Bekommt ergoflix die Leads allein? („exclusive“: true) */ exclusive: boolean;
  /** Passwort für den neuen Zugang (nur, wenn der Kunde neu angelegt wird) */ password: string;
  /** Zugang per Willkommensmail schicken */ welcomeMail: boolean;
  /** Auslieferungen gleich einschalten (sonst erst nach dem OK von ergoflix) */ activate: boolean;
};
export type ErgoflixStep = { what: string; done: "neu" | "da" | "geändert" };
export type ErgoflixSetupResult = { membershipId: number; userId: number; createdMember: boolean; categories: Array<{ product: ErgoflixProduct; id: number; name: string }>; orders: Array<{ product: ErgoflixProduct; id: number; active: boolean }>; endpoints: Array<{ product: ErgoflixProduct; id: number; categoryId: number }>; steps: ErgoflixStep[] };

/** Prüft die Angaben im Fenster – die Antwort ist der erste Fehler in Worten, sonst null. */
export function ergoflixSetupProblem(input: Pick<ErgoflixSetupInput, "url" | "price" | "contactEmail" | "contactFirstName" | "contactLastName">) {
  const url = input.url.trim();
  if (!url) return "Bitte die Adresse von ergoflix eintragen (aus ihrer Beschreibung, beginnt mit https://).";
  if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) return "Die Adresse muss mit https:// beginnen und darf keine Leerzeichen enthalten.";
  if (/https?:\/\/.*https?:\/\//.test(url)) return "In dem Feld stehen zwei Adressen hintereinander – bitte nur die von ergoflix stehen lassen.";
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price > 100000) return "Bitte den Preis je Lead in Euro eintragen (z. B. 45).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.contactEmail.trim())) return "Bitte die E-Mail des Ansprechpartners bei ergoflix eintragen – er bekommt den Zugang zum Reklamieren.";
  if (!input.contactFirstName.trim() || !input.contactLastName.trim()) return "Bitte Vor- und Nachname des Ansprechpartners eintragen.";
  return null;
}

/** Freies Kürzel für eine neue Kategorie (EROLL, sonst EROLL2 …). */
const freeShortcode = (wanted: string, taken: Set<string>) => { if (!taken.has(wanted)) return wanted; for (let n = 2; n < 100; n += 1) if (!taken.has(`${wanted}${n}`)) return `${wanted}${n}`; return `${wanted}${Date.now() % 1000}`; };
const isErgoflix = (value: string | null | undefined) => /ergoflix/i.test(value ?? "");

export async function setupErgoflix(api: ErgoflixApi, input: ErgoflixSetupInput): Promise<ErgoflixSetupResult> {
  const problem = ergoflixSetupProblem(input); if (problem) throw new Error(problem);
  const steps: ErgoflixStep[] = [];
  // 1. Lead-Kategorien – vorhandene am Namen erkennen (auch „Elektrorollstuhl“, „E-Rollstühle“, „Rollator“)
  const existing = await api.listCategories();
  const taken = new Set(existing.map((category) => category.shortcode.toUpperCase()));
  const categories: ErgoflixSetupResult["categories"] = [];
  for (const plan of ERGOFLIX_CATEGORIES) {
    const found = existing.find((category) => ergoflixProductOf(category.name) === plan.product);
    if (found) {
      // vorhandene Kategorie: fehlende Felder von ergoflix ergänzen (vorhandene bleiben, wie sie sind)
      const have = new Set((await api.listCategoryFields({ categoryId: found.id })).map((field) => field.fieldKey));
      const missing = ERGOFLIX_FIELDS.filter((field) => !have.has(field.fieldKey));
      for (let index = 0; index < missing.length; index += 1) { const field = missing[index]; await api.addCategoryField({ categoryId: found.id, label: field.label, fieldKey: field.fieldKey, fieldType: field.fieldType, ...(field.options.length ? { options: [...field.options] } : {}), required: false, visible: true, sortOrder: have.size + index }); }
      categories.push({ product: plan.product, id: found.id, name: found.name });
      steps.push(missing.length ? { what: `Lead-Kategorie „${found.name}“ – ${missing.length === 1 ? "1 Feld" : `${missing.length} Felder`} von ergoflix ergänzt`, done: "geändert" } : { what: `Lead-Kategorie „${found.name}“`, done: "da" });
      continue;
    }
    const shortcode = freeShortcode(plan.shortcode, taken); taken.add(shortcode);
    const created = await api.createCategoryFromBuilder({ draft: { name: plan.name, shortcode, offerDescription: plan.offerDescription, fields: ERGOFLIX_FIELDS.map((field) => ({ ...field, options: [...field.options] })), mappings: [], assumptions: [], reviewNotes: [] }, saveAsTemplate: false });
    categories.push({ product: plan.product, id: created.categoryId, name: plan.name }); steps.push({ what: `Lead-Kategorie „${plan.name}“ mit ${ERGOFLIX_FIELDS.length} Feldern`, done: "neu" });
  }
  // 2. Kunde – vorhandenen ergoflix-Käufer nehmen (Firma oder E-Mail), sonst anlegen
  const members = await api.listMembers();
  const email = input.contactEmail.trim().toLowerCase();
  const known = members.find((member) => member.partnerType === "käufer" && member.status !== "deaktiviert" && (isErgoflix(member.company) || (member.email ?? "").toLowerCase() === email)) ?? null;
  let membershipId: number; let userId: number; let createdMember = false;
  if (known) { membershipId = known.membershipId; userId = known.userId; steps.push({ what: `Kunde „${known.company || ERGOFLIX_COMPANY}“`, done: "da" }); }
  else {
    const created = await api.createMember({ firstName: input.contactFirstName.trim(), lastName: input.contactLastName.trim(), company: ERGOFLIX_COMPANY, email, password: input.password, kind: "benutzer", status: "aktiv", welcomeMail: input.welcomeMail });
    membershipId = created.membershipId; userId = created.userId; createdMember = true;
    steps.push({ what: `Kunde „${ERGOFLIX_COMPANY}“ mit Zugang${input.welcomeMail ? " (Willkommensmail geht raus)" : ""}`, done: "neu" });
  }
  const buyerName = known?.company || ERGOFLIX_COMPANY;
  // 3. Auslieferungen – je Kategorie eine, unbegrenzt, mit dem Preis je Lead
  const orders = await api.listOrders();
  const orderResults: ErgoflixSetupResult["orders"] = [];
  for (const category of categories) {
    const found = orders.find((order) => order.categoryId === category.id && isErgoflix(order.buyerName) && order.status !== "storniert" && order.status !== "erfüllt");
    let orderId: number;
    const name = `ergoflix ${category.name}`;
    if (found) { orderId = found.id; steps.push({ what: `Auslieferung „${found.name || name}“`, done: "da" }); }
    else {
      orderId = (await api.createOrder({ name, buyerName, categoryId: category.id, quantity: null, unitPrice: input.price, status: "pausiert" })).orderId;
      await api.saveOrderWorkspace({ orderId, name, buyerName, buyerUserId: userId, categoryId: category.id, categoryIds: [category.id], quantity: null, unitPrice: input.price, supplierId: null, supplierMode: "alle", supplierIds: [], compensateClaims: true, priority: 1, startsAt: null, endsAt: null, ongoing: true, deliveryDays: WEEK, deliveryArea: "landesweit", pauses: [], advancedFilters: { minAgeDays: null, maxLeadPrice: null, postcodes: null } });
      steps.push({ what: `Auslieferung „${name}“ (${input.price.toFixed(2).replace(".", ",")} € je Lead, ohne Obergrenze)`, done: "neu" });
    }
    if (input.activate || !found) await api.setOrderWorkspaceActive({ orderId, active: input.activate });
    orderResults.push({ product: category.product, id: orderId, active: input.activate || (found?.status === "aktiv") });
  }
  // 4. Schnittstellen – je Kategorie eine; eine vorhandene bekommt Adresse, Vorlage, Werte-Ersetzungen und die Regel „3 Versuche“
  const integration = await api.getMemberIntegration({ membershipId });
  const endpoints: ErgoflixSetupResult["endpoints"] = [];
  for (const category of categories) {
    const found = integration.endpoints.find((endpoint) => endpoint.categoryId === category.id);
    const base = found ? { id: found.id, sourceFilterMode: found.sourceFilterMode, sourceSupplierIds: found.sourceSupplierIds, fieldFilters: found.fieldFilters, headers: found.headers, authEnabled: found.authEnabled, auth: found.auth, rotate: found.rotate } : { sourceFilterMode: "alle", sourceSupplierIds: [], fieldFilters: [], headers: [], authEnabled: false, auth: null, rotate: false };
    const saved = await api.saveDeliveryEndpoint({ membershipId, ...base, categoryId: category.id, enabled: true, method: "POST", url: input.url.trim(), bodyTemplate: ergoflixTemplate(category.product, { exclusive: input.exclusive }), omitAutoFields: true, valueMappings: ERGOFLIX_VALUE_MAPPINGS.map((mapping) => ({ ...mapping })), retryPolicy: QUICK_RETRY_POLICY });
    endpoints.push({ product: category.product, id: saved.id || found?.id || 0, categoryId: category.id });
    steps.push({ what: `Schnittstelle für „${category.name}“ (Vorlage ergoflix, ${input.exclusive ? "exklusiv" : "nicht exklusiv"}, 3 Versuche im Abstand von 5 Minuten)`, done: found ? "geändert" : "neu" });
  }
  return { membershipId, userId, createdMember, categories, orders: orderResults, endpoints, steps };
}

/** Sicheres Passwort für den neuen Zugang (Groß-, Kleinbuchstaben, Ziffern, Sonderzeichen; ohne leicht verwechselbare Zeichen). */
export function ergoflixPassword(random: (max: number) => number = (max) => Math.floor(Math.random() * max)) {
  const groups = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!#%+=?"];
  const all = groups.join("");
  const chars = [...groups.map((group) => group[random(group.length)]), ...Array.from({ length: 12 }, () => all[random(all.length)])];
  for (let index = chars.length - 1; index > 0; index -= 1) { const swap = random(index + 1); [chars[index], chars[swap]] = [chars[swap], chars[index]]; }
  return chars.join("");
}
