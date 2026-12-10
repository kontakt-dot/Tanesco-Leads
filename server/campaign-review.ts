/**
 * KI-Versand: Die KI schreibt JEDE E-Mail einer Kampagne einzeln – für jeden Kontakt und jeden Schritt des Ablaufs
 * (Erst-E-Mail und Nachfass-Mails), im gewählten Ansatz (Drittanbieter oder individueller Vorschlag). Zwei Betriebsarten:
 * „freigabe“ = du liest jeden Entwurf unter „Freigeben“ und schickst ihn los; „auto“ = die KI schreibt im Hintergrund
 * und der Versand läuft sofort weiter (ist die KI nicht erreichbar, wartet die E-Mail – nie still die Vorlage). „aus“ = Vorlagen wie früher.
 * Dazu das Tageslimit für alle Kampagnen zusammen (Standard 80 E-Mails am Tag).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { categoryFields, emailCampaignEvents, emailCampaignRecipients, emailCampaigns, leadCategories, leadTagAssignments, leads, mailSettings, tags } from "../drizzle/schema";
import { audienceLists, kiModusOf, stopsOnReply } from "../shared/email-campaigns";
import { nextEmailOf } from "../shared/follow-up-plan";
import { DEFAULT_SPARTE, dropPayFit, fitsSparte, fixQuestionCount, isEnergySparte, mentionsPayFit, mentionsQuestions, numberWord, offerChain, offersForeignLeads, qualifyPhrase, questionCount, questionTopics, resolveSparte, sparteOf, topicsExamples, topicsSentence, withQuestionTopics, withSparte, type Sparte } from "../shared/lead-sparte";
import { extractProfile } from "../shared/lead-finder";
import { cleanDraftText, dropAdPlatforms, giftFollowUp, mentionsBinding, shortParagraphs, PORTAL_RE, smoothQualifyPhrase, withTestOffer, promisedTestLeads, testLeadsFor, testOfferFor, approachLabel, approachOf, LEGACY_APPROACH, DRAFT_APPROACHES, copiesTemplate, dropThirdPartyClaim, fixTreeQuestions, thirdPartyTemplate, contactWay, type DraftApproach, type DraftOption, type EmailNode, blocksToPlainText, dayStartIn, DEFAULT_CAMPAIGN_DAILY_LIMIT, fillPlaceholdersSafe, firstSendNode, kiAnsatzOf, recipientValues, type EmailTree } from "../shared/email-campaigns";
import { extraFieldsOf } from "../shared/cold-list";
import { invokeLLM } from "./_core/llm";
import { readWebsiteText } from "./lead-finder";
import { signatureFor } from "./mail-settings";
import { backgroundAiAllowed } from "./ai-budget";
import type { Db } from "./lead-pipeline";

type Recipient = typeof emailCampaignRecipients.$inferSelect;

export async function campaignDailyLimit(db: Db, tenantId: number): Promise<number> {
  const row = (await db.select({ limit: mailSettings.campaignDailyLimit, warmupEnabled: mailSettings.warmupEnabled, warmupStartedAt: mailSettings.warmupStartedAt }).from(mailSettings).where(eq(mailSettings.tenantId, tenantId)).limit(1))[0];
  const configured = row?.limit && row.limit > 0 ? row.limit : DEFAULT_CAMPAIGN_DAILY_LIMIT;
  if (row?.warmupEnabled) { const { warmupLimit } = await import("./mail-health"); return warmupLimit(row.warmupStartedAt, configured).limit; } // Warmlaufen: Limit steigt Woche für Woche
  return configured;
}
/**
 * Heute gesendete Kampagnen-E-Mails (alle Kampagnen zusammen) – aus dem Versand-Protokoll, das beim Löschen von Kontakten, Empfängern
 * oder Kampagnen nicht schrumpft. So macht Löschen nie Platz für mehr E-Mails am selben Tag (Tageslimit schützt die Absender-Adresse).
 */
export async function sentToday(db: Db, tenantId: number, now = new Date()): Promise<number> {
  const { sentTodayTotal } = await import("./send-log");
  const fromLog = await sentTodayTotal(db, tenantId, now).catch(() => null);
  if (fromLog !== null) return fromLog;
  const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), gte(emailCampaignEvents.createdAt, dayStartIn(now)))); // Notnagel, falls das Protokoll nicht lesbar ist
  return Number(count) || 0;
}
export async function campaignDailyStatus(db: Db, tenantId: number) {
  const row = (await db.select({ limit: mailSettings.campaignDailyLimit, warmupEnabled: mailSettings.warmupEnabled, warmupStartedAt: mailSettings.warmupStartedAt }).from(mailSettings).where(eq(mailSettings.tenantId, tenantId)).limit(1))[0];
  const configured = row?.limit && row.limit > 0 ? row.limit : DEFAULT_CAMPAIGN_DAILY_LIMIT;
  const { warmupLimit } = await import("./mail-health");
  const warmup = row?.warmupEnabled ? warmupLimit(row.warmupStartedAt, configured) : null;
  const limit = warmup ? warmup.limit : configured; const sent = await sentToday(db, tenantId);
  return { limit, sent, left: Math.max(0, limit - sent), configured, warmup: warmup ? { week: warmup.week, done: warmup.done } : null };
}
export async function setCampaignDailyLimit(db: Db, tenantId: number, limit: number) {
  const value = Math.max(1, Math.min(2000, Math.round(limit)));
  const existing = (await db.select({ id: mailSettings.id }).from(mailSettings).where(eq(mailSettings.tenantId, tenantId)).limit(1))[0];
  if (existing) await db.update(mailSettings).set({ campaignDailyLimit: value }).where(eq(mailSettings.id, existing.id));
  else await db.insert(mailSettings).values({ tenantId, campaignDailyLimit: value });
  return { limit: value };
}

type DueRecipient = Pick<Recipient, "nodeId"> & Partial<Pick<Recipient, "status" | "sentCount" | "nextActionAt" | "lastSentAt" | "openedAt" | "clickedAt" | "clickedUrls">> & { sentNodeIds?: string[] | null };
/**
 * Die nächste E-Mail eines Empfängers, der gerade wartet (Wartezeit oder Wenn-Abfrage): welcher Schritt und ab wann – so, wie der
 * Zeitplaner ihn erreichen wird (Wenn-Abfragen mit dem heutigen Stand, schon gesendete Schritte übersprungen). `null` = keine weitere E-Mail.
 */
export function upcomingSend(tree: EmailTree, recipient: DueRecipient, now = Date.now()): { node: Extract<EmailNode, { type: "send" }>; readyAt: Date } | null {
  const next = nextEmailOf(tree, { id: 0, nodeId: recipient.nodeId ?? null, status: recipient.status ?? "wartet", sentCount: recipient.sentCount ?? 1, nextActionAt: recipient.nextActionAt ?? null, lastSentAt: recipient.lastSentAt ?? null, openedAt: recipient.openedAt ?? null, clickedAt: recipient.clickedAt ?? null, repliedAt: null, clickedUrls: (Array.isArray(recipient.clickedUrls) ? recipient.clickedUrls : []) as string[], sentNodeIds: recipient.sentNodeIds ?? null }, now, false);
  const node = next ? tree.nodes.find((item): item is Extract<EmailNode, { type: "send" }> => item.id === next.nodeId && item.type === "send") : null;
  return node ? { node, readyAt: new Date(next!.readyAt) } : null;
}
/**
 * Der Schritt, für den ein Entwurf fällig ist: der aktuelle Schritt des Empfängers (wenn es eine E-Mail ist); steckt er in einer
 * Wartezeit oder Wenn-Abfrage, die nächste E-Mail danach (so lassen sich Follow-ups schon vorab schreiben und freigeben); sonst die erste E-Mail des Ablaufs.
 */
