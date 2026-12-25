import { describe, expect, it } from "vitest";
import type { AirSetup, ConvoySetup, DumpSetup, GameContent, GameState, UnitSetup, VictoryPoints } from "../src/index.js";
import { apply, createGame, fleetHexes, reachableHexes, tracesToBase, victoryResult, zocMap } from "../src/index.js";
import { begin } from "../src/draft.js";
import { sandstormOnBases } from "../src/air.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const full = { ammo: 500, fuel: 500, stores: 500, water: 500 };

function content(units: UnitSetup[], squadrons: AirSetup["squadrons"], dumps: DumpSetup[] = [], convoys: ConvoySetup[] = []): GameContent {
  const c = testContent(units);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined, breakdown: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: dumps.length > 0 ? dumps : [{ side: "axis", hex: "C0101", ...full }, { side: "commonwealth", hex: "C1010", ...full }], convoys },
      air: { facilities: [{ hex: "C0101", kind: "airfield" }, { hex: "C1010", kind: "airfield" }], squadrons },
    },
  };
}

const bombers: AirSetup["squadrons"][number] = { id: "ax-b", side: "axis", nation: "italian", hex: "C0101", planes: [{ type: "demo-bomber", count: 8, ready: 7 }] };

describe("the Air Game by the book", () => {
  it("keeps planes on the ground while an enemy combat unit stands next to their base (39.11)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0102")], [bombers]);
    const s = ok(apply(c, createGame(c, 1, { logistics: true, air: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    expect(s.pending.kind).not.toBe("airMissions");
  });

  it("puts a share of the ready planes out of order when a sandstorm blows over their base (38.37)", () => {
    const c = content([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [bombers]);
    const s = { ...createGame(c, 1, { logistics: true, air: true }).state, weather: { kind: "sandstorm", sections: ["C"] } } as unknown as GameState;
    const d = begin(c, s);
    sandstormOnBases(d);
    // A quarter of seven in the demo rules, rounded up.
    expect(d.s.air!.squadrons[0]!.planes[0]).toMatchObject({ ready: 5, unready: 3 });
    expect(d.events).toEqual([{ type: "PlanesInSandstorm", side: "axis", hex: "C0101", planes: 2 }]);
  });
});

describe("supply by the book", () => {
  it("gives a unit without any ammunition no zone of control, and keeps it out of the enemy's (50.12)", () => {
    const c = content([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C0808")], [], [{ side: "axis", hex: "C0505", fuel: 100, water: 100 }]);
    const s = ok(apply(c, createGame(c, 1, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    expect(zocMap(c, s, "axis").size).toBeGreaterThan(0);
    const enemy = [...zocMap(c, s, "commonwealth").keys()];
    expect(enemy.some((h) => reachableHexes(c, s, "a1").cost.has(h))).toBe(true);
    const a1 = s.units["a1"]!;
    const empty = { ...s, units: { ...s.units, a1: { ...a1, log: { ...a1.log!, ammo: 0 } } } };
    expect(zocMap(c, empty, "axis").size).toBe(0);
    expect(enemy.some((h) => reachableHexes(c, empty, "a1").cost.has(h))).toBe(false);
  });

  it("does not let convoys hand a load on from one to the next in one Stage (53.25)", () => {
    const c = content([infantry("a1", "axis", "C0105"), infantry("c1", "commonwealth", "C1010")], [], [{ side: "axis", hex: "C0101", ...full }], [
      { side: "axis", hex: "C0101", trucks: { light: 0, medium: 5, heavy: 0 } },
      { side: "axis", hex: "C0103", trucks: { light: 0, medium: 5, heavy: 0 } },
    ]);
    let s = ok(apply(c, createGame(c, 5, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
    if (s.pending.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: "axis" }));
    const [first, second] = s.logistics!.convoys;
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [
      { convoyId: first!.id, load: { ammo: 6 }, to: "C0103", unload: "all" },
      { convoyId: second!.id, load: { ammo: 6 } },
    ] }));
    expect(s.logistics!.dumps.find((x) => x.hex === "C0103")!.ammo).toBe(6);
    expect(s.logistics!.convoys.find((x) => x.id === second!.id)!.cargo.ammo).toBe(0);
  });
});

describe("the fleet and victory by the book", () => {
  it("sends ships no farther west than their range (30.15)", () => {
    const base = testContent([infantry("a1", "axis", "C0505")], { terrainAt: (id) => (id.slice(1, 3) === "10" ? "sea" : "clear") });
    const c: GameContent = { ...base, rules: { ...base.rules, fleet: { ...base.rules.fleet!, west: { section: "C", column: 5 } } } };
    expect(fleetHexes(c)).toContain("C0905");
    expect(fleetHexes(c)).not.toContain("C0904");
    expect(fleetHexes(base)).toContain("C0904");
  });

  it("counts a place only within reach of a dump that is itself in supply, where the scenario sets a limit (60.82, 64.71)", () => {
    const units = [infantry("a1", "axis", "C0305"), infantry("c1", "commonwealth", "C1010")];
    const base = testContent(units);
    const far = { ...base, scenario: { ...base.scenario, supplyBases: { axis: ["C0301"], commonwealth: ["C1010"] }, supply: [] } } as GameContent;
    const s = createGame(far, 1).state;
    expect(tracesToBase(far, s, "axis", "C0305")).toBe(true);
    expect(tracesToBase(far, s, "axis", "C0305", 1)).toBe(false);
    expect(tracesToBase(far, s, "axis", "C0305", 100)).toBe(true);
    const near = { ...far, scenario: { ...far.scenario, supply: [{ side: "axis", hex: "C0305", ammo: 5, fuel: 5 }] } } as GameContent;
    expect(tracesToBase(near, createGame(near, 1).state, "axis", "C0305", 1)).toBe(true);
    const vp: VictoryPoints = { supplyLine: 1, locations: [{ name: "North", hexes: ["C0305"], points: { axis: 10, commonwealth: 0 } }] };
    const result = (c: GameContent) => {
      const v = { ...c, scenario: { ...c.scenario, victory: [], victoryPoints: vp } } as GameContent;
      return victoryResult(v, createGame(v, 1).state).winner;
    };
    expect(result(far)).toBe(null);
    expect(result(near)).toBe("axis");
  });

  it("asks for a combat unit in the place where the scenario says so (60.81)", () => {
    const base = testContent([infantry("a1", "axis", "C0305"), infantry("c1", "commonwealth", "C1010")]);
    const result = (hex: string, occupied: boolean) => {
      const c = { ...base, scenario: { ...base.scenario, control: { C0305: "axis", C0307: "axis" }, victoryPoints: undefined, victory: [{ side: "axis", name: "Win", all: [{ kind: "hold", hexes: [hex], occupied }] }] } } as GameContent;
      return victoryResult(c, createGame(c, 1).state).winner;
    };
    expect(result("C0307", false)).toBe("axis");
    expect(result("C0307", true)).toBe(null);
    expect(result("C0305", true)).toBe("axis");
  });
});
