import { describe, expect, it } from "vitest";
import type { GameContent } from "../src/index.js";
import { apply, createGame } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function content(): GameContent {
  const base = testContent([infantry("a1", "axis", "C0101"), infantry("c1", "commonwealth", "C0909")]);
  return { ...base, scenario: { ...base.scenario, startForts: { side: "commonwealth", count: 2, level: 1, around: "C0505", within: 1 } } };
}

describe("starting fortifications (61.6)", () => {
  it("asks the side first, places up to the number allowed near the place, then goes on", () => {
    const c = content();
    const { state } = createGame(c, 1);
    expect(state.pending.kind).toBe("startForts");
    const p = state.pending as Extract<typeof state.pending, { kind: "startForts" }>;
    expect(p.hexes).toContain("C0505");
    expect(p.hexes.length).toBe(7);
    expect(apply(c, state, { type: "PlaceStartForts", side: "commonwealth", hexes: ["C0505", "C0506", "C0504"] }).ok).toBe(false);
    expect(apply(c, state, { type: "PlaceStartForts", side: "commonwealth", hexes: ["C0909"] }).ok).toBe(false);
    const r = apply(c, state, { type: "PlaceStartForts", side: "commonwealth", hexes: ["C0505", "C0506"] });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.fortLevels["C0505"]).toBe(1);
    expect(r.state.pending.kind).toBe(p.next.kind);
  });
});