export function dueSendNode(tree: EmailTree, recipient: DueRecipient): Extract<EmailNode, { type: "send" }> | null {
  const current = recipient.nodeId ? tree.nodes.find((node) => node.id === recipient.nodeId) : null;
  if (current && current.type === "send") return current;
  if (current) { const ahead = upcomingSend(tree, recipient); if (ahead) return ahead.node; }
  return firstSendNode(tree);
}
/** Schon gesendete Schritte je Empfänger (dieselbe E-Mail geht nie zweimal raus) – für die Vorhersage der nächsten E-Mail. */
export async function sentNodeMap(db: Db, tenantId: number, recipientIds: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  for (let offset = 0; offset < recipientIds.length; offset += 1000) {
    const chunk = recipientIds.slice(offset, offset + 1000); if (!chunk.length) break;
    const events = await db.select({ recipientId: emailCampaignEvents.recipientId, nodeId: emailCampaignEvents.nodeId }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), inArray(emailCampaignEvents.recipientId, chunk)));
    for (const event of events) if (event.nodeId) { const list = map.get(event.recipientId) ?? []; if (!list.includes(event.nodeId)) list.push(event.nodeId); map.set(event.recipientId, list); }
  }
  return map;
}
async function loadContext(db: Db, tenantId: number, recipient: Recipient, nodeId?: string | null) {
  const campaign = (await db.select().from(emailCampaigns).where(and(eq(emailCampaigns.id, recipient.campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0];
  if (!campaign) throw new Error("Kampagne nicht gefunden.");
  const lead = recipient.leadId ? (await db.select().from(leads).where(and(eq(leads.id, recipient.leadId), eq(leads.tenantId, tenantId))).limit(1))[0] ?? null : null;
  const tree = (campaign.tree ?? { start: null, nodes: [] }) as EmailTree;
  const sentNodeIds = recipient.sentCount > 0 ? (await sentNodeMap(db, tenantId, [recipient.id])).get(recipient.id) ?? [] : [];
  const node = (nodeId ? tree.nodes.find((item): item is Extract<EmailNode, { type: "send" }> => item.id === nodeId && item.type === "send") : null) ?? dueSendNode(tree, { ...recipient, sentNodeIds });
  if (!node) throw new Error("Die Kampagne hat keine E-Mail im Ablauf.");
  const phone = await senderPhone(db, tenantId);
  const values = recipientValues({ firstName: lead?.firstName ?? recipient.name?.split(" ")[0], lastName: lead?.lastName ?? recipient.name?.split(" ").slice(1).join(" "), company: lead?.company ?? recipient.company, city: lead?.city, salutation: (lead?.metadata as { salutation?: string } | null)?.salutation ?? null, email: recipient.email, fields: Object.fromEntries(Object.entries(extraFieldsOf(lead?.metadata)).filter(([key, value]) => !PORTAL_RE.test(key) && !PORTAL_RE.test(String(value ?? "")))), phone }); // Aroundhome-Daten bekommt die KI gar nicht erst zu sehen
  return { campaign, lead, node, values, phone };
}

/** Leadsparte einer Kampagne: eingetragen, sonst erkannt aus Name, Listen der Zielgruppe und Liste des Kontakts. */
/** Liste eines Kontakts aus Sicht der Kampagne: seine Hauptliste nur, wenn sie zur Kampagne gehört – sonst (Kontakt steht in zwei Listen) die Liste der Kampagne. */
export function campaignListOf(campaign: { audience?: unknown }, listName: string | null | undefined): string | null {
  const lists = audienceLists((campaign.audience ?? null) as never);
  if (!lists.length || (listName && lists.includes(listName))) return listName ?? null;
  return lists.length === 1 ? lists[0] : null;
}
export function sparteOfCampaign(campaign: { leadSparte?: string | null; name?: string | null; audience?: unknown }, listName?: string | null): ReturnType<typeof sparteOf> {
  return sparteOf(campaign, [...audienceLists((campaign.audience ?? null) as never), listName ?? ""].filter(Boolean));
}
/** Entwurf ohne KI: die Vorlage mit den Daten des Leads gefüllt. */
function templateDraft(node: NonNullable<ReturnType<typeof firstSendNode>>, values: Record<string, string>) {
  return { subject: fillPlaceholdersSafe(node.subject, values).slice(0, 300), text: blocksToPlainText(node.blocks, values) };
}

/** Webseite eines Kontakts – Regel liegt in shared/website.ts (auch für die Karte „Webseite öffnen“). */
export { websiteOf } from "../shared/website";
import { websiteOf } from "../shared/website";

/** Anweisungen an die KI – auf die Leadsparte der Kampagne zugeschnitten (Hausnotruf-Firmen bekommen Hausnotruf-Texte, nie Wärmepumpen). */
function systemFor(sparte: Sparte, testLeads: number = testLeadsFor(sparte)): string {
  const energy = isEnergySparte(sparte);
  const testWord = testLeads === 10 ? "zehn" : testLeads === 20 ? "zwanzig" : String(testLeads);
  const own = testLeadsFor(sparte); // PV & WP 20, sonst 10
  const promised = testLeads !== own ? ` Diesem Betrieb wurden in der vorigen E-Mail ${testLeads} Test-Leads versprochen – dabei bleibt es: nenne wieder ${testLeads}, nie ${own}.` : "";
  const qualify = qualifyPhrase(sparte); const count = questionCount(sparte); // Hausnotruf 6, Elektrorollstuhl 6, Alarmanlage 8, PV & WP 10 – sonst ohne Zahl
  const countRule = count ? `Bei ${sparte.label} qualifizieren wir mit ${numberWord(count)} Fragen – nenne nie eine andere Zahl, auch wenn Vorlage oder Beispiel eine andere nennen${count !== 10 ? " (z. B. zehn)" : ""}.` : `Für ${sparte.label} nennst du keine Zahl von Fragen – schreibe „anhand gezielter Fragen“.`;
  // Beispiele OHNE Klammern, worum es bei den Fragen geht (feste Punkte je Sparte – neue Sparten: die KI nennt drei passende), danach die Logik-Kette
  const examples = topicsExamples(sparte); const chain = offerChain(sparte);
  const hints = (sparte.hints ?? []).filter(Boolean).slice(0, 12); // Angaben, die wir in den gewählten Lead-Kategorien erfassen
  const hintRule = hints.length ? ` Nimm die drei Punkte aus den Angaben, die wir bei diesen Anfragen erfassen: ${hints.join(", ")} – als ganze, verständliche Wendungen (z. B. „die gewünschte …“, „der geplante …“), nicht als Stichwort.` : "";
  const topicRule = questionTopics(sparte) ? `Direkt nach diesem Satz folgt ein eigener Satz mit Beispielen, was wir abfragen – genau so, ohne Klammern: „${topicsSentence(sparte)}“` : `Direkt nach diesem Satz folgt ein eigener Satz mit drei typischen Punkten, die bei Anfragen zu ${sparte.topic} am Telefon abgefragt werden – ohne Klammern, kurz, konkret und passend zu ${sparte.topic}: „Abgefragt werden beispielsweise …, …, … usw.“${hintRule}`;
  const chainRule = `Danach kommt die Logik-Kette, wörtlich oder sehr nah daran: „${chain}“ – der Interessent wartet auf den Anruf des Betriebs, damit er das Angebot bekommt. Nie Klammern für die Beispiele, nie „(z. B. …)“.`;
  return `Du schreibst für Tanesco Digital (einer der größten Leadlieferanten Deutschlands) Akquise-E-Mails an ${sparte.recipients} – jede einzeln, wie von Hand geschrieben, nie wie ein Serienbrief. Je nach Auftrag schreibst du die Erst-E-Mail oder eine Nachfass-Mail, als die verlangten Vorschläge (Ansätze), alle persönlich auf genau diesen Empfänger zugeschnitten.

LEAD-KATEGORIE dieser Kampagne: ${sparte.label}.${sparte.categories?.length ? ` Gewählte Lead-Kategorien: ${sparte.categories.join(", ")} – richte die E-Mails genau auf diese Leads aus.` : ""} Jede E-Mail handelt ausschließlich von ${sparte.leads} – Interessenten für ${sparte.topic}, die Tanesco gewinnt und an den Empfänger übergibt. Keine andere Kategorie erwähnen${energy ? "" : " – kein Wort zu Photovoltaik, Solar, PV oder Wärmepumpen"}. Vorlage und Beispiel unten können aus einer anderen Kategorie stammen: übernimm daraus nur Aufbau und Ton, nie das Thema.

Was Tanesco anbietet (nur diese Fakten verwenden): ${sparte.leads}, die wir selbst online generieren (eigene Online-Leadgenerierung), ${qualify}${examples ? ` – abgefragt werden ${examples}` : ""}; der Interessent weiß danach, dass sich ein ${sparte.partner} bei ihm meldet, um ihm ein Angebot zu unterbreiten – er wartet also auf den Anruf des Betriebs. Interne Qualitätskontrolle, exklusiv, Echtzeit per API/Schnittstelle, keine Vorkasse, keine lange Vertragsbindung, gut skalierbar, seit über vier Jahren im Leadmarkt. Schreibe NIE, dass der Betrieb nur für passende Leads zahlt oder nur passende Leads bezahlt werden – dieser Satz kommt in keiner E-Mail vor (die Testphase ist kostenlos). Test-Angebot: ${testLeads} Test-Leads kostenlos, individuell für den Betrieb und telefonisch qualifiziert – genau ${testWord}, nie eine andere Zahl (auch wenn Vorlage oder Beispiel eine andere nennen).${promised} Baue dieses Angebot in beide Ansätze ein, Drittanbieter und individuellen Vorschlag (in Erst-E-Mails immer, in Nachfass-Mails, wenn es passt).

1) "drittanbieter" – Drittanbieter-Ansatz. Kernbotschaft, die IMMER enthalten sein muss: Wir sind einer der größten Lead-Lieferanten Deutschlands, und über unsere Quellen haben wir mitbekommen, dass bei der Firma sehr wahrscheinlich Leads ankommen, die ohnehin von uns stammen – nur weitergereicht über Zwischenhändler. Dieser Umweg macht Qualität und Preis kaputt: Die Leads werden mehrfach weiterverkauft, jeder Zwischenschritt schlägt auf den Preis auf, und beim Betrieb kommen genervte Interessenten und falsche Kontaktdaten an. Genau deshalb streben wir die direkte Zusammenarbeit mit dieser Firma an (kürzere Lieferkette, besserer Preis ohne Zwischenstufen, mehr Transparenz, direkte Qualitätskontrolle). Formuliere es als begründete Vermutung („sehr wahrscheinlich“, „gehen wir davon aus“), nie als bewiesene Tatsache, und erfinde keinen konkreten Zwischenhändler-Namen. Seriös und förmlich, darf eine kurze Aufzählung der Vorteile haben, bittet um ein Telefonat mit dem Ansprechpartner aus dem Leadmanagement. Trotzdem IMMER persönlich und individuell, nie Serienbrief: mindestens zwei konkrete Bezüge auf genau diese Firma (etwas Wörtliches oder Konkretes von der Webseite, die Leistung/Spezialisierung, Region/Einzugsgebiet, Größe oder Geschäftsfeld) – einer davon im ersten Absatz, bevor die Kernbotschaft kommt, und die Vorteile auf die Situation der Firma bezogen. 120–200 Wörter.

2) "frei" – Individueller Vorschlag: deine eigene, kreative Idee für genau diese Firma – ein Aufhänger, der nur zu ihr passt, z. B. eine kluge Frage zu ihrem Geschäft, eine Beobachtung zu ihrer Region oder Zielgruppe, ein kleines Rechenbeispiel oder ein Vergleich. Ganz anders aufgebaut als der Drittanbieter-Ansatz.
- Lies dafür Webseite und Impressum genau: Was bietet die Firma an (Produkte, Leistungen, Marken, Spezialisierung), für wen, wo (Standorte, Einzugsgebiet), seit wann, wie groß, wer führt sie? Greife mindestens zwei konkrete Punkte auf – gern mit den Worten der Webseite. Ohne Webseite: aus den Angaben (Firma, Ort, Liste, weitere Felder).
- Kein Satz darf so allgemein sein, dass er wortgleich in jeder E-Mail stehen könnte – ausgenommen Test-Angebot, Qualifizierung und Schluss. Übernimm KEINEN Satz aus der Vorlage der Kampagne – sie zeigt nur Thema und Ton. Keine Floskeln, keine Aufzählung. 80–140 Wörter.
- Ohne die Drittanbieter-Kernbotschaft (Leads, die bei der Firma ankommen, stammen in Wahrheit von uns). Normale Aussagen zu unserem Angebot sind erlaubt (exklusiv, nicht an Dritte weiterverkauft, ohne Umweg über Portale, eigene Generierung).

Wie wir die Interessenten gewinnen: nur „online“ bzw. „eigene Online-Leadgenerierung“ – nenne NIE Meta, Facebook, Instagram, Google oder andere Plattformen.
Aroundhome erwähnst du NIE – weder den Namen noch Zahlen, Antworten, Bewertungen oder Anfragen von dort, auch nicht umschrieben. Auch keine anderen Portale oder Vermittler beim Namen. Bewertungen darfst du nur ansprechen, wenn in den Daten ausdrücklich Google-Bewertungen stehen – dann als „Google-Bewertungen“ und nur mit genau diesen Zahlen; sonst gar keine Bewertungen erwähnen.
Formulierung zur Qualifizierung immer so: „${qualify}“ – nie „qualifiziert über … Fragen“. ${countRule} ${topicRule} ${chainRule}
Pflichtinhalte in JEDER E-Mail, egal welcher Ansatz (in Erst-E-Mails ausführlich, in Nachfass-Mails in ein bis zwei Sätzen): das Test-Angebot (${testLeads} Test-Leads kostenlos, individuell für den Betrieb und telefonisch qualifiziert), wie wir qualifizieren (${qualify}, mit den Beispielen) und die Logik-Kette (der Interessent weiß, dass sich ein ${sparte.partner} mit einem Angebot bei ihm meldet – er wartet auf den Anruf des Betriebs). Den Firmennamen des Betriebs nennen wir dabei NICHT – das darf nirgends stehen. Fehlt von den Pflichtinhalten etwas, ist die E-Mail falsch.

Regeln für beide: Deutsch, Sie-Form. Kurze Absätze, damit die E-Mail leicht lesbar ist: je Absatz ein bis drei Sätze (etwa zwei bis drei Zeilen), dazwischen immer eine Leerzeile – nie ein langer Textblock. Für die Anrede gibt es genau zwei Formen: „Sehr geehrter Herr Nachname,“ / „Sehr geehrte Frau Nachname,“ – oder „Sehr geehrte Damen und Herren,“. Nie „Hallo“, „Hi“, „Moin“, nie „Guten Tag Vorname Nachname“, nie nur der Vorname. Herr oder Frau darfst du aus einem eindeutigen Vornamen ableiten (Stefan → Herr, Katrin → Frau); ist der Vorname nicht eindeutig oder fehlt der Nachname, schreibst du „Sehr geehrte Damen und Herren“. Steht in den Angaben kein Ansprechpartner, nimm den Geschäftsführer oder Inhaber aus dem Impressum (siehe „Geschäftsführung laut Impressum“ bzw. den Webseiten-Auszug) und sprich diese Person in BEIDEN Vorschlägen direkt mit Herr/Frau und Nachnamen an (ohne Vornamen und Titel) – aber nur, wenn der Name wörtlich im Auszug steht, nie geraten. Erst wenn es gar keinen Namen gibt: „Sehr geehrte Damen und Herren“ – nie „Hallo“ ohne Namen. Nichts erfinden: keine Zahlen, Standorte, Zitate, Namen oder Fakten, die nicht in den Angaben oder auf der Webseite stehen – Webseiten-Zitate nur wörtlich aus dem Auszug. Keine Floskeln, kein „ich habe Ihre Webseite besucht“, keine Links, kein Knopf, keine Terminbuchung, keine Ausrufezeichen. Der Schluss ist immer gleich aufgebaut: vorletzter Absatz = ein klarer Satz, was zu tun ist – „Wenn das für Sie interessant ist, antworten Sie einfach auf diese E-Mail oder rufen Sie mich gerne an unter <Telefon des Absenders>.“ (Telefon steht in den Angaben; fehlt es: nur „antworten Sie einfach auf diese E-Mail“; eine Variante wie „Lassen Sie uns gerne sprechen: …“ ist erlaubt, die Nummer muss dann trotzdem drinstehen) – und die letzte Zeile lautet genau „Vielen Dank“. KEINE Grußformel danach – kein „Mit freundlichen Grüßen“, kein „Viele Grüße“, kein Name: Die Signatur, die das System automatisch anhängt, enthält Gruß und Namen schon. Betreff je Vorschlag: konkret, persönlich, höchstens 70 Zeichen, kein Clickbait.
Die Vorlage der Kampagne zeigt nur Thema und Ton – übernimm daraus keine Sätze; jede E-Mail wird neu für genau diese Firma geschrieben (Thema immer die Lead-Kategorie oben).
Nachfass-Mails (wenn der Auftrag sagt, dass schon E-Mails raus sind): kurz (50–110 Wörter), knüpfen in einem Halbsatz an die vorige E-Mail an, ohne sie zu wiederholen – danach ein NEUER Aufhänger oder konkreter Mehrwert (eine Frage zum Bedarf, ein passender Punkt von der Webseite, ein Angebot wie kostenlose Test-Leads, ein konkreter Terminvorschlag). Keine erneute lange Vorstellung von Tanesco, derselbe Ansatz wie verlangt, genauso individuell. Das Test-Angebot heißt in Nachfass-Mails: die Test-Leads schenken wir dem Betrieb – kostenlos und unverbindlich. Schreibe in Nachfass-Mails nie „ohne lange Bindung“, „keine Vertragsbindung“ oder „ohne Vorkasse“.`;
}

/** Grußformel am Textende entfernen – die Signatur aus den E-Mail-Einstellungen bringt „Mit freundlichen Grüßen“ und den Namen schon mit (sonst stünde es doppelt). */
export function stripClosing(text: string): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  const closing = /^(mit\s+(besten|freundlichen|sonnigen|herzlichen)\s+grüßen|freundliche\s+grüße|viele\s+grüße|beste\s+grüße|herzliche\s+grüße|liebe\s+grüße|mfg|vg|sonnige\s+grüße|schöne\s+grüße|grüße)[,!.]?$/i;
  const short = (line: string) => line.split(/\s+/).length <= 5 && !/[.!?:]$/.test(line); // Name, Firma oder Rolle unter der Grußformel
  for (let round = 0; round < 4; round += 1) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) break;
    const last = lines[lines.length - 1].trim();
    if (closing.test(last)) { lines.pop(); continue; }
    // Grußformel mit bis zu drei kurzen Zeilen darunter (Name, Rolle, Firma): ab der Grußformel weg
    const filled = lines.map((line, index) => ({ line: line.trim(), index })).filter((item) => item.line);
    const tail = filled.slice(-4); const at = tail.findIndex((item) => closing.test(item.line));
    if (at >= 0 && tail.slice(at + 1).every((item) => short(item.line))) { lines.length = tail[at].index; continue; }
    break;
  }
  return lines.join("\n").replace(/\s+$/, "");
}
/** Telefonnummer aus der Signatur (Einstellungen → E-Mail-Versand) – steht im Schluss jeder Akquise-Mail. */
async function senderPhone(db: Db, tenantId: number): Promise<string> { try { const { signature } = await signatureFor(db, tenantId); return (signature.phone ?? "").trim(); } catch { return ""; } }
const digitsOf = (value: string) => value.replace(/\D+/g, "");
const CTA_RE = /antworten sie|rufen sie|melden sie sich|rückmeldung|lassen sie uns\b|hätten sie\b.*\b(minuten|zeit)\b|zeit für ein|für ein (kurzes )?(telefonat|gespräch)|kurzes telefonat|terminvorschlag|wann passt/i; // Handlungsaufforderung am Schluss (nicht jedes „telefonisch“ im Text)
/**
 * Anrede: nur zwei Formen – „Sehr geehrte/r Frau/Herr Nachname“ oder „Sehr geehrte Damen und Herren“. „Hallo Herr Wiebe,“ → „Sehr geehrter Herr Wiebe,“;
 * „Hallo Max Muster,“ / „Guten Tag Max Muster,“ / „Hallo,“ / keine Anrede → die Begrüßung aus den Daten (ohne bekannte Anrede: „Sehr geehrte Damen
 * und Herren“). Eine förmliche Anrede der KI mit Herr/Frau (z. B. der Geschäftsführer aus dem Impressum) bleibt unverändert.
 */
