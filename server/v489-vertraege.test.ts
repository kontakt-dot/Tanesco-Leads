import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTRACT_STARTERS, contractStarter, renderContractHtml } from "../shared/contracts";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 489 – Verträge (Wünsche vom 11.12.):
 * - „Ich komme beim Vertrag gar nicht mehr zurück, wenn ich da irgendwas rückgängig machen will … dass man auch Sachen, die man löscht, wieder
 *   rückgängig machen kann“ → Verlauf im Editor (Rückgängig / Wiederholen, Strg+Z), Meldung „… entfernt“ mit „Rückgängig“.
 * - „Wenn ich Kunden auswähle, dass es nicht nur die Leads sind, sondern auch die Kunden, die tatsächlich bei uns als Kunden angelegt sind“.
 * - „Änder die Vorlage bei Wärmekraft um in Auszahlung alle zwei Wochen“.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const texts = (blocks: Array<{ type: string; text?: string; items?: string[] }>) => blocks.map((block) => block.text ?? (block.items ?? []).join("\n")).join("\n");

describe("v489 – Verträge: Rückgängig, Kunden als Vertragspartner, Wärmekraft alle zwei Wochen", () => {
  it("Wärmekraft: Abrechnung alle zwei Wochen, Zahlungsziel 7 Tage – nirgends mehr „wöchentlich“", () => {
    const { blocks } = contractStarter("waermekraft"); const all = texts(blocks as never);
    expect(all).toContain("(3) Der Anbieter rechnet alle zwei Wochen ab: jeden zweiten Montag für die Leads der beiden Vorwochen (jeweils Montag bis Sonntag).");
    expect(all).toContain("(4) Zahlungsziel: {{zahlungsziel}} nach Zugang der Rechnung, ohne Abzug.");
    expect(all).not.toMatch(/wöchentlich|Wochenrechnung|Vorwoche\b/);
    const html = renderContractHtml(contractStarter("waermekraft"), { mode: "unterschreiben", values: {} });
    expect(html).toContain("Zahlungsziel: 7 Tage nach Zugang der Rechnung, ohne Abzug.");
    expect(CONTRACT_STARTERS.find((item) => item.kind === "waermekraft")?.hint).toContain("Abrechnung alle zwei Wochen mit 7 Tagen Zahlungsziel");
    expect(helpAnswer("Wie rechnet Wärmekraft im Vertrag ab?")).toContain("Abrechnung alle zwei Wochen");
  });

  it("Editor: Verlauf mit Rückgängig und Wiederholen – Tippen im selben Feld ist ein Schritt, Entfernen ein eigener; Strg+Z nicht in Textfeldern", () => {
    const workspace = read("client/src/components/ContractsWorkspace.tsx");
    for (const must of [
      "if (!(key !== null && key === steps.lastKey && now - steps.lastAt < 1200)) { steps.past.push(current);", // zusammenfassen nur beim selben Feld
      "const undo = () =>", "const redo = () =>", "steps.future = [];",
      'className="vd-undo"', 'className="vd-redo"', 'aria-label="Wiederholen"', "<Undo2 /> Rückgängig",
      'if (target?.closest?.("input, textarea, select, [contenteditable=\'true\'], [role=\'dialog\'], [role=\'alertdialog\']")) return;',
      "if (key === \"y\" || event.shiftKey) redo(); else undo();",
      'action: { label: "Rückgängig", onClick: () => restoreBlock(change.block, change.index) }',
      'update({ title: event.target.value }, "titel")', "onBlocks={onBlocks}",
    ]) expect(workspace, must).toContain(must);
    // gesperrte Verträge (beim Kunden): kein Verlauf
    expect(workspace).toContain('{!locked && <div className="vd-history" role="group" aria-label="Verlauf">');
    const editor = read("client/src/components/ContractDocEditor.tsx");
    expect(editor).toContain('onBlocks(blocks.filter((_, i) => i !== index), { kind: "remove", block, index, label: labelOf(block.type) })');
    expect(editor).toContain('{ kind: "edit", id: next.id }'); expect(editor).toContain('onBlocks(copy, { kind: "move" })'); expect(editor).toContain('onBlocks(copy, { kind: "insert" })');
  });

  it("Kunde wählen: Kunden (Käufer, nicht deaktiviert) mit Rechnungsanschrift – nur für interne Zugänge; Vorschau spiegelt den Server", () => {
    const server = read("server/contracts.ts");
    const options = server.slice(server.indexOf("export async function contractCustomerOptions"), server.indexOf("export async function contractValuesFromCustomer"));
    expect(options).toContain('eq(memberships.partnerType, "käufer"), ne(memberships.status, "deaktiviert")');
    expect(options).toContain(".limit(20)");
    const values = server.slice(server.indexOf("export async function contractValuesFromCustomer"), server.indexOf("/** Lead aus der Pipeline als Kunde übernehmen"));
    expect(values).toContain('eq(memberships.partnerType, "käufer")');
    expect(values).toContain('strasse: user.billingStreet ?? ""'); expect(values).toContain("plzOrt: [user.billingPostalCode, user.billingCity]");
    const routers = read("server/routers.ts");
    expect(routers).toContain("contractCustomerOptions: leadopsProcedure"); expect(routers).toContain("contractValuesFromCustomer: leadopsProcedure");
    const partner = routers.slice(routers.indexOf("const PARTNER_QUERIES = new Set(["), routers.indexOf("]);", routers.indexOf("const PARTNER_QUERIES = new Set([")));
    expect(partner).not.toContain("contractCustomerOptions"); expect(partner).not.toContain("contractValuesFromCustomer"); // Käufer und Lieferanten sehen keine anderen Kunden
    const picker = read("client/src/components/contract-parts.tsx");
    expect(picker).toContain('<li className="ct-picker-group" role="presentation">Kunden</li>');
    expect(picker).toContain('<li className="ct-picker-group" role="presentation">Kontakte aus den Leads</li>');
    expect(picker).toContain("onPick(null, filled(values))"); // ein Kunde füllt nur aus – keine Verknüpfung mit einem Lead
    const demo = read("client/src/demo/" + "back" + "end.ts");
    expect(demo).toContain('procedures["leadops.contractCustomerOptions"]'); expect(demo).toContain('procedures["leadops.contractValuesFromCustomer"]');
  });
});
