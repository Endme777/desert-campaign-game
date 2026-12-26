import { describe, expect, it } from "vitest";
import type { DumpSetup, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, createGame, freeWater, leastWellDraw, legalDestinations, limitedWell, vehiclesCanDrink, viewFor, wellAt } from "../src/index.js";
import { infantry, tanks, testContent } from "./fixture.js";

function ok(r: ReturnType<typeof apply>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

const sappers = (id: string, hex: string): UnitSetup => ({ id, name: id, side: "axis", size: "company", hex, morale: 0, elements: [{ type: "sappers", toe: 3 }] });

/** Logistics test content with a major city (and port) at C0101 and a village at C0505. */
function content(units: UnitSetup[], dumps: DumpSetup[], blocked = 0): GameContent {
  const c = testContent([...units, infantry("c1", "commonwealth", "C1010")]);
  return {
    ...c,
    map: {
      ...c.map,
      places: [
        { name: "City", hex: "C0101", kind: "city", majorCity: true, port: true },
        { name: "Village", hex: "C0505", kind: "village" },
      ],
    },
    rules: { ...c.rules, weather: undefined },
    scenario: {
      ...c.scenario,
      lastTurn: 3,
      logistics: { dumps: [...dumps, { side: "commonwealth", hex: "C1010", stores: 500, water: 500 }], convoys: [], ports: [{ hex: "C0101", name: "City", efficiency: 2, tons: 500, blocked }] },
    },
  };
}

function start(c: GameContent, seed = 1): GameState {
  return ok(apply(c, createGame(c, seed, { logistics: true }).state, { type: "ChooseOrder", side: "axis", goFirst: true }));
}

/** Pass the rest of the Stage. */
function endStage(c: GameContent, s: GameState): GameState {
  const stage = s.clock.stage;
  for (let guard = 0; guard < 50 && s.clock.stage === stage; guard++) {
    const p = s.pending;
    if (p.kind === "movement") s = ok(apply(c, s, { type: "EndPhase", side: p.side }));
    else if (p.kind === "combat") s = ok(apply(c, s, { type: "SubmitCombat", side: p.side, assaults: [], barrages: [] }));
    else if (p.kind === "patrol") s = ok(apply(c, s, { type: "SubmitPatrols", side: p.side, patrols: [] }));
    else if (p.kind === "convoys") s = ok(apply(c, s, { type: "MoveConvoys", side: p.side, orders: [] }));
    else break;
  }
  return s;
}

describe("Logistics Game field works", () => {
  it("lay a water pipeline from a major city's well, paid for in stores (52.2)", () => {
    const c = content([sappers("e1", "C0102")], [{ side: "axis", hex: "C0102", stores: 50, water: 20 }]);
    let s = start(c);
    expect(freeWater(c, "axis", "C0102", s)).toBe(false);
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "pipeline", units: ["e1"] }));
    expect(s.logistics!.dumps.find((x) => x.hex === "C0102")!.stores).toBe(42);
    s = endStage(c, s);
    expect(s.logistics!.pipelines).toEqual([{ side: "axis", hex: "C0102" }]);
    expect(freeWater(c, "axis", "C0102", s)).toBe(true);
  });

  it("clear a blocked harbor one level a Stage (55.26)", () => {
    const c = content([sappers("e1", "C0101")], [{ side: "axis", hex: "C0101", ammo: 100, stores: 100 }], 1);
    let s = start(c);
    s = ok(apply(c, s, { type: "StartConstruction", side: "axis", kind: "clearHarbor", units: ["e1"] }));
    s = endStage(c, s);
    expect(s.logistics!.ports!["C0101"]!.blocked).toBe(0);
  });

  it("poison a village well on the right roll, and keep it from the enemy (52.16)", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const c = content([infantry("a1", "axis", "C0505")], [{ side: "axis", hex: "C0505", stores: 50 }]);
      let s = start(c, seed);
      const r = apply(c, s, { type: "PoisonWell", side: "axis", unitId: "a1" });
      s = ok(r);
      const ev = r.ok ? r.events.find((e) => e.type === "WellPoisoned") : undefined;
      if (!ev || ev.type !== "WellPoisoned") throw new Error("no event");
      expect(ev.success).toBe([1, 2].includes(ev.roll!));
      expect((s.logistics!.poisoned ?? []).length).toBe(ev.success ? 1 : 0);
      expect(viewFor(s, "commonwealth").state.logistics!.poisoned ?? []).toEqual([]);
      // One attempt per Stage.
      expect(apply(c, s, { type: "PoisonWell", side: "axis", unitId: "a1" }).ok).toBe(false);
    }
  });

  it("know the wells of hexes that are no places of their own (52.11, 52.3)", () => {
    const base = content([infantry("a1", "axis", "C0303"), infantry("a2", "axis", "C0707"), infantry("a3", "axis", "C0808")], []);
    const c: GameContent = { ...base, map: { ...base.map, wells: { C0303: "bir", C0404: "village", C0707: "oasis" } } };
    expect(["C0303", "C0404", "C0707", "C0505", "C0808"].map((h) => wellAt(c, h))).toEqual(["bir", "town", "unlimited", "town", null]);
    expect(limitedWell(c, "C0303")).toBe(true);
    expect(limitedWell(c, "C0707")).toBe(false);
    expect(leastWellDraw(c, "C0303")).toBe(Math.min(...c.rules.logistics!.water.bir));
    expect(leastWellDraw(c, "C0808")).toBe(0);
    // With no dump in reach, those at a well drink and the one in the open goes thirsty.
    let s = start(c);
    s = endStage(c, s);
    if (s.pending.kind === "initiative") s = ok(apply(c, s, { type: "ChooseOrder", side: s.pending.side, goFirst: true }));
    expect(s.units["a1"]!.log!.dryStages).toBe(0);
    expect(s.units["a2"]!.log!.dryStages).toBe(0);
    expect(s.units["a3"]!.log!.dryStages).toBeGreaterThan(0);
    expect(apply(c, s, { type: "PoisonWell", side: "axis", unitId: "a2" }).ok).toBe(false);
  });

  it("keep the secret of a useless well until vehicles try it, which costs the CP but no refused order (52.14, 52.16)", () => {
    const base = content([tanks("t", "axis", "C0303")], []);
    const c: GameContent = { ...base, map: { ...base.map, wells: { C0303: "bir" } } };
    const s0 = start(c);
    const thirsty: GameState = { ...s0, units: { ...s0.units, t: { ...s0.units["t"]!, log: { ...s0.units["t"]!.log!, vehiclesWatered: false } } } };
    const dry: GameState = { ...thirsty, logistics: { ...thirsty.logistics!, depleted: ["C0303"], depletedBy: [{ hex: "C0303", side: "commonwealth", revealed: false }] } };
    const poisoned: GameState = { ...thirsty, logistics: { ...thirsty.logistics!, poisoned: [{ hex: "C0303", side: "commonwealth", revealed: false }] } };
    const reach = (s: GameState) => [...legalDestinations(c, s, "t").cost.keys()].sort();
    expect(reach(thirsty)).toContain("C0304");
    for (const s of [dry, poisoned]) {
      // Nothing gives it away beforehand, on the real map or in what its owner sees.
      expect(reach(s)).toEqual(reach(thirsty));
      expect(reach(viewFor(s, "axis", c).state)).toEqual(reach(thirsty));
      const r = apply(c, s, { type: "MoveUnit", side: "axis", unitId: "t", to: "C0304" });
      const after = ok(r);
      expect(after.units["t"]).toMatchObject({ hex: "C0303", movedThisSegment: false, cpSpent: c.rules.logistics!.water.drawCp });
      expect(r.ok && r.events.some((e) => e.type === "NoWater")).toBe(true);
      // Now it is known, and the vehicles stand still.
      expect(vehiclesCanDrink(c, viewFor(after, "axis", c).state, after.units["t"]!)).toBe(false);
      expect(apply(c, after, { type: "MoveUnit", side: "axis", unitId: "t", to: "C0304" }).ok).toBe(false);
    }
    // At a good well the draw is part of the way's price.
    const r = ok(apply(c, thirsty, { type: "MoveUnit", side: "axis", unitId: "t", to: "C0304" }));
    expect(r.units["t"]!.hex).toBe("C0304");
    expect(r.units["t"]!.cpSpent).toBe(legalDestinations(c, thirsty, "t").cost.get("C0304")! + c.rules.logistics!.water.drawCp);
  });

  it("blow up a dump by the demolition table (54.14)", () => {
    const c = content([infantry("a1", "axis", "C0303")], [{ side: "axis", hex: "C0303", ammo: 100, fuel: 100, stores: 100 }]);
    const s0 = start(c);
    const r = apply(c, s0, { type: "BlowDump", side: "axis", unitId: "a1", extraThirds: 0 });
    const s = ok(r);
    const ev = r.ok ? r.events.find((e) => e.type === "DumpBlown") : undefined;
    if (!ev || ev.type !== "DumpBlown") throw new Error("no event");
    expect(s.logistics!.dumps.find((x) => x.hex === "C0303")!.ammo).toBeCloseTo(100 - ev.percent);
    expect(s.units["a1"]!.cpSpent).toBe(Math.ceil(10 / 3));
  });

  it("siphon fuel from one unit's tanks to another's for CP (49.17)", () => {
    const c = content([tanks("a1", "axis", "C0303", 4), tanks("a2", "axis", "C0303", 4)], [{ side: "axis", hex: "C0303", water: 100, stores: 100 }]);
    let s = start(c);
    s = { ...s, units: { ...s.units, a2: { ...s.units["a2"]!, log: { ...s.units["a2"]!.log!, fuel: 0 } } } };
    const before = s.units["a1"]!.log!.fuel;
    s = ok(apply(c, s, { type: "Siphon", side: "axis", from: "a1", to: "a2", fuel: 5 }));
    expect(s.units["a1"]!.log!.fuel).toBe(before - 5);
    expect(s.units["a2"]!.log!.fuel).toBe(5);
    expect(s.units["a1"]!.cpSpent).toBe(2);
  });

  it("siphon the enemy's vehicles left in the hex, but no wrecks (49.17)", () => {
    const c = content([tanks("a2", "axis", "C0303", 4)], [{ side: "axis", hex: "C0303", water: 100, stores: 100 }]);
    let s = start(c);
    const wreck = { id: "w1", side: "axis" as const, origin: "commonwealth" as const, hex: "C0303", unitId: "", type: "light-tank", toe: 2, towed: false, destroyed: false, fuel: 4 };
    s = { ...s, brokenDown: [wreck], units: { ...s.units, a2: { ...s.units["a2"]!, log: { ...s.units["a2"]!.log!, fuel: 0 } } } };
    expect(apply(c, { ...s, brokenDown: [{ ...wreck, destroyed: true }] }, { type: "Siphon", side: "axis", from: "w1", to: "a2", fuel: 3 }).ok).toBe(false);
    expect(apply(c, s, { type: "Siphon", side: "axis", from: "w1", to: "a2", fuel: 5 }).ok).toBe(false);
    s = ok(apply(c, s, { type: "Siphon", side: "axis", from: "w1", to: "a2", fuel: 3 }));
    expect(s.units["a2"]!.log!.fuel).toBe(3);
    expect(s.brokenDown[0]!.fuel).toBe(1);
  });

  it("blow a dump before falling back from an assault (13.25, 54.14)", () => {
    const c = content([infantry("a1", "axis", "C0505", 12), infantry("a2", "axis", "C0505", 12), infantry("c2", "commonwealth", "C0506", 4)], [
      { side: "axis", hex: "C0505", ammo: 100, stores: 100, water: 100 },
      { side: "commonwealth", hex: "C0506", ammo: 100, fuel: 100, stores: 100, water: 100 },
    ]);
    let s = start(c);
    s = ok(apply(c, s, { type: "EndMovement", side: "axis", fight: true }));
    s = ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1", "a2"] }], barrages: [] }));
    expect(s.pending.kind).toBe("retreatBeforeAssault");
    const r = apply(c, s, { type: "BlowDump", side: "commonwealth", unitId: "c2", extraThirds: 0 });
    s = ok(r);
    expect(r.ok && r.events.some((e) => e.type === "DumpBlown")).toBe(true);
    expect(s.pending.kind).toBe("retreatBeforeAssault");
    expect(s.units["c2"]!.cpSpent).toBeGreaterThan(0);
    // Whatever came of it, the unit has to leave.
    expect(apply(c, s, { type: "RetreatBeforeAssault", side: "commonwealth", units: [] }).ok).toBe(false);
    s = ok(apply(c, s, { type: "RetreatBeforeAssault", side: "commonwealth", units: ["c2"] }));
    expect(s.units["c2"]!.hex).not.toBe("C0506");
  });

  it("bring water along a railroad only as far as it is whole (52.22, 52.25)", () => {
    const base = content([infantry("a1", "axis", "C0303")], []);
    const line = ["C0101", "C0102", "C0103", "C0104"];
    const c: GameContent = { ...base, map: { ...base.map, railroads: line.slice(1).map((h, i) => [line[i]!, h] as const) } };
    const s = start(c);
    expect(freeWater(c, "commonwealth", "C0104", s)).toBe(true);
    expect(freeWater(c, "axis", "C0104", s)).toBe(false);
    const cut = { ...s, works: { ...s.works, railsCut: ["C0103"] } };
    expect(freeWater(c, "commonwealth", "C0104", cut)).toBe(false);
    expect(freeWater(c, "commonwealth", "C0102", cut)).toBe(true);
  });
});
