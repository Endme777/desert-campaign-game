import { describe, expect, it } from "vitest";
import type { GameState, ReplacementPoints } from "../src/index.js";
import { apply, createGame, legalDestinations } from "../src/index.js";
import { begin } from "../src/draft.js";
import { moveReplacements } from "../src/repair.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const points = (toe: number): ReplacementPoints => ({ id: "rp1", side: "commonwealth", hex: "C0507", type: "rifles", toe, unitId: "c1", trainingLeft: 0 });

function game(toe: number) {
  const content = testContent([tanks("a1", "axis", "C0505", 10), infantry("c1", "commonwealth", "C1010")], {
    supply: [
      { side: "axis", hex: "C0504", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C0508", ammo: 40, fuel: 50 },
    ],
  });
  const state = { ...createGame(content, 3).state, replacements: [points(toe)] };
  return { content, state: ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true })) };
}

describe("replacement points on the map", () => {
  it("hold their hex and are fought for like troops, with the lowest morale", () => {
    const { content, state } = game(5);
    expect(legalDestinations(content, state, "a1").cost.has("C0507")).toBe(false);
    let s = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(s.pending).toMatchObject({ kind: "combat", side: "axis", targets: ["C0507"] });
    expect(s.replacements).toEqual([]);
    expect(s.units["points-rp1"]).toMatchObject({ size: "battalion", morale: -3, side: "commonwealth" });
    const lost = s.totals.commonwealth.unitsLost;
    s = ok(apply(content, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0507", units: ["a1"] }], barrages: [] }));
    if (s.pending.kind === "retreatBeforeAssault") s = ok(apply(content, s, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
    expect(Object.keys(s.units).some((id) => id.startsWith("points-"))).toBe(false);
    expect(s.replacements.reduce((n, r) => n + r.toe, 0)).toBeLessThan(5);
    expect(s.totals.commonwealth.unitsLost).toBe(lost);
    expect(s.lost ?? []).toEqual([]);
  });

  it("are points again when nobody attacks them", () => {
    const { content, state } = game(3);
    let s = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    s = ok(apply(content, s, { type: "EndMovement", side: "axis" }));
    s = ok(apply(content, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] }));
    expect(s.replacements).toEqual([expect.objectContaining({ id: "rp1", hex: "C0507", toe: 3 })]);
  });

  it("go where they are told in the convoy phase", () => {
    const { content, state } = game(3);
    const far = { ...state, replacements: [{ ...points(3), side: "axis" as const, hex: "C0501", unitId: null }] };
    const s = ok(apply(content, far, { type: "OrderReplacements", side: "axis", replacementsId: "rp1", to: "C0503" }));
    expect(s.replacements[0]!.order).toBe("C0503");
    const d = begin(content, s);
    moveReplacements(d, "axis");
    expect(d.s.replacements[0]!.hex).toBe("C0503");
    expect(apply(content, state, { type: "OrderReplacements", side: "axis", replacementsId: "rp1", to: null }).ok).toBe(false);
  });
});
