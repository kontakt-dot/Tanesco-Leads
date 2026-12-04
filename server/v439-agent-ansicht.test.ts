import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Version 439 – Ansicht des Agenten nachgeschärft: Auf „Meine Gespräche“ standen noch die Reiter „Agenten“ und „Dialer & Bewertung“
 * aus der Admin-Ansicht (der Server sperrte sie schon, die Oberfläche zeigte sie trotzdem). Jetzt nur noch die eigenen Gespräche;
 * die Suche nennt keinen „Agent“ mehr. Die Abläufe prüft die Vorschau „v439“.
 */
const calls = readFileSync("client/src/components/CallQaWorkspace.tsx", "utf8");

describe("Version 439 – Agent ohne Admin-Reiter", () => {
  it("die Reiter oben gibt es nur für Admins – nicht für Qualitätskontrolle und nicht für Agenten", () => {
    expect(calls).toContain("{!quality && !agentView /* v439: Agenten ohne „Agenten“ und „Dialer & Bewertung“ */ && <div className=\"people-header-actions\">");
    expect(calls.match(/className="people-header-actions"/g)).toHaveLength(1);
  });

  it("die Suche: für Agenten ohne „Agent“ im Hinweis", () => {
    expect(calls).toContain("placeholder={agentView ? \"Name, Rufnummer, Kampagne oder ein Wort aus dem Gespräch …\" : \"Name, Rufnummer, Agent, Kampagne oder ein Wort aus dem Gespräch …\"}");
  });
});
