import { describe, expect, it } from "vitest";
import type { GameContent, GameState, ReplacementPoints, UnitSetup } from "../src/index.js";
import { apply, createGame, refillCost, squadLost } from "../src/index.js";
import { absorbReplacements } from "../src/repair.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

/** Machine-guns cost two infantry points, heavy weapons an infantry point and a gun; another model of gun exists. */
function content(units: UnitSetup[]): GameContent {
  const c = testContent([...units, infantry("c1", "commonwealth", "C1010")]);
  const rifles = c.elementTypes["rifles"]!;
  const gun = c.elementTypes["field-gun"]!;
  return {
    ...c,
    elementTypes: { ...c.elementTypes, mg: { ...rifles, id: "mg", kind: "machinegun" }, heavy: { ...rifles, id: "heavy" }, howitzer: { ...gun, id: "howitzer" }, road: { ...rifles, id: "road" } },
    rules: {
      ...c.rules,
      training: {
        ...c.rules.training!,
        absorbPerCp: 2,
        costs: { mg: { by: "infantry", points: 2, except: { cheap: 1 } }, heavy: { by: "infantry", points: 1, gun: true } },
        returns: { types: ["road"], stages: 6 },
      },
    },
  } as GameContent;
}
const unit = (id: string, type: string, hex = "C0505"): UnitSetup => ({ ...infantry(id, "axis", hex), elements: [{ type, toe: 5 }] });
const pts = (id: string, type: string, toe: number, unitId: string | null): ReplacementPoints => ({ id, side: "axis", hex: "C0505", type, toe, unitId, trainingLeft: 0 });

/** The unit has lost four of its five points; what the Reorganization Segment makes of these replacement points. */
function absorb(c: GameContent, id: string, replacements: ReplacementPoints[]): GameState {
  const s = createGame(c, 1).state;
  const u = s.units[id]!;
  const d = begin(c, { ...s, replacements, units: { ...s.units, [id]: { ...u, elements: u.elements.map((e) => ({ ...e, toe: 1 })) } } });
  absorbReplacements(d);
  return d.s as GameState;
}

describe("the cost of replacements (20.3)", () => {
  it("takes two infantry points for a machine-gun point, and joins batches for it", () => {
    const c = content([unit("a", "mg")]);
    const s = absorb(c, "a", [pts("r1", "rifles", 1, "a"), pts("r2", "rifles", 4, "a")]);
    expect(s.units["a"]!.elements[0]!.toe).toBe(3);
    expect(s.replacements.map((r) => r.toe)).toEqual([1]);
    // Two replacement points a CP (19.68).
    expect(s.units["a"]!.cpSpent).toBe(2);
  });

  it("has exceptions for single units", () => {
    const c = content([unit("cheap", "mg")]);
    expect(refillCost(c, createGame(c, 1).state.units["cheap"]!, { type: "rifles" }, "mg")).toEqual({ points: 1 });
  });

  it("needs a gun point with each infantry point for heavy weapons", () => {
    const c = content([unit("a", "heavy")]);
    const alone = absorb(c, "a", [pts("r1", "rifles", 3, "a")]);
    expect(alone.units["a"]!.elements[0]!.toe).toBe(1);
    const s = absorb(c, "a", [pts("r1", "rifles", 3, "a"), pts("g", "field-gun", 2, "a")]);
    expect(s.units["a"]!.elements[0]!.toe).toBe(3);
    expect(s.replacements.map((r) => [r.type, r.toe])).toEqual([["rifles", 1]]);
  });

  it("lets any model of gun fill an artillery unit (19.64)", () => {
    const c = content([unit("a", "field-gun")]);
    const s = absorb(c, "a", [pts("g", "howitzer", 2, "a")]);
    expect(s.units["a"]!.elements.map((e) => [e.type, e.toe, e.max])).toEqual([["field-gun", 1, 3], ["howitzer", 2, 2]]);
  });

  it("brings lost construction units back after six Stages for nothing", () => {
    const c = content([unit("a", "road")]);
    const s = createGame(c, 1).state;
    const d = begin(c, s);
    expect(squadLost(d, s.units["a"]!)).toBe(true);
    expect(d.s.squadsLost).toMatchObject([{ id: "a", turn: s.clock.turn + 2, stage: s.clock.stage }]);
  });
});

describe("guns that wait off the map (20.66)", () => {
  it("come by land after their time on the way, without room on the ships", () => {
    const c0 = content([infantry("a", "axis", "C0505")]);
    const item = { id: "far", side: "axis" as const, label: "Far guns", type: "howitzer", total: 10, bands: [{ from: 1, max: 2 }], from: { hex: "C0101", stages: 4 } };
    const c = { ...c0, rules: { ...c0.rules, production: { items: [item], delay: { axis: 2 } } }, scenario: { ...c0.scenario, lastTurn: 9 } } as GameContent;
    let s = createGame(c, 1).state;
    for (let i = 0; i < 30 && s.pending.kind !== "production"; i++) {
      const p = s.pending;
      const r = p.kind === "initiative" ? apply(c, s, { type: "ChooseOrder", side: p.side, goFirst: true }) : apply(c, s, { type: "EndPhase", side: (p as { side: "axis" }).side });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    const turn = s.clock.turn;
    const r = apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "far", points: 2 }] });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.production!.due).toMatchObject([{ turn: turn + 1, stage: 2, tons: 0, hex: "C0101", byLand: true, points: 2 }]);
  });
});
