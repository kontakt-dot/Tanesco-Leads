import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clearTopic, detectTopic, isUnclearTopic } from "../shared/call-topic";
import { helpAnswer } from "../shared/help-knowledge";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Version 580 – Bild vom 30.12., 12:38 (ein Lead mit der Kategorie „unklar“): „wieso kommt der hier als unklar rein … löse das Problem … ich will keine Leads,
 * die unklar sind“ und 12:40: „bei den Massenaktionen … die Möglichkeit hinzufügen, die Lead-Kategorie zu ändern … dann entsprechend ausliefern“.
 */
describe("Version 580 – keine Kategorie „unklar“ mehr, Massenaktion „Lead-Kategorie ändern“", () => {
  it("„unklar“, „unbekannt“ & Co. sind kein Thema – echte Themen bleiben", () => {
    for (const topic of ["unklar", "Unklar", "unklar (kein Produkt genannt)", "„unklar“", "Unbekannt", "keine Angabe", "nicht erkennbar", "-", "?", "n/a", "Sonstiges", "", null, undefined]) { expect(isUnclearTopic(topic), String(topic)).toBe(true); expect(clearTopic(topic)).toBeNull(); }
    for (const topic of ["Photovoltaik", "Wärmepumpe", "Photovoltaik & Wärmepumpe", "Treppenlift", "Klimaanlage", "Alarmanlage"]) { expect(isUnclearTopic(topic), topic).toBe(false); expect(clearTopic(` ${topic} `)).toBe(topic); }
    // dann zählen die Stichwörter im Gespräch
    expect(detectTopic("Ich interessiere mich für eine Solaranlage auf dem Dach.")).toBe("Photovoltaik");
  });

  it("Gespräch: aus „unklar“ wird keine Kategorie – die Stichwörter zählen; die Bewertung bleibt wie bisher", () => {
    const qa = read("./call-qa.ts");
    expect(qa).toContain('import { clearTopic, detectTopic, isUnclearTopic } from "../shared/call-topic";');
    expect(qa).toContain('const wanted = clearTopic(topic) ?? ""; if (!wanted) return null; // v580');
    expect(qa).toContain("categoryId = await resolveCallCategory(db, call.tenantId, clearTopic(evaluation.topic) || detectTopic(transcript)).catch(() => null);");
    // Prüffragen „nur für PV“ sehen bei „unklar“ dasselbe Produkt wie bisher (die Kategorie „unklar“) – an der Bewertung ändert sich nichts
    expect(qa).toContain("const unclearTopicAsBefore = !call.leadCategoryId && Boolean(evaluation.topic) && isUnclearTopic(evaluation.topic);");
    expect(qa).toContain("if (categoryId && !unclearTopicAsBefore) { try { product = ");
    expect(qa).toContain("let product: string | null = evaluation.topic || null;");
  });

  it("Server: assignLeadsToCategory – nur aktive eigene Kategorien, Lead-Log vorher → nachher, liefert nichts aus", () => {
    const routers = read("./routers.ts"); const start = routers.indexOf("    assignLeadsToCategory: "); const block = routers.slice(start, routers.indexOf("    assignLeadsToMember: ", start));
    expect(start).toBeGreaterThan(0);
    expect(block).toContain("publicIds: z.array(z.string().trim().min(4).max(16)).min(1).max(1000), categoryId: z.number().int().positive()");
    expect(block).toContain('!row.isTemplate && row.status !== "inaktiv"); if (!target) throw new Error("Lead-Kategorie wurde nicht gefunden oder ist nicht aktiv.");');
    expect(block).toContain("where(and(leadScope(tenant), inArray(leads.publicId,");
    expect(block).toContain('note: `Lead-Kategorie geändert: „${(lead.categoryId ? nameOf.get(lead.categoryId) : null) ?? "ohne Kategorie"}“ → „${target.name}“ (Massenaktion)`');
    expect(block).not.toMatch(/deliverLead|leadDeliveries/);
  });

  it("Leads-Seite: „Lead-Kategorie ändern“ in der Massenaktion – danach gleich „Ausliefern“", () => {
    const page = read("../client/src/components/LiveLeads.tsx");
    expect(page).toContain('<option value="deliver">Ausliefern</option><option value="category">Lead-Kategorie ändern</option><option value="buyer">Käufer zuordnen</option>');
    expect(page).toContain('aria-label="Neue Lead-Kategorie"');
    expect(page).toContain('!isUnclearTopic(category.name)).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)');
    expect(page).toContain('if (stagedAction === "category") assignCategory.mutate({ publicIds: selectedIds, categoryId: Number(stagedTargetId) });');
    expect(page).toContain('refreshLeads(); setStagedAction("deliver"); setStagedTargetId("");');
    expect(page).toContain("Zum Ausliefern jetzt auf „Ausführen“ klicken.");
  });

  it("Vorschau und Hilfe", () => {
    expect(read("../client/src/demo/lead-category-change.ts")).toContain('env.procedures["leadops.assignLeadsToCategory"]');
    for (const ask of ["wieso kommt der hier als unklar rein", "ich will keine leads die unklar sind", "Kategorie von mehreren Leads ändern"]) expect(helpAnswer(ask), ask).toContain("Lead-Kategorie „unklar“ (seit Version 580)");
  });
});
