import { describe, expect, it } from "vitest";
import type { Command, GameContent, GameState, UnitSetup } from "../src/index.js";
import { apply, clearsMines, createGame, fitsStack, hexStackPoints, isCombatUnit, legalDestinations, minefieldCost, retreatHexes, viewFor, wayBack, zocMap, zocObligations } from "../src/index.js";
import { resolveAssaults } from "../src/combat.js";
import { begin } from "../src/draft.js";
import { infantry, testContent } from "./fixture.js";

type M = { -readonly [K in keyof GameState]: any };
const start = (c: GameContent, change?: (s: M) => void): GameState => {
  const first = createGame(c, 1).state;
  const begun = first.pending.kind === "initiative" ? ok(apply(c, first, { type: "ChooseOrder", side: "axis", goFirst: true })).state : first;
  const s = JSON.parse(JSON.stringify(begun)) as M;
  change?.(s);
  return s as GameState;
};
const ok = (r: ReturnType<typeof apply>) => {
  if (!r.ok) throw new Error(r.error);
  return r;
};
const unit = (id: string, side: "axis" | "commonwealth", hex: string, size: UnitSetup["size"], type: string, toe: number): UnitSetup => ({ id, name: id, side, size, hex, morale: 0, elements: [{ type, toe }] });
const AMMO = (a: string, c: string) => ({ supply: [{ side: "axis" as const, hex: a, ammo: 60, fuel: 50 }, { side: "commonwealth" as const, hex: c, ammo: 60, fuel: 50 }] });
/** Two battalions, enough for a zone of control. */
const pair = (id: string, side: "axis" | "commonwealth", hex: string, toe = 12) => [infantry(`${id}1`, side, hex, toe), infantry(`${id}2`, side, hex, toe)];

describe("units beyond disorganized (6.26, 10.14)", () => {
  const c = testContent([infantry("a1", "axis", "C0502"), ...pair("c", "commonwealth", "C0505")]);
  const broken = (s: M) => { s.units.c1.cohesion = -26; s.units.c2.cohesion = -26; };
  it("have no zone of control", () => {
    expect(zocMap(c, start(c), "commonwealth").has("C0504")).toBe(true);
    expect(zocMap(c, start(c, broken), "commonwealth").size).toBe(0);
  });
  it("give up to any combat unit that comes next to them", () => {
    const r = ok(apply(c, start(c, broken), { type: "MoveUnit", side: "axis", unitId: "a1", to: "C0504" }));
    expect(Object.keys(r.state.units)).not.toContain("c1");
    expect(Object.keys(r.state.units)).not.toContain("c2");
    expect(r.events.some((e) => e.type === "PrisonersTaken")).toBe(true);
  });
});

describe("zones of control reach only where the unit could go (10.21)", () => {
  it("and a view knows them as they are", () => {
    const c = testContent(pair("c", "commonwealth", "C0505"));
    const blocked: GameContent = { ...c, terrain: { ...c.terrain, wall: { ...c.terrain["clear"]!, id: "wall", cost: { foot: null, vehicle: null } } }, map: { ...c.map, hexes: { ...c.map.hexes, C0504: "wall" } } };
    const zoc = zocMap(blocked, start(blocked), "commonwealth");
    expect(zoc.has("C0504")).toBe(false);
    expect(zoc.has("C0506")).toBe(true);
    expect([...zocMap(blocked, viewFor(start(blocked), "axis", blocked).state, "commonwealth").keys()].sort()).toEqual([...zoc.keys()].sort());
  });
});

describe("a hex the enemy has just left (10.24)", () => {
  const c = testContent([infantry("a1", "axis", "C0505"), ...pair("c", "commonwealth", "C0506"), ...pair("d", "commonwealth", "C0507")]);
  it("may be entered from zone to zone in the next round", () => {
    const gone = (vacated?: unknown) => start(c, (s) => { delete s.units.c1; delete s.units.c2; s.units.d1.hex = "C0507"; s.units.d2.hex = "C0507"; s.units.e1 = { ...s.units.d1, id: "e1", hex: "C0405" }; s.units.e2 = { ...s.units.d1, id: "e2", hex: "C0405" }; s.clock.segment = 2; if (vacated) s.vacated = vacated; });
    const zoc = zocMap(c, gone(), "commonwealth");
    expect(zoc.has("C0505") && zoc.has("C0506")).toBe(true);
    // Otherwise only the long way round.
    const straight = (s: GameState) => legalDestinations(c, s, "a1").prev.get("C0506") === "C0505";
    expect(straight(gone())).toBe(false);
    expect(straight(gone([{ hex: "C0506", segment: 1 }]))).toBe(true);
  });
});