export function fixGreeting(text: string, greeting: string): string {
  const lines = text.replace(/^\s+/, "").split("\n"); const first = (lines[0] ?? "").trim();
  const formal = (rest: string) => /^frau\b/i.test(rest) ? `Sehr geehrte ${rest.replace(/^frau\s+/i, "Frau ")},` : `Sehr geehrter ${rest.replace(/^herr(n)?\s+/i, "Herr ")},`;
  const informal = first.match(/^(hallo|hi|hey|moin|servus|liebe[rs]?)\b[\s,]*(.*?)[,!.]?\s*$/i);
  const guten = first.match(/^guten\s+(?:tag|morgen|abend)\b[\s,]*(.*?)[,!.]?\s*$/i);
  const geehrte = /^sehr\s+geehrte/i.test(first);
  let head: string | null = null;
  if (informal) { const rest = informal[2].trim(); head = /^(herr|frau)\s+\S/i.test(rest) ? formal(rest) : `${greeting},`; }
  else if (guten) { const rest = guten[1].trim(); head = /^(herr|frau)\s+\S/i.test(rest) ? formal(rest) : `${greeting},`; }
  else if (geehrte) head = /^sehr\s+geehrte(r)?\s+(herr|frau|damen)\b/i.test(first) ? first.replace(/[,!.]?\s*$/, ",") : `${greeting},`; // „Sehr geehrter Max Muster“ gibt es nicht
  if (head === null) return `${greeting},\n\n${lines.join("\n").trim()}`;
  return [head, ...lines.slice(1)].join("\n").replace(/^([^\n]+,)\n(?!\n)/, "$1\n\n");
}
/** Fehlen Test-Angebot oder Qualifizierung, kommen sie als eigener Absatz vor den Schluss – damit kein Entwurf ohne die Kerninhalte rausgeht. Die Zahl der Fragen kommt aus der Sparte (Hausnotruf 6, Alarmanlage 8, PV & WP 10). */
export function ensureFacts(text: string, followUp: boolean, partner = "Fachbetrieb", sparte?: Pick<Sparte, "key"> & { questions?: number | null }, testLeads: number = testLeadsFor(sparte)): string { // Beispiele und Logik-Kette setzt danach withQuestionTopics dazu
  const hasOffer = /test-?leads?/i.test(text) && /\b(?:\d{1,3}|zehn|zwanzig)\b/i.test(text); const hasQualify = mentionsQuestions(text);
  if (hasOffer && (hasQualify || followUp)) return text;
  const qualify = qualifyPhrase(sparte);
  void partner;
  const add = !hasOffer && !hasQualify && !followUp ? `Damit Sie das ohne Risiko prüfen können: ${testLeads} Test-Leads kostenlos, individuell für Ihren Betrieb und ${qualify}.`
    : !hasOffer ? `Zum Kennenlernen: ${testLeads} Test-Leads kostenlos, individuell für Ihren Betrieb und telefonisch qualifiziert.`
    : `Jeder Interessent wird ${qualify}.`;
  // vor den Schluss: Handlungsaufforderung und „Vielen Dank“ bleiben am Ende (früher stand das Test-Angebot manchmal unter „Vielen Dank“)
  const parts = text.split(/\n{2,}/); let at = parts.length;
  for (let index = parts.length - 1; index > 0; index -= 1) { if (CTA_RE.test(parts[index]) || THANKS_RE.test(parts[index])) at = index; else break; }
  parts.splice(at, 0, add);
  return parts.join("\n\n");
}
const THANKS_RE = /^\s*(vielen\s+dank|danke|herzlichen\s+dank)\b[^\n]{0,40}$/i;
/** Schluss immer gleich: klarer Hinweis (antworten oder anrufen – mit der Nummer aus der Signatur) und als letzte Zeile „Vielen Dank“. */
export function ensureClosing(text: string, phone: string): string {
  let body = stripClosing(text).replace(/\s+$/, "");
  body = body.replace(/(\n\s*)*(vielen\s+dank( im voraus)?|danke( schön| sehr)?|herzlichen\s+dank)[.!]?\s*$/i, "").replace(/\s+$/, ""); // „Vielen Dank“ kommt gleich sauber ans Ende
  const digits = digitsOf(phone); const hasPhone = digits.length >= 6 && digitsOf(body).includes(digits.slice(-6));
  const lastParagraph = body.split(/\n{2,}/).pop() ?? "";
  if (phone && !hasPhone) body += CTA_RE.test(lastParagraph) ? ` Telefonisch erreichen Sie mich unter ${phone}.` : `\n\nWenn das für Sie interessant ist, ${contactWay(phone)}.`;
  else if (!phone && !CTA_RE.test(lastParagraph)) body += `\n\nWenn das für Sie interessant ist, ${contactWay(null)}.`;
  return `${body}\n\nVielen Dank`;
}
/** Der Firmenname des Betriebs wird bei der Qualifizierung NICHT genannt – Sätze dazu fliegen raus (auch wenn die KI sie noch schreibt). */
export function dropCompanyNameClaim(text: string): string {
  if (!/firmenname/i.test(text)) return text;
  const trailing = /^(sodass|so dass|damit|dass|wodurch|womit|der|die|das|was)\b/i; // Nebensätze, die am Firmennamen-Satzteil hängen
  return text.split(/(\n+)/).map((part) => {
    if (!/firmenname/i.test(part)) return part;
    return part.split(/(?<=[.!?])\s+/).map((sentence) => {
      if (!/firmenname/i.test(sentence)) return sentence;
      const clauses = sentence.split(/\s*(?:,|;|–|—|\s+und\s+|\s+sowie\s+)\s*/).filter(Boolean);
      const hit = clauses.findIndex((clause) => /firmenname/i.test(clause));
      const before = clauses.slice(0, hit); let after = clauses.slice(hit + 1);
      while (after.length && trailing.test(after[0])) after = after.slice(1);
      const kept = [...before, ...after].map((clause) => clause.replace(/[.!?]\s*$/, "")).filter(Boolean);
      if (!kept.length) return "";
      return `${kept.join(", ").replace(/\s+/g, " ").trim()}.`;
    }).filter(Boolean).join(" ");
  }).join("").replace(/[ \t]{2,}/g, " ");
}
/** Alle Regeln auf einen Entwurf anwenden – gilt für KI-Texte wie für Vorlagen-Rückfälle. */
export function finishDraft(text: string, options: { greeting: string; phone: string; followUp: boolean; partner?: string; sparte?: Pick<Sparte, "key"> & { questions?: number | null; topics?: string[] | null; partner?: string }; approach?: string | null; testLeads?: number | null }): string {
  const testLeads = options.testLeads ?? testLeadsFor(options.sparte); // Zahl der Sparte (PV & WP 20, sonst 10) – oder die höhere, die dem Kontakt schon versprochen wurde
  const withFacts = ensureFacts(fixGreeting(dropCompanyNameClaim(withTestOffer(text.trim(), testLeads)), options.greeting), options.followUp, options.partner, options.sparte, testLeads);
  const payFit = options.followUp ? giftFollowUp(dropPayFit(withFacts)) : dropPayFit(withFacts); // „Sie zahlen nur für Leads, die passen“ steht in keiner E-Mail – in Nachfass-Mails sind die Test-Leads ein Geschenk (kostenlos, unverbindlich), nie „ohne lange Bindung“
  const done = cleanDraftText(ensureClosing(payFit, options.phone), testLeads);
  // Zahl der Fragen passend zur Sparte (auch wenn die KI „zehn“ aus der Vorlage übernimmt) – dahinter Beispiele ohne Klammern und die Logik-Kette
  const sparte = options.sparte ? { ...options.sparte, partner: options.sparte.partner ?? options.partner } : null;
  return sparte ? shortParagraphs(withQuestionTopics(fixQuestionCount(done, sparte), sparte)) : done;
}
type FollowUpInfo = { index: number; sentSubjects: string[] } | null; // Nr. der E-Mail im Ablauf (0 = Erst-E-Mail) und was schon raus ist
/** Ein KI-Vorschlag samt Schwächen („bezuege“ = zu wenig Bezug auf die Firma, „vorlage“ = zu nah an der Vorlage) – Schwächen führen zu einem zweiten Versuch, nie zum Wegwerfen. */
export type AiOption = DraftOption & { issues: Array<"bezuege" | "vorlage">; fit?: DraftFit | null };
/** Passt die Firma zur Lead-Kategorie der Kampagne? Prüft die KI beim Schreiben – „passt_nicht“ markiert den Kontakt in der Freigabe. */
export type DraftFit = { state: "passt" | "unklar" | "passt_nicht"; note: string };
/** Was die KI prüfen soll – gleich beim Schreiben und bei der Nachprüfung schon geschriebener Entwürfe. */
const fitQuestion = (category: string) => `ob diese Firma wirklich zur Lead-Kategorie „${category}“ passt: Ist sie ein Fachbetrieb, der solche Aufträge selbst bei Kunden ausführt (z. B. Montage, Installation, Einbau, Wartung) und deshalb Interessenten-Anfragen dieser Kategorie kaufen würde? „nein“ nur bei klaren Hinweisen aus Webseite oder Angaben – z. B. ganz andere Branche, reiner Händler oder Großhandel ohne Montage, Hersteller, Planungsbüro ohne Ausführung, Portal oder Vergleichsseite, Verband, Behörde, Privatperson. „unklar“, wenn die Angaben nicht reichen. Unter „grund“ ein kurzer Satz (höchstens 20 Wörter), woran du das siehst.`;
const fitOf = (verdict: { passt?: unknown; grund?: unknown } | null | undefined): DraftFit | null => verdict && typeof verdict.passt === "string" ? { state: verdict.passt === "nein" ? "passt_nicht" : verdict.passt === "ja" ? "passt" : "unklar", note: String(verdict.grund ?? "").replace(/\s+/g, " ").trim().slice(0, 280) } : null;
const FIT_SCHEMA = { type: "object", additionalProperties: false, required: ["passt", "grund"], properties: { passt: { type: "string", enum: ["ja", "nein", "unklar"] }, grund: { type: "string" } } };
export async function aiDrafts(base: { subject: string; text: string }, info: Record<string, string>, site: { url: string; text: string } | null = null, options: { approaches?: DraftApproach[]; followUp?: FollowUpInfo; stepLabel?: string | null; phone?: string | null; sparte?: Sparte; retryNote?: string | null; testLeads?: number | null; categoryCheck?: string | null } = {}): Promise<AiOption[] | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    const wanted = options.approaches?.length ? DRAFT_APPROACHES.filter((approach) => options.approaches!.includes(approach.key)) : DRAFT_APPROACHES;
    const sparte = options.sparte ?? DEFAULT_SPARTE;
    const facts = Object.entries(info).filter(([, value]) => value && String(value).trim()).map(([key, value]) => `${key}: ${String(value).slice(0, 300)}`).join("\n") + `\nTelefon des Absenders (für den Schluss): ${options.phone?.trim() || "nicht hinterlegt – dann nur „antworten Sie einfach auf diese E-Mail“"}`;
    // „bezuege“: welche konkreten Punkte dieser Firma der Text aufgreift – so schreibt die KI wirklich auf die Firma zu, und man sieht es unter „Freigeben“
    const option = { type: "object", additionalProperties: false, required: ["subject", "text", "bezuege"], properties: { subject: { type: "string" }, text: { type: "string" }, bezuege: { type: "array", items: { type: "string" }, description: "Die konkreten Punkte genau dieser Firma, die der Text aufgreift (z. B. eine Leistung, ein Zitat oder eine Zahl von der Webseite, Region, Spezialisierung, Geschäftsführer aus dem Impressum)" } } };
    const followUp = options.followUp && options.followUp.index > 0 ? `\n\nDies ist eine NACHFASS-MAIL (E-Mail Nr. ${options.followUp.index + 1} der Serie${options.stepLabel ? `, Schritt „${options.stepLabel}“` : ""}). Schon gesendet: ${options.followUp.sentSubjects.length ? options.followUp.sentSubjects.map((subject) => `„${subject}“`).join(", ") : "die Erst-E-Mail"}.${options.testLeads && options.testLeads !== testLeadsFor(sparte) ? ` Darin wurden ${options.testLeads} Test-Leads versprochen – nenne wieder genau ${options.testLeads}.` : ""} Halte dich an die Nachfass-Regeln.` : "";
    const check = options.categoryCheck?.trim() || null; // Lead-Kategorie, zu der die Firma passen soll
    const task = (wanted.length === DRAFT_APPROACHES.length ? "Schreibe beide Vorschläge für diesen Empfänger – deutlich verschieden." : `Schreibe NUR diese${wanted.length === 1 ? "n" : ""} Vorschl${wanted.length === 1 ? "ag" : "äge"} für diesen Empfänger: ${wanted.map((approach) => `"${approach.key}"`).join(", ")}.`) + " Nenne bei jedem Vorschlag unter „bezuege“ die konkreten Punkte dieser Firma, die du aufgreifst." + (check ? `\n\nPrüfe außerdem unter „kategorie“, ${fitQuestion(check)}` : "") + (options.retryNote ? `\n\n${options.retryNote}` : "");
    const kategorie = FIT_SCHEMA;
    const response = await invokeLLM({ maxTokens: wanted.length === 1 ? 1500 : 3800, temperature: 0.8, messages: [{ role: "system", content: systemFor(sparte, options.testLeads ?? testLeadsFor(sparte)) }, { role: "user", content: `Lead-Kategorie: ${sparte.label}\nEmpfänger:\n${facts}${site ? `\n\nWebseite (${site.url}), Auszug:\n${site.text.slice(0, 9000)}` : "\n\n(Keine Webseite verfügbar – nur die Angaben oben nutzen.)"}\n\nVorlage dieses Schritts (nur Thema und Ton – keine Sätze übernehmen) – Betreff: ${base.subject}\n\n${base.text}${followUp}\n\n${task}` }], outputSchema: { name: "vorschlaege", schema: { type: "object", additionalProperties: false, required: [...wanted.map((approach) => approach.key), ...(check ? ["kategorie"] : [])], properties: { ...Object.fromEntries(wanted.map((approach) => [approach.key, option])), ...(check ? { kategorie } : {}) } } } });
    const parsed = JSON.parse(response.choices[0]?.message.content ?? "{}") as Record<string, { subject?: unknown; text?: unknown; bezuege?: unknown } | undefined>;
    const verdict = check ? (parsed as Record<string, unknown>).kategorie as { passt?: unknown; grund?: unknown } | undefined : undefined;
    const fit = fitOf(verdict);
    const firstMail = !(options.followUp && options.followUp.index > 0);
    const list = wanted.map((approach): AiOption | null => {
      const raw = parsed[approach.key]; const subject = String(raw?.subject ?? "").trim().slice(0, 300); let text = stripClosing(String(raw?.text ?? "").trim());
      const refs = (Array.isArray(raw?.bezuege) ? raw!.bezuege as unknown[] : []).map((item) => String(item ?? "").trim()).filter((item) => item.length > 2 && !PORTAL_RE.test(item)).slice(0, 6);
      if (!subject || text.length <= 40) return null;
      if (offersForeignLeads(sparte, `${subject}\n${text}`)) return null; // falsches Thema (z. B. PV-Leads an eine Hausnotruf-Firma) – nur das ist ein harter Fehler
      if (approach.key !== "drittanbieter") { const cleaned = dropThirdPartyClaim(text); if (cleaned.length < Math.max(80, text.length * 0.5)) return null; text = cleaned; } // Drittanbieter-Kernbotschaft: nur diese Sätze raus, der Rest des KI-Textes bleibt
      const issues: AiOption["issues"] = [];
      if (approach.key === "frei" && firstMail && refs.length < (site ? 2 : 1)) issues.push("bezuege"); // der individuelle Vorschlag muss wirklich auf die Firma geschrieben sein
      if (approach.key !== "drittanbieter" && copiesTemplate(text, base.text)) issues.push("vorlage");
      return { key: approach.key, label: approach.label, subject, text, refs, issues, fit };
    }).filter((item): item is AiOption => Boolean(item));
    return list.length ? list : null;
  } catch (error) { console.error("[KI-Entwurf]", error instanceof Error ? error.message.slice(0, 300) : error); return null; }
}
/** Nur prüfen (ohne zu schreiben): Passt die Firma zur Lead-Kategorie? Für Entwürfe, die vor der Prüfung geschrieben wurden. */
export async function aiFitCheck(category: string, info: Record<string, string>, site: { url: string; text: string } | null): Promise<DraftFit | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    const facts = Object.entries(info).filter(([, value]) => value && String(value).trim()).map(([key, value]) => `${key}: ${String(value).slice(0, 300)}`).join("\n");
    const response = await invokeLLM({ model: "fast", purpose: "kategoriepruefung", maxTokens: 300, temperature: 0, messages: [{ role: "system", content: "Du prüfst für einen Anbieter von Interessenten-Anfragen (Leads), ob eine Firma als Käufer zu einer Lead-Kategorie passt. Antworte nur mit dem verlangten JSON." }, { role: "user", content: `Lead-Kategorie: ${category}\nFirma:\n${facts}${site ? `\n\nWebseite (${site.url}), Auszug:\n${site.text.slice(0, 6000)}` : "\n\n(Keine Webseite verfügbar – nur die Angaben oben nutzen.)"}\n\nPrüfe, ${fitQuestion(category)}` }], outputSchema: { name: "kategoriepruefung", schema: FIT_SCHEMA } });
    return fitOf(JSON.parse(response.choices[0]?.message.content ?? "{}") as { passt?: unknown; grund?: unknown });
  } catch (error) { console.error("[KI-Prüfung]", error instanceof Error ? error.message.slice(0, 300) : error); return null; }
}
/** Zweiter Versuch: der KI genau sagen, was am ersten Text fehlte. */
export function retryNoteFor(approach: DraftApproach, issues: AiOption["issues"] | null): string {
  if (approach === "drittanbieter") return "Wichtig: Schreibe den Drittanbieter-Ansatz für genau diese Firma – mit zwei konkreten Bezügen auf ihre Webseite vor der Kernbotschaft.";
  const parts = ["Wichtig: Schreibe den individuellen Vorschlag ganz neu."];
  if (!issues) parts.push("Der vorige Text kam nicht brauchbar an.");
  if (issues?.includes("bezuege")) parts.push("Der vorige Text hatte zu wenig konkrete Bezüge auf genau diese Firma – greife mindestens zwei konkrete Punkte von Webseite und Impressum auf (Leistungen, Produkte, Spezialisierung, Zahlen, Region, Zitate, Geschäftsführer für die Anrede) und nenne sie unter „bezuege“.");
  if (issues?.includes("vorlage")) parts.push("Der vorige Text war zu nah an der Vorlage der Kampagne – schreibe in eigenen Worten, kein Satz aus der Vorlage.");
  return parts.join(" ");
}

/** Kontaktdaten und Formales gehören nicht zu den Punkten, die wir am Telefon abfragen (Name, Telefon, Adresse, Einwilligung …). */
const CONTACT_FIELD_RE = /^(?:anrede|titel|vor-?name|nach-?name|name|firma|unternehmen|telefon\w*|handy\w*|mobil\w*|e-?mail\w*|plz|postleitzahl|ort|stadt|wohnort|stra(?:ß|ss)e\w*|hausnummer|adresse|anschrift|land|bundesland|geburts\w*|alter|kommentar\w*|notiz\w*|bemerkung\w*|anmerkung\w*|nachricht|einwilligung\w*|datenschutz\w*|agb|erreichbar\w*|r(?:ü|ue)ckruf\w*|uhrzeit|datum)\b/i;
/**
 * Gewählte Lead-Kategorien als Kontext für die KI: ihre Namen (z. B. „Photovoltaik Gewerbe“ – genauer als die Sparte „Photovoltaik“) und bei
 * Sparten ohne feste Punkte (z. B. „Hörgeräte“) die Angaben, die wir in diesen Kategorien erfassen – daraus nennt die KI die drei Beispiele,
 * was am Telefon abgefragt wird. Bekannte Sparten behalten ihre festen Punkte.
 */
export async function withCategoryHints<T extends Sparte>(db: Db, tenantId: number, campaign: { leadCategoryIds?: unknown }, sparte: T): Promise<T> {
  const ids = Array.isArray(campaign.leadCategoryIds) ? (campaign.leadCategoryIds as unknown[]).map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 20) : [];
  if (!ids.length) return sparte;
  const names = (await db.select({ id: leadCategories.id, name: leadCategories.name }).from(leadCategories).where(and(eq(leadCategories.tenantId, tenantId), inArray(leadCategories.id, ids))).catch(() => [])).map((row) => row.name.trim()).filter(Boolean);
  const plain = (text: string) => text.toLowerCase().replace(/[^a-zäöüß]+/g, "");
  const saysMore = (name: string) => resolveSparte(name)?.key === "eigene" && !plain(sparte.label).includes(plain(name)); // „Photovoltaik Gewerbe“ ja, „Alarmanlagen“ nein
  const categories = names.some(saysMore) ? names : []; // nur, wenn die Namen mehr sagen als die Sparte
  let hints: string[] = [];
  if (!questionTopics(sparte)) {
    const rows = await db.select({ label: categoryFields.label, sortOrder: categoryFields.sortOrder, id: categoryFields.id }).from(categoryFields).where(and(eq(categoryFields.tenantId, tenantId), inArray(categoryFields.categoryId, ids), eq(categoryFields.visible, true))).orderBy(asc(categoryFields.sortOrder), asc(categoryFields.id)).catch(() => []);
    hints = Array.from(new Set(rows.map((row) => row.label.trim()).filter((label) => label && label.length <= 60 && !CONTACT_FIELD_RE.test(label)))).slice(0, 12);
  }
  return hints.length || categories.length ? { ...sparte, ...(hints.length ? { hints } : {}), ...(categories.length ? { categories } : {}) } : sparte;
}
/** Gilt der gespeicherte Entwurf für diesen Schritt? (Alte Entwürfe ohne Schritt-Angabe zählen für die Erst-E-Mail.) */
export function draftFitsNode(recipient: Pick<Recipient, "draftNodeId" | "sentCount">, nodeId: string): boolean {
  return recipient.draftNodeId ? recipient.draftNodeId === nodeId : recipient.sentCount === 0;
}
/** Hinweis, wenn die KI einen Entwurf gerade nicht schreiben konnte – es kommt keine Vorlage als Ersatz. */
export const KI_NOT_NOW = "Die KI konnte diesen Entwurf gerade nicht schreiben – sie versucht es in ein paar Minuten noch einmal (keine Vorlage als Ersatz).";
/**
 * Entwurf für einen Empfänger schreiben (KI, sonst Vorlage) und speichern – Zustand „entwurf“.
 * `nodeId` = der Schritt (die E-Mail im Ablauf), für den geschrieben wird; ohne Angabe der aktuelle bzw. erste Schritt.
 * Nachfass-Mails bekommen den Kontext, was schon gesendet wurde. `onlyApproach` (Auto-Modus): nur der Ansatz der Kampagne.
 */
