import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { apply, createGame } from "../src/index.js";
import { testContent, tanks } from "./fixture.js";

function content(): GameContent {
  const base = testContent([tanks("a1", "axis", "C0601"), tanks("c1", "commonwealth", "C0610")]);
  const tank = base.elementTypes["medium-tank"]!;
  return {
    ...base,
    terrain: { ...base.terrain, clear: { ...base.terrain["clear"]!, breakdown: 3 } },
    elementTypes: { ...base.elementTypes, "medium-tank": { ...tank, breakdownShift: 0, earlyBreakdownShift: { shift: 2, throughTurn: 1 } } },
    rules: { ...base.rules, breakdown: { columns: [0, 4], bands: [[{ upTo: 12, result: 0 }], [{ upTo: 12, result: 0 }]], checkAbove: 0, road: 0.5, trackFactor: 0.5, city: 0.5 } },
  };
}

function moveAt(turn: number) {
  const c = content();
  let s = createGame(c, 1).state;
  s = { ...s, clock: { ...s.clock, turn } } as GameState;
  const first = apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: true });
  if (!first.ok) throw new Error(first.error);
  const r = apply(c, first.state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0602" });
  if (!r.ok) throw new Error(r.error);
  const check = r.events.find((e) => e.type === "BreakdownCheck");
  return check && check.type === "BreakdownCheck" ? check.shift : undefined;
}

describe("early breakdown adjustment (4.49)", () => {
  it("uses the early shift through its last Game-Turn and the normal one after", () => {
    expect(moveAt(1)).toBe(2);
    expect(moveAt(2)).toBe(0);
  });
});
