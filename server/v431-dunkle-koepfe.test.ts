import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * v431 (Wunsch vom 03.12.: „mach das rote wie im hellen design“): Die Köpfe, die im hellen Design rot sind – Kategorien-, Automatisierungs- und
 * Integrationsbuilder, Regel-Editor, Gebiets-KI –, sind im dunklen Design kräftig lila wie der Seitenkopf darüber: weiße Schrift, das Schild als
 * weiße Pille, „Schließen“ weiß beschriftet. Rot steht weiter nur in Regeln für das helle Design, Lila nur in Regeln für das dunkle.
 */
const source = readFileSync(new URL("../client/src/bausteine.css", import.meta.url), "utf8");
const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({ selector: match[1].replace(/\s+/g, " ").trim(), body: match[2].replace(/\s+/g, " ").trim() })).filter((rule) => !rule.selector.startsWith("@"));
/** Alles, was für einen einzelnen Selektor in der Datei steht (in Reihenfolge). */
const bodies = new Map<string, string[]>();
for (const rule of rules) for (const part of rule.selector.split(",")) { const key = part.trim(); bodies.set(key, [...(bodies.get(key) ?? []), rule.body]); }
const of = (selector: string) => (bodies.get(selector) ?? []).join(" ; ");
const blockStart = source.lastIndexOf("/*", source.indexOf("Version 431: Köpfe im dunklen Design")); const blockEnd = source.indexOf("/* ───────── Version", blockStart + 10);
const block = source.slice(blockStart, blockEnd > 0 ? blockEnd : undefined); // ab dem Kommentar über dem Block bis zum nächsten Block
const blockRules = Array.from(block.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((match) => ({ selector: match[1].replace(/\s+/g, " ").trim(), body: match[2] }));

const HEADS = [".automation-editor-head", ".category-builder-head", ".lead-overlay-head", ".territory-ai-head"];
const luminance = (hex: string) => { const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

describe("v431 – Köpfe im dunklen Design lila wie das Rot im hellen", () => {
  it("jeder Kopf, der im hellen Design rot ist, ist im dunklen kräftig lila", () => {
    expect(block.length).toBeGreaterThan(200);
    expect(of("html.dark")).toContain("--head-lilac:linear-gradient(90deg,#4536c8,#7a6dff)");
    for (const head of HEADS) {
      expect(of(`html:not(.dark) ${head}`), head).toContain("background:var(--head-red)!important"); // hell: unverändert rot
      expect(of(`html.dark ${head}`), head).toContain("background:var(--head-lilac)!important");
      expect(of(`html.dark ${head}`), head).toContain("border-color:transparent!important");
    }
  });

  it("dasselbe Lila wie der Seitenkopf darüber – links dunkel genug für kleine weiße Schrift", () => {
    expect(of("html.dark")).toContain("--ph-bg:linear-gradient(118deg,#271d73 0%,#4536c8 52%,#7a6dff 100%)");
    expect(contrastWithWhite("#4536c8")).toBeGreaterThan(7); // Überschrift, Text und Schild stehen links
    expect(contrastWithWhite("#7a6dff")).toBeGreaterThan(3.5); // „Schließen“ rechts – so hell wie das Rot im hellen Design an dieser Stelle
    expect(contrastWithWhite("#7a6dff")).toBeGreaterThanOrEqual(contrastWithWhite("#fb2c36") - 0.2);
  });

  it("Schrift, Schild und Knöpfe auf Lila: weiß wie im hellen Design auf Rot", () => {
    expect(of("html.dark")).toContain("--head-ink:#ffffff");
    expect(of("html.dark .category-builder-head h2")).toContain("color:var(--head-ink)!important");
    expect(of("html.dark .category-builder-head p")).toContain("color:var(--head-ink-2)!important");
    const eyebrow = of("html.dark .category-builder-head .eyebrow");
    expect(eyebrow).toContain("border-radius:999px"); expect(eyebrow).toContain("background:var(--head-chip)!important"); expect(eyebrow).toContain("color:var(--head-ink)!important");
    expect(of("html.dark .automation-editor-head [data-slot=\"badge\"]")).toContain("background:var(--head-chip)!important"); // „Wenn → Dann“ nicht mehr rötlich
    expect(of("html.dark .category-builder-head [data-slot=\"button\"]")).toContain("color:var(--head-ink)!important");
    expect(of("html.dark .category-builder-head [data-slot=\"button\"]:hover")).toContain("background:var(--head-chip)!important");
  });

  it("zu jeder Regel des roten Kopfes gibt es dieselbe Regel in Lila", () => {
    const lightHeadSelectors = rules.filter((rule) => rule.body.includes("var(--head-")).flatMap((rule) => rule.selector.split(",").map((part) => part.trim())).filter((selector) => selector.startsWith("html:not(.dark) ") && HEADS.some((head) => selector.includes(head)));
    expect(lightHeadSelectors.length).toBeGreaterThan(15);
    for (const selector of lightHeadSelectors) expect(bodies.has(selector.replace("html:not(.dark) ", "html.dark ")), selector).toBe(true);
  });

  it("der neue Block ist nur für das dunkle Design und enthält kein Rot", () => {
    expect(blockRules.length).toBeGreaterThan(8);
    for (const rule of blockRules) for (const part of rule.selector.split(",")) expect(part.trim().startsWith("html.dark"), part).toBe(true);
    expect(block).not.toMatch(/#bc001d|#fb2c36|#9f0018|#c4001f|rgba\(188, ?0, ?29|rgba\(220, ?38, ?38/i);
  });
});