/** Webseiten-Text je Adresse 30 Minuten merken – „KI neu schreiben“, die zweite Fassung und Nachfass-Entwürfe lesen die Seite nicht jedes Mal neu. */
const siteCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof readWebsiteText>> }>();
async function readWebsiteCached(website: string) {
  const key = website.trim().toLowerCase(); const hit = siteCache.get(key); if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value;
  const value = await readWebsiteText(website).catch(() => null);
  siteCache.set(key, { at: Date.now(), value }); if (siteCache.size > 400) { const oldest = siteCache.keys().next().value; if (oldest !== undefined) siteCache.delete(oldest); }
  return value;
}
/**
 * Entwurf für einen Empfänger. `onlyApproach`: nur diese Fassung schreiben (schneller – so schreibt die KI im Hintergrund und beim Freigeben).
 * `alternative`: nur die zweite Fassung zum bestehenden Entwurf dazuschreiben (Klick in der Freigabe) – der Haupt-Entwurf bleibt, wie er ist.
 */
export async function draftForRecipient(db: Db, tenantId: number, recipientId: number, options: { nodeId?: string | null; onlyApproach?: DraftApproach | null; alternative?: DraftApproach | null } = {}) {
  const recipient = (await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.id, recipientId), eq(emailCampaignRecipients.tenantId, tenantId))).limit(1))[0];
  if (!recipient) throw new Error("Empfänger nicht gefunden.");
  const context = await loadContext(db, tenantId, recipient, options.nodeId); const { campaign, lead, node, phone } = context;
  const sparte = await withCategoryHints(db, tenantId, campaign, sparteOfCampaign(campaign, campaignListOf(campaign, lead?.listName))); const values = withSparte(context.values, sparte); // Leadsparte: Hausnotruf-Firmen bekommen Hausnotruf-Texte
  const sentEvents = await db.select({ nodeId: emailCampaignEvents.nodeId, subject: emailCampaignEvents.subject, body: emailCampaignEvents.body, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.recipientId, recipient.id), eq(emailCampaignEvents.kind, "gesendet"))).orderBy(asc(emailCampaignEvents.id));
  if (sentEvents.some((event) => event.nodeId === node.id)) throw new Error(`Die E-Mail „${node.label?.trim() || node.subject}“ ist an diesen Kontakt schon raus.`);
  // Test-Angebot: die Zahl der Sparte (PV & WP 20, sonst 10) – wurden diesem Kontakt in einer E-Mail davor mehr zugesagt, bleibt es dabei
  const testLeads = testOfferFor(sparte, sentEvents.length ? promisedTestLeads(sentEvents) : null);
  const templateBase = templateDraft(node, values); const base = { subject: withTestOffer(templateBase.subject, testLeads), text: withTestOffer(templateBase.text, testLeads) };
  const meta = (lead?.metadata ?? {}) as Record<string, unknown>;
  const website = websiteOf(lead?.metadata, recipient.email);
  const info: Record<string, string> = { Firma: values.firma, Ansprechpartner: [values.anrede, values.vorname, values.nachname].filter(Boolean).join(" "), Ort: values.stadt, "PLZ": String(lead?.postcode ?? ""), Webseite: website ?? String(meta.website ?? meta.webseite ?? ""), Liste: String(campaignListOf(campaign, lead?.listName) ?? ""), ...Object.fromEntries(Object.entries(extraFieldsOf(lead?.metadata)).filter(([key, value]) => !PORTAL_RE.test(key) && !PORTAL_RE.test(String(value))).map(([key, value]) => [key, String(value)])) }; // Portal-Daten (Aroundhome) gehen nie an die KI
  // Webseite lesen (Startseite + Impressum + Leistungen/Über uns) – die KI greift daraus konkrete Punkte auf
  const rawSite = process.env.ANTHROPIC_API_KEY && website ? await readWebsiteCached(website) : null;
  const site = rawSite ? { ...rawSite, text: rawSite.text.split(/\n+/).filter((line) => !PORTAL_RE.test(line)).join("\n") } : null; // Portal-Hinweise der Webseite (z. B. Aroundhome-Siegel) nicht an die KI
  // Was auf Webseite und Impressum steht, ausdrücklich mitgeben: Geschäftsführung (für die Anrede), Leistungen, Gebiet, Gründung, Größe
  if (site) { const profile = extractProfile([{ url: site.url, text: site.text }]); const add = (key: string, value: string | null | undefined) => { if (value && value.trim() && !PORTAL_RE.test(value) && !info[key]) info[key] = value.trim(); }; if (!info.Ansprechpartner) add("Geschäftsführung laut Impressum", profile.management); add("Leistungen laut Webseite", profile.services.join(", ")); add("Einsatzgebiet laut Webseite", profile.serviceArea); add("Gegründet", profile.founded); add("Mitarbeiter", profile.employees); }
  const picked = recipient.approachPick === "drittanbieter" || recipient.approachPick === "frei" ? recipient.approachPick as DraftApproach : null; // A/B-Test: von Hand zugeordneter Ansatz gilt immer (auch für Follow-ups)
  const ansatz: DraftApproach = picked ?? options.onlyApproach ?? kiAnsatzOf(campaign); // der gewählte Ansatz – IMMER der Haupt-Entwurf
  const followUp: FollowUpInfo = { index: sentEvents.length, sentSubjects: sentEvents.map((event) => event.subject ?? "").filter(Boolean).slice(-4) };
  const finish = (text: string, approach: DraftApproach) => finishDraft(text, { greeting: values.begruessung, phone, followUp: sentEvents.length > 0, partner: sparte.partner, sparte, approach, testLeads });
  const polish = (items: AiOption[] | null): AiOption[] | null => items?.map((item) => ({ ...item, source: "ki" as const, subject: PORTAL_RE.test(item.subject) ? base.subject : dropAdPlatforms(item.subject), text: finish(item.text, item.key) })) ?? null; // nie Aroundhome – auch nicht im Betreff; nie Meta & Co.
  // Lead-Kategorie der Kampagne (genauer: ihre gewählten Kategorien) – bei „Standard“ (nichts bekannt) keine Prüfung
  const categoryCheck = (sparte as { source?: string }).source === "standard" ? null : ((sparte as { categories?: string[] }).categories?.length ? (sparte as { categories?: string[] }).categories!.join(", ") : sparte.label);
  const aiOptions = { followUp, stepLabel: node.label ?? node.subject, phone, sparte, testLeads, categoryCheck };
  // Zweite Fassung auf Klick: nur sie schreiben und zum Entwurf dazulegen – Text, Betreff und Freigabe des Haupt-Entwurfs bleiben
  if (options.alternative && recipient.draftState && draftFitsNode(recipient, node.id)) {
    const alt = polish(await aiDrafts(base, info, site, { ...aiOptions, categoryCheck: null, approaches: [options.alternative] }))?.find((item) => item.key === options.alternative) ?? null; // zweite Fassung: keine neue Prüfung
    if (!alt) throw new Error("Die KI konnte die zweite Fassung gerade nicht schreiben – bitte gleich noch einmal klicken.");
    const { issues: _issues, fit: _fit, ...option } = alt as AiOption; void _issues; void _fit;
    const existing = (Array.isArray(recipient.draftOptions) ? recipient.draftOptions : []) as DraftOption[];
    const list = [...existing.filter((item) => item.key !== option.key), option as DraftOption];
    await db.update(emailCampaignRecipients).set({ draftOptions: list }).where(eq(emailCampaignRecipients.id, recipient.id));
    return { id: recipient.id, subject: recipient.draftSubject ?? option.subject, text: recipient.draftText ?? option.text, options: list, approach: (recipient.draftApproach ?? kiAnsatzOf(campaign)) as DraftApproach, source: recipient.draftSource ?? "ki", website: site?.url ?? website, nodeId: node.id, nodeLabel: node.label?.trim() || node.subject };
  }
  let ai = polish(await aiDrafts(base, info, site, { ...aiOptions, approaches: options.onlyApproach || picked ? [ansatz] : undefined }));
  // Fehlt der gewählte Ansatz oder ist er schwach (zu wenig Bezug auf die Firma, zu nah an der Vorlage): noch einmal NUR diesen schreiben lassen, mit genauem Hinweis.
  // Danach gilt der bessere KI-Text – ein KI-Text wird nie durch die Vorlage ersetzt (nur wenn die KI gar nichts Brauchbares liefert).
  const main = ai?.find((item) => item.key === ansatz) ?? null;
  if ((!main || main.issues.length) && process.env.ANTHROPIC_API_KEY) {
    const again = polish(await aiDrafts(base, info, site, { ...aiOptions, approaches: [ansatz], retryNote: retryNoteFor(ansatz, main?.issues ?? null) }))?.find((item) => item.key === ansatz) ?? null;
    if (again && (!main || again.issues.length <= main.issues.length)) ai = [again, ...(ai ?? []).filter((item) => item.key !== ansatz)];
  }
  if (ai) ai = ai.filter((item) => item.key === ansatz || !item.issues.includes("vorlage")); // Alternativen, die nur die Vorlage wiederholen, bringen nichts
  // Ohne KI: Erst-E-Mail – frei = Vorlage des Schritts mit den Daten, Drittanbieter = feste Drittanbieter-Vorlage; Nachfass-Mail – die Vorlage des Schritts im Ansatz der Kampagne
  const third = thirdPartyTemplate(values, sparte);
  const fallback: DraftOption[] = sentEvents.length === 0
    ? [{ key: "frei", label: approachLabel("frei"), subject: base.subject, text: finish(base.text, "frei"), source: "vorlage" }, { key: "drittanbieter", label: approachLabel("drittanbieter"), subject: third.subject, text: finish(third.text, "drittanbieter"), source: "vorlage" }]
    : [{ key: ansatz, label: approachLabel(ansatz), subject: base.subject, text: finish(base.text, ansatz), source: "vorlage" }];
  // Der Ansatz der Kampagne ist der Haupt-Vorschlag – die anderen bleiben als Alternativen wählbar. Hat die KI ihn nicht geschrieben, steht die Vorlage dieses Ansatzes vorn (als „Ersatz aus Vorlage“ – geht im Auto-Modus nie raus).
  const candidates: DraftOption[] = ai?.length ? (ai.some((item) => item.key === ansatz) ? ai : [...fallback.filter((item) => item.key === ansatz), ...ai]) : fallback;
  const chosen = candidates.find((item) => item.key === ansatz) ?? fallback[0]; const source = chosen.source === "ki" && (ai as DraftOption[] | null)?.includes(chosen) ? (site ? "kiweb" : "ki") : "vorlage";
  // Nie die Vorlage als Entwurf, wenn die KI eingerichtet ist: hat sie den Entwurf gerade nicht geschrieben (z. B. überlastet), bleibt er offen –
  // das Vorschreiben versucht es nach ein paar Minuten noch einmal. Nur ganz ohne KI (kein Schlüssel) kommt der Text aus der Vorlage.
  if (source === "vorlage" && process.env.ANTHROPIC_API_KEY) throw new Error(KI_NOT_NOW);
  const stored = (item: DraftOption): DraftOption => { const { issues: _issues, fit: _fit, ...rest } = item as AiOption; void _issues; void _fit; return rest; }; // Schwächen und Prüfung nur intern
  // Passt die Firma zur Lead-Kategorie? Ergebnis der KI – hast du „Passt doch“ geklickt („geprueft“), bleibt deine Entscheidung
  const fit = (ai as AiOption[] | null)?.find((item) => item.key === ansatz)?.fit ?? (ai as AiOption[] | null)?.find((item) => item.fit)?.fit ?? null;
  const fitUpdate = fit && recipient.fitState !== "geprueft" ? { fitState: fit.state, fitNote: fit.note || null } : {};
  const first = stored(chosen); const list = (candidates.includes(chosen) ? candidates : [chosen, ...candidates]).map(stored); // der Haupt-Entwurf steht immer auch unter den Vorschlägen
  await db.update(emailCampaignRecipients).set({ draftSubject: first.subject, draftText: first.text, draftOptions: list, draftApproach: first.key, draftNodeId: node.id, draftState: "entwurf", draftSource: source, draftAt: new Date(), ...fitUpdate }).where(eq(emailCampaignRecipients.id, recipient.id));
  return { id: recipient.id, subject: first.subject, text: first.text, options: list, approach: first.key, source, website: site?.url ?? website, nodeId: node.id, nodeLabel: node.label?.trim() || node.subject, fit: recipient.fitState === "geprueft" ? "geprueft" : fit?.state ?? recipient.fitState ?? null };
}

/**
 * Alle Entwürfe einer Kampagne auf einmal freigeben (approve = true) oder alle Freigaben zurücknehmen (approve = false),
 * damit man sie wieder einzeln durchliest. Nur Entwürfe, die zum aktuellen Schritt passen und deren E-Mail noch nicht raus ist.
 */
/** Erst-E-Mails (noch nichts gesendet) oder Follow-ups (schon mindestens eine E-Mail raus) – oder beides (null). */
export type DraftKind = "erste" | "followup" | null | undefined;
export const ofKind = (row: { sentCount: number }, kind: DraftKind) => !kind || (kind === "followup") === row.sentCount > 0;
/** Alle (bzw. nur `recipientIds` – Auswahl in der Freigabe) fertigen Entwürfe freigeben oder Freigaben zurücknehmen. */
export async function approveAllDrafts(db: Db, tenantId: number, campaignId: number, approve: boolean, kind: DraftKind = null, recipientIds: number[] | null = null) {
  const campaign = (await db.select().from(emailCampaigns).where(and(eq(emailCampaigns.id, campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0]; if (!campaign) throw new Error("Kampagne nicht gefunden.");
  const tree = (campaign.tree ?? { start: null, nodes: [] }) as EmailTree;
  const rows = await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaignId), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"])));
  const sentNodes = await sentNodeMap(db, tenantId, rows.filter((row) => row.sentCount > 0).map((row) => row.id));
  let changed = 0; let withoutDraft = 0; let templateOnly = 0; let notFitting = 0;
  const only = recipientIds ? new Set(recipientIds) : null; // leere Auswahl = niemand (nie „alle“)
  for (const row of rows) {
    if (only && !only.has(row.id)) continue; // Auswahl in der Freigabe
    if (!ofKind(row, kind)) continue; // nur Erst-E-Mails bzw. nur Follow-ups – getrennt freigeben
    const node = dueSendNode(tree, { ...row, sentNodeIds: sentNodes.get(row.id) ?? [] }); if (!node) continue; // auch Follow-ups, die noch in der Wartezeit stecken (vorab freigeben)
    const fits = Boolean(row.draftState) && draftFitsNode(row, node.id) && Boolean(row.draftSubject?.trim()) && (row.draftText ?? "").trim().length >= 10;
    if (approve) {
      if (!fits) { withoutDraft += 1; continue; }
      if (row.draftState === "freigegeben") continue;
      if (row.draftSource === "vorlage") { templateOnly += 1; continue; } // Ersatz aus der Vorlage (KI hat nicht geschrieben) – nie per „Alle freigeben“, nur bewusst einzeln
      if (row.fitState === "passt_nicht") { notFitting += 1; continue; } // passt laut KI vielleicht nicht zur Lead-Kategorie – erst prüfen, dann einzeln freigeben oder löschen
      await db.update(emailCampaignRecipients).set({ draftState: "freigegeben", draftNodeId: node.id, draftAt: new Date(), ...(row.nodeId === node.id ? { nextActionAt: new Date(Date.now() - 2000) } : {}) }).where(eq(emailCampaignRecipients.id, row.id)); changed += 1;
    } else if (row.draftState === "freigegeben" && fits) {
      await db.update(emailCampaignRecipients).set({ draftState: "entwurf", draftAt: new Date() }).where(eq(emailCampaignRecipients.id, row.id)); changed += 1;
    }
  }
  return approve ? { approved: changed, withoutDraft, templateOnly, notFitting } : { reverted: changed, withoutDraft: 0, templateOnly: 0, notFitting: 0 };
}
/** Je E-Mail-Schritt das jüngste echte Beispiel: so hat die KI die E-Mail für einen Kontakt tatsächlich geschrieben (für die Vorschau im Builder). */
export async function draftSamples(db: Db, tenantId: number, campaignId: number) {
  const rows = await db.select({ draftNodeId: emailCampaignRecipients.draftNodeId, draftSubject: emailCampaignRecipients.draftSubject, draftText: emailCampaignRecipients.draftText, draftApproach: emailCampaignRecipients.draftApproach, draftAt: emailCampaignRecipients.draftAt, name: emailCampaignRecipients.name, company: emailCampaignRecipients.company, email: emailCampaignRecipients.email }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaignId), isNotNull(emailCampaignRecipients.draftText))).orderBy(desc(emailCampaignRecipients.draftAt)).limit(400);
  const out = new Map<string, { nodeId: string; subject: string; text: string; name: string; approach: string | null; at: Date | null }>(); // je Schritt UND Ansatz das jüngste – der Builder zeigt nur Beispiele im gewählten Ansatz
  for (const row of rows) { const nodeId = row.draftNodeId ?? "__erste"; const key = `${nodeId}|${row.draftApproach ?? ""}`; if (out.has(key) || !row.draftText) continue; out.set(key, { nodeId, subject: row.draftSubject ?? "", text: row.draftText, name: row.name?.trim() || row.company?.trim() || row.email, approach: row.draftApproach ?? null, at: row.draftAt ?? null }); }
  return Array.from(out.values());
}
/** Alle noch nicht gesendeten Entwürfe einer Kampagne verwerfen (auch schon freigegebene) – die KI schreibt sie danach mit den aktuellen Regeln neu. */
export async function resetDrafts(db: Db, tenantId: number, campaignId: number, kind: DraftKind = null, recipientIds: number[] | null = null) {
  const open = await db.select({ id: emailCampaignRecipients.id, draftState: emailCampaignRecipients.draftState, sentCount: emailCampaignRecipients.sentCount }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaignId), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"])));
  const only = recipientIds ? new Set(recipientIds) : null; // leere Auswahl = niemand (nie „alle“)
  const ids = open.filter((row) => row.draftState && ofKind(row, kind) && (!only || only.has(row.id))).map((row) => row.id);
  if (ids.length) await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftApproach: null, draftNodeId: null, draftSource: null, draftAt: null }).where(inArray(emailCampaignRecipients.id, ids));
  return { reset: ids.length };
}
/**
 * Ansatz der Kampagne geändert (z. B. Drittanbieter → frei): offene, noch nicht gesendete Entwürfe, die dem alten Ansatz (oder dem alten individuellen)
 * folgten, auf den neuen umstellen – mit dem gespeicherten KI-Vorschlag im neuen Ansatz, sonst verwerfen (die KI schreibt neu).
 * Selbst geschriebene Texte und bewusst anders gewählte Ansätze je Kontakt bleiben. Schon freigegebene Entwürfe im alten Ansatz
 * brauchen danach eine neue Freigabe (der Text ist ja ein anderer).
 */
