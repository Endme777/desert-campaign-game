import { describe, expect, it } from "vitest";
import type { GameContent, GameState } from "../src/index.js";
import { apply, createGame, reachableHexes, unitCpa, unitCpRemaining } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Axis to move first, with supply next to everyone. */
function start(content: GameContent): GameState {
  const { state } = createGame(content, 2);
  return ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

const content = testContent([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0303"), infantry("c1", "commonwealth", "C0708")], {
  supply: [
    { side: "axis", hex: "C0404", ammo: 40, fuel: 50 },
    { side: "commonwealth", hex: "C0909", ammo: 40, fuel: 50 },
  ],
});

describe("reserves", () => {
  it("are designated only before anything has moved", () => {
    let state = start(content);
    state = ok(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a1", reserve: true }));
    expect(state.units["a1"]!.reserve).toBe(1);
    state = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a2", to: "C0304" }));
    expect(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a2", reserve: true }).ok).toBe(false);
  });

  it("let a Reserve I unit move one hex at no cost, and keep it out of combat", () => {
    let state = start(content);
    state = ok(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a1", reserve: true }));
    const reach = reachableHexes(content, state, "a1");
    expect([...reach.cost.values()].every((c) => c === 0)).toBe(true);
    expect(reach.cost.size).toBeLessThanOrEqual(7);
    state = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    expect(state.units["a1"]!.cpSpent).toBe(0);
  });

  it("asks for release after the first combat segment, and the rest drop to Reserve II", () => {
    let state = start(content);
    state = ok(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a1", reserve: true }));
    state = ok(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a2", reserve: true }));
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    // No combat possible: on to the Reserve Release Segment.
    expect(state.pending).toEqual({ kind: "reserveRelease", side: "axis", units: ["a1", "a2"], first: true });
    state = ok(apply(content, state, { type: "ReleaseReserves", side: "axis", units: ["a1"] }));
    expect(state.units["a1"]!.reserve).toBe(0);
    expect(state.units["a1"]!.releasedFrom).toBe(1);
    expect(state.units["a2"]!.reserve).toBe(2);
    // Out of Reserve I the unit may spend up to its CPA, no more.
    expect(unitCpRemaining(content, state, "a1")).toBe(unitCpa(content, state.units["a1"]!));
    // Reserve II cannot move at all.
    expect(reachableHexes(content, state, "a2").cost.size).toBeLessThanOrEqual(1);
  });

  it("gives a unit out of Reserve II half its CPA", () => {
    let state = start(content);
    state = ok(apply(content, state, { type: "SetReserve", side: "axis", unitId: "a2", reserve: true }));
    state = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0506" }));
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    state = ok(apply(content, state, { type: "ReleaseReserves", side: "axis", units: [] }));
    expect(state.units["a2"]!.reserve).toBe(2);
    // Segment 2: move a1 again so the phase goes on, then reach the next release segment.
    state = ok(apply(content, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0606" }));
    state = ok(apply(content, state, { type: "EndMovement", side: "axis" }));
    expect(state.pending.kind).toBe("reserveRelease");
    state = ok(apply(content, state, { type: "ReleaseReserves", side: "axis", units: ["a2"] }));
    expect(state.units["a2"]!.releasedFrom).toBe(2);
    expect(unitCpRemaining(content, state, "a2")).toBe(Math.floor(unitCpa(content, state.units["a2"]!) / 2));
  });
});
