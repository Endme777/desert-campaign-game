import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState } from "../src/index.js";
import { apply, createGame } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

/** Plays every decision with "do nothing" until the given Game-Turn starts. */
function passTo(c: GameContent, s: GameState, turn: number): { state: GameState; events: { type: string }[] } {
  const events: { type: string }[] = [];
  for (let guard = 0; guard < 500 && s.clock.turn < turn; guard++) {
    const p = s.pending;
    if (p.kind === "gameOver") break;
    const cmd: Command =
      p.kind === "initiative"
        ? { type: "ChooseOrder", side: p.side, goFirst: true }
        : p.kind === "movement"
          ? { type: "EndPhase", side: p.side }
          : p.kind === "combat"
            ? { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }
            : p.kind === "patrol"
              ? { type: "SubmitPatrols", side: p.side, patrols: [] }
              : p.kind === "reserveRelease"
                ? { type: "ReleaseReserves", side: p.side, units: [] }
                : p.kind === "production"
                  ? { type: "PlanProduction", side: p.side, orders: [] }
                  : { type: "RetreatBeforeAssault", side: p.side, units: [] };
    const r = apply(c, s, cmd);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

describe("abstract motorization losses in the Land Game (32.57)", () => {
  it("takes the month's percentage from the supply pool first, then from trucks on the home map section", () => {
    const base = testContent([
      { ...infantry("a1", "axis", "C0105"), trucks: { light: 0, medium: 10, heavy: 0 } },
      infantry("c1", "commonwealth", "C0909"),
    ]);
    const c: GameContent = {
      ...base,
      rules: { ...base.rules, logistics: { ...base.rules.logistics!, abstractAir: { axisPortFuelLoss: 0.75, truckLosses: [{ turn: 2, commonwealth: 0, axis: 20 }] } } },
      scenario: { ...base.scenario, lastTurn: 3, convoyTrucks: { axis: 40, commonwealth: 30 } },
    };
    const { state, events } = passTo(c, createGame(c, 3).state, 2);
    // 20% of 40 + 10 = 10, all from the pool; the unit is not on the Axis home section anyway.
    expect(state.motorization).toEqual({ axis: 30, commonwealth: 30 });
    expect(state.units.a1?.trucks.medium).toBe(10);
    expect(events.filter((e) => e.type === "TrucksLost")).toHaveLength(1);
  });
});
