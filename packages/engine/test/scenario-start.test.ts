import { describe, expect, it } from "vitest";
import type { GameContent, GameState, UnitSetup, VictoryPoints } from "../src/index.js";
import { apply, createGame, linkAt, railAt, victoryPointTotals, victoryResult } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function content(units: UnitSetup[], scenario: Partial<GameContent["scenario"]>, map: Partial<GameContent["map"]> = {}): GameContent {
  const c = testContent(units);
  return { ...c, map: { ...c.map, ...map }, scenario: { ...c.scenario, ...scenario } };
}

const guard = (hex: string): UnitSetup => ({ ...infantry("g1", "axis", hex), size: "company", elements: [{ type: "guard", toe: 1 }] });

describe("what stands on the map when a scenario begins", () => {
  it("has the finished roads and railroad, the destroyed track, forts, minefields, pipelines and prisoners the scenario lists", () => {
    const c = content(
      [infantry("a1", "axis", "C0202"), infantry("c1", "commonwealth", "C0909"), guard("C0303")],
      {
        start: {
          roads: ["C0701", "C0702"],
          rails: ["C0802", "C0803"],
          railsCut: ["C0803"],
          forts: { C0606: 2 },
          minefields: [{ side: "axis", hex: "C0404" }, { side: "commonwealth", hex: "C0405", dummy: true }],
          prisoners: [{ captor: "axis", hex: "C0303", points: 4, guard: "g1" }],
        },
      },
      { unfinishedRoads: [["C0701", "C0702"]], railroads: [["C0801", "C0802"]].slice(0, 1) as [string, string][], unfinishedRailroads: [["C0802", "C0803"]] },
    );
    const { state } = createGame(c, 1);
    expect(linkAt(c, state.works, "C0701", "C0702")?.road).toBe(true);
    expect(railAt(c, state.works, "C0802")).toBe(true);
    expect(railAt(c, state.works, "C0803")).toBe(false);
    expect(state.fortLevels).toEqual({ C0606: 2 });
    expect(state.minefields.map((m) => [m.side, m.hex, m.dummy])).toEqual([["axis", "C0404", false], ["commonwealth", "C0405", true]]);
    expect(state.prisoners).toEqual([{ id: "pow-start-1", captor: "axis", side: "commonwealth", hex: "C0303", points: 4, guardId: "g1" }]);
  });

  it("refuses prisoners whose guard is somewhere else", () => {
    const c = content([guard("C0303")], { start: { prisoners: [{ captor: "axis", hex: "C0505", points: 4, guard: "g1" }] } });
    expect(() => createGame(c, 1)).toThrow(/guard/);
  });

  it("can have a desert raider already formed (27.1)", () => {
    const c = content([{ ...infantry("r1", "commonwealth", "C0505", 1), raider: true }], {});
    expect(createGame(c, 1).state.units["r1"]).toMatchObject({ raider: true, raiderSupplyTurn: 1 });
  });
});

describe("a scenario that stops before the end of its last Game-Turn", () => {
  it("ends after the Stage it names", () => {
    const c = content([infantry("a1", "axis", "C0202"), infantry("c1", "commonwealth", "C0909")], { lastStage: 1 });
    let s: GameState = createGame(c, 1).state;
    for (let i = 0; i < 60 && s.pending.kind !== "gameOver"; i++) {
      const p = s.pending;
      const cmd =
        p.kind === "initiative" ? { type: "ChooseOrder" as const, side: p.side, goFirst: true }
        : p.kind === "combat" ? { type: "SubmitCombat" as const, side: p.side, assaults: [], barrages: [] }
        : p.kind === "patrol" ? { type: "SubmitPatrols" as const, side: p.side, patrols: [] }
        : { type: "EndPhase" as const, side: p.side };
      const r = apply(c, s, cmd);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    expect(s.pending.kind).toBe("gameOver");
    expect(s.clock).toMatchObject({ turn: 1, stage: 1 });
  });
});

describe("other ways to win", () => {
  const vp = (over: Partial<VictoryPoints>): VictoryPoints => ({
    locations: [
      { name: "Pass", hexes: ["C0305", "C0306"], all: true, points: { axis: 1, commonwealth: 1 } },
      { name: "Town", hexes: ["C0505"], points: { axis: 6, commonwealth: 4 } },
    ],
    margin: [{ atLeast: 1, name: "Small" }, { atLeast: 6, name: "Large" }],
    ...over,
  });

  it("grades the difference between the totals, and wants every hex of a place that says so (62.8)", () => {
    const c = content([infantry("a1", "axis", "C0305"), infantry("a2", "axis", "C0505")], { victoryPoints: vp({}) });
    const { state } = createGame(c, 1);
    expect(victoryPointTotals(c, state, c.scenario.victoryPoints!)).toEqual({ axis: 6, commonwealth: 0 });
    expect(victoryResult(c, state)).toEqual({ winner: "axis", level: "Large (6 to 0)" });
    const both = content([infantry("a1", "axis", "C0305"), infantry("a3", "axis", "C0306")], { victoryPoints: vp({}) });
    expect(victoryResult(both, createGame(both, 1).state).level).toBe("Small (1 to 0)");
  });

  it("can give equal totals to one side (63.92)", () => {
    const c = content([infantry("a1", "axis", "C0202")], { victoryPoints: vp({ tie: { side: "commonwealth", name: "Held" } }) });
    expect(victoryResult(c, createGame(c, 1).state)).toEqual({ winner: "commonwealth", level: "Held (0 to 0)" });
  });

  it("asks for enough stacking points in one hex, and compares TOE on the map (63.91)", () => {
    const victory: GameContent["scenario"]["victory"] = [
      { side: "axis", name: "In the city", all: [{ kind: "occupy", hexes: ["C0808", "C0809"], stacking: 2 }] },
      { side: "axis", name: "More men", all: [{ kind: "moreToe", sections: ["C"], enemySections: ["C"], except: ["c2"] }] },
    ];
    const level = (...units: UnitSetup[]) => {
      const c = content(units, { victory });
      return victoryResult(c, createGame(c, 1).state).level;
    };
    expect(level(infantry("a1", "axis", "C0808", 1), infantry("a2", "axis", "C0808", 1), infantry("c1", "commonwealth", "C0909", 6))).toBe("In the city");
    expect(level(infantry("a1", "axis", "C0808", 1), infantry("a2", "axis", "C0809", 1), infantry("c1", "commonwealth", "C0909", 6))).toBe("Draw");
    expect(level(infantry("a1", "axis", "C0202", 4), infantry("c1", "commonwealth", "C0909", 3), infantry("c2", "commonwealth", "C0909", 6))).toBe("More men");
  });
});
