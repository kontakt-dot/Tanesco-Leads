/**
 * Willkommensmail und Erinnerungen beim Anlegen eines Zugangs – Standardtexte und welche Vorlage wer bekommt.
 * Gemeinsam für den Server (server/email-onboarding.ts) und die Vorschau, damit beide dieselben Texte und Regeln haben.
 */
export type OnboardingKind = "willkommen" | "erinnerung_1" | "erinnerung_2" | "erinnerung_3";
export const ONBOARDING_KINDS: OnboardingKind[] = ["willkommen", "erinnerung_1", "erinnerung_2", "erinnerung_3"];
/**
 * v437 (Wunsch 04.12.: „Pass die Willkommensmails an je nach Rolle – Vertriebler, Admin und Qualitätskontrolle“): Für wen eine Vorlage ist.
 * `null` = Kunden (Käufer, Lieferanten – „Sie“, wie bisher). Das Team bekommt eigene Mails im Du: je Rolle eine Willkommensmail,
 * dazu gemeinsame Erinnerungen („team“).
 */
export type MailAudience = "vertrieb" | "admin" | "qualitaet" | /* v438 */ "agent" | "team";
export const AUDIENCE_LABEL: Record<MailAudience | "kunden", string> = { kunden: "Kunden", vertrieb: "Vertriebler", admin: "Admin", qualitaet: "Qualitätskontrolle", agent: "Agenten", team: "Team" };
/** Welche Vorlagen gelten für diesen Zugang? Willkommensmail je Rolle, Erinnerungen fürs ganze Team. Unbekannte interne Rollen: wie bisher die Kunden-Vorlagen. */
export function mailAudienceOf(membership: { role?: string | null; partnerType?: string | null }): { welcome: MailAudience | null; reminders: MailAudience | null } {
  if ((membership.partnerType ?? "intern") !== "intern") return { welcome: null, reminders: null };
  const welcome: MailAudience | null = membership.role === "vertrieb" ? "vertrieb" : membership.role === "qualitaet" ? "qualitaet" : membership.role === "agent" ? "agent" : membership.role === "admin" || membership.role === "inhaber" || membership.role === "manager" ? "admin" : null;
  return { welcome, reminders: welcome ? "team" : null };
}
const SIGN_DU = "<p>Bei Fragen antworte einfach auf diese E-Mail.</p><p>Viele Grüße<br>Dein Team von {{firma_plattform}}</p>";
const LOGIN_DU = "<p><strong>Adresse:</strong> {{login_url}}<br><strong>Benutzername:</strong> {{email}}<br><strong>Passwort:</strong> {{passwort}}</p>";
const PASSWORD_DU = "<p>Bitte ändere dein Passwort nach der ersten Anmeldung: oben rechts auf deinen Namen → „Passwort ändern“.</p>";

