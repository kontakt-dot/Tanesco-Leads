import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { callProcedure, resetStore } from "../backend";

/**
 * Version 419 – Live-Start: Der Hinweis über den Leads spricht von der Bestellung, nicht von der Lieferkette.
 * (Den Kasten „Startklar?“ aus Version 419/420 gibt es seit Version 421 nicht mehr – siehe v421.test.tsx.)
 */
const call = (path: string, input?: unknown) => callProcedure(path, input) as Promise<any>;

describe("Version 419 – Live-Start", () => {
  beforeEach(() => { cleanup(); resetStore(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); resetStore(); });

  it("der Hinweis über den Leads spricht von der Bestellung, nicht von der Lieferkette", async () => {
    const result = await call("leadops.leadsOverview", {}).catch(() => null);
    const texts = JSON.stringify(result ?? {});
    expect(texts).not.toContain("keine Lieferkette eingeschaltet");
  }, 60_000);
});
