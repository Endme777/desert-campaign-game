import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, reachableHexes, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const recce = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "battalion", hex, morale: 1, elements: [{ type: "armoured-car", toe: 4 }] });

function setup(): { content: GameContent; state: GameState } {
  const content = testContent([recce("a1", "C0202"), infantry("c1", "commonwealth", "C0606")], {
    supply: [
      { side: "axis", hex: "C0202", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C0909", ammo: 40, fuel: 50 },
    ],
  });
  const { state } = createGame(content, 2);
  return { content, state: ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true })) };
}

function formed(): { content: GameContent; state: GameState; raider: string } {
  const { content, state } = setup();
  const s = ok(apply(content, state, { type: "FormRaider", side: "axis", unitId: "a1" }));
  const raider = Object.values(s.units).find((u) => u.raider)!.id;
  return { content, state: s, raider };
}

describe("desert raiders", () => {
  it("are formed from a point of trained recce, once only within the limit", () => {
    const { content, state, raider } = formed();
    expect(state.units["a1"]!.elements[0]!.toe).toBe(3);
    expect(state.units[raider]!.hex).toBe("C0202");
    expect(apply(content, state, { type: "FormRaider", side: "axis", unitId: "a1" }).ok).toBe(false);
  });

  it("are hidden from the enemy", () => {
    const { state, raider } = formed();
    expect(viewFor(state, "commonwealth").state.units[raider]).toBeUndefined();
    expect(viewFor(state, "axis").state.units[raider]).toBeDefined();
  });

  it("roam far without stopping in zones of control, but never into enemy-occupied hexes", () => {
    const { content, state, raider } = formed();
    const reach = reachableHexes(content, state, raider);
    expect(reach.cost.has("C0707")).toBe(true); // past the enemy, through its zone of control
    expect(reach.cost.has("C0606")).toBe(false);
  });

  it("raid enemy supply, revealing themselves", () => {
    const { content, state: s0, raider } = formed();
    let hits = 0;
    for (let seed = 0; seed < 25; seed++) {
      const s = { ...s0, rng: { s: seed }, units: { ...s0.units, [raider]: { ...s0.units[raider]!, hex: "C0908" } } };
      const r = apply(content, s, { type: "Raid", side: "axis", unitId: raider, target: "C0909" });
      if (!r.ok) throw new Error(r.error);
      const e = r.events.find((x) => x.type === "RaidResolved");
      expect(e).toBeDefined();
      if (e && e.type === "RaidResolved" && e.fuelLost > 0) hits++;
      expect(r.state.units[raider]?.revealed ?? true).toBe(true);
      // Only one raid a Stage.
      if (r.state.units[raider]) expect(apply(content, r.state, { type: "Raid", side: "axis", unitId: raider, target: "C0909" }).ok).toBe(false);
    }
    expect(hits).toBeGreaterThan(0);
  });
});
