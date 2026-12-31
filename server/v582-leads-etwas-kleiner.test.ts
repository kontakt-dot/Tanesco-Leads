import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(resolve(here, file), "utf8");

/** Version 582 – Wunsch vom 30.12., 20:27: „Etwas kleiner die Anzahl der Leads“ (Kunden in den Umsatz-Kacheln, seit v581 24 px / am Handy 28 px). */
describe("Version 582 – die Zahl der Leads je Kunde etwas kleiner", () => {
  it("am Rechner 20 px, am Handy 22 px – nach dem Block von Version 581, nur Größen, keine Farben", () => {
    const css = read("../client/src/bausteine.css");
    const block = css.slice(css.indexOf("─── Version 582 ───"));
    expect(css.indexOf("─── Version 582 ───")).toBeGreaterThan(css.indexOf("Version 581 ───"));
    expect(block).toContain(".db-cust-row .db-cust-leads>b{font-size:20px}");
    expect(block).toContain("@media (max-width:760px){.db-cust-row .db-cust-leads>b{font-size:22px}}");
    expect(block).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
  it("der Umsatz daneben und das Wort „Leads“ bleiben, wie sie sind", () => {
    const css = read("../client/src/bausteine.css");
    const block = css.slice(css.indexOf("─── Version 582 ───"), css.indexOf("─── Version 583 ───")); // v584: danach kommen weitere Blöcke
    expect(block).not.toContain("db-cust-money"); expect(block).not.toContain("db-cust-word");
    expect(css).toContain(".db-cust-row .db-cust-money{justify-self:auto;margin-left:auto;font-size:17px;");
  });
});