export async function realignDrafts(db: Db, tenantId: number, campaignId: number, from: DraftApproach, to: DraftApproach) {
  if (from === to) return { switched: 0, cleared: 0 };
  const rows = await db.select({ id: emailCampaignRecipients.id, draftState: emailCampaignRecipients.draftState, draftApproach: emailCampaignRecipients.draftApproach, draftOptions: emailCampaignRecipients.draftOptions, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
    .where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaignId), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState)));
  let switched = 0; let cleared = 0;
  for (const row of rows) {
    if (((row.draftApproach || from) !== from && row.draftApproach !== LEGACY_APPROACH) || row.draftSource === "hand") continue;
    const target = storedOptionFor(row, to);
    if (target) { await db.update(emailCampaignRecipients).set({ draftSubject: target.option.subject, draftText: target.option.text, draftApproach: to, draftSource: target.source, draftState: "entwurf", draftOptions: withoutLegacyOptions(row.draftOptions), draftAt: new Date() }).where(eq(emailCampaignRecipients.id, row.id)); switched += 1; }
    else { await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftApproach: null, draftNodeId: null, draftSource: null, draftAt: null }).where(eq(emailCampaignRecipients.id, row.id)); cleared += 1; }
  }
  return { switched, cleared };
}
/**
 * Gespeicherter Vorschlag im Ansatz `key`, der zum Haupt-Entwurf werden kann – samt der passenden Herkunft: Vorlage bleibt Vorlage
 * (geht nie per „Alle freigeben“ oder im Auto-Modus raus), ein KI-Text in einem KI-Entwurf bleibt KI. Ein KI-Vorschlag in einem
 * Entwurf, der selbst nur die Vorlage war, wird nicht übernommen – dann lieber neu schreiben lassen. `null` = neu schreiben lassen.
 */
function storedOptionFor(row: { draftOptions: unknown; draftSource: string | null }, key: DraftApproach): { option: DraftOption; source: string } | null {
  const option = Array.isArray(row.draftOptions) ? (row.draftOptions as DraftOption[]).find((item) => item?.key === key && item.subject?.trim() && (item.text ?? "").trim().length > 40) : null;
  if (!option) return null;
  const optionSource = option.source ?? (row.draftSource === "vorlage" ? "vorlage" : "ki");
  if (optionSource === "vorlage") return { option, source: "vorlage" };
  return row.draftSource === "ki" || row.draftSource === "kiweb" ? { option, source: row.draftSource } : null;
}
/** Gespeicherte Vorschläge ohne den alten individuellen Ansatz. */
function withoutLegacyOptions(options: unknown): DraftOption[] | null {
  return Array.isArray(options) ? (options as DraftOption[]).filter((item) => Boolean(approachOf(item?.key))) : null;
}
/**
 * Den individuellen Ansatz gibt es nicht mehr – nur noch Drittanbieter und den individuellen Vorschlag. Einmal nach dem Serverstart
 * (und vor dem Anzeigen unter „Freigeben“): Kampagnen mit „individuell“ stehen danach auf „frei“. Offene, noch nicht gesendete
 * Entwürfe im individuellen Ansatz – auch schon freigegebene – wechseln auf den gespeicherten KI-Vorschlag im Ansatz ihrer Kampagne
 * (dann wieder „zu prüfen“), sonst werden sie verworfen und die KI schreibt sie neu. Selbst geschriebene Texte bleiben, nur die
 * Angabe des Ansatzes wechselt. Alte individuelle Vorschläge verschwinden aus den Alternativen. Mehrfach ausführbar ohne Nebenwirkung.
 */
export async function retireIndividualApproach(db: Db, only?: { tenantId: number; campaignId: number }): Promise<{ campaigns: number; switched: number; cleared: number }> {
  const scope = only ? and(eq(emailCampaigns.id, only.campaignId), eq(emailCampaigns.tenantId, only.tenantId)) : undefined;
  // Reihenfolge der Kampagnen bleibt: „updatedAt“ ausdrücklich auf sich selbst setzen, sonst stellt MySQL die Zeit auf jetzt
  const moved = await db.update(emailCampaigns).set({ kiAnsatz: "frei", updatedAt: sql`${emailCampaigns.updatedAt}` }).where(scope ? and(scope, eq(emailCampaigns.kiAnsatz, LEGACY_APPROACH)) : eq(emailCampaigns.kiAnsatz, LEGACY_APPROACH));
  const legacy = or(eq(emailCampaignRecipients.draftApproach, LEGACY_APPROACH), sql`cast(${emailCampaignRecipients.draftOptions} as char) like ${`%"${LEGACY_APPROACH}"%`}`); // Vorauswahl – entschieden wird unten genau
  const rows = await db.select({ id: emailCampaignRecipients.id, campaignId: emailCampaignRecipients.campaignId, draftApproach: emailCampaignRecipients.draftApproach, draftOptions: emailCampaignRecipients.draftOptions, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
    .where(and(...(only ? [eq(emailCampaignRecipients.tenantId, only.tenantId), eq(emailCampaignRecipients.campaignId, only.campaignId)] : []), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState), legacy));
  const campaignIds = Array.from(new Set(rows.map((row) => row.campaignId)));
  const approachOfCampaign = new Map(campaignIds.length ? (await db.select({ id: emailCampaigns.id, kiAnsatz: emailCampaigns.kiAnsatz }).from(emailCampaigns).where(inArray(emailCampaigns.id, campaignIds))).map((row) => [row.id, kiAnsatzOf(row)] as const) : []);
  let switched = 0; let cleared = 0;
  for (const row of rows) {
    const approach = approachOfCampaign.get(row.campaignId) ?? "frei";
    const kept = withoutLegacyOptions(row.draftOptions); const hadLegacyOption = Array.isArray(row.draftOptions) && kept!.length !== (row.draftOptions as unknown[]).length;
    if (row.draftApproach !== LEGACY_APPROACH) { if (hadLegacyOption) await db.update(emailCampaignRecipients).set({ draftOptions: kept }).where(eq(emailCampaignRecipients.id, row.id)); continue; } // nur die alte Alternative weg
    if (row.draftSource === "hand") { await db.update(emailCampaignRecipients).set({ draftApproach: approach, draftOptions: kept }).where(eq(emailCampaignRecipients.id, row.id)); continue; } // eigener Text bleibt
    const target = storedOptionFor(row, approach);
    if (target) { await db.update(emailCampaignRecipients).set({ draftSubject: target.option.subject, draftText: target.option.text, draftApproach: approach, draftSource: target.source, draftOptions: kept, draftState: "entwurf", draftAt: new Date() }).where(eq(emailCampaignRecipients.id, row.id)); switched += 1; }
    else { await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftApproach: null, draftNodeId: null, draftSource: null, draftAt: null }).where(eq(emailCampaignRecipients.id, row.id)); cleared += 1; }
  }
  return { campaigns: Number((moved as unknown as [{ affectedRows?: number }])?.[0]?.affectedRows ?? 0), switched, cleared };
}
/**
 * Einmal nach dem Serverstart: ältere Entwürfe (vor dieser Version geschrieben), die nicht im Ansatz ihrer Kampagne stehen –
 * weil die KI den gewählten Ansatz ausgelassen hatte oder der Ansatz später umgestellt wurde –, auf den gespeicherten Vorschlag
 * im richtigen Ansatz umstellen. Nur offene, noch nicht freigegebene, nicht selbst geschriebene Entwürfe; der bisherige Text
 * bleibt als Alternative wählbar. Mehrfach ausführbar ohne Nebenwirkung.
 */
const ALIGN_DRAFTS_BEFORE = new Date("2026-10-28T10:30:00Z");
export async function alignStoredDrafts(db: Db, before = ALIGN_DRAFTS_BEFORE): Promise<number> {
  const campaigns = (await db.select({ id: emailCampaigns.id, kiModus: emailCampaigns.kiModus, reviewFirst: emailCampaigns.reviewFirst, kiAnsatz: emailCampaigns.kiAnsatz, isTemplate: emailCampaigns.isTemplate }).from(emailCampaigns).where(isNull(emailCampaigns.archivedAt))).filter((row) => !row.isTemplate && kiModusOf(row) !== "aus");
  let switched = 0;
  for (const campaign of campaigns) {
    const approach = kiAnsatzOf(campaign);
    const rows = await db.select({ id: emailCampaignRecipients.id, draftApproach: emailCampaignRecipients.draftApproach, draftOptions: emailCampaignRecipients.draftOptions, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), eq(emailCampaignRecipients.draftState, "entwurf"), lt(emailCampaignRecipients.draftAt, before)));
    for (const row of rows) {
      if (row.draftSource === "hand" || (row.draftApproach || approach) === approach) continue;
      const option = Array.isArray(row.draftOptions) ? (row.draftOptions as DraftOption[]).find((item) => item?.key === approach && item.subject?.trim() && (item.text ?? "").trim().length > 40) : null;
      if (!option) continue; // nichts Passendes gespeichert – bleibt, „Alle neu schreiben“ schreibt im richtigen Ansatz
      await db.update(emailCampaignRecipients).set({ draftSubject: option.subject, draftText: option.text, draftApproach: approach }).where(eq(emailCampaignRecipients.id, row.id)); switched += 1;
    }
  }
  return switched;
}
/**
 * Einmal nach dem Serverstart: Entwürfe, die noch mit der alten Anweisung (immer PV & WP) geschrieben wurden, in Kampagnen einer
 * anderen Leadsparte verwerfen – z. B. Wärmepumpen-Texte an Hausnotruf-Firmen. Die KI schreibt sie im richtigen Thema neu (mit
 * Freigabe: neu freigeben). Selbst geschriebene Texte bleiben. Mehrfach ausführbar ohne Nebenwirkung.
 */
export async function clearWrongSparteDrafts(db: Db): Promise<number> {
  const campaigns = (await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience, isTemplate: emailCampaigns.isTemplate }).from(emailCampaigns).where(isNull(emailCampaigns.archivedAt))).filter((row) => !row.isTemplate);
  let cleared = 0;
  for (const campaign of campaigns) {
    const sparte = sparteOfCampaign(campaign); if (isEnergySparte(sparte)) continue;
    const rows = await db.select({ id: emailCampaignRecipients.id, draftSubject: emailCampaignRecipients.draftSubject, draftText: emailCampaignRecipients.draftText, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState)));
    for (const row of rows) {
      if (row.draftSource === "hand" || fitsSparte(sparte, `${row.draftSubject ?? ""}\n${row.draftText ?? ""}`)) continue;
      await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftApproach: null, draftNodeId: null, draftSource: null, draftAt: null }).where(eq(emailCampaignRecipients.id, row.id)); cleared += 1;
    }
  }
  return cleared;
}
/**
 * Einmal nach dem Serverstart: offene Follow-up-Entwürfe (auch freigegebene, samt Alternativen) ohne „ohne lange Bindung“ – die Test-Leads
 * sind in Nachfass-Mails ein Geschenk, kostenlos und unverbindlich. Selbst geschriebene Texte bleiben. Mehrfach ausführbar ohne Nebenwirkung.
 */
export async function giftFollowUpDrafts(db: Db): Promise<number> {
  const rows = await db.select({ id: emailCampaignRecipients.id, sentCount: emailCampaignRecipients.sentCount, draftText: emailCampaignRecipients.draftText, draftOptions: emailCampaignRecipients.draftOptions, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
    .where(and(inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState), gte(emailCampaignRecipients.sentCount, 1)));
  let changed = 0;
  for (const row of rows) {
    const options = Array.isArray(row.draftOptions) ? row.draftOptions as DraftOption[] : null;
    const fix = (text: string) => shortParagraphs(giftFollowUp(text));
    const textChanged = row.draftSource !== "hand" && Boolean(row.draftText) && fix(row.draftText!) !== row.draftText;
    const optionsChanged = Boolean(options?.some((item) => item?.text && mentionsBinding(item.text)));
    if (!textChanged && !optionsChanged) continue;
    await db.update(emailCampaignRecipients).set({ draftText: textChanged ? fix(row.draftText!) : row.draftText, draftOptions: (options ? options.map((item) => (item?.text && mentionsBinding(item.text) ? { ...item, text: fix(item.text) } : item)) : row.draftOptions) as DraftOption[] | null }).where(eq(emailCampaignRecipients.id, row.id)); changed += 1;
  }
  return changed;
}
/**
 * Einmal nach dem Serverstart: der Satz „Sie zahlen nur für Leads, die passen“ kommt aus allen offenen Entwürfen (auch freigegebenen,
 * Erst-E-Mails wie Follow-ups, samt Alternativ-Vorschlägen) heraus – die Testphase ist kostenlos, der Satz passt nicht dazu.
 * Selbst geschriebene Texte bleiben, wie sie sind. Mehrfach ausführbar ohne Nebenwirkung. Gibt zurück, wie viele Entwürfe geändert wurden.
 */
export async function dropPayFitFromDrafts(db: Db): Promise<number> {
  const rows = await db.select({ id: emailCampaignRecipients.id, draftText: emailCampaignRecipients.draftText, draftSubject: emailCampaignRecipients.draftSubject, draftOptions: emailCampaignRecipients.draftOptions, draftSource: emailCampaignRecipients.draftSource }).from(emailCampaignRecipients)
    .where(and(inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState)));
  let changed = 0;
  for (const row of rows) {
    const options = Array.isArray(row.draftOptions) ? row.draftOptions as DraftOption[] : null;
    const touched = (row.draftSource !== "hand" && mentionsPayFit(row.draftText ?? "")) || Boolean(options?.some((item) => item?.text && mentionsPayFit(item.text)));
    if (!touched) continue;
    const text = row.draftSource === "hand" || !row.draftText ? row.draftText : shortParagraphs(dropPayFit(row.draftText));
    const nextOptions = options ? options.map((item) => (item?.text && mentionsPayFit(item.text) ? { ...item, text: shortParagraphs(dropPayFit(item.text)) } : item)) : row.draftOptions;
    await db.update(emailCampaignRecipients).set({ draftText: text, draftOptions: nextOptions as DraftOption[] | null }).where(eq(emailCampaignRecipients.id, row.id)); changed += 1;
  }
  return changed;
}
/**
 * Einmal nach dem Serverstart: Zahl der Fragen passend zur Leadsparte, dahinter ohne Klammern „Abgefragt werden beispielsweise … usw.“
 * (Hausnotruf: die Krankenkasse, bei der der Interessent versichert ist, der Pflegegrad, die Wohnsituation …) und die Logik-Kette „Der Interessent weiß danach, dass sich ein Fachbetrieb
 * bei ihm meldet, um ihm ein Angebot zu unterbreiten – er wartet also auf Ihren Anruf.“ – in den Vorlagen aller Kampagnen (die Zahl der Fragen
 * nur bei eingetragener oder erkannter Sparte) und in allen offenen, noch nicht gesendeten Entwürfen (auch freigegebenen). Dabei auch: nie Meta & Co. („online“), kurze Absätze. Hausnotruf und Elektrorollstuhl
 * sechs Fragen, Alarmanlage acht, PV & WP zehn, andere Sparten ohne feste Zahl („anhand gezielter Fragen“). Mehrfach ausführbar.
 */
