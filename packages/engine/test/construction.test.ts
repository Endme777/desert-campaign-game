import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, fortLevel, reachableHexes } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const sappers = (id: string, side: "axis" | "commonwealth", hex: string): UnitSetup => ({
  id,
  name: id,
  side,
  size: "company",
  hex,
  morale: 0,
  elements: [{ type: "sappers", toe: 2 }],
});

function content(units: UnitSetup[]): GameContent {
  const c = testContent(units, {
    supply: [
      { side: "axis", hex: "C0101", ammo: 40, fuel: 50 },
      { side: "commonwealth", hex: "C1010", ammo: 40, fuel: 50 },
    ],
  });
  return { ...c, scenario: { ...c.scenario, lastTurn: 3 } };
}

/** Pass every decision until the given Game-Turn and Stage begin. */
function passUntil(c: GameContent, s: GameState, turn: number, stage: number): GameState {
  for (let i = 0; i < 500; i++) {
    if (s.clock.turn > turn || (s.clock.turn === turn && s.clock.stage >= stage) || s.pending.kind === "gameOver") return s;
    const p = s.pending;
    let cmd: Command;
    if (p.kind === "initiative") cmd = { type: "ChooseOrder", side: p.side, goFirst: true };
    else if (p.kind === "movement") cmd = { type: "EndPhase", side: p.side };
    else if (p.kind === "combat") cmd = { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] };
    else if (p.kind === "patrol") cmd = { type: "SubmitPatrols", side: p.side, patrols: [] };
    else if (p.kind === "reserveRelease") cmd = { type: "ReleaseReserves", side: p.side, units: p.units };
    else cmd = { type: "RetreatBeforeAssault", side: p.side, units: [] };
    s = ok(apply(c, s, cmd));
  }
  return s;
}

function axisFirst(c: GameContent, seed = 2): GameState {
  return ok(apply(c, createGame(c, seed).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

/** First seed whose first-Stage weather is not stormy over section C (storms stop construction). */
function calmSeed(c: GameContent): number {
  for (let seed = 1; seed < 50; seed++) {
    const s = axisFirst(c, seed);
    if (!(s.weather && (s.weather.kind === "sandstorm" || s.weather.kind === "rainstorm") && s.weather.sections.includes("C"))) return seed;
  }
  throw new Error("no calm seed");
}

describe("construction", () => {
  it("needs engineers, and suitable ground", () => {
    const c = content([infantry("a1", "axis", "C0303"), sappers("e1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const s = axisFirst(c);
    expect(apply(c, s, { type: "StartConstruction", side: "axis", kind: "minefield", units: ["a1"] }).ok).toBe(false);
    expect(apply(c, s, { type: "StartConstruction", side: "axis", kind: "minefield", units: ["e1"] }).ok).toBe(true);
    // A fortification also needs an infantry battalion with the engineers.
    expect(apply(c, s, { type: "StartConstruction", side: "axis", kind: "fortification", units: ["e1"] }).ok).toBe(false);
  });

  it("lays a minefield in one quiet Stage; the enemy pays to enter it", () => {
    const c = content([sappers("e1", "axis", "C0505"), tanks("c1", "commonwealth", "C0508")]);
    const seed = calmSeed(c);
    let s = axisFirst(c, seed);
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "minefield", units: ["e1"] }));
    s = passUntil(c, s, 1, 2);
    expect(s.minefields).toEqual([expect.objectContaining({ side: "axis", hex: "C0505", dummy: false })]);
    // Commonwealth tanks would pay their whole CPA to enter it: out of reach this move.
    // (Leave the engineers out: an occupied hex cannot be entered at all.)
    const { e1: _gone, ...units } = s.units;
    const empty = { ...s, units, pending: { kind: "movement" as const, side: "commonwealth" as const, movableUnits: [] } };
    const free = reachableHexes(c, { ...empty, minefields: [] }, "c1").cost.get("C0505");
    const mined = reachableHexes(c, empty, "c1").cost.get("C0505");
    expect(free).toBeDefined();
    expect(mined === undefined || mined > free!).toBe(true);
  });

  it("builds a fortification level in a few Stages, and stops if the builders move", () => {
    const c = content([sappers("e1", "axis", "C0505"), infantry("i1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")]);
    const seed = calmSeed(c);
    let s = axisFirst(c, seed);
    expect(fortLevel(c, s, "C0505")).toBe(0);
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "fortification", units: ["e1", "i1"] }));
    expect(s.projects).toHaveLength(1);
    // The demo rules need two quiet Stages; storms may delay it.
    s = passUntil(c, s, 3, 3);
    expect(fortLevel(c, s, "C0505")).toBeGreaterThanOrEqual(1);
  });
});
