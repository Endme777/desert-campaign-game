import { describe, expect, it } from "vitest";
import type { DumpSetup, GameContent, GameState, Side, UnitSetup } from "../src/index.js";
import { apply, createGame, fuelCapacity, fuelFor, fuelRate, unitCpRemaining, viewFor } from "../src/index.js";
import { distributeSupplies, room } from "../src/logistics.js";
import { begin } from "../src/draft.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** Test content played with the Logistics Game, without weather so water needs stay put. */
function logisticsContent(units: UnitSetup[], dumps: DumpSetup[]): GameContent {
  const c = testContent(units);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps, convoys: [] } },
  };
}

function start(content: GameContent): GameState {
  const { state } = createGame(content, 3, { logistics: true });
  return ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

/** Pass every decision until the clock reaches this Game-Turn and Stage, then choose the order. */
function passTo(content: GameContent, state: GameState, turn: number, stage: number): GameState {
  let s = state;
  for (let guard = 0; guard < 200 && (s.clock.turn < turn || s.clock.stage < stage || s.pending.kind !== "initiative"); guard++) {
    const p = s.pending;
    if (p.kind === "gameOver") break;
    if (p.kind === "initiative") s = ok(apply(content, s, { type: "ChooseOrder", side: p.side, goFirst: true }));
    else if (p.kind === "movement") s = ok(apply(content, s, { type: "EndPhase", side: p.side }));
    else if (p.kind === "combat") s = ok(apply(content, s, { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }));
    else if (p.kind === "patrol") s = ok(apply(content, s, { type: "SubmitPatrols", side: p.side, patrols: [] }));
    else if (p.kind === "convoys") s = ok(apply(content, s, { type: "MoveConvoys", side: p.side, orders: [] }));
    else if (p.kind === "reserveRelease") s = ok(apply(content, s, { type: "ReleaseReserves", side: p.side, units: [] }));
    else throw new Error(`Unexpected decision ${p.kind}`);
  }
  return ok(apply(content, s, { type: "ChooseOrder", side: (s.pending as { side: Side }).side, goFirst: true }));
}

const fullDump = (side: "axis" | "commonwealth", hex: string): DumpSetup => ({ side, hex, ammo: 500, fuel: 500, stores: 500, water: 500 });

describe("the Logistics Game", () => {
  it("burns fuel for each block of CP moved, a part block counting whole (49.13)", () => {
    const c = logisticsContent([], []);
    // The demo block is 4 CP.
    expect(fuelFor(c, 2, 0, 2)).toBe(2);
    expect(fuelFor(c, 2, 0, 4)).toBe(2);
    expect(fuelFor(c, 2, 0, 5)).toBe(4);
    expect(fuelFor(c, 2, 4, 6)).toBe(2);
  });

  it("takes the replacement points of a hex along when its troops give up without ammunition (17.52, 50.12)", () => {
    const c = logisticsContent([infantry("a1", "axis", "C0505"), infantry("a2", "axis", "C0101"), infantry("c1", "commonwealth", "C0506"), infantry("c2", "commonwealth", "C1010")], []);
    const s = start(c);
    const log = (id: string, ammo: number) => ({ ...s.units[id]!, log: { ...s.units[id]!.log!, ammo } });
    const points = { side: "axis" as const, type: "rifles", toe: 2, unitId: null, trainingLeft: 0 };
    const over = ok(apply(c, { ...s, units: { ...s.units, a1: log("a1", 0), a2: log("a2", 50), c1: log("c1", 50), c2: log("c2", 50) }, replacements: [{ ...points, id: "r1", hex: "C0505" }, { ...points, id: "r2", hex: "C0101" }] }, { type: "EndMovement", side: "axis", fight: true }));
    expect(over.units["a1"]).toBeUndefined();
    expect(over.replacements.map((r) => r.id)).toEqual(["r2"]);
  });

  it("starts units with full tanks and pays for movement from the start hex before the tanks (49.14, 49.16)", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")], [fullDump("axis", "C0505")]);
    let state = start(c);
    const a1 = state.units["a1"]!;
    expect(a1.log!.fuel).toBe(fuelCapacity(c, a1));
    const tank = a1.log!.fuel;
    state = ok(apply(c, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0503" }));
    // The dump paid; the tanks are as full as before.
    expect(state.units["a1"]!.log!.fuel).toBe(tank);
    expect(state.logistics!.dumps[0]!.fuel).toBeLessThan(500);
  });

  it("stops a unit that has no fuel in its hex or its tanks", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")], [{ side: "axis", hex: "C0505", water: 100, stores: 100 }]);
    let state = start(c);
    // Empty the tanks by hand.
    state = { ...state, units: { ...state.units, a1: { ...state.units["a1"]!, log: { ...state.units["a1"]!.log!, fuel: 0 } } } };
    expect(unitCpRemaining(c, state, "a1")).toBe(0);
    expect(apply(c, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0504" }).ok).toBe(false);
  });

  it("will not move vehicles without water (52.51)", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")], [{ side: "axis", hex: "C0505", fuel: 100, stores: 100 }]);
    // Past the scenario's first Stage, which counts as watered.
    const state = passTo(c, start(c), 1, 2);
    expect(unitCpRemaining(c, state, "a1")).toBe(0);
    const r = apply(c, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0504" });
    expect(r.ok).toBe(false);
    expect(fuelRate(c, state.units["a1"]!)).toBe(8);
  });

  it("feeds units at the start of each later Game-Turn, on half rations when short, and hungry units lose cohesion (51)", () => {
    const c = logisticsContent(
      [infantry("fed", "axis", "C0101"), infantry("half", "axis", "C0303"), infantry("none", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")],
      [
        { side: "axis", hex: "C0101", stores: 100, water: 500 },
        { side: "axis", hex: "C0303", stores: 10, water: 500 },
        { side: "axis", hex: "C0505", water: 500 },
        fullDump("commonwealth", "C1010"),
      ],
    );
    const first = createGame(c, 3, { logistics: true }).state;
    // The scenario's set-up counts as fed for the first Game-Turn.
    expect(first.logistics!.dumps[0]!.stores).toBe(100);
    const state = passTo(c, first, 2, 1);
    // Six rifle points eat 3 each: 18.
    expect(state.logistics!.dumps[0]!.stores).toBe(100 - 18);
    expect(state.units["fed"]!.log!.hungryTurns).toBe(0);
    expect(state.units["half"]!.log!.halfRations).toBe(true);
    expect(state.units["none"]!.log!.hungryTurns).toBe(1);
    expect(state.units["none"]!.cohesion).toBe(-1);
  });

  it("holds infantry without water to its CPA, and costs it TOE after the first dry Stage (52.52, 52.53)", () => {
    const c = logisticsContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")], [{ side: "axis", hex: "C0505", stores: 500 }, fullDump("commonwealth", "C1010")]);
    let state = start(c);
    // The first Stage counts as watered.
    expect(state.units["a1"]!.log!.dryStages).toBe(0);
    state = passTo(c, state, 1, 2);
    expect(state.units["a1"]!.log!.dryStages).toBe(1);
    // Foot units could otherwise go past their CPA.
    expect(unitCpRemaining(c, state, "a1")).toBe(10);
    // A second dry Stage costs a TOE point.
    state = passTo(c, state, 1, 3);
    expect(state.units["a1"]!.log!.dryStages).toBe(2);
    expect(state.units["a1"]!.elements[0]!.toe).toBe(5);
  });

  it("spends a unit's own ammunition first, then what is in the hex (50.0)", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C0506")], [{ side: "axis", hex: "C0505", ammo: 100, water: 100, stores: 100 }, fullDump("commonwealth", "C0506")]);
    let state = start(c);
    const carried = state.units["a1"]!.log!.ammo;
    expect(carried).toBeGreaterThan(0);
    state = ok(apply(c, state, { type: "EndMovement", side: "axis" }));
    state = ok(apply(c, state, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"] }], barrages: [] }));
    if (state.pending.kind === "retreatBeforeAssault") state = ok(apply(c, state, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }));
    // Four tank points with no armor to fight close-assault at 2 each: 8, from their own load.
    expect(state.units["a1"]!.log!.ammo).toBe(carried - 8);
    expect(state.logistics!.dumps[0]!.ammo).toBe(100);
  });

  it("loads nothing more on lorries that are all needed for the troops, and leaves the dump whole", () => {
    const none = { light: 0, medium: 0, heavy: 0 };
    const aboard = { ammo: 12, fuel: 0, stores: 0, water: 0 };
    const c = logisticsContent([{ ...infantry("a1", "axis", "C0505", 6), trucks: { ...none, medium: 2 } }, infantry("c1", "commonwealth", "C1010")], [{ side: "axis", hex: "C0505", ammo: 100, fuel: 0, stores: 0, water: 0 }]);
    expect(room(c, none, aboard, "ammo")).toBe(0);
    const s = start(c);
    const a1 = s.units["a1"]!;
    const d = begin(c, { ...s, units: { ...s.units, a1: { ...a1, trucks: none, log: { ...a1.log!, cargo: aboard } } } });
    distributeSupplies(d);
    expect(d.s.units["a1"]!.log!.cargo).toEqual(aboard);
    expect(Number.isFinite(d.s.logistics!.dumps[0]!.ammo)).toBe(true);
  });

  it("captures enemy dumps: a share of the ammunition and stores, all the fuel and water (50.16, 51.16)", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")], [fullDump("axis", "C0505"), { side: "commonwealth", hex: "C0503", ammo: 100, fuel: 60, stores: 41, water: 30 }]);
    let state = start(c);
    const before = state.logistics!.dumps.find((x) => x.hex === "C0503")!;
    state = ok(apply(c, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0503" }));
    const taken = state.logistics!.dumps.find((x) => x.hex === "C0503")!;
    expect(taken.side).toBe("axis");
    expect(taken.ammo).toBe(25);
    expect(taken.stores).toBe(20);
    expect(taken.fuel).toBe(before.fuel);
    expect(taken.water).toBe(before.water);
  });

  it("rounds captured ammunition up, but never above what there was (50.16)", () => {
    const c = logisticsContent([tanks("a1", "axis", "C0505", 4), infantry("c1", "commonwealth", "C1010")], [fullDump("axis", "C0505"), { side: "commonwealth", hex: "C0503", ammo: 0.2, fuel: 5 }]);
    let state = start(c);
    const convoy = { id: "cvx", side: "commonwealth" as const, hex: "C0503", trucks: { light: 0, medium: 1, heavy: 0 }, cargo: { ammo: 0.28, fuel: 0, stores: 0, water: 0 }, cpSpent: 0 };
    state = { ...state, logistics: { ...state.logistics!, convoys: [...state.logistics!.convoys, convoy] } };
    state = ok(apply(c, state, { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0503" }));
    expect(state.logistics!.dumps.find((x) => x.hex === "C0503")!.ammo).toBe(0.2);
    const taken = state.logistics!.convoys.find((x) => x.id === "cvx")!;
    expect(taken.side).toBe("axis");
    expect(taken.cargo.ammo).toBe(0.28);
  });

  it("hides what enemy dumps hold and what enemy units carry", () => {
    const c = logisticsContent([infantry("a1", "axis", "C0505"), infantry("c1", "commonwealth", "C1010")], [fullDump("axis", "C0505"), fullDump("commonwealth", "C1010")]);
    const state = start(c);
    const seen = viewFor(state, "axis").state;
    expect(seen.units["c1"]!.log).toBeUndefined();
    expect(seen.logistics!.dumps.find((x) => x.side === "commonwealth")!.ammo).toBe(0);
    expect(seen.logistics!.dumps.find((x) => x.side === "axis")!.ammo).toBeGreaterThan(0);
  });

  it("set-up dumps and trucks marked for the Air Game appear only with it, and those marked against it only without it (61.71)", () => {
    const c = logisticsContent([infantry("a1", "axis", "C0303"), infantry("c1", "commonwealth", "C0808")], [
      { side: "axis", hex: "C0303", fuel: 10 },
      { side: "axis", hex: "C0304", fuel: 5, air: true },
    ]);
    const content: GameContent = {
      ...c,
      scenario: {
        ...c.scenario,
        logistics: {
          ...c.scenario.logistics!,
          convoys: [
            { side: "axis", hex: "C0303", trucks: { light: 1, medium: 2, heavy: 0 }, air: true },
            { side: "axis", hex: "C0303", trucks: { light: 1, medium: 1, heavy: 0 }, air: false },
          ],
        },
      },
    };
    const s = createGame(content, 3, { logistics: true }).state;
    expect(s.logistics!.dumps.map((x) => x.hex)).toEqual(["C0303"]);
    expect(s.logistics!.convoys.map((x) => x.trucks.medium)).toEqual([1]);
  });
});
