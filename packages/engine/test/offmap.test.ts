import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { apply, createGame, offMapMarchError, offMapStages, viewFor } from "../src/index.js";
import { begin } from "../src/draft.js";
import { offMapMarches } from "../src/offmap.js";
import { infantry, testContent } from "./fixture.js";

function content(): GameContent {
  const c = testContent([infantry("a1", "axis", "C0101"), infantry("a2", "axis", "C0303"), infantry("c1", "commonwealth", "C0909")]);
  return {
    ...c,
    scenario: {
      ...c.scenario,
      offMap: {
        side: "axis",
        edge: "C0101",
        road: ["C0101", "C0102"],
        boxes: [{ id: "NEAR", name: "Near Box" }, { id: "FAR", name: "Far Box" }],
        stages: [{ between: ["NEAR", "map"], stages: [1, 1, 2] }, { between: ["FAR", "map"], stages: [2, 2, 3] }, { between: ["NEAR", "FAR"], stages: [1, 1, 1] }],
      },
    },
  };
}
const c = content();
const moving = (s: GameState): GameState => ({ ...s, pending: { kind: "movement", side: "axis", movableUnits: [] } });
const order = (s: GameState, to: string | null, unitId = "a1") => {
  const r = apply(c, moving(s), { type: "MarchOffMap", side: "axis", unitId, to });
  if (!r.ok) throw new Error(r.error);
  return r.state;
};
const march = (s: GameState) => {
  const d = begin(c, s);
  offMapMarches(d, "axis");
  return d.s as GameState;
};

describe("the boxes west of the map (8.8)", () => {
  const s0 = createGame(c, 1).state;

  it("are left for from the edge of the map only, by the Axis only", () => {
    expect(offMapMarchError(c, moving(s0), "axis", "a2", "NEAR")).toMatch(/8\.85/);
    expect(offMapMarchError(c, moving(s0), "commonwealth", "c1", "NEAR")).toMatch(/8\.82/);
    const spent = { ...s0, units: { ...s0.units, a1: { ...s0.units["a1"]!, cpSpent: 2 } } };
    expect(offMapMarchError(c, moving(spent), "axis", "a1", "NEAR")).toMatch(/8\.85/);
  });

  it("take whole Stages to reach, and the unit comes back along the road", () => {
    const n = offMapStages(c, s0.units["a1"]!, "map", "NEAR")!;
    let s = order(s0, "NEAR");
    expect(s.units["a1"]).toBeUndefined();
    expect(viewFor(s, "commonwealth").state.offMap ?? []).toEqual([]);
    for (let i = 0; i < n; i++) s = march(s);
    expect(s.offMap).toMatchObject([{ at: "NEAR" }]);
    expect(s.offMap![0]!.to).toBeUndefined();
    s = order(s, "map");
    for (let i = 0; i < n; i++) s = march(s);
    expect(s.offMap).toEqual([]);
    expect(s.units["a1"]).toMatchObject({ hex: "C0101", movedThisSegment: true });
  });

  it("can be halted and turned back on the way", () => {
    let s = march(order(s0, "FAR"));
    const total = s.offMap![0]!.stages!;
    expect(s.offMap![0]).toMatchObject({ at: "map", to: "FAR", gone: 1 });
    expect(offMapMarchError(c, moving(s), "axis", "a1", "NEAR")).toMatch(/8\.84/);
    s = march(order(s, null));
    expect(s.offMap![0]).toMatchObject({ gone: 1, halted: true });
    s = order(s, "map");
    expect(s.offMap![0]).toMatchObject({ at: "FAR", to: "map", gone: total - 1 });
    s = march(s);
    expect(s.units["a1"]!.hex).toBe("C0101");
  });
});