/** Standardvorlagen – werden je Mandant einmal angelegt und können danach bearbeitet werden. */
export const DEFAULT_TEMPLATES: Array<{ kind: OnboardingKind; name: string; subject: string; delayDays: number; bodyHtml: string; audience?: MailAudience }> = [
  { kind: "willkommen", name: "Willkommen bei Tanesco Leads", subject: "Willkommen bei {{firma_plattform}}, {{vorname}}!", delayDays: 0, bodyHtml: "<p>Hallo {{vorname}} {{nachname}},</p><p>Ihr Zugang zu {{firma_plattform}} ist eingerichtet. So melden Sie sich an:</p><p><strong>Adresse:</strong> {{login_url}}<br><strong>Benutzername:</strong> {{email}}<br><strong>Passwort:</strong> {{passwort}}</p><p>Nach der ersten Anmeldung sehen Sie Ihre Leads, Auslieferungen und Reklamationen im Bereich „Mein Bereich“.</p><p>Bei Fragen antworten Sie einfach auf diese E-Mail.</p><p>Viele Grüße<br>Ihr Team von {{firma_plattform}}</p>" },
  { kind: "erinnerung_1", name: "Erinnerung: Ihr Zugang wartet", subject: "Ihr Zugang zu {{firma_plattform}} wartet auf Sie", delayDays: 3, bodyHtml: "<p>Hallo {{vorname}},</p><p>Sie haben sich noch nicht bei {{firma_plattform}} angemeldet. Ihr Zugang ist bereit:</p><p><strong>{{login_url}}</strong><br>Benutzername: {{email}}</p><p>Falls Sie Ihr Passwort nicht mehr haben, nutzen Sie bitte „Passwort vergessen“ auf der Anmeldeseite.</p><p>Viele Grüße<br>Ihr Team von {{firma_plattform}}</p>" },
  { kind: "erinnerung_2", name: "Zweite Erinnerung", subject: "Kurze Erinnerung: Anmeldung bei {{firma_plattform}}", delayDays: 7, bodyHtml: "<p>Hallo {{vorname}},</p><p>nur eine kurze Erinnerung: Ihr Zugang zu {{firma_plattform}} ist weiterhin für Sie reserviert.</p><p>Anmelden: <strong>{{login_url}}</strong></p><p>Gern helfen wir bei der ersten Anmeldung – antworten Sie einfach auf diese E-Mail.</p><p>Viele Grüße<br>Ihr Team von {{firma_plattform}}</p>" },
  // v437: das Team – je Rolle eine Willkommensmail, im Du
  { kind: "willkommen", audience: "vertrieb", name: "Willkommen im Vertrieb", subject: "Willkommen im Vertrieb, {{vorname}}!", delayDays: 0, bodyHtml: `<p>Hallo {{vorname}},</p><p>dein Zugang zu {{firma_plattform}} ist eingerichtet. So meldest du dich an:</p>${LOGIN_DU}<p>Nach der Anmeldung öffnest du links im Menü unter „Vertrieb“ die <strong>Vertriebspipeline</strong>. Dort stehen die Kontakte, die dir zugeteilt sind – vom ersten Anruf bis zum Abschluss.</p>${PASSWORD_DU}${SIGN_DU}` },
  { kind: "willkommen", audience: "admin", name: "Willkommen als Admin", subject: "Dein Admin-Zugang zu {{firma_plattform}}, {{vorname}}", delayDays: 0, bodyHtml: `<p>Hallo {{vorname}},</p><p>dein Zugang als <strong>Admin</strong> zu {{firma_plattform}} ist eingerichtet. So meldest du dich an:</p>${LOGIN_DU}<p>Als Admin siehst du alles: Dashboard, Leads, Bestellungen, Gespräche, Vertrieb, Kunden und Einstellungen. Du legst Kunden und Teammitglieder an und lieferst Leads aus.</p>${PASSWORD_DU}${SIGN_DU}` },
  { kind: "willkommen", audience: "qualitaet", name: "Willkommen in der Qualitätskontrolle", subject: "Willkommen in der Qualitätskontrolle, {{vorname}}!", delayDays: 0, bodyHtml: `<p>Hallo {{vorname}},</p><p>dein Zugang zu {{firma_plattform}} ist eingerichtet. So meldest du dich an:</p>${LOGIN_DU}<p>Du arbeitest im Bereich <strong>Gespräche</strong>. So gehst du bei jedem Gespräch vor:</p><ol><li>Gespräch öffnen und die Aufnahme ganz anhören.</li><li>Die Prüffragen beantworten: Ja, Nein oder Unklar.</li><li>Entscheiden: Freigeben, Zur Prüfung oder Zurückweisen.</li></ol><p>Entscheiden kannst du, sobald die ganze Aufnahme gelaufen ist. Entscheidest du anders als die KI, schreib kurz dazu, warum – das hilft, sie zu verbessern.</p>${PASSWORD_DU}${SIGN_DU}` },
  // v438: Agenten – eigene Gespräche nachhören und die Bestenliste
  { kind: "willkommen", audience: "agent", name: "Willkommen für Agenten", subject: "Dein Zugang zu deinen Gesprächen, {{vorname}}", delayDays: 0, bodyHtml: `<p>Hallo {{vorname}},</p><p>dein Zugang zu {{firma_plattform}} ist eingerichtet. So meldest du dich an:</p>${LOGIN_DU}<p>Du siehst zwei Bereiche:</p><ul><li><strong>Meine Gespräche</strong> – hör dir deine Gespräche an und sieh, wie sie bewertet wurden: freigegeben, zur Prüfung oder zurückgewiesen, mit den Prüffragen und dem Grund.</li><li><strong>Bestenliste</strong> – wo du im Team stehst: deine Leads, deine Quote und deine Gespräche.</li></ul>${PASSWORD_DU}${SIGN_DU}` },
  // v437: Erinnerungen fürs Team (alle Rollen), im Du
  { kind: "erinnerung_1", audience: "team", name: "Erinnerung ans Team: Zugang wartet", subject: "Dein Zugang zu {{firma_plattform}} wartet, {{vorname}}", delayDays: 3, bodyHtml: "<p>Hallo {{vorname}},</p><p>du hast dich noch nicht bei {{firma_plattform}} angemeldet. Dein Zugang ist bereit:</p><p><strong>{{login_url}}</strong><br>Benutzername: {{email}}</p><p>Falls du dein Passwort nicht mehr hast, antworte einfach auf diese E-Mail – wir setzen es dir neu.</p><p>Viele Grüße<br>Dein Team von {{firma_plattform}}</p>" },
  { kind: "erinnerung_2", audience: "team", name: "Zweite Erinnerung ans Team", subject: "Kurze Erinnerung: deine Anmeldung bei {{firma_plattform}}", delayDays: 7, bodyHtml: "<p>Hallo {{vorname}},</p><p>nur eine kurze Erinnerung: Dein Zugang zu {{firma_plattform}} ist weiterhin für dich bereit.</p><p>Anmelden: <strong>{{login_url}}</strong></p><p>Wenn es bei der ersten Anmeldung hakt, antworte einfach auf diese E-Mail.</p><p>Viele Grüße<br>Dein Team von {{firma_plattform}}</p>" },
];
/** Standardtext einer Vorlage (gleiche Art und gleiche Zielgruppe) – für „Standardtext wiederherstellen“. */
export const defaultTemplateFor = (template: { kind?: string | null; audience?: string | null }) => DEFAULT_TEMPLATES.find((item) => item.kind === template.kind && (item.audience ?? null) === (template.audience ?? null));

/**
 * Welche Vorlagen bekommt dieser Zugang? Je Art die seiner Zielgruppe (v437: Willkommensmail je Rolle, Erinnerungen fürs Team); gibt es für
 * eine Art keine eigene, gilt die für Kunden. Nur aktive – ist die eigene Vorlage aus, geht diese Mail nicht raus.
 */
export function onboardingTemplatesFor<T extends { kind: string | null; audience?: string | null; status: string }>(all: T[], membership: { role?: string | null; partnerType?: string | null }): T[] {
  const audience = mailAudienceOf(membership);
  return ONBOARDING_KINDS.flatMap((kind) => {
    const wanted = kind === "willkommen" ? audience.welcome : audience.reminders;
    const own = wanted ? all.filter((template) => template.kind === kind && template.audience === wanted) : [];
    return own.length ? own : all.filter((template) => template.kind === kind && !template.audience);
  }).filter((template) => template.status === "aktiv");
}