describe("engineers on their own (10.29, 23.11)", () => {
  it("are no combat unit, and fall into enemy hands next to the enemy", () => {
    const c = testContent([unit("e1", "axis", "C0504", "company", "sappers", 1), infantry("a9", "axis", "C0101"), ...pair("c", "commonwealth", "C0505")]);
    expect(isCombatUnit(c, start(c).units["e1"] ?? c.scenario.units[0] as never)).toBe(false);
    let s = start(c);
    for (let i = 0; i < 6 && s.units["e1"]; i++) s = ok(apply(c, s, { type: s.pending.kind === "combat" ? "EndPhase" : "EndPhase", side: (s.pending as { side: "axis" }).side } as Command)).state;
    expect(s.units["e1"]).toBeUndefined();
  });
});

describe("mine-clearing tanks (23.15, 24.18)", () => {
  const base = testContent([unit("s1", "axis", "C0504", "battalion", "flails", 6), infantry("c1", "commonwealth", "C1010")]);
  const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, flails: { ...base.elementTypes["medium-tank"]!, id: "flails", antiArmor: 0, assaultOffense: 0, mineClearing: 6 } } };
  it("count as engineers against mines with six points or more", () => {
    const s = start(c);
    expect(clearsMines(c, s.units["s1"]!)).toBe(true);
    expect(isCombatUnit(c, s.units["s1"]!)).toBe(false);
    const few = start(c, (x) => { x.units.s1.elements[0].toe = 5; });
    expect(clearsMines(c, few.units["s1"]!)).toBe(false);
    const mined = (x: GameState) => minefieldCost(c, { ...x, minefields: [{ id: "m", side: "commonwealth", hex: "C0505", dummy: false, revealed: true }] }, x.units["s1"]!, "C0505");
    expect(mined(s)).toBeLessThan(mined(few));
  });
});

describe("stacking", () => {
  it("allows five small units to a hex (9.25)", () => {
    const coys = [1, 2, 3, 4, 5].map((n) => unit(`k${n}`, "axis", "C0505", "company", "sappers", 1));
    const c = testContent([...coys, unit("k6", "axis", "C0504", "company", "sappers", 1)]);
    const free: GameContent = { ...c, rules: { ...c.rules, stackPoints: { ...c.rules.stackPoints, company: 0 } } };
    const s = start(free);
    expect(fitsStack(free, s, s.units["k6"]!, "C0505")).toBe(false);
    expect(fitsStack(free, start(free, (x) => { delete x.units.k5; }), s.units["k6"]!, "C0505")).toBe(true);
  });
  it("leaves flak out at airfields (9.16, 46.17)", () => {
    const base = testContent([1, 2, 3, 4].map((n) => unit(`f${n}`, "axis", "C0505", "battalion", "flak", 2)));
    const c: GameContent = { ...base, elementTypes: { ...base.elementTypes, flak: { ...base.elementTypes["rifles"]!, id: "flak", kind: "antiaircraft" } } };
    expect(hexStackPoints(c, start(c), "C0505", "axis")).toBe(4);
    const field = (kind: string) => start(c, (s) => { s.air = { facilities: [{ hex: "C0505", kind, level: 1, max: 1 }] }; });
    expect(hexStackPoints(c, field("airfield"), "C0505", "axis")).toBe(1);
    expect(hexStackPoints(c, field("strip"), "C0505", "axis")).toBe(3);
  });
  it("keeps motorized units off a road full of friends (9.33), but not with the simple supply rules (32.9)", () => {
    const base = testContent([unit("t1", "axis", "C0501", "battalion", "medium-tank", 8), ...[1, 2, 3, 4, 5].map((n) => infantry(`a${n}`, "axis", "C0502"))]);
    const c: GameContent = { ...base, scenario: { ...base.scenario, logistics: { dumps: [{ side: "axis", hex: "C0501", ammo: 500, fuel: 500, stores: 500, water: 500 }], convoys: [] } } };
    const cost = (logistics: boolean, full: boolean) => {
      const s = JSON.parse(JSON.stringify(createGame(c, 1, { logistics }).state)) as M;
      if (full) for (const n of [1, 2, 3, 4, 5]) s.units[`a${n}`].onRoad = true;
      return legalDestinations(c, s as GameState, "t1").cost.get("C0503")!;
    };
    expect(cost(true, true)).toBeGreaterThan(cost(true, false));
    expect(cost(false, true)).toBe(cost(false, false));
  });
});

