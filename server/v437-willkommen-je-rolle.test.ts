import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_TEMPLATES, defaultTemplateFor, mailAudienceOf, onboardingTemplatesFor } from "../shared/onboarding-mails";

/**
 * Version 437 – Wunsch: „Pass die Willkommensmails an je nach Rolle – Vertriebler, Admin und Qualitätskontrolle“ (Agenten folgen mit
 * Version 438). Team-Mails duzen, Kunden-Mails bleiben beim Sie. Alle Namen erfunden.
 */
type Template = { id: number; kind: string; audience: string | null; status: string };
const row = (id: number, kind: string, audience: string | null, status = "aktiv"): Template => ({ id, kind, audience, status });
const all: Template[] = [
  row(1, "willkommen", null), row(2, "erinnerung_1", null), row(3, "erinnerung_2", null),
  row(4, "willkommen", "vertrieb"), row(5, "willkommen", "admin"), row(6, "willkommen", "qualitaet"),
  row(7, "erinnerung_1", "team"), row(8, "erinnerung_2", "team"), row(9, "frei", null),
];
const ids = (membership: { role: string; partnerType: string }, templates = all) => onboardingTemplatesFor(templates, membership).map((template) => template.id);

describe("Version 437 – Willkommensmail je Rolle", () => {
  it("welche Zielgruppe jemand ist", () => {
    expect(mailAudienceOf({ role: "vertrieb", partnerType: "intern" })).toEqual({ welcome: "vertrieb", reminders: "team" });
    expect(mailAudienceOf({ role: "admin", partnerType: "intern" })).toEqual({ welcome: "admin", reminders: "team" });
    expect(mailAudienceOf({ role: "inhaber", partnerType: "intern" })).toEqual({ welcome: "admin", reminders: "team" });
    expect(mailAudienceOf({ role: "qualitaet", partnerType: "intern" })).toEqual({ welcome: "qualitaet", reminders: "team" });
    // Kunden – auch wenn ihre Rolle „vertrieb“ heißt (Käufer-Zugänge haben eine Rolle, sind aber Kunden)
    expect(mailAudienceOf({ role: "vertrieb", partnerType: "käufer" })).toEqual({ welcome: null, reminders: null });
    expect(mailAudienceOf({ role: "viewer", partnerType: "lieferant" })).toEqual({ welcome: null, reminders: null });
    // ältere interne Rollen ohne eigene Mail: wie bisher die Kunden-Vorlagen
    expect(mailAudienceOf({ role: "support", partnerType: "intern" })).toEqual({ welcome: null, reminders: null });
  });

  it("jede Rolle bekommt ihre Willkommensmail und die Erinnerungen fürs Team; Kunden die Kunden-Mails", () => {
    expect(ids({ role: "vertrieb", partnerType: "intern" })).toEqual([4, 7, 8]);
    expect(ids({ role: "admin", partnerType: "intern" })).toEqual([5, 7, 8]);
    expect(ids({ role: "qualitaet", partnerType: "intern" })).toEqual([6, 7, 8]);
    expect(ids({ role: "viewer", partnerType: "käufer" })).toEqual([1, 2, 3]);
    expect(ids({ role: "support", partnerType: "intern" })).toEqual([1, 2, 3]);
  });

  it("ist die Vorlage einer Rolle aus, bekommt diese Rolle keine Willkommensmail – ohne eigene Vorlage gilt die Kunden-Vorlage", () => {
    const off = all.map((template) => template.id === 4 ? { ...template, status: "entwurf" } : template);
    expect(ids({ role: "vertrieb", partnerType: "intern" }, off)).toEqual([7, 8]);
    const withoutOwn = all.filter((template) => template.id !== 6 && template.id !== 7);
    expect(ids({ role: "qualitaet", partnerType: "intern" }, withoutOwn)).toEqual([1, 2, 8]);
  });

  it("Standardtexte: Team im Du, Kunden unverändert im Sie; Zurücksetzen findet den Text derselben Zielgruppe", () => {
    const team = DEFAULT_TEMPLATES.filter((template) => template.audience);
    expect(team.map((template) => `${template.kind}/${template.audience}`)).toEqual(["willkommen/vertrieb", "willkommen/admin", "willkommen/qualitaet", "willkommen/agent", "erinnerung_1/team", "erinnerung_2/team"]); // v438: Agenten
    for (const template of team) { expect(template.bodyHtml).toMatch(/\b(dein|du|dich|dir)\b/i); expect(template.bodyHtml).not.toMatch(/\b(Ihr|Ihnen|Sie)\b/); }
    const customers = DEFAULT_TEMPLATES.filter((template) => !template.audience);
    expect(customers.map((template) => template.subject)).toEqual(["Willkommen bei {{firma_plattform}}, {{vorname}}!", "Ihr Zugang zu {{firma_plattform}} wartet auf Sie", "Kurze Erinnerung: Anmeldung bei {{firma_plattform}}"]);
    // jede Willkommensmail enthält die Zugangsdaten
    for (const template of DEFAULT_TEMPLATES.filter((item) => item.kind === "willkommen")) for (const part of ["{{login_url}}", "{{email}}", "{{passwort}}"]) expect(template.bodyHtml).toContain(part);
    // was die Rolle nach der Anmeldung sieht
    expect(defaultTemplateFor({ kind: "willkommen", audience: "vertrieb" })!.bodyHtml).toContain("Vertriebspipeline");
    expect(defaultTemplateFor({ kind: "willkommen", audience: "qualitaet" })!.bodyHtml).toContain("Gespräch öffnen und die Aufnahme ganz anhören.");
    expect(defaultTemplateFor({ kind: "willkommen", audience: "admin" })!.subject).toBe("Dein Admin-Zugang zu {{firma_plattform}}, {{vorname}}");
    expect(defaultTemplateFor({ kind: "willkommen", audience: null })!.name).toBe("Willkommen bei Tanesco Leads");
    expect(defaultTemplateFor({ kind: "erinnerung_1", audience: "team" })!.delayDays).toBe(3);
    // Es gibt (noch) kein „Passwort vergessen“ – die Team-Erinnerung verspricht es nicht
    expect(defaultTemplateFor({ kind: "erinnerung_1", audience: "team" })!.bodyHtml).not.toContain("Passwort vergessen");
  });

  it("Server legt fehlende Vorlagen je Art UND Zielgruppe an (bearbeitete bleiben) und wählt beim Anlegen passend zur Rolle", () => {
    const source = readFileSync("server/email-onboarding.ts", "utf8");
    expect(source).toContain("row.kind === template.kind && (row.audience ?? null) === (template.audience ?? null)");
    expect(source).toContain("const templates = onboardingTemplatesFor(all, info.membership);");
    expect(readFileSync("server/routers.ts", "utf8")).toContain("const standard = template ? defaultTemplateFor(template) : undefined;");
    expect(readFileSync("drizzle/0140_willkommen_je_rolle.sql", "utf8")).toContain("ALTER TABLE `emailTemplates` ADD `audience` varchar(32);");
    const page = readFileSync("client/src/components/EmailWorkspace.tsx", "utf8");
    expect(page).toContain('aria-label="Für wen"');
  });
});
