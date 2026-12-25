import { describe, expect, it } from "vitest";
import type { UnitSetup } from "../src/index.js";
import { createGame, previewDifferential } from "../src/index.js";
import { tanks, testContent } from "./fixture.js";

const antiTank = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 0, elements: [{ type: "at-gun", toe: 10 }] });

describe("force assignment", () => {
  it("puts units the player keeps out of anti-armor fire into the close assault instead", () => {
    const c = testContent([antiTank("a1", "C0505"), tanks("c1", "commonwealth", "C0506", 4)]);
    const { state } = createGame(c, 1);
    const attackers = [state.units["a1"]!];
    const automatic = previewDifferential(c, state, attackers, "C0506");
    const allIn = previewDifferential(c, state, attackers, "C0506", false, []);
    // Left to the engine, the anti-tank guns fire at the tanks and add nothing to the assault.
    expect(allIn).toBeGreaterThan(automatic);
    expect(previewDifferential(c, state, attackers, "C0506", false, ["a1"])).toBe(automatic);
  });
});