export async function fixQuestionCounts(db: Db): Promise<{ campaigns: number; drafts: number }> {
  const campaigns = await db.select({ id: emailCampaigns.id, name: emailCampaigns.name, leadSparte: emailCampaigns.leadSparte, audience: emailCampaigns.audience, tree: emailCampaigns.tree, updatedAt: emailCampaigns.updatedAt }).from(emailCampaigns).where(isNull(emailCampaigns.archivedAt));
  let fixedCampaigns = 0; let fixedDrafts = 0;
  for (const campaign of campaigns) {
    const sparte = sparteOfCampaign(campaign); const known = sparte.source !== "standard"; // Vorlagen nur bei eingetragener/erkannter Sparte – KI-Entwürfe sind immer für die Sparte der Kampagne geschrieben
    const tree = campaign.tree ? fixTreeQuestions(campaign.tree as EmailTree, sparte, { counts: known }) : null; // Beispiele und Kette in allen Kampagnen – die Zahl der Fragen nur bei gewählter/erkannter Sparte
    if (tree) { await db.update(emailCampaigns).set({ tree, updatedAt: campaign.updatedAt }).where(eq(emailCampaigns.id, campaign.id)); fixedCampaigns += 1; } // Reihenfolge der Kampagnen bleibt
    const rows = await db.select({ id: emailCampaignRecipients.id, sentCount: emailCampaignRecipients.sentCount, draftSource: emailCampaignRecipients.draftSource, draftSubject: emailCampaignRecipients.draftSubject, draftText: emailCampaignRecipients.draftText, draftOptions: emailCampaignRecipients.draftOptions }).from(emailCampaignRecipients)
      .where(and(eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState)));
    // Test-Angebot je Entwurf: Erst-E-Mail die Zahl der Sparte (PV & WP 20, sonst 10), Follow-ups dieselbe Zahl wie die E-Mail davor
    const followIds = rows.filter((row) => row.sentCount > 0).map((row) => row.id);
    const sent = followIds.length ? await db.select({ recipientId: emailCampaignEvents.recipientId, body: emailCampaignEvents.body, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.kind, "gesendet"), inArray(emailCampaignEvents.recipientId, followIds))) : [];
    const offerOf = (row: { id: number; sentCount: number }) => testOfferFor(sparte, row.sentCount > 0 ? promisedTestLeads(sent.filter((event) => event.recipientId === row.id)) : null); // Erst-E-Mail: Zahl der Sparte, Follow-up: dieselbe Zahl wie davor
    // nie Meta & Co. („online“), kurze Absätze, Zahl der Fragen mit Beispielen ohne Klammern und der Logik-Kette, Test-Angebot mit der richtigen Zahl
    const refresh = (text: string, testLeads: number | null) => shortParagraphs(withQuestionTopics(fixQuestionCount(cleanDraftText(text, testLeads), sparte), sparte));
    const subjectWith = (subject: string, testLeads: number | null) => (testLeads === null ? dropAdPlatforms(subject) : withTestOffer(dropAdPlatforms(subject), testLeads));
    for (const row of rows) {
      const testLeads = offerOf(row);
      const own = row.draftSource === "hand" && row.sentCount === 0 ? null : testLeads; // selbst geschriebene Erst-E-Mail: die Zahl bleibt, wie sie dasteht
      const text = row.draftText ? refresh(row.draftText, own) : row.draftText; const subject = row.draftSubject ? subjectWith(row.draftSubject, own) : row.draftSubject;
      const options = Array.isArray(row.draftOptions) ? (row.draftOptions as DraftOption[]).map((item) => item?.text ? { ...item, ...(item.subject ? { subject: subjectWith(item.subject, testLeads) } : {}), text: refresh(item.text, testLeads) } : item) : row.draftOptions;
      if (text === row.draftText && subject === row.draftSubject && JSON.stringify(options) === JSON.stringify(row.draftOptions)) continue;
      await db.update(emailCampaignRecipients).set({ draftSubject: subject, draftText: text, draftOptions: options as DraftOption[] | null }).where(eq(emailCampaignRecipients.id, row.id)); fixedDrafts += 1;
    }
  }
  return { campaigns: fixedCampaigns, drafts: fixedDrafts };
}
/**
 * Einmal nach dem Serverstart: offene Entwürfe, die nur der „Ersatz aus der Vorlage“ sind (die KI-Prüfung hatte den KI-Text früher
 * fälschlich verworfen), verwerfen – die KI schreibt sie mit den neuen Regeln neu (Webseite, Impressum, Anrede). Nur Kampagnen mit
 * KI-Versand, nur nicht freigegebene Entwürfe, nur wenn die KI eingerichtet ist. Mehrfach ausführbar.
 */
export async function clearTemplateFallbackDrafts(db: Db): Promise<number> {
  if (!process.env.ANTHROPIC_API_KEY) return 0;
  const campaigns = (await db.select({ id: emailCampaigns.id, kiModus: emailCampaigns.kiModus, reviewFirst: emailCampaigns.reviewFirst, isTemplate: emailCampaigns.isTemplate }).from(emailCampaigns).where(isNull(emailCampaigns.archivedAt))).filter((row) => !row.isTemplate && kiModusOf(row) !== "aus");
  let cleared = 0;
  for (const campaign of campaigns) {
    const result = await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftApproach: null, draftNodeId: null, draftSource: null, draftAt: null })
      .where(and(eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), eq(emailCampaignRecipients.draftState, "entwurf"), eq(emailCampaignRecipients.draftSource, "vorlage")));
    cleared += Number((result as unknown as [{ affectedRows?: number }])?.[0]?.affectedRows ?? 0);
  }
  return cleared;
}
/** Die nächsten Entwürfe schreiben – für Empfänger, deren aktueller Schritt eine E-Mail ist und die noch keinen passenden Entwurf haben; oder für bestimmte Empfänger neu. */
export async function generateDrafts(db: Db, tenantId: number, input: { campaignId: number; recipientIds?: number[] | null; limit?: number | null; kind?: DraftKind }) {
  const limit = Math.max(1, Math.min(10, input.limit ?? 5));
  let ids = input.recipientIds?.slice(0, 10) ?? [];
  if (!ids.length) {
    const campaign = (await db.select().from(emailCampaigns).where(and(eq(emailCampaigns.id, input.campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0]; if (!campaign) throw new Error("Kampagne nicht gefunden.");
    const tree = (campaign.tree ?? { start: null, nodes: [] }) as EmailTree;
    const rows = (await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, input.campaignId), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]))).orderBy(asc(emailCampaignRecipients.id))).filter((row) => ofKind(row, input.kind)); // nur Erst-E-Mails bzw. nur Follow-ups, wenn gewünscht
    const sentNodes = await sentNodeMap(db, tenantId, rows.filter((row) => row.sentCount > 0).map((row) => row.id));
    const nodeOf = (row: Recipient) => dueSendNode(tree, { ...row, sentNodeIds: sentNodes.get(row.id) ?? [] });
    const open = rows.filter((row) => { const node = nodeOf(row); return node && (!row.draftState || !draftFitsNode(row, node.id)); });
    ids = [...open.filter((row) => row.nodeId === nodeOf(row)?.id), ...open.filter((row) => row.nodeId !== nodeOf(row)?.id)].slice(0, limit).map((row) => row.id); // erst die fälligen (am E-Mail-Schritt), dann Erst-E-Mails und Follow-ups, die noch in der Wartezeit stecken
  }
  // Nur die Fassung der Kampagne (die zweite gibt es in der Freigabe auf Klick) und bis zu 3 gleichzeitig – der ausgewählte Kontakt ist so schnell fertig
  const owner = (await db.select({ id: emailCampaigns.id, kiAnsatz: emailCampaigns.kiAnsatz }).from(emailCampaigns).where(and(eq(emailCampaigns.id, input.campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0];
  const onlyApproach = owner ? kiAnsatzOf(owner) : null;
  const drafts: Array<Awaited<ReturnType<typeof draftForRecipient>>> = []; let next = 0;
  const failedIds: number[] = []; const busyIds: number[] = []; // busy = die KI schreibt diesen Entwurf gerade schon (Vorschreiben/Versandlauf) – kein Fehler
  const worker = async () => { while (next < ids.length) { const id = ids[next++]; const started = Date.now(); try { const run = await withDraftLock(id, async () => ({ made: await draftForRecipient(db, tenantId, id, { onlyApproach }) })); if (!run) busyIds.push(id); else if (run.made) { drafts.push(run.made); noteDraftWritten(Date.now() - started); } else failedIds.push(id); } catch { failedIds.push(id); } } };
  await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
  drafts.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  return { drafts, failed: failedIds.length, failedIds, busy: busyIds.length, busyIds, ai: drafts.some((draft) => draft.source === "ki" || draft.source === "kiweb") };
}

/* ---------------------------------------------------------------- Entwürfe vorschreiben (auch nachts) */
const draftingNow = new Set<number>(); // Empfänger, für die gerade ein Entwurf entsteht (Versandlauf oder Vorschreiben) – nie zweimal gleichzeitig
const prewriteFailedAt = new Map<number, number>(); // Entwurf ging schief (z. B. KI überlastet) → diesen Empfänger 10 Minuten in Ruhe lassen (keine Endlosschleife), dann neuer Versuch
const PREWRITE_RETRY_MS = 10 * 60_000;
export const isDrafting = (recipientId: number) => draftingNow.has(recipientId);
/** Tempo der KI beim Schreiben (letzte 15 Minuten) – für „KI schreibt noch X · ca. Y Min.“ auf der Karte. */
const draftsWritten: Array<{ at: number; ms: number }> = [];
export function noteDraftWritten(ms: number) { draftsWritten.push({ at: Date.now(), ms }); if (draftsWritten.length > 600) draftsWritten.splice(0, draftsWritten.length - 600); }
let prewriteOpen = new Map<number, number>(); // offene Entwürfe je Kampagne beim letzten Durchgang
export function writingPace(now = Date.now()) {
  const recent = draftsWritten.filter((item) => now - item.at < 15 * 60_000);
  const span = recent.length ? Math.max(5, (now - Math.min(...recent.map((item) => item.at))) / 60_000) : 0;
  const perMinute = recent.length >= 2 ? Math.round((recent.length / span) * 10) / 10 : null;
  return { perMinute, avgSeconds: recent.length ? Math.round(recent.reduce((sum, item) => sum + item.ms, 0) / recent.length / 1000) : null, open: new Map(prewriteOpen) };
}
/**
 * Wie läuft das Schreiben gerade? Tempo (Entwürfe pro Minute), Dauer je Entwurf, voraussichtlich fertig in … Minuten (diese Kampagne) – und
 * ein Hinweis in einfachen Worten, wenn der KI-Anbieter bremst oder ungewöhnlich lange braucht.
 */
export async function writingStatus(campaignId: number) {
  const pace = writingPace(); const { aiHealthView } = await import("./_core/llm"); const health = aiHealthView();
  const status = health.lastError?.status ?? null;
  const hint = status === 401 || status === 403 ? "Der KI-Schlüssel wird gerade abgelehnt – bitte in Railway prüfen (ANTHROPIC_API_KEY)." : health.busy ? "Der KI-Anbieter ist gerade überlastet oder bremst (zu viele Anfragen) – die App versucht es automatisch weiter." : health.timeouts ? "Die KI antwortet gerade sehr langsam – die App versucht es automatisch weiter." : pace.avgSeconds && pace.avgSeconds > 75 ? `Die KI braucht gerade länger als sonst (ca. ${pace.avgSeconds} Sekunden je Entwurf).` : null;
  return { perMinute: pace.perMinute, avgSeconds: pace.avgSeconds, etaMinutes: writingEtaMinutes(campaignId), hint };
}
/**
 * Wann ist die KI mit einer Kampagne fertig? Sie schreibt reihum aus allen Kampagnen – fertig ist diese, wenn je Kampagne höchstens so viele
 * geschrieben sind, wie hier offen sind. null = noch kein Tempo bekannt.
 */
export function writingEtaMinutes(campaignId: number, now = Date.now()): number | null {
  const pace = writingPace(now); return roundRobinEta(Array.from(pace.open.values()), pace.open.get(campaignId) ?? 0, pace.perMinute);
}
/** Reihum geschrieben: fertig ist eine Kampagne mit `mine` offenen, wenn aus jeder Kampagne höchstens so viele geschrieben sind. */
export function roundRobinEta(open: number[], mine: number, perMinute: number | null): number | null {
  if (!mine || !perMinute) return null;
  let before = 0; for (const count of open) before += Math.min(count, mine);
  return Math.max(1, Math.round(before / perMinute));
}
/** Entwurf schreiben, aber nie zweimal gleichzeitig für denselben Empfänger – null, wenn gerade schon einer entsteht. */
/** Gespeicherte Fassung im gewünschten Ansatz (echter Text, keine Vorlage) – zum sofortigen Umstellen. */
const targetOptionOf = (options: DraftOption[], approach: DraftApproach) => options.find((item) => item?.key === approach && item.source !== "vorlage" && item.subject?.trim() && (item.text ?? "").trim().length > 40) ?? null;
/** Die aktuelle Fassung als Vorschlag sichern, bevor umgestellt wird – so geht beim Wechseln nichts verloren (auch eigene Texte nicht). */
const withCurrentAsOption = (row: { draftOptions: unknown; draftApproach: string | null; draftSubject: string | null; draftText: string | null; draftSource: string | null }): DraftOption[] => {
  const options = Array.isArray(row.draftOptions) ? [...(row.draftOptions as DraftOption[])] : [];
  const key = row.draftApproach === "drittanbieter" || row.draftApproach === "frei" ? row.draftApproach : null;
  if (!key || !row.draftSubject?.trim() || !(row.draftText ?? "").trim()) return options;
  const current: DraftOption = { key, label: approachLabel(key), subject: row.draftSubject, text: row.draftText!, source: row.draftSource === "vorlage" ? "vorlage" : "ki" };
  const index = options.findIndex((item) => item?.key === key);
  if (index >= 0) options[index] = { ...options[index], subject: current.subject, text: current.text, source: current.source }; else options.push(current);
  return options;
};
/**
 * A/B-Test in der Freigabe: den ausgewählten Kontakten einen Ansatz zuordnen (Drittanbieter oder frei). Die Zuordnung gilt für alle E-Mails
 * des Kontakts (auch Follow-ups). Gibt es den Entwurf schon in diesem Ansatz (Fassung unter den Vorschlägen), wird sofort umgestellt – auch
 * freigegebene und selbst geschriebene (die eigene Fassung bleibt als Vorschlag wählbar); sonst schreibt die KI ihn im Hintergrund neu (auch
 * bei pausierter Kampagne – du hast es ausgelöst). Nur ein eigener Text ohne fertige Fassung im Ziel-Ansatz bleibt stehen.
 * Umgestellte Entwürfe stehen wieder auf „Zu prüfen“ (der Text ist ja ein anderer). Was hier (z. B. durch einen Neustart) liegen bleibt,
 * holt fixApproachMismatches im Minutentakt nach – und der Versand wartet bei falschem Ansatz (siehe sales-outreach).
 */
export async function assignDraftApproach(db: Db, tenantId: number, input: { campaignId: number; recipientIds: number[]; approach: DraftApproach }) {
  const campaign = (await db.select({ id: emailCampaigns.id }).from(emailCampaigns).where(and(eq(emailCampaigns.id, input.campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0]; if (!campaign) throw new Error("Kampagne nicht gefunden.");
  const ids = Array.from(new Set(input.recipientIds)).slice(0, 500); if (!ids.length) throw new Error("Bitte mindestens einen Kontakt auswählen.");
  const rows = await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.id, ids), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"])));
  let switched = 0; let kept = 0; const rewrite: number[] = [];
  for (const row of rows) {
    if (draftingNow.has(row.id)) { await db.update(emailCampaignRecipients).set({ approachPick: input.approach }).where(eq(emailCampaignRecipients.id, row.id)); rewrite.push(row.id); continue; } // schreibt gerade – danach in diesem Ansatz neu
    if (!row.draftState || row.draftApproach === input.approach) { await db.update(emailCampaignRecipients).set({ approachPick: input.approach }).where(eq(emailCampaignRecipients.id, row.id)); if (row.draftState) kept += 1; continue; } // ohne Entwurf: die KI schreibt ihn gleich in diesem Ansatz
    const options = withCurrentAsOption(row); const option = targetOptionOf(options, input.approach);
    if (option) { await db.update(emailCampaignRecipients).set({ approachPick: input.approach, draftOptions: options, draftSubject: option.subject, draftText: option.text, draftApproach: input.approach, draftState: "entwurf", draftAt: new Date(), ...(row.draftSource === "hand" ? { draftSource: "ki" } : {}) }).where(eq(emailCampaignRecipients.id, row.id)); switched += 1; continue; } // Fassung ist da – sofort umstellen (auch freigegebene und eigene; die alte Fassung bleibt als Vorschlag)
    if (row.draftSource === "hand") { await db.update(emailCampaignRecipients).set({ approachPick: input.approach }).where(eq(emailCampaignRecipients.id, row.id)); kept += 1; continue; } // eigener Text ohne fertige Ziel-Fassung – bleibt und geht so raus
    await db.update(emailCampaignRecipients).set({ approachPick: input.approach, draftState: null, draftSubject: null, draftText: null, draftOptions: options.length ? options : null, draftNodeId: null, draftSource: null, draftApproach: null }).where(eq(emailCampaignRecipients.id, row.id)); rewrite.push(row.id); // neu schreiben lassen – die alte Fassung bleibt als Vorschlag erhalten
  }
  if (rewrite.length) void rewriteInApproach(db, tenantId, rewrite, input.approach);
  return { assigned: rows.length, switched, kept, rewriting: rewrite.length };
}
/** Im Hintergrund in einem Ansatz neu schreiben (3 gleichzeitig) – wer gerade geschrieben wird, kommt danach dran. */
async function rewriteInApproach(db: Db, tenantId: number, ids: number[], approach: DraftApproach) {
  let next = 0;
  const worker = async () => { while (next < ids.length) { const id = ids[next++]; for (let attempt = 0; attempt < 20 && draftingNow.has(id); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 3000)); await withDraftLock(id, async () => { const fresh = (await db.select({ draftState: emailCampaignRecipients.draftState, draftApproach: emailCampaignRecipients.draftApproach }).from(emailCampaignRecipients).where(eq(emailCampaignRecipients.id, id)).limit(1))[0]; if (fresh?.draftState && fresh.draftApproach === approach) return null; return draftForRecipient(db, tenantId, id, { onlyApproach: approach }); }).catch((error) => console.error("[A/B-Ansatz]", error instanceof Error ? error.message.slice(0, 160) : error)); } };
  await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
}
/**
 * A/B-Test absichern: Kontakte, deren Entwurf noch im falschen Ansatz steht (zugeordneter Ansatz ≠ Ansatz des Entwurfs – z. B. weil der
 * Server beim Umstellen neu gestartet ist oder die KI gerade nicht konnte), im Minutentakt nachziehen: gespeicherte Fassung sofort
 * umstellen, sonst schreibt die KI neu (höchstens 3 je Durchgang). Eigene Texte (draftSource „hand“) bleiben unangetastet – sie gehen so
 * raus, wie sie dastehen. Freigegebene stehen danach wieder auf „Zu prüfen“; bis dahin hält der Versandlauf solche E-Mails zurück.
 */
const abTries = new Map<number, { day: string; count: number }>();
export async function fixApproachMismatches(db: Db, options: { max?: number } = {}): Promise<{ switched: number; rewritten: number; open: number }> {
  const max = Math.max(1, options.max ?? 12);
  const mismatch = sql`(${emailCampaignRecipients.draftApproach} is null or ${emailCampaignRecipients.draftApproach} <> ${emailCampaignRecipients.approachPick})`;
  const notHand = sql`(${emailCampaignRecipients.draftSource} is null or ${emailCampaignRecipients.draftSource} <> 'hand')`;
  const rows = await db.select({ id: emailCampaignRecipients.id, tenantId: emailCampaignRecipients.tenantId, approachPick: emailCampaignRecipients.approachPick, draftOptions: emailCampaignRecipients.draftOptions, draftApproach: emailCampaignRecipients.draftApproach, draftSubject: emailCampaignRecipients.draftSubject, draftText: emailCampaignRecipients.draftText, draftSource: emailCampaignRecipients.draftSource })
    .from(emailCampaignRecipients).innerJoin(emailCampaigns, eq(emailCampaignRecipients.campaignId, emailCampaigns.id))
    .where(and(inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), inArray(emailCampaignRecipients.approachPick, ["drittanbieter", "frei"]), isNotNull(emailCampaignRecipients.draftState), mismatch, notHand, eq(emailCampaigns.isTemplate, false), isNull(emailCampaigns.archivedAt), inArray(emailCampaigns.status, ["aktiv", "pausiert"])))
    .orderBy(asc(emailCampaignRecipients.id)).limit(Math.max(50, max));
  let switched = 0; const toRewrite: Array<{ id: number; tenantId: number; approach: DraftApproach }> = [];
  for (const row of rows.slice(0, max)) {
    if (draftingNow.has(row.id)) continue; // schreibt gerade – nächster Durchgang
    const approach = row.approachPick as DraftApproach;
    const options2 = withCurrentAsOption(row); const option = targetOptionOf(options2, approach);
    if (option) { await db.update(emailCampaignRecipients).set({ draftOptions: options2, draftSubject: option.subject, draftText: option.text, draftApproach: approach, draftState: "entwurf", draftAt: new Date() }).where(eq(emailCampaignRecipients.id, row.id)); switched += 1; continue; }
    toRewrite.push({ id: row.id, tenantId: row.tenantId, approach });
  }
  let rewritten = 0;
  const day = new Date().toDateString();
  for (const item of toRewrite.filter((entry) => (abTries.get(entry.id)?.day === day ? abTries.get(entry.id)!.count : 0) < 2).slice(0, 3)) { // höchstens 3 KI-Aufrufe je Durchgang, je Kontakt höchstens 2 Versuche am Tag – nie eine Dauerschleife
    if (!(await backgroundAiAllowed(db, item.tenantId))) break; // Tagesbudget erreicht – morgen weiter
    const tries = abTries.get(item.id); abTries.set(item.id, { day, count: tries?.day === day ? tries.count + 1 : 1 });
    const made = await withDraftLock(item.id, () => draftForRecipient(db, item.tenantId, item.id, { onlyApproach: item.approach })).catch((error) => { console.error("[A/B-Ansatz] Umstellen:", error instanceof Error ? error.message.slice(0, 160) : error); return null; });
    if (made) rewritten += 1;
  }
  return { switched, rewritten, open: rows.length - switched - rewritten };
}
export async function withDraftLock<T>(recipientId: number, run: () => Promise<T>): Promise<T | null> {
  if (draftingNow.has(recipientId)) return null;
  draftingNow.add(recipientId);
  try { return await run(); } finally { draftingNow.delete(recipientId); }
}
/**
 * Schreibt die KI für diese Kampagne die Entwürfe von selbst vor? Nur laufend (aktiv) – pausierte bekommen nichts vorgeschrieben –, „KI mit Freigabe“,
 * Vorschreiben nicht abgeschaltet (Schalter je Kampagne), KI eingerichtet.
 */
export function prewritesDrafts(campaign: { status: string; kiModus?: string | null; reviewFirst?: boolean | null; isTemplate?: boolean | null; archivedAt?: Date | null; prewrite?: boolean | null }): boolean {
  return campaign.status === "aktiv" && campaign.prewrite !== false && !campaign.isTemplate && !campaign.archivedAt && kiModusOf(campaign) === "freigabe" && Boolean(process.env.ANTHROPIC_API_KEY);
}
/** Wer braucht noch einen Entwurf? Offene Empfänger, deren nächster Schritt eine E-Mail ist und die noch keinen passenden Entwurf haben – erst die fälligen, dann die in der Wartezeit (je nach Reihenfolge der Aufnahme). */
async function openDraftIds(db: Db, campaign: { id: number; tenantId: number; tree: unknown }): Promise<number[]> {
  const tree = (campaign.tree ?? { start: null, nodes: [] }) as EmailTree;
  const rows = await db.select({ id: emailCampaignRecipients.id, nodeId: emailCampaignRecipients.nodeId, status: emailCampaignRecipients.status, sentCount: emailCampaignRecipients.sentCount, nextActionAt: emailCampaignRecipients.nextActionAt, lastSentAt: emailCampaignRecipients.lastSentAt, openedAt: emailCampaignRecipients.openedAt, clickedAt: emailCampaignRecipients.clickedAt, clickedUrls: emailCampaignRecipients.clickedUrls, draftState: emailCampaignRecipients.draftState, draftNodeId: emailCampaignRecipients.draftNodeId })
    .from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, campaign.tenantId), eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]))).orderBy(asc(emailCampaignRecipients.id));
  const sentNodes = await sentNodeMap(db, campaign.tenantId, rows.filter((row) => row.sentCount > 0).map((row) => row.id));
  const withNode = rows.map((row) => ({ row, node: dueSendNode(tree, { ...row, sentNodeIds: sentNodes.get(row.id) ?? [] }) })).filter((item) => item.node && (!item.row.draftState || !draftFitsNode(item.row, item.node.id)));
  return [...withNode.filter((item) => item.row.nodeId === item.node!.id), ...withNode.filter((item) => item.row.nodeId !== item.node!.id)].map((item) => item.row.id);
}
/**
 * Entwürfe vorschreiben: Sobald eine Kampagne mit „KI mit Freigabe“ gestartet ist, schreibt die KI im Hintergrund ALLE fehlenden Entwürfe –
 * die Erst-E-Mails aller Kontakte und die Follow-ups, deren Wartezeit läuft. Unabhängig von Versandfenster, Drip und Tageslimit (die gelten
 * nur fürs Senden), also auch nachts und am Wochenende. Je Durchgang höchstens `max` Entwürfe, bis zu `parallel` gleichzeitig, und nur so lange,
 * wie `budgetMs` erlaubt – mehrere Kampagnen kommen reihum dran. Gibt zurück, wie viele geschrieben wurden und wie viele noch fehlen.
 */
