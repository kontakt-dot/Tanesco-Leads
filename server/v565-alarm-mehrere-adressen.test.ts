import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Version 565 – Alarm an mehrere Adressen (Bild vom 28.12., 15:31: „kommatrennung geht nicht fix das“).
 * Bis v564 ging EINE E-Mail an „a, b“ – der Versand über Brevo kennt nur eine Adresse je E-Mail („Keine gültige Empfängeradresse: a, b“).
 * Jetzt bekommt jede Adresse ihre eigene E-Mail. Alle Adressen hier sind erfunden.
 */
type Answer = { ok: boolean; status?: string; note?: string; notConfigured?: boolean };
const mocks = vi.hoisted(() => ({ sent: [] as string[], answer: ((): Answer => ({ ok: true, status: "gesendet" })) as (to: string) => Answer }));
vi.mock("./email-onboarding", () => ({ deliverMail: async (mail: { to: string }) => { mocks.sent.push(mail.to); return mocks.answer(mail.to); } }));

import { mailTo } from "./alarm";
import { ALARM_NO_MAIL } from "../shared/alarm";

const A = "alarm-eins@beispiel.de"; const B = "alarm-zwei@beispiel.de";
const MAIL = { subject: "Alarm", text: "Text", html: "<p>Text</p>" };
const db = {} as never;

describe("Version 565 – Alarm: jede Adresse bekommt ihre eigene E-Mail", () => {
  beforeEach(() => { mocks.sent.length = 0; mocks.answer = () => ({ ok: true, status: "gesendet" }); });

  it("zwei Adressen → zwei E-Mails mit je einer Adresse", async () => {
    expect(await mailTo(db, 1, [A, B], MAIL)).toEqual({ mailed: true, note: null, missed: [] });
    expect(mocks.sent).toEqual([A, B]);
  });

  it("geht eine nicht raus, kommt die andere trotzdem an – und es steht da, an wen nicht", async () => {
    mocks.answer = (to) => (to === B ? { ok: false, status: "fehlgeschlagen", note: "Adresse abgelehnt" } : { ok: true, status: "gesendet" });
    const result = await mailTo(db, 1, [A, B], MAIL);
    expect(result).toEqual({ mailed: true, note: `Nicht zugestellt an ${B}: Adresse abgelehnt`, missed: [B] }); expect(mocks.sent).toEqual([A, B]);
  });

  it("geht keine raus → nur in der Glocke, mit dem Grund (jeder Grund einmal)", async () => {
    mocks.answer = () => ({ ok: false, status: "fehlgeschlagen", note: "Brevo nicht erreichbar" });
    expect(await mailTo(db, 1, [A, B], MAIL)).toEqual({ mailed: false, note: "Brevo nicht erreichbar", missed: [A, B] });
  });

  it("kein E-Mail-Versand eingerichtet → nach der ersten Adresse Schluss", async () => {
    mocks.answer = () => ({ ok: false, notConfigured: true });
    expect(await mailTo(db, 1, [A, B], MAIL)).toEqual({ mailed: false, note: ALARM_NO_MAIL, missed: [A, B] }); expect(mocks.sent).toEqual([A]);
  });

  it("nur simuliert → Hinweis wie bisher; ohne Empfänger keine E-Mail", async () => {
    mocks.answer = () => ({ ok: true, status: "simuliert" });
    expect((await mailTo(db, 1, [A, B], MAIL)).note).toBe("Versand nur simuliert (kein E-Mail-Versand eingerichtet).");
    mocks.sent.length = 0; expect(await mailTo(db, 1, [], MAIL)).toEqual({ mailed: false, note: "Keine Empfänger – nur in der Glocke.", missed: [] }); expect(mocks.sent).toEqual([]);
  });

  it("keine Liste mehr in einer E-Mail; der Testalarm sagt, an wen nichts ging", () => {
    const server = readFileSync(new URL("./alarm.ts", import.meta.url), "utf8");
    expect(server).not.toContain("to: targets.join"); expect(server).toContain("for (const to of targets)"); expect(server).toContain("missed: result.missed");
    const panel = readFileSync(new URL("../client/src/components/AlarmSettingsPanel.tsx", import.meta.url), "utf8");
    expect(panel).toContain("if (result.mailed && missed.length) toast.warning(");
  });
});
