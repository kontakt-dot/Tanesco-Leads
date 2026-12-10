import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isRemovedCategoryName } from "../shared/lead-sparte";

/**
 * Version 437 – Wunsch: „Wieso stellt sich Photovoltaik & Wärmepumpe wieder her von alleine?“ Eine gelöschte Lead-Kategorie legt die
 * Software nie wieder von selbst an (Vertriebspipeline, E-Mail-Kampagnen, Abgleich beim Start, KI-Thema aus Gesprächen). Vor dem Löschen
 * fragt sie nach und nennt, was noch an der Kategorie hängt. Die Abläufe mit Datenbank prüft der Ablauf-Test „v437.“.
 */
const read = (path: string) => readFileSync(path, "utf8");

describe("Version 437 – gelöscht bleibt gelöscht", () => {
  it("gleicher Name oder dieselbe Kategorie gilt als gelöscht – eine einzelne Kategorie ist eine andere", () => {
    const removed = ["Photovoltaik & Wärmepumpe"];
    expect(isRemovedCategoryName(removed, "Photovoltaik & Wärmepumpe")).toBe(true);
    expect(isRemovedCategoryName(removed, "  photovoltaik & wärmepumpe ")).toBe(true);
    expect(isRemovedCategoryName(removed, "Wärmepumpe & Photovoltaik")).toBe(true); // dieselbe Sparte
    expect(isRemovedCategoryName(removed, "Photovoltaik")).toBe(false);
    expect(isRemovedCategoryName(removed, "Wärmepumpe")).toBe(false);
    expect(isRemovedCategoryName(["Alarmanlagen"], "Alarmanlagen")).toBe(true);
    expect(isRemovedCategoryName(["Alarmanlagen"], "Treppenlifte")).toBe(false);
    expect(isRemovedCategoryName([], "Photovoltaik & Wärmepumpe")).toBe(false);
    expect(isRemovedCategoryName(removed, "")).toBe(false);
  });

  it("jede Stelle, die von selbst Kategorien anlegt, fragt vorher nach gelöschten Namen", () => {
    const category = read("server/vertrieb-category.ts");
    expect(category).toContain("if (isRemovedCategoryName(await removedCategoryNames(db, tenantId), name)) return null; // gelöscht bleibt gelöscht");
    expect(category).toContain("if (!created) return null; // v437: von Hand gelöscht – kommt nicht von selbst zurück");
    // ohne die gemeinsame Kategorie: Photovoltaik, dann Wärmepumpe – nicht irgendeine erste Kategorie
    expect(category).toContain('combined?.id ?? singleEnergyCategory(active, "photovoltaik")?.id ?? singleEnergyCategory(active, "waermepumpe")?.id ?? active[0]?.id ?? null');
    const inbox = read("server/inbox.ts");
    expect(inbox).toContain("if (!row) return null; /* v437: von Hand gelöscht – nicht wieder anlegen */");
    expect(inbox).toContain("const target = await singleFor(key); if (!target || target.id === card.categoryId) continue;");
    expect(inbox).toContain("if (created && !categoryRows.some((row) => row.id === created.id))");
    const calls = read("server/call-qa.ts");
    expect(calls).toContain('const first = parts.length > 1 ? rows.find((row) => row.status !== "inaktiv" && norm(row.name) === parts[0]) : undefined;');
    const routers = read("server/routers.ts");
    expect(routers).toContain("await rememberRemovedCategory(db, tenant.id, row.name);");
    expect(routers).toContain("await forgetRemovedCategory(db, tenant.id, input.name); } // v437: von Hand wieder angelegt");
    expect(routers).toContain("categoryUsage: leadopsProcedure");
    // die neue Spalte samt Migration
    expect(read("drizzle/schema.ts")).toContain('removedCategoryNames: json("removedCategoryNames")');
    expect(read("drizzle/0139_geloeschte_kategorien.sql")).toContain("ALTER TABLE `tenantSettings` ADD `removedCategoryNames` json;");
    expect(read("drizzle/meta/_journal.json")).toContain('"tag": "0139_geloeschte_kategorien"');
  });

  it("vor dem Löschen fragt die Seite nach – mit Kontakten, Leads und Bestellungen; danach: kommt nicht von selbst zurück", () => {
    const page = read("client/src/components/LiveCategories.tsx");
    expect(page).toContain("onClick={() => void askRemove(draft.id!, draft.name)}");
    expect(page).not.toContain("onClick={() => remove.mutate({ id: draft.id! })}");
    expect(page).toContain("Gelöscht bleibt gelöscht: Die Software legt sie nicht wieder von selbst an.");
    expect(page).toContain('toast.success("Lead-Kategorie gelöscht – sie kommt nicht von selbst zurück.")');
  });
});
