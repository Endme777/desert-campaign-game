import { describe, expect, it } from "vitest";
import type { DumpSetup, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, dummyDumpError, dumpError, realDumpAt } from "../src/index.js";
import { infantry, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const base: DumpSetup = { side: "axis", hex: "C0101", ammo: 300, fuel: 2000, stores: 500, water: 500 };

/** A game in which supplies need a dump to lie in. */
function content(units: UnitSetup[], dumps: DumpSetup[]): GameContent {
  const c = testContent(units);
  return {
    ...c,
    rules: {
      ...c.rules,
      weather: undefined,
      breakdown: undefined,
      construction: { ...c.rules.construction!, dump: { cp: 3, stores: 20 } },
      logistics: { ...c.rules.logistics!, dumpCapacity: { ...c.rules.logistics!.dumpCapacity, none: { ammo: 5, fuel: 0, stores: 5, water: 0 } } },
    },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps, convoys: [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 5, heavy: 0 } }] } },
  };
}
function start(c: GameContent): GameState {
  return ok(apply(c, createGame(c, 5, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

describe("building dumps (24.9)", () => {
  it("without a dump trucks leave only a little, and keep the rest for the troops there", () => {
    const c = content([infantry("a1", "axis", "C0105"), infantry("c1", "commonwealth", "C1010")], [base]);
    let s = ok(apply(c, start(c), { type: "EndPhase", side: "axis" }));
    expect(s.pending.kind).toBe("convoys");
    const id = s.logistics!.convoys[0]!.id;
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, load: { ammo: 8, fuel: 100 }, to: "C0105", unload: "all" }] }));
    const lying = s.logistics!.dumps.find((x) => x.hex === "C0105")!;
    expect(lying).toMatchObject({ loose: true, ammo: 5, fuel: 0 });
    const cv = s.logistics!.convoys[0]!;
    expect(cv.cargo.ammo).toBe(3);
    expect(cv.forTroops?.ammo).toBe(3);
    // Nobody may build on what is not there: 20 stores are needed.
    expect(dumpError(c, { ...s, pending: { kind: "movement", side: "axis", movableUnits: ["a1"] } } as GameState, "axis", "a1")).toMatch(/20 stores/);
  });

  it("an air facility is a dump by itself, for trucks of either side (36.17, 59.52)", () => {
    const c = content([infantry("a1", "axis", "C0105"), infantry("c1", "commonwealth", "C1010")], [base]);
    const s0 = ok(apply(c, start(c), { type: "EndPhase", side: "axis" }));
    const s = { ...s0, air: { facilities: [{ hex: "C0105", kind: "airfield", level: 3 }], squadrons: [], missions: [] } } as unknown as GameState;
    expect(realDumpAt(c, s0, "axis", "C0105")).toBe(false);
    expect(realDumpAt(c, s, "axis", "C0105")).toBe(true);
    expect(realDumpAt(c, s, "commonwealth", "C0105")).toBe(true);
    const after = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: s.logistics!.convoys[0]!.id, load: { ammo: 8, fuel: 100 }, to: "C0105", unload: "all" }] }));
    const dump = after.logistics!.dumps.find((x) => x.hex === "C0105")!;
    expect(dump.loose).toBeUndefined();
    expect(dump.ammo).toBe(8);
    expect(dump.fuel, "all but what the trucks burned").toBeGreaterThan(50);
  });

  it("a unit builds one for its CP and stores, and not where there is one", () => {
    const c = content([infantry("a1", "axis", "C0105"), infantry("a2", "axis", "C0101"), infantry("c1", "commonwealth", "C1010")], [base]);
    const s0 = start(c);
    const s = { ...s0, units: { ...s0.units, a1: { ...s0.units["a1"]!, trucks: { light: 0, medium: 9, heavy: 0 }, log: { ...s0.units["a1"]!.log!, cargo: { ammo: 0, fuel: 0, stores: 25, water: 0 } } } } };
    expect(apply(c, s, { type: "BuildDump", side: "axis", unitId: "a2" }).ok).toBe(false);
    const after = ok(apply(c, s, { type: "BuildDump", side: "axis", unitId: "a1" }));
    expect(after.units["a1"]!.cpSpent).toBe(s.units["a1"]!.cpSpent + 3);
    const dump = after.logistics!.dumps.find((x) => x.hex === "C0105")!;
    expect(dump.loose).toBeUndefined();
    expect(after.units["a1"]!.log!.cargo.stores + dump.stores).toBe(5);
    expect(apply(c, after, { type: "BuildDump", side: "axis", unitId: "a1" }).ok).toBe(false);
  });

  it("allows one dummy for every two real dumps (24.17)", () => {
    const units = [infantry("a1", "axis", "C0105"), infantry("c1", "commonwealth", "C1010")];
    const one = content(units, [base]);
    expect(dummyDumpError(one, start(one), "axis", "a1")).toMatch(/24.17/);
    const two = content(units, [base, { ...base, hex: "C0103" }]);
    const s = start(two);
    expect(dummyDumpError(two, s, "axis", "a1")).toBeNull();
  });
});