describe("holding off (10.34 to 10.36)", () => {
  const gun = (toe: number) => unit("g1", "axis", "C0504", "battalion", "field-gun", toe);
  const attack = (toe: number) => {
    const c = testContent([infantry("a1", "axis", "C0505"), gun(toe), ...pair("c", "commonwealth", "C0506")], AMMO("C0504", "C0506"));
    const s = ok(apply(c, start(c), { type: "EndMovement", side: "axis" })).state;
    const duty = zocObligations(c, s, "axis").find((o) => o.hex === "C0506")!;
    return { duty, r: ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [{ target: "C0506", units: ["g1"] }] })) };
  };
  it("takes a barrage point for each battalion", () => {
    expect(attack(1).duty.holdOff).toBe(2);
    expect(attack(1).r.events.some((e) => e.type === "ZocFallback")).toBe(true);
    expect(attack(20).r.events.some((e) => e.type === "ZocFallback")).toBe(false);
  });
  it("sends the unit some hexes from the enemy, or into captivity", () => {
    const c = testContent([infantry("a1", "axis", "C0505"), ...pair("c", "commonwealth", "C0506")]);
    const path = wayBack(c, start(c), start(c).units["a1"]!, "C0506");
    expect(path).toHaveLength(c.rules.unmetZoc.retreatHexes + 1);
    const shut: GameContent = { ...c, terrain: { ...c.terrain, wall: { ...c.terrain["clear"]!, id: "wall", cost: { foot: null, vehicle: null } } }, map: { ...c.map, roads: [], hexes: Object.fromEntries(Object.keys(c.map.hexes).map((h) => [h, h === "C0505" || h === "C0506" ? "clear" : "wall"])) } };
    const s = start(shut);
    expect(s.pending.kind).toBe("combat");
    const r = ok(apply(shut, s, { type: "SubmitCombat", side: "axis", assaults: [], barrages: [] }));
    expect(r.state.units["a1"]).toBeUndefined();
  });
  it("lets it pass a full stack of its own, but not stop there (9.32)", () => {
    const back = (full: string) => {
      const c = testContent([infantry("a1", "axis", "C0505"), ...Array.from({ length: 12 }, (_, n) => infantry(`f${n}`, "axis", full)), ...pair("c", "commonwealth", "C0506")]);
      const lane = ["C0502", "C0503", "C0504", "C0505", "C0506"];
      const narrow: GameContent = { ...c, terrain: { ...c.terrain, wall: { ...c.terrain["clear"]!, id: "wall", cost: { foot: null, vehicle: null } } }, map: { ...c.map, roads: [], hexes: Object.fromEntries(Object.keys(c.map.hexes).map((h) => [h, lane.includes(h) ? "clear" : "wall"])) } };
      const s = createGame(narrow, 1, {}).state;
      return wayBack(narrow, s, s.units["a1"]!, "C0506");
    };
    const steps = testContent([]).rules.unmetZoc.retreatHexes;
    const end = `C050${5 - steps}`;
    expect(back("C0504")).toEqual(["C0505", "C0504", "C0503", "C0502"].slice(0, steps + 1));
    expect(back(end)).toBeNull();
  });
  describe("with vehicles on a road full of friends (9.33)", () => {
    const lane = ["C0501", "C0502", "C0503", "C0504", "C0505", "C0506"];
    const make = (track: boolean) => {
      const c = testContent([unit("t1", "axis", "C0505", "battalion", "medium-tank", 8), ...[1, 2, 3, 4, 5].map((n) => infantry(`f${n}`, "axis", "C0504")), ...pair("c", "commonwealth", "C0506")], track ? { hexsides: [["C0504", "C0505", "escarpment", "C0504"]] } : {});
      const links = lane.slice(0, 4).map((h, i) => [h, lane[i + 1]!] as [string, string]);
      return {
        ...c,
        terrain: { ...c.terrain, wall: { ...c.terrain["clear"]!, id: "wall", cost: { foot: null, vehicle: null } } },
        map: { ...c.map, roads: track ? [] : links, tracks: track ? links : [], hexes: Object.fromEntries(Object.keys(c.map.hexes).map((h) => [h, lane.includes(h) ? "clear" : "wall"])) },
        scenario: { ...c.scenario, logistics: { dumps: (["axis", "commonwealth"] as const).map((side) => ({ side, hex: side === "axis" ? "C0505" : "C0506", ammo: 500, fuel: 500, stores: 500, water: 500 })), convoys: [] } },
      } as GameContent;
    };
    const at = (c: GameContent, full: boolean): GameState => {
      const s = JSON.parse(JSON.stringify(createGame(c, 1, { logistics: true }).state)) as M;
      if (full) for (const n of [1, 2, 3, 4, 5]) s.units[`f${n}`].onRoad = true;
      s.units.t1.onRoad = true;
      return s as GameState;
    };
    const back = (c: GameContent, s: GameState) => {
      const d = begin(c, s);
      resolveAssaults(d, { side: "axis", assaults: [], barrages: [] } as never);
      return d.s.units["t1"];
    };
    it("makes them go around, at the cost of the open ground", () => {
      const c = make(false);
      const free = back(c, at(c, false))!;
      const full = back(c, at(c, true))!;
      expect([free.hex, full.hex]).toEqual(["C0503", "C0503"]);
      expect(full.cpSpent).toBeGreaterThan(free.cpSpent);
      // It came to where it stands by the road, past the crowd.
      expect(full.onRoad).toBe(true);
    });
    it("leaves them no way down an escarpment when the track is full", () => {
      const c = make(true);
      expect(wayBack(c, at(c, false), at(c, false).units["t1"]!, "C0506")).toEqual(["C0505", "C0504", "C0503"]);
      expect(wayBack(c, at(c, true), at(c, true).units["t1"]!, "C0506")).toBeNull();
      expect(back(c, at(c, true))).toBeUndefined();
    });
    it("forgets the road they have left", () => {
      const c = make(false);
      const bare = { ...c, map: { ...c.map, roads: [] } };
      const u = back(bare, at(bare, false))!;
      expect(u.hex).toBe("C0503");
      expect(u.onRoad).toBeUndefined();
    });
  });
});

describe("falling back from behind the front (13.24, 13.28)", () => {
  const c = testContent([infantry("a1", "axis", "C0505", 12), ...pair("c", "commonwealth", "C0506"), infantry("b1", "commonwealth", "C0508")], AMMO("C0505", "C0506"));
  it("costs at most a few CP, or one hex", () => {
    for (const [, cp] of retreatHexes(c, start(c), "b1").cost) expect(cp).toBeLessThanOrEqual(4);
    expect(Math.max(...retreatHexes(c, start(c), "c1").cost.values())).toBeGreaterThan(4);
  });
  it("is offered with the assault", () => {
    let s = ok(apply(c, start(c), { type: "EndMovement", side: "axis" })).state;
    s = ok(apply(c, s, { type: "SubmitCombat", side: "axis", assaults: [{ target: "C0506", units: ["a1"] }], barrages: [] })).state;
    expect(s.pending).toMatchObject({ kind: "retreatBeforeAssault", others: ["b1"] });
    const r = ok(apply(c, s, { type: "RetreatBeforeAssault", side: "commonwealth", units: ["b1"], to: { b1: "C0509" } }));
    expect(r.state.units["b1"]!.hex).toBe("C0509");
  });
});
