import { describe, expect, it } from "vitest";
import type { ConvoySetup, DumpSetup, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, convoyCpa, createGame, loadFraction, room, viewFor } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function logisticsContent(units: UnitSetup[], dumps: DumpSetup[], convoys: ConvoySetup[], extra: Partial<GameContent["rules"]> = {}): GameContent {
  const c = testContent(units);
  return {
    ...c,
    rules: { ...c.rules, weather: undefined, breakdown: undefined, ...extra },
    scenario: { ...c.scenario, lastTurn: 3, logistics: { dumps, convoys } },
  };
}

/** Run the Axis phase out to its Truck Convoy Movement Phase. */
function toConvoys(content: GameContent): GameState {
  const { state } = createGame(content, 5, { logistics: true });
  let s = ok(apply(content, state, { type: "ChooseOrder", side: "axis", goFirst: true }));
  // With no Axis units to move the phase runs straight on to the convoys.
  if (s.pending.kind === "movement") s = ok(apply(content, s, { type: "EndPhase", side: "axis" }));
  expect(s.pending.kind).toBe("convoys");
  return s;
}

const base: DumpSetup = { side: "axis", hex: "C0101", ammo: 300, fuel: 2000, stores: 500, water: 500 };
const enemy = infantry("c1", "commonwealth", "C1010");

