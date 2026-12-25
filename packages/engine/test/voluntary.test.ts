import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup, VictoryPoints } from "../src/index.js";
import { apply, createGame, victoryPointTotals, voluntaryWithdrawError } from "../src/index.js";
import { testContent } from "./fixture.js";

/** Invented numbers in the shape of 64.75; the "city" is an invented hex. */
const VP: VictoryPoints = {
  locations: [],
  voluntaryWithdrawal: { side: "commonwealth", hexes: ["C0909"], minShare: 0.75, perTurn: 0.5, maxPerUnit: 3, returnPenalty: 2, lockTurns: 4 },
};

const bn = (id: string, hex: string): UnitSetup => ({
  id,
  name: id,
  side: "commonwealth",
  size: "battalion",
  hex,
  morale: 0,
  elements: [{ type: "rifles", toe: 6 }],
});

function content(): GameContent {
  const c = testContent([{ ...bn("a1", "C0303"), side: "axis" }, bn("c1", "C0909"), bn("c2", "C0909"), bn("c3", "C0808")]);
  return { ...c, scenario: { ...c.scenario, victoryPoints: VP } };
}

/** The Commonwealth's first movement segment, with c2 worn down to 4 of 6. */
function cwMovement(c: GameContent, s0: GameState): GameState {
  const c2 = s0.units["c2"]!;
  const s = { ...s0, units: { ...s0.units, c2: { ...c2, elements: c2.elements.map((e) => ({ ...e, toe: 4 })) } } };
  const r = apply(c, s, { type: "ChooseOrder", side: "axis", goFirst: false });
  if (!r.ok) throw new Error(r.error);
  expect(r.state.pending).toMatchObject({ kind: "movement", side: "commonwealth" });
  return r.state;
}

describe("voluntary withdrawals (64.75)", () => {
  it("lets only a strong battalion that starts in the city leave", () => {
    const c = content();
    const s = cwMovement(c, createGame(c, 1).state);
    expect(voluntaryWithdrawError(c, s, "commonwealth", "c1")).toBeNull();
    expect(voluntaryWithdrawError(c, s, "commonwealth", "c2")).toMatch(/75%/);
    expect(voluntaryWithdrawError(c, s, "commonwealth", "c3")).toMatch(/Cairo or Alexandria/);
    expect(voluntaryWithdrawError(c, s, "axis", "a1")).not.toBeNull();
  });

  it("scores half a point a Game-Turn up to three, and costs two to bring back", () => {
    const c = content();
    const first = cwMovement(c, createGame(c, 1).state);
    const out = apply(c, first, { type: "WithdrawVoluntarily", side: "commonwealth", unitId: "c1" });
    if (!out.ok) throw new Error(out.error);
    expect(out.state.units["c1"]).toBeUndefined();
    expect(out.events.some((e) => e.type === "VoluntarilyWithdrawn")).toBe(true);
    const at = (turn: number) => victoryPointTotals(c, { ...out.state, clock: { ...out.state.clock, turn } }, VP).commonwealth;
    expect(at(1)).toBe(0);
    expect(at(3)).toBe(1);
    expect(at(20)).toBe(3);

    const later = { ...out.state, clock: { ...out.state.clock, turn: 5 } };
    const back = apply(c, later, { type: "ReturnWithdrawn", side: "commonwealth", unitId: "c1", hex: "C0909" });
    if (!back.ok) throw new Error(back.error);
    expect(back.state.units["c1"]?.hex).toBe("C0909");
    expect(victoryPointTotals(c, back.state, VP).commonwealth).toBe(2 - 2);
    // Locked in the game for a while after coming back.
    expect(voluntaryWithdrawError(c, back.state, "commonwealth", "c1")).toMatch(/Game-Turn 9/);
  });
});