let prewriteBusy = false;
let prewritePause = new Map<number, "budget" | "vorrat" | null>();
/** Für die Freigabe: schreibt die KI gerade nicht vor, weil das Tagesbudget erreicht ist oder der Vorrat reicht? */
export const prewritePauseOf = (tenantId: number) => prewritePause.get(tenantId) ?? null;
/**
 * Vorschreiben mit Maß: Die KI schreibt im Hintergrund höchstens so viele Entwürfe auf Vorrat, wie in etwa 2 Tagen rausgehen können
 * (2 × Tageslimit, über alle laufenden Kampagnen zusammen). Gehen E-Mails raus, schreibt sie nach. Und nie über das KI-Tagesbudget.
 */
async function prewritePauseReason(db: Db, tenantId: number): Promise<"budget" | "vorrat" | null> {
  if (!(await backgroundAiAllowed(db, tenantId))) return "budget";
  const limit = await campaignDailyLimit(db, tenantId);
  const ready = Number((await db.select({ count: sql<number>`count(*)` }).from(emailCampaignRecipients).innerJoin(emailCampaigns, eq(emailCampaignRecipients.campaignId, emailCampaigns.id)).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaigns.status, "aktiv"), isNull(emailCampaigns.archivedAt), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState))))[0]?.count ?? 0);
  return ready >= 2 * limit ? "vorrat" : null;
}
/** Ein Durchgang Vorschreiben – nie zwei gleichzeitig (der Minutentakt überspringt, solange einer läuft). null = es lief schon einer. */
const fitFailedAt = new Map<number, number>(); // Nachprüfung ging schief → 10 Minuten in Ruhe lassen
/**
 * Kategorie-Prüfung für schon geschriebene Entwürfe nachholen (Entwürfe von vor der Prüfung): nur laufende Kampagnen mit bekannter Lead-Kategorie
 * und eingeschalteter KI („KI schreibt vor“), nur offene Kontakte mit Entwurf. Passt eine Firma laut KI nicht, wird sie markiert – ein freigegebener, noch nicht
 * gesendeter Entwurf geht zurück auf „Zu prüfen“ (so geht nichts an eine unpassende Firma raus). Der Entwurf selbst bleibt, wie er ist.
 */
export async function checkFitBatch(db: Db, options: { campaignId?: number | null; max?: number; parallel?: number } = {}): Promise<{ checked: number; flagged: number; open: number }> {
  if (!process.env.ANTHROPIC_API_KEY) return { checked: 0, flagged: 0, open: 0 };
  const max = Math.max(1, options.max ?? 12); const parallel = Math.max(1, Math.min(4, options.parallel ?? 4)); const now = Date.now();
  const conditions = [eq(emailCampaigns.status, "aktiv"), isNull(emailCampaigns.archivedAt)]; if (options.campaignId) conditions.push(eq(emailCampaigns.id, options.campaignId));
  const budgetOk = new Map<number, boolean>(); const allowed = async (tenantId: number) => { if (!budgetOk.has(tenantId)) budgetOk.set(tenantId, await backgroundAiAllowed(db, tenantId)); return budgetOk.get(tenantId)!; };
  const campaigns = [] as Array<typeof emailCampaigns.$inferSelect>;
  for (const row of await db.select().from(emailCampaigns).where(and(...conditions))) if (!row.isTemplate && kiModusOf(row) !== "aus" && row.prewrite !== false && sparteOfCampaign(row).source !== "standard" && await allowed(row.tenantId)) campaigns.push(row); // „KI schreibt vor“ aus = auch keine Nachprüfung; Tagesbudget erreicht = Pause bis morgen
  const jobs: Array<{ campaign: typeof campaigns[number]; id: number }> = []; let open = 0;
  for (const campaign of campaigns) {
    const rows = await db.select({ id: emailCampaignRecipients.id }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, campaign.tenantId), eq(emailCampaignRecipients.campaignId, campaign.id), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]), isNotNull(emailCampaignRecipients.draftState), isNull(emailCampaignRecipients.fitState))).orderBy(asc(emailCampaignRecipients.id));
    const todo = rows.filter((row) => !draftingNow.has(row.id)); open += todo.length;
    for (const row of todo) if (now - (fitFailedAt.get(row.id) ?? 0) >= PREWRITE_RETRY_MS && jobs.length < max) jobs.push({ campaign, id: row.id });
  }
  let checked = 0; let flagged = 0; let next = 0;
  const worker = async () => { while (next < jobs.length) { const { campaign, id } = jobs[next++];
    try {
      const recipient = (await db.select().from(emailCampaignRecipients).where(eq(emailCampaignRecipients.id, id)).limit(1))[0]; if (!recipient || recipient.fitState || !recipient.draftState) continue;
      const lead = recipient.leadId ? (await db.select().from(leads).where(eq(leads.id, recipient.leadId)).limit(1))[0] ?? null : null;
      const sparte = await withCategoryHints(db, campaign.tenantId, campaign, sparteOfCampaign(campaign, campaignListOf(campaign, lead?.listName)));
      const category = (sparte as { categories?: string[] }).categories?.length ? (sparte as { categories?: string[] }).categories!.join(", ") : sparte.label;
      const website = websiteOf(lead?.metadata, recipient.email); const site = website ? await readWebsiteCached(website) : null;
      const info: Record<string, string> = { Firma: lead?.company ?? recipient.company ?? "", Ort: lead?.city ?? "", PLZ: String(lead?.postcode ?? ""), Webseite: website ?? "", Liste: campaignListOf(campaign, lead?.listName) ?? "" };
      if (site) { const profile = extractProfile([{ url: site.url, text: site.text }]); if (profile.services.length) info["Leistungen laut Webseite"] = profile.services.join(", "); }
      const fit = await aiFitCheck(category, info, site ? { url: site.url, text: site.text.split(/\n+/).filter((line) => !PORTAL_RE.test(line)).join("\n") } : null);
      if (!fit) { fitFailedAt.set(id, Date.now()); continue; }
      await db.update(emailCampaignRecipients).set({ fitState: fit.state, fitNote: fit.note || null }).where(and(eq(emailCampaignRecipients.id, id), isNull(emailCampaignRecipients.fitState)));
      if (fit.state === "passt_nicht") { flagged += 1; await db.update(emailCampaignRecipients).set({ draftState: "entwurf", draftAt: new Date() }).where(and(eq(emailCampaignRecipients.id, id), eq(emailCampaignRecipients.draftState, "freigegeben"))); } // freigegeben, aber noch nicht raus → zurück zur Prüfung
      checked += 1; fitFailedAt.delete(id);
    } catch (error) { fitFailedAt.set(id, Date.now()); console.error("[KI-Prüfung]", error instanceof Error ? error.message.slice(0, 200) : error); }
  } };
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
  return { checked, flagged, open: Math.max(0, open - checked) };
}
export async function prewriteTick(db: Db, options: { campaignId?: number | null; max?: number; parallel?: number; budgetMs?: number } = {}) {
  if (prewriteBusy) return null; prewriteBusy = true;
  try {
    const result = await prewriteDrafts(db, options);
    // A/B-Test: liegen gebliebene Ansatz-Umstellungen nachziehen (gespeicherte Fassung sofort, sonst KI)
    const ab = options.campaignId ? { switched: 0, rewritten: 0, open: 0 } : await fixApproachMismatches(db).catch(() => ({ switched: 0, rewritten: 0, open: 0 }));
    // danach: schon geschriebene Entwürfe auf die Lead-Kategorie nachprüfen (wenige, solange noch Entwürfe fehlen – Schreiben geht vor)
    const fit = options.campaignId ? { checked: 0, flagged: 0, open: 0 } : await checkFitBatch(db, { max: result.open > 0 ? 4 : 12 }).catch(() => ({ checked: 0, flagged: 0, open: 0 }));
    return { ...result, abSwitched: ab.switched, abRewritten: ab.rewritten, abOpen: ab.open, fitChecked: fit.checked, fitFlagged: fit.flagged, fitOpen: fit.open };
  } finally { prewriteBusy = false; }
}
export async function prewriteDrafts(db: Db, options: { campaignId?: number | null; max?: number; parallel?: number; budgetMs?: number } = {}): Promise<{ written: number; failed: number; open: number }> {
  if (!process.env.ANTHROPIC_API_KEY) return { written: 0, failed: 0, open: 0 };
  const started = Date.now(); const max = Math.max(1, options.max ?? 16); const parallel = Math.max(1, Math.min(4, options.parallel ?? 4)); const budgetMs = options.budgetMs ?? 50_000;
  const conditions = [eq(emailCampaigns.status, "aktiv"), isNull(emailCampaigns.archivedAt)]; if (options.campaignId) conditions.push(eq(emailCampaigns.id, options.campaignId)); // pausierte: nichts vorschreiben
  const campaigns = (await db.select({ id: emailCampaigns.id, tenantId: emailCampaigns.tenantId, tree: emailCampaigns.tree, status: emailCampaigns.status, kiModus: emailCampaigns.kiModus, kiAnsatz: emailCampaigns.kiAnsatz, reviewFirst: emailCampaigns.reviewFirst, isTemplate: emailCampaigns.isTemplate, archivedAt: emailCampaigns.archivedAt, prewrite: emailCampaigns.prewrite }).from(emailCampaigns).where(and(...conditions))).filter((row) => prewritesDrafts(row));
  const now = Date.now(); let open = 0;
  const queues: Array<Array<{ tenantId: number; id: number; approach: DraftApproach }>> = []; const openNow = new Map<number, number>();
  const pauseOf = new Map<number, "budget" | "vorrat" | null>(); // je Firma: warum die KI gerade nichts vorschreibt
  for (const campaign of campaigns) {
    if (!pauseOf.has(campaign.tenantId)) pauseOf.set(campaign.tenantId, await prewritePauseReason(db, campaign.tenantId));
    const ids = await openDraftIds(db, campaign); open += ids.length; openNow.set(campaign.id, ids.length);
    if (pauseOf.get(campaign.tenantId)) continue; // Budget erreicht oder Vorrat reicht – nichts im Hintergrund schreiben
    const approach = kiAnsatzOf(campaign); // im Hintergrund nur die Fassung, die wirklich rausgeht – doppelt so schnell; die zweite gibt es in der Freigabe auf Klick
    queues.push(ids.filter((id) => !draftingNow.has(id) && now - (prewriteFailedAt.get(id) ?? 0) >= PREWRITE_RETRY_MS).map((id) => ({ tenantId: campaign.tenantId, id, approach })));
  }
  prewriteOpen = openNow; prewritePause = pauseOf;
  const order: Array<{ tenantId: number; id: number; approach: DraftApproach }> = []; // reihum aus allen laufenden Kampagnen
  for (let index = 0; order.length < max && queues.some((queue) => index < queue.length); index += 1) for (const queue of queues) if (index < queue.length && order.length < max) order.push(queue[index]);
  let written = 0; let failed = 0; let next = 0;
  const worker = async () => {
    while (next < order.length && Date.now() - started < budgetMs) {
      const item = order[next++]; const begun = Date.now();
      const result = await withDraftLock(item.id, () => draftForRecipient(db, item.tenantId, item.id, { onlyApproach: item.approach })).catch(() => { prewriteFailedAt.set(item.id, Date.now()); failed += 1; return null; });
      if (result) { written += 1; prewriteFailedAt.delete(item.id); noteDraftWritten(Date.now() - begun); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, order.length) }, worker));
  return { written, failed, open: Math.max(0, open - written) };
}

