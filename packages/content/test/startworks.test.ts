import { describe, expect, it } from "vitest";
import { createGame } from "@desert/engine";
import { availableContent } from "../src/index.js";

/** What the scenario files write must reach the game: a field under a wrong name is ignored without a word. */
describe("mines, works and rails at the start", () => {
  const start = (id: string) => createGame(availableContent.find((c) => c.scenario.id === id)!, 1).state;

  it("are never written where the game does not look", () => {
    expect(availableContent.filter((c) => "works" in c.scenario).map((c) => c.scenario.id)).toEqual([]);
  });

  it("stand on the frontier in Crusader, with the railway at Misheifa", () => {
    const s = start("crusader-1941");
    expect(s.fortLevels["C4512"]).toBe(2);
    expect(s.minefields.map((m) => m.side)).toEqual(["axis", "axis", "axis"]);
    expect(s.works?.rails?.at(-1)).toBe("C4021");
  });

  it("cover the whole Axis line at El Alamein, in both scenarios", () => {
    for (const id of ["el-alamein-1942", "long-retreat-1942"]) {
      const s = start(id);
      const line = [28, 29, 30, 31, 32, 33, 34, 35].map((row) => `D${row}21`);
      expect(line.filter((h) => s.fortLevels[h] !== 1 || !s.minefields.some((m) => m.hex === h && m.side === "axis"))).toEqual([]);
      expect(s.works?.rails?.length).toBeGreaterThan(0);
    }
  });
});
