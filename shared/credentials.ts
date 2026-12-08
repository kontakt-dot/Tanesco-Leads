/**
 * Zugangsdaten für Partner (Benutzer → Integration → Endpoint → „Anmeldung nötig“).
 * Gespeicherte Geheimnisse kommen nie zurück in den Browser: An ihrer Stelle steht SAVED_SECRET; wer speichert, ohne neu einzutippen,
 * behält den gespeicherten Wert. Benutzernamen sind kein Geheimnis – sie kommen lesbar zurück, damit man sieht, welcher Zugang drin ist
 * (z. B. Test oder Live).
 */
export const SAVED_SECRET = "••••••••";

/** Zugangsfeld, dessen Wert kein Geheimnis ist (Benutzername, Login, E-Mail, Client-ID): lesbar statt Punkte, auch gespeichert. */
export const isPlainCredential = (name: string) => /^(user|username|user_name|benutzer|benutzername|login|e-?mail|mail|account|client_?id)$/i.test(name.trim());

/** v451: Kopfzeilen mit Schlüsseln (Authorization, Token, Key …) kommen wie Passwörter nie zurück in den Browser – an ihrer Stelle steht SAVED_SECRET. */
export const isSecretHeader = (name: string) => /authori[sz]ation|token|secret|passw|api[-_ ]?key|(^|[-_ ])key$/i.test(name.trim());
export const presentHeaders = <T extends { name: string; value: string }>(pairs: T[]): T[] => pairs.map((pair) => (pair.value && isSecretHeader(pair.name) ? { ...pair, value: SAVED_SECRET } : pair));
/** v458: Wert einer Kopfzeile ohne das Wort davor („Bearer abc“ → „abc“) – für die Prüfung, ob dort das eigene Passwort steht. */
export const headerSecretValue = (value: string | null | undefined): string => String(value ?? "").trim().replace(/^(bearer|basic|token|apikey|api-key)\s+/i, "").trim();
/** Beim Speichern: Steht noch SAVED_SECRET da (nicht neu eingetippt), bleibt der gespeicherte Wert derselben Kopfzeile. */
export const keepSavedHeaders = <T extends { name: string; value: string }>(incoming: T[], previous: Array<{ name: string; value: string }>): T[] => incoming.filter((pair) => pair.name).map((pair) => (pair.value === SAVED_SECRET ? { ...pair, value: previous.find((item) => item.name.trim().toLowerCase() === pair.name.trim().toLowerCase())?.value ?? "" } : pair));