describe("truck convoys", () => {
  it("fill up with water at a bir: 1 CP and a roll, no more than the trucks carry, and none from a dry or poisoned well (52.13-52.16, 52.45)", () => {
    const plain = logisticsContent([enemy], [], [{ side: "axis", hex: "C0303", trucks: { light: 0, medium: 5, heavy: 0 } }]);
    const c: GameContent = { ...plain, map: { ...plain.map, wells: { C0303: "bir" } } };
    const s = toConvoys(c);
    const id = s.logistics!.convoys[0]!.id;
    const r = apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] });
    const after = ok(r);
    const cv = after.logistics!.convoys[0]!;
    const drawn = r.ok ? r.events.filter((x) => x.type === "WellDrawn") : [];
    expect(drawn).toHaveLength(1);
    const e = drawn[0]! as unknown as { water: number; dice: { dice: number[] }[] };
    const roll = e.dice[0]!.dice[0]!;
    expect(e.water).toBe(c.rules.logistics!.water.bir[roll - 1]);
    expect(cv.cargo.water).toBe(Math.min(e.water, room(c, cv.trucks, { ammo: 0, fuel: 0, stores: 0, water: 0 }, "water")));
    expect(cv.cpSpent).toBe(c.rules.logistics!.water.drawCp);
    // Without the order, or at a dry or poisoned well, it gets nothing.
    expect(ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id }] })).logistics!.convoys[0]!.cargo.water).toBe(0);
    const dry: GameState = { ...s, logistics: { ...s.logistics!, depleted: ["C0303"] } };
    expect(ok(apply(c, dry, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] })).logistics!.convoys[0]!.cargo.water).toBe(0);
    const poisoned: GameState = { ...s, logistics: { ...s.logistics!, poisoned: [{ side: "commonwealth", hex: "C0303", revealed: false }] } };
    const t = apply(c, poisoned, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] });
    expect(ok(t).logistics!.convoys[0]!.cargo.water).toBe(0);
    expect(t.ok && t.events.some((x) => x.type === "WellPoisoned")).toBe(true);
    // A hex with no well gives nothing either.
    const none = ok(apply(plain, toConvoys(plain), { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] }));
    expect(none.logistics!.convoys[0]!.cargo.water).toBe(0);
  });

  it("keep a well the enemy drew dry hidden until they try it, paying the CP, after which both sides know (52.14)", () => {
    const plain = logisticsContent([enemy], [], [{ side: "axis", hex: "C0303", trucks: { light: 0, medium: 5, heavy: 0 } }]);
    const c: GameContent = { ...plain, map: { ...plain.map, wells: { C0303: "bir" } } };
    const s0 = toConvoys(c);
    const s: GameState = { ...s0, logistics: { ...s0.logistics!, depleted: ["C0303"], depletedBy: [{ hex: "C0303", side: "commonwealth", revealed: false }] } };
    expect(viewFor(s, "axis", c).state.logistics!.depleted).toEqual([]);
    expect(viewFor(s, "commonwealth", c).state.logistics!.depleted).toEqual(["C0303"]);
    const id = s.logistics!.convoys[0]!.id;
    const r = apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] });
    const after = ok(r);
    expect(after.logistics!.convoys[0]!.cargo.water).toBe(0);
    expect(after.logistics!.convoys[0]!.cpSpent).toBe(c.rules.logistics!.water.drawCp);
    expect(r.ok && r.events.filter((x) => x.type === "WellDepleted")).toEqual([{ type: "WellDepleted", hex: "C0303", side: "axis", found: true }]);
    expect(viewFor(after, "axis", c).state.logistics!.depleted).toEqual(["C0303"]);
    // Known now, it costs nothing to pass over; the side that drew it dry never paid to find out either.
    const known: GameState = { ...s, logistics: { ...s.logistics!, depletedBy: after.logistics!.depletedBy } };
    const again = ok(apply(c, known, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, drawWell: true }] }));
    expect(again.logistics!.convoys[0]!.cpSpent).toBe(0);
  });

  it("load at a dump, drive, and unload into a new dump where they stop (53, 54.11)", () => {
    const c = logisticsContent([infantry("a1", "axis", "C0105"), enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 5, heavy: 0 } }]);
    let s = toConvoys(c);
    const cv = s.logistics!.convoys[0]!;
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: cv.id, load: { ammo: 6, fuel: 200 }, to: "C0105", unload: "all" }] }));
    const after = s.logistics!.convoys[0]!;
    expect(after.hex).toBe("C0105");
    // Loading and unloading cost 2 CP each; the rest is the drive.
    expect(after.cpSpent).toBeGreaterThan(4);
    const dump = s.logistics!.dumps.find((x) => x.hex === "C0105")!;
    expect(dump.ammo).toBe(6);
    // The trucks burnt some of the fuel they carried (49.18).
    expect(dump.fuel).toBeLessThan(200);
    expect(dump.fuel).toBeGreaterThan(150);
  });

  it("pay for enemy minefields on their way and may lose a truck there (26.21, 26.25)", () => {
    const plain = logisticsContent([enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 5, heavy: 0 } }]);
    const c = { ...plain, rules: { ...plain.rules, construction: { ...plain.rules.construction!, mineLossRolls: [1, 2, 3, 4, 5, 6] } } };
    const s = toConvoys(c);
    const id = s.logistics!.convoys[0]!.id;
    const free = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, to: "C0102" }] })).logistics!.convoys[0]!;
    const mined: GameState = { ...s, minefields: [{ id: "m1", side: "commonwealth", hex: "C0102", dummy: false, revealed: false }] };
    // A whole CPA for the minefield is more than it has once the hex is paid for as well.
    expect(ok(apply(c, mined, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, to: "C0102" }] })).logistics!.convoys[0]!.hex).toBe("C0101");
    const cheap = { ...c, rules: { ...c.rules, construction: { ...c.rules.construction, minefieldCost: { ...c.rules.construction.minefieldCost, enemy: { ...c.rules.construction.minefieldCost.enemy, vehicle: 9 } } } } };
    const after = ok(apply(cheap, mined, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, to: "C0102" }] }));
    expect(after.logistics!.convoys[0]).toMatchObject({ hex: "C0102", cpSpent: free.cpSpent + 9, trucks: { medium: 4 } });
    expect(after.minefields[0]!.revealed).toBe(true);
  });

  it("leave behind what no longer fits when a mine takes a truck", () => {
    const plain = logisticsContent([enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 2, heavy: 0 } }]);
    const construction = { ...plain.rules.construction!, mineLossRolls: [1, 2, 3, 4, 5, 6], minefieldCost: { ...plain.rules.construction!.minefieldCost, enemy: { ...plain.rules.construction!.minefieldCost.enemy, vehicle: 9 } } };
    const c = { ...plain, rules: { ...plain.rules, construction } };
    const s = { ...toConvoys(c), minefields: [{ id: "m1", side: "commonwealth" as const, hex: "C0102", dummy: false, revealed: false }] };
    const id = s.logistics!.convoys[0]!.id;
    const after = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: id, load: { stores: 24 }, to: "C0102" }] }));
    const cv = after.logistics!.convoys[0]!;
    expect(cv).toMatchObject({ hex: "C0102", trucks: { medium: 1 } });
    expect(loadFraction(c, cv.trucks, cv.cargo)).toBeLessThanOrEqual(1);
    const left = after.logistics!.dumps.find((x) => x.hex === "C0102")!;
    expect(cv.cargo.stores + left.stores).toBeCloseTo(24, 1);
  });

  it("carry no more than their trucks hold", () => {
    const c = logisticsContent([enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 2, heavy: 0 } }]);
    let s = toConvoys(c);
    const cv = s.logistics!.convoys[0]!;
    // Two medium Truck Points carry 6 ammunition points in the demo numbers.
    expect(room(c, cv.trucks, cv.cargo, "ammo")).toBe(6);
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: cv.id, load: { ammo: 50 } }] }));
    expect(s.logistics!.convoys[0]!.cargo.ammo).toBe(6);
  });

  it("never go past their extended CPA", () => {
    const c = logisticsContent([enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 2, heavy: 0 } }]);
    let s = toConvoys(c);
    const cv = s.logistics!.convoys[0]!;
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: cv.id, load: { fuel: 100 }, to: "C1001" }] }));
    expect(s.logistics!.convoys[0]!.cpSpent).toBeLessThanOrEqual(convoyCpa(c, cv));
    expect(s.logistics!.convoys[0]!.hex).not.toBe("C0101");
  });

  it("can split off part of their trucks as a convoy of its own", () => {
    const c = logisticsContent([enemy], [base], [{ side: "axis", hex: "C0101", trucks: { light: 2, medium: 6, heavy: 0 } }]);
    let s = toConvoys(c);
    const cv = s.logistics!.convoys[0]!;
    s = ok(apply(c, s, { type: "MoveConvoys", side: "axis", orders: [{ convoyId: cv.id, trucks: { light: 0, medium: 3, heavy: 0 }, to: "C0103" }] }));
    expect(s.logistics!.convoys).toHaveLength(2);
    expect(s.logistics!.convoys.find((x) => x.id === cv.id)!.trucks).toEqual({ light: 2, medium: 3, heavy: 0 });
    expect(s.logistics!.convoys.find((x) => x.id !== cv.id)!.hex).toBe("C0103");
  });

  it("are taken by an enemy combat unit that drives in where no friendly troops stand", () => {
    const c = logisticsContent([tanks("c1", "commonwealth", "C0505", 4)], [{ side: "commonwealth", hex: "C0505", fuel: 500, water: 500, stores: 500 }], [{ side: "axis", hex: "C0503", trucks: { light: 0, medium: 3, heavy: 0 } }]);
    const { state } = createGame(c, 5, { logistics: true });
    // The Commonwealth moves first.
    let s = ok(apply(c, state, { type: "ChooseOrder", side: "axis", goFirst: false }));
    s = ok(apply(c, s, { type: "MoveUnit", side: "commonwealth", unitId: "c1", to: "C0503" }));
    expect(s.logistics!.convoys[0]!.side).toBe("commonwealth");
  });

  it("lose Truck Points to enemy aircraft under abstract air rules, in proportion (58.42)", () => {
    const c = logisticsContent(
      [{ ...infantry("a1", "axis", "C0105"), trucks: { light: 0, medium: 10, heavy: 0 } }, enemy],
      [base],
      [{ side: "axis", hex: "C0101", trucks: { light: 0, medium: 30, heavy: 0 } }],
      { logistics: { ...testContent([]).rules.logistics!, abstractAir: { axisPortFuelLoss: 0.75, truckLosses: [{ turn: 2, commonwealth: 0, axis: 10 }] } } },
    );
    let state = createGame(c, 5, { logistics: true }).state;
    const events = [];
    // Pass everything to the start of Game-Turn 2.
    for (let guard = 0; guard < 200 && state.clock.turn < 2; guard++) {
      const p = state.pending;
      const cmd =
        p.kind === "initiative"
          ? { type: "ChooseOrder" as const, side: p.side, goFirst: true }
          : p.kind === "movement"
            ? { type: "EndPhase" as const, side: p.side }
            : p.kind === "combat"
              ? { type: "SubmitCombat" as const, side: p.side, assaults: [], barrages: [] }
              : p.kind === "convoys"
                ? { type: "MoveConvoys" as const, side: p.side, orders: [] }
                : p.kind === "patrol"
                  ? { type: "SubmitPatrols" as const, side: p.side, patrols: [] }
                  : null;
      if (!cmd) throw new Error(`Unexpected ${p.kind}`);
      const r = apply(c, state, cmd);
      if (!r.ok) throw new Error(r.error);
      state = r.state;
      events.push(...r.events);
    }
    expect(events.some((e) => e.type === "TrucksLost" && e.side === "axis" && e.trucks === 4)).toBe(true);
    expect(state.logistics!.convoys[0]!.trucks.medium).toBe(27);
    expect(state.units["a1"]!.trucks.medium).toBe(9);
  });
});
