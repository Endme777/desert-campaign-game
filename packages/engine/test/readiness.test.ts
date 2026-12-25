import { describe, expect, it } from "vitest";
import type { GameContent, VictoryPoints } from "../src/index.js";
import { createGame, readyToHold, victoryPointTotals } from "../src/index.js";
import { tanks, testContent } from "./fixture.js";

/** Invented places; the Commonwealth base is the fixture's (C1003). */
const VP: VictoryPoints = {
  readiness: true,
  locations: [
    { name: "Stocked town", hexes: ["C0805"], points: { axis: 0, commonwealth: 20 } },
    { name: "Bare town", hexes: ["C0806"], points: { axis: 0, commonwealth: 10 } },
  ],
};

function content(): GameContent {
  const c = testContent([tanks("c1", "commonwealth", "C0805"), tanks("c2", "commonwealth", "C0806")]);
  const dump = { side: "commonwealth" as const, hex: "C0805", ammo: 500, fuel: 500, stores: 500, water: 500 };
  return { ...c, rules: { ...c.rules, weather: undefined }, scenario: { ...c.scenario, victoryPoints: VP, logistics: { dumps: [dump], convoys: [] } } };
}

describe("readiness to hold a place at the end of the campaign (64.73)", () => {
  it("counts a place only for a unit with a week of stores and water, three firings and 20 CP of fuel", () => {
    const c = content();
    const s = createGame(c, 1, { logistics: true }).state;
    expect(readyToHold(c, s, s.units["c1"]!)).toBe(true);
    expect(readyToHold(c, s, s.units["c2"]!)).toBe(false);
    expect(victoryPointTotals(c, s, VP).commonwealth).toBe(20);
    // Without the test both places count.
    expect(victoryPointTotals(c, s, { ...VP, readiness: false }).commonwealth).toBe(30);
  });

  it("always passes without the Logistics Game", () => {
    const c = content();
    const s = createGame(c, 1).state;
    expect(readyToHold(c, s, s.units["c2"]!)).toBe(true);
  });
});
