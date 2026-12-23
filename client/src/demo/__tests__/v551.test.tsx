import { describe, expect, it } from "vitest";

/**
 * Version 551 – Nachbesserung zu v550: Am Handy stand „1“ allein in der ersten Zeile und „Lead wartet – …“ darunter. Jetzt bleiben Uhr, Zahl und Text
 * nebeneinander; der Text bricht in seiner eigenen Spalte um.
 */
const readCss = async () => (await import("fs")).readFileSync((await import("path")).resolve(process.cwd(), "client/src/bausteine.css"), "utf8");

describe("Version 551 – „Lead wartet“ am Handy in einer Zeile", () => {
  it("Uhr, Zahl und Text nebeneinander – kein Umbruch der ganzen Zeile, am Handy oben ausgerichtet", async () => {
    const css = await readCss();
    const rule = css.match(/\.pr-quota-waiting\{[^}]*\}/)![0];
    expect(rule).toContain("display:inline-flex"); expect(rule).not.toContain("flex-wrap:wrap");
    expect(css).toContain(".pr-quota-waiting span{min-width:0}");
    expect(css).toContain("@media (max-width:640px){.pr-quota-waiting{display:flex;align-items:flex-start;border-radius:10px;line-height:1.35}");
    // nur Farben aus dem Thema (bausteine.css nach „Version 444“)
    const block = css.slice(css.indexOf("Version 550 ───"));
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});
