import { describe, expect, it } from "vitest";
import type { GameContent, UnitSetup, VictoryPoints } from "../src/index.js";
import { createGame, earlyVictory, victoryPointTotals, victoryResult } from "../src/index.js";
import { testContent } from "./fixture.js";

/** Invented places and points; supply bases are the fixture's (axis C0103, commonwealth C1003). */
const VP: VictoryPoints = {
  name: "Points victory",
  wipeout: { side: "axis", name: "Axis cut off" },
  locations: [
    { name: "North town", hexes: ["C0305"], points: { axis: 30, commonwealth: 5 } },
    { name: "South town", hexes: ["C0805", "C0806"], points: { axis: 10, commonwealth: 20 } },
  ],
};

const unit = (id: string, side: UnitSetup["side"], hex: string): UnitSetup => ({
  id,
  name: id,
  side,
  size: "battalion",
  hex,
  morale: 0,
  elements: [{ type: "rifles", toe: 6 }],
});

function content(units: UnitSetup[]): GameContent {
  const c = testContent(units);
  return { ...c, scenario: { ...c.scenario, victoryPoints: VP } };
}

describe("victory points (60.82)", () => {
  it("counts a place for the side whose supplied combat unit is in any of its hexes", () => {
    const c = content([unit("a1", "axis", "C0305"), unit("c1", "commonwealth", "C0806")]);
    const s = createGame(c, 1).state;
    expect(victoryPointTotals(c, s, VP)).toEqual({ axis: 30, commonwealth: 20 });
    expect(victoryResult(c, s)).toEqual({ winner: "axis", level: "Points victory (30 to 20)" });
  });

  it("is a draw on equal points", () => {
    const c = content([unit("a1", "axis", "C0303"), unit("c1", "commonwealth", "C0909")]);
    const s = createGame(c, 1).state;
    expect(victoryResult(c, s)).toEqual({ winner: null, level: "Draw (0 to 0)" });
  });

  it("gives the other side the game when the named side has no supplied combat unit left", () => {
    const c = content([unit("c1", "commonwealth", "C0806")]);
    const s = createGame(c, 1).state;
    expect(victoryResult(c, s)).toEqual({ winner: "commonwealth", level: "Axis cut off" });
  });
});

describe("campaign victory (64.7)", () => {
  const withVp = (units: UnitSetup[], vp: VictoryPoints, extra: Partial<GameContent["rules"]> = {}): GameContent => {
    const c = testContent(units);
    return { ...c, rules: { ...c.rules, ...extra }, scenario: { ...c.scenario, victoryPoints: vp } };
  };
  const RATIO: VictoryPoints["ratio"] = [
    { upTo: 1.5, name: "Marginal" },
    { upTo: 2.5, name: "Decisive" },
    { name: "Smashing" },
  ];

  it("names the level by the ratio of the larger total to the smaller (64.76)", () => {
    const one = (cw: string) => [unit("a1", "axis", "C0305"), unit("c1", "commonwealth", cw)];
    const vp = (a: number, c: number): VictoryPoints => ({
      ratio: RATIO,
      locations: [
        { name: "North", hexes: ["C0305"], points: { axis: a, commonwealth: 0 } },
        { name: "South", hexes: ["C0806"], points: { axis: 0, commonwealth: c } },
      ],
    });
    const at = (a: number, c: number) => {
      const content = withVp(one("C0806"), vp(a, c));
      return victoryResult(content, createGame(content, 1).state);
    };
    expect(at(30, 20)).toEqual({ winner: "axis", level: "Marginal (30 to 20)" });
    expect(at(20, 45)).toEqual({ winner: "commonwealth", level: "Decisive (20 to 45)" });
    expect(at(60, 20)).toEqual({ winner: "axis", level: "Smashing (60 to 20)" });
    expect(at(10, 0)).toEqual({ winner: "axis", level: "Smashing (10 to 0)" });
  });

  it("adds a point for every production chart point never planned, leaving trucks out (64.74)", () => {
    const production = {
      delay: { axis: 2 },
      items: [
        { id: "guns", side: "axis" as const, label: "Guns", type: "rifles", total: 12, bands: [{ from: 1, max: 4 }] },
        { id: "lorries", side: "axis" as const, label: "Lorries", truck: "medium" as const, total: 50, bands: [{ from: 1, max: 10 }] },
      ],
    };
    const vp: VictoryPoints = { unusedReplacements: true, locations: [] };
    const c = withVp([unit("a1", "axis", "C0303"), unit("c1", "commonwealth", "C0909")], vp, { production });
    const s = createGame(c, 1).state;
    expect(victoryPointTotals(c, s, vp)).toEqual({ axis: 12, commonwealth: 0 });
    const used = { ...s, production: { log: [{ item: "guns", turn: 1, points: 5 }], due: [], done: {} } };
    expect(victoryPointTotals(c, used, vp)).toEqual({ axis: 7, commonwealth: 0 });
  });

  it("ends the game once the sudden-death hexes are held at two Game-Turn ends in a row (64.71)", () => {
    const vp: VictoryPoints = { locations: [], suddenDeath: { side: "axis", name: "Capital taken", hexes: ["C0305", "C0306"] } };
    const c = withVp([unit("a1", "axis", "C0305"), unit("a2", "axis", "C0306"), unit("c1", "commonwealth", "C0909")], vp);
    const s = createGame(c, 1).state;
    expect(earlyVictory(c, { ...s, suddenDeathHeld: 1 })).toBeNull();
    expect(earlyVictory(c, { ...s, suddenDeathHeld: 2 })).toEqual({ winner: "axis", level: "Capital taken" });
  });

  it("gives the other side the game once a side is cut off, from the Game-Turn named (64.72)", () => {
    const vp: VictoryPoints = { locations: [], wipeout: { side: "axis", name: "Axis cut off", fromTurn: 3 } };
    const c = withVp([unit("c1", "commonwealth", "C0909")], vp);
    const s = createGame(c, 1).state;
    expect(earlyVictory(c, s)).toBeNull();
    expect(earlyVictory(c, { ...s, clock: { ...s.clock, turn: 3 } })).toEqual({ winner: "commonwealth", level: "Axis cut off" });
  });
});

describe("a level that asks for some of several places (61.8)", () => {
  it("is met once the side holds that many of them", () => {
    const base = testContent([unit("a1", "axis", "C0305"), unit("c1", "commonwealth", "C0806")]);
    const held = (...axis: string[]) => {
      const control = Object.fromEntries(["C0305", "C0405", "C0505"].map((h) => [h, axis.includes(h) ? ("axis" as const) : ("commonwealth" as const)]));
      const c: GameContent = {
        ...base,
        scenario: { ...base.scenario, control, victory: [{ side: "axis", name: "Two of three", all: [{ kind: "hold", hexes: Object.keys(control), atLeast: 2 }] }] },
      };
      return victoryResult(c, createGame(c, 1).state).winner;
    };
    expect(held("C0305")).toBeNull();
    expect(held("C0305", "C0505")).toBe("axis");
  });
});
