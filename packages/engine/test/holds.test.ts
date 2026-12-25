import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, legalDestinations, releaseError } from "../src/index.js";
import { tanks, testContent } from "./fixture.js";

const bde: UnitSetup = { id: "c-bde", name: "c-bde", side: "commonwealth", size: "brigade", hex: "C0909", morale: 0, elements: [{ type: "hq", toe: 1 }, { type: "rifles", toe: 6 }, { type: "rifles", toe: 6 }] };

/** Invented groups: the brigade from Stage 2 of Game-Turn 1, the tank battalion once 3 of its 4 tanks are fit. */
function content(): GameContent {
  const c = testContent([tanks("a1", "axis", "C0303"), bde, tanks("c-tk", "commonwealth", "C0908", 4), tanks("c-free", "commonwealth", "C0810")]);
  return {
    ...c,
    scenario: {
      ...c.scenario,
      firstStage: 2,
      holds: [
        { id: "city", side: "commonwealth", name: "Refitting", units: ["c-bde"], from: { turn: 1, stage: 2 }, perStage: 1 },
        { id: "tanks", side: "commonwealth", name: "Workshops", units: ["c-tk"], from: { turn: 1, stage: 2 }, perStage: 1, tankShare: 0.75 },
      ],
      brokenDown: [{ unitId: "c-tk", hex: "C0908", type: "medium-tank", toe: 2 }],
    },
  };
}

/** The opening state, put at the Commonwealth movement of the first Stage. */
function cwMovement(c: GameContent): GameState {
  const s = createGame(c, 1).state;
  return { ...s, clock: { ...s.clock, activeSide: "commonwealth", half: 0, segment: 1 }, pending: { kind: "movement", side: "commonwealth", movableUnits: [] } };
}

describe("held units (61.38)", () => {
  it("starts in the scenario's first Stage with held units that cannot move and wrecks to repair", () => {
    const c = content();
    const s = cwMovement(c);
    expect(s.clock.stage).toBe(2);
    expect(s.units["c-bde"]?.held).toBe(true);
    expect(legalDestinations(c, s, "c-bde").cost.size).toBe(1);
    expect(s.units["c-tk"]?.elements[0]?.toe).toBe(2);
    expect(s.brokenDown.filter((b) => b.unitId === "c-tk").map((b) => b.toe)).toEqual([2]);
  });

  it("releases a counter once enough battalions have been earned, and a tank unit only when repaired enough", () => {
    const c = content();
    const s = cwMovement(c);
    // The brigade is two battalions: one release in hand in the first Stage is not enough.
    expect(releaseError(c, s, "commonwealth", "c-bde")).toMatch(/counts as 2/);
    expect(releaseError(c, s, "commonwealth", "c-tk")).toMatch(/75%/);
    const later = { ...s, clock: { ...s.clock, stage: 3 } };
    expect(releaseError(c, later, "commonwealth", "c-bde")).toBeNull();
    const r = apply(c, later, { type: "ReleaseHeld", side: "commonwealth", unitId: "c-bde" });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.units["c-bde"]?.held).toBe(false);
    expect(legalDestinations(c, r.state, "c-bde").cost.size).toBeGreaterThan(1);
    // Repaired to 3 of 4: the tanks may go.
    const tk = r.state.units["c-tk"]!;
    const fixed = { ...r.state, units: { ...r.state.units, "c-tk": { ...tk, elements: tk.elements.map((e) => ({ ...e, toe: 3 })) } } };
    expect(releaseError(c, fixed, "commonwealth", "c-tk")).toBeNull();
  });
});