/** Freigabe-Liste einer Kampagne: alle offenen Empfänger, deren aktueller Schritt eine E-Mail ist, die noch nicht raus ist – mit dem Namen des Schritts. */
/**
 * Gespeicherte Entwürfe säubern: Aroundhome (auch „Around Home“) kommt nirgends vor – nicht im Text, nicht im Betreff,
 * nicht in den Alternativ-Vorschlägen. Steht es im Betreff, wird der Entwurf verworfen und neu geschrieben.
 * Dazu die geglättete Formulierung zur Vorqualifizierung. Gibt zurück, wie viele Entwürfe geändert/verworfen wurden.
 */
export async function cleanStoredDrafts(db: Db, tenantId: number, campaignId?: number | null): Promise<{ cleaned: number; reset: number }> {
  const hit = or(sql`${emailCampaignRecipients.draftText} like '%über%Fragen%'`, sql`lower(${emailCampaignRecipients.draftText}) like '%round%home%'`, sql`lower(${emailCampaignRecipients.draftSubject}) like '%round%home%'`, sql`lower(cast(${emailCampaignRecipients.draftOptions} as char)) like '%round%home%'`, sql`cast(${emailCampaignRecipients.draftOptions} as char) like '%über%Fragen%'`);
  const rows = await db.select({ id: emailCampaignRecipients.id, draftText: emailCampaignRecipients.draftText, draftSubject: emailCampaignRecipients.draftSubject, draftOptions: emailCampaignRecipients.draftOptions }).from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), ...(campaignId ? [eq(emailCampaignRecipients.campaignId, campaignId)] : []), hit));
  let cleaned = 0; let reset = 0;
  for (const row of rows) {
    if (PORTAL_RE.test(row.draftSubject ?? "")) { await db.update(emailCampaignRecipients).set({ draftState: null, draftSubject: null, draftText: null, draftOptions: null, draftNodeId: null }).where(eq(emailCampaignRecipients.id, row.id)); reset += 1; continue; } // Betreff mit Portal-Namen → neu schreiben lassen
    const text = row.draftText ? cleanDraftText(row.draftText) : row.draftText;
    const options = Array.isArray(row.draftOptions) ? (row.draftOptions as DraftOption[]).filter((option) => !PORTAL_RE.test(option.subject ?? "")).map((option) => ({ ...option, text: cleanDraftText(option.text ?? "") })) : row.draftOptions;
    if (text !== row.draftText || JSON.stringify(options) !== JSON.stringify(row.draftOptions)) { await db.update(emailCampaignRecipients).set({ draftText: text, draftOptions: options as DraftOption[] | null }).where(eq(emailCampaignRecipients.id, row.id)); cleaned += 1; }
  }
  return { cleaned, reset };
}
const mentionsPortal = (item: { draftSubject?: string | null; draftText?: string | null; draftOptions?: unknown }) => PORTAL_RE.test(item.draftSubject ?? "") || PORTAL_RE.test(item.draftText ?? "") || (Array.isArray(item.draftOptions) && (item.draftOptions as DraftOption[]).some((option) => PORTAL_RE.test(`${option.subject ?? ""} ${option.text ?? ""}`)));

export async function reviewQueue(db: Db, tenantId: number, campaignId: number) {
  const repaired = await cleanStoredDrafts(db, tenantId, campaignId).catch(() => ({ cleaned: 0, reset: 0 })); // vor dem Anzeigen: nichts mit Aroundhome
  await retireIndividualApproach(db, { tenantId, campaignId }).catch(() => null); // und nichts mehr im alten individuellen Ansatz
  const campaign = (await db.select().from(emailCampaigns).where(and(eq(emailCampaigns.id, campaignId), eq(emailCampaigns.tenantId, tenantId))).limit(1))[0]; if (!campaign) throw new Error("Kampagne nicht gefunden.");
  const tree = (campaign.tree ?? { start: null, nodes: [] }) as EmailTree;
  const all = await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.tenantId, tenantId), eq(emailCampaignRecipients.campaignId, campaignId), inArray(emailCampaignRecipients.status, ["wartet", "laeuft"]))).orderBy(asc(emailCampaignRecipients.id));
  // Was ging an diese Kontakte schon raus? Für Follow-ups: die E-Mail davor (Betreff, Datum), wie viele Test-Leads darin versprochen wurden – und welche Schritte schon raus sind
  const followIds = all.filter((row) => row.sentCount > 0).map((row) => row.id);
  const sentRows = followIds.length ? await db.select({ recipientId: emailCampaignEvents.recipientId, nodeId: emailCampaignEvents.nodeId, subject: emailCampaignEvents.subject, body: emailCampaignEvents.body, createdAt: emailCampaignEvents.createdAt }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.tenantId, tenantId), eq(emailCampaignEvents.kind, "gesendet"), inArray(emailCampaignEvents.recipientId, followIds))).orderBy(asc(emailCampaignEvents.id)) : [];
  const sentOf = (recipientId: number) => sentRows.filter((event) => event.recipientId === recipientId);
  const stopOnReply = stopsOnReply(campaign); const now = Date.now();
  // Fällige E-Mails (am E-Mail-Schritt), Erst-E-Mails – und Follow-ups, die noch in der Wartezeit stecken: die stehen mit „fällig ab …“ schon vorab zur Freigabe
  const rows = all.map((row) => {
    const sentNodeIds = sentOf(row.id).map((event) => event.nodeId).filter((id): id is string => Boolean(id));
    const current = row.nodeId ? tree.nodes.find((node) => node.id === row.nodeId) : null;
    if (current && current.type === "send") return { row, node: current, dueAt: null as Date | null };
    if (current && row.sentCount > 0) { if (stopOnReply && row.repliedAt) return null; const ahead = upcomingSend(tree, { ...row, sentNodeIds }, now); return ahead ? { row, node: ahead.node, dueAt: ahead.readyAt.getTime() > now + 60_000 ? ahead.readyAt : null } : null; }
    const node = dueSendNode(tree, { ...row, sentNodeIds }); return node && row.sentCount === 0 ? { row, node, dueAt: null as Date | null } : null;
  }).filter((item): item is { row: Recipient; node: Extract<EmailNode, { type: "send" }>; dueAt: Date | null } => Boolean(item));
  const leadIds = Array.from(new Set(rows.map(({ row }) => row.leadId).filter((id): id is number => typeof id === "number")));
  const leadRows = leadIds.length ? await db.select({ id: leads.id, publicId: leads.publicId, city: leads.city, listName: leads.listName, company: leads.company, firstName: leads.firstName, lastName: leads.lastName, metadata: leads.metadata }).from(leads).where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds))) : [];
  // Liste je Kontakt: die Liste DIESER Kampagne, in der er steht – ein Kontakt aus zwei Listen (z. B. erst „Photovoltaik ICP“, dann auch
  // „Wärmepumpe ICP“) trägt als Hauptliste die zuerst hochgeladene; in der Wärmepumpe-Kampagne soll dort „Wärmepumpe ICP“ stehen.
  const campaignLists = audienceLists((campaign.audience ?? null) as never);
  const tagLists = new Map<number, string[]>();
  if (campaignLists.length && leadIds.length) {
    const tagRows = await db.select({ id: tags.id, name: tags.name }).from(tags).where(and(eq(tags.tenantId, tenantId), inArray(tags.name, campaignLists.map((name) => `Liste: ${name}`.slice(0, 80)))));
    if (tagRows.length) { const nameOf = new Map(tagRows.map((tag) => [tag.id, campaignLists.find((name) => `Liste: ${name}`.slice(0, 80) === tag.name) ?? ""])); for (const link of await db.select({ leadId: leadTagAssignments.leadId, tagId: leadTagAssignments.tagId }).from(leadTagAssignments).where(and(inArray(leadTagAssignments.leadId, leadIds), inArray(leadTagAssignments.tagId, tagRows.map((tag) => tag.id))))) { const name = nameOf.get(link.tagId); if (name) tagLists.set(link.leadId, [...(tagLists.get(link.leadId) ?? []), name]); } }
  }
  const listOfLead = (lead: { id: number; listName: string | null } | null) => !lead ? null : !campaignLists.length || (lead.listName && campaignLists.includes(lead.listName)) ? lead.listName : tagLists.get(lead.id)?.[0] ?? lead.listName;
  const items = rows.map(({ row, node, dueAt }) => { const found = leadRows.find((item) => item.id === row.leadId) ?? null; const lead = found ? { ...found, listName: listOfLead(found) } : null; const fits = draftFitsNode(row, node.id); const sent = row.sentCount > 0 ? sentOf(row.id) : []; const last = sent[sent.length - 1] ?? null; const promised = sent.length ? promisedTestLeads(sent) : null; const offer = testOfferFor(sparteOfCampaign(campaign, campaignListOf(campaign, lead?.listName)), promised); return { id: row.id, writing: draftingNow.has(row.id) /* die KI schreibt diesen Entwurf gerade (im Hintergrund) */, approachPick: row.approachPick ?? null, /* A/B-Test: von Hand zugeordneter Ansatz */ fitState: row.fitState ?? null, fitNote: row.fitNote ?? null, /* passt laut KI vielleicht nicht zur Lead-Kategorie */ email: row.email, name: row.name, company: row.company ?? lead?.company ?? null, city: lead?.city ?? null, listName: lead?.listName ?? null, publicId: lead?.publicId ?? null, website: websiteOf(lead?.metadata, row.email), nodeId: node.id, nodeLabel: node.label?.trim() || node.subject, followUp: row.sentCount > 0, step: row.sentCount + 1, dueAt, sentBefore: last ? { subject: last.subject ?? "", at: last.createdAt, count: sent.length } : null, testLeads: offer, promisedBefore: promised, draftSubject: fits ? row.draftSubject : null, draftText: fits ? row.draftText : null, draftOptions: (fits ? withoutLegacyOptions(row.draftOptions) ?? [] : []) as DraftOption[], draftApproach: fits ? approachOf(row.draftApproach) : null, draftState: (fits ? row.draftState || null : null) as "entwurf" | "freigegeben" | null, draftSource: fits ? row.draftSource : null, draftAt: fits ? row.draftAt : null }; });
  const withDraft = items.filter((item) => item.draftText);
  return { items, prewriting: prewritesDrafts(campaign), prewritePause: prewritesDrafts(campaign) ? prewritePauseOf(tenantId) : null, /* „budget“ oder „vorrat“: warum die KI gerade nicht vorschreibt */ prewrite: campaign.prewrite !== false, /* Schalter „KI schreibt vor“ dieser Kampagne */  counts: { passtNicht: items.filter((item) => item.fitState === "passt_nicht" && item.draftState !== "freigegeben").length, fitUnchecked: campaign.status === "aktiv" && campaign.prewrite !== false && sparteOfCampaign(campaign).source !== "standard" && process.env.ANTHROPIC_API_KEY ? items.filter((item) => item.draftState && !item.fitState).length : 0, /* Kategorie-Prüfung: noch nicht geprüfte Entwürfe */ offen: items.filter((item) => !item.draftState).length, entwurf: items.filter((item) => item.draftState === "entwurf").length, freigegeben: items.filter((item) => item.draftState === "freigegeben").length, erste: items.filter((item) => !item.followUp).length, followUps: items.filter((item) => item.followUp).length, faellig: items.filter((item) => !item.dueAt).length, spaeter: items.filter((item) => item.dueAt).length }, portalCheck: { checked: withDraft.length, found: withDraft.filter(mentionsPortal).length, cleaned: repaired.cleaned, reset: repaired.reset } }; // prewriting: die KI schreibt die fehlenden Entwürfe im Hintergrund vor (auch nachts)
}

/** Entwurf speichern, freigeben oder Freigabe zurücknehmen – gilt für den aktuellen Schritt des Empfängers. Freigegeben = geht beim nächsten Lauf raus. */
export async function saveDraft(db: Db, tenantId: number, input: { recipientId: number; subject: string; text: string; approve: boolean; approach?: DraftApproach | null }) {
  const recipient = (await db.select().from(emailCampaignRecipients).where(and(eq(emailCampaignRecipients.id, input.recipientId), eq(emailCampaignRecipients.tenantId, tenantId))).limit(1))[0];
  if (!recipient) throw new Error("Empfänger nicht gefunden.");
  if (!["wartet", "laeuft"].includes(recipient.status)) throw new Error("Dieser Kontakt steckt in keiner laufenden Serie mehr.");
  const { node } = await loadContext(db, tenantId, recipient, recipient.draftNodeId);
  const sent = await db.select({ id: emailCampaignEvents.id }).from(emailCampaignEvents).where(and(eq(emailCampaignEvents.recipientId, recipient.id), eq(emailCampaignEvents.kind, "gesendet"), eq(emailCampaignEvents.nodeId, node.id))).limit(1);
  if (sent.length) throw new Error(`Die E-Mail „${node.label?.trim() || node.subject}“ ist an diesen Kontakt schon raus.`);
  const subject = input.subject.trim().slice(0, 300); const text = input.text.trim();
  if (input.approve && (!subject || text.length < 10)) throw new Error("Bitte Betreff und Text ausfüllen.");
  await db.update(emailCampaignRecipients).set({ draftSubject: subject || null, draftText: text || null, draftNodeId: node.id, draftState: input.approve ? "freigegeben" : "entwurf", draftSource: subject !== (recipient.draftSubject ?? "").trim() || text !== (recipient.draftText ?? "").trim() ? "hand" : recipient.draftSource ?? "hand", ...(input.approach ? { draftApproach: input.approach } : {}), draftAt: new Date(), ...(input.approve && recipient.nodeId === node.id ? { nextActionAt: new Date(Date.now() - 2000) } : {}) }).where(eq(emailCampaignRecipients.id, recipient.id));
  return { id: recipient.id, draftState: input.approve ? "freigegeben" as const : "entwurf" as const };
}
