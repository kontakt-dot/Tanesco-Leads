import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { helpAnswer } from "../shared/help-knowledge";
import { memberLabel } from "../shared/member-label";

/**
 * Version 423 (02.12.):
 *  1. „Dieses 0 in 14 Tagen ist unnötig – schreib da die gesamte Menge rein, die wir ausliefern.“ Bestellkachel ohne Mengengrenze: oben
 *     rechts „Menge unbegrenzt“ (die Gesamtmenge), unten „Lieferung in Echtzeit“ bzw. „Noch keine Lieferung · in Echtzeit“.
 *  2. „Ja“ zu: Bei „Lieferkette“ den Firmennamen statt des Namens der Person, der das Käufer-Konto gehört. Die Bestellung übernahm beim
 *     Wählen des Käufers den Namen der Person – daraus entstand Station 1. Jetzt überall der Firmenname; bestehende Bestellungen und
 *     Stationen mit genau dem Personennamen werden beim Start umbenannt (nur der Name, frühere Auslieferungen bleiben).
 * Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 423 – Gesamtmenge statt „in 14 Tagen“", () => {
  it("Kachel und Liste: oben rechts die Gesamtmenge, unten Lieferung oder „Noch keine Lieferung“ – „unbegrenzt“ nur einmal", () => {
    const page = read("../client/src/components/OrderOverview.tsx");
    expect(page).toContain('<em>{unlimited ? "Menge unbegrenzt" : amountState.share !== null ? `${completion} %` : "je Kategorie"}</em>'); // v428: Mengen je Kategorie ohne Gesamtzahl
    // seit v426 kommt der Satz bei einer Menge aus orderProgress („30 offen“, „38 offen bis Sonntag“, „Wochenmenge erreicht – …“) – unbegrenzt wie in v423
    expect(page).toContain("{unlimited ? (delivered ? `Lieferung ${interval}` : `Noch keine Lieferung · ${interval}`) : periodic && amountState.reached ? amountState.label : `${amountState.foot} · ${interval}`}"); // v427: kurz „Voll – weiter ab …“
    expect(page).not.toContain("in 14 Tagen`"); expect(page.match(/unbegrenzt/gi)?.length).toBeGreaterThanOrEqual(1);
    expect(page).toContain("const stateBar = unlimited ? <OrderPulse values={recentDaily} live={live} />"); // die Linie der letzten 14 Tage bleibt
  });
});

describe("Version 423 – der Käufer heißt auch in Bestellung und Lieferkette mit seinem Firmennamen", () => {
  it("memberLabel: Käufer mit Firmenname → Firmenname; ohne Firmenname der Name der Person", () => {
    expect(memberLabel({ id: 7, name: "Nora Neumann", email: "nora@kunde.example", company: "Sonnenfeld GmbH", partnerType: "käufer" })).toBe("Sonnenfeld GmbH");
    expect(memberLabel({ id: 7, name: "Nora Neumann", email: "nora@kunde.example", company: null, partnerType: "käufer" })).toBe("Nora Neumann");
  });

  it("Bestellformular: Auswahl und übernommener Name mit Firmennamen; der Server nimmt beim Speichern den Namen des Kontos", () => {
    const form = read("../client/src/components/OrderWorkspace.tsx");
    expect(form).toContain("update({ buyerUserId: value, buyerName: buyer ? buyerText(buyer) : \"\" });");
    expect(form).toContain('<option key={buyer.userId} value={buyer.userId}>{buyerText(buyer)}{isBuyerAccount(buyer) ? "" : " (kein Kunde)"}</option>'); // v429: nur Kunden – ein schon gewählter anderer Benutzer bleibt sichtbar
    expect(form).not.toContain("buyerName: buyer?.name ?? buyer?.email");
    const routers = read("./routers.ts");
    expect(routers).toContain('const buyerName = input.buyerUserId ? (await (await import("./buyer-name")).buyerLabel(db, tenant.id, input.buyerUserId)) ?? input.buyerName : input.buyerName;');
    expect(routers).toContain("await tx.update(orders).set({ name: input.name, buyerName, categoryId: input.categoryId,");
    expect(read("../client/src/demo/" + "back" + "end.ts")).toContain("update(store, \"orders\", (row) => row.id === order.id, { name: input.name, buyerName, categoryId: input.categoryId,");
  });

  it("beim Start: nur Bestellungen und Stationen, die genau den Personennamen tragen – nur der Name", () => {
    const align = read("./buyer-name.ts");
    expect(align).toContain("eq(orders.buyerName, person)"); expect(align).toContain("eq(deliveryStops.buyerUserId, buyer.userId), eq(deliveryStops.buyerName, person)");
    expect(align).not.toContain("leadDeliveries"); // frühere Auslieferungen behalten ihren Namen
    expect(read("./delivery-scheduler.ts")).toContain('const { alignBuyerNames } = await import("./buyer-name"); const named = await alignBuyerNames(db)');
  });

  it("die Hilfe erklärt beides", () => {
    const help = read("../shared/help-knowledge.ts");
    expect(help).toContain("seit Version 423 steht oben rechts die Gesamtmenge – „Menge unbegrenzt“");
    expect(help).toContain("seit Version 423 auch in der Auslieferung und in ihrer Lieferkette");
    expect(helpAnswer("Was heißt Menge unbegrenzt bei der Bestellung?")).toContain("Version 423");
  });
});
