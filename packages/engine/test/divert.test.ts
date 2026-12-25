import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, ProductionRules } from "../src/index.js";
import { apply, createGame, diversionClosed, divertible, viewFor } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

const ok = (r: ReturnType<typeof apply>): GameState => {
  if (!r.ok) throw new Error(r.error);
  return r.state;
};

const small = (id: string, size: "battalion" | "company" | "brigade") => ({ ...infantry(id, "axis", "C0101", 3), size, trucks: { light: 0, medium: 14, heavy: 0 } });

function content(enemyAt = "C0909"): GameContent {
  const c = testContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", enemyAt)], { supply: [{ side: "axis", hex: "C0303", ammo: 40, fuel: 50 }] });
  return {
    ...c,
    scenario: {
      ...c.scenario,
      lastTurn: 4,
      diversion: { side: "axis", hex: "C0304", eastOf: "C0506", level: 3, trucks: 10 },
      reinforcements: [
        { turn: 2, stage: 1, lands: { turn: 1, stage: 2 }, unit: small("bn", "battalion") },
        { turn: 2, stage: 1, lands: { turn: 1, stage: 2 }, unit: small("co", "company") },
        { turn: 2, stage: 1, lands: { turn: 1, stage: 2 }, unit: small("bde", "brigade") },
      ],
    },
  };
}

function run(c: GameContent, s: GameState, stop: (s: GameState) => boolean, during?: (s: GameState) => Command | null): GameState {
  for (let i = 0; i < 300 && !stop(s); i++) {
    const p = s.pending;
    const cmd: Command =
      during?.(s) ??
      (p.kind === "initiative"
        ? { type: "ChooseOrder", side: p.side, goFirst: true }
        : p.kind === "movement"
          ? { type: "EndPhase", side: p.side }
          : p.kind === "combat"
            ? { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }
            : p.kind === "patrol"
              ? { type: "SubmitPatrols", side: p.side, patrols: [] }
              : p.kind === "production"
                ? { type: "PlanProduction", side: p.side, orders: [] }
                : { type: "RetreatBeforeAssault", side: (p as { side: "axis" }).side, units: [] });
    s = ok(apply(c, s, cmd));
  }
  return s;
}

const axisMoves = (s: GameState) => s.pending.kind === "movement" && s.pending.side === "axis";
const at = (turn: number, stage: number) => (s: GameState) => s.clock.turn === turn && s.clock.stage === stage;

describe("reinforcements at a second port (20.15)", () => {
  it("lands a battalion there, with ten of its truck points", () => {
    const c = content();
    let s = run(c, createGame(c, 1).state, axisMoves);
    expect(divertible(c, s, "axis").map((r) => r.unit.id)).toEqual(["bn", "co"]);
    s = ok(apply(c, s, { type: "Divert", side: "axis", unitId: "bn", on: true }));
    expect(viewFor(s, "commonwealth", c).state.divert).toBeUndefined();
    // Nothing more fits into that Stage.
    expect(apply(c, s, { type: "Divert", side: "axis", unitId: "co", on: true }).ok).toBe(false);
    s = run(c, s, at(1, 2));
    expect(s.units["bn"]).toMatchObject({ hex: "C0304", trucks: { medium: 10 } });
    // It does not come a second time; the others take the usual way.
    s = run(c, s, at(2, 1));
    expect(s.units["bn"]!.hex).toBe("C0304");
    expect(s.units["co"]!.hex).toBe("C0101");
  });

  it("is closed while the enemy stands far enough west, and the unit arrives as planned", () => {
    const c = content("C0506");
    let s = run(c, createGame(c, 1).state, axisMoves);
    expect(diversionClosed(c, s)).toMatch(/20\.15/);
    s = ok(apply(c, s, { type: "Divert", side: "axis", unitId: "bn", on: true }));
    s = run(c, s, at(1, 2));
    expect(s.units["bn"]).toBeUndefined();
    s = run(c, s, at(2, 1));
    expect(s.units["bn"]!.hex).toBe("C0101");
  });
});

describe("where and when replacements arrive (20.63, 20.76, 20.78)", () => {
  const RULES: ProductionRules = {
    delay: { axis: 1, commonwealth: 1 },
    spreadStages: ["commonwealth"],
    items: [{ id: "ax", side: "axis", label: "Rifles", type: "rifles", total: 20, bands: [{ from: 1, max: 4 }], tons: 30 }, { id: "cw", side: "commonwealth", label: "Rifles", type: "rifles", total: 20, bands: [{ from: 1, max: 4 }] }],
    rolled: { side: "commonwealth", trucks: { light: [], medium: [{ from: 1, to: 9, results: [9, 9, 9, 9, 9, 9] }], heavy: [] } } as unknown as NonNullable<ProductionRules["rolled"]>,
  };
  const withPools = (): GameContent => {
    const c = content();
    return { ...c, rules: { ...c.rules, production: RULES }, scenario: { ...c.scenario, productionHexes: { axis: ["C0203"], commonwealth: ["C1008", "C1010"] } } };
  };

  it("lets the Axis pick the Stage, the Commonwealth the city", () => {
    const c = withPools();
    let s = createGame(c, 1).state;
    expect(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax", points: 2, stage: 4 }] }).ok).toBe(false);
    s = ok(apply(c, s, { type: "PlanProduction", side: "axis", orders: [{ item: "ax", points: 2, stage: 3 }] }));
    expect(apply(c, s, { type: "PlanProduction", side: "commonwealth", orders: [{ item: "cw", points: 1, stage: 3 }] }).ok).toBe(false);
    expect(apply(c, s, { type: "PlanProduction", side: "commonwealth", orders: [], city: "C0101" }).ok).toBe(false);
    s = ok(apply(c, s, { type: "PlanProduction", side: "commonwealth", orders: [{ item: "cw", points: 1 }], city: "C1010", trucksToSecond: true }));
    const due = s.production!.due;
    expect(due.find((x) => x.side === "axis")).toMatchObject({ stage: 3 });
    expect(due.find((x) => x.item === "cw")).toMatchObject({ hex: "C1010" });
    // A quarter of nine trucks: two.
    expect(due.filter((x) => x.truck).map((x) => [x.points, x.hex])).toEqual([[7, undefined], [2, "C1010"]]);
    s = run(c, s, at(2, 3), (g) => (g.pending.kind === "production" ? { type: "PlanProduction", side: g.pending.side, orders: [] } : null));
    expect(s.replacements.find((r) => r.side === "commonwealth")!.hex).toBe("C1010");
  });
});
