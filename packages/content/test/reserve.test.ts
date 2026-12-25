import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "@desert/engine";
import { ammoFor, createGame } from "@desert/engine";
import { createAi, decideLegal } from "@desert/ai";
import { infantry, testContent } from "../../engine/test/fixture.js";

/** Plays on until the Axis is to give its combat orders, then sets its unit's ammunition and asks the computer. */
function axisCombat(ammoShare: number) {
  const base = testContent([infantry("a1", "axis", "C0505", 6), infantry("c1", "commonwealth", "C0506", 1)]);
  const c: GameContent = { ...base, rules: { ...base.rules, weather: undefined }, scenario: { ...base.scenario, lastTurn: 2, logistics: { dumps: [{ side: "commonwealth", hex: "C1010", ammo: 100, fuel: 100, stores: 100, water: 100 }], convoys: [] } } };
  let s: GameState = createGame(c, 1, { logistics: true }).state;
  const ais = { axis: createAi("axis", undefined, c), commonwealth: createAi("commonwealth", undefined, c) };
  for (let i = 0; i < 400 && s.pending.kind !== "gameOver"; i++) {
    const side = s.pending.side as "axis" | "commonwealth";
    if (s.pending.kind === "combat" && side === "axis" && s.units["a1"]?.hex === "C0505") {
      const a1 = s.units["a1"]!;
      s = { ...s, units: { ...s.units, a1: { ...a1, log: { ...a1.log!, ammo: ammoFor(c, a1, "assault") * ammoShare } } } };
      const d = decideLegal(c, s, ais.axis);
      return d.cmd?.type === "SubmitCombat" ? d.cmd : null;
    }
    const d = decideLegal(c, s, ais[side]);
    if (!d.cmd || !d.result?.ok) throw new Error(`no legal move for ${side}`);
    s = d.result.state;
  }
  return null;
}

describe("the computer's ammunition beside the enemy", () => {
  it("does not fire away what it needs to defend itself where no dump of its own is at hand (50.12)", () => {
    const short = axisCombat(1.5);
    expect(short).not.toBeNull();
    expect(short!.assaults.flatMap((a) => a.units)).not.toContain("a1");
    const full = axisCombat(3);
    expect(full!.assaults.flatMap((a) => a.units)).toContain("a1");
  });
});
