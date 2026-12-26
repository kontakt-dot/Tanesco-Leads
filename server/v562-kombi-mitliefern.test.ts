import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFILL_KOMBI_NOT_READY, readRefill, refillKombi, refillKombiReleaseNote, refillKombiText } from "../shared/refill";
import { AROUNDHOME, KOMBI_AROUNDHOME_HINT, aroundhomeProduct } from "../shared/aroundhome";
import { helpAnswer } from "../shared/help-knowledge";

/**
 * Version 562 – Wunsch vom 26.12., 16:27: „Bei den wartenden Leads mit Kombi-Leads will ich keine extra Auslieferung dafür haben – ich will, dass man das alles in
 * einer Auslieferung einstellen und steuern kann … es muss simpel sein, selbsterklärend“ (16:28: „Okay“ zum Vorschlag: Haken im Kasten „Nachliefern“, als Wärmepumpe,
 * eine Woche nach dem PV-Lead, ohne eigene Kombi-Auslieferung, bei Aroundhome Produkt 586). Alle Namen sind erfunden.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Version 562 – Kombi-Leads in der Auslieferung mitliefern", () => {
  it("der Haken steht im Plan „Nachliefern“ – ohne Angabe aus (nichts ändert sich, bis man ihn setzt)", () => {
    expect(readRefill(null).kombi).toBeUndefined(); expect(refillKombi(readRefill(null))).toBe(false);
    expect(refillKombi(readRefill({ refill: { on: true, days: [{ day: 2, amount: 40 }] } }))).toBe(false);
    const on = readRefill({ refill: { on: true, days: [{ day: 2, amount: 40 }, { day: 3, amount: 40 }, { day: 4, amount: null }], kombi: true } });
    expect(on).toEqual({ on: true, days: [{ day: 2, amount: 40 }, { day: 3, amount: 40 }, { day: 4, amount: null }], kombi: true }); expect(refillKombi(on)).toBe(true);
    expect(refillKombi(readRefill({ refill: { on: true, days: [{ day: 2, amount: 40 }], kombi: "ja" } }))).toBe(false); // nur ein echtes „ja“
  });

  it("selbsterklärend: unter dem Haken steht, wann und wie sie rausgehen", () => {
    const plan = readRefill(null);
    expect(refillKombiText(plan, 7)).toBe("Kunden, die zusätzlich eine Wärmepumpe wollen, gehen in der Woche nach ihrem PV-Lead an diesen Käufer – an denselben Tagen (Di 40 · Mi 40 · Do der Rest, je ab 8 Uhr), je Tag bis zur selben Menge, für Kombi-Leads extra gezählt. Sie gehen als Wärmepumpe raus (bei Aroundhome Produkt 586). Eine eigene Auslieferung für Kombi-Leads braucht es nicht.");
    expect(refillKombiText({ ...plan, on: false }, 7)).toBe("Kunden, die zusätzlich eine Wärmepumpe wollen, gehen 7 Tage nach ihrem PV-Lead an diesen Käufer (Nachliefern ist aus – deshalb nach der Wartezeit). Sie gehen als Wärmepumpe raus (bei Aroundhome Produkt 586). Eine eigene Auslieferung für Kombi-Leads braucht es nicht.");
    expect(REFILL_KOMBI_NOT_READY).toContain("„Kombi-Leads einrichten“");
    expect(refillKombiReleaseNote("PV12AB34", { day: 2, amount: 40 }, "Beispiel Haus PV")).toBe("Kombi-Lead von PV12AB34 nach dem Plan der Auslieferung „Beispiel Haus PV“ mitgeliefert (Dienstag 40) – geht als Wärmepumpe an den Käufer.");
    expect(refillKombiReleaseNote("PV12AB34", { weekday: 4, amount: null }, "Beispiel Haus PV")).toContain("(Donnerstag der Rest)");
  });

  it("als Wärmepumpe: bei Aroundhome Kombi-Leads als Heizung (586) – Photovoltaik bleibt Solaranlagen, eine eigene Produkt-ID geht vor", () => {
    expect(aroundhomeProduct({ lead_type: "Kombi-Leads", lead_type_shortcode: "KOMBI" }, { product_id: "" })).toBe(AROUNDHOME.products.heating);
    expect(AROUNDHOME.products.heating).toBe(586);
    expect(aroundhomeProduct({ lead_type: "Photovoltaik", lead_type_shortcode: "PV" }, { product_id: "" })).toBe(AROUNDHOME.products.solar);
    expect(aroundhomeProduct({ lead_type: "Wärmepumpe", lead_type_shortcode: "WP" }, { product_id: "" })).toBe(AROUNDHOME.products.heating);
    expect(aroundhomeProduct({ lead_type: "Photovoltaik & Wärmepumpe", lead_type_shortcode: "PVWP" }, { product_id: "" })).toBe(AROUNDHOME.products.solar); // „beides“ bleibt
    expect(aroundhomeProduct({ lead_type: "Kombi-Leads", lead_type_shortcode: "KOMBI" }, { product_id: "30" })).toBe(30);
    expect(KOMBI_AROUNDHOME_HINT).toContain("Heizung (586)");
    expect(read("../client/src/components/IntegrationTab.tsx")).toContain("return KOMBI_AROUNDHOME_HINT; // v562: Kombi-Leads als Wärmepumpe");
  });

  it("Server: speichern nimmt die Kategorie „Kombi-Leads“ dazu (Haken weg: heraus); der Plan der Auslieferung steuert die Kombi-Leads; Schnittstelle der Wärmepumpe", () => {
    const routers = read("./routers.ts");
    expect(routers).toContain("/** v562: Kombi-Leads mitliefern */ kombi: z.boolean().optional()");
    expect(routers).toContain("const kombiChange = await (await import(\"./kombi-leads\")).kombiCategoryChange(db, tenant.id, input.advancedFilters?.refill, before?.advancedFilters, input.categoryIds, input.categoryId); input.categoryIds = kombiChange.categoryIds;");
    expect(routers).toContain("if (kombiChange.touched) await (await import(\"./kombi-leads\")).replanKombiWaiting(db, tenant.id)");
    expect(routers).toContain("return { order, config, events, dashboardQuotas, kombi }; }),");
    const kombi = read("./kombi-leads.ts");
    expect(kombi).toContain("const { settings, withOrder } = await effectiveKombi(db, row.tenantId, own)");
    expect(kombi).toContain("const done = await releaseKombiLeads(db, row.tenantId, now, settings, withOrder)");
    expect(kombi).toContain("note: via ? refillKombiReleaseNote(mark.ofPublicId, today.plan, kombiOrderLabel(via)) : kombiPlanReleaseNote(mark, today.plan)");
    const endpoints = read("./outbound-endpoints.ts");
    expect(endpoints).toContain("const asHeat = own.length ? null : await kombiEndpointCategory(db, tenantId, membership.id, categoryId); // v562");
    expect(endpoints).toContain("const heat = rows.filter((row) => !row.isTemplate && row.id !== categoryId && categoryTier(row) === 1);");
  });

  it("Oberfläche und Vorschau: Haken im Kasten „Nachliefern“, Hinweis auf der Karte „Kombi-Leads“, Vorschau wie am Server, Hilfe", () => {
    const box = read("../client/src/components/RefillBox.tsx");
    expect(box).toContain('aria-label="Kombi-Leads mitliefern"'); expect(box).toContain("<strong>Kombi-Leads mitliefern</strong>");
    expect(box).toContain("{kombi.ready ? refillKombiText(value, kombi.waitDays) : REFILL_KOMBI_NOT_READY}");
    expect(read("../client/src/components/OrderWorkspace.tsx")).toContain("<RefillBox value={form.refill} kombi={kombiInfo} onChange={(refill) => update(withKombiCategory(refill))} />");
    expect(read("../client/src/components/KombiLeadsPanel.tsx")).toContain('<div className="kb-with" role="note">');
    expect(read("../client/src/demo/kombi.ts")).toContain('if (save) all["leadops.saveOrderWorkspace"] = async');
    expect(read("../client/src/bausteine.css")).toContain("/* ─────────────────────────── Version 562 ─────────────────────────── */");
    for (const question of ["Kann ich die Kombi-Leads in der Auslieferung mitliefern?", "Ich will für Kombi-Leads keine extra Auslieferung", "Wie gehen Kombi-Leads als Wärmepumpe raus?"]) expect(helpAnswer(question), question).toContain("Seit Version 562");
    expect(helpAnswer("Wie verteile ich die Kombi-Leads auf Dienstag, Mittwoch und Donnerstag?")).toContain("Verteilung nach Wochentagen"); // v552 bleibt
  });
});
