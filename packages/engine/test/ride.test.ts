import { describe, expect, it } from "vitest";
import type { GameContent, GameState, ReplacementPoints } from "../src/index.js";
import { apply, createGame, menAboard, seats } from "../src/index.js";
import { begin } from "../src/draft.js";
import { moveReplacements } from "../src/repair.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const points = (id: string, toe: number, extra: Partial<ReplacementPoints> = {}): ReplacementPoints => ({ id, side: "axis", hex: "C0101", type: "rifles", toe, unitId: null, trainingLeft: 0, order: "C0110", ...extra });

function game(replacements: ReplacementPoints[], medium = 4): { content: GameContent; state: GameState; convoy: string } {
  const c = testContent([infantry("a1", "axis", "C0110"), infantry("c1", "commonwealth", "C1010")]);
  const content: GameContent = {
    ...c,
    rules: { ...c.rules, weather: undefined, breakdown: undefined },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps: [{ side: "axis", hex: "C0101", ammo: 50, fuel: 2000, stores: 50, water: 500 }], convoys: [{ side: "axis", hex: "C0101", trucks: { light: 0, medium, heavy: 0 } }] } },
  };
  const start = createGame(content, 5, { logistics: true }).state;
  const state = ok(apply(content, { ...start, replacements }, { type: "ChooseOrder", side: "axis", goFirst: true }));
  return { content, state, convoy: state.logistics!.convoys[0]!.id };
}

const ride = (convoyId: string, id = "rp1", to = "C0110") => ({ type: "OrderReplacements" as const, side: "axis" as const, replacementsId: id, convoyId, to });

describe("replacement points in the trucks of a convoy (20.44)", () => {
  it("get farther than on foot, and take the convoy with them", () => {
    const { content, state, convoy } = game([points("rp1", 2)]);
    const walk = begin(content, state);
    moveReplacements(walk, "axis");
    const d = begin(content, ok(apply(content, state, ride(convoy))));
    moveReplacements(d, "axis");
    const [r] = d.s.replacements;
    const c = d.s.logistics!.convoys[0]!;
    expect(r!.hex).toBe(c.hex);
    expect(Number(r!.hex.slice(3))).toBeGreaterThan(Number(walk.s.replacements[0]!.hex.slice(3)));
    // Getting on and off counts, and so does the way.
    expect(c.cpSpent).toBeGreaterThan(2 * content.rules.logistics!.loadCp);
  });

  it("need room, training, and one goal for everybody aboard", () => {
    const { content, state, convoy } = game([points("rp1", 2), points("rp2", 1), points("rp3", 1, { trainingLeft: 2 }), points("rp4", 99)]);
    const s = ok(apply(content, state, ride(convoy)));
    expect(apply(content, s, ride(convoy, "rp2", "C0103"))).toMatchObject({ ok: false, error: expect.stringContaining("somewhere else") });
    expect(apply(content, s, ride(convoy, "rp2")).ok).toBe(true);
    expect(apply(content, s, ride(convoy, "rp3")).ok).toBe(false);
    expect(apply(content, s, ride(convoy, "rp4"))).toMatchObject({ ok: false, error: expect.stringContaining("room") });
    expect(apply(content, s, ride("nope", "rp2")).ok).toBe(false);
  });

  it("walk when the trucks were sent elsewhere", () => {
    const { content, state, convoy } = game([points("rp1", 2)]);
    let s = ok(apply(content, state, ride(convoy)));
    s = ok(apply(content, s, { type: "EndPhase", side: "axis" }));
    s = ok(apply(content, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: convoy, to: "C0102" }] }));
    expect(s.replacements[0]!.ride).toBeUndefined();
    expect(s.logistics!.convoys[0]!.hex).toBe("C0102");
  });

  it("fill the whole convoy only when every truck is needed", () => {
    const { content, state, convoy } = game([points("rp1", 1)]);
    const room = seats(content, state.logistics!.convoys[0]!);
    const at = (toe: number) => ({ ...state, replacements: [points("rp1", toe, { ride: convoy })] });
    expect(menAboard(content, at(room), state.logistics!.convoys[0]!)).toEqual({ men: room, full: true });
    expect(menAboard(content, at(1), state.logistics!.convoys[0]!)).toMatchObject({ men: 1, full: false });
    expect(menAboard(content, state, state.logistics!.convoys[0]!)).toEqual({ men: 0, full: false });
  });
});
